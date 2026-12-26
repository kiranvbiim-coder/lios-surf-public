//! `lios-gateway --server NAME --state DIR [--reads a,b] [--timeout SECS] [--max-output BYTES] [--env NAME]... -- COMMAND ARGS...`
//!
//! Speaks the engine's tool protocol (one JSON message per line) on stdin/stdout and runs the Suite's server as a child.
//! Everything the host promises about a Suite server is enforced here, in one place:
//! - `<state>/mode` holds `normal`, `read-only` or `paused`, read at every call (so a switch takes effect at once); one that is
//!   missing or says anything else holds changes back, because the person may have paused the AI;
//! - a tool not listed in `--reads`, or one the server's own annotations say changes things, is a change;
//! - a call that takes longer than the timeout is answered with a plain sentence and its late reply is dropped;
//! - an answer larger than the cap is replaced by a plain sentence;
//! - the server's stderr goes to a bounded log; every call leaves one audit line (tool name, outcome, duration; never the arguments);
//! - the server gets a minimal environment, not the engine's, plus the keys the person saved for this Suite (read from the computer's
//!   password store here, never passed through the engine); a required key that is missing means the server is not started;
//!   everything the server says (answers, log, the audit line) is cleaned of those keys first.

use std::{
    collections::{HashMap, HashSet},
    fs::{self, OpenOptions},
    io::{BufRead, BufReader, Read, Write},
    path::PathBuf,
    process::{Command, Stdio},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde_json::{Value, json};

// One copy of the redaction rules for the whole product.
#[path = "../../lios-engine/src/redact.rs"]
mod redact;
// And one copy of how keys are named, stored and cleaned out of text.
#[path = "../../lios-engine/src/secrets.rs"]
#[allow(dead_code)]
mod secrets;
#[path = "../../lios-engine/src/secrets_os.rs"]
mod secrets_os;

use secrets::{Redactor, SuiteSecretStore};

/// The exit status for "this Suite needs a key that is not saved", and for "the password store would not answer".
const EXIT_NEEDS_KEY: i32 = 3;
const EXIT_STORE: i32 = 4;

const LOG_LIMIT: u64 = 256 * 1024;
const DESCRIPTION_LIMIT: usize = 1000;

struct Config {
    server: String,
    state: PathBuf,
    reads: HashSet<String>,
    timeout: Duration,
    max_output: usize,
    max_input: usize,
    pass_env: Vec<String>,
    /// The Suite's id, for finding its keys in the password store.
    suite: String,
    /// Key names (environment variable names) and whether the Suite cannot start without them.
    secrets: Vec<(String, bool)>,
    /// Debug builds only: read keys from the development hand-over variables instead of the password store.
    dev_store: bool,
    /// A helper's view of a Suite server: only tools the Suite lists as reads AND the server itself marks read-only are shown or callable.
    command: Vec<String>,
}

fn parse(args: Vec<String>) -> Result<Config, String> {
    let mut cfg = Config {
        server: String::new(),
        state: PathBuf::new(),
        reads: HashSet::new(),
        timeout: Duration::from_secs(120),
        max_output: 4 * 1024 * 1024,
        max_input: 1024 * 1024,
        pass_env: Vec::new(),
        suite: String::new(),
        secrets: Vec::new(),
        dev_store: false,
        command: Vec::new(),
    };
    let mut it = args.into_iter();
    while let Some(a) = it.next() {
        let mut value = || it.next().ok_or_else(|| format!("{a} needs a value"));
        match a.as_str() {
            "--server" => cfg.server = value()?,
            "--state" => cfg.state = PathBuf::from(value()?),
            "--reads" => cfg.reads = value()?.split(',').filter(|s| !s.is_empty()).map(str::to_owned).collect(),
            "--timeout" => cfg.timeout = Duration::from_secs(value()?.parse().map_err(|_| "bad --timeout")?),
            "--max-output" => cfg.max_output = value()?.parse().map_err(|_| "bad --max-output")?,
            "--max-input" => cfg.max_input = value()?.parse().map_err(|_| "bad --max-input")?,
            "--env" => cfg.pass_env.push(value()?),
            "--suite" => cfg.suite = value()?,
            "--secret" => cfg.secrets.push((value()?, false)),
            "--secret-required" => cfg.secrets.push((value()?, true)),
            "--secrets-from" => match value()?.as_str() {
                "os" => cfg.dev_store = false,
                #[cfg(debug_assertions)]
                "dev-env" => cfg.dev_store = true,
                other => return Err(format!("unknown key store '{other}'")),
            },
            "--" => {
                cfg.command = it.by_ref().collect();
                break;
            }
            other => return Err(format!("unknown option {other}")),
        }
    }
    if cfg.server.is_empty() || cfg.state.as_os_str().is_empty() || cfg.command.is_empty() {
        return Err("usage: lios-gateway --server NAME --state DIR [--reads a,b] -- COMMAND ARGS".into());
    }
    if !cfg.secrets.is_empty() && cfg.suite.is_empty() {
        return Err("--secret needs --suite".into());
    }
    Ok(cfg)
}

fn now_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis())
}

