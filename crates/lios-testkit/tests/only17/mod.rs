//! What only 17 writes: a step cut off in the middle, an account chosen for a chat, a choice for a folder.
use std::{path::Path, time::{Duration, Instant}};

use lios_engine::{EngineProcess, EventReceiver, ModelRef, accounts, folder_trust, session_ops};
use serde_json::{Value, json};

pub fn seen(data: &Path, root: &Path, project: &Path) -> Value {
    let chats: Value = std::fs::read(data.join("account-pins.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);
    let choices: Value = std::fs::read(root.join("config/folder-choices.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);
    json!({"account_pins": chats, "folder_choices": choices, "opens_without": folder_trust::opens_without(root, project)})
}

pub fn work(data: &Path, root: &Path, project: &Path, sessions: &Path, model: &ModelRef, step: &str, start: &dyn Fn() -> (EngineProcess, EventReceiver)) {
    let (process, _events) = start();
    let handle = process.handle();
    let id = handle.open_session(sessions, Some(model), None).unwrap().id;
    let mark = project.join(format!("cut-{step}.txt"));
    let turn = std::thread::spawn({
        let (handle, file) = (handle.clone(), format!("cut-{step}.txt"));
        move || handle.prompt(&format!("Please TOOLCALL:bash:echo begun >> {file}; sleep 40"), Duration::from_secs(60))
    });
    let begun = Instant::now();
    while !mark.exists() {
        assert!(begun.elapsed() < Duration::from_secs(40), "the step never began");
        std::thread::sleep(Duration::from_millis(100));
    }
    assert_eq!(unsafe { libc::kill(process.info().pid as i32, libc::SIGKILL) }, 0);
    let _ = turn.join();
    drop(process);
    // 17 opens it again and notes the cut in the chat.
    let (process, _events) = start();
    assert!(process.handle().open_session(sessions, Some(model), Some(&id)).unwrap().resumed);
    let _ = process.handle().prompt("Please say hello after the cut", Duration::from_secs(60));
    process.shutdown(Duration::from_secs(20));
    let file = lios_engine::list_sessions(sessions).into_iter().find(|s| s.id == id).unwrap().file;
    println!("the cut is noted in the chat: {}", std::fs::read_to_string(file).unwrap().contains("lios-cut-off"));
    session_ops::rename_saved(sessions, &id, &format!("forms {step} cut"), "2026-12-23T08:00:01.000Z", &format!("name-cut-{step}")).unwrap();
    accounts::remember_pin(data, &id, "openai-codex", Some(1)).unwrap();
    std::fs::write(project.join(".mcp.json"), r#"{"mcpServers":{}}"#).unwrap();
    let shown = folder_trust::view(root, project);
    folder_trust::choose(root, project, folder_trust::Choice::Trust, &shown.fingerprint).unwrap();
}
