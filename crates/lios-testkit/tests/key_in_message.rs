//! A key typed or pasted into a message is not sent to the AI before the person has said so, whatever way the message takes. Needs the staged engine;
//! LIOS_SKIP_REAL_ENGINE=1 skips knowingly.

mod common;

use common::{approve, world};
use lios_engine::{EngineError, HOLDS_A_KEY};
use serde_json::json;

const KEY: &str = concat!("sk-", "synthetic0not1a2real3key4");

#[test]
fn a_message_with_a_key_is_asked_about_first_on_every_way_to_the_ai() {
    let Some(w) = world("key-in-message", false, |_, _, _| {}) else { return };
    w.run("hello", approve);
    let handle = w.process.handle();
    let message = format!("Use {KEY} to look it up");
    let held = |answer: Result<(), EngineError>| matches!(answer, Err(EngineError::Refused(why)) if why == HOLDS_A_KEY);
    assert!(held(handle.prompt(&message, std::time::Duration::from_secs(20)).map(|_| ())), "sent");
    assert!(held(handle.steer(&message, &[])), "into the turn");
    assert!(held(handle.follow_up(&message, &[])), "queued");
    assert!(held(handle.instead(&message)), "in place of the turn");
    assert!(held(handle.goal_op(lios_engine::GoalOp::Create, Some(message.clone()))), "as a goal");
    assert!(held(handle.command("btw", json!({"question": message})).map(|_| ())), "as a side question");
    let task = lios_engine::Tick { at: 0, of: 0, phase: String::new(), text: message.clone(), done: false, change: Some(lios_engine::Change::Add) };
    assert!(held(handle.task_list(Some(&task)).map(|_| ())), "as a new task");
    assert!(held(handle.command("bash", json!({"command": format!("echo {KEY}")})).map(|_| ())), "as a command the AI reads");
    let reached = || w.provider.requests().iter().any(|r| r.body.to_string().contains(KEY));
    assert!(!reached(), "the AI got the key although nobody was asked");
    // The person's yes is for this message and for once.
    handle.send_with_its_key("another message");
    assert!(held(handle.prompt(&message, std::time::Duration::from_secs(20)).map(|_| ())));
    handle.send_with_its_key(&message);
    w.run(&message, approve);
    assert!(reached(), "sent as the person wanted");
    assert!(held(handle.prompt(&message, std::time::Duration::from_secs(20)).map(|_| ())), "the next time it is asked again");
    w.finish();
}