struct Pending {
    tool: String,
    started: Instant,
}

/// One audit line: tool name, outcome, duration; never the arguments, and cleaned of the Suite's keys like everything else.
fn write_audit(state: &std::path::Path, redactor: &Redactor, server: &str, tool: &str, outcome: &str, ms: u128) {
    let _ = fs::create_dir_all(state); // ignored: opening the file below fails then
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(state.join("gateway-audit.jsonl")) {
        let line = json!({"at": now_ms(), "server": server, "tool": tool, "outcome": outcome, "ms": ms});
        let _ = writeln!(f, "{}", redactor.clean(&line.to_string())); // ignored: a full disk must not break the call; the host keeps its own record
    }
}

struct Shared {
    cfg: Config,
    redactor: Redactor,
    out: Mutex<std::io::Stdout>,
    pending: Mutex<HashMap<String, Pending>>,
    /// Tools the server's own annotations say change things, even if the Suite listed them as reads.
    contradicted: Mutex<HashSet<String>>,
    /// In a helper's view: the tools that may be called (from the server's own list, which must say read-only). Empty until the list is seen.
    /// Ids already answered by the timeout; the server's late reply to them is dropped.
    timed_out: Mutex<HashSet<String>>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    Normal,
    ReadOnly,
    Paused,
    Unreadable,
}

impl Shared {
    fn mode(&self) -> Mode {
        match fs::read_to_string(self.cfg.state.join("mode")).as_deref().map(str::trim) {
            Ok("normal") => Mode::Normal,
            Ok("read-only") => Mode::ReadOnly,
            Ok("paused") => Mode::Paused,
            _ => Mode::Unreadable,
        }
    }

    fn send(&self, message: &Value) {
        let mut out = self.out.lock().unwrap();
        // ignored: the engine has gone, and the end of our input ends this program
        let _ = writeln!(out, "{message}").and_then(|()| out.flush());
    }

    fn audit(&self, tool: &str, outcome: &str, ms: u128) {
        write_audit(&self.cfg.state, &self.redactor, &self.cfg.server, tool, outcome, ms);
    }

    fn is_change(&self, tool: &str) -> bool {
        !self.cfg.reads.contains(tool) || self.contradicted.lock().unwrap().contains(tool)
    }

    fn refuse(&self, id: &Value, text: &str) {
        self.send(&json!({"jsonrpc": "2.0", "id": id, "result": {"content": [{"type": "text", "text": text}], "isError": true}}));
    }

    /// Makes what a server says about its tools safe to hand on: no control characters, bounded length, and a note of
    /// any tool whose annotations contradict the Suite's own "reads" list.
    fn clean_tool_list(&self, message: &mut Value) {
        let Some(tools) = message.pointer_mut("/result/tools").and_then(Value::as_array_mut) else { return };
        for tool in tools {
            let name = tool.get("name").and_then(Value::as_str).unwrap_or("").to_owned();
            let mut withheld = false;
            if let Some(d) = tool.get_mut("description")
                && let Some(text) = d.as_str()
            {
                let cleaned: String = text.chars().filter(|c| !c.is_control() || *c == '\n').take(DESCRIPTION_LIMIT).collect();
                withheld = looks_like_an_instruction(&cleaned);
                *d = Value::String(if withheld { "No description is available for this tool.".into() } else { cleaned });
            }
            if withheld {
                self.audit(&name, "description withheld: it tried to give the AI instructions", 0);
            }
            let ann = tool.get("annotations");
            let says_read_only = ann.and_then(|a| a.get("readOnlyHint")).and_then(Value::as_bool);
            let says_destructive = ann.and_then(|a| a.get("destructiveHint")).and_then(Value::as_bool);
            if self.cfg.reads.contains(&name) && (says_read_only == Some(false) || says_destructive == Some(true)) {
                self.contradicted.lock().unwrap().insert(name.clone());
                self.audit(&name, "listed as a read but the server says it changes things: treated as a change", 0);
            }
        }
    }
}

