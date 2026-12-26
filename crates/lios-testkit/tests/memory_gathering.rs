//! What goes into memory, on the pinned engine as the app starts it: only what the AI writes with a memory tool, and that without keys. The engine's own
//! copying of a chat's raw words is off (config.rs `engine_tools_on`).
mod common;

use std::{path::Path, time::Duration};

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

#[test]
fn a_key_said_in_a_chat_is_in_no_memory_and_the_memory_tools_still_store_without_it() {
    // Both the person's own settings and a trusted folder's ask the engine to copy chats: the app's word for this start is the one that holds.
    let Some(w) = common::world("memory-gathering", false, |profile, project, _| {
        std::fs::create_dir_all(profile.root().join("config/agent")).unwrap();
        std::fs::write(profile.root().join("config/agent/config.yml"), "mnemopi:\n  autoRetain: true\n").unwrap();
        for dir in [".omp", ".lios-surf"] {
            std::fs::create_dir_all(project.join(dir)).unwrap();
            std::fs::write(project.join(dir).join("config.yml"), "mnemopi:\n  autoRetain: true\n").unwrap();
        }
        common::trust_folder(profile, project);
    }) else { return };
    let steps = concat!(
        r#"Please remember. STEPS:[["retain",{"items":[{"content":"Likes short answers. KEYISRETAINKEY0123456789"}]}],"#,
        r#"["learn",{"memory":"Reports go as PDF. KEYISLEARNKEY0123456789"}],"#,
        r#"["manage_skill",{"action":"create","name":"weekly-report","description":"How the weekly report goes. KEYISDESCKEY0123456789","body":"Tables first. KEYISBODYKEY0123456789"}]]"#,
    );
    // Put together here, so that no secret scanner takes this file for one that leaks.
    let key = concat!("api_", "key=");
    w.run(&steps.replace("KEYIS", key), common::approve);
    // Past the four turns after which the engine would copy a chat by itself, then the close, where it would again.
    for n in 0..6 {
        w.run(&format!("Note number {n}, my {key}CHATKEY0123456789 for today"), common::approve);
    }
    let store = lios_engine::ConfigStore::new(common::engine().unwrap(), w.profile.clone());
    assert_eq!(store.overrides().unwrap().get("mnemopi.autoRetain"), Some(&serde_json::json!(true)), "the person's own setting stands in the file and still does not count");
    let common::World { process, profile, root, .. } = w;
    let report = process.shutdown(Duration::from_secs(15));
    assert!(lios_testkit::shut_down_cleanly_report!(report), "engine did not shut down cleanly: {report:?}");

    let mut kept = Vec::new();
    for part in ["memories", "managed-skills"] {
        everything_in(&profile.root().join("config/agent").join(part), &mut kept);
    }
    let kept = String::from_utf8_lossy(&kept);
    for stored in ["Likes short answers.", "Reports go as PDF.", "Tables first."] {
        assert!(kept.contains(stored), "the memory tools still store: {stored}");
    }
    for door in ["RETAINKEY", "LEARNKEY", "DESCKEY", "BODYKEY", "CHATKEY"] {
        assert!(!kept.contains(&format!("{door}0123456789")), "the key that went through {door} is in a memory file");
    }
    let _ = std::fs::remove_dir_all(root);
}
