//! What the engine itself can do in its terminal only, and does here with its own code (engine_job.rs): chats of other programs are copied in and gone on
//! with, and what the AI remembers is listed, rewritten and forgotten. Real engine, scripted model, made-up chats.

mod common;

use std::{path::Path, time::Duration};

use common::*;
use lios_engine::{ConfigStore, MemoryChange, ModelRef, bring_chat, change_memory, list_sessions, memories, other_chats, other_programs, usage_days};
use serde_json::{Value, json};

const CLAUDE: &str = "11111111-2222-4333-8444-555555555555";
const CODEX: &str = "01999999-aaaa-7bbb-8ccc-dddddddddddd";
const AGY: &str = "aaaaaaaa-1111-4222-8333-bbbbbbbbbbbb";
const TERMINAL: &str = "0199aaaa-1111-7222-8333-444444444444";
const PICTURE: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

fn lines(file: &Path, all: &[Value]) {
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(file, all.iter().map(|l| format!("{l}\n")).collect::<String>()).unwrap();
}

/// The app opens a saved chat with the model that is chosen now: the one of the other program may not be there.
fn model() -> ModelRef {
    ModelRef { provider: "fixture".into(), id: "lios-fixture".into() }
}

/// The home of a person who has used three programs.
fn person(home: &Path) {
    lines(&home.join(format!(".claude/projects/-work-notes/{CLAUDE}.jsonl")), &[
        json!({"type": "user", "uuid": "a1", "parentUuid": null, "sessionId": CLAUDE, "cwd": "/work/notes", "timestamp": "2026-12-01T10:00:00.000Z", "message": {"role": "user", "content": "Sort the invoices by month"}}),
        json!({"type": "assistant", "uuid": "a2", "parentUuid": "a1", "sessionId": CLAUDE, "cwd": "/work/notes", "timestamp": "2026-12-01T10:00:05.000Z", "message": {"role": "assistant", "model": "claude-x", "content": [{"type": "text", "text": "They are sorted by month."}]}}),
    ]);
    lines(&home.join(format!(".codex/sessions/2026/12/02/rollout-2026-12-02T10-00-00-{CODEX}.jsonl")), &[
        json!({"timestamp": "2026-12-02T10:00:00.000Z", "type": "session_meta", "payload": {"id": CODEX, "timestamp": "2026-12-02T10:00:00.000Z", "cwd": "/work/letters", "originator": "codex_cli_rs", "cli_version": "0.1"}}),
        json!({"timestamp": "2026-12-02T10:00:01.000Z", "type": "response_item", "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": "Write the letter to the bank"}]}}),
        json!({"timestamp": "2026-12-02T10:00:02.000Z", "type": "event_msg", "payload": {"type": "user_message", "message": "Write the letter to the bank"}}),
        json!({"timestamp": "2026-12-02T10:00:04.000Z", "type": "response_item", "payload": {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": "The letter is written."}]}}),
    ]);
    // As Antigravity 1.5 writes it (the engine's agy-session-store.ts): what was typed stands inside a mark of its own, beside words of the program.
    let agy = home.join(".gemini/antigravity-cli");
    lines(&agy.join("history.jsonl"), &[json!({"conversationId": AGY, "display": "Compare the two offers", "workspace": "/work/offers", "timestamp": "2026-12-03T09:00:00.000Z"})]);
    lines(&agy.join(format!("brain/{AGY}/.system_generated/logs/transcript_full.jsonl")), &[
        json!({"step_index": 0, "type": "USER_INPUT", "source": "USER_EXPLICIT", "status": "DONE", "created_at": "2026-12-03T09:00:00.000Z", "content": "<USER_REQUEST>\nCompare the two offers\n</USER_REQUEST>\n<METADATA>of the program</METADATA>"}),
        json!({"step_index": 1, "type": "PLANNER_RESPONSE", "source": "MODEL", "status": "DONE", "created_at": "2026-12-03T09:00:03.000Z", "model": "gemini-x", "content": "", "tool_calls": [{"name": "view_file", "args": {"path": "/work/offers/a.txt"}}]}),
        json!({"step_index": 2, "type": "VIEW_FILE", "source": "MODEL", "status": "DONE", "created_at": "2026-12-03T09:00:04.000Z", "content": "Created At: 2026-12-03T09:00:04Z\nThe first costs 40."}),
        json!({"step_index": 3, "type": "PLANNER_RESPONSE", "source": "MODEL", "status": "DONE", "created_at": "2026-12-03T09:00:06.000Z", "model": "gemini-x", "content": "The first offer is cheaper."}),
    ]);
    lines(&home.join(format!(".omp/agent/sessions/-work-plan/2026-12-03T10-00-00-000Z_{TERMINAL}.jsonl")), &[
        json!({"type": "session", "version": 3, "id": TERMINAL, "timestamp": "2026-12-03T10:00:00.000Z", "cwd": "/work/plan", "additionalDirectories": ["/secret/place"]}),
        json!({"type": "message", "id": "m1", "parentId": null, "timestamp": "2026-12-03T10:00:01.000Z", "message": {"role": "user", "content": [{"type": "text", "text": "Plan the trip"}], "timestamp": 1_796_292_001_000_u64}}),
        json!({"type": "message", "id": "m2", "parentId": "m1", "timestamp": "2026-12-03T10:00:02.000Z", "message": {"role": "assistant", "content": [{"type": "text", "text": "The trip is planned."}], "api": "openai-responses", "provider": "p", "model": "m", "usage": {"input": 10, "output": 2, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 12, "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0.5}}, "stopReason": "stop", "timestamp": 1_796_292_002_000_u64}}),
    ]);
}

/// Every file under a folder with what is in it.
fn all_of(folder: &Path) -> Vec<(std::path::PathBuf, Vec<u8>)> {
    let mut found = Vec::new();
    for entry in std::fs::read_dir(folder).unwrap().flatten() {
        if entry.path().is_dir() { found.extend(all_of(&entry.path())) } else { found.push((entry.path(), std::fs::read(entry.path()).unwrap())) }
    }
    found.sort();
    found
}

#[test]
fn chats_of_four_programs_are_copied_in_and_gone_on_with() {
    let Some(w) = world("brought-over", false, |_, _, _| {}) else { return };
    let (store, home, sessions) = (ConfigStore::new(engine().unwrap(), w.profile.clone()), w.root.join("person"), w.profile.sessions_dir().join("folder-of-mine"));
    std::fs::create_dir_all(&home).unwrap();
    assert!(other_programs(&home).is_empty());
    assert_eq!(other_chats(&store, &home, "antigravity").unwrap().0, [], "a program that was never used has no chats");
    person(&home);
    let theirs = all_of(&home);
    assert_eq!(other_programs(&home), ["claude", "codex", "antigravity", "terminal"]);
    assert!(other_chats(&store, &home, "../claude").is_err());

    for (source, id, folder, asked, answered) in [("claude", CLAUDE, "notes", "Sort the invoices by month", "They are sorted by month."), ("antigravity", AGY, "offers", "Compare the two offers", "The first offer is cheaper."), ("codex", CODEX, "letters", "Write the letter to the bank", "The letter is written."), ("terminal", TERMINAL, "plan", "Plan the trip", "The trip is planned.")] {
        let (all, more) = other_chats(&store, &home, source).unwrap();
        assert!(all.len() == 1 && !more, "{source}: {all:?}");
        assert_eq!((all[0].id.as_str(), all[0].folder.as_str()), (id, folder), "{source}");
        let copy = bring_chat(&store, &home, source, id, &w.project, &sessions).unwrap();
        let chat = list_sessions(&sessions).into_iter().find(|s| s.id == copy).unwrap_or_else(|| panic!("{source}: the copy is not in the list of chats"));
        assert_eq!(chat.title, asked, "{source}");
        let text = std::fs::read_to_string(&chat.file).unwrap();
        assert!(!text.contains("/secret/place") && !text.contains("parentSession"), "{source}: a folder of the other program came along");

        // Gone on with: the model is told what was said before.
        w.process.handle().open_session(&sessions, Some(&model()), Some(&copy)).unwrap();
        let before = w.provider.requests().len();
        w.run("And what comes next?", deny);
        let sent = w.provider.requests()[before..].iter().filter(|r| r.method == "POST").map(|r| r.body.to_string()).collect::<String>();
        assert!(sent.contains(asked) && sent.contains(answered) && sent.contains("And what comes next?"), "{source}: the model does not know the chat: {}", sent.chars().take(600).collect::<String>());
    }
    assert_eq!(all_of(&home), theirs, "something of the other programs was changed");
    // What was answered elsewhere was not used here; the four answers above were.
    let used = usage_days(&w.profile).unwrap();
    assert_eq!(used.iter().map(|d| d.calls).sum::<u64>(), 4, "{used:?}");
    assert!(bring_chat(&store, &home, "claude", "nobody", &w.project, &sessions).unwrap_err().to_string().contains("not there any more"));
    assert!(std::fs::read_dir(w.profile.root().join("tmp")).unwrap().flatten().all(|e| !e.file_name().to_string_lossy().starts_with("job-")), "a job left its folder");
    w.finish();
}

/// Keys that stand in a chat of the other program are shown masked wherever the chat is shown, and its sign-in files are not touched at all.
#[test]
fn a_key_in_a_chat_of_another_program_is_never_shown() {
    const KEY: &str = "sk-abcdefghijklmnopqrstuvwxyz123456";
    let Some(w) = world("brought-key", false, |_, _, _| {}) else { return };
    let (store, home, sessions) = (ConfigStore::new(engine().unwrap(), w.profile.clone()), w.root.join("person"), w.profile.sessions_dir().join("mine"));
    lines(&home.join(format!(".claude/projects/-work-notes/{CLAUDE}.jsonl")), &[
        json!({"type": "user", "uuid": "a1", "parentUuid": null, "sessionId": CLAUDE, "cwd": "/work/notes", "timestamp": "2026-12-01T10:00:00.000Z", "message": {"role": "user", "content": format!("Use the key {KEY} for it")}}),
        json!({"type": "assistant", "uuid": "a2", "parentUuid": "a1", "sessionId": CLAUDE, "cwd": "/work/notes", "timestamp": "2026-12-01T10:00:05.000Z", "message": {"role": "assistant", "model": "claude-x", "content": [{"type": "text", "text": format!("I used {KEY}.")}]}}),
    ]);
    lines(&home.join(".claude/history.jsonl"), &[json!({"display": format!("Use the key {KEY} for it"), "timestamp": 1_796_119_200_000_u64, "project": "/work/notes", "sessionId": CLAUDE})]);
    lines(&home.join(format!(".codex/sessions/2026/12/02/rollout-2026-12-02T10-00-00-{CODEX}.jsonl")), &[
        json!({"timestamp": "2026-12-02T10:00:00.000Z", "type": "session_meta", "payload": {"id": CODEX, "timestamp": "2026-12-02T10:00:00.000Z", "cwd": "/work/letters", "originator": "codex_cli_rs", "cli_version": "0.1"}}),
        json!({"timestamp": "2026-12-02T10:00:01.000Z", "type": "response_item", "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": format!("Sign in with {KEY}")}]}}),
        json!({"timestamp": "2026-12-02T10:00:02.000Z", "type": "event_msg", "payload": {"type": "user_message", "message": format!("Sign in with {KEY}")}}),
        json!({"timestamp": "2026-12-02T10:00:04.000Z", "type": "response_item", "payload": {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": format!("Done with {KEY}.")}]}}),
    ]);
    for file in [".claude/.credentials.json", ".codex/auth.json"] {
        std::fs::write(home.join(file), json!({"token": "planted-sign-in-of-the-person"}).to_string()).unwrap();
    }
    let theirs = all_of(&home);
    for (source, id) in [("claude", CLAUDE), ("codex", CODEX)] {
        let shown = format!("{:?}", other_chats(&store, &home, source).unwrap());
        assert!(shown.contains(id) && !shown.contains(KEY), "{source}: {shown}");
        let copy = bring_chat(&store, &home, source, id, &w.project, &sessions).unwrap();
        let chat = list_sessions(&sessions).into_iter().find(|s| s.id == copy).unwrap();
        assert!(!chat.title.contains(KEY), "{source}: the list of chats shows it: {}", chat.title);
        assert!(all_of(&sessions).iter().all(|(_, bytes)| !bytes.windows(KEY.len()).any(|part| part == KEY.as_bytes())), "{source}: the key stands in the copy");
        let read = serde_json::to_string(&lios_engine::saved_chat::read_chat(&chat.file, &w.profile.root().join("config/agent/blobs"), &w.project).unwrap()).unwrap();
        assert!(read.contains(if source == "claude" { "I used" } else { "Done with" }) && !read.contains(KEY), "{source}: the chat shows it: {read}");
        w.process.handle().open_session(&sessions, Some(&model()), Some(&copy)).unwrap();
        let open = serde_json::to_string(&w.process.handle().history().unwrap()).unwrap();
        assert!(open.contains(if source == "claude" { "I used" } else { "Done with" }) && !open.contains(KEY), "{source}: the open chat shows it: {open}");
    }
    assert_eq!(all_of(&home), theirs, "something of the other programs was changed");
    assert!(all_of(w.profile.root()).iter().all(|(_, bytes)| !bytes.windows(29).any(|part| part == b"planted-sign-in-of-the-person")), "a sign-in of the other program was copied");
    w.finish();
}

#[test]
fn a_picture_of_a_chat_comes_along() {
    let Some(w) = world("brought-picture", false, |_, _, _| {}) else { return };
    let (store, home, sessions) = (ConfigStore::new(engine().unwrap(), w.profile.clone()), w.root.join("person"), w.profile.sessions_dir().join("mine"));
    let bytes = b"not really a picture, but the bytes of one";
    std::fs::create_dir_all(home.join(".omp/agent/blobs")).unwrap();
    std::fs::write(home.join(".omp/agent/blobs").join(PICTURE), bytes).unwrap();
    lines(&home.join(format!(".omp/agent/sessions/-p/2026-12-03T10-00-00-000Z_{TERMINAL}.jsonl")), &[
        json!({"type": "session", "version": 3, "id": TERMINAL, "timestamp": "2026-12-03T10:00:00.000Z", "cwd": "/work/plan"}),
        json!({"type": "message", "id": "m1", "parentId": null, "timestamp": "2026-12-03T10:00:01.000Z", "message": {"role": "user", "content": [{"type": "text", "text": "What is on it?"}, {"type": "image", "data": format!("blob:sha256:{PICTURE}"), "mimeType": "image/png"}], "timestamp": 1_796_292_001_000_u64}}),
        json!({"type": "message", "id": "m2", "parentId": "m1", "timestamp": "2026-12-03T10:00:02.000Z", "message": {"role": "assistant", "content": [{"type": "text", "text": "A cat."}], "api": "openai-responses", "provider": "p", "model": "m", "usage": {"input": 1, "output": 1, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 2, "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}}, "stopReason": "stop", "timestamp": 1_796_292_002_000_u64}}),
    ]);
    bring_chat(&store, &home, "terminal", TERMINAL, &w.project, &sessions).unwrap();
    let kept = w.profile.root().join("config/agent/blobs");
    assert!(all_of(&kept).iter().any(|(_, have)| have == bytes), "the picture did not come along: {:?}", all_of(&kept).iter().map(|(p, b)| (p.clone(), b.len())).collect::<Vec<_>>());
    w.finish();
}

#[test]
fn what_the_ai_remembers_is_listed_rewritten_and_forgotten() {
    let Some(w) = world("memories", false, |_, _, _| {}) else { return };
    let store = ConfigStore::new(engine().unwrap(), w.profile.clone());
    let turn = w.run(r#"Please TOOLCALL:call:retain {"items":[{"content":"The bank is closed on Fridays"},{"content":"The letters go to Vienna"}]}"#, approve);
    let find = |words: &str| { let (all, _) = memories(&store).unwrap(); all.into_iter().find(|m| m.text.contains(words)) };
    // The engine writes in the background.
    let waited = (0..60).find_map(|_| find("closed on Fridays").or_else(|| { std::thread::sleep(Duration::from_millis(250)); None }));
    let bank = waited.unwrap_or_else(|| panic!("the memory is not in the list: {:?}; {:?}", memories(&store), tool_results(&turn)));
    assert!(bank.store == "said" && bank.folder == "project" && !bank.hidden, "{bank:?}");

    let change = |m: &lios_engine::Memory, was: &str, text: Option<&str>| change_memory(&store, &MemoryChange { bank: m.bank.clone(), store: m.store.clone(), id: m.id.clone(), was: Some(was.into()), text: text.map(str::to_owned) });
    assert!(!change(&bank, "something else", Some("The bank is open")).unwrap(), "a memory that is not as the person saw it was changed");
    assert!(change(&bank, &bank.text, Some("  ")).is_err());
    assert!(change(&bank, &bank.text, Some("The bank is closed on Mondays")).unwrap());
    assert!(find("Fridays").is_none(), "the old words are still remembered");
    let new = find("closed on Mondays").expect("the new words are not remembered");
    // The AI that is at work hears it without a new start.
    let told = |w: &World| tool_results(&w.run(r#"Please TOOLCALL:call:recall {"query":"when is the bank closed"}"#, approve)).into_iter().map(|r| r.2).collect::<String>();
    let heard = told(&w);
    assert!(heard.contains("Mondays") && !heard.contains("Fridays"), "the AI recalls: {heard}");
    assert!(change(&new, &new.text, None).unwrap());
    assert!(find("bank is closed").is_none());
    assert!(find("Vienna").is_some(), "another memory went with it");
    let heard = told(&w);
    assert!(!heard.contains("Mondays"), "the AI still recalls what was forgotten: {heard}");
    assert!(!change(&new, &new.text, None).unwrap(), "it is not there any more");
    assert!(change_memory(&store, &MemoryChange { bank: "../../x".into(), store: "said".into(), id: "a".into(), was: None, text: None }).is_err());
    w.finish();
}
