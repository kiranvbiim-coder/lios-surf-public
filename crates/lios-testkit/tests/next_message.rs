//! F08b on the real pinned engine (scripted model): the next message is suggested only when the host asks, comes back as a status, leaves no
//! message in the chat, and is not asked while the AI is paused. Run at every engine pin: the words in suggest.js are the engine's own.

mod common;

use std::time::{Duration, Instant};

use common::{approve, world};
use lios_engine::UiEvent;

#[test]
fn a_next_message_is_suggested_only_when_asked_and_not_while_paused() {
    let Some(w) = world("next-message", false, |_, _, _| {}) else { return };
    w.run("hello", approve);
    let asked = || w.provider.requests().iter().filter(|r| r.body["messages"].to_string().contains("<composer-prediction>")).count();
    assert_eq!(asked(), 0, "nothing is asked by itself");
    let handle = w.process.handle();
    assert!(handle.suggest_next(&w.permissions).unwrap(), "asked");
    let deadline = Instant::now() + Duration::from_secs(30);
    let mut said = None;
    let mut notices = vec![];
    while said.is_none() && Instant::now() < deadline {
        match w.events.recv_timeout(Duration::from_secs(2)) {
            Ok(UiEvent::Status { key, text }) if key == "lios-suggest" => said = text,
            Ok(UiEvent::Notice { message }) => notices.push(message),
            _ => {}
        }
    }
    assert!(said.as_deref().is_some_and(|s| s.contains("\"text\"")), "a suggestion came: {said:?}");
    assert_eq!(asked(), 1);
    assert!(notices.is_empty(), "no word of the AI going on by itself: {notices:?}");
    assert!(handle.prompt("/lios-suggest", Duration::from_secs(10)).is_err(), "not a command a person types");
    w.profile.set_ai_paused(true).unwrap();
    w.permissions.set_governance(w.profile.governance());
    assert!(!handle.suggest_next(&w.permissions).unwrap(), "not while paused");
    assert_eq!(asked(), 1);
    w.finish();
}
