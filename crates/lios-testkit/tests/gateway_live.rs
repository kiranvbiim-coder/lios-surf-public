//! Pause AI and an ended licence reach a gateway that is already running, without a restart: the host rewrites the Suite's mode
//! and the very next call is refused (or allowed again).

use std::{
    io::{BufRead, BufReader, Write},
    process::{Command, Stdio},
};

use lios_engine::Profile;
use serde_json::{Value, json};

const SERVER: &str = r#"
import sys, json
for line in sys.stdin:
    m = json.loads(line)
    if m.get("method") == "tools/call":
        print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": {"content": [{"type": "text", "text": m["params"]["name"] + " done"}]}}), flush=True)
    elif m.get("id") is not None:
        print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": {}}), flush=True)
"#;

#[test]
fn pause_ai_flips_a_running_gateway_to_read_only_and_back_without_a_restart() {
    let root = std::env::temp_dir().join(format!("lios-live-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let profile = Profile::create(&root.join("profile")).unwrap();
    let module = root.join("modules/notes");
    std::fs::create_dir_all(&module).unwrap();
    std::fs::write(module.join("s.py"), SERVER).unwrap();
    std::fs::write(
        module.join("module.json"),
        r#"{"schema":1,"id":"notes","name":"Notes","version":"1.0.0","publisher":"x","servers":[{"name":"s","command":"python3","args":["./s.py"]}],
            "tools":{"look":{"access":"read","reach":"local"},"add":{"access":"write","reach":"local","undo":"none"}}}"#,
    )
    .unwrap();
    profile.sync_modules().unwrap();
    // The exact command line the engine is given for this Suite's server.
    let config: Value = serde_json::from_str(&std::fs::read_to_string(root.join("profile/config/agent/.mcp.json")).unwrap()).unwrap();
    let entry = &config["mcpServers"]["notes-s"];
    assert!(entry["command"].as_str().unwrap().contains("lios-gateway"), "without the gateway this proves nothing: cargo build -p lios-gateway");
    let mut child = Command::new(entry["command"].as_str().unwrap())
        .args(entry["args"].as_array().unwrap().iter().map(|a| a.as_str().unwrap()))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("the gateway must be built (cargo build -p lios-gateway)");
    let mut stdin = child.stdin.take().unwrap();
    let mut out = BufReader::new(child.stdout.take().unwrap());
    let mut next = 0;
    let mut call = |tool: &str| -> Value {
        next += 1;
        writeln!(stdin, "{}", json!({"jsonrpc": "2.0", "id": next, "method": "tools/call", "params": {"name": tool, "arguments": {}}})).unwrap();
        let mut line = String::new();
        out.read_line(&mut line).unwrap();
        serde_json::from_str(&line).unwrap()
    };
    let refused = |v: &Value| v.pointer("/result/isError").and_then(Value::as_bool) == Some(true);

    assert!(!refused(&call("add")), "a change goes through normally");
    profile.set_ai_paused(true).unwrap();
    assert!(refused(&call("add")), "paused: the same running gateway now refuses the change");
    assert!(!refused(&call("look")), "paused: reading still works");
    profile.set_ai_paused(false).unwrap();
    assert!(!refused(&call("add")), "resumed: changes go through again");
    let _ = child.kill();
    let _ = std::fs::remove_dir_all(root);
}
