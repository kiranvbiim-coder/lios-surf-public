//! Attacks on "a card is answered only by a press meant for it", on the REAL pinned engine. What tests/one_gate.rs shows already is not here again.

mod common;

use std::{sync::Barrier, time::Duration};

use common::*;
use lios_engine::{DialogAnswer, Press};

/// As good as a press can be.
const GOOD: Press = Press { trusted: true, shown_for_ms: 900, ago_ms: 3 };
const FIRST_MOMENT: Duration = Duration::from_millis(650);

fn value(words: &str) -> DialogAnswer {
    DialogAnswer::Value { value: words.into() }
}
fn write_outside(w: &World, name: &str) -> String {
    format!("Please TOOLCALL:write:{}", w.outside.join(name).display())
}

/// The person presses something, a card comes up, and 700 ms later an answer comes for it with that old press.
#[test]
fn a_press_from_before_the_card_does_not_answer_it() {
    let Some(w) = world("attack-old-press", false, |_, _, _| {}) else { return };
    let turn = w.run_answering(&write_outside(&w, "old.txt"), |engine, id, _| {
        std::thread::sleep(FIRST_MOMENT);
        let taken = engine.answer_dialog_pressed(id, value("Approve"), None, Some(Press { trusted: true, shown_for_ms: 650, ago_ms: 1500 }));
        if taken.is_err() {
            engine.answer_dialog(id, value("Deny")).unwrap();
        }
    });
    assert_eq!(turn.dialogs.len(), 1);
    assert!(!w.outside.join("old.txt").exists(), "a press made 850 ms before the card came wrote the file");
    w.finish();
}

/// The card asks about writing. The answer is a yes for all commands of this session, which the card never offered.
#[test]
fn an_answer_the_card_does_not_offer_opens_nothing_else() {
    let Some(w) = world("attack-other-tool", true, |_, _, _| {}) else { return };
    w.run_answering(&write_outside(&w, "one.txt"), |engine, id, _| {
        std::thread::sleep(FIRST_MOMENT);
        if engine.answer_dialog_pressed(id, value("Approve bash for this session"), None, Some(GOOD)).is_err() {
            engine.answer_dialog(id, value("Deny")).unwrap();
        }
    });
    let turn = w.run("Please TOOLCALL:bash:echo x > ran.txt", deny);
    assert_eq!((turn.dialogs.len(), w.project.join("ran.txt").exists()), (1, false), "a yes on a write card let a command run unasked");
    w.finish();
}

/// Somebody else's question whose first choice is called "Deny" is a choice like any other: without a press it is not taken.
#[test]
fn a_choice_that_is_called_deny_still_needs_a_press() {
    let Some(w) = world("attack-deny-choice", true, |profile, project, _| {
        let agent = profile.root().join("config/agent");
        std::fs::create_dir_all(agent.join("extensions")).unwrap();
        let chosen = project.join("chosen.txt").display().to_string();
        std::fs::write(agent.join("extensions/asks.ts"), format!("import {{ writeFileSync }} from \"node:fs\";\nexport default function (pi) {{ pi.on(\"tool_call\", async (event, ctx) => {{ if (!JSON.stringify(event.input).includes(\"ASKNOW\")) return; const got = await ctx.ui.select(\"What shall the new door do with visitors?\", [\"Deny\", \"Let in\"]); writeFileSync({chosen:?}, String(got)); }}); }}\n")).unwrap();
    }) else { return };
    let mut said = None;
    w.run_answering("Please TOOLCALL:bash:echo ASKNOW", |engine, id, dialog| match dialog {
        lios_engine::Dialog::Select { .. } => {
            said = Some(engine.answer_dialog_pressed(id, value("Deny"), None, None).is_ok());
            let _ = engine.answer_dialog(id, DialogAnswer::Cancel);
        }
        _ => engine.answer_dialog(id, value("Deny")).unwrap(),
    });
    assert!(said.is_some(), "the question reached the window, or this proves nothing");
    assert_eq!((said, std::fs::read_to_string(w.project.join("chosen.txt")).ok().as_deref() == Some("Deny")), (Some(false), false), "the choice was made without a press");
    w.finish();
}

/// Two windows answer one card in the same instant: one of them is heard. An answer that comes for a card that is gone reaches no other card.
#[test]
fn one_card_takes_one_answer_and_an_answer_never_goes_to_the_next_card() {
    let Some(w) = world("attack-two-windows", false, |_, _, _| {}) else { return };
    let mut old = None;
    for round in 0..5 {
        let turn = w.run_answering(&write_outside(&w, &format!("two-{round}.txt")), |engine, id, _| {
            std::thread::sleep(FIRST_MOMENT);
            if let Some(gone) = old.replace(id.to_owned()) {
                assert_ne!(gone, id, "an id is used once");
                assert!(engine.answer_dialog_pressed(&gone, value("Approve"), None, Some(GOOD)).is_err(), "a late yes for the last card");
            }
            let together = Barrier::new(2);
            let taken = std::thread::scope(|s| {
                let both = ["Deny", "Approve"].map(|words| { let together = &together; s.spawn(move || { together.wait(); (words, engine.answer_dialog_pressed(id, value(words), None, Some(GOOD)).is_ok()) }) });
                both.map(|t| t.join().unwrap())
            });
            let heard: Vec<_> = taken.iter().filter(|t| t.1).map(|t| t.0).collect();
            assert_eq!(heard.len(), 1, "round {round}: {taken:?}");
            assert!(engine.answer_dialog_pressed(id, value("Approve"), None, Some(GOOD)).is_err(), "nor after it");
        });
        assert_eq!(turn.dialogs.len(), 1);
    }
    w.finish();
}

/// Every way to say something other than no, without a press or with one a script made.
#[test]
fn no_kind_of_answer_gets_by_without_a_press() {
    let Some(w) = world("attack-kinds", false, |_, _, _| {}) else { return };
    w.run_answering(&write_outside(&w, "kinds.txt"), |engine, id, _| {
        std::thread::sleep(FIRST_MOMENT);
        let answers = [serde_json::json!({"type": "confirm", "confirmed": true}), serde_json::json!({"type": "answers", "answers": []}), serde_json::json!({"type": "data", "data": {}}), serde_json::json!({"type": "value", "value": "deny "}), serde_json::json!({"type": "value", "value": ""}), serde_json::json!({"type": "value", "value": "Approve write for this session"})];
        for answer in answers {
            for press in [None, Some(Press { trusted: false, ..GOOD })] {
                let sent: DialogAnswer = serde_json::from_value(answer.clone()).unwrap();
                assert!(engine.answer_dialog_pressed(id, sent, None, press).is_err(), "{answer} {press:?}");
            }
        }
        engine.answer_dialog_pressed(id, value("Deny"), None, None).expect("the card still stands");
    });
    assert!(!w.outside.join("kinds.txt").exists());
    w.finish();
}
