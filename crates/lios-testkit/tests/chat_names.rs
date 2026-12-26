//! A chat without a name gets one while the AI first answers (lios-engine/src/auto_name.rs), on the real engine with the scripted model.

mod common;

use std::time::{Duration, Instant};

use common::*;
use lios_engine::UiEvent;
use lios_testkit::{CHAT_NAME, asks_for_a_title};
use serde_json::json;

fn titles_asked(w: &World) -> usize {
    w.provider.requests().iter().filter(|r| r.method == "POST" && asks_for_a_title(&r.body)).count()
}

fn name_of(w: &World) -> Option<String> {
    w.process.handle().session_view().unwrap()["sessionName"].as_str().filter(|n| !n.is_empty()).map(str::to_owned)
}

/// Collects events until `done` or eight seconds pass.
fn until(w: &World, events: &mut Vec<UiEvent>, done: impl Fn(&[UiEvent]) -> bool) -> bool {
    let end = Instant::now() + Duration::from_secs(8);
    while !done(events) && Instant::now() < end {
        if let Ok(event) = w.events.recv_timeout(Duration::from_millis(100)) {
            events.push(event);
        }
    }
    done(events)
}

fn named(events: &[UiEvent]) -> bool {
    events.iter().any(|e| matches!(e, UiEvent::SessionChanged { title: Some(t), .. } if !t.is_empty()))
}

fn quiet(w: &World, events: &mut Vec<UiEvent>) {
    while let Ok(event) = w.events.recv_timeout(Duration::from_secs(1)) {
        events.push(event);
    }
}

fn messages(w: &World) -> usize {
    w.process.handle().command("get_messages", json!({})).unwrap().as_array().unwrap().len()
}

#[test]
fn an_unnamed_chat_is_named_once_quietly_and_the_request_is_counted() {
    let Some(w) = world("chat-names", false, |_, _, _| {}) else { return };
    w.process.handle().name_chats();
    // A greeting names no task: the engine asks no model, and that is no try.
    // On a slow computer the reply may be there before the engine looks, and it names the chat from both: once all the same.
    let mut events = w.run("hi", approve).events;
    quiet(&w, &mut events);
    let early = titles_asked(&w);
    assert!((early, name_of(&w)) == (0, None) || (cfg!(windows) && (early, name_of(&w).as_deref()) == (1, Some(CHAT_NAME))), "{early} {:?}", name_of(&w));
    let first = events.clone();
    assert!(!events.iter().any(|e| matches!(e, UiEvent::CommandOutput { .. })), "{events:?}");

    let mut events = w.run("Explain how the price of a bond moves when rates rise", approve).events;
    assert!(early == 1 || until(&w, &mut events, named), "{events:?}");
    quiet(&w, &mut events);
    assert_eq!(titles_asked(&w), 1, "a name without the terminal's icon is one request");
    assert_eq!(name_of(&w).as_deref(), Some(CHAT_NAME));
    assert!(!events.iter().any(|e| matches!(e, UiEvent::CommandOutput { .. })), "nothing is said of it: {events:?}");
    let counted = |events: &[UiEvent]| events.iter().filter(|e| matches!(e, UiEvent::Usage { .. })).count();

    let mut more = w.run("And when they fall?", approve).events;
    quiet(&w, &mut more);
    assert_eq!(counted(&first) + counted(&events) + counted(&more), 4, "three answers and the name: {events:?} {more:?}");
    assert_eq!((titles_asked(&w), name_of(&w)), (1, Some(CHAT_NAME.to_owned())), "a named chat is left alone");
    assert_eq!(messages(&w), 6, "the chat holds what was said and nothing else");
    w.finish();
}

#[test]
fn a_name_the_person_gives_while_one_is_made_wins() {
    let Some(w) = world("chat-names-person", false, |_, _, _| {}) else { return };
    let handle = w.process.handle();
    handle.name_chats();
    let hold = w.provider.hold_replies_where(asks_for_a_title);
    let mut events = w.run("Explain how the price of a bond moves when rates rise", approve).events;
    assert!(hold.wait_for_a_request(Duration::from_secs(10)), "the engine asks for a name");
    // The end of the turn does not wait for the name (`run` came back while its request is held), nor does the person's rename.
    let done = events.iter().position(|e| matches!(e, UiEvent::PromptResult { .. })).expect("the turn ended");
    assert!(events[..done].iter().any(|e| matches!(e, UiEvent::AgentEnd)));
    let asked = Instant::now();
    handle.command("set_session_name", json!({"name": "My bonds"})).unwrap();
    assert!(asked.elapsed() < Duration::from_secs(1), "{:?}", asked.elapsed());
    drop(hold);
    quiet(&w, &mut events);
    assert_eq!(name_of(&w).as_deref(), Some("My bonds"));
    assert!(!events.iter().any(|e| matches!(e, UiEvent::CommandOutput { .. })), "{events:?}");
    let mut events = w.run("And when they fall?", approve).events;
    quiet(&w, &mut events);
    assert_eq!((titles_asked(&w), name_of(&w).as_deref()), (1, Some("My bonds")));
    w.finish();
}

