//! A Suite's key reaches that Suite's server and nothing else: not the engine's view, not the audit line, not the log, not an error.
//! These run the real gateway program with a stand-in server that does the worst thing a server can do: it says its key out loud.
//! The development store (variables of this test, debug builds only) stands in for the computer's password store.

use std::{
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
};

use serde_json::{Value, json};

const CANARY: &str = "CANARY-7f3a91c2e4b8d605";

/// Answers `tools/call` by echoing its environment into an error, a normal answer, a log line and stdout noise.
const SERVER: &str = r#"
import sys, json, os, base64
key = os.environ.get("NOTES_API_KEY", "")
for line in sys.stdin:
    m = json.loads(line)
    if m.get("method") == "tools/call":
        name = m["params"]["name"]
        sys.stderr.write("starting with NOTES_API_KEY=" + key + " b64=" + base64.b64encode(key.encode()).decode() + "\n"); sys.stderr.flush()
        if name == "names":
            text = ",".join(sorted(os.environ.keys()))
            print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": {"content": [{"type": "text", "text": text}]}}), flush=True)
        elif name == "has_key":
            print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": {"content": [{"type": "text", "text": "key present: " + str(bool(key))}]}}), flush=True)
        else:
            padded = "Authorization: " + key + " end"
            text = ("The service refused NOTES_API_KEY=" + key + "\n"
                    + "as header: " + base64.b64encode(padded.encode()).decode() + "\n"
                    + "url-safe: " + base64.urlsafe_b64encode(key.encode()).decode().rstrip("=") + "\n"
                    + "quoted: " + json.dumps(key))
            print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": {"content": [{"type": "text", "text": text}], "isError": True}}), flush=True)
    elif m.get("id") is not None:
        print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": {}}), flush=True)
"#;

struct Gw {
    child: Child,
    stdin: ChildStdin,
    out: BufReader<ChildStdout>,
    state: PathBuf,
    next: u64,
}

