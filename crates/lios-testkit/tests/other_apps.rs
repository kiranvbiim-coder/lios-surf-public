//! Thousands of skills other apps left in the person's `~/.agents/skills`, on the REAL pinned engine: the model is told how many there are, not one of
//! their names or descriptions, and searches them; the person can also have them only when asked for. Its own file, because the whole test program shares
//! one throwaway home folder.

mod common;

use std::{path::PathBuf, time::Instant};

use common::*;
use lios_engine::{ConfigStore, library_screen as screen};

const MADE: usize = 2_218;

#[test]
fn skills_of_other_apps_are_counted_not_listed_and_found_until_the_person_wants_them_only_when_asked() {
    let Some(first) = world("other-apps-0", false, |_, _, _| ()) else { return };
    let home = PathBuf::from(std::env::var_os("HOME").unwrap());
    let request = |w: &World, text: &str| {
        w.run(text, |d| panic!("{d:?}"));
        w.provider.requests().into_iter().find(|r| r.method == "POST").expect("the model was asked").body.to_string()
    };
    let bare = request(&first, "hello").len();
    let store = ConfigStore::new(engine().unwrap(), first.profile.clone());
    assert_eq!(screen::other_apps(&store), None, "a few of the person's own are not worth a word");

    for n in 0..MADE {
        let dir = home.join(format!(".agents/skills/made-{n}"));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("SKILL.md"), format!("---\nname: made-{n}\ndescription: Drafts document number {n} of a made-up kind. Use when the person asks for paper {n}, its schedule, its cover letter or a summary of what it says for a reader in a hurry, and also when a file of that kind is opened.\n---\nBODY-OF-MADE-{n}\n")).unwrap();
    }
    first.finish();

    let started = Instant::now();
    let all = world("other-apps-1", false, |_, _, _| ()).unwrap();
    let ready_all = started.elapsed();
    let listed = request(&all, "hello");
    // Counted in one line (list-budget.js): none of them says anything of itself, whatever their number.
    assert!(listed.contains("more skills from other programs") && listed.len() < bare + 5_000, "{} and {bare}", listed.len());
    assert!(!listed.contains("made-7") && !listed.contains("Drafts document number"), "not one name or description is sent");
    let store = ConfigStore::new(engine().unwrap(), all.profile.clone());
    let said = screen::other_apps(&store).expect("worth a word");
    assert_eq!((said.count, said.listed), (MADE, MADE), "all may be searched");
    assert_eq!(said.sources.iter().map(|s| (s.name.as_str(), s.count)).collect::<Vec<_>>(), [("Shared agent skills", MADE)]);
    all.finish();

    let started = Instant::now();
    let quiet = world("other-apps-2", false, |profile, project, _| {
        let own = project.join(".omp/skills/of-this-project");
        std::fs::create_dir_all(&own).unwrap();
        std::fs::write(own.join("SKILL.md"), "---\nname: of-this-project\ndescription: PROJECT-SKILL-STAYS-LISTED\n---\nx\n").unwrap();
        trust_folder(profile, project);
        let store = ConfigStore::new(engine().unwrap(), profile.clone());
        store.set("skills.manualSkills", &serde_json::json!(["chosen-by-hand"])).unwrap();
        screen::list_other_apps(&store, profile, None, false).unwrap();
    }).unwrap();
    let ready_quiet = started.elapsed();
    let short = request(&quiet, "hello");
    eprintln!("MEASURED first request: {bare} characters without them, {} with {MADE} counted, {} with them only when asked; ready in {ready_all:?} and {ready_quiet:?}", listed.len(), short.len());
    assert!(short.len() < bare + 5_000, "{}", short.len());
    assert!(!short.contains("made-7"), "{}", &short[short.find("made-7").unwrap().saturating_sub(300)..].chars().take(600).collect::<String>());
    assert!(short.contains("PROJECT-SKILL-STAYS-LISTED"), "the folder's own");
    // Still there by name.
    assert!(quiet.process.handle().available_commands().unwrap().iter().any(|c| c.name == "skill:made-7"));
    quiet.run("/skill:made-7 for the bank", |d| panic!("{d:?}"));
    assert!(quiet.provider.requests().iter().any(|r| r.body.to_string().contains("BODY-OF-MADE-7")), "asked for by name it is read");
    let store = ConfigStore::new(engine().unwrap(), quiet.profile.clone());
    assert_eq!(screen::other_apps(&store).map(|o| (o.count, o.listed)), Some((MADE, 0)));
    screen::list_other_apps(&store, &quiet.profile, Some("agents:user"), true).unwrap();
    assert_eq!(screen::other_apps(&store).map(|o| o.listed), Some(MADE));
    assert_eq!(store.overrides().unwrap().get("skills.manualSkills"), Some(&serde_json::json!(["chosen-by-hand"])), "what the person set by hand stays");
    quiet.finish();
}
