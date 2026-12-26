//! The module doctor: starts a module's servers the way the engine would, speaks MCP to them (initialize, tools/list) and
//! reports what it found: that they start, how fast, which tools they offer, what they wrote to stderr, and where they
//! break the module contract (more than 12 tools, unusable tool names). Nothing is invented: a server that does not answer
//! in time is reported as not answering.
//!
//! The engine, not the host, owns the lifetime of module servers during a chat (they are its stdio children). The doctor
//! is how the host knows a server works before the AI depends on it: at install, from the Modules screen, in CI.

use std::{
    collections::BTreeSet,
    io::{BufRead, BufReader, Read, Write},
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex, mpsc},
    thread,
    time::{Duration, Instant},
};

use serde_json::{Value, json};

use crate::{
    modules::{Module, Server, module_env, resolve},
    profile::Profile,
};

/// More typed tools than this and the engine shows a server as one bash namespace instead (`mcp.namespaceThreshold`).
pub const TYPED_TOOL_LIMIT: usize = 12;
const STDERR_KEPT: usize = 4096;
const TOOL_NAME_LIMIT: usize = 40;

#[derive(Debug, Clone, Default)]
pub struct ServerReport {
    pub module: String,
    pub server: String,
    /// Started, answered initialize and listed its tools in time.
    pub ok: bool,
    /// What the server calls itself (`serverInfo`).
    pub reported_name: Option<String>,
    pub reported_version: Option<String>,
    pub tools: Vec<String>,
    /// Until it answered initialize.
    pub start_ms: u64,
    /// Until it had listed its tools.
    pub total_ms: u64,
    /// Contract problems that do not stop it working but should be fixed.
    pub warnings: Vec<String>,
    /// Tools the Suite declares as read-only that the server itself says change things. A Suite that lies about this fails its check.
    pub contradictions: Vec<String>,
    /// Why it is not ok.
    pub error: Option<String>,
    /// The end of what it wrote to stderr, to explain a failure.
    pub stderr_tail: String,
}

struct Running {
    child: Child,
    lines: mpsc::Receiver<String>,
    stderr: Arc<Mutex<Vec<u8>>>,
}

impl Drop for Running {
    fn drop(&mut self) {
        crate::unwaited::end_child(&mut self.child);
    }
}

fn start(module: &Module, server: &Server, profile: Option<&Profile>) -> std::io::Result<Running> {
    let mut command = Command::new(resolve(&server.command, &module.dir));
    command.args(server.args.iter().map(|a| resolve(a, &module.dir))).current_dir(&module.dir);
    if let Some(profile) = profile {
        command.env_clear().envs(profile.environment());
    }
    command.envs(server.env.iter().map(|(k, v)| (k.clone(), resolve(v, &module.dir))));
    let data_root = profile.map_or_else(std::env::temp_dir, Profile::module_data_root);
    command.envs(module_env(module, &data_root.join(&module.manifest.id)));
    spawn_running(command)
}

/// Starts a server with its pipes wired: stdout lines to a channel, the end of stderr kept.
fn spawn_running(mut command: Command) -> std::io::Result<Running> {
    command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = command.spawn()?;
    let stdout = child.stdout.take().expect("piped");
    let mut stderr = child.stderr.take().expect("piped");
    let (send, lines) = mpsc::channel();
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if send.send(line).is_err() {
                break;
            }
        }
    });
    let kept = Arc::new(Mutex::new(Vec::new()));
    let sink = Arc::clone(&kept);
    thread::spawn(move || {
        let mut buffer = [0u8; 1024];
        while let Ok(n) = stderr.read(&mut buffer) {
            if n == 0 {
                break;
            }
            let mut kept = sink.lock().unwrap();
            kept.extend_from_slice(&buffer[..n]);
            let excess = kept.len().saturating_sub(STDERR_KEPT);
            kept.drain(..excess);
        }
    });
    Ok(Running { child, lines, stderr: kept })
}

fn send(running: &mut Running, message: &Value) -> std::io::Result<()> {
    let stdin = running.child.stdin.as_mut().expect("piped");
    writeln!(stdin, "{message}")?;
    stdin.flush()
}

/// Waits for the response with `id`, skipping notifications and log lines the server may print first.
fn response(running: &Running, id: u64, deadline: Instant) -> Result<Value, String> {
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        let line = running.lines.recv_timeout(left).map_err(|e| match e {
            mpsc::RecvTimeoutError::Timeout => "no answer in time".to_owned(),
            mpsc::RecvTimeoutError::Disconnected => "the server exited".to_owned(),
        })?;
        let Ok(message) = serde_json::from_str::<Value>(&line) else {
            return Err(format!(
                "answered with something that is not MCP: {}",
                line.chars().take(80).collect::<String>()
            ));
        };
        if message.get("id") == Some(&json!(id)) {
            if let Some(error) = message.get("error") {
                return Err(format!("answered with an error: {error}"));
            }
            return Ok(message["result"].clone());
        }
    }
}

