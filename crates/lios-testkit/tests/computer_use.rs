//! Mouse, keyboard and screen on the real engine. The test computer has no screen, so an allowed use does nothing there; what is proven is who is asked and what gets through.
mod common;
use common::{Turn, World, world};
use lios_engine::{Dialog, DialogAnswer, ModelRef, UiEvent};
use std::time::Duration;

/// The engine's own name for them, and the same put together so that no search in the text of the code finds it.
const PLAIN: &str = "return await computer.run(async (d) => 'USED')";
const HIDDEN: &str = "const c = globalThis['comp' + 'uter']; return await c.run(async (d) => 'USED')";
const NOT_ALLOWED: &str = "The person did not allow the use of mouse, keyboard and screen";

fn code(language: &str, code: &str) -> String {
    format!("Please TOOLCALL:call:eval {}", serde_json::json!({"language": language, "code": code}))
}

/// The answer to a question about mouse and keyboard; every other one is a fault here.
fn says(answer: &'static str) -> impl Fn(&Dialog) -> DialogAnswer {
    move |d| {
        let Dialog::Select { options, kind, title, initial_index, .. } = d else { panic!("another question: {d:?}") };
        assert_eq!(kind.as_deref(), Some("computer"), "{title}");
        assert!(title.starts_with("LiOS-Surf asks, not the AI: may the AI use your mouse"), "{title}");
        assert_eq!(options.get(initial_index.unwrap_or(9)).map(String::as_str), Some("No"));
        DialogAnswer::Value { value: options.iter().find(|o| o.as_str() == answer).unwrap().clone() }
    }
}

/// What the last step gave back to the AI.
fn gave(turn: &Turn) -> String {
    turn.events.iter().rev().find_map(|e| match e { UiEvent::ToolEnd { audit_output, view, .. } => Some(audit_output.clone().unwrap_or_else(|| format!("{view:?}"))), _ => None }).unwrap_or_default()
}

fn switch(w: &World, to: &str) {
    w.process.handle().prompt(&format!("/computer {to}"), Duration::from_secs(20)).unwrap();
}

