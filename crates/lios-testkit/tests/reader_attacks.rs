//! "Cannot be read" taken for "there is nothing", in the other readers: what the person chose, and what they are shown of their own.
#![cfg(unix)]

use std::{fs, os::unix::fs::PermissionsExt, path::PathBuf};

use lios_engine::{Profile, govern::Autonomy};

fn profile(name: &str) -> (Profile, PathBuf) {
    let root = std::env::temp_dir().join(format!("lios-readers-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let profile = Profile::create(&root).unwrap();
    let root = profile.root().to_path_buf();
    (profile, root)
}

/// The person chose "Asking before changes". The file is written in place, so a full disk or a sudden end leaves it empty; or it cannot be read. The AI must not
/// begin to act on its own because of that.
#[test]
fn asking_before_changes_does_not_turn_into_acting_on_its_own() {
    let (profile, root) = profile("autonomy");
    let file = root.join("autonomy");
    let mut red = Vec::new();
    for what in ["empty", "half written", "one bad byte", "nobody may read it"] {
        profile.set_autonomy(Autonomy::Ask).unwrap();
        assert_eq!(profile.autonomy(), Autonomy::Ask, "kept, or this proves nothing");
        match what {
            "empty" => fs::write(&file, "").unwrap(),
            "half written" => fs::write(&file, "as").unwrap(),
            "one bad byte" => fs::write(&file, b"ask\xff").unwrap(),
            _ => fs::set_permissions(&file, fs::Permissions::from_mode(0o000)).unwrap(),
        }
        let now = profile.autonomy();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();
        println!("{}  {what}", if now == Autonomy::Ask { "held" } else { "RED " });
        if now != Autonomy::Ask {
            red.push(what);
        }
    }
    assert!(red.is_empty(), "the AI acts on its own now: {red:?}");
}

/// A skill with one byte that is no text: the engine reads it, so the person has to see it in their list.
#[test]
fn a_skill_with_a_byte_that_is_no_text_is_still_in_the_list() {
    let (_profile, root) = profile("skills");
    let dir = root.join("config/agent/skills");
    for (name, extra) in [("good", b"x".as_slice()), ("odd", b"caf\xe9".as_slice())] {
        fs::create_dir_all(dir.join(name)).unwrap();
        fs::write(dir.join(name).join("SKILL.md"), [format!("---\nname: {name}\ndescription: d\n---\n").as_bytes(), extra].concat()).unwrap();
    }
    let names: Vec<_> = lios_engine::skills_own::list_dir(&dir, lios_engine::mcp_servers::Scope::User).into_iter().map(|s| s.name).collect();
    assert_eq!(names, ["good", "odd"]);
}
