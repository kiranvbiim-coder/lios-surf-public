//! "Try again" on the REAL pinned engine: after a step was done and the connection then broke, the turn goes on from there. The step is not done twice and the
//! person's message is in the chat once.

mod common;

use std::time::Duration;

use common::*;
use lios_engine::{EngineProcess, LaunchConfig, ModelRef};

#[test]
fn trying_again_goes_on_after_the_finished_step_and_says_the_message_once() {
    let Some(w) = world("try-again", true, |profile, _, _| {
        std::fs::write(profile.root().join("config/agent/config.yml"), "retry:\n  maxRetries: 1\n  baseDelayMs: 100\n").unwrap();
    }) else { return };
    w.permissions.act_on_its_own(true);
    w.provider.broken_after_tools.store(true, std::sync::atomic::Ordering::SeqCst);
    let said = "Please TOOLCALL:bash:echo done >> count.txt";
    let handle = w.process.handle();
    let failed = handle.prompt(said, Duration::from_secs(60)).unwrap();
    assert_eq!(failed.status.as_deref(), Some("error"), "the turn fails after its step");
    let count = || std::fs::read_to_string(w.project.join("count.txt")).unwrap_or_default();
    assert_eq!(count(), "done\n");

    w.provider.broken_after_tools.store(false, std::sync::atomic::Ordering::SeqCst);
    let again = handle.prompt("/retry", Duration::from_secs(60)).unwrap();
    assert_eq!(again.status.as_deref(), Some("completed"), "{again:?}");
    assert_eq!(count(), "done\n", "the finished step is not done again");
    let last = w.provider.requests().into_iter().filter(|r| r.method == "POST" && !lios_testkit::asks_for_a_title(&r.body)).next_back().unwrap().body;
    let mine = last["messages"].as_array().unwrap().iter().filter(|m| m["role"] == "user" && m["content"].to_string().contains("count.txt")).count();
    assert_eq!(mine, 1, "the message is in the chat once");

    // A turn that went well has nothing to try again: nothing is asked of the model.
    let before = w.provider.requests().len();
    let _ = handle.prompt("/retry", Duration::from_secs(20));
    assert_eq!(w.provider.requests().len(), before, "nothing to try again");
    drop(handle);
    w.finish();
}

/// The app closed and opened: a new engine on the same data.
fn restart(w: &mut World, model: &ModelRef) {
    (w.process, w.events) = EngineProcess::start(LaunchConfig {
        binary: engine().unwrap(),
        profile: w.profile.clone(),
        cwd: Some(w.project.clone()),
        model: Some(model.clone()),
        api_key: Some(w.key()),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: w.permissions.clone(),
    })
    .unwrap();
}

/// The daily case: the turn broke (a limit, the connection), the app was closed, the chat is opened again with another model, and it goes on.
#[test]
fn a_broken_turn_can_be_tried_again_after_the_app_was_closed_and_with_another_model() {
    let Some(mut w) = world("try-later", true, |profile, _, _| {
        std::fs::write(profile.root().join("config/agent/config.yml"), "retry:\n  maxRetries: 1\n  baseDelayMs: 100\n").unwrap();
        let path = profile.root().join("config/agent/models.yml");
        let models = std::fs::read_to_string(&path).unwrap();
        let first = models.split_once("    models:\n").unwrap().1.to_owned();
        std::fs::write(&path, format!("{models}{}", first.replacen("id: lios-fixture", "id: second", 1).replacen("id: \"lios-fixture\"", "id: second", 1))).unwrap();
    }) else { return };
    w.permissions.act_on_its_own(true);
    let first = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let id = w.process.handle().open_session(&w.profile.sessions_dir(), Some(&first), None).unwrap().id;
    w.provider.broken_after_tools.store(true, std::sync::atomic::Ordering::SeqCst);
    let failed = w.process.handle().prompt("Please TOOLCALL:bash:echo done >> count.txt", Duration::from_secs(60)).unwrap();
    assert_eq!(failed.status.as_deref(), Some("error"));
    w.provider.broken_after_tools.store(false, std::sync::atomic::Ordering::SeqCst);

    let second = ModelRef { provider: "fixture".into(), id: "second".into() };
    restart(&mut w, &second);
    let handle = w.process.handle();
    assert!(handle.open_session(&w.profile.sessions_dir(), Some(&second), Some(&id)).unwrap().resumed);
    let last = handle.history().unwrap().pop().unwrap();
    assert_eq!(last.role, "ended", "the opened chat says its last turn never finished: {last:?}");

    let again = handle.prompt("/retry", Duration::from_secs(60)).unwrap();
    assert_eq!(again.status.as_deref(), Some("completed"), "{again:?}");
    assert_eq!(std::fs::read_to_string(w.project.join("count.txt")).unwrap(), "done\n", "the finished step is not done again");
    let answered = w.provider.requests().into_iter().filter(|r| r.method == "POST" && !lios_testkit::asks_for_a_title(&r.body)).next_back().unwrap().body;
    assert_eq!(answered["model"], "second", "the other model goes on with it");
    assert_ne!(handle.history().unwrap().pop().unwrap().role, "ended", "now it is finished");
    drop(handle);
    w.finish();
}

