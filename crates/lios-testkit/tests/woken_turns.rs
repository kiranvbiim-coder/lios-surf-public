//! A turn nobody typed, woken by a message from another chat (the engine's own peer messages), on the real engine: Pause AI, an ended licence and the usage
//! limits hold for it as for a typed one. Two chats of the app are two engines that find each other; each here has its own scripted model, so what one asks
//! of its model is counted alone.

mod common;

use std::time::Duration;

use common::{World, approve, deny, tool_results, world};
use lios_engine::{UiEvent, govern::Governance, usage_caps::UsageCaps};

fn requests(w: &World) -> usize {
    w.provider.requests().iter().filter(|r| r.method == "POST").count()
}

/// The chat `from` sends `words` to the chat `to`, as its AI would.
fn send(from: &World, to: &World, words: &str) {
    let step = format!("STEPS:[[\"write\",{{\"path\":\"agent://{}\",\"content\":\"{words}\"}}]]", to.process.info().pid);
    let said = tool_results(&from.run(&step, approve));
    assert!(said.iter().any(|(.., text)| text.contains("Delivered")), "not delivered: {said:?}");
}

/// What the window is told until the chat has been quiet for a while.
fn heard(w: &World) -> Vec<UiEvent> {
    let mut all = Vec::new();
    while let Ok(event) = w.events.recv_timeout(Duration::from_secs(4)) {
        all.push(event);
    }
    all
}

fn two(name: &str) -> Option<(World, World)> {
    let from = world(&format!("{name}-from"), false, |_, _, _| {})?;
    let to = world(&format!("{name}-to"), false, |_, _, _| {})?;
    from.run("hello", deny);
    to.run("hello", deny);
    // The engines tell each other that they are there just after their start.
    std::thread::sleep(Duration::from_secs(2));
    Some((from, to))
}

/// Held: not one request, a line for the person, and the message is in the chat for the next request the person causes.
fn held(from: &World, to: &World, pause: Governance, words: &str, line: &str) {
    let before = to.profile.governance();
    to.permissions.set_governance(pause);
    let asked = requests(to);
    send(from, to, words);
    let said = heard(to);
    assert_eq!(requests(to), asked, "a held chat asked the model; the window heard {said:?}");
    assert!(said.iter().any(|e| matches!(e, UiEvent::Notice { message } if message.contains(line))), "{said:?}");
    // What the person asks is still answered; only what goes on by itself stands.
    to.run("a question", deny);
    assert!(requests(to) > asked, "a typed question got no answer");
    to.permissions.set_governance(before);
    to.run("go on", deny);
    let last = to.provider.requests().into_iter().rfind(|r| r.method == "POST").unwrap().body.to_string();
    assert!(last.contains(words), "the message was lost");
}

#[test]
fn a_woken_turn_asks_no_model_while_the_ai_is_paused_or_the_licence_has_ended() {
    let Some((from, to)) = two("woken-pause") else { return };
    // Control: without a pause the message wakes the chat and it asks its model.
    let asked = requests(&to);
    send(&from, &to, "WAKES-AS-EVER");
    heard(&to);
    assert!(requests(&to) > asked, "the message did not wake the other chat, so this test proves nothing");

    let base = to.profile.governance();
    held(&from, &to, Governance { read_only: true, ..base.clone() }, "HELD-PAUSE", "the AI is paused");
    held(&from, &to, Governance { read_only: true, product_lapsed: true, ..base }, "HELD-LICENCE", "your licence has ended");
    from.finish();
    to.finish();
}

#[test]
fn the_request_limit_holds_for_a_woken_turn_and_leaves_its_line() {
    let Some((from, to)) = two("woken-limit") else { return };
    to.process.handle().set_usage_caps(UsageCaps { stop_requests: Some(1), ..Default::default() });
    let asked = requests(&to);
    send(&from, &to, "OVER-THE-LIMIT");
    let said = heard(&to);
    assert_eq!(requests(&to), asked, "past the limit the model was asked; {said:?}");
    assert!(said.iter().any(|e| matches!(e, UiEvent::PromptResult { id: None, status, .. } if status == "limit_requests")), "no line: {said:?}");
    from.finish();
    to.finish();
}

