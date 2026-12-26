//! The message box's `!` and `!!` shortcuts run through the engine's own user-bash command (`bash`, with `excludeFromContext` for `!!`), on the
//! REAL pinned engine with the scripted model. What the window shows (the block with the command, the output, the exit code, the tag) comes from
//! this answer; the engine streams nothing while the command runs, so the answer is all there is to show.

mod common;

use common::*;
use serde_json::json;

fn sent_to_the_model(w: &World) -> String {
    w.provider.requests().into_iter().filter(|r| r.method == "POST").map(|r| r.body.to_string()).collect::<Vec<_>>().join("\n")
}

#[test]
fn bang_runs_a_command_and_tells_the_ai_and_double_bang_keeps_it_from_the_ai() {
    let Some(w) = world("user-bash", true, |_, _, _| {}) else { return };
    let handle = w.process.handle();
    let shared = handle.command("bash", json!({"command": "echo shared-word-one; echo oops >&2; exit 3"})).expect("the command ran");
    assert_eq!(shared["exitCode"], 3, "{shared}");
    assert_eq!(shared["cancelled"], false, "{shared}");
    let output = shared["output"].as_str().unwrap();
    assert!(output.contains("shared-word-one") && output.contains("oops"), "output and error come back together: {output:?}");
    let hidden = handle.command("bash", json!({"command": "echo hidden-word-two", "excludeFromContext": true})).expect("the command ran");
    assert_eq!(hidden["exitCode"], 0, "{hidden}");
    assert!(hidden["output"].as_str().unwrap().contains("hidden-word-two"));
    // What the model is told on the next turn: the shared command and its output, not the hidden one.
    w.run("what did the commands say?", approve);
    let told = sent_to_the_model(&w);
    assert!(told.contains("shared-word-one"), "a command run with ! is part of what the AI is told");
    assert!(!told.contains("hidden-word-two"), "a command run with !! is not");
    w.finish();
}

#[test]
fn a_command_can_be_stopped_and_says_so() {
    let Some(w) = world("user-bash-stop", true, |_, _, _| {}) else { return };
    let handle = w.process.handle();
    let worker = std::thread::spawn({
        let handle = handle.clone();
        move || handle.command("bash", json!({"command": "echo started; sleep 30"}))
    });
    std::thread::sleep(std::time::Duration::from_secs(2));
    handle.abort_command().expect("the stop was accepted");
    let result = worker.join().unwrap().expect("the command answered");
    assert_eq!(result["cancelled"], true, "{result}");
    w.finish();
}