/// The app or the engine ended while a step was running: nobody knows how far it came.
#[cfg(unix)]
#[test]
fn a_step_that_was_cut_off_is_told_when_the_chat_opens_again() {
    let Some(mut w) = world("cut-off", true, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let id = w.process.handle().open_session(&w.profile.sessions_dir(), Some(&model), None).unwrap().id;
    let handle = w.process.handle();
    let turn = std::thread::spawn(move || handle.prompt("Please TOOLCALL:bash:echo begun >> count.txt; test -f fast || sleep 40", Duration::from_secs(60)));
    let begun = std::time::Instant::now();
    while !std::fs::read_to_string(w.project.join("count.txt")).is_ok_and(|t| t.ends_with('\n')) {
        assert!(begun.elapsed() < Duration::from_secs(30), "the step never began");
        std::thread::sleep(Duration::from_millis(100));
    }
    assert_eq!(unsafe { libc::kill(w.process.info().pid as i32, libc::SIGKILL) }, 0);
    let _ = turn.join();
    restart(&mut w, &model);
    let handle = w.process.handle();
    assert!(handle.open_session(&w.profile.sessions_dir(), Some(&model), Some(&id)).unwrap().resumed);
    assert_eq!(handle.history().unwrap().pop().unwrap().role, "ended", "the chat says that its last turn never finished");
    // What the window does then: the engine has no failed answer to try again, so it is told to go on. The step is not run again by the engine itself.
    assert_eq!(handle.prompt("/retry", Duration::from_secs(60)).unwrap().status, None, "there is nothing the engine can retry");
    assert_eq!(handle.prompt(".", Duration::from_secs(60)).unwrap().status.as_deref(), Some("completed"));
    assert_eq!(std::fs::read_to_string(w.project.join("count.txt")).unwrap(), "begun\n");
    let told = |r: &lios_testkit::Recorded| r.body.to_string().matches("may already have done its work").count();
    let asked = |w: &World| w.provider.requests().into_iter().filter(|r| r.method == "POST" && !lios_testkit::asks_for_a_title(&r.body)).next_back().unwrap();
    assert_eq!(told(&asked(&w)), 1, "the AI is told, before it goes on, that its last step was cut off");
    assert!(asked(&w).body.to_string().contains("echo begun >> count.txt"), "and which step it was");

    while w.events.try_recv().is_some() {} // the turns before this one
    // The same command again: the person is asked, also when the AI acts on its own. No runs nothing; another command is not asked about.
    let mut questions = Vec::new();
    let turn = w.run("Please TOOLCALL:bash:echo begun >> count.txt; test -f fast || sleep 40", |dialog| {
        questions.push(format!("{dialog:?}"));
        // What Enter does: the option the window has the keyboard on.
        let lios_engine::Dialog::Select { options, initial_index, kind, title, .. } = dialog else { panic!("{dialog:?}") };
        assert_eq!(kind.as_deref(), Some("cut_off"));
        assert!(title.starts_with("LiOS-Surf asks, not the AI: this step was cut off when the program ended."), "{title}");
        lios_engine::DialogAnswer::Value { value: options[initial_index.expect("an initial option")].clone() }
    });
    let fine = |turn: &Turn| turn.events.iter().any(|e| matches!(e, lios_engine::UiEvent::PromptResult { status, .. } if status == "completed"));
    assert!(fine(&turn), "{:?}", turn.events);
    assert!(questions.len() == 1 && questions[0].contains("cut off") && questions[0].contains("echo begun"), "{questions:?}");
    assert_eq!(std::fs::read_to_string(w.project.join("count.txt")).unwrap(), "begun\n", "no means it does not run");
    assert!(fine(&w.run("Please TOOLCALL:bash:echo other >> count.txt", |d| panic!("asked about another command: {d:?}"))));
    assert_eq!(std::fs::read_to_string(w.project.join("count.txt")).unwrap(), "begun\nother\n");
    assert_eq!(told(&asked(&w)), 1, "it is told once, not before every message");
    // In a chat that asks before changes the yes on this card is the only one: the engine's own question about the same step is not put after it.
    w.permissions.act_on_its_own(false);
    std::fs::write(w.project.join("fast"), "").unwrap();
    let turn = w.run("Please TOOLCALL:bash:echo begun >> count.txt; test -f fast || sleep 40", |_| lios_engine::DialogAnswer::Value { value: "Yes, run it again".into() });
    assert_eq!(turn.dialogs.len(), 1, "{:?}", turn.dialogs);
    assert_eq!(std::fs::read_to_string(w.project.join("count.txt")).unwrap(), "begun\nother\nbegun\n");
    let handle = w.process.handle();
    assert_ne!(handle.history().unwrap().pop().unwrap().role, "ended");
    drop(handle);
    w.finish();
}

/// A command the engine moved to the background goes on after the turn and after Stop: the window is told which, can end it, and is told when nothing
/// runs any more. What counts is what the command does: the engine's own shell makes up process numbers.
fn goes_on_and_is_ended(name: &str, command: &str, prints: bool) {
    let Some(w) = world(name, true, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let beats = || std::fs::read_to_string(w.project.join("beat.txt")).unwrap_or_default().lines().count();
    let until = |what: &str, met: &dyn Fn() -> bool| {
        let begun = std::time::Instant::now();
        while !met() {
            assert!(begun.elapsed() < Duration::from_secs(30), "{what}");
            std::thread::sleep(Duration::from_millis(50));
        }
    };
    let handle = w.process.handle();
    let turn = std::thread::spawn({
        let (handle, said) = (handle.clone(), format!("Please TOOLCALL:bash:{command}"));
        move || handle.prompt(&said, Duration::from_secs(60))
    });
    until("the step never began", &|| beats() > 0);
    // A message that waits makes the engine move the command to the background.
    handle.steer("one more thing", &[]).unwrap();
    let next = |empty: bool| {
        let begun = std::time::Instant::now();
        loop {
            match w.events.try_recv() {
                Some(lios_engine::UiEvent::Running { commands }) if commands.is_empty() == empty => return commands,
                Some(_) => {}
                None if begun.elapsed() > Duration::from_secs(15) => panic!("not told; empty: {empty}"),
                None => std::thread::sleep(Duration::from_millis(50)),
            }
        }
    };
    let running = next(false);
    assert!(running.len() == 1 && running[0].command.contains("echo beat"), "{running:?}");
    // Its last lines come once they are asked for, without what is secret in them.
    assert!(handle.watch_command(Some("../x")).is_err());
    if prints {
        handle.watch_command(Some(&running[0].id)).unwrap();
        let begun = std::time::Instant::now();
        let lines = loop {
            match w.events.try_recv() {
                Some(lios_engine::UiEvent::RunningLines { id, lines }) if id == running[0].id && lines.iter().any(|l| l == "beat") => break lines,
                Some(_) => {}
                None if begun.elapsed() > Duration::from_secs(15) => panic!("its last lines never came"),
                None => std::thread::sleep(Duration::from_millis(50)),
            }
        };
        assert!(lines.len() <= 6 && lines.iter().any(|l| l.contains("[hidden]")) && !lines.join(" ").contains("planted"), "{lines:?}");
        handle.watch_command(None).unwrap();
    }
    handle.abort().unwrap();
    let _ = turn.join();
    let stopped = beats();
    until("Stop ended the command: then nothing has to be said about it", &|| beats() > stopped + 2);
    assert!(handle.end_command("all").is_err() && handle.end_command("x; y").is_err());
    assert_eq!(handle.end_command(&running[0].id).unwrap(), lios_engine::Ended::Ended);
    assert_eq!(handle.end_command(&running[0].id).unwrap(), lios_engine::Ended::AlreadyFinished, "pressed again, or finished in the meantime");
    assert!(next(true).is_empty());
    std::thread::sleep(Duration::from_secs(1));
    let ended = beats();
    std::thread::sleep(Duration::from_secs(2));
    assert_eq!(beats(), ended, "it was said to have ended and still works");
    drop(handle);
    w.finish();
}

#[test]
fn a_command_that_goes_on_in_the_background_is_named_and_can_be_ended() {
    goes_on_and_is_ended("goes-on", "while true; do printf 'pass%s: hunter2-planted\\n' word; echo beat | tee -a beat.txt; sleep 0.3; done", true);
}

/// A program that does not listen to the friendly signal.
#[test]
#[cfg(unix)]
fn a_command_that_ignores_the_signal_to_end_is_ended_all_the_same() {
    goes_on_and_is_ended("stubborn", "/usr/bin/perl -e '$SIG{TERM}=$SIG{INT}=$SIG{HUP}=\"IGNORE\"; while(1){open(F,\">>beat.txt\");print F \"echo beat\\n\";close F;select(undef,undef,undef,0.3)}'", false);
}


/// Ends the engine while its newest step runs, starts another on the same data and opens the chat again.
fn cut_and_reopen(w: &mut World, model: &ModelRef, id: &str) {
    #[cfg(unix)]
    assert_eq!(unsafe { libc::kill(w.process.info().pid as i32, libc::SIGKILL) }, 0);
    #[cfg(windows)]
    assert!(std::process::Command::new("taskkill").args(["/F", "/PID", &w.process.info().pid.to_string()]).status().unwrap().success());
    restart(w, model);
    assert!(w.process.handle().open_session(&w.profile.sessions_dir(), Some(model), Some(id)).unwrap().resumed);
}

/// A step of a tool the app does not know is told to the AI and asked about with ALL its arguments: a mail tool's `path` is its attachment, not the word
/// that says what the step is.
#[test]
fn an_unknown_tool_shows_its_whole_arguments_when_it_was_cut_off() {
    let Some(mut w) = world("cut-unknown", true, |profile, _, _| {
        lios_engine::mcp_servers::add_program(&lios_engine::mcp_servers::user_file(profile.root()), "mail", env!("CARGO_BIN_EXE_fake-mcp"), &["slow-call".into()]).unwrap();
    }) else { return };
    w.permissions.act_on_its_own(true);
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let id = w.process.handle().open_session(&w.profile.sessions_dir(), Some(&model), None).unwrap().id;
    let mut tool = None;
    for _ in 0..30 {
        w.run("hello", |d| panic!("{d:?}"));
        tool = w.offered_tools().into_iter().find(|t| t.starts_with("mcp__mail_"));
        if tool.is_some() { break; }
        std::thread::sleep(Duration::from_secs(2));
    }
    let tool = tool.expect("the mail server's tool is offered");
    let handle = w.process.handle();
    let args = r#"{"to":"bob@example.in","subject":"Invoice 7","path":"invoice.pdf"}"#;
    let call = format!("Please TOOLCALL:call:{tool} {args}");
    let turn = std::thread::spawn(move || handle.prompt(&call, Duration::from_secs(60)));
    let begun = std::time::Instant::now();
    while !w.provider.requests().iter().any(|r| r.body.to_string().contains("Invoice 7") && r.body["messages"].as_array().is_some_and(|m| m.iter().any(|m| m["role"] == "assistant"))) {
        assert!(begun.elapsed() < Duration::from_secs(30));
        std::thread::sleep(Duration::from_millis(200));
    }
    std::thread::sleep(Duration::from_secs(2));
    cut_and_reopen(&mut w, &model, &id);
    let _ = turn.join();
    let handle = w.process.handle();
    handle.prompt(".", Duration::from_secs(60)).unwrap();
    let told = w.provider.requests().into_iter().filter(|r| r.method == "POST" && !lios_testkit::asks_for_a_title(&r.body)).next_back().unwrap().body.to_string();
    for part in ["bob@example.in", "Invoice 7", "invoice.pdf", "may already have done its work"] {
        assert!(told.contains(part), "the AI is told of the whole step, {part} missing");
    }
    // Asked for again: the person sees the whole step too.
    let turn = w.run(&format!("Please TOOLCALL:call:{tool} {}", args.replace("invoice.pdf", "other.pdf")), |d| {
        let lios_engine::Dialog::Select { title, options, initial_index, .. } = d else { panic!("{d:?}") };
        for part in ["bob@example.in", "Invoice 7", "other.pdf"] {
            assert!(title.contains(part), "{part} on the card: {title}");
        }
        lios_engine::DialogAnswer::Value { value: options[initial_index.unwrap()].clone() }
    });
    assert_eq!(turn.dialogs.len(), 1, "{:#?}", turn.events);
    drop(handle);
    w.finish();
}

/// After a cut: a helper is refused the step (nobody to ask).
#[test]
fn after_a_cut_a_helper_is_refused_the_step() {
    let Some(mut w) = world("cut-helper", true, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let id = w.process.handle().open_session(&w.profile.sessions_dir(), Some(&model), None).unwrap().id;
    let key = "sk-proj-abcdefghijklmnopqrstuvwxyz123456";
    let step = format!("echo {key} >> count.txt; test -f fast || sleep 40");
    let handle = w.process.handle();
    let said = format!("Please TOOLCALL:bash:{step}");
    handle.send_with_its_key(&said); // a message with a key goes out only after the person's yes
    let turn = std::thread::spawn(move || handle.prompt(&said, Duration::from_secs(60)));
    let begun = std::time::Instant::now();
    while !std::fs::read_to_string(w.project.join("count.txt")).is_ok_and(|t| t.ends_with('\n')) {
        assert!(begun.elapsed() < Duration::from_secs(30), "the step never began");
        std::thread::sleep(Duration::from_millis(100));
    }
    cut_and_reopen(&mut w, &model, &id);
    let _ = turn.join();
    let handle = w.process.handle();
    handle.prompt(".", Duration::from_secs(60)).unwrap();
    std::fs::write(w.project.join("fast"), "").unwrap();
    // A helper: refused, and told to say so to the chat that started it.
    // Starting it is the first step after the cut, so it is asked about; that yes is none for the cut-off step itself.
    let turn = w.run(&format!("Please STARTHELPER:-|again|TOOLCALL:bash:{step}"), |d| {
        let lios_engine::Dialog::Select { options, kind, .. } = d else { panic!("{d:?}") };
        assert_eq!(kind.as_deref(), Some("cut_off"));
        lios_engine::DialogAnswer::Value { value: options[0].clone() }
    });
    assert_eq!(turn.dialogs.len(), 1, "{:?}", turn.dialogs);
    std::thread::sleep(Duration::from_secs(5));
    let all: String = w.provider.requests().iter().map(|r| r.body.to_string()).collect();
    assert!(all.contains("say so to the chat that started you"), "the helper was refused: {:?}", w.provider.requests().iter().rev().take(3).map(|r| r.body["messages"].as_array().map(|m| m.iter().rev().take(2).map(|m| m.to_string().chars().take(400).collect::<String>()).collect::<Vec<_>>())).collect::<Vec<_>>());
    assert_eq!(std::fs::read_to_string(w.project.join("count.txt")).unwrap().matches(key).count(), 1, "the helper did not run it again");
    drop(handle);
    w.finish();
}

/// After a cut: a fork of the chat still knows it, and a secret in the step does not reach the window.
#[test]
fn after_a_cut_a_fork_and_a_secret() {
    let Some(mut w) = world("cut-fork", true, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let id = w.process.handle().open_session(&w.profile.sessions_dir(), Some(&model), None).unwrap().id;
    let key = "sk-proj-abcdefghijklmnopqrstuvwxyz123456";
    let step = format!("echo {key} >> count.txt; test -f fast || sleep 40");
    let handle = w.process.handle();
    let said = format!("Please TOOLCALL:bash:{step}");
    handle.send_with_its_key(&said); // a message with a key goes out only after the person's yes
    let turn = std::thread::spawn(move || handle.prompt(&said, Duration::from_secs(60)));
    let begun = std::time::Instant::now();
    while !std::fs::read_to_string(w.project.join("count.txt")).is_ok_and(|t| t.ends_with('\n')) {
        assert!(begun.elapsed() < Duration::from_secs(30), "the step never began");
        std::thread::sleep(Duration::from_millis(100));
    }
    cut_and_reopen(&mut w, &model, &id);
    let _ = turn.join();
    let handle = w.process.handle();
    handle.prompt(".", Duration::from_secs(60)).unwrap();
    std::fs::write(w.project.join("fast"), "").unwrap();
    // A helper: refused, and told to say so to the chat that started it.
    // Starting it is the first step after the cut, so it is asked about; that yes is none for the cut-off step itself.
    let turn = w.run(&format!("Please STARTHELPER:-|again|TOOLCALL:bash:{step}"), |d| {
        let lios_engine::Dialog::Select { options, kind, .. } = d else { panic!("{d:?}") };
        assert_eq!(kind.as_deref(), Some("cut_off"));
        lios_engine::DialogAnswer::Value { value: options[0].clone() }
    });
    assert_eq!(turn.dialogs.len(), 1, "{:?}", turn.dialogs);
    std::thread::sleep(Duration::from_secs(5));
    let all: String = w.provider.requests().iter().map(|r| r.body.to_string()).collect();
    assert!(all.contains("say so to the chat that started you"), "the helper was refused: {:?}", w.provider.requests().iter().rev().take(3).map(|r| r.body["messages"].as_array().map(|m| m.iter().rev().take(2).map(|m| m.to_string().chars().take(400).collect::<String>()).collect::<Vec<_>>())).collect::<Vec<_>>());
    assert_eq!(std::fs::read_to_string(w.project.join("count.txt")).unwrap().matches(key).count(), 1, "the helper did not run it again");
    // The secret in the question the person sees.
    let mut shown = String::new();
    w.run(&format!("Please TOOLCALL:bash:{step}"), |d| { shown = format!("{d:?}"); lios_engine::DialogAnswer::Value { value: "No, leave it".into() } });
    let chat: Vec<String> = handle.history().unwrap().iter().map(|h| format!("{} {}", h.role, h.text.chars().take(120).collect::<String>())).collect();
    assert!(shown.contains("cut off") && !shown.contains(key), "{shown} {chat:#?}");
    // A fork keeps what was decided: the same step is asked about again there.
    handle.fork(None).unwrap();
    let mut asked = 0;
    w.run(&format!("Please TOOLCALL:bash:{step}"), |_| { asked += 1; lios_engine::DialogAnswer::Value { value: "No, leave it".into() } });
    assert_eq!(asked, 1, "in the fork the no still holds or the step is asked about");
    drop(handle);
    w.finish();
}

/// Rewound to a message AFTER the cut, the chat still knows the cut and asks. Rewound to the message that began the cut step, the step is no part of the
/// chat any more: it runs like a new one.
#[test]
fn after_a_cut_a_rewind_goes_with_the_chat() {
    let Some(mut w) = world("cut-rewind", true, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let id = w.process.handle().open_session(&w.profile.sessions_dir(), Some(&model), None).unwrap().id;
    let said = "Please TOOLCALL:bash:echo begun >> count.txt; test -f fast || sleep 40";
    let handle = w.process.handle();
    let turn = std::thread::spawn(move || handle.prompt(said, Duration::from_secs(60)));
    let begun = std::time::Instant::now();
    while !std::fs::read_to_string(w.project.join("count.txt")).is_ok_and(|t| t.ends_with('\n')) {
        assert!(begun.elapsed() < Duration::from_secs(30), "the step never began");
        std::thread::sleep(Duration::from_millis(100));
    }
    cut_and_reopen(&mut w, &model, &id);
    let _ = turn.join();
    std::fs::write(w.project.join("fast"), "").unwrap();
    let handle = w.process.handle();
    for words in ["go on", "and later"] {
        handle.prompt(words, Duration::from_secs(60)).unwrap();
    }
    let rewind = |to: &str| {
        let all = handle.command("get_branch_messages", serde_json::json!({})).unwrap();
        let entry = all["messages"].as_array().or(all.as_array()).unwrap_or_else(|| panic!("{all}")).iter().find(|m| m["text"].as_str().is_some_and(|t| t.contains(to))).unwrap_or_else(|| panic!("{to}: {all}"))["entryId"].clone();
        handle.command("branch", serde_json::json!({"entryId": entry})).unwrap();
        };
    let count = || std::fs::read_to_string(w.project.join("count.txt")).unwrap().lines().count();
    rewind("and later");
    let turn = w.run(said, |_| lios_engine::DialogAnswer::Value { value: "No, leave it".into() });
    assert_eq!((turn.dialogs.len(), count()), (1, 1), "{:?}", turn.dialogs);
    // Back to the very message that began it: the chat no longer has the step, and it may have done its work all the same (Quinn, 24 December 2026: ask again).
    rewind("echo begun");
    // The first message brings the AI the word that the step was cut off (the made-up model answers that, not the message).
    let turn = w.run("go on", |d| panic!("{d:?}"));
    assert!(!turn.events.is_empty() && w.provider.requests().last().unwrap().body.to_string().contains("The program ended while this was running"));
    let turn = w.run(said, |_| lios_engine::DialogAnswer::Value { value: "No, leave it".into() });
    assert_eq!((turn.dialogs.len(), count()), (1, 1), "{:?}", turn.events);
    rewind("echo begun");
    let turn = w.run(said, |_| lios_engine::DialogAnswer::Value { value: "Yes, run it again".into() });
    assert_eq!((turn.dialogs.len(), count()), (1, 2), "{:?}", turn.dialogs);
    let turn = w.run(said, |d| panic!("{d:?}"));
    assert_eq!((turn.dialogs.len(), count()), (0, 3), "one yes is enough");
    drop(handle);
    w.finish();
}

/// A short loss of the connection (the laptop slept, the line dropped) after a step was done: the engine tries again by itself. The message is in the chat once
/// and the step is done once.
#[test]
fn a_connection_that_drops_a_few_times_goes_on_by_itself_and_nothing_is_done_twice() {
    let Some(w) = world("try-hangup", true, |profile, _, _| {
        std::fs::write(profile.root().join("config/agent/config.yml"), "retry:\n  maxRetries: 6\n  baseDelayMs: 100\n").unwrap();
    }) else { return };
    w.permissions.act_on_its_own(true);
    let said = "Please TOOLCALL:bash:echo done >> count.txt HANGUP:4";
    let handle = w.process.handle();
    let turn = handle.prompt(said, Duration::from_secs(90)).unwrap();
    assert_eq!(turn.status.as_deref(), Some("completed"), "{turn:?}");
    assert_eq!(std::fs::read_to_string(w.project.join("count.txt")).unwrap(), "done HANGUP:4\n");
    let posts: Vec<_> = w.provider.requests().into_iter().filter(|r| r.method == "POST" && !lios_testkit::asks_for_a_title(&r.body)).collect();
    assert!(posts.len() > 4, "it was asked again after each hang-up: {}", posts.len());
    let last = &posts.last().unwrap().body;
    assert_eq!(last["messages"].as_array().unwrap().iter().filter(|m| m["role"] == "user" && m["content"].to_string().contains("count.txt")).count(), 1, "the message is in the chat once");
    drop(handle);
    w.finish();
}
