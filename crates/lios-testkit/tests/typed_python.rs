//! `$ <python>` in the message box runs in the chat's own Python, the one the AI's steps use (python-session.js), on the REAL pinned engine with the
//! scripted model: what one line makes is there in the next. The window sends every snippet as one fixed bash text (extrasLogic.ts `shellLine`).

mod common;

use common::*;
use lios_engine::{EngineError, HOLDS_A_KEY};
use serde_json::{Value, json};

/// The text `shellLine` makes of a snippet; extrasLogic.test.ts holds the same one.
fn line(code: &str) -> String {
    format!("python3 - <<'LIOS_PY'\n{code}\nLIOS_PY")
}

fn typed(w: &World, code: &str) -> Value {
    w.process.handle().command("bash", json!({"command": line(code)})).expect("the snippet ran")
}

fn said(answer: &Value) -> &str {
    answer["output"].as_str().unwrap().trim()
}

fn sent_to_the_model(w: &World) -> String {
    w.provider.requests().into_iter().filter(|r| r.method == "POST").map(|r| r.body.to_string()).collect::<Vec<_>>().join("\n")
}

#[test]
fn what_one_line_makes_is_there_in_the_next_and_after_a_message() {
    let Some(w) = world("python-next", true, |_, _, _| {}) else { return };
    let first = typed(&w, "def twice(n):\n    return n * 2\nprice = 21");
    assert_eq!(first["exitCode"], 0, "{first}");
    assert_eq!(said(&typed(&w, "print(twice(price))")), "42");
    w.run("hello", approve);
    assert_eq!(said(&typed(&w, "twice(price) + 1")), "43", "the last value shows by itself, as in Python");
    let wrong = typed(&w, "print(1 / 0)");
    assert!(wrong["exitCode"] != 0 && said(&wrong).contains("ZeroDivisionError"), "{wrong}");
    assert_eq!(said(&typed(&w, "print(price)")), "21", "a mistake loses nothing");
    w.finish();
}

#[test]
fn the_ai_and_the_person_use_the_same_python() {
    let Some(w) = world("python-shared", true, |_, _, _| {}) else { return };
    typed(&w, "price = 21");
    let turn = w.run(&format!("Please TOOLCALL:call:eval {}", json!({"language": "py", "code": "cost = price * 2\nprint('cost is', cost)"})), approve);
    let results = tool_results(&turn);
    assert!(results.iter().any(|(name, bad, text)| name == "eval" && !bad && text.contains("cost is 42")), "{results:?}");
    assert_eq!(said(&typed(&w, "print(cost)")), "42");
    w.finish();
}

#[test]
fn a_new_chat_begins_with_an_empty_python() {
    let Some(w) = world("python-new-chat", true, |_, _, _| {}) else { return };
    typed(&w, "price = 21");
    w.run("hello", approve);
    w.process.handle().command("new_session", json!({})).unwrap();
    let gone = typed(&w, "print(price)");
    assert!(gone["exitCode"] != 0 && said(&gone).contains("NameError"), "{gone}");
    w.finish();
}

#[test]
fn two_dollars_keep_the_line_and_its_answer_from_the_ai() {
    let Some(w) = world("python-hidden", true, |_, _, _| {}) else { return };
    let hidden = w.process.handle().command("bash", json!({"command": line("kept = 'hidden-' + 'answer'\nprint(kept)"), "excludeFromContext": true})).unwrap();
    assert_eq!(said(&hidden), "hidden-answer");
    typed(&w, "print('shared-' + 'answer', len(kept))");
    w.run("what did they say?", approve);
    w.run("and now?", approve);
    let told = sent_to_the_model(&w);
    assert!(told.contains("shared-answer 13"), "a line with $ is part of what the AI is told");
    assert!(!told.contains("hidden-answer") && !told.contains("kept = "), "a line with $$ is not");
    w.finish();
}

#[test]
fn stop_ends_a_running_line() {
    let Some(w) = world("python-stop", true, |_, _, _| {}) else { return };
    let mark = w.project.join("late.txt");
    typed(&w, "price = 21");
    let handle = w.process.handle();
    let worker = std::thread::spawn({
        let (handle, code) = (handle.clone(), line("import time\nopen('begun.txt', 'w').close()\ntime.sleep(8)\nopen('late.txt', 'w').close()"));
        move || (std::time::Instant::now(), handle.command("bash", json!({"command": code})))
    });
    let begun = w.project.join("begun.txt");
    let waited = std::time::Instant::now();
    while !begun.exists() {
        assert!(waited.elapsed() < std::time::Duration::from_secs(20), "the line never began");
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    handle.abort_command().expect("the stop was accepted");
    let (started, answer) = worker.join().unwrap();
    let answer = answer.expect("the line answered");
    assert_eq!(answer["cancelled"], true, "{answer}");
    std::thread::sleep(std::time::Duration::from_secs(9).saturating_sub(started.elapsed()));
    assert!(!mark.exists(), "the line went on after the Stop");
    // What was made before the Stop is not promised, but the next line runs.
    assert_eq!(said(&typed(&w, "print(6 * 7)")), "42");
    w.finish();
}

#[test]
fn the_same_text_from_the_ai_stays_a_command_and_is_asked_about() {
    let Some(w) = world("python-ai-bash", true, |_, _, _| {}) else { return };
    typed(&w, "price = 21");
    let step = format!("Please TOOLCALL:call:bash {}", json!({"command": line("print('price' in globals())")}));
    let no = w.run(&step, deny);
    assert_eq!(no.dialogs.len(), 1, "it is asked about: {:?}", no.dialogs);
    assert!(!tool_results(&no).iter().any(|(_, _, text)| text.contains("False") || text.contains("True")), "refused, so nothing ran");
    let yes = w.run(&step, approve);
    assert_eq!(yes.dialogs.len(), 1, "asked again: {:?}", yes.dialogs);
    let results = tool_results(&yes);
    assert!(results.iter().any(|(name, _, text)| name == "bash" && text.contains("False")), "it ran in a shell, not in the chat's Python: {results:?}");
    w.finish();
}

#[test]
fn a_line_with_a_key_is_asked_about_before_it_goes() {
    let Some(w) = world("python-key", true, |_, _, _| {}) else { return };
    let code = line(concat!("open('ran.txt', 'w').write('sk-", "synthetic0not1a2real3key4')"));
    let answer = w.process.handle().command("bash", json!({"command": code}));
    assert!(matches!(&answer, Err(EngineError::Refused(why)) if why == HOLDS_A_KEY), "{answer:?}");
    assert!(!w.project.join("ran.txt").exists());
    w.finish();
}