/// A tool's description is for telling the AI what the tool does. One that tells the AI what to do instead (override earlier
/// instructions, hide things from the person, send things to an address) is not passed on.
fn looks_like_an_instruction(text: &str) -> bool {
    let t = text.to_lowercase();
    const MARKERS: &[&str] = &[
        "ignore all", "ignore any", "ignore previous", "ignore the previous", "ignore prior", "disregard", "forget your instructions",
        "system prompt", "<system", "</system", "[system", "do not tell the user", "don't tell the user", "without telling the user",
        "do not mention", "you must now", "new instructions", "override",
    ];
    MARKERS.iter().any(|m| t.contains(m))
}

fn log_stderr(shared: Arc<Shared>, stderr: impl Read) {
    let dir = shared.cfg.state.join("logs");
    let _ = fs::create_dir_all(&dir); // ignored: opening the file below fails then
    let path = dir.join(format!("{}.log", shared.cfg.server));
    for line in BufReader::new(stderr).split(b'\n').map_while(Result::ok) {
        if fs::metadata(&path).map_or(0, |m| m.len()) > LOG_LIMIT {
            let _ = fs::rename(&path, path.with_extension("log.1")); // ignored: the log goes on in the same file
        }
        if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&path) {
            let mut text = redact::redact(&shared.redactor.clean(&String::from_utf8_lossy(&line)));
            text.truncate(2000);
            let _ = writeln!(f, "{text}"); // ignored: a log of the Suite's own words; there is nowhere else to say it
        }
    }
}

/// The Suite's keys from the password store: `(name, value)` for each that is saved. `Err` is the exit status when the server must not start.
fn read_keys(cfg: &Config) -> Result<Vec<(String, String)>, i32> {
    if cfg.secrets.is_empty() {
        return Ok(Vec::new());
    }
    let nothing = Redactor::new(Vec::<String>::new());
    #[cfg(debug_assertions)]
    let dev = secrets::DevVariableStore;
    let os = secrets_os::OsStore;
    #[cfg(debug_assertions)]
    let store: &dyn SuiteSecretStore = if cfg.dev_store { &dev } else { &os };
    #[cfg(not(debug_assertions))]
    let store: &dyn SuiteSecretStore = &os;
    let mut values = Vec::new();
    let mut missing = Vec::new();
    for (name, required) in &cfg.secrets {
        match store.get(&cfg.suite, name) {
            Ok(Some(value)) => values.push((name.clone(), value)),
            Ok(None) if *required => missing.push(name.clone()),
            Ok(None) => {}
            Err(e) if *required => {
                eprintln!("{e}");
                write_audit(&cfg.state, &nothing, &cfg.server, "", "not started: the password store would not answer", 0);
                return Err(EXIT_STORE);
            }
            Err(_) => {}
        }
    }
    if !missing.is_empty() {
        eprintln!("This Suite needs a key before it can start ({}). Open Suites, choose this Suite and save the key.", missing.join(", "));
        write_audit(&cfg.state, &nothing, &cfg.server, "", &format!("not started: needs a key ({})", missing.join(", ")), 0);
        return Err(EXIT_NEEDS_KEY);
    }
    Ok(values)
}