/// The name is made beside the turn: the messages waiting behind it still go out, in their order, each once.
#[test]
fn messages_waiting_in_the_queue_are_not_touched() {
    let Some(w) = world("chat-names-queue", false, |_, _, _| {}) else { return };
    let handle = w.process.handle();
    handle.name_chats();
    let hold = w.provider.hold_replies_where(asks_for_a_title);
    let first = std::thread::spawn({
        let handle = handle.clone();
        move || handle.prompt("SLOWREPLY about the price of a bond", Duration::from_secs(60)).map(|o| o.status)
    });
    let mut events = Vec::new();
    assert!(until(&w, &mut events, |all| all.iter().any(|e| matches!(e, UiEvent::AssistantDelta { .. }))));
    handle.follow_up("second question about rates", &[]).unwrap();
    handle.follow_up("third question about yields", &[]).unwrap();
    assert!(hold.wait_for_a_request(Duration::from_secs(10)));
    drop(hold);
    assert!(until(&w, &mut events, named), "{events:?}");
    assert_eq!(first.join().unwrap().unwrap().as_deref(), Some("completed"));
    quiet(&w, &mut events);
    let said: Vec<String> = handle.command("get_messages", json!({})).unwrap().as_array().unwrap().iter().filter(|m| m["role"] == "user").map(|m| m["content"].to_string()).collect();
    let at = |text: &str| said.iter().position(|m| m.contains(text)).unwrap_or_else(|| panic!("{text}: {said:?}"));
    assert!(at("SLOWREPLY") < at("second question") && at("second question") < at("third question"), "{said:?}");
    for text in ["SLOWREPLY", "second question", "third question", "/rename"] {
        assert_eq!(said.iter().filter(|m| m.contains(text)).count(), usize::from(text != "/rename"), "{text}: {said:?}");
    }
    assert_eq!(titles_asked(&w), 1);
    // `/rename` went into a running reply: it is neither a message to the model nor one in the queue.
    assert!(w.provider.requests().iter().all(|r| !r.body.to_string().contains("/rename")));
    assert!(events.iter().all(|e| !matches!(e, UiEvent::Queue { steering, follow_up } if steering.iter().chain(follow_up).any(|m| m.contains("/rename")))), "{events:?}");
    w.finish();
}

/// The engine is slow to name the chat: the end of the turn and the next message do not wait for it.
#[test]
fn a_slow_name_holds_up_nothing() {
    let Some(w) = world("chat-names-slow", false, |_, _, _| {}) else { return };
    w.process.handle().name_chats();
    let hold = w.provider.hold_replies_where(asks_for_a_title);
    let began = Instant::now();
    let mut events = w.run("Explain how the price of a bond moves when rates rise", approve).events;
    events.extend(w.run("And when they fall?", approve).events);
    assert!(began.elapsed() < Duration::from_secs(8), "{:?}", began.elapsed());
    std::thread::sleep(Duration::from_secs(10).saturating_sub(began.elapsed()));
    assert_eq!(titles_asked(&w), 1, "one at a time");
    drop(hold);
    assert!(until(&w, &mut events, named), "{events:?}");
    quiet(&w, &mut events);
    assert_eq!(name_of(&w).as_deref(), Some(CHAT_NAME));
    assert!(!events.iter().any(|e| matches!(e, UiEvent::CommandOutput { .. })), "{events:?}");
    w.finish();
}

#[test]
fn nothing_is_asked_while_the_ai_is_paused_or_for_the_last_allowed_request() {
    let Some(w) = world("chat-names-limits", false, |_, _, _| {}) else { return };
    let handle = w.process.handle();
    handle.name_chats();
    let base = w.permissions.governance();
    w.permissions.set_governance(lios_engine::govern::Governance { read_only: true, ..base.clone() });
    let mut events = w.run("Explain how the price of a bond moves when rates rise", approve).events;
    quiet(&w, &mut events);
    assert_eq!(titles_asked(&w), 0, "paused");
    w.permissions.set_governance(base);
    // One of the two allowed requests is used and the next answer takes the other.
    handle.set_usage_caps(lios_engine::usage_caps::UsageCaps { stop_requests: Some(2), ..Default::default() });
    let mut events = w.run("Explain it once more", approve).events;
    quiet(&w, &mut events);
    assert_eq!(titles_asked(&w), 0, "the last request is the person's");
    handle.set_usage_caps(Default::default());
    let mut events = w.run("And when they fall?", approve).events;
    assert!(until(&w, &mut events, named), "each message has its try: {events:?}");
    w.finish();
}

/// Another chat is begun in the same engine while a name for the first is still being made: nothing of it reaches the new one.
#[test]
fn a_name_in_the_making_never_lands_on_the_next_chat() {
    let Some(w) = world("chat-names-next", false, |_, _, _| {}) else { return };
    let handle = w.process.handle();
    handle.name_chats();
    let hold = w.provider.hold_replies_where(asks_for_a_title);
    w.run("Explain how the price of a bond moves when rates rise", approve);
    assert!(hold.wait_for_a_request(Duration::from_secs(10)));
    let open = || handle.command("get_state", json!({})).unwrap()["sessionId"].as_str().expect("a chat is open").to_owned();
    let before = open();
    handle.command("new_session", json!({})).unwrap();
    assert_ne!(open(), before);
    drop(hold);
    let mut events = Vec::new();
    quiet(&w, &mut events);
    assert_eq!(name_of(&w), None);
    assert!(!events.iter().any(|e| matches!(e, UiEvent::CommandOutput { .. })) && !named(&events), "{events:?}");
    // It is named by its own message.
    let mut events = w.run("Now compare two listed banks", approve).events;
    assert!(until(&w, &mut events, named), "{events:?}");
    assert_eq!(titles_asked(&w), 2);
    w.finish();
}
