//! The open helper's own steps, on the real engine: asked for in the middle of a command, what it has printed is there, keys masked, and the chat's own lines
//! are not mixed with it.

mod common;

use std::time::{Duration, Instant};

use common::{approve, world};
use lios_engine::UiEvent;

#[test]
fn a_helper_opened_in_the_middle_of_a_command_shows_what_it_printed_with_keys_hidden() {
    let Some(w) = world("helper-watch", true, |_, _, _| {}) else { return };
    let task = "TOOLCALL:call:bash {\"command\":\"echo PRINTED-FIRST sk-proj-abcdefghijklmnopqrstuvwxyz012345; sleep 30\"}";
    let turn = w.run(&format!("Please STARTHELPER:-|Printer|{task}"), approve);
    // Time for the command to have begun and printed.
    let quiet = Instant::now() + Duration::from_secs(8);
    let mut before = Vec::new();
    while let Ok(event) = w.events.recv_timeout(quiet.saturating_duration_since(Instant::now()).max(Duration::from_millis(1))) {
        before.push(event);
        if Instant::now() >= quiet {
            break;
        }
    }
    assert!(!turn.events.iter().chain(&before).any(|e| matches!(e, UiEvent::HelperEvent { .. })), "a helper nobody watches sends its events: {before:?}");
    let handle = w.process.handle();
    let id = turn.events.iter().chain(&before).rev().find_map(|e| match e { UiEvent::Helpers { helpers } => helpers.iter().find(|h| h.name.contains("Printer")).map(|h| h.id.clone()), _ => None }).unwrap_or_else(|| panic!("the helper is not listed: {:?} {before:?}", turn.events));
    handle.watch_helper(Some(&id));
    let mut seen = Vec::new();
    while let Ok(event) = w.events.recv_timeout(Duration::from_secs(3)) {
        if matches!(event, UiEvent::HelperEvent { .. }) {
            seen.push(event);
        }
    }
    let said = serde_json::to_string(&seen).unwrap();
    assert!(said.contains("PRINTED-FIRST"), "what it printed before it was opened is missing: {said}");
    assert!(!said.contains("sk-proj-abc"), "a key shows: {said}");
    handle.watch_helper(None);
    handle.abort().unwrap();
    w.finish();
}
