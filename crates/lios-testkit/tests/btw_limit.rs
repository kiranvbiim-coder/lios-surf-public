//! A side question (`/btw`) on the pinned engine: a usage limit holds it as it holds a message, it is counted, a pause does not hold the person's own, and
//! refusing one says nothing of the turn that runs beside it.
mod common;

use std::time::{Duration, Instant};

use lios_engine::{PermissionMode, UiEvent, govern::Governance, usage_caps::UsageCaps};
use serde_json::{Value, json};

fn requests(n: u32) -> UsageCaps {
    UsageCaps { stop_requests: Some(n), ..Default::default() }
}

/// The side requests the model got.
fn side(w: &common::World) -> usize {
    w.provider.requests().iter().filter(|r| r.method == "POST" && r.body.to_string().contains("<btw>")).count()
}

fn ask(w: &common::World, params: Value) -> Value {
    w.process.handle().command("btw", params).expect("taken")
}

/// Every event up to the side question's answer.
fn answered(w: &common::World) -> Vec<Value> {
    let (mut all, until) = (Vec::new(), Instant::now() + Duration::from_secs(30));
    while Instant::now() < until {
        let Ok(event) = w.events.recv_timeout(Duration::from_millis(200)) else { continue };
        let event = serde_json::to_value(event).unwrap();
        let done = event["kind"] == "btw" && event["record"]["status"] == "complete";
        all.push(event);
        if done {
            return all;
        }
    }
    panic!("the side question was not answered: {all:?}");
}

#[test]
fn a_side_question_is_counted_and_is_not_sent_past_the_request_limit() {
    let Some(w) = common::world("btw-requests", false, |_, _, _| {}) else { return };
    w.process.handle().set_usage_caps(requests(3));
    w.run("Hello there.", common::approve);
    assert!(ask(&w, json!({"question": "What is a bond?"}))["stopped"].is_null(), "below the limit it is sent");
    answered(&w);
    assert_eq!(side(&w), 1);
    w.run("And again.", common::approve);
    // Three of three, only if the side question was counted (`model_usage` of the chat's file, chat_spend.rs).
    assert_eq!(ask(&w, json!({"question": "And a stock?"}))["stopped"], "limit_requests");
    assert_eq!(side(&w), 1, "nothing was sent");
    w.finish();
}

#[test]
fn a_side_question_is_not_sent_past_the_spend_limit() {
    let Some(w) = common::world("btw-spend", false, |profile, _, _| {
        // $1000 for a million input tokens: one request of the fixture costs $0.50.
        let file = profile.root().join("config/agent/models.yml");
        let old = std::fs::read_to_string(&file).unwrap();
        let priced = old.replace("maxTokens: 1000\n", "maxTokens: 1000\n        cost:\n          input: 1000\n          output: 0\n          cacheRead: 0\n          cacheWrite: 0\n");
        assert_ne!(priced, old);
        std::fs::write(&file, priced).unwrap();
    }) else { return };
    w.run("Hello there.", common::approve);
    w.process.handle().set_usage_caps(UsageCaps { stop_cents: Some(40), ..Default::default() });
    assert_eq!(ask(&w, json!({"question": "What is a bond?"}))["stopped"], "limit");
    assert_eq!(side(&w), 0, "nothing was sent");
    w.finish();
}

#[test]
fn a_persons_side_question_is_answered_while_the_ai_is_paused() {
    let Some(w) = common::world("btw-paused", false, |_, _, _| {}) else { return };
    w.run("Hello there.", common::approve);
    w.permissions.set_governance(Governance { read_only: true, ..w.profile.governance() });
    ask(&w, json!({"question": "What is a bond?"}));
    let seen = answered(&w);
    assert_eq!(side(&w), 1);
    assert!(!seen.iter().any(|e| e.to_string().contains("about to go on")), "{seen:?}");
    w.finish();
}

#[test]
fn a_limit_reached_beside_a_running_turn_ends_that_turn_once_by_its_own_rule() {
    let Some(w) = common::world("btw-beside", true, |_, _, _| {}) else { return };
    w.permissions.set(PermissionMode::Auto);
    w.process.handle().set_usage_caps(requests(2));
    w.run("Hello there.", common::approve);
    let handle = w.process.handle();
    // The second request starts a command that takes a while; its answer would be the third.
    let turn = std::thread::spawn(move || handle.prompt("SLOWSTEP", Duration::from_secs(60)));
    let mut seen = Vec::new();
    let mut asked = false;
    let until = Instant::now() + Duration::from_secs(40);
    while Instant::now() < until && !seen.iter().any(|e| matches!(e, UiEvent::PromptResult { .. })) {
        let Ok(event) = w.events.recv_timeout(Duration::from_millis(200)) else { continue };
        if let UiEvent::Dialog { id, .. } = &event {
            w.process.handle().answer_dialog(id, lios_engine::DialogAnswer::Value { value: "Approve".into() }).unwrap();
        }
        if !asked && matches!(event, UiEvent::ToolStart { .. }) {
            asked = true;
            assert_eq!(ask(&w, json!({"question": "What is a bond?"}))["stopped"], "limit_requests");
        }
        seen.push(event);
    }
    turn.join().unwrap().unwrap();
    while let Ok(event) = w.events.recv_timeout(Duration::from_secs(2)) {
        seen.push(event);
    }
    let ends: Vec<String> = seen.iter().filter_map(|e| if let UiEvent::PromptResult { status, .. } = e { Some(status.clone()) } else { None }).collect();
    assert!(asked, "the command never started: {seen:?}");
    assert_eq!(ends, ["limit_requests"], "once, by the turn's own rule");
    assert_eq!(side(&w), 0);
    w.finish();
}
