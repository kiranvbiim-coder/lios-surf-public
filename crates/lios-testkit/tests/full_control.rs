//! Full control on by default, on the REAL pinned engine with a scripted model: acting on its own, a script (bash) and a browser-capable cell (eval) run with no
//! card; Pause AI still refuses both (no card, nothing runs); Stop ends a cell that is mid-run and the cell does not finish its work afterwards.

mod common;

use std::time::{Duration, Instant};

use common::*;
use lios_engine::UiEvent;

fn cards(turn: &Turn) -> usize {
    turn.events.iter().filter(|e| matches!(e, UiEvent::Dialog { .. })).count()
}

#[test]
fn acting_on_its_own_runs_a_script_and_a_cell_in_the_project_with_no_card() {
    let Some(w) = world("control-auto", true, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let bash = w.run("Please TOOLCALL:bash:echo from-bash > bash.txt", |_| panic!("a card appeared in Acting on its own"));
    assert_eq!(cards(&bash), 0);
    let eval = w.run(r#"Please TOOLCALL:call:eval {"language":"js","code":"await write('eval.txt', 'from-eval')"}"#, |_| panic!("a card appeared in Acting on its own"));
    assert_eq!(cards(&eval), 0);
    assert_eq!(std::fs::read_to_string(w.project.join("bash.txt")).unwrap().trim(), "from-bash");
    assert_eq!(std::fs::read_to_string(w.project.join("eval.txt")).unwrap().trim(), "from-eval", "{:?}", tool_results(&eval));
    w.finish();
}

#[test]
fn pause_ai_refuses_a_script_and_a_cell_even_when_acting_on_its_own() {
    let Some(w) = world("control-paused", true, |_, _, _| {}) else { return };
    w.profile.set_ai_paused(true).unwrap();
    w.permissions.set_governance(w.profile.governance());
    w.permissions.act_on_its_own(true);
    let bash = w.run("Please TOOLCALL:bash:echo nope > bash.txt", |_| panic!("a card appeared"));
    let eval = w.run(r#"Please TOOLCALL:call:eval {"language":"js","code":"await write('eval.txt', 'nope')"}"#, |_| panic!("a card appeared"));
    assert!(!w.project.join("bash.txt").exists(), "the script ran while the AI was paused");
    assert!(!w.project.join("eval.txt").exists(), "the cell ran while the AI was paused");
    for (turn, tool) in [(&bash, "bash"), (&eval, "eval")] {
        assert!(
            turn.events.iter().any(|e| matches!(e, UiEvent::Decision { tool: t, outcome, .. } if t == tool && outcome == "refused")),
            "{tool}: the refusal is reported to the person"
        );
    }
    // Back on: the same request runs.
    w.profile.set_ai_paused(false).unwrap();
    w.permissions.set_governance(w.profile.governance());
    w.permissions.act_on_its_own(true);
    w.run("Please TOOLCALL:bash:echo back > bash.txt", |_| panic!("a card appeared"));
    assert_eq!(std::fs::read_to_string(w.project.join("bash.txt")).unwrap().trim(), "back");
    w.finish();
}

#[test]
fn stop_ends_a_cell_that_is_mid_run_and_the_cell_does_not_finish() {
    let Some(w) = world("control-stop-eval", true, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let handle = w.process.handle();
    let running = std::thread::spawn({
        let handle = handle.clone();
        move || handle.prompt(r#"Please TOOLCALL:call:eval {"language":"js","code":"await new Promise(r => setTimeout(r, 25000)); await write('late.txt', 'done')"}"#, Duration::from_secs(60))
    });
    loop {
        match w.events.recv_timeout(Duration::from_secs(30)).expect("no output") {
            UiEvent::ToolStart { .. } => break,
            UiEvent::Dialog { .. } => panic!("a card appeared in Acting on its own"),
            _ => {}
        }
    }
    std::thread::sleep(Duration::from_secs(1));
    let stopped_at = Instant::now();
    handle.abort().unwrap();
    let outcome = running.join().unwrap().unwrap();
    assert_eq!(outcome.status.as_deref(), Some("aborted"));
    assert!(stopped_at.elapsed() < Duration::from_secs(10), "Stop took {:?}", stopped_at.elapsed());
    std::thread::sleep(Duration::from_secs(27));
    assert!(!w.project.join("late.txt").exists(), "the stopped cell went on to finish its work");
    let next = handle.prompt("Say hello again.", Duration::from_secs(60)).unwrap();
    assert_eq!(next.status.as_deref(), Some("completed"));
    drop(handle);
    w.finish();
}
