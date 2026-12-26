//! A user's own stdio MCP server, added to the profile's `mcp.json` (the engine's own user config file), is offered to the model by the REAL pinned
//! engine and its tool runs. The model is the scripted fixture.

mod common;

use common::*;
use serde_json::{Value, json};

const FAKE_MCP: &str = env!("CARGO_BIN_EXE_fake-mcp");

fn offered(w: &World) -> Vec<String> {
    let mut names = Vec::new();
    for r in w.provider.requests().into_iter().filter(|r| r.method == "POST") {
        for t in r.body["tools"].as_array().cloned().unwrap_or_default() {
            if let Some(n) = t["function"]["name"].as_str().or_else(|| t["name"].as_str()) {
                if !names.contains(&n.to_owned()) {
                    names.push(n.to_owned());
                }
            }
        }
    }
    names
}

#[test]
fn a_hand_written_mcp_json_is_left_alone_until_the_screen_is_used() {
    let Some(w) = world("user-mcp-hand", false, |profile, _, _| {
        let file = profile.root().join("config/agent/mcp.json");
        std::fs::write(&file, json!({"mcpServers": {"hand": {"type": "stdio", "command": FAKE_MCP, "args": ["ok", "1"]}}}).to_string()).unwrap();
    }) else { return };
    w.run("hello", approve);
    assert!(offered(&w).contains(&"mcp__hand_tool_0".to_owned()), "the engine reads the file the host did not touch");
    w.finish();
}

fn file(profile: &lios_engine::Profile) -> std::path::PathBuf {
    lios_engine::mcp_servers::user_file(profile.root())
}

fn add(profile: &lios_engine::Profile, name: &str, command: &str, args: &[&str]) {
    let args: Vec<String> = args.iter().map(|a| (*a).to_owned()).collect();
    lios_engine::user_mcp::add_program_with_keys(profile, &file(profile), name, command, &args, &Default::default(), &[]).unwrap();
}

#[test]
fn a_server_added_through_the_host_is_offered_to_the_model_and_its_tool_runs() {
    let Some(w) = world("user-mcp-add", false, |profile, _, _| add(profile, "mine", FAKE_MCP, &["ok", "2"])) else { return };
    let turn = w.run("TOOLCALL:call:mcp__mine_tool_0 {}", approve);
    let names = offered(&w);
    assert!(names.contains(&"mcp__mine_tool_0".to_owned()) && names.contains(&"mcp__mine_tool_1".to_owned()), "{names:?}");
    let ran = turn.events.iter().any(|e| matches!(e, lios_engine::UiEvent::ToolEnd { view, .. } if lios_testkit::step_text(view).contains("pong:tool_0")));
    assert!(ran, "the server's tool ran and its answer came back: {:#?}", turn.events.iter().filter(|e| matches!(e, lios_engine::UiEvent::ToolEnd { .. } | lios_engine::UiEvent::ToolStart { .. })).collect::<Vec<_>>());
    w.finish();
}

#[test]
fn status_and_tool_count_follow_the_file_off_and_broken_say_why() {
    let root = std::env::temp_dir().join(format!("lios-user-mcp-list-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let profile = lios_engine::Profile::create(&root.join("profile")).unwrap();
    let store = lios_engine::secrets::MemoryStore::default();
    let check = |name: &str| lios_engine::user_mcp::check_entry(&profile, &file(&profile), name, &store, std::time::Duration::from_secs(10));
    add(&profile, "mine", FAKE_MCP, &["ok", "3"]);
    let status = check("mine");
    assert_eq!(status.state, "ok", "{status:?}");
    assert_eq!(status.tools, ["tool_0", "tool_1", "tool_2"]);
    lios_engine::mcp_servers::set_enabled(&file(&profile), "mine", false).unwrap();
    assert_eq!(check("mine").state, "off");
    lios_engine::mcp_servers::set_enabled(&file(&profile), "mine", true).unwrap();
    add(&profile, "gone", "/no/such/program", &[]);
    let status = check("gone");
    assert_eq!(status.state, "broken");
    assert!(status.problem.unwrap().contains("cannot start"));
    lios_engine::mcp_servers::add_web(&file(&profile), "wiki", "https://wiki.example.com/mcp").unwrap();
    assert_eq!(check("wiki").state, "web", "an address is not started by the host");
    assert_eq!(check("nothing").state, "broken");
    let _ = std::fs::remove_dir_all(root);
}
