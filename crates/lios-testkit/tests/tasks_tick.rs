//! Tasks ticked by the person, and tasks changed by a typed `/todo`, on the REAL pinned engine with a scripted model: the tab, the engine and the AI have
//! one list afterwards, also while the AI works.

mod common;

use std::time::{Duration, Instant};

use common::*;
use lios_engine::{Change, Tick, UiEvent};

const LIST: &str = r#"TOOLCALL:call:todo {"op":"init","list":[{"phase":"Work","items":["write the letter","send the letter"]}]}"#;

/// The tasks of the last panel that came, as `words=status`; waits until one comes or `long` is over.
fn panel(w: &World, long: Duration) -> Option<Vec<String>> {
    let end = Instant::now() + long;
    let mut last = None;
    while Instant::now() < end {
        if let Ok(UiEvent::Plan { plan }) = w.events.recv_timeout(Duration::from_millis(100)) {
            last = Some(plan.steps.iter().map(|s| format!("{}={}", s.text, s.status)).collect());
        } else if last.is_some() {
            break;
        }
    }
    last
}

fn engine_has(w: &World) -> Vec<String> {
    let state = w.process.handle().command("get_state", serde_json::json!({})).unwrap();
    state["todoPhases"].as_array().unwrap().iter().flat_map(|p| p["tasks"].as_array().unwrap()).map(|t| format!("{}={}", t["content"].as_str().unwrap(), t["status"].as_str().unwrap())).collect()
}

fn tick(at: usize, text: &str, done: bool) -> Tick {
    Tick { at, of: 2, phase: "Work".into(), text: text.into(), done, change: None }
}

