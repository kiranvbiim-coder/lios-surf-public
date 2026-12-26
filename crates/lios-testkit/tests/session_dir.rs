//! Where the engine writes a chat's file. The app passes `sessions/<project>` to `open_session` and lists chats there; every chat file must land in
//! that folder, and reopening a chat by its id must work. (A file in the engine's own default folder is invisible to the list, and the engine
//! refuses to reopen its id: "Session id ... is already in use".)

mod common;

use common::*;
use lios_engine::{EngineProcess, LaunchConfig, ModelRef};
use std::path::{Path, PathBuf};
use std::time::Duration;

fn model() -> ModelRef {
    ModelRef { provider: "fixture".into(), id: "lios-fixture".into() }
}

fn jsonl_under(root: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(root) else { return };
    for e in entries.flatten() {
        let p = e.path();
        if p.is_dir() {
            jsonl_under(&p, out);
        } else if p.extension().is_some_and(|x| x == "jsonl") && p.file_name().is_some_and(|n| n.to_string_lossy().contains('_')) {
            out.push(p);
        }
    }
}

#[test]
fn every_chat_file_is_written_to_the_folder_the_app_passed_and_reopens_by_its_id() {
    let Some(w) = world("session-dir", false, |_, _, _| {}) else { return };
    // As the app does: its own per-project folder, never the engine's default one.
    let sessions = w.profile.sessions_dir().join("project-a");
    std::fs::create_dir_all(&sessions).unwrap();
    // A fresh engine whose first call is the app's open_session (the engine has made no chat of its own folder choice yet).
    let (process, _events) = EngineProcess::start(LaunchConfig {
        binary: engine().unwrap(),
        profile: w.profile.clone(),
        cwd: Some(w.project.clone()),
        model: Some(model()),
        api_key: Some(w.key()),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: w.permissions.clone(),
    })
    .unwrap();
    let handle = process.handle();
    let first = handle.open_session(&sessions, Some(&model()), None).unwrap();
    handle.prompt("first chat, first message", Duration::from_secs(60)).unwrap();
    // "New chat" with a chat already there: the host asks the engine for a fresh session after open_session.
    let second = handle.open_session(&sessions, Some(&model()), None).unwrap();
    assert_ne!(first.id, second.id, "a new chat is a new id");
    handle.prompt("second chat, first message", Duration::from_secs(60)).unwrap();
    let mut files = Vec::new();
    jsonl_under(&w.profile.root().join("sessions"), &mut files);
    jsonl_under(&w.profile.root().join("config"), &mut files);
    let flat_world_chat = w.profile.sessions_dir(); // the harness's own first engine opened its chat here
    let outside: Vec<&PathBuf> = files.iter().filter(|f| !f.starts_with(&sessions) && f.parent() != Some(flat_world_chat.as_path())).collect();
    eprintln!("chat files: {:#?}", files);
    assert!(outside.is_empty(), "chat files outside the folder the app passed: {outside:?}");
    let listed: Vec<String> = lios_engine::list_sessions(&sessions).into_iter().map(|s| s.id).collect();
    assert!(listed.contains(&first.id) && listed.contains(&second.id), "both chats are listed: {listed:?} vs {} {}", first.id, second.id);
    // Reopening the second chat by id works.
    let again = handle.open_session(&sessions, Some(&model()), Some(&second.id));
    assert!(again.as_ref().is_ok_and(|o| o.resumed), "{again:?}");
    let _ = process.shutdown(Duration::from_secs(20));
}

fn fresh_engine(w: &World) -> EngineProcess {
    EngineProcess::start(LaunchConfig {
        binary: engine().unwrap(),
        profile: w.profile.clone(),
        cwd: Some(w.project.clone()),
        model: Some(model()),
        api_key: Some(w.key()),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: w.permissions.clone(),
    })
    .unwrap()
    .0
}

fn file_now(h: &lios_engine::EngineHandle, root: &Path) -> String {
    h.command("get_state", serde_json::json!({})).map(|s| s["sessionFile"].as_str().unwrap_or("").replace(root.to_string_lossy().as_ref(), "").replace('\\', "/")).unwrap_or_default()
}

/// The app's own sequences, each on a fresh engine: a new chat in a folder that already holds a chat must be written to that folder (the engine's own
/// default folder is not the one the app lists and reopens from), and every chat reopens by its id after a relaunch.
#[test]
fn a_new_chat_after_a_relaunch_is_written_to_the_apps_folder_and_reopens_by_its_id() {
    let Some(w) = world("session-dir-seq", false, |_, _, _| {}) else { return };
    let root = w.profile.root().to_path_buf();
    let sessions = root.join("sessions/project-c");
    std::fs::create_dir_all(&sessions).unwrap();
    // 1. First ever launch for the project: no chat yet.
    let e1 = fresh_engine(&w);
    let h = e1.handle();
    let a = h.open_session(&sessions, Some(&model()), None).unwrap();
    h.prompt("hello one", Duration::from_secs(60)).unwrap();
    let _ = e1.shutdown(Duration::from_secs(20));
    // 2. Relaunch with "new chat" while a chat is already there.
    let e2 = fresh_engine(&w);
    let h = e2.handle();
    let b = h.open_session(&sessions, Some(&model()), None).unwrap();
    assert_ne!(a.id, b.id, "a new chat is a new id");
    assert!(file_now(&h, &root).starts_with("/sessions/project-c/"), "the new chat's file is outside the app's folder: {}", file_now(&h, &root));
    h.prompt("hello two", Duration::from_secs(60)).unwrap();
    let _ = e2.shutdown(Duration::from_secs(20));
    // 3. Relaunch and reopen that second chat by its id, and carry on in it.
    let e3 = fresh_engine(&w);
    let h = e3.handle();
    let c = h.open_session(&sessions, Some(&model()), Some(&b.id));
    assert!(c.as_ref().is_ok_and(|o| o.resumed), "the second chat does not reopen: {c:?}");
    h.prompt("hello three", Duration::from_secs(60)).unwrap();
    let _ = e3.shutdown(Duration::from_secs(20));
    let listed: Vec<String> = lios_engine::list_sessions(&sessions).into_iter().map(|s| s.id).collect();
    assert_eq!(listed.len(), 2, "two chats, listed once each: {listed:?}");
    let mut files = Vec::new();
    jsonl_under(&root.join("config"), &mut files);
    assert!(files.iter().all(|f| !f.to_string_lossy().contains(&b.id) && !f.to_string_lossy().contains(&a.id)), "chat files in the engine's default folder: {files:?}");
}
