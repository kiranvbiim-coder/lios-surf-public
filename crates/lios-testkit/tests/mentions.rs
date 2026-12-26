//! What the lines behind `@` (src/mentions.ts) do on the REAL pinned engine with the scripted model: each inserted word is checked for its effect.

mod common;

use common::*;
use serde_json::json;

fn result_of(turn: &Turn, tool: &str) -> String {
    tool_results(turn).into_iter().filter(|(name, ..)| name == tool).map(|(.., text)| text).collect::<Vec<_>>().join("\n")
}

const LOOK: &str = r#"TOOLCALL:call:eval {"language":"js","code":"return 'browser is ' + typeof globalThis.browser?.open"}"#;

#[test]
fn the_browser_named_in_a_message_is_there_for_this_chat_though_it_is_off_in_the_settings() {
    let Some(w) = world("mention-browser", true, |profile, _, _| {
        lios_engine::ConfigStore::new(engine().unwrap(), profile.clone()).set("browser.enabled", &json!(false)).unwrap();
    }) else { return };
    let without = result_of(&w.run(&format!("Please {LOOK}"), approve), "eval");
    assert!(without.contains("browser is undefined"), "off at first: {without}");
    let with = result_of(&w.run(&format!("Look at the page with help://eval/browser please\n{LOOK}"), approve), "eval");
    assert!(with.contains("browser is function"), "named, so it is there: {with}");
    w.finish();
}

#[test]
fn another_computer_is_known_by_the_name_in_the_persons_own_ssh_file() {
    let Some(w) = world("mention-ssh", true, |_, _, _| {
        let ssh = lios_testkit::isolate_home().join(".ssh");
        std::fs::create_dir_all(&ssh).unwrap();
        // Nothing is there to answer: the system's `ssh` looks up the real home of this account, not the throwaway one. In the app both are the same.
        std::fs::write(ssh.join("config"), "Host build-box\n  HostName 127.0.0.1\n").unwrap();
    }) else { return };
    let known = result_of(&w.run(r#"Which are there? TOOLCALL:call:read {"path":"ssh://"}"#, approve), "read");
    assert!(known.contains("ssh://build-box/"), "the engine reads the same names: {known}");
    // Without a shared connection (Windows has none) the engine tries the name for longer than a turn may take here, and says nothing of a "master".
    if !cfg!(windows) {
        let turn = w.run(r#"Look at ssh://build-box/etc/hostname TOOLCALL:call:read {"path":"ssh://build-box/etc/hostname"}"#, approve);
        let tried = result_of(&turn, "read");
        assert!(tried.contains("SSH master for build-box"), "it asked the person's own SSH for that name: {tried}");
        assert!(!turn.dialogs.is_empty(), "nobody was asked before the other computer was read");
    }
    // Another computer is never reached without a word of the person: a step there is asked about, and a no holds.
    let no = w.run(r#"Look at ssh://build-box/etc/other TOOLCALL:call:read {"path":"ssh://build-box/etc/other"}"#, |_| lios_engine::DialogAnswer::Value { value: "Deny".into() });
    assert!(!no.dialogs.is_empty() && !result_of(&no, "read").contains("SSH master"), "a no: {}", result_of(&no, "read"));
    w.finish();
}

#[test]
fn a_tool_server_named_in_a_message_is_the_name_its_tools_carry() {
    let Some(w) = world("mention-server", false, |profile, _, _| {
        let file = lios_engine::mcp_servers::user_file(profile.root());
        lios_engine::user_mcp::add_program_with_keys(profile, &file, "Mail-Box", env!("CARGO_BIN_EXE_fake-mcp"), &["ok".into(), "1".into()], &Default::default(), &[]).unwrap();
    }) else { return };
    w.run("Look it up with the Mail-Box tools", approve);
    let last = w.provider.requests().into_iter().filter(|r| r.method == "POST").last().unwrap().body;
    assert!(last["messages"].to_string().contains("with the Mail-Box tools"), "the words reach the AI as they stand");
    let tools = w.offered_tools();
    assert!(tools.iter().any(|t| t.to_lowercase().replace('-', "_").starts_with("mcp__mail_box_")), "and its tools carry the name: {tools:?}");
    w.finish();
}