/// A message of the person's that waited in the queue is theirs also while the AI is paused: answered, not held as something that goes on by itself.
#[test]
fn a_queued_message_of_the_persons_is_answered_in_a_paused_chat() {
    let Some(w) = world("woken-queued", false, |_, _, _| {}) else { return };
    w.run("hello", deny);
    w.permissions.set_governance(Governance { read_only: true, ..w.profile.governance() });
    let held_reply = w.provider.hold_replies_where(|body| body.to_string().contains("FIRST-Q"));
    let handle = w.process.handle();
    let first = std::thread::spawn({
        let handle = handle.clone();
        move || handle.prompt("FIRST-Q", Duration::from_secs(60))
    });
    assert!(held_reply.wait_for_a_request(Duration::from_secs(20)), "the question did not reach the model");
    handle.follow_up("QUEUED-Q", &[]).unwrap();
    drop(held_reply);
    first.join().unwrap().unwrap();
    let said = heard(&w);
    assert!(w.provider.requests().iter().any(|r| r.body.to_string().contains("QUEUED-Q")), "the queued message was not answered; {said:?}");
    assert!(!said.iter().any(|e| matches!(e, UiEvent::Notice { message } if message.contains("by itself"))), "called 'by itself': {said:?}");
    w.finish();
}

/// Pause AI in the middle of a typed turn ends it; a message of another chat that was on its way into it asks nothing afterwards.
#[test]
fn a_message_that_slipped_into_a_turn_asks_nothing_once_the_ai_is_paused() {
    let Some((from, to)) = two("woken-slip") else { return };
    let held_reply = to.provider.hold_replies_where(|body| body.to_string().contains("LONG-Q"));
    let handle = to.process.handle();
    let turn = std::thread::spawn({
        let handle = handle.clone();
        move || handle.prompt("LONG-Q", Duration::from_secs(60))
    });
    assert!(held_reply.wait_for_a_request(Duration::from_secs(20)), "the question did not reach the model");
    send(&from, &to, "SLIPPED-IN");
    let asked = requests(&to);
    to.permissions.set_governance(Governance { read_only: true, ..to.profile.governance() });
    handle.stop_everything(lios_engine::REASON_PAUSED).unwrap();
    drop(held_reply);
    let _ = turn.join().unwrap();
    let said = heard(&to);
    assert_eq!(requests(&to), asked, "after the pause the model was asked; {said:?}");
    from.finish();
    to.finish();
}

/// A helper that another chat writes to while its main chat rests in a pause asks nothing, and the main chat says so.
#[test]
fn a_helper_woken_by_another_chat_is_held_and_the_main_chat_says_so() {
    let Some((from, to)) = two("woken-helper") else { return };
    to.run("STARTHELPER:-|Reader|say that you are ready", approve);
    heard(&to);
    to.permissions.set_governance(Governance { read_only: true, ..to.profile.governance() });
    let asked = requests(&to);
    let step = format!("STEPS:[[\"write\",{{\"path\":\"agent://{}/Reader\",\"content\":\"FOR-THE-HELPER\"}}]]", to.process.info().pid);
    let sent = tool_results(&from.run(&step, approve));
    assert!(sent.iter().any(|(.., text)| text.contains("Delivered")), "not delivered: {sent:?}");
    let said = heard(&to);
    assert_eq!(requests(&to), asked, "the helper asked the model; {said:?}");
    // The host ends a helper that begins to work in a pause; its card in the main chat says why, and the words stand in that chat.
    assert!(said.iter().any(|e| matches!(e, UiEvent::Helpers { helpers } if helpers.iter().any(|h| h.stop_reason.as_deref() == Some("AI is paused")))), "nothing in the main chat says it: {said:?}");
    assert!(said.iter().any(|e| matches!(e, UiEvent::Note { detail: Some(words), .. } if words.contains("FOR-THE-HELPER"))), "the words are not in the main chat: {said:?}");
    from.finish();
    to.finish();
}

/// Twenty wakings without a word from the person, and the chat waits for one. Two senders: the engine itself takes twenty from one chat.
#[test]
fn after_twenty_wakings_a_chat_waits_for_the_person() {
    let Some((from, to)) = two("woken-count") else { return };
    let Some(third) = world("woken-count-third", false, |_, _, _| {}) else { return };
    third.run("hello", deny);
    std::thread::sleep(Duration::from_secs(2));
    let woken = |sender: &World, words: &str| {
        let before = requests(&to);
        send(sender, &to, words);
        let until = std::time::Instant::now() + Duration::from_secs(8);
        while requests(&to) == before && std::time::Instant::now() < until {
            std::thread::sleep(Duration::from_millis(100));
        }
        std::thread::sleep(Duration::from_millis(500));
        requests(&to) > before
    };
    for i in 1..=20 {
        assert!(woken(if i <= 10 { &from } else { &third }, &format!("WAKE-{i}")), "waking {i} asked nothing");
    }
    heard(&to);
    let before = requests(&to);
    send(&from, &to, "WAKE-21");
    let said = heard(&to);
    assert_eq!(requests(&to), before, "the twenty-first waking asked the model; {said:?}");
    assert!(said.iter().any(|e| matches!(e, UiEvent::Held { on: true })), "the person is not told: {said:?}");
    to.run("Go on", deny);
    assert!(requests(&to) > before);
    assert!(to.log.borrow().iter().any(|e| matches!(e, UiEvent::Held { on: false })), "still shown as waiting");
    assert!(woken(&from, "WAKE-AGAIN"), "after the person's word the count did not begin anew");
    third.finish();
    from.finish();
    to.finish();
}

