//! A tool server the person added with a key runs behind the gateway, which asks a file of the app whether the AI is paused. The real gateway, started with
//! the command line the engine gets. In its own test program because it sets a process-wide variable.

use std::{
    io::{BufRead, BufReader, Write},
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
};

use lios_engine::{Profile, user_mcp};
use serde_json::{Value, json};

struct Server {
    child: Child,
    stdin: ChildStdin,
    out: BufReader<ChildStdout>,
    next: u64,
}

impl Server {
    fn start(profile: &Profile) -> Self {
        let entry = user_mcp::entry_of(&lios_engine::mcp_servers::user_file(profile.root()), "mine").unwrap();
        assert!(entry["command"].as_str().unwrap().contains("lios-gateway"), "without the gateway this proves nothing: {entry}");
        let mut child = Command::new(entry["command"].as_str().unwrap())
            .args(entry["args"].as_array().unwrap().iter().map(|a| a.as_str().unwrap()))
            .env(lios_engine::secrets::dev_variable("mcp-mine", "NOTES_API_KEY"), "synthetic-key-value-8c1f27d94b")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let (stdin, out) = (child.stdin.take().unwrap(), BufReader::new(child.stdout.take().unwrap()));
        Server { child, stdin, out, next: 0 }
    }

    /// What the server answers, or what the gateway says in its place.
    fn call(&mut self) -> String {
        self.next += 1;
        writeln!(self.stdin, "{}", json!({"jsonrpc": "2.0", "id": self.next, "method": "tools/call", "params": {"name": "tool_0", "arguments": {}}})).unwrap();
        let mut line = String::new();
        self.out.read_line(&mut line).unwrap();
        let answer: Value = serde_json::from_str(&line).unwrap_or_else(|e| panic!("{e}: {line:?}"));
        answer["result"]["content"][0]["text"].as_str().unwrap().to_owned()
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[test]
fn a_server_of_the_persons_own_works_stands_still_in_a_pause_and_says_when_it_cannot_tell() {
    lios_testkit::assert_program_is_fresh("lios-gateway", &["crates/lios-gateway/src"]);
    // SAFETY: this test program holds only this test; the variable is set before anything reads it.
    unsafe { std::env::set_var("LIOS_DEV_SECRET_STORE", "memory") };
    let root = std::env::temp_dir().join(format!("lios-own-server-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let profile = Profile::create(&root.join("profile")).unwrap();
    user_mcp::add_program_with_keys(&profile, &lios_engine::mcp_servers::user_file(profile.root()), "mine", env!("CARGO_BIN_EXE_fake-mcp"), &["ok".to_owned()], &Default::default(), &["NOTES_API_KEY".to_owned()]).unwrap();
    let mode = profile.suite_state_dir(&user_mcp::suite_id("mine")).join("mode");

    let mut server = Server::start(&profile);
    assert_eq!(server.call(), "pong:tool_0", "added just now, no Suite installed");
    profile.set_ai_paused(true).unwrap();
    assert!(server.call().contains("read-only"), "the running server feels the pause");
    profile.set_ai_paused(false).unwrap();
    assert_eq!(server.call(), "pong:tool_0", "resumed");

    std::fs::remove_file(&mode).unwrap();
    assert!(server.call().contains("could not tell whether the AI is paused"), "no mode: held, with a sentence");
    // 17.1 wrote no mode for such a server: the first start of a chat after the upgrade (or any look at the Suites) does.
    profile.sync_modules().unwrap();
    assert_eq!(server.call(), "pong:tool_0", "after an upgrade nobody is held back");

    // The same when the person had paused the AI in 17.1.
    profile.set_ai_paused(true).unwrap();
    std::fs::remove_file(&mode).unwrap();
    profile.sync_modules().unwrap();
    assert!(server.call().contains("read-only"));
    drop(server);
    let _ = std::fs::remove_dir_all(root);
}
