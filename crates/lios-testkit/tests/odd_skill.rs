//! Taken over from helper/b17-attack-folder-2 (reader_attacks.rs); its other test stands in lifecycle.rs already.

use std::fs;

use lios_engine::Profile;

/// A skill with one byte that is no text: the engine reads it, so the person has to see it in their list.
#[test]
fn a_skill_with_a_byte_that_is_no_text_is_still_in_the_lists() {
    let root = std::env::temp_dir().join(format!("lios-odd-skill-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let profile = Profile::create(&root).unwrap();
    let (own, learned) = (profile.root().join("config/agent/skills"), profile.root().join("config/agent/managed-skills"));
    for dir in [&own, &learned] {
        for (name, extra) in [("good", b"x".as_slice()), ("odd", b"caf\xe9".as_slice())] {
            fs::create_dir_all(dir.join(name)).unwrap();
            fs::write(dir.join(name).join("SKILL.md"), [format!("---\nname: {name}\ndescription: d\n---\n").as_bytes(), extra].concat()).unwrap();
        }
    }
    let own: Vec<_> = lios_engine::skills_own::list_dir(&own, lios_engine::mcp_servers::Scope::User).into_iter().map(|s| s.name).collect();
    let learned: Vec<_> = lios_engine::library_screen::learned_skills(&profile).into_iter().map(|s| s.name).collect();
    let _ = fs::remove_dir_all(&root);
    assert_eq!((own, learned), (vec!["good".to_owned(), "odd".into()], vec!["good".to_owned(), "odd".into()]));
}