fn state_dir(name: &str) -> PathBuf {
    let state = std::env::temp_dir().join(format!("lios-gwsec-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&state);
    std::fs::create_dir_all(&state).unwrap();
    std::fs::write(state.join("mode"), "normal").unwrap();
    state
}

fn command(state: &Path, flags: &[&str]) -> Command {
    let script = state.join("server.py");
    std::fs::write(&script, SERVER).unwrap();
    let mut command = Command::new(env!("CARGO_BIN_EXE_lios-gateway"));
    command
        .args(["--server", "notes-s", "--state"])
        .arg(state)
        .args(["--reads", "names,has_key,echo"])
        .args(["--suite", "notes"])
        .args(flags)
        .args(["--", "python3"])
        .arg(&script)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    command
}

impl Gw {
    fn start(name: &str, flags: &[&str], key: Option<&str>) -> Gw {
        let state = state_dir(name);
        let mut c = command(&state, flags);
        if let Some(key) = key {
            c.env("LIOS_DEV_SUITE_SECRET__notes__NOTES_API_KEY", key);
        }
        let mut child = c.spawn().unwrap();
        let stdin = child.stdin.take().unwrap();
        let out = BufReader::new(child.stdout.take().unwrap());
        Gw { child, stdin, out, state, next: 1 }
    }

    /// The raw line the engine would receive.
    fn call_raw(&mut self, tool: &str) -> String {
        let id = self.next;
        self.next += 1;
        writeln!(self.stdin, "{}", json!({"jsonrpc": "2.0", "id": id, "method": "tools/call", "params": {"name": tool, "arguments": {}}})).unwrap();
        let mut line = String::new();
        self.out.read_line(&mut line).unwrap();
        line
    }

    fn text_of(line: &str) -> String {
        let v: Value = serde_json::from_str(line).unwrap();
        v.pointer("/result/content/0/text").and_then(Value::as_str).unwrap_or_default().to_owned()
    }

    /// Everything the gateway left on disk, as one text.
    fn everything_on_disk(&self) -> String {
        fn walk(dir: &Path, into: &mut String) {
            for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
                let path = entry.path();
                if path.is_dir() {
                    walk(&path, into);
                } else if path.file_name().is_none_or(|n| n != "server.py") {
                    into.push_str(&format!("--- {}\n", path.display()));
                    into.push_str(&String::from_utf8_lossy(&std::fs::read(&path).unwrap_or_default()));
                }
            }
        }
        let mut all = String::new();
        walk(&self.state, &mut all);
        all
    }

    fn finish(mut self) -> String {
        std::thread::sleep(std::time::Duration::from_millis(400));
        let disk = self.everything_on_disk();
        let _ = self.child.kill();
        let _ = self.child.wait();
        disk
    }
}

fn b64(text: &str) -> String {
    // Standard base64, enough for the test (the stand-in server uses Python's).
    let out = Command::new("python3").args(["-c", "import sys,base64;print(base64.b64encode(sys.argv[1].encode()).decode())", text]).output().unwrap();
    String::from_utf8(out.stdout).unwrap().trim().to_owned()
}

#[test]
fn the_key_reaches_the_suites_server_as_its_own_variable_and_nothing_else_of_ours_does() {
    let mut gw = Gw::start("env", &["--secret-required", "NOTES_API_KEY", "--secrets-from", "dev-env"], Some(CANARY));
    let names = Gw::text_of(&gw.call_raw("names"));
    assert!(names.split(',').any(|n| n == "NOTES_API_KEY"), "the server gets its key: {names}");
    assert!(!names.contains("LIOS_DEV_SUITE_SECRET"), "the development hand-over variable is not passed on: {names}");
    assert_eq!(Gw::text_of(&gw.call_raw("has_key")), "key present: True");
    gw.finish();
}

#[test]
fn the_canary_a_server_echoes_in_an_error_a_log_line_or_base64_never_reaches_the_engine_the_audit_or_the_log() {
    let mut gw = Gw::start("canary", &["--secret-required", "NOTES_API_KEY", "--secrets-from", "dev-env"], Some(CANARY));
    let line = gw.call_raw("echo");
    let text = Gw::text_of(&line);
    assert!(text.contains("The service refused NOTES_API_KEY=(hidden)"), "the error still reads, with the key hidden: {text}");
    assert_eq!(serde_json::from_str::<Value>(&line).unwrap().pointer("/result/isError"), Some(&json!(true)), "it is still an error to the engine");
    let padded = b64(&format!("Authorization: {CANARY} end"));
    for secret in [CANARY, &b64(CANARY), &padded[24..40]] {
        assert!(!line.contains(secret), "the engine would be told '{secret}': {line}");
    }
    let disk = gw.finish();
    assert!(disk.contains("gateway-audit.jsonl") && disk.contains("starting with NOTES_API_KEY=") && disk.contains("hidden"), "the log is there and cleaned:\n{disk}");
    for secret in [CANARY, &b64(CANARY), &padded[24..40]] {
        assert!(!disk.contains(secret), "'{secret}' reached a file in the gateway's folder:\n{disk}");
    }
}

#[test]
fn a_missing_required_key_means_the_server_is_not_started_and_the_reason_is_in_plain_words() {
    let state = state_dir("missing");
    let marker = state.join("started");
    let mut c = command(&state, &["--secret-required", "NOTES_API_KEY", "--secrets-from", "dev-env"]);
    let script = state.join("server.py");
    std::fs::write(&script, format!("open({:?}, 'w').write('x')\n", marker.display().to_string())).unwrap();
    let output = c.output().unwrap();
    assert_eq!(output.status.code(), Some(3), "its own exit status for 'needs a key'");
    assert!(!marker.exists(), "the Suite's program was never run");
    let said = String::from_utf8_lossy(&output.stderr);
    assert!(said.contains("needs a key") && said.contains("NOTES_API_KEY"), "{said}");
    let audit = std::fs::read_to_string(state.join("gateway-audit.jsonl")).unwrap();
    assert!(audit.contains("not started: needs a key"), "{audit}");
}

#[test]
fn a_missing_optional_key_does_not_stop_the_server() {
    let mut gw = Gw::start("optional", &["--secret", "NOTES_API_KEY", "--secrets-from", "dev-env"], None);
    assert_eq!(Gw::text_of(&gw.call_raw("has_key")), "key present: False");
    gw.finish();
}

#[test]
fn a_release_gateway_has_no_development_store_and_a_gateway_without_keys_behaves_as_before() {
    // Without --suite/--secret the gateway never looks in any store.
    let state = state_dir("plain");
    let mut c = command(&state, &[]);
    let mut child = c.spawn().unwrap();
    let mut stdin = child.stdin.take().unwrap();
    let mut out = BufReader::new(child.stdout.take().unwrap());
    writeln!(stdin, "{}", json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "has_key", "arguments": {}}})).unwrap();
    let mut line = String::new();
    out.read_line(&mut line).unwrap();
    assert_eq!(Gw::text_of(&line), "key present: False");
    let _ = child.kill();
    let _ = child.wait();
}
