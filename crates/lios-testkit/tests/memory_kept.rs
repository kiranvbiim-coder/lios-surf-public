//! What is kept in memory, on the pinned engine: what the AI writes is there in the next chat, what the person forgot stays gone, and what an older build
//! stored with a password in it is cleaned before a chat starts (memories.rs `check_stored`).
mod common;

use std::{path::Path, time::Duration};

use lios_engine::{ConfigStore, MemoryChange, ModelRef, change_memory, memories};

fn everything_in(dir: &Path, into: &mut Vec<u8>) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.is_dir() {
            everything_in(&path, into);
        } else {
            into.extend(std::fs::read(path).unwrap_or_default());
        }
    }
}

fn kept(world: &common::World, word: &str) -> bool {
    let mut all = Vec::new();
    for part in ["memories", "managed-skills"] {
        everything_in(&world.profile.root().join("config/agent").join(part), &mut all);
    }
    String::from_utf8_lossy(&all).contains(word)
}

fn store(world: &common::World) -> ConfigStore {
    ConfigStore::new(common::engine().unwrap(), world.profile.clone())
}

#[test]
fn what_is_learnt_is_there_in_the_next_chat_and_what_is_forgotten_stays_gone() {
    let Some(w) = common::world("memory-kept", false, |_, _, _| {}) else { return };
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let new_chat = || w.process.handle().open_session(&w.profile.sessions_dir(), Some(&model), None).map(drop).unwrap();
    // No tool call, nothing written.
    w.run("My shop opens at nine and I like short answers.", common::approve);
    assert!(memories(&store(&w)).unwrap().0.is_empty(), "nothing is written without a tool call");
    w.run(r#"STEPS:[["retain",{"items":[{"content":"Likes green tea with the report."}]}],["learn",{"memory":"Sends the report on Fridays."}]]"#, common::approve);
    new_chat();
    let turn = w.run(r#"STEPS:[["recall",{"query":"green tea report Fridays"}]]"#, common::approve);
    let found = common::tool_results(&turn).into_iter().map(|r| r.2).collect::<String>();
    assert!(found.contains("green tea") && found.contains("Fridays"), "both are there in the next chat: {found}");
    let tea = memories(&store(&w)).unwrap().0.into_iter().find(|m| m.text.contains("green tea")).expect("listed");
    assert!(change_memory(&store(&w), &MemoryChange { bank: tea.bank, store: tea.store, id: tea.id, was: Some(tea.text), text: None }).unwrap());
    // A new chat with the old ones still there, past the turns after which the engine would gather by itself.
    new_chat();
    for n in 0..6 {
        w.run(&format!("Note number {n}."), common::approve);
    }
    let now = memories(&store(&w)).unwrap().0;
    assert!(now.iter().any(|m| m.text.contains("Fridays")), "the other stays");
    assert!(!now.iter().any(|m| m.text.contains("green tea")), "the forgotten one does not come back: {now:?}");
    w.finish();
}

/// What a build before the guard's mask left behind: a raw row (and so its place in the word search) and a learnt way of working.
const OLD: &str = r#"
const { Database } = require("bun:sqlite");
const { mkdirSync, writeFileSync } = require("node:fs");
const [file, skills] = process.argv.slice(2);
const db = new Database(file);
db.run("INSERT INTO working_memory (id, content, source, timestamp, session_id) VALUES ('old1', ?, 'coding-agent-transcript', '2026-01-01T00:00:00', 'old')",
  ["[role: user]\nCloses at six on Saturdays. The wifi password is OLDWORD77.\n[user:end]"]);
db.run("INSERT INTO working_memory (id, content, source, timestamp, session_id) VALUES ('old2', 'The PIN is 482913.', 'coding-agent-retain', '2026-01-02T00:00:00', 'old')");
db.close();
mkdirSync(skills + "/old-way", { recursive: true });
writeFileSync(skills + "/old-way/SKILL.md", "---\nname: old-way\ndescription: How the till is closed\n---\nCount the cash first.\nThe locker code is OLDCODE4711.\n");
"#;

#[test]
fn what_an_older_build_stored_is_cleaned_and_a_book_that_cannot_be_checked_holds_memory_off() {
    let Some(w) = common::world("memory-old", false, |_, _, _| {}) else { return };
    w.run(r#"STEPS:[["retain",{"items":[{"content":"Likes green tea with the report."}]}]]"#, common::approve);
    let banks = w.profile.root().join("config/agent/memories/mnemopi/banks");
    let book = std::fs::read_dir(&banks).unwrap().flatten().next().expect("a book").path().join("mnemopi.db");
    let skills = w.profile.root().join("config/agent/managed-skills");
    let script = w.root.join("old.js");
    std::fs::write(&script, OLD).unwrap();
    let common::World { process, profile, root, project, outside, provider, events, permissions, log } = w;
    let report = process.shutdown(Duration::from_secs(15));
    assert!(lios_testkit::shut_down_cleanly_report!(report), "engine did not shut down cleanly: {report:?}");
    let seeded = std::process::Command::new(common::engine().unwrap()).env("BUN_BE_BUN", "1").arg(&script).arg(&book).arg(&skills).status().unwrap();
    assert!(seeded.success());
    let store = ConfigStore::new(common::engine().unwrap(), profile.clone());
    let files = || {
        let mut all = Vec::new();
        everything_in(&profile.root().join("config/agent/memories"), &mut all);
        everything_in(&skills, &mut all);
        String::from_utf8_lossy(&all).into_owned()
    };
    assert!(files().contains("OLDWORD77") && files().contains("OLDCODE4711"), "seeded");
    // An older build left no note of a check.
    let note = profile.root().join(lios_engine::MEMORY_CHECKED);
    let _ = std::fs::remove_file(&note);
    store.apply_engine_defaults().unwrap();
    let after = files();
    assert!(!after.contains("OLDWORD77") && !after.contains("OLDCODE4711"), "the old words are in no file");
    assert!(after.contains("Count the cash first.") && after.contains("How the till is closed"), "the rest of the way of working stays");
    let found = memories(&store).unwrap().0;
    assert!(found.iter().any(|m| m.text.contains("Closes at six on Saturdays.")), "the rest of the old row stays: {found:?}");
    assert!(found.iter().any(|m| m.text.contains("green tea")));
    assert!(!found.iter().any(|m| m.id == "old2" || m.text.trim().is_empty()), "a row with nothing left is gone: {found:?}");
    assert!(note.exists(), "noted, so it is not done again");

    // Checked once: a book that appears later is one this build wrote, so it is not looked at again, open or not.
    let later = banks.join("later");
    std::fs::create_dir_all(&later).unwrap();
    std::fs::write(later.join("mnemopi.db"), "not a database").unwrap();
    store.apply_engine_defaults().unwrap();
    assert_eq!(store.overrides().unwrap().get("memory.backend"), Some(&serde_json::json!("mnemopi")));
    std::fs::remove_dir_all(&later).unwrap();

    // A book that cannot be read: remembering is off and the page says why; once it can be checked, it is on again.
    let broken = banks.join("broken");
    std::fs::create_dir_all(&broken).unwrap();
    std::fs::write(broken.join("mnemopi.db"), "not a database, password is OLDWORD77").unwrap();
    std::fs::remove_file(&note).unwrap();
    store.apply_engine_defaults().unwrap();
    assert_eq!(store.overrides().unwrap().get("memory.backend"), Some(&serde_json::json!("off")));
    assert!(memories(&store).unwrap_err().to_string().contains("remembering is off"));
    assert!(lios_engine::safe_file::take_said().iter().any(|m| m.contains("memory is off for now")), "said in the chat too");
    std::fs::remove_dir_all(&broken).unwrap();
    store.apply_engine_defaults().unwrap();
    assert_eq!(store.overrides().unwrap().get("memory.backend"), Some(&serde_json::json!("mnemopi")));
    assert!(memories(&store).is_ok());

    // Who had memory off, or another kind of it, keeps exactly that through a failed check.
    for chosen in ["off", "local"] {
        store.set("memory.backend", &serde_json::json!(chosen)).unwrap();
        std::fs::create_dir_all(&broken).unwrap();
        std::fs::write(broken.join("mnemopi.db"), "not a database").unwrap();
        std::fs::remove_file(&note).unwrap();
        store.apply_engine_defaults().unwrap();
        std::fs::remove_dir_all(&broken).unwrap();
        store.apply_engine_defaults().unwrap();
        assert_eq!(store.overrides().unwrap().get("memory.backend"), Some(&serde_json::json!(chosen)));
    }
    drop((project, outside, provider, events, permissions, log));
    let _ = std::fs::remove_dir_all(root);
}