#[test]
fn mouse_and_keyboard_are_off_at_first_and_asked_about_when_on_though_the_ai_acts_on_its_own() {
    let Some(w) = world("computer", false, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    for how in [PLAIN, HIDDEN] {
        let turn = w.run(&code("js", how), |d| panic!("off, and asked: {d:?}"));
        assert!(!gave(&turn).contains("USED"), "off, and used: {}", gave(&turn));
    }
    switch(&w, "on");
    // A no: nothing is done, by either way, and the same message is not asked again.
    let both = "let said = []; for (const c of [computer, globalThis['comp' + 'uter']]) try { said.push(await c.run(async (d) => 'USED')); } catch (e) { said.push(String(e)); } return said.join(' | ')";
    let turn = w.run(&code("js", both), says("No"));
    assert_eq!(turn.dialogs.len(), 1, "{:?}", turn.dialogs);
    assert!(gave(&turn).matches(NOT_ALLOWED).count() == 2 && !gave(&turn).contains("USED"), "{}", gave(&turn));
    // A direct call and Python go the same way.
    let turn = w.run(&code("js", "return await computer.focusedWindow()"), says("No"));
    assert!(turn.dialogs.len() == 1 && gave(&turn).contains(NOT_ALLOWED), "{}", gave(&turn));
    let turn = w.run(&code("py", "await computer.run(\"return 'USED'\")"), says("No"));
    assert!(turn.dialogs.len() == 1 && gave(&turn).contains(NOT_ALLOWED), "{} {}", turn.dialogs.len(), gave(&turn));
    // A yes for one message is over with the next one; a yes for the chat stays, until another chat.
    let turn = w.run(&code("js", HIDDEN), says("Yes, for this message"));
    assert!(turn.dialogs.len() == 1 && gave(&turn).contains("USED"), "{}", gave(&turn));
    assert!(w.process.handle().screen_allowed(), "the app knows the AI may press its buttons");
    let turn = w.run(&code("js", PLAIN), says("Yes, for this chat"));
    assert!(turn.dialogs.len() == 1 && gave(&turn).contains("USED"), "{}", gave(&turn));
    let turn = w.run(&code("js", PLAIN), |d| panic!("the yes for the chat is forgotten: {d:?}"));
    assert!(gave(&turn).contains("USED"), "{}", gave(&turn));
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    w.process.handle().open_session(&w.profile.sessions_dir(), Some(&model), None).unwrap();
    switch(&w, "on");
    let turn = w.run(&code("js", PLAIN), says("No"));
    assert!(turn.dialogs.len() == 1 && gave(&turn).contains(NOT_ALLOWED), "another chat has its own word: {}", gave(&turn));
    assert!(!w.process.handle().screen_allowed(), "a no is no yes, and another chat begins without one");
    switch(&w, "off");
    assert!(!w.process.handle().screen_allowed());
    let turn = w.run(&code("js", HIDDEN), |d| panic!("off again, and asked: {d:?}"));
    assert!(!gave(&turn).contains("USED"), "{}", gave(&turn));
    w.finish();
}

/// Whoever switches it on, the AI by the settings file too: the use itself is what is asked about. And an answer that comes after the step had to end holds for the next one.
#[test]
fn mouse_and_keyboard_switched_on_by_the_settings_are_asked_about_all_the_same_and_helpers_too() {
    let Some(w) = world("computer-set", false, |profile, _, _| {
        let file = profile.root().join("config/agent/config.yml");
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        let had = std::fs::read_to_string(&file).unwrap_or_default();
        std::fs::write(&file, format!("{had}\ncomputer:\n  enabled: true\n")).unwrap();
    }) else { return };
    w.permissions.act_on_its_own(true);
    let step = serde_json::json!({"language": "js", "code": PLAIN, "timeout": 5}).to_string();
    let turn = w.run(&format!("Please TOOLCALL:call:eval {step}"), |d| {
        std::thread::sleep(Duration::from_secs(9));
        says("Yes, for this chat")(d)
    });
    assert_eq!(turn.dialogs.len(), 1, "{:?}", turn.dialogs);
    let turn = w.run(&code("js", PLAIN), |d| panic!("the slow yes is forgotten: {d:?}"));
    assert!(gave(&turn).contains("USED"), "after a slow yes: {}", gave(&turn));
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    w.process.handle().open_session(&w.profile.sessions_dir(), Some(&model), None).unwrap();
    // A helper has nobody of its own to ask: the person is asked in the chat, or it is refused; it never goes through by itself.
    let before = w.provider.requests().len();
    let mut asked = w.run(&format!("Please STARTHELPER:-|look|TOOLCALL:call:eval {step}"), says("No")).dialogs.len();
    let end = std::time::Instant::now() + Duration::from_secs(30);
    // What the helper's own step gave back stands in its next request.
    let gave_back = || {
        w.provider.requests().iter().skip(before).flat_map(|r| r.body["messages"].as_array().cloned().unwrap_or_default()).filter(|m| m["role"] == "tool").map(|m| m["content"].to_string()).collect::<Vec<_>>()
    };
    // It works on beside the chat, so its question comes when the chat's own turn is over.
    while std::time::Instant::now() < end && !gave_back().iter().any(|t| t.contains(NOT_ALLOWED)) {
        if let Ok(UiEvent::Dialog { id, dialog }) = w.events.recv_timeout(Duration::from_millis(300)) {
            asked += 1;
            w.process.handle().answer_dialog(&id, says("No")(&dialog)).unwrap();
        }
    }
    assert!(gave_back().iter().any(|t| t.contains(NOT_ALLOWED)) && asked == 1, "the helper's step: {asked} questions, {:?}", gave_back());
    assert!(!gave_back().iter().any(|t| t.contains("USED")), "{:?}", gave_back());
    w.finish();
}
