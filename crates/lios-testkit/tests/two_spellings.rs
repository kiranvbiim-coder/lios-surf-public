//! One folder with two spellings, as a link gives it: on a Mac /var is one to /private/var, a person has them for a project on another disk. The engine keeps in each chat
//! where it was made, and takes a chat whose folder is spelled in another way than its own for a chat of somewhere else. Whichever spelling the chat was kept
//! with, and whichever the app opens it with, it opens and goes on. Real engine, scripted model.
#![cfg(unix)]

mod common;

use std::{path::{Path, PathBuf}, time::Duration};

use common::*;
use lios_engine::{ConfigStore, EngineProcess, LaunchConfig, ModelRef, bring_chat, list_sessions, session_ops};
use serde_json::json;

const CLAUDE: &str = "11111111-2222-4333-8444-555555555555";

fn model() -> ModelRef {
    ModelRef { provider: "fixture".into(), id: "lios-fixture".into() }
}

/// `project` really, and the same folder by a link.
fn two(w: &World) -> [(&'static str, PathBuf); 2] {
    let link = w.root.join("by-a-link");
    std::os::unix::fs::symlink(&w.project, &link).unwrap();
    assert!(link != w.project && link.canonicalize().unwrap() == w.project.canonicalize().unwrap());
    [("its own name", w.project.clone()), ("the link", link)]
}

/// The app ended and started again, in this spelling of the folder, with no chat open.
fn again(mut w: World, cwd: &Path) -> World {
    let key = w.key();
    let _ = w.process.shutdown(Duration::from_secs(15));
    let (process, events) = EngineProcess::start(LaunchConfig {
        binary: engine().unwrap(),
        profile: w.profile.clone(),
        cwd: Some(cwd.to_path_buf()),
        model: Some(model()),
        api_key: Some(key),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: w.permissions.clone(),
    })
    .unwrap();
    (w.process, w.events) = (process, events);
    w
}

/// Opens the chat, goes on with it, and says what is wrong; "" is nothing.
fn goes_on(w: &World, sessions: &Path, id: &str, was_said: &str) -> String {
    match w.process.handle().open_session(sessions, Some(&model()), Some(id)) {
        Err(e) => return format!("does not open: {e}"),
        Ok(opened) if !opened.resumed => return "opens as a new chat".into(),
        Ok(_) => {}
    }
    let before = w.provider.requests().len();
    w.run("And what comes next?", deny);
    let sent = w.provider.requests()[before..].iter().map(|r| r.body.to_string()).collect::<String>();
    if sent.contains(was_said) && sent.contains("And what comes next?") { String::new() } else { "the AI does not know what was said before".into() }
}

fn none(wrong: Vec<String>, tried: usize) {
    assert!(wrong.is_empty(), "{} of {tried} go wrong:\n{}", wrong.len(), wrong.join("\n"));
}

#[test]
fn a_chat_brought_over_opens_in_a_folder_with_two_spellings() {
    let Some(mut w) = world("two-brought", false, |_, _, _| {}) else { return };
    let (folders, home, store) = (two(&w), w.root.join("person"), ConfigStore::new(engine().unwrap(), w.profile.clone()));
    let file = home.join(format!(".claude/projects/-work-notes/{CLAUDE}.jsonl"));
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(&file, [
        json!({"type": "user", "uuid": "a1", "parentUuid": null, "sessionId": CLAUDE, "cwd": "/work/notes", "timestamp": "2026-12-01T10:00:00.000Z", "message": {"role": "user", "content": "Sort the invoices by month"}}),
        json!({"type": "assistant", "uuid": "a2", "parentUuid": "a1", "sessionId": CLAUDE, "cwd": "/work/notes", "timestamp": "2026-12-01T10:00:05.000Z", "message": {"role": "assistant", "model": "claude-x", "content": [{"type": "text", "text": "They are sorted by month."}]}}),
    ].iter().map(|l| format!("{l}\n")).collect::<String>()).unwrap();
    let mut wrong = Vec::new();
    for (n, (kept, into)) in folders.iter().enumerate() {
        for (m, (opened, cwd)) in folders.iter().enumerate() {
            let sessions = w.profile.sessions_dir().join(format!("brought-{n}{m}"));
            let copy = bring_chat(&store, &home, "claude", CLAUDE, into, &sessions).unwrap();
            w = again(w, cwd);
            let said = goes_on(&w, &sessions, &copy, "They are sorted by month.");
            if !said.is_empty() { wrong.push(format!("brought into {kept}, opened by {opened}: {said}")) }
        }
    }
    none(wrong, 4);
    let _ = w.process.shutdown(Duration::from_secs(15));
    let _ = std::fs::remove_dir_all(&w.root);
}

#[test]
fn a_chat_moved_into_a_folder_with_two_spellings_opens_there() {
    let Some(mut w) = world("two-moved", false, |_, _, _| {}) else { return };
    let old = w.profile.sessions_dir();
    let (folders, from) = (two(&w), w.outside.clone());
    let mut wrong = Vec::new();
    for (n, (kept, into)) in folders.iter().enumerate() {
        for (m, (opened, cwd)) in folders.iter().enumerate() {
            let (first, new) = (old.join(format!("from-{n}{m}")), old.join(format!("moved-{n}{m}")));
            w = again(w, &from);
            w.process.handle().open_session(&first, Some(&model()), None).unwrap();
            w.run("The bank is in Vienna", deny);
            w = again(w, &from);
            let id = list_sessions(&first)[0].id.clone();
            session_ops::move_saved(&first, &new, &id, &from, into, "2026-12-24T09:00:00.000Z", &format!("feedbee{n}{m}"), "").unwrap();
            w = again(w, cwd);
            let said = goes_on(&w, &new, &id, "The bank is in Vienna");
            if !said.is_empty() { wrong.push(format!("moved into {kept}, opened by {opened}: {said}")) }
        }
    }
    none(wrong, 4);
    let _ = w.process.shutdown(Duration::from_secs(15));
    let _ = std::fs::remove_dir_all(&w.root);
}

#[test]
fn an_ordinary_chat_of_a_folder_with_two_spellings_opens_again() {
    let Some(mut w) = world("two-ordinary", false, |_, _, _| {}) else { return };
    let folders = two(&w);
    let mut wrong = Vec::new();
    for (n, (made, first)) in folders.iter().enumerate() {
        for (m, (opened, cwd)) in folders.iter().enumerate() {
            let sessions = w.profile.sessions_dir().join(format!("ordinary-{n}{m}"));
            w = again(w, first);
            w.process.handle().open_session(&sessions, Some(&model()), None).unwrap();
            w.run("The bank is in Vienna", deny);
            w = again(w, cwd);
            let id = list_sessions(&sessions)[0].id.clone();
            let said = goes_on(&w, &sessions, &id, "The bank is in Vienna");
            if !said.is_empty() { wrong.push(format!("made by {made}, opened by {opened}: {said}")) }
        }
    }
    none(wrong, 4);
    let _ = w.process.shutdown(Duration::from_secs(15));
    let _ = std::fs::remove_dir_all(&w.root);
}