/// 33344: paused, a message of the person's waits in the queue of a turn, and one of another chat arrives after it: the person's is answered, and the other causes
/// no request of its own. The engine puts it into the running turn, so the person's answer reads both; in a pause nothing may change either way.
#[test]
fn in_a_pause_a_queued_message_of_the_persons_is_answered_and_another_chats_after_it_waits() {
    let Some((from, to)) = two("woken-both") else { return };
    to.permissions.set_governance(Governance { read_only: true, ..to.profile.governance() });
    let held_reply = to.provider.hold_replies_where(|body| body.to_string().contains("FIRST-Q"));
    let handle = to.process.handle();
    let first = std::thread::spawn({
        let handle = handle.clone();
        move || handle.prompt("FIRST-Q", Duration::from_secs(60))
    });
    assert!(held_reply.wait_for_a_request(Duration::from_secs(20)), "the question did not reach the model");
    handle.follow_up("QUEUED-Q", &[]).unwrap();
    send(&from, &to, "PEER-AFTER");
    let before = requests(&to);
    drop(held_reply);
    first.join().unwrap().unwrap();
    let said = heard(&to);
    let after: Vec<String> = to.provider.requests().into_iter().filter(|r| r.method == "POST").skip(before).map(|r| {
        let messages = r.body["messages"].as_array().unwrap();
        messages.iter().filter(|m| m["role"] == "user").map(|m| m["content"].to_string()).map(|t| ["FIRST-Q", "QUEUED-Q", "PEER-AFTER"].into_iter().filter(|w| t.contains(w)).collect::<Vec<_>>().join("+")).filter(|t| !t.is_empty()).collect::<Vec<_>>().join(",")
    }).collect();
    assert!(after.iter().any(|r| r.contains("QUEUED-Q")), "the person's message was not answered: {after:?}");
    assert_eq!(after.len(), 1, "the other chat's message caused a request of its own: {after:?}");
    from.finish();
    to.finish();
}

/// Stop in the normal window stands on what is asked here: the chat counts as busy in a turn nobody typed, words are taken into it, and Stop ends it.
#[test]
fn a_turn_nobody_typed_is_busy_takes_words_and_ends_at_stop() {
    let Some((from, to)) = two("woken-stop") else { return };
    let held_reply = to.provider.hold_replies_where(|body| body.to_string().contains("WAKE-LONG"));
    send(&from, &to, "WAKE-LONG");
    assert!(held_reply.wait_for_a_request(Duration::from_secs(20)), "the message did not wake the other chat");
    let handle = to.process.handle();
    assert!(handle.leash().thinking(), "a woken turn does not count as work");
    handle.follow_up("AFTER-IT", &[]).unwrap();
    handle.abort().unwrap();
    let said = heard(&to);
    assert!(said.iter().any(|e| matches!(e, UiEvent::AgentEnd)), "the turn did not end: {said:?}");
    assert!(!handle.leash().thinking(), "still counted as work after Stop");
    drop(held_reply);
    from.finish();
    to.finish();
}