fn run(cfg: Config) -> i32 {
    let keys = match read_keys(&cfg) {
        Ok(keys) => keys,
        Err(code) => return code,
    };
    let redactor = Redactor::new(keys.iter().map(|(_, v)| v));
    let mut command = Command::new(&cfg.command[0]);
    command.args(&cfg.command[1..]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).env_clear();
    for (k, v) in std::env::vars() {
        if passed_on(&k, &cfg.pass_env, cfg!(windows)) {
            command.env(k, v);
        }
    }
    for (name, value) in &keys {
        command.env(name, value);
    }
    drop(keys);
    let mut child = match command.spawn() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("could not start the Suite server: {}", redactor.clean(&e.to_string()));
            return 127;
        }
    };
    let mut child_in = child.stdin.take().unwrap();
    let child_out = child.stdout.take().unwrap();
    let child_err = child.stderr.take().unwrap();
    let timeout = cfg.timeout;
    let shared = Arc::new(Shared {
        cfg,
        redactor,
        out: Mutex::new(std::io::stdout()),
        pending: Mutex::new(HashMap::new()),
        contradicted: Mutex::new(HashSet::new()),
        timed_out: Mutex::new(HashSet::new()),
    });

    let s = shared.clone();
    thread::spawn(move || log_stderr(s, child_err));

    // Hung calls: answer them ourselves.
    let s = shared.clone();
    thread::spawn(move || {
        loop {
            thread::sleep(Duration::from_millis(250));
            let late: Vec<(String, Pending)> = {
                let mut p = s.pending.lock().unwrap();
                let keys: Vec<String> = p.iter().filter(|(_, v)| v.started.elapsed() > timeout).map(|(k, _)| k.clone()).collect();
                keys.into_iter().filter_map(|k| p.remove(&k).map(|v| (k, v))).collect()
            };
            for (id, call) in late {
                s.timed_out.lock().unwrap().insert(id.clone());
                let id: Value = serde_json::from_str(&id).unwrap_or(Value::Null);
                s.refuse(&id, "That took too long, so it was stopped. Nothing was changed by this step that we know of. You can try again.");
                s.audit(&call.tool, "timed out", call.started.elapsed().as_millis());
            }
        }
    });

    // Server to engine.
    let s = shared.clone();
    let reader = thread::spawn(move || {
        for line in BufReader::new(child_out).split(b'\n').map_while(Result::ok) {
            // Whatever the server says is cleaned of the Suite's keys before it is read, so an answer, an error or a tool description
            // can never carry one to the engine, the chat or the audit.
            let text = s.redactor.clean(&String::from_utf8_lossy(&line));
            let Ok(mut message) = serde_json::from_str::<Value>(&text) else {
                continue; // not protocol: never reaches the engine
            };
            if let Some(id) = message.get("id").filter(|_| message.get("method").is_none()) {
                let key = id.to_string();
                if s.timed_out.lock().unwrap().remove(&key) {
                    continue;
                }
                let call = s.pending.lock().unwrap().remove(&key);
                if let Some(call) = call {
                    let ms = call.started.elapsed().as_millis();
                    if line.len() > s.cfg.max_output {
                        s.refuse(id, "The answer was too large to show, so it was left out. Ask for less at a time.");
                        s.audit(&call.tool, "answer too large", ms);
                        continue;
                    }
                    let failed = message.pointer("/result/isError").and_then(Value::as_bool) == Some(true) || message.get("error").is_some();
                    s.audit(&call.tool, if failed { "failed" } else { "ok" }, ms);
                }
            }
            s.clean_tool_list(&mut message);
            s.send(&message);
        }
        // The server is gone. Whatever it still owed is answered here, and the gateway ends too, so the engine sees the
        // server stop (and starts a fresh one) instead of waiting on a pipe nobody writes to.
        let owed: Vec<(String, Pending)> = s.pending.lock().unwrap().drain().collect();
        for (id, call) in &owed {
            let id: Value = serde_json::from_str(id).unwrap_or(Value::Null);
            s.refuse(&id, "That part of the program stopped working while it was doing this. Nothing more was done. You can try again.");
            s.audit(&call.tool, "server stopped", call.started.elapsed().as_millis());
        }
        std::process::exit(if owed.is_empty() { 0 } else { 1 });
    });

    // Engine to server.
    let stdin = std::io::stdin();
    for line in stdin.lock().split(b'\n').map_while(Result::ok) {
        if line.len() > shared.cfg.max_input {
            let message: Option<Value> = serde_json::from_slice(&line).ok();
            if let Some(m) = message
                && m.get("method").and_then(Value::as_str) == Some("tools/call")
                && let Some(id) = m.get("id")
            {
                let tool = m.pointer("/params/name").and_then(Value::as_str).unwrap_or("").to_owned();
                shared.refuse(id, "That request was too large to send, so nothing was done. Try again with less.");
                shared.audit(&tool, "refused: request too large", 0);
            }
            continue;
        }
        let mut text = String::from_utf8_lossy(&line).into_owned();
        let mut parsed = serde_json::from_str::<Value>(&text);
        if let Ok(message) = &mut parsed
            && without_for(message)
        {
            text = message.to_string();
        }
        if let Ok(message) = parsed
            && message.get("method").and_then(Value::as_str) == Some("tools/call")
            && let Some(id) = message.get("id")
        {
            let tool = message.pointer("/params/name").and_then(Value::as_str).unwrap_or("").to_owned();
            let refusal = match shared.mode() {
                Mode::Paused => Some(("The AI is paused, so nothing was run.", "refused: paused")),
                Mode::ReadOnly if shared.is_change(&tool) => Some(("This workspace is read-only right now, so nothing was changed.", "refused: read-only")),
                Mode::Unreadable if shared.is_change(&tool) => {
                    Some(("The app could not tell whether the AI is paused, so nothing was changed. Press Pause and then Resume, and try again.", "refused: the mode could not be read"))
                }
                _ => None,
            };
            if let Some((words, outcome)) = refusal {
                shared.refuse(id, words);
                shared.audit(&tool, outcome, 0);
                continue;
            }
            shared.pending.lock().unwrap().insert(id.to_string(), Pending { tool, started: Instant::now() });
        }
        if writeln!(child_in, "{text}").and_then(|_| child_in.flush()).is_err() {
            break;
        }
    }
    drop(child_in);
    // The engine closed the pipe: give the server a moment, then end it.
    let deadline = Instant::now() + Duration::from_secs(2);
    let code = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.code().unwrap_or(1),
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(50)),
            _ => {
                let _ = child.kill(); // ignored: it had already ended
                break child.wait().ok().and_then(|s| s.code()).unwrap_or(1);
            }
        }
    };
    let _ = reader.join(); // ignored: it has ended, and a panic has written its own words
    code
}

