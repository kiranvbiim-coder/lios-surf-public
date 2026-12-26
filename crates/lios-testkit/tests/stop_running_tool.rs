//! Stop on a running tool, on the REAL pinned engine with a scripted model: a long command is started (acting on its own, no card), Stop ends
//! the turn as `aborted` within seconds, the command does not finish its work afterwards, and the chat carries on.

mod common;

use std::time::{Duration, Instant};

use common::*;
use lios_engine::UiEvent;

#[test]
fn stop_ends_a_running_tool_and_the_command_does_not_finish_its_work() {
    let Some(w) = world("stop-tool", true, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let handle = w.process.handle();
    let running = std::thread::spawn({
        let handle = handle.clone();
        move || handle.prompt("Please TOOLCALL:bash:sleep 25; echo done > late.txt", Duration::from_secs(60))
    });
    // Wait until the tool is actually running.
    loop {
        match w.events.recv_timeout(Duration::from_secs(30)).expect("no output") {
            UiEvent::ToolStart { .. } => break,
            UiEvent::Dialog { id, .. } => handle.answer_dialog(&id, lios_engine::DialogAnswer::Value { value: "Approve".into() }).unwrap(),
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
    assert!(!w.project.join("late.txt").exists(), "the stopped command went on to finish its work");
    let next = handle.prompt("Say hello again.", Duration::from_secs(60)).unwrap();
    assert_eq!(next.status.as_deref(), Some("completed"));
    drop(handle);
    w.finish();
}