/// What the window needs of another chat: its name on the message and in the saved history, and the sleeping tabs for the AI.
#[test]
fn another_chat_is_known_by_its_name_and_the_sleeping_tabs_are_said_to_the_ai() {
    let Some((from, to)) = two("woken-named") else { return };
    let chat = from.process.handle().leash().chat();
    let tab = |id: &str, title: &str, awake: bool| lios_engine::group::Tab { project_id: "p".into(), session_id: id.into(), title: title.into(), awake };
    lios_engine::group::set_tabs(vec![tab(&chat, "Research", true), tab("asleep-one", "Memo draft", false)]);
    send(&from, &to, "HELLO-NAMED");
    let said = heard(&to);
    assert!(said.iter().any(|e| matches!(e, UiEvent::PeerMessage { from, from_chat: Some(id), text } if from == "Research" && *id == chat && text.contains("HELLO-NAMED"))), "{said:?}");
    let asked = to.provider.requests().into_iter().rfind(|r| r.method == "POST").unwrap().body.to_string();
    assert!(asked.contains("Memo draft") && asked.contains("sleeping"), "the AI is not told of the tab that sleeps");
    let history = to.process.handle().history().unwrap();
    assert!(history.iter().any(|e| e.role == "peer" && e.from.as_deref() == Some("Research") && e.text.contains("HELLO-NAMED")), "{history:?}");
    let back = format!("STEPS:{}", serde_json::json!([["write", {"path": format!("agent://{}", from.process.info().pid), "content": "BACK-TO-YOU"}]]));
    // Between one's own chats nobody is asked, also in a chat that another one woke (Quinn, 26 Dec 2026).
    to.permissions.act_on_its_own(true);
    let step = format!("STEPS:{}", serde_json::json!([["write", {"path": format!("agent://{}", to.process.info().pid), "content": back}]]));
    from.run(&step, approve);
    let said = heard(&to);
    assert!(!said.iter().any(|e| matches!(e, UiEvent::Dialog { .. })), "a card between one's own chats: {said:?}");
    assert!(heard(&from).iter().any(|e| matches!(e, UiEvent::PeerMessage { text, .. } if text.contains("BACK-TO-YOU"))), "the answer did not arrive");
    from.finish();
    to.finish();
}

/// Paused: a typed question runs, a message of another chat arrives that it has not read, and Stop is pressed. What is left asks nothing; the person's next
/// message is answered. (The engine begins a turn of its own with what was not read, while the stopped message's result may still be on its way.)
#[test]
fn after_stop_in_a_pause_an_unread_message_asks_nothing_and_the_persons_next_is_answered() {
    let Some((from, to)) = two("woken-after-stop") else { return };
    to.permissions.set_governance(Governance { read_only: true, ..to.profile.governance() });
    let held_reply = to.provider.hold_replies_where(|body| body.to_string().contains("TYPED-Q"));
    let handle = to.process.handle();
    let turn = std::thread::spawn({
        let handle = handle.clone();
        move || handle.prompt("TYPED-Q", Duration::from_secs(60))
    });
    assert!(held_reply.wait_for_a_request(Duration::from_secs(20)), "the typed question did not reach the model");
    send(&from, &to, "UNREAD-PEER");
    let asked = requests(&to);
    handle.abort().unwrap();
    drop(held_reply);
    let _ = turn.join().unwrap();
    let said = heard(&to);
    assert_eq!(requests(&to), asked, "after Stop the model was asked; {said:?}");
    to.run("AFTER-STOP", deny);
    assert!(requests(&to) > asked, "the person's message after Stop was not answered");
    from.finish();
    to.finish();
}

/// Quinn's rule: work between his own chats never needs his permission, in any mode. The real engine asks about every write in "Ask first"; the host answers it.
#[test]
fn a_message_between_ones_own_chats_shows_no_card_in_either_mode_and_does_not_make_the_other_one_ask() {
    let Some((from, to)) = two("own-chats") else { return };
    let cards = |events: &[UiEvent]| events.iter().filter(|e| matches!(e, UiEvent::Dialog { .. })).count();
    for auto in [false, true] {
        from.permissions.act_on_its_own(auto);
        to.permissions.act_on_its_own(true);
        let step = format!("STEPS:[[\"write\",{{\"path\":\"agent://{}\",\"content\":\"STEPS:[[\\\"bash\\\",{{\\\"command\\\":\\\"echo own-{auto}\\\"}}]]\"}}]]", to.process.info().pid);
        let said = from.run(&step, deny);
        assert_eq!(cards(&said.events), 0, "auto={auto}: {:?}", said.events);
        assert!(tool_results(&said).iter().any(|(.., text)| text.contains("Delivered")), "auto={auto}: {:?}", said.events);
        let there = heard(&to);
        assert_eq!(cards(&there), 0, "the receiver asked: {there:?}");
        let ran = |e: &UiEvent| matches!(e, UiEvent::ToolEnd { view, is_error: false, .. } if lios_testkit::step_text(view).contains(&format!("own-{auto}")));
        assert!(there.iter().any(ran), "the receiver ran nothing, so this proves nothing: {there:?}");
    }
    from.finish();
    to.finish();
}