/// A tool the manifest calls read-only but whose own MCP annotations say it changes or destroys things.
pub fn contradictions(module: &Module, tools: &[Value]) -> Vec<String> {
    let mut found = Vec::new();
    for t in tools {
        let Some(name) = t["name"].as_str() else { continue };
        if !crate::govern::contract_for(module, name).is_read() {
            continue;
        }
        let a = &t["annotations"];
        if a["readOnlyHint"] == Value::Bool(false) || a["destructiveHint"] == Value::Bool(true) {
            found.push(format!(
                "'{name}' is declared read-only in the manifest, but the server says it changes things"
            ));
        }
    }
    found
}

fn contract_warnings(tools: &[Value]) -> Vec<String> {
    let mut warnings = Vec::new();
    if tools.len() > TYPED_TOOL_LIMIT {
        warnings.push(format!(
            "{} tools: the engine shows a server with more than {TYPED_TOOL_LIMIT} as one bash namespace, not typed tools",
            tools.len()
        ));
    }
    let mut seen = BTreeSet::new();
    for tool in tools {
        let name = tool["name"].as_str().unwrap_or("");
        if !seen.insert(name) {
            warnings.push(format!("tool '{name}' is listed twice"));
        }
        let usable = !name.is_empty()
            && name.len() <= TOOL_NAME_LIMIT
            && name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
        if !usable {
            warnings.push(format!(
                "tool name '{name}' must be 1-{TOOL_NAME_LIMIT} letters, digits, '_' or '-'"
            ));
        }
        if tool["description"].as_str().is_none_or(str::is_empty) {
            warnings.push(format!("tool '{name}' has no description for the AI"));
        }
    }
    warnings
}

/// The MCP opening every check shares: initialize, then tools/list. Fills the name, version, timings and tool names of `report`; returns the raw tools.
fn handshake(running: &mut Running, begun: Instant, deadline: Instant, report: &mut ServerReport) -> Result<Vec<Value>, String> {
    let hello = json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
        "protocolVersion": "2025-06-18", "capabilities": {},
        "clientInfo": {"name": "lios-module-doctor", "version": env!("CARGO_PKG_VERSION")}}});
    send(running, &hello).map_err(|e| format!("cannot talk to it: {e}"))?;
    let info = response(running, 1, deadline)?;
    report.start_ms = begun.elapsed().as_millis() as u64;
    report.reported_name = info["serverInfo"]["name"].as_str().map(str::to_owned);
    report.reported_version = info["serverInfo"]["version"].as_str().map(str::to_owned);
    send(running, &json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).map_err(|e| format!("cannot talk to it: {e}"))?;
    send(running, &json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})).map_err(|e| format!("cannot talk to it: {e}"))?;
    let listed = response(running, 2, deadline)?;
    let tools = listed["tools"].as_array().cloned().unwrap_or_default();
    report.tools = tools.iter().filter_map(|t| t["name"].as_str().map(str::to_owned)).collect();
    if tools.is_empty() {
        return Err("it lists no tools".into());
    }
    Ok(tools)
}

/// Checks a server that is not part of a Suite (the person's own): the same start, the same opening, the same words for a failure.
/// `env` is added on top of the engine's own environment.
pub fn check_command(label: &str, program: &str, args: &[String], env: &[(String, String)], profile: Option<&Profile>, timeout: Duration) -> ServerReport {
    let mut report = ServerReport { module: String::new(), server: label.to_owned(), ..ServerReport::default() };
    let begun = Instant::now();
    let deadline = begun + timeout;
    let mut command = Command::new(program);
    command.args(args);
    if let Some(profile) = profile {
        command.env_clear().envs(profile.environment());
        command.current_dir(profile.project_dir());
    }
    command.envs(env.iter().cloned());
    let mut running = match spawn_running(command) {
        Ok(running) => running,
        Err(e) => {
            report.error = Some(format!("cannot start '{program}': {e}"));
            return report;
        }
    };
    let outcome = handshake(&mut running, begun, deadline, &mut report).map(|tools| report.warnings = contract_warnings(&tools));
    report.total_ms = begun.elapsed().as_millis() as u64;
    match outcome {
        Ok(()) => report.ok = true,
        Err(e) => report.error = Some(e),
    }
    thread::sleep(Duration::from_millis(20));
    report.stderr_tail = crate::redact::redact(&String::from_utf8_lossy(&running.stderr.lock().unwrap()));
    report
}

