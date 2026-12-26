//! The window's one connection to the engine must outlive any single reply. Two ways a reply used to end it for everyone, found in the real
//! run of 20 Dec (More > Subagents and More > Stats empty, "recursion limit exceeded at line 1 column 179307"): the More window's Branches tab
//! asked for the whole chat as a tree (`get_tree`), which the engine nests one message inside the next, so a chat of 130 or more messages is
//! a reply more than 128 levels deep, and the reader treated that one line as a broken stream and closed the connection for every caller.
//! These run the REAL pinned engine against the scripted model.

mod common;

use common::*;
use lios_engine::UiEvent;

fn ended(turn: &Turn) -> bool {
    turn.events.iter().any(|e| matches!(e, UiEvent::PromptResult { .. }))
}

/// One message and its turn, waiting up to two minutes for any sign of life (a megabyte of history goes to the model with every message, and
/// a computer busy with other builds can be slow to take it).
fn say(w: &World, message: &str) -> bool {
    let handle = w.process.handle();
    let worker = std::thread::spawn({
        let (handle, message) = (handle, message.to_owned());
        move || handle.prompt(&message, std::time::Duration::from_secs(180))
    });
    loop {
        let event = w.events.recv_timeout(std::time::Duration::from_secs(120)).expect("the turn stalled");
        let end = matches!(event, UiEvent::PromptResult { .. });
        w.log.borrow_mut().push(event);
        if end {
            return worker.join().unwrap().is_ok();
        }
    }
}

/// A reply nested too deeply to read fails the one call that asked, in one plain sentence; the connection stays: other commands still
/// answer and the next message is taken.
#[test]
fn a_reply_too_deep_to_read_fails_only_its_own_call() {
    let Some(w) = world("deep-chat", false, |_, _, _| {}) else { return };
    for n in 0..70 {
        assert!(ended(&w.run(&format!("message number {n}"), approve)), "turn {n} did not end");
    }
    let handle = w.process.handle();
    let error = handle.tree().expect_err("a chat this long is more than 128 levels as a tree").to_string();
    assert!(error.contains("too deeply nested to read"), "one plain sentence, not a broken connection: {error}");
    assert!(!error.to_lowercase().contains("protocol"), "{error}");
    handle.subagents().unwrap_or_else(|e| panic!("Subagents after the deep reply: {e}"));
    let stats = handle.session_stats().unwrap_or_else(|e| panic!("Stats after the deep reply: {e}"));
    assert!(stats["totalMessages"].as_u64().unwrap_or(0) >= 140, "{stats}");
    let entries = handle.command("get_entries", serde_json::json!({})).unwrap_or_else(|e| panic!("the flat list of messages: {e}"));
    assert!(entries["entries"].as_array().is_some_and(|e| e.len() >= 140), "{entries}");
    assert!(ended(&w.run("one more message", approve)), "the next message was not taken");
    w.finish();
}

/// A reply of five megabytes (the engine sends it in pieces, then the reader puts it together) arrives whole for any call that returns it
/// (`get_entries`, `get_branch_messages`, and `get_messages` which pages its answer),
/// and the connection is as good afterwards.
#[test]
fn a_five_megabyte_reply_arrives_whole_and_the_chat_goes_on() {
    let Some(w) = world("big-reply", false, |_, _, _| {}) else { return };
    // Six messages just under a megabyte each (one message on its own is a frame the engine takes in one piece), so the chat holds more than 5 MB.
    for n in 0..6 {
        let text = format!("part {n} {}", "big words ".repeat(90_000));
        assert!(say(&w, &text), "message {n} was not taken");
    }
    let handle = w.process.handle();
    for command in ["get_entries", "get_branch_messages", "get_messages"] {
        let reply = handle.command(command, serde_json::json!({})).unwrap_or_else(|e| panic!("{command} with a 5 MB message in the chat: {e}"));
        let size = serde_json::to_string(&reply).unwrap().len();
        // get_messages pages its answer (2.7 MB here); the others return the whole chat. Every one is past the 1 MiB a single frame may carry.
        let least = if command == "get_messages" { 1_048_576 } else { 5_000_000 };
        assert!(size > least, "{command} gave {size} bytes");
    }
    handle.session_stats().unwrap_or_else(|e| panic!("Stats after the big replies: {e}"));
    assert!(say(&w, "one more message"), "the next message was not taken");
    w.finish();
}
