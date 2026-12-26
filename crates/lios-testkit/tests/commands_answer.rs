//! What a typed `/command` answers, on the REAL pinned engine with a scripted model: every command the window sends on ends in something the person sees,
//! those that only tell or set something cost no request, and no answer sends the person to a terminal the app does not have.

mod common;

use std::time::{Duration, Instant};

use common::*;
use lios_engine::{Dialog, DialogAnswer, UiEvent};

struct Answer {
    said: Vec<String>,
    asked: usize,
    requests: usize,
    status: String,
}

fn posts(w: &World) -> usize {
    w.provider.requests().iter().filter(|r| r.method == "POST").count()
}

/// Types one line and collects what reaches the window until the engine is done with it and quiet.
fn type_it(w: &World, line: &str) -> Answer {
    while w.events.try_recv().is_some() {}
    let before = posts(w);
    let handle = w.process.handle();
    let worker = std::thread::spawn({
        let (handle, line) = (handle.clone(), line.to_owned());
        move || handle.prompt(&line, Duration::from_secs(60))
    });
    let mut answer = Answer { said: vec![], asked: 0, requests: 0, status: String::new() };
    let began = Instant::now();
    let mut quiet = 0;
    while quiet < 4 && began.elapsed() < Duration::from_secs(90) {
        match w.events.recv_timeout(Duration::from_millis(150)) {
            Ok(event) => {
                quiet = 0;
                match event {
                    UiEvent::CommandOutput { text } => answer.said.push(text),
                    UiEvent::Notice { message } | UiEvent::Progress { message, .. } => answer.said.push(message),
                    UiEvent::Dialog { id, dialog } => {
                        answer.asked += 1;
                        let _: &Dialog = &dialog;
                        let _ = handle.answer_dialog(&id, DialogAnswer::Cancel);
                    }
                    _ => {}
                }
            }
            Err(_) if worker.is_finished() => quiet += 1,
            Err(_) => {}
        }
    }
    answer.status = match worker.join().unwrap() {
        Ok(done) => done.status.unwrap_or_else(|| "local".into()),
        Err(e) => format!("refused: {e}"),
    };
    answer.requests = posts(w) - before;
    eprintln!("ANSWER {line} | {} | requests {} | asked {} | {}", answer.status, answer.requests, answer.asked, answer.said.join(" // ").replace('\n', "\\n").chars().take(700).collect::<String>());
    answer
}

/// Commands that tell or set something: an answer in words, and no request to the model.
const TELL: &[&str] = &[
    "/ultrafast status", "/ultrafast", "/skillful status", "/skillful off", "/skillful on", "/extended-context status", "/extended-context on", "/extended-context off",
    "/modelpreset", "/modelpreset save daily", "/modelpreset list", "/modelpreset delete daily", "/sampling", "/sampling temperature 0.2", "/sampling temperature default", "/effort", "/effort low",
    "/model", "/switch nobody/nothing", "/model nobody/nothing", "/fast status", "/slow status", "/perf", "/changelog", "/changelog last 1", "/tools", "/context", "/jobs", "/usage", "/ssh", "/ssh list", "/dirs",
    "/add-dir {outside}", "/remove-dir {outside}", "/pin", "/unpin", "/todo", "/todo append check this", "/todo help", "/todo edit", "/todo expand", "/todo copy", "/memory view", "/memory stats", "/memory mm list",
    "/marketplace list", "/marketplace install", "/plugins list", "/mcp help", "/mcp list", "/mcp notifications", "/mcp unauth x", "/advisor status", "/advisor configure", "/browser status", "/security status",
    "/prewalk", "/prewalk off", "/prewalk restart", "/session info", "/shake", "/rename A better name", "/fresh", "/force", "/reload",
];
/// Words that belong to another program than this window.
const ELSEWHERE: &[&str] = &["TUI", "ACP", "session/setModel", "$EDITOR", "HUD", "\u{1b}["];

/// The engine's own words that the window says in another way (`forThisWindow` in src/reportText.ts reads the same file).
fn said_otherwise() -> Vec<String> {
    let list: Vec<serde_json::Value> = serde_json::from_str(include_str!("../../../engineering/terminal-answers.json")).unwrap();
    list.iter().map(|a| a["engine"].as_str().unwrap().to_owned()).collect()
}

#[test]
fn every_command_that_tells_something_answers_in_words_and_costs_nothing() {
    let Some(w) = world("commands-answer", false, |_, _, _| {}) else { return };
    w.run("hello", approve);
    let (mut wrong, known, mut used) = (Vec::new(), said_otherwise(), std::collections::BTreeSet::new());
    for line in TELL {
        let line = line.replace("{outside}", &w.outside.to_string_lossy());
        let got = type_it(&w, &line);
        if got.requests > 0 {
            wrong.push(format!("{line}: {} requests", got.requests));
        }
        if got.said.iter().all(|t| t.trim().is_empty()) && got.asked == 0 {
            wrong.push(format!("{line}: nothing is said ({})", got.status));
        }
        for text in &got.said {
            used.extend(known.iter().filter(|k| text.contains(k.as_str())).cloned());
            let left = known.iter().fold(text.clone(), |t, k| t.replace(k.as_str(), ""));
            for word in ELSEWHERE.iter().filter(|word| left.lines().any(|l| l.contains(**word) && !l.contains("(TUI only)"))) {
                wrong.push(format!("{line}: says {word:?}"));
            }
        }
    }
    // A sentence the engine no longer says would leave its new words on the screen unnoticed.
    wrong.extend(known.iter().filter(|k| !used.contains(*k)).map(|k| format!("the engine does not say {k:?} any more")));
    w.finish();
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// Commands that give the AI work: a turn, seen as any other.
#[test]
fn a_command_that_gives_the_ai_work_starts_a_turn() {
    let Some(w) = world("commands-work", false, |_, project, _| {
        for args in [&["init", "-q"][..], &["config", "user.email", "a@example.com"], &["config", "user.name", "A"], &["commit", "-q", "--allow-empty", "-m", "first"]] {
            assert!(std::process::Command::new("git").args(args).current_dir(project).status().unwrap().success());
        }
        std::fs::write(project.join("note.txt"), "one\n").unwrap();
        std::fs::create_dir_all(project.join(".omp/commands")).unwrap();
        std::fs::write(project.join(".omp/commands/weekly.md"), "---\ndescription: The weekly report\n---\nWEEKLYMARK write about $ARGUMENTS\n").unwrap();
    }) else { return };
    let offered = w.process.handle().available_commands().unwrap();
    for c in &offered {
        eprintln!("OFFERED {} | {:?} | {:?} | {:?}", c.name, c.source, c.hint, c.description);
    }
    w.run("hello", approve);
    let mut wrong = Vec::new();
    for line in ["/handoff", "/ratchet", "/commit", "/green", "/annotate", "/autoresearch", "/weekly sales", "/compact", "/retry"] {
        let got = type_it(&w, line);
        if got.requests == 0 && got.said.iter().all(|t| t.trim().is_empty()) && got.asked == 0 {
            wrong.push(format!("{line}: nothing happened ({})", got.status));
        }
    }
    let bodies: String = w.provider.requests().iter().map(|r| r.body.to_string()).collect();
    if offered.iter().any(|c| c.name == "weekly") && !bodies.contains("WEEKLYMARK write about sales") {
        wrong.push("the person's own command did not reach the model with its words".into());
    }
    w.finish();
    assert!(wrong.is_empty(), "{wrong:#?}");
}
