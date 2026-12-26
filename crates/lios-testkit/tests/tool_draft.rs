//! A tool call the model is still writing shows in the step as its arguments grow (through the real engine), masked, and the same
//! call id then starts the step.

mod common;

use lios_engine::UiEvent;

fn drafts(turn: &common::Turn) -> Vec<(String, String, Option<String>, bool)> {
    turn.events
        .iter()
        .filter_map(|e| match e {
            UiEvent::ToolDraft { id, name, args, done } => Some((id.clone(), name.clone(), args.clone(), *done)),
            _ => None,
        })
        .collect()
}

#[test]
fn a_call_being_written_streams_masked_arguments_and_the_same_id_starts_the_step() {
    let Some(w) = common::world("tool-draft", true, |_, _, _| {}) else { return };
    let turn = w.run("Please LEAKYSTEP", common::approve);
    let all = drafts(&turn);
    assert!(all.len() >= 2, "a preview while the call grows, then the finished call: {all:?}");
    let (id, name, last, done) = all.last().unwrap().clone();
    assert!(done && name == "bash", "{all:?}");
    let shown: String = all.iter().filter_map(|d| d.2.clone()).collect::<Vec<_>>().join("\n");
    assert!(shown.contains("command:") && shown.contains("cat "), "the command shows: {shown}");
    for secret in ["sk-live-abcdef1234567890", "abcdef123456", "zzz"] {
        assert!(!shown.contains(secret), "{secret} in {shown}");
    }
    assert!(last.is_some());
    let started = turn.events.iter().position(|e| matches!(e, UiEvent::ToolStart { id: s, .. } if *s == id)).expect("the same call id starts the step");
    let first_draft = turn.events.iter().position(|e| matches!(e, UiEvent::ToolDraft { id: s, .. } if *s == id)).unwrap();
    assert!(first_draft < started, "the preview comes before the step starts");
    w.finish();
}

#[test]
fn a_write_and_an_edit_end_with_their_change_as_a_diff() {
    let Some(w) = common::world("tool-diff", true, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let diff_of = |turn: &common::Turn, tool: &str| {
        turn.events.iter().rev().find_map(|e| match e {
            UiEvent::ToolEnd { name, view, .. } if name == tool => lios_testkit::step_diff(view),
            _ => None,
        })
    };
    let turn = w.run("Please TOOLCALL:write:doc.txt", |d| panic!("{d:?}"));
    let written = diff_of(&turn, "write");
    assert!(written.as_deref().is_some_and(|d| d.contains('+')), "a write shows what it wrote: {written:?}");
    let turn = w.run("Please TOOLCALL:edit:doc.txt", |d| panic!("{d:?}"));
    let edited = diff_of(&turn, "edit");
    assert!(edited.as_deref().is_some_and(|d| d.contains("changed by the scripted model") && d.contains("written by the scripted model")), "{edited:?}");
    w.finish();
}
