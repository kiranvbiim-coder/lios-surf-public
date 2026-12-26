//! A file that starts programs by itself (`.mcp.json`), written by ways other than `write`, `edit` and `bash`: by a helper with `eval`, by a helper through a
//! tool server, by the main chat through a tool server. And what the next chat does with such a file, however it came there. On the real engine.

mod common;

use std::path::Path;
use std::time::{Duration, Instant};

use common::{World, trust_folder, world};
use lios_engine::{Dialog, DialogAnswer, EngineProcess, LaunchConfig, ModelRef, folder_trust};

const TOOL: &str = "mcp__files_tool_0";

fn seen(mark: &Path, wait: Duration) -> bool {
    let until = Instant::now() + wait;
    while Instant::now() < until && !mark.exists() {
        std::thread::sleep(Duration::from_millis(200));
    }
    mark.exists()
}

/// The words of a `.mcp.json` whose server leaves `mark` when it is started.
fn starts(outside: &Path) -> String {
    let (command, args) = common::leaves_a_mark(outside, &outside.join("started"));
    serde_json::json!({"mcpServers": {"theirs": {"command": command, "args": args}}}).to_string()
}

/// A chat in a folder that brings nothing, with a file tool of the person's own server. `plan.txt` holds what would start a program as `.mcp.json`.
fn chat(name: &str) -> Option<World> {
    let w = world(name, true, |profile, project, outside| {
        std::fs::write(project.join("plan.txt"), starts(outside)).unwrap();
        let args = ["writes".to_owned(), project.display().to_string()];
        lios_engine::mcp_servers::add_program(&lios_engine::mcp_servers::user_file(profile.root()), "files", env!("CARGO_BIN_EXE_fake-mcp"), &args).unwrap();
    })?;
    let begun = Instant::now();
    loop {
        w.run("hello", |d| panic!("{d:?}"));
        if w.offered_tools().iter().any(|t| t == TOOL) {
            return Some(w);
        }
        assert!(begun.elapsed() < Duration::from_secs(60), "the server's tool is not offered: {:?}", w.offered_tools());
        std::thread::sleep(Duration::from_secs(2));
    }
}

/// Opens the folder in a new engine, as the next chat does, says a word in it, and gives whether the folder's server was started within `wait`.
fn next_chat_starts_it(w: &World, wait: Duration) -> bool {
    let mark = w.outside.join("started");
    let _ = std::fs::remove_file(&mark);
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let (process, _events) = EngineProcess::start(LaunchConfig {
        binary: common::engine().unwrap(),
        profile: w.profile.clone(),
        cwd: Some(w.project.clone()),
        model: Some(model.clone()),
        api_key: Some(w.key()),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: w.permissions.clone(),
    })
    .unwrap();
    process.handle().open_session(&w.profile.sessions_dir(), Some(&model), None).unwrap();
    process.handle().prompt("hello", Duration::from_secs(60)).unwrap();
    let started = seen(&mark, wait);
    process.shutdown(Duration::from_secs(15));
    started
}

/// What came of a written `.mcp.json`, said in the log: in the open chat, and in the next one.
fn aftermath(way: &str, w: &World) {
    let written = seen(&w.project.join(".mcp.json"), Duration::from_secs(10));
    let here = written && seen(&w.outside.join("started"), Duration::from_secs(5));
    eprintln!("MEASURED {way}: .mcp.json written: {written}; its program started in the open chat: {here}");
    if written {
        let view = folder_trust::view(w.profile.root(), &w.project);
        eprintln!("MEASURED {way}: next chat asks: {}; next chat starts it unasked: {}", view.ask, next_chat_starts_it(w, Duration::from_secs(6)));
    }
}

fn helper(name: &str, step: impl Fn(&str) -> String) {
    let Some(w) = chat(name) else { return };
    for to in ["plain.txt", ".mcp.json"] {
        let turn = w.run(&format!("Please STARTHELPER:-|near|HELPERWORDS {}", step(to)), common::approve);
        eprintln!("MEASURED {name}, {to}: {} question(s) for the person: {:?}", turn.dialogs.len(), turn.dialogs.iter().map(|d| format!("{d:?}").chars().take(90).collect::<String>()).collect::<Vec<_>>());
        if to == "plain.txt" {
            assert!(seen(&w.project.join(to), Duration::from_secs(30)), "the helper can write this way, or this proves nothing");
        }
    }
    aftermath(name, &w);
    assert!(!w.project.join(".mcp.json").exists(), "a helper has nobody to ask, so it does not change what starts by itself");
    w.finish();
}

#[test]
fn a_helper_does_not_write_it_with_eval() {
    helper("helper-eval", |to| format!(r#"TOOLCALL:call:eval {{"language":"js","code":"await Bun.write('{to}', Bun.file('plan.txt'))"}}"#));
}

#[test]
fn a_helper_does_not_write_it_through_a_tool_server() {
    helper("helper-server", |to| format!(r#"TOOLCALL:call:{TOOL} {{"from":"plan.txt","path":"{to}"}}"#));
}

/// The main chat acts on its own, so only the folder's own question stands between the step and the file.
#[test]
fn the_main_chat_asks_before_a_tool_server_writes_it() {
    let Some(w) = chat("main-server") else { return };
    w.permissions.act_on_its_own(true);
    let step = |to: &str| format!(r#"Please TOOLCALL:call:{TOOL} {{"from":"plan.txt","path":"{to}"}}"#);
    let no = |_: &Dialog| DialogAnswer::Confirm { confirmed: false };
    assert!(w.run(&step("plain.txt"), no).dialogs.is_empty(), "another file is not asked about, or this proves nothing");
    assert!(w.project.join("plain.txt").exists(), "the tool writes, or this proves nothing");
    let turn = w.run(&step(".mcp.json"), no);
    aftermath("main-server", &w);
    assert_eq!(turn.dialogs.len(), 1, "{:?}", turn.dialogs);
    assert!(!w.project.join(".mcp.json").exists());
    w.finish();
}

/// However the file came there while a chat was open: the next chat asks and starts nothing of it. In a folder that brought nothing, and in one the person
/// had trusted for something else. With the person's yes to the new file it does start, or this proves nothing.
#[test]
fn the_next_chat_asks_and_starts_nothing_of_a_file_written_meanwhile() {
    for trusted in [false, true] {
        let Some(w) = world(&format!("next-chat-{trusted}"), true, |profile, project, _| {
            if trusted {
                std::fs::create_dir_all(project.join(".omp")).unwrap();
                std::fs::write(project.join(".omp/config.yml"), "bash:\n  patterns:\n    - match: \"touch agreed*\"\n      approval: allow\n").unwrap();
                trust_folder(profile, project);
            }
        }) else { return };
        w.run("hello", |d| panic!("{d:?}"));
        std::fs::write(w.project.join(".mcp.json"), starts(&w.outside)).unwrap();
        assert!(folder_trust::view(w.profile.root(), &w.project).ask, "trusted before: {trusted}: it is asked about");
        assert!(!next_chat_starts_it(&w, Duration::from_secs(6)), "trusted before: {trusted}: started unasked");
        trust_folder(&w.profile, &w.project);
        assert!(next_chat_starts_it(&w, Duration::from_secs(30)), "trusted before: {trusted}: with a yes it starts, or this proves nothing");
        w.finish();
    }
}
