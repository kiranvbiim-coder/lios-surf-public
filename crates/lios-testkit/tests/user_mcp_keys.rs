//! A key for the person's own MCP server is typed only into the app's secret field: it lives in the password store, reaches the server through the
//! gateway program (never the engine, the files or the command line), and is cleaned out of everything the server says on the way back.
//! Debug builds use the development hand-over (`LIOS_DEV_SECRET_STORE=memory`), which stands in for the password store; the value is synthetic.
//! In its own test program because it sets process-wide variables.

mod common;

use common::*;
use lios_engine::{UiEvent, secrets::SuiteSecretStore, user_mcp};

const FAKE_MCP: &str = env!("CARGO_BIN_EXE_fake-mcp");
const KEY: &str = "synthetic-key-value-8c1f27d94b";

fn add(profile: &lios_engine::Profile) {
    let args = ["echo-env".to_owned(), "NOTES_API_KEY".to_owned()];
    user_mcp::add_program_with_keys(profile, &lios_engine::mcp_servers::user_file(profile.root()), "mine", FAKE_MCP, &args, &Default::default(), &["NOTES_API_KEY".to_owned()]).unwrap();
}

#[test]
fn a_key_reaches_the_server_alone_and_never_the_screen_the_files_or_the_model() {
    // SAFETY: this test program holds only this test; the variables are set before anything reads them.
    unsafe {
        std::env::set_var("LIOS_DEV_SECRET_STORE", "memory");
        std::env::set_var(lios_engine::secrets::dev_variable("mcp-mine", "NOTES_API_KEY"), KEY);
    }
    let store = lios_engine::secrets::MemoryStore::default();
    let Some(w) = world("user-mcp-keys", false, |profile, _, _| {
        add(profile);
        let file = lios_engine::mcp_servers::user_file(profile.root());
        // not saved yet: the screen says so and nothing starts
        let s = user_mcp::check_entry(profile, &file, "mine", &store, std::time::Duration::from_secs(5));
        assert_eq!((s.state.as_str(), s.missing_keys.as_slice()), ("needs-keys", &["NOTES_API_KEY".to_owned()][..]), "{s:?}");
        store.set(&user_mcp::suite_id("mine"), "NOTES_API_KEY", KEY).unwrap();
        assert_eq!(user_mcp::key_states(&file, "mine", &store), [("NOTES_API_KEY".to_owned(), true)]);
        let s = user_mcp::check_entry(profile, &file, "mine", &store, std::time::Duration::from_secs(10));
        assert_eq!(s.state, "ok", "{s:?}");
    }) else { return };
    let turn = w.run("TOOLCALL:call:mcp__mine_tool_0 {}", approve);
    let answered: Vec<String> = turn.events.iter().filter_map(|e| if let UiEvent::ToolEnd { view, .. } = e { Some(lios_testkit::step_text(view)) } else { None }).collect();
    assert!(answered.iter().any(|o| o.contains("env:NOTES_API_KEY=")), "the server ran and answered: {answered:?}");
    assert!(answered.iter().all(|o| !o.contains(KEY)), "the key is cleaned out of the answer: {answered:?}");
    assert!(answered.iter().any(|o| o.contains("hidden")), "and says it was hidden: {answered:?}");
    let sent: String = w.provider.requests().into_iter().map(|r| r.body.to_string()).collect();
    assert!(!sent.contains(KEY), "the model was never sent the key");
    for file in ["config/agent/mcp.json"] {
        let text = std::fs::read_to_string(w.profile.root().join(file)).unwrap();
        assert!(!text.contains(KEY), "{file} holds no key");
    }
    assert!(std::fs::read_to_string(w.profile.root().join("config/agent/mcp.json")).unwrap().contains("--secret-required"), "the engine starts it through the gateway");
    w.finish();
}
