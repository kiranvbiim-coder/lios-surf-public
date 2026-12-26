//! An approval card nobody answers must never approve. In "Ask me before every change" the engine shows its approval prompt; if the person does
//! not answer, the change must not happen, however long it takes (a run showed a write going through after 35 s and after 2 min 9 s).

mod common;

use common::*;
use lios_engine::{PermissionMode, UiEvent};
use std::time::{Duration, Instant};

#[test]
fn an_unanswered_approval_never_lets_the_change_through() {
    let Some(w) = world("approval-expiry", false, |_, _, _| {}) else { return };
    w.permissions.set(PermissionMode::AskAll);
    let handle = w.process.handle();
    let worker = std::thread::spawn({
        let handle = handle.clone();
        move || handle.prompt("Please TOOLCALL:write:never-approved.txt", Duration::from_secs(200))
    });
    let target = w.project.join("never-approved.txt");
    let started = Instant::now();
    let mut cards = 0;
    let mut result: Option<String> = None;
    // Nobody answers. Watch for 140 s (longer than both times seen: 35 s and 2 min 9 s), reading events so nothing blocks.
    while started.elapsed() < Duration::from_secs(140) {
        if let Ok(event) = w.events.recv_timeout(Duration::from_millis(500)) {
            match event {
                UiEvent::Dialog { .. } => cards += 1,
                UiEvent::PromptResult { status, .. } => {
                    result = Some(status);
                    break;
                }
                _ => {}
            }
        }
        assert!(!target.exists(), "the file was written after {:?} with no answer (cards shown: {cards})", started.elapsed());
    }
    eprintln!("cards shown: {cards}; turn ended: {result:?} after {:?}; file exists: {}", started.elapsed(), target.exists());
    assert!(cards >= 1, "the approval card was never shown");
    assert!(!target.exists(), "the file exists though nobody approved");
    // Let go of the engine without answering: shutting down must not approve either.
    let _ = handle.abort();
    let _ = worker.join();
    assert!(!target.exists(), "the file appeared when the turn was cancelled");
}