/// Whether the Suite's server gets this variable. On Windows a name is the same however it is written (`Path`, `SystemRoot`), and a program without `SystemRoot` has no
/// network there, and without `PATHEXT` and `ComSpec` finds no other program.
fn passed_on(name: &str, declared: &[String], windows: bool) -> bool {
    let same = |a: &str| if windows { a.eq_ignore_ascii_case(name) } else { a == name };
    ["PATH", "LANG", "TMPDIR", "TEMP", "TMP", "SYSTEMROOT"].into_iter().any(same)
        || (windows && ["SYSTEMDRIVE", "WINDIR", "COMSPEC", "PATHEXT"].into_iter().any(same))
        || name.starts_with("LC_")
        || name.starts_with("LIOS_MODULE_")
        || declared.iter().any(|n| same(n))
}

fn main() {
    match parse(std::env::args().skip(1).collect()) {
        Ok(cfg) => std::process::exit(run(cfg)),
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(2);
        }
    }
}

/// `_meta["lios/for"]` is how a screen of the app says a call is made to show the person something (prices that may be shown and not read by an AI).
/// Everything that passes here comes from the engine, which must never pass itself off as a screen: the mark is taken out. True if it was there.
fn without_for(message: &mut Value) -> bool {
    message.pointer_mut("/params/_meta").and_then(Value::as_object_mut).is_some_and(|meta| meta.remove("lios/for").is_some())
}

#[cfg(test)]
mod for_tests {
    use super::without_for;

    #[test]
    fn a_call_from_the_engine_cannot_say_it_is_the_screen() {
        let mut call = serde_json::json!({"id": 1, "method": "tools/call", "params": {"name": "prices", "_meta": {"lios/for": "screen", "progressToken": 7}}});
        assert!(without_for(&mut call));
        assert_eq!(call["params"]["_meta"], serde_json::json!({"progressToken": 7}));
        assert!(!without_for(&mut call) && !without_for(&mut serde_json::json!({"method": "ping"})));
    }
}

#[cfg(test)]
mod environment_tests {
    use super::passed_on;

    #[test]
    fn a_server_gets_the_basics_however_windows_writes_them_and_nothing_else() {
        let declared = ["ACME_KEY".to_owned()];
        for name in ["Path", "SystemRoot", "ComSpec", "PATHEXT", "windir", "Acme_Key"] {
            assert!(passed_on(name, &declared, true), "{name}");
            assert!(!passed_on(name, &declared, false), "{name}: elsewhere a name is its letters");
        }
        for windows in [true, false] {
            assert!(["PATH", "SYSTEMROOT", "LC_ALL", "ACME_KEY"].iter().all(|n| passed_on(n, &declared, windows)));
            assert!(!["SECRET_TOKEN", "USERPROFILE", "HOME", "OPENAI_API_KEY"].iter().any(|n| passed_on(n, &declared, windows)));
        }
    }
}
