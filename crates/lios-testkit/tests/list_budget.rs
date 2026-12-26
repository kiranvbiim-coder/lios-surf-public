//! Other programs' skills on this computer must not fill every message (a first "HI" of 150,000 tokens). Real pinned engine, made-up home with 1,600
//! skills of another program: the request stays small, a left-out skill still loads by its name, the search finds it, and ours stay listed.

mod common;

use common::{approve, trust_folder, world};

#[test]
fn many_skills_of_another_program_cost_little_and_each_is_still_found_and_read() {
    let Some(w) = world("list-budget", false, |profile, project, _| {
        // The folder the person works in has one of its own; its name stands last, so that the budget would be spent before it.
        let own = project.join(".omp/skills/zz-of-this-folder");
        std::fs::create_dir_all(&own).unwrap();
        std::fs::write(own.join("SKILL.md"), "---\nname: zz-of-this-folder\ndescription: FOLDER-SKILL-STAYS\n---\nx\n").unwrap();
        trust_folder(profile, project);
        // `isolate_home` (in `world`) has made HOME a folder of the test's own.
        let home = std::path::PathBuf::from(std::env::var_os("HOME").expect("a home"));
        for i in 0..1600 {
            let dir = home.join(".agents/skills").join(format!("other-{i:04}"));
            std::fs::create_dir_all(&dir).unwrap();
            let word = if i == 1234 { "zebracrossing" } else { "ordinary" };
            std::fs::write(dir.join("SKILL.md"), format!("---\nname: other-{i:04}\ndescription: Does one {word} thing for another program, described at some length so that a full list of them all would be very long indeed. Use it when asked.\n---\nBody of other-{i:04}: say {word}.\n")).unwrap();
        }
    }) else {
        return;
    };
    w.run("HI", approve);
    let first = w.provider.requests()[0].body.to_string();
    let tokens = first.len() / 4;
    println!("first request: {} chars, about {tokens} tokens", first.len());
    assert!(tokens < 25_000, "{tokens} tokens");
    assert!(first.contains("more skills from other programs on this computer are not listed here"), "said once");
    assert!(!first.contains("zebracrossing") && !first.contains("described at some length"), "not one of their descriptions is sent");
    assert!(first.contains("FOLDER-SKILL-STAYS"), "the folder's own is never cut");
    w.run(r#"TOOLCALL:call:find_skill {"query":"zebracrossing"}"#, approve);
    w.run(r#"TOOLCALL:call:read {"path":"skill://other-1234"}"#, approve);
    let all = w.provider.requests().last().unwrap().body.to_string();
    assert!(all.contains("- other-1234 (skill)"), "the search found it");
    assert!(all.contains("Body of other-1234"), "and it loads by name");
    assert!(all.contains("[LiOS: text from outside: another program's skills]"), "what the search gives back is marked");
    w.finish();
    let home = std::path::PathBuf::from(std::env::var_os("HOME").expect("a home"));
    std::fs::remove_dir_all(home.join(".agents")).unwrap();
}
