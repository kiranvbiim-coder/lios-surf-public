//! Skills on the REAL pinned engine: a skill in the profile's skills folder is listed as `/skill:<name>`, `skills.ignoredSkills` (the engine's own
//! setting) takes one out of the list, and `/skill:<name> <text>` puts the skill's own text in front of the model. Scripted model.

mod common;

use common::*;
use serde_json::json;

const SKILL: &str = "---\nname: lios-demo\ndescription: A demo skill for the test\n---\nWhen this skill is used, mention the marker PURPLE-ELEPHANT-42.\n";

fn plant(profile: &lios_engine::Profile) {
    let dir = profile.root().join("config/agent/skills/lios-demo");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("SKILL.md"), SKILL).unwrap();
}

fn listed(w: &World) -> Vec<(String, Option<String>)> {
    w.process.handle().available_commands().unwrap().into_iter().map(|c| (c.name, c.source)).collect()
}

#[test]
fn a_skill_is_listed_and_used_through_its_slash_command() {
    let Some(w) = world("skills-use", false, |profile, _, _| plant(profile)) else { return };
    let commands = listed(&w);
    assert!(commands.iter().any(|(n, _)| n == "skill:lios-demo"), "the skill is a command: {:?}", commands.iter().filter(|(n, _)| n.starts_with("skill:")).collect::<Vec<_>>());
    w.run("/skill:lios-demo please do the thing", approve);
    let sent: String = w.provider.requests().into_iter().map(|r| r.body.to_string()).collect();
    assert!(sent.contains("PURPLE-ELEPHANT-42"), "the skill's own text reached the model");
    assert!(sent.contains("please do the thing"), "and the person's words with it");
    w.finish();
}

#[test]
fn an_ignored_skill_is_no_longer_listed() {
    let Some(w) = world("skills-ignored", false, |profile, _, _| {
        plant(profile);
        let binary = common::engine().unwrap();
        lios_engine::ConfigStore::new(binary, profile.clone()).set("skills.ignoredSkills", &json!(["lios-demo"])).unwrap();
    }) else { return };
    let commands = listed(&w);
    assert!(!commands.iter().any(|(n, _)| n == "skill:lios-demo"), "{:?}", commands.iter().filter(|(n, _)| n.starts_with("skill:")).collect::<Vec<_>>());
    w.finish();
}
