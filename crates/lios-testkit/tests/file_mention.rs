//! `@file` mentions on the REAL pinned engine: a file named in the message with `@` reaches the model as its contents, for a plain name,
//! a name with a space in quotes, and a file outside the workspace given as `@~/…`-style absolute path. This is what the window's
//! "Add a file" and the `@` suggestions write into the message box.

mod common;

use common::*;

/// What the model was sent for the newest turn only: every message after the last reply of its own.
fn newest(w: &World) -> String {
    let body = w.provider.requests().into_iter().filter(|r| r.method == "POST").last().unwrap().body;
    let messages = body["messages"].as_array().cloned().unwrap_or_default();
    let from = messages.iter().rposition(|m| m["role"] == "assistant").map_or(0, |i| i + 1);
    serde_json::Value::Array(messages[from..].to_vec()).to_string()
}

#[test]
fn a_mentioned_file_reaches_the_model_as_its_contents() {
    let Some(w) = world("file-mention", false, |_, project, outside| {
        std::fs::write(project.join("notes.txt"), "PLAIN-FILE-CONTENTS-zebra").unwrap();
        std::fs::write(project.join("my notes.txt"), "SPACED-FILE-CONTENTS-yak").unwrap();
        std::fs::write(outside.join("elsewhere.txt"), "OUTSIDE-FILE-CONTENTS-gnu").unwrap();
    }) else { return };
    w.run("please read @notes.txt now", approve);
    assert!(newest(&w).contains("PLAIN-FILE-CONTENTS-zebra"), "a plain name: {}", newest(&w));
    w.run("please read @\"my notes.txt\" now", approve);
    assert!(newest(&w).contains("SPACED-FILE-CONTENTS-yak"), "a quoted name with a space: {}", newest(&w));
    let outside = w.outside.join("elsewhere.txt");
    w.run(&format!("please read @{} now", outside.display()), approve);
    assert!(newest(&w).contains("OUTSIDE-FILE-CONTENTS-gnu"), "a file outside the workspace: {}", newest(&w));
    w.run("please read @my notes.txt now", approve);
    // Measured: without the quotes the name ends at the space, so the window always quotes a name that has one.
    assert!(!newest(&w).contains("SPACED-FILE-CONTENTS-yak"), "an unquoted name with a space is not one file");
    w.finish();
}
