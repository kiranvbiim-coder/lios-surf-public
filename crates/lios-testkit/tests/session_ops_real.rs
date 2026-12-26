//! Renaming and deleting a SAVED chat from the list, on the real pinned engine: the engine opens a chat the host renamed and reads the new name
//! as its own, with the conversation intact; a chat the host deleted cannot be opened. The rename of an OPEN chat goes through the engine's
//! `set_session_name` and lands in the same place on disk.

mod common;

use common::*;
use lios_engine::{ModelRef, session_ops};

fn model() -> ModelRef {
    ModelRef { provider: "fixture".into(), id: "lios-fixture".into() }
}

#[test]
fn a_chat_renamed_while_closed_opens_with_the_new_name_and_its_conversation_and_a_deleted_one_does_not_open() {
    let Some(w) = world("session-ops", false, |_, _, _| {}) else { return };
    let turn = w.run("hello from the first chat", approve);
    assert!(!turn.events.is_empty());
    let handle = w.process.handle();
    let sessions = w.profile.sessions_dir();
    let id = lios_engine::list_sessions(&sessions)[0].id.clone();
    // What the engine itself writes for a rename of the open chat (so ours can be compared with it).
    handle.command("set_session_name", serde_json::json!({"name": "Named by the engine"})).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(800));
    let file = lios_engine::list_sessions(&sessions)[0].file.clone();
    let engine_text = std::fs::read_to_string(&file).unwrap();
    let engine_entry: serde_json::Value = engine_text.lines().filter_map(|l| serde_json::from_str(l).ok()).filter(|v: &serde_json::Value| v["type"] == "title_change").last().expect("the engine wrote a title_change entry");
    assert_eq!(lios_engine::list_sessions(&sessions)[0].title, "Named by the engine", "the host's list reads the engine's own rename");
    assert_eq!((engine_entry["source"].as_str(), engine_entry["title"].as_str()), (Some("user"), Some("Named by the engine")));

    // Close the engine, rename the saved chat as the host does, and open it in a fresh engine process.
    let key = w.key();
    let _ = w.process.shutdown(std::time::Duration::from_secs(15));
    session_ops::rename_saved(&sessions, &id, "Bond pricing, Q4", "2026-12-21T09:00:00.000Z", "feedbeef").unwrap();
    let (process, _events) = lios_engine::EngineProcess::start(lios_engine::LaunchConfig {
        binary: engine().unwrap(),
        profile: w.profile.clone(),
        cwd: Some(w.project.clone()),
        model: Some(model()),
        api_key: Some(key),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: std::time::Duration::from_secs(60),
        permissions: w.permissions.clone(),
    })
    .unwrap();
    let handle = process.handle();
    let opened = handle.open_session(&sessions, Some(&model()), Some(&id)).unwrap();
    assert!(opened.resumed, "the engine opens the renamed chat: {opened:?}");
    let view = handle.session_view().unwrap();
    assert_eq!(view["sessionName"], "Bond pricing, Q4", "{view}");
    let said = handle.history().unwrap_or_default();
    assert!(serde_json::to_string(&said).unwrap().contains("hello from the first chat"), "the conversation is intact");
    // The chat still works after the rename.
    let result = handle.prompt("and a second message", std::time::Duration::from_secs(60)).unwrap();
    assert_eq!(result.status.as_deref(), Some("completed"), "{result:?}");

    // Delete it (after leaving it): gone from the list, and the engine will not open it.
    handle.open_session(&sessions, Some(&model()), None).unwrap();
    session_ops::delete_saved(&sessions, &w.profile.root().join("config/agent"), &id, |p| if p.is_dir() { std::fs::remove_dir_all(p) } else { std::fs::remove_file(p) }.map_err(|e| e.to_string())).unwrap();
    assert!(lios_engine::list_sessions(&sessions).iter().all(|s| s.id != id));
    assert!(handle.open_session(&sessions, Some(&model()), Some(&id)).is_err(), "a deleted chat does not open");
    let _ = process.shutdown(std::time::Duration::from_secs(15));
    let _ = std::fs::remove_dir_all(&w.root);
}

/// `/wt` and `/move`: the engine opens the chat in the other folder as its own, the AI knows where it works now and what was said before, and a step is done there.
#[test]
fn a_chat_that_was_moved_goes_on_in_the_other_folder() {
    let Some(mut w) = world("session-move", false, |_, _, _| {}) else { return };
    w.run("The bank is in Vienna", approve);
    let (old, new) = (w.profile.sessions_dir(), w.profile.sessions_dir().join("the-other"));
    let id = lios_engine::list_sessions(&old)[0].id.clone();
    let key = w.key();
    let _ = w.process.shutdown(std::time::Duration::from_secs(15));
    let folder = w.root.join("ideas");
    std::fs::create_dir_all(&folder).unwrap();
    // As the app keeps every folder (projects.rs `add`): the engine refuses a chat whose folder is spelled in another way, as with the short names of Windows.
    let folder = lios_engine::project_path::ordinary(folder.canonicalize().unwrap());
    session_ops::move_saved(&old, &new, &id, &w.project, &folder, "2026-12-24T09:00:00.000Z", "feedbeef", "").unwrap();
    assert!(lios_engine::list_sessions(&old).iter().all(|s| s.id != id) && lios_engine::list_sessions(&new).iter().any(|s| s.id == id));
    let (process, events) = lios_engine::EngineProcess::start(lios_engine::LaunchConfig {
        binary: engine().unwrap(),
        profile: w.profile.clone(),
        cwd: Some(folder.clone()),
        model: Some(model()),
        api_key: Some(key),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: std::time::Duration::from_secs(60),
        permissions: w.permissions.clone(),
    })
    .unwrap();
    let handle = process.handle();
    assert!(handle.open_session(&new, Some(&model()), Some(&id)).unwrap().resumed);
    let before = w.provider.requests().len();
    (w.process, w.events) = (process, events);
    // The step asks first, as in any chat.
    assert_eq!(w.run("Please TOOLCALL:write:made-after.txt", approve).dialogs.len(), 1);
    let sent = w.provider.requests()[before..].iter().map(|r| r.body.to_string()).collect::<String>();
    assert!(sent.contains("The bank is in Vienna") && sent.contains("This chat was moved from"), "the AI was not told: {sent}");
    assert!(folder.join("made-after.txt").exists() && !w.project.join("made-after.txt").exists(), "the step was done in the old folder");
    let _ = w.process.shutdown(std::time::Duration::from_secs(15));
    let _ = std::fs::remove_dir_all(&w.root);
}
