//! "Plan first" on the REAL pinned engine: the AI is told to plan, no change gets through however it is tried, and after "Do it" the same step runs.

mod common;

use common::*;
use lios_engine::{ModelRef, PermissionMode, plan_first};

#[test]
fn plan_first_changes_nothing_until_the_person_says_do_it() {
    let Some(w) = world("plan-first", false, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    w.permissions.set(PermissionMode::Auto);
    w.process.handle().open_session(&w.profile.sessions_dir(), Some(&ModelRef { provider: "fixture".into(), id: "lios-fixture".into() }), None).unwrap();
    // Not the last request alone: after some messages the memory sends one of its own behind the chat's.
    let asked = |words: &str| w.provider.requests().iter().any(|r| r.body.to_string().contains(words));
    let steps = [r#"Please TOOLCALL:call:write {"path":"made.txt","content":"x"}"#, "Please TOOLCALL:bash:echo x > made.txt"];

    plan_first::begin(&w.profile, &w.permissions).unwrap();
    w.run("What would you do?", |d| panic!("{d:?}"));
    assert!(asked("answer with the plan"), "the AI is told what is wanted");
    for step in steps {
        w.run(step, |d| panic!("nobody is asked, it is refused: {d:?}"));
        assert!(!w.project.join("made.txt").exists(), "{step}");
    }

    plan_first::end(&w.profile, &w.permissions).unwrap();
    assert_eq!(w.permissions.get(), PermissionMode::Auto, "what it might do before");
    assert!(!asked("you may make changes again"), "not before the person says so");
    w.run("Do it.", |d| panic!("{d:?}"));
    assert!(asked("you may make changes again"));
    for step in steps {
        w.run(step, |d| panic!("{d:?}"));
        assert!(w.project.join("made.txt").exists(), "{step}");
        std::fs::remove_file(w.project.join("made.txt")).unwrap();
    }
    w.finish();
}
