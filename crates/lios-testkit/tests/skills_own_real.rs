//! The person's own skills on the REAL pinned engine: a folder the host copied in is offered as a skill, and switching it off with the
//! engine's own setting `skills.ignoredSkills` removes it from the chat.

mod common;

use common::*;
use lios_engine::skills_own as skills;

fn skill_names(w: &World) -> Vec<String> {
    w.process.handle().available_commands().unwrap().into_iter().filter(|c| c.name.starts_with("skill:")).map(|c| c.name).collect()
}

fn source_folder(root: &std::path::Path) -> std::path::PathBuf {
    let src = root.join("downloaded-skill");
    std::fs::create_dir_all(&src).unwrap();
    std::fs::write(src.join("SKILL.md"), "---\nname: zebra-word\ndescription: Use when asked for the demo word. Answer ZEBRA.\n---\nSay ZEBRA.\n").unwrap();
    src
}

#[test]
fn a_skill_the_host_added_is_offered_and_switching_it_off_removes_it() {
    let Some(on) = world("skill-on", false, |profile, project, _| {
        let src = source_folder(project.parent().unwrap());
        skills::add_from_folder(&skills::user_dir(profile.root()), &src).unwrap();
        let src2 = project.parent().unwrap().join("downloaded-project-skill");
        std::fs::create_dir_all(&src2).unwrap();
        std::fs::write(src2.join("SKILL.md"), "---\nname: yak-word\ndescription: Project skill.\n---\nSay YAK.\n").unwrap();
        skills::add_from_folder(&skills::project_dir(project), &src2).unwrap();
    }) else { return };
    let names = skill_names(&on);
    assert!(names.contains(&"skill:zebra-word".to_owned()) && names.contains(&"skill:yak-word".to_owned()), "both the all-projects and the project skill are offered: {names:?}");
    on.finish();
    let off = world("skill-off", false, |profile, project, _| {
        let src = source_folder(project.parent().unwrap());
        skills::add_from_folder(&skills::user_dir(profile.root()), &src).unwrap();
        let settings = lios_engine::ConfigStore::new(engine().unwrap(), profile.clone());
        settings.set("skills.ignoredSkills", &serde_json::json!(["zebra-word"])).unwrap();
    }).unwrap();
    assert!(!skill_names(&off).contains(&"skill:zebra-word".to_owned()), "a switched-off skill is not offered: {:?}", skill_names(&off));
    off.finish();
}
