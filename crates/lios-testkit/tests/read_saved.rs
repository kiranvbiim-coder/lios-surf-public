//! A saved chat read from its file alone (`saved_chat`) shows what the REAL engine shows when it opens the same chat again: after a branch was left, a step
//! failed, a turn ended in an error, a picture, a compaction and a `/clear`, and while a line of the file is still being written.

mod common;

use common::*;
use lios_engine::{ModelRef, saved_chat::read_chat};
use serde_json::json;

#[test]
fn a_chat_read_from_its_file_is_the_chat_the_engine_reopens() {
    let Some(w) = world("read-saved", true, |profile, _, _| {
        std::fs::write(profile.root().join("config/agent/config.yml"), "compaction:\n  keepRecentTokens: 100\nretry:\n  maxRetries: 0\n").unwrap();
        // A model that takes pictures: for any other the engine keeps only words about them.
        let models = profile.root().join("config/agent/models.yml");
        let text = std::fs::read_to_string(&models).unwrap();
        std::fs::write(&models, format!("{}\n        input: [text, image]\n", text.trim_end())).unwrap();
    }) else { return };
    std::fs::copy(concat!(env!("CARGO_MANIFEST_DIR"), "/../../src-tauri/icons/icon.png"), w.project.join("icon.png")).unwrap();
    let sessions = w.profile.sessions_dir();
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let handle = w.process.handle();
    let blobs = w.profile.root().join("config/agent/blobs");
    // The same chat twice: from its file, then as the engine tells it after opening it afresh.
    let compare = |what: &str, id: &str| {
        let file = lios_engine::list_sessions(&sessions).into_iter().find(|s| s.id == id).unwrap_or_else(|| panic!("{what}: no file for {id}")).file;
        let read = serde_json::to_value(read_chat(&file, &blobs, &w.project).unwrap()).unwrap();
        let other = handle.open_session(&sessions, Some(&model), None).unwrap();
        assert_ne!(other.id, id);
        assert!(handle.open_session(&sessions, Some(&model), Some(id)).unwrap().resumed, "{what}");
        let engine = serde_json::to_value(handle.history().unwrap()).unwrap();
        assert_eq!(read, engine, "{what}");
        // The engine may be in the middle of a line when the chat is read.
        let mut bytes = std::fs::read(&file).unwrap();
        bytes.extend("{\"type\":\"message\",\"id\":\"half\",\"message\":{\"content\":\"€".as_bytes());
        bytes.pop();
        let growing = w.root.join("growing.jsonl");
        std::fs::write(&growing, bytes).unwrap();
        assert_eq!(serde_json::to_value(read_chat(&growing, &blobs, &w.project).unwrap()).unwrap(), engine, "{what}, while a line is being written");
        read.as_array().unwrap().len()
    };

    let id = handle.open_session(&sessions, Some(&model), None).unwrap().id;
    w.run("Please say hello", approve);
    w.run("Please TOOLCALL:bash:echo one && ls", approve);
    w.run("Please TOOLCALL:bash:ls /no/such/folder-here", approve);
    let plain = compare("after three turns", &id);
    assert!(plain >= 8, "{plain} lines");

    // Back to the first question's answer, and on from there: what was said since is on a branch the chat no longer stands on.
    let entries = handle.command("get_entries", json!({})).unwrap();
    let first_answer = entries["entries"].as_array().unwrap().iter().find(|e| e["message"]["role"] == "assistant").unwrap()["id"].clone();
    handle.command("navigate_tree", json!({"entryId": first_answer, "summarize": false})).unwrap();
    w.run("Another way from here", approve);
    let branched = compare("after going back", &id);
    assert!(branched < plain, "{branched} of {plain}: the branch that was left is not shown");

    w.run("FLAKY:99 please say hello", approve);
    w.run("And after the error?", approve);
    compare("after a turn that failed", &id);

    w.run(r#"Please TOOLCALL:call:read {"path":"icon.png"}"#, approve);
    compare("after a picture", &id);
    let kept = std::fs::read_to_string(lios_engine::list_sessions(&sessions).into_iter().find(|s| s.id == id).unwrap().file).unwrap();
    assert!(kept.contains("blob:sha256:"), "the picture is kept beside the chat, so reading it back is what was compared");

    for n in 0..3 {
        w.run(&format!("turn {n}: {}", "tell me about bonds and stocks ".repeat(40)), approve);
    }
    handle.command("compact", json!({})).unwrap();
    w.run("One more after the summary", approve);
    compare("after a compaction", &id);

    handle.clear_context().unwrap();
    assert_eq!(compare("after /clear", &id), 0);
    w.run("A first word after /clear", approve);
    compare("after a word that follows /clear", &id);
}

/// What an answer had said when the person stopped it is in the chat's file, and it is there again when the chat is opened again, though the engine leaves it out.
#[test]
fn the_words_of_a_stopped_answer_are_there_when_the_chat_is_opened_again() {
    let Some(w) = world("read-stopped", true, |_, _, _| {}) else { return };
    let sessions = w.profile.sessions_dir();
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let handle = w.process.handle();
    let id = handle.open_session(&sessions, Some(&model), None).unwrap().id;
    let compare = |ends: bool| {
        let file = lios_engine::list_sessions(&sessions).into_iter().find(|s| s.id == id).unwrap().file;
        let read = serde_json::to_value(read_chat(&file, &w.profile.root().join("config/agent/blobs"), &w.project).unwrap()).unwrap();
        handle.open_session(&sessions, Some(&model), None).unwrap();
        assert!(handle.open_session(&sessions, Some(&model), Some(&id)).unwrap().resumed);
        let engine = serde_json::to_value(handle.history().unwrap()).unwrap();
        assert_eq!(read, engine);
        let lines = read.as_array().unwrap();
        assert!(!lines.is_empty(), "{:?}", std::fs::read_to_string(&file));
        assert_eq!(lines.last().unwrap()["role"] == "ended", ends, "{read:#}");
        lines.iter().map(|l| (l["role"].as_str().unwrap().to_owned(), l["text"].as_str().unwrap().split(' ').next().unwrap().to_owned())).collect::<Vec<_>>()
    };
    let line = |role: &str, word: &str| (role.to_owned(), word.to_owned());

    // Stopped a second after the model was asked: its words are coming by then.
    std::thread::scope(|scope| {
        let (provider, handle) = (&w.provider, handle.clone());
        scope.spawn(move || {
            let begun = std::time::Instant::now();
            while !provider.requests().iter().any(|r| r.method == "POST") && begun.elapsed().as_secs() < 30 {
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            std::thread::sleep(std::time::Duration::from_secs(1));
            handle.abort().unwrap();
        });
        w.run("SLOWREPLY one", approve);
    });
    assert_eq!(compare(true), [line("user", "SLOWREPLY"), line("assistant", "word"), line("ended", "")]);

    w.run("Please say hello", approve);
    assert_eq!(compare(false), [line("user", "SLOWREPLY"), line("assistant", "word"), line("user", "Please"), line("assistant", "Synthetic")]);
}