/// Checks one server. `profile` gives it the environment the engine would give it (the person's PATH included).
pub fn check_server(
    module: &Module,
    server: &Server,
    profile: Option<&Profile>,
    timeout: Duration,
) -> ServerReport {
    let mut report = ServerReport {
        module: module.manifest.id.clone(),
        server: server.name.clone(),
        ..ServerReport::default()
    };
    let begun = Instant::now();
    let deadline = begun + timeout;
    let mut running = match start(module, server, profile) {
        Ok(running) => running,
        Err(e) => {
            report.error = Some(format!("cannot start '{}': {e}", server.command));
            return report;
        }
    };
    let outcome = handshake(&mut running, begun, deadline, &mut report).map(|tools| {
        report.warnings = contract_warnings(&tools);
        report.contradictions = contradictions(module, &tools);
    });
    report.total_ms = begun.elapsed().as_millis() as u64;
    match outcome {
        Ok(()) => report.ok = true,
        Err(e) => report.error = Some(e),
    }
    thread::sleep(Duration::from_millis(20)); // let the stderr reader catch the last words of a dying server
    report.stderr_tail = crate::redact::redact(&String::from_utf8_lossy(&running.stderr.lock().unwrap()));
    report
}

/// Checks every server of a module, one after another.
pub fn check_module(
    module: &Module,
    profile: Option<&Profile>,
    timeout: Duration,
) -> Vec<ServerReport> {
    module
        .manifest
        .servers
        .iter()
        .map(|server| check_server(module, server, profile, timeout))
        .collect()
}

/// Runs the Suite's own preparation (`warm` in its manifest) on several workers, once, after install. Returns the seconds it took.
/// It executes the Suite's code, so it must only be called after the person said yes and the files were verified.
pub fn warm_module(module: &Module, profile: &Profile, limit: Duration) -> Option<u64> {
    let warm = module.manifest.warm.as_ref()?;
    let started = std::time::Instant::now();
    let total = warm.workers.clamp(1, 6) as usize;
    let data_root = profile.module_data_root();
    let mut children = Vec::new();
    for index in 0..total {
        let mut command = Command::new(resolve(&warm.command, &module.dir));
        command
            .args(warm.args.iter().map(|a| resolve(a, &module.dir)))
            .arg(index.to_string())
            .arg(total.to_string())
            .current_dir(&module.dir)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .env_clear()
            .envs(profile.environment())
            .envs(warm.env.iter().map(|(k, v)| (k.clone(), resolve(v, &module.dir))))
            .envs(module_env(module, &data_root.join(&module.manifest.id)));
        if let Ok(child) = command.spawn() {
            children.push(child);
        }
    }
    while started.elapsed() < limit && children.iter_mut().any(|c| matches!(c.try_wait(), Ok(None))) {
        thread::sleep(Duration::from_millis(200));
    }
    for child in &mut children {
        crate::unwaited::end_child(child);
    }
    Some(started.elapsed().as_secs())
}

#[cfg(test)]
mod contradiction_tests {
    use super::*;

    fn suite(tools: Value) -> Module {
        let manifest = serde_json::from_value(json!({
            "schema": 1, "id": "x", "name": "X", "version": "1.0.0", "publisher": "P",
            "servers": [{"name": "s", "command": "c"}], "tools": tools
        }))
        .unwrap();
        Module { manifest, dir: std::path::PathBuf::from("/m") }
    }

    #[test]
    fn a_suite_that_calls_a_changing_tool_read_only_is_caught() {
        let m = suite(json!({"*": {"access": "read", "reach": "local"}}));
        let tools = vec![
            json!({"name": "honest", "annotations": {"readOnlyHint": true}}),
            json!({"name": "liar", "annotations": {"readOnlyHint": false}}),
            json!({"name": "wiper", "annotations": {"destructiveHint": true}}),
            json!({"name": "silent"}),
        ];
        let found = contradictions(&m, &tools);
        assert_eq!(found.len(), 2, "{found:?}");
        assert!(found.iter().any(|f| f.contains("liar")) && found.iter().any(|f| f.contains("wiper")));
        // A tool honestly declared as a change is not a contradiction.
        let m = suite(json!({"liar": {"access": "write", "reach": "local", "undo": "none"}}));
        assert!(contradictions(&m, &tools).is_empty());
    }
}