#[test]
fn a_task_the_person_ticks_is_done_for_the_tab_the_engine_and_the_ai() {
    let Some(w) = world("tick", false, |_, _, _| {}) else { return };
    w.run(LIST, approve);
    let handle = w.process.handle();
    assert!(handle.task_list(Some(&tick(1, "send the letter", true))).unwrap());
    let shown = panel(&w, Duration::from_secs(5)).expect("the tab is told");
    assert!(shown.contains(&"send the letter=done".to_owned()), "{shown:?}");
    assert!(engine_has(&w).contains(&"send the letter=completed".to_owned()), "{:?}", engine_has(&w));
    // The AI looks at the list and has the person's tick in it.
    let turn = w.run(r#"TOOLCALL:call:todo {"op":"view"}"#, approve);
    let seen = w.provider.requests().into_iter().filter(|r| r.method == "POST").last().unwrap().body.to_string();
    eprintln!("AI SEES {:?}", tool_results(&turn));
    let after = &seen[seen.rfind("send the letter").expect("the list went to the AI").saturating_sub(120)..];
    assert!(after.contains("[x] send the letter") || after.contains("completed"), "{after}");
    // Taken away again; a task that is not there changes nothing.
    assert!(handle.task_list(Some(&tick(1, "send the letter", false))).unwrap());
    assert!(engine_has(&w).contains(&"send the letter=pending".to_owned()));
    let before = engine_has(&w);
    assert!(!handle.task_list(Some(&tick(1, "burn the letter", true))).unwrap());
    assert_eq!(engine_has(&w), before);
    w.finish();
}

#[test]
fn a_task_is_ticked_while_the_ai_works_and_the_next_list_of_the_ai_has_it() {
    let Some(w) = world("tick-busy", false, |_, _, _| {}) else { return };
    w.run(LIST, approve);
    let handle = w.process.handle();
    let worker = std::thread::spawn({
        let handle = handle.clone();
        move || handle.prompt("SLOWREPLY go on", Duration::from_secs(60))
    });
    while !matches!(w.events.recv_timeout(Duration::from_secs(30)).expect("no words came"), UiEvent::AssistantDelta { .. }) {}
    assert!(handle.task_list(Some(&tick(1, "send the letter", true))).unwrap());
    assert!(!worker.is_finished(), "it was ticked while the AI was at work");
    let _ = worker.join().unwrap();
    while w.events.recv_timeout(Duration::from_millis(500)).is_ok() {}
    w.run(r#"TOOLCALL:call:todo {"op":"done","task":"write the letter"}"#, approve);
    let shown: Vec<String> = w.log.borrow().iter().rev().find_map(|e| if let UiEvent::Plan { plan } = e { Some(plan.steps.iter().map(|s| format!("{}={}", s.text, s.status)).collect()) } else { None }).unwrap();
    assert_eq!(shown, ["write the letter=done", "send the letter=done"]);
    assert_eq!(engine_has(&w), ["write the letter=completed", "send the letter=completed"]);
    w.finish();
}

/// The host is behind with what the engine has said: a tick waits for it before it reads or sets anything, however long it takes.
#[test]
fn a_tick_waits_until_all_the_ai_said_before_has_arrived() {
    let Some(w) = world("tick-late", false, |_, _, _| {}) else { return };
    w.run(LIST, approve);
    let handle = w.process.handle();
    let behind = handle.hold_event_pump();
    let ticking = std::thread::spawn({
        let handle = handle.clone();
        move || handle.task_list(Some(&tick(1, "send the letter", true)))
    });
    std::thread::sleep(Duration::from_millis(1500));
    assert!(!ticking.is_finished(), "it did not wait");
    assert!(engine_has(&w).contains(&"send the letter=pending".to_owned()), "it was set before the AI's words had arrived: {:?}", engine_has(&w));
    drop(behind);
    assert!(ticking.join().unwrap().unwrap());
    assert!(engine_has(&w).contains(&"send the letter=completed".to_owned()));
    // Never without having heard all of it.
    handle.set_apply_wait(Duration::from_millis(300));
    let behind = handle.hold_event_pump();
    assert!(handle.task_list(Some(&tick(1, "send the letter", false))).is_err());
    assert!(engine_has(&w).contains(&"send the letter=completed".to_owned()));
    drop(behind);
    w.finish();
}

#[test]
fn a_typed_todo_reaches_the_tab() {
    let Some(w) = world("typed-todo", false, |_, _, _| {}) else { return };
    let handle = w.process.handle();
    handle.prompt("/todo append milk", Duration::from_secs(30)).unwrap();
    assert_eq!(panel(&w, Duration::from_secs(2)), None, "the engine tells of a typed list by itself now: the reading again can go");
    handle.task_list(None).unwrap();
    assert_eq!(panel(&w, Duration::from_secs(5)).unwrap(), ["Milk=todo"]);
    handle.prompt("/todo done milk", Duration::from_secs(30)).unwrap();
    handle.task_list(None).unwrap();
    assert_eq!(panel(&w, Duration::from_secs(5)).unwrap(), ["Milk=done"]);
    w.finish();
}

/// Everything else the person can do with the list, on the real engine, which must take each list; and the AI has the list that came of it.
#[test]
fn a_task_is_added_begun_put_first_skipped_and_removed_by_the_person() {
    let Some(w) = world("tick-more", false, |_, _, _| {}) else { return };
    w.run(LIST, approve);
    let handle = w.process.handle();
    let change = |at: usize, of: usize, text: &str, change: Change| assert!(handle.task_list(Some(&Tick { at, of, phase: "Work".into(), text: text.into(), done: false, change: Some(change) })).unwrap(), "{change:?} {text}");
    change(0, 0, "call the bank", Change::Add);
    change(0, 0, "call  the bank", Change::Add);
    assert_eq!(engine_has(&w).len(), 3, "the same words are not put there twice: {:?}", engine_has(&w));
    change(1, 3, "send the letter", Change::Start);
    assert_eq!(engine_has(&w), ["write the letter=pending", "send the letter=in_progress", "call the bank=pending"]);
    change(2, 3, "call the bank", Change::First);
    change(1, 3, "write the letter", Change::Skip);
    assert_eq!(engine_has(&w), ["call the bank=pending", "write the letter=abandoned", "send the letter=in_progress"]);
    change(1, 3, "write the letter", Change::Reopen);
    change(2, 3, "send the letter", Change::Remove);
    change(2, 3, "send the letter", Change::Remove);
    let left: Vec<String> = engine_has(&w).iter().map(|t| t.split('=').next().unwrap().to_owned()).collect();
    assert_eq!(left, ["call the bank", "write the letter"]);
    w.run(r#"TOOLCALL:call:todo {"op":"view"}"#, approve);
    let seen = w.provider.requests().into_iter().filter(|r| r.method == "POST").last().unwrap().body.to_string();
    let after = &seen[seen.rfind("call the bank").expect("the AI has the new task")..];
    assert!(after.contains("write the letter") && !after.contains("send the letter"), "{after}");
    w.finish();
}

/// The AI changes its list in all the ways it has; the tab has the engine's list each time.
#[test]
fn every_change_of_the_ai_to_its_list_is_in_the_tab() {
    let Some(w) = world("ai-changes", false, |_, _, _| {}) else { return };
    for (ask, want) in [
        (LIST, vec!["write the letter", "send the letter"]),
        (r#"TOOLCALL:call:todo {"op":"append","phase":"Work","items":["call the bank"]}"#, vec!["write the letter", "send the letter", "call the bank"]),
        (r#"TOOLCALL:call:todo {"op":"start","task":"call the bank"}"#, vec!["write the letter", "send the letter", "call the bank"]),
        (r#"TOOLCALL:call:todo {"op":"drop","task":"send the letter"}"#, vec!["write the letter", "send the letter", "call the bank"]),
        (r#"TOOLCALL:call:todo {"op":"rm","task":"write the letter"}"#, vec!["send the letter", "call the bank"]),
        (r#"TOOLCALL:call:todo {"op":"init","list":[{"phase":"New","items":["begin again"]}]}"#, vec!["begin again"]),
    ] {
        w.run(ask, approve);
        let shown: Vec<(String, String)> = w.log.borrow().iter().rev().find_map(|e| if let UiEvent::Plan { plan } = e { Some(plan.steps.iter().map(|s| (s.text.clone(), s.status.clone())).collect()) } else { None }).expect("the tab was told");
        assert_eq!(shown.iter().map(|s| s.0.as_str()).collect::<Vec<_>>(), want, "{ask}");
        let engine: Vec<String> = engine_has(&w);
        for ((text, status), theirs) in shown.iter().zip(&engine) {
            let word = match status.as_str() { "doing" => "in_progress", "done" => "completed", "skipped" => "abandoned", _ => "pending" };
            assert_eq!(&format!("{text}={word}"), theirs, "{ask}");
        }
    }
    w.finish();
}
