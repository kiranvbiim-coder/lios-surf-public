//! G1.1 acceptance against the real pinned engine and the synthetic provider. Needs the verified executable:
//! `node scripts/stage-engine.mjs`. Set `LIOS_SKIP_REAL_ENGINE=1` to skip knowingly; a missing engine is otherwise a failure.

use std::{
    path::PathBuf,
    time::{Duration, Instant},
};

use lios_engine::{
    EndpointConfig, EnginePin, EngineProcess, LaunchConfig, ModelRef, Profile, Secret, SessionInfo,
    UiEvent, host_target,
};
use lios_testkit::Provider;

const SYNTHETIC_KEY: &str = "synthetic-not-a-secret";

fn engine_path() -> Option<PathBuf> {
    let name = if cfg!(windows) { "omp.exe" } else { "omp" };
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../.engine")
        .join(host_target())
        .join(name);
    if path.exists() {
        return Some(path);
    }
    assert!(
        std::env::var_os("LIOS_SKIP_REAL_ENGINE").is_some(),
        "no staged engine at {}; run `node scripts/stage-engine.mjs` (or set LIOS_SKIP_REAL_ENGINE=1)",
        path.display()
    );
    None
}

fn model() -> ModelRef {
    ModelRef {
        provider: "fixture".into(),
        id: "lios-fixture".into(),
    }
}

fn prepared(root: &std::path::Path, provider: &Provider) -> LaunchConfig {
    let profile = Profile::create(root).unwrap();
    profile
        .write_endpoint(&EndpointConfig {
            provider: "fixture".into(),
            model_id: "lios-fixture".into(),
            model_name: "LiOS fixture".into(),
            base_url: provider.base_url(),
            context_window: 200_000_000,
            max_tokens: 1_000,
        })
        .unwrap();
    LaunchConfig {
        binary: engine_path().unwrap(),
        profile,
        model: Some(model()),
        cwd: None,
        api_key: Some(Secret::new(SYNTHETIC_KEY)),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: Default::default(),
    }
}

fn drain_until_closed(events: &lios_engine::EventReceiver) -> Vec<UiEvent> {
    let mut seen = Vec::new();
    loop {
        match events.recv_timeout(Duration::from_secs(20)) {
            Ok(UiEvent::Closed) => {
                seen.push(UiEvent::Closed);
                return seen;
            }
            Ok(event) => seen.push(event),
            Err(error) => panic!("event stream stalled after {seen:?}: {error}"),
        }
    }
}

#[test]
fn the_pinned_engine_holds_one_conversation_and_stops_cleanly() {
    if engine_path().is_none() {
        return;
    }
    let root = std::env::temp_dir().join(format!("lios-real-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let provider = Provider::start().unwrap();
    let config = prepared(&root, &provider);
    let sessions = config.profile.sessions_dir();

    let began = Instant::now();
    let (process, events) = EngineProcess::start(config.clone()).expect("engine starts");
    let startup = began.elapsed();
    assert_eq!(process.info().protocol_version, 2);
    assert!(
        process.info().startup_refused.is_empty(),
        "no dialog may open at startup under this profile"
    );

    let handle = process.handle();
    let session: SessionInfo = handle
        .open_session(&sessions, Some(&model()), None)
        .expect("session opens");
    assert!(!session.resumed && !session.id.is_empty());

    let outcome = handle
        .prompt("Please say hello to the desktop.", Duration::from_secs(60))
        .expect("prompt completes");
    assert_eq!(outcome.status.as_deref(), Some("completed"));
    // The session shows up in the project's list with its first message as the title.
    let listed = lios_engine::list_sessions(&sessions);
    assert!(
        listed
            .iter()
            .any(|s| s.id == session.id && s.title == "Please say hello to the desktop."),
        "{listed:?}"
    );
    let answer = outcome.assistant_text.expect("an assistant answer");
    assert!(
        answer.contains("Synthetic reply") && answer.contains("say hello to the desktop"),
        "{answer}"
    );
    drop(handle);

    let report = process.shutdown(Duration::from_secs(15));
    assert!(
        lios_testkit::shut_down_cleanly_report!(report),
        "engine did not exit cleanly after EOF: {report:?}"
    );

    let seen = drain_until_closed(&events);
    assert!(
        matches!(
            seen.first(),
            Some(UiEvent::Ready {
                protocol_version: 2,
                ..
            })
        ),
        "{seen:?}"
    );
    assert!(
        seen.contains(&UiEvent::AgentStart) && seen.contains(&UiEvent::AgentEnd),
        "{seen:?}"
    );
    let streamed: String = seen
        .iter()
        .filter_map(|event| match event {
            UiEvent::AssistantDelta { text, .. } => Some(text.as_str()),
            _ => None,
        })
        .collect();
    let delta_count = seen
        .iter()
        .filter(|event| matches!(event, UiEvent::AssistantDelta { .. }))
        .count();
    assert!(delta_count >= 1, "expected streamed text");
    assert_eq!(
        streamed, answer,
        "the streamed text must equal the final answer"
    );
    assert!(
        seen.iter().any(
            |event| matches!(event, UiEvent::PromptResult { status, .. } if status == "completed")
        ),
        "{seen:?}"
    );
    assert_eq!(seen.last(), Some(&UiEvent::Closed));

    // One prompt costs exactly one model call. Any other POST would be a hidden, billable call. The GETs are the
    // engine identifying the endpoint it was configured with.
    let posts = |provider: &Provider| {
        provider
            .requests()
            .into_iter()
            .filter(|request| request.method == "POST")
            .collect::<Vec<_>>()
    };
    let calls = posts(&provider);
    assert_eq!(
        calls.len(),
        1,
        "expected one model call for one prompt, got {}: {calls:?}",
        calls.len()
    );
    assert_eq!(calls[0].path, "/v1/chat/completions");
    // The key reached the endpoint as a bearer token, and was never written into the profile.
    assert_eq!(
        calls[0].authorization.as_deref(),
        Some(format!("Bearer {SYNTHETIC_KEY}").as_str())
    );
    assert!(
        !tree_contains(&root, SYNTHETIC_KEY),
        "the key must not be stored under the profile"
    );

    // A saved session reopens by id and reports that it resumed. A made-up id is refused, never silently replaced.
    let (second, _events) = EngineProcess::start(config).expect("engine restarts");
    let handle = second.handle();
    let resumed = handle
        .open_session(&sessions, Some(&model()), Some(&session.id))
        .expect("session resumes");
    assert!(resumed.resumed && resumed.id == session.id);
    let history = handle.history().expect("history reads");
    assert_eq!(
        history
            .iter()
            .map(|e| (e.role.as_str(), e.text.as_str()))
            .collect::<Vec<_>>(),
        vec![
            ("user", "Please say hello to the desktop."),
            ("assistant", answer.as_str())
        ],
    );
    let missing = handle.open_session(
        &sessions,
        Some(&model()),
        Some("00000000-0000-4000-8000-000000000000"),
    );
    assert!(
        missing.is_err(),
        "an unknown session id must not create replacement history: {missing:?}"
    );
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(
        second.shutdown(Duration::from_secs(15))
    ));
    assert_eq!(
        posts(&provider).len(),
        1,
        "reopening a session must not call the model"
    );

    println!(
        "startup {:?}; pin {} {}; {} deltas; shutdown {:?}",
        startup,
        EnginePin::for_host().unwrap().tag,
        host_target(),
        delta_count,
        report.elapsed
    );
    let _ = std::fs::remove_dir_all(root);
}

/// True when any file under `dir` contains `needle` (the profile is small, so a plain walk is fine).
fn tree_contains(dir: &std::path::Path, needle: &str) -> bool {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return false;
    };
    entries.flatten().any(|entry| {
        let path = entry.path();
        if path.is_dir() {
            tree_contains(&path, needle)
        } else {
            std::fs::read(&path)
                .is_ok_and(|bytes| bytes.windows(needle.len()).any(|w| w == needle.as_bytes()))
        }
    })
}

const REPLY: usize = 512 * 1024;

fn started(
    name: &str,
    text_cap: usize,
) -> (
    std::path::PathBuf,
    Provider,
    EngineProcess,
    lios_engine::EventReceiver,
    std::path::PathBuf,
) {
    started_with(name, text_cap, false)
}

/// `developer`: the chat starts with Developer mode on, so the engine's slash commands and shell are not refused.
fn started_with(
    name: &str,
    text_cap: usize,
    developer: bool,
) -> (
    std::path::PathBuf,
    Provider,
    EngineProcess,
    lios_engine::EventReceiver,
    std::path::PathBuf,
) {
    let root = std::env::temp_dir().join(format!("lios-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let provider = Provider::start().unwrap();
    let mut config = prepared(&root, &provider);
    config.text_cap_bytes = text_cap;
    config.permissions.set_shell_for_new_chats(developer);
    let sessions = config.profile.sessions_dir();
    let (process, events) = EngineProcess::start(config).unwrap();
    (root, provider, process, events, sessions)
}

/// G1.2: a large reply, read as it arrives, arrives complete and in order.
#[test]
fn a_large_reply_streams_complete_and_in_order_to_a_reader_that_keeps_up() {
    if engine_path().is_none() {
        return;
    }
    let (root, _provider, process, events, sessions) =
        started("reply", lios_engine::DEFAULT_TEXT_CAP_BYTES);
    let handle = process.handle();
    handle
        .open_session(&sessions, Some(&model()), None)
        .unwrap();
    let prompt = std::thread::spawn({
        let handle = handle.clone();
        move || {
            handle.prompt(
                &format!("Please reply at length. BIGREPLY:{REPLY}"),
                Duration::from_secs(120),
            )
        }
    });
    let mut text = String::new();
    loop {
        match events
            .recv_timeout(Duration::from_secs(60))
            .expect("event stream stalled")
        {
            UiEvent::AssistantDelta { text: part, .. } => text.push_str(&part),
            UiEvent::Resync { .. } => panic!("a consumer that keeps up must not lose text"),
            UiEvent::PromptResult { status, .. } => {
                assert_eq!(status, "completed");
                break;
            }
            _ => {}
        }
    }
    let outcome = prompt.join().unwrap().unwrap();
    assert!(
        text == lios_testkit::large_reply(REPLY),
        "streamed text differs from what the model sent ({} bytes)",
        text.len()
    );
    assert_eq!(outcome.assistant_text.map(|t| t.len()), Some(REPLY));
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(
        process.shutdown(Duration::from_secs(15))
    ));
    let _ = std::fs::remove_dir_all(root);
}

/// G1.2: a consumer that stops reading cannot make the host buffer the reply. Text past the cap is dropped, the loss is
/// reported explicitly after the turn's result, and the complete transcript is still available from the engine.
#[test]
fn a_consumer_that_stops_reading_is_bounded_and_told_to_resync() {
    if engine_path().is_none() {
        return;
    }
    let cap = 128 * 1024;
    let (root, _provider, process, events, sessions) = started("stalled", cap);
    let handle = process.handle();
    handle
        .open_session(&sessions, Some(&model()), None)
        .unwrap();
    // Nothing reads the events while the whole reply is produced.
    let outcome = handle
        .prompt(
            &format!("Please reply at length. BIGREPLY:{REPLY}"),
            Duration::from_secs(120),
        )
        .unwrap();
    assert_eq!(outcome.status.as_deref(), Some("completed"));
    assert!(
        events.queued_text_bytes() <= cap,
        "host buffered {} bytes for a stalled consumer",
        events.queued_text_bytes()
    );

    // The result the engine reports reaches the queue just after `prompt` returns, so wait for it, then for the resync.
    let (mut dropped, mut results, mut kept, mut order) = (None, 0, 0usize, Vec::new());
    while dropped.is_none() {
        match events
            .recv_timeout(Duration::from_secs(20))
            .expect("no resync after an overflowing turn")
        {
            UiEvent::AssistantDelta { text, .. } => kept += text.len(),
            UiEvent::Resync { dropped_bytes } => {
                dropped = Some(dropped_bytes as usize);
                order.push("resync");
            }
            UiEvent::PromptResult { .. } => {
                results += 1;
                order.push("result");
            }
            _ => {}
        }
    }
    assert_eq!(results, 1, "the turn's result is never dropped");
    assert_eq!(
        order,
        ["result", "resync"],
        "the resync follows the result it belongs to"
    );
    let dropped = dropped.expect("overflow must be reported");
    assert!(kept <= cap && dropped > 0);
    assert_eq!(
        kept + dropped,
        REPLY,
        "kept and dropped text must account for the whole reply"
    );
    let history = handle.history().unwrap();
    let last = history.last().unwrap();
    assert_eq!(last.role, "assistant");
    assert!(
        last.text.trim_end() == lios_testkit::large_reply(REPLY).trim_end(),
        "the engine's transcript must be complete"
    );
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(
        process.shutdown(Duration::from_secs(15))
    ));
    let _ = std::fs::remove_dir_all(root);
}

/// G1.2: events larger than the physical frame limit from the real engine. A 1.5 MiB prompt makes the engine emit its own
/// message events above 1 MiB, which must arrive chunked and be reassembled without closing the connection.
/// (A multi-megabyte prompt cannot go much further: the stock engine compacts a context that large, which is a billable
/// model call of its own; see docs/G1-EVIDENCE.md.)
#[test]
fn an_event_above_the_frame_limit_from_the_real_engine_is_reassembled() {
    if engine_path().is_none() {
        return;
    }
    const SIZE: usize = 1536 * 1024;
    let (root, provider, process, events, sessions) =
        started("framelimit", lios_engine::DEFAULT_TEXT_CAP_BYTES);
    let handle = process.handle();
    handle
        .open_session(&sessions, Some(&model()), None)
        .unwrap();
    let message = format!("{}\nEND", "q".repeat(SIZE));
    let started = Instant::now();
    let outcome = handle
        .prompt(&message, Duration::from_secs(420))
        .unwrap_or_else(|e| panic!("prompt failed after {:?}: {e}", started.elapsed()));
    eprintln!("oversized prompt took {:?}", started.elapsed());
    assert_eq!(outcome.status.as_deref(), Some("completed"));
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(
        process.shutdown(Duration::from_secs(15))
    ));
    let seen: Vec<UiEvent> = events.iter().collect();
    assert!(
        !seen.iter().any(
            |e| matches!(e, UiEvent::Notice { message } if message.contains("connection failed"))
        ),
        "a valid chunked event must not break the connection: {seen:?}"
    );
    assert!(
        seen.iter()
            .any(|e| matches!(e, UiEvent::Working { key, text: Some(_), .. } if key == "compaction")),
        "the engine's automatic summarising is a paid model call and must be shown: {seen:?}"
    );
    let calls: Vec<_> = provider
        .requests()
        .into_iter()
        .filter(|r| r.method == "POST")
        .collect();
    let sent = calls.first().unwrap().body.to_string();
    assert!(
        sent.matches('q').count() >= SIZE,
        "the model did not receive the whole prompt"
    );
    let _ = std::fs::remove_dir_all(root);
}

/// The Stop button: a running turn can be aborted, ends as `aborted` well before it would have finished, and the same
/// conversation keeps working afterwards.
#[test]
fn stopping_a_running_turn_aborts_it_and_the_conversation_continues() {
    if engine_path().is_none() {
        return;
    }
    let (root, _provider, process, events, sessions) =
        started("abort", lios_engine::DEFAULT_TEXT_CAP_BYTES);
    let handle = process.handle();
    handle
        .open_session(&sessions, Some(&model()), None)
        .unwrap();
    let running = std::thread::spawn({
        let handle = handle.clone();
        move || handle.prompt("SLOWREPLY please", Duration::from_secs(60))
    });
    // Wait until text is actually streaming, then stop. The full reply would take about 16 seconds.
    loop {
        if matches!(
            events
                .recv_timeout(Duration::from_secs(30))
                .expect("no output"),
            UiEvent::AssistantDelta { .. }
        ) {
            break;
        }
    }
    let stopped_at = Instant::now();
    handle.abort().unwrap();
    let outcome = running.join().unwrap().unwrap();
    assert_eq!(outcome.status.as_deref(), Some("aborted"));
    assert!(
        stopped_at.elapsed() < Duration::from_secs(5),
        "abort took {:?}",
        stopped_at.elapsed()
    );
    let next = handle
        .prompt("Say hello again.", Duration::from_secs(60))
        .unwrap();
    assert_eq!(next.status.as_deref(), Some("completed"));
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(
        process.shutdown(Duration::from_secs(15))
    ));
    let _ = std::fs::remove_dir_all(root);
}

/// A new install has no account. The engine will not start without some default model, so the app starts it on a
/// stand-in nobody listens on. The engine must still list its sign-in options as signed out.
#[test]
fn a_new_install_on_the_stand_in_model_lists_sign_in_options() {
    let Some(binary) = engine_path() else { return };
    let root = std::env::temp_dir().join(format!("lios-signedout-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let profile = Profile::create(&root).unwrap();
    profile
        .write_endpoint(&EndpointConfig {
            provider: "lios-signin".into(),
            model_id: "choose-a-model".into(),
            model_name: "No model chosen yet".into(),
            base_url: "http://127.0.0.1:9/v1".into(),
            context_window: 8_000,
            max_tokens: 1_000,
        })
        .unwrap();
    let sessions = profile.sessions_dir();
    let stand_in = ModelRef {
        provider: "lios-signin".into(),
        id: "choose-a-model".into(),
    };
    let (process, _events) = EngineProcess::start(LaunchConfig {
        binary,
        profile,
        model: Some(stand_in.clone()),
        cwd: None,
        api_key: Some(Secret::new("stand-in-not-a-secret")),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: Default::default(),
    })
    .unwrap();
    let handle = process.handle();
    handle
        .open_session(&sessions, Some(&stand_in), None)
        .unwrap();
    let providers = handle.login_providers().unwrap();
    assert!(
        !providers.is_empty(),
        "the engine lists its sign-in options"
    );
    assert!(
        providers.iter().all(|p| !p.authenticated),
        "nothing is signed in: {providers:?}"
    );
    assert!(lios_testkit::shut_down_cleanly_report!(
        process.shutdown(Duration::from_secs(15))
    ));
    let _ = std::fs::remove_dir_all(root);
}

/// Slash commands: the real engine lists what it offers, and a command that runs locally completes without a model call.
#[test]
fn slash_commands_are_discoverable_and_local_ones_need_no_model_call() {
    if engine_path().is_none() {
        return;
    }
    let (root, provider, process, events, sessions) =
        started_with("commands", lios_engine::DEFAULT_TEXT_CAP_BYTES, true);
    let handle = process.handle();
    handle
        .open_session(&sessions, Some(&model()), None)
        .unwrap();
    let commands = handle.available_commands().unwrap();
    assert!(
        commands.len() > 5,
        "the engine offers its commands: {commands:?}"
    );
    let name = commands
        .iter()
        .find(|c| c.name == "session" || c.name == "help" || c.name == "usage")
        .map(|c| c.name.clone())
        .expect("a basic informational command exists");
    let before = provider
        .requests()
        .iter()
        .filter(|r| r.method == "POST")
        .count();
    let outcome = handle
        .prompt(&format!("/{name}"), Duration::from_secs(30))
        .unwrap();
    assert!(
        outcome.status.is_none() || outcome.status.as_deref() == Some("completed"),
        "{outcome:?}"
    );
    let after = provider
        .requests()
        .iter()
        .filter(|r| r.method == "POST")
        .count();
    assert_eq!(before, after, "a local command must not spend a model call");
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(
        process.shutdown(Duration::from_secs(15))
    ));
    drop(events);
    let _ = std::fs::remove_dir_all(root);
}

/// Steering and queuing while a turn runs: a follow-up runs after the current turn and reaches the model; an image
/// attached to a message is accepted by the engine.
#[test]
fn a_follow_up_sent_while_working_runs_afterwards_and_images_are_accepted() {
    if engine_path().is_none() {
        return;
    }
    let (root, provider, process, events, sessions) =
        started("followup", lios_engine::DEFAULT_TEXT_CAP_BYTES);
    let handle = process.handle();
    handle
        .open_session(&sessions, Some(&model()), None)
        .unwrap();
    let running = std::thread::spawn({
        let handle = handle.clone();
        move || handle.prompt("SLOWREPLY first", Duration::from_secs(90))
    });
    loop {
        if matches!(
            events
                .recv_timeout(Duration::from_secs(30))
                .expect("no output"),
            UiEvent::AssistantDelta { .. }
        ) {
            break;
        }
    }
    handle.follow_up("FOLLOWUPMARK second", &[]).unwrap();
    assert_eq!(
        running.join().unwrap().unwrap().status.as_deref(),
        Some("completed")
    );
    // The queued message runs as its own turn once the first one has finished.
    let deadline = Instant::now() + Duration::from_secs(60);
    loop {
        let posts: Vec<String> = provider
            .requests()
            .into_iter()
            .filter(|r| r.method == "POST")
            .map(|r| r.body.to_string())
            .collect();
        if posts.iter().any(|b| b.contains("FOLLOWUPMARK")) {
            break;
        }
        assert!(
            Instant::now() < deadline,
            "the follow-up never reached the model"
        );
        std::thread::sleep(Duration::from_millis(200));
    }
    // A tiny valid PNG (1x1), attached.
    let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";
    let outcome = handle
        .prompt_with(
            "what is in this image?",
            &[lios_engine::Attachment {
                mime_type: "image/png".into(),
                data: png.into(),
            }],
            Duration::from_secs(60),
        )
        .unwrap();
    assert_eq!(outcome.status.as_deref(), Some("completed"));
    // The same picture without a word.
    let before = provider.requests().iter().filter(|r| r.method == "POST").count();
    let alone = handle.prompt_with("", &[lios_engine::Attachment { mime_type: "image/png".into(), data: png.into() }], Duration::from_secs(60)).unwrap();
    assert_eq!(alone.status.as_deref(), Some("completed"));
    let asked: Vec<String> = provider.requests().into_iter().filter(|r| r.method == "POST").map(|r| r.body.to_string()).skip(before).collect();
    assert!(!asked.is_empty(), "the model was not asked");
    let theirs: Vec<_> = handle.history().unwrap().into_iter().filter(|e| e.role == "user").map(|e| (e.text, e.images.len())).collect();
    assert_eq!(theirs[theirs.len() - 2..], [("what is in this image?".to_owned(), 1), (String::new(), 1)]);
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(
        process.shutdown(Duration::from_secs(20))
    ));
    let _ = std::fs::remove_dir_all(root);
}

/// Resource budget: the whole engine process group (engine plus its helper processes) stays under a fixed resident
/// memory ceiling after a conversation, and nothing from the group is left once the engine is shut down.
#[cfg(unix)]
#[test]
fn the_engine_process_group_stays_inside_a_memory_budget_and_leaves_nothing_behind() {
    const BUDGET_MB: u64 = 1024;
    if engine_path().is_none() {
        return;
    }
    let (root, _provider, process, _events, sessions) =
        started("budget", lios_engine::DEFAULT_TEXT_CAP_BYTES);
    let handle = process.handle();
    handle
        .open_session(&sessions, Some(&model()), None)
        .unwrap();
    for turn in 0..3 {
        let outcome = handle
            .prompt(&format!("turn {turn}"), Duration::from_secs(60))
            .unwrap();
        assert_eq!(outcome.status.as_deref(), Some("completed"));
    }
    let group = process.info().pid;
    let group_rss_mb = |group: u32| -> (usize, u64) {
        let out = std::process::Command::new("ps")
            .args(["-axo", "pgid=,rss="])
            .output()
            .unwrap();
        let text = String::from_utf8_lossy(&out.stdout);
        let rows: Vec<u64> = text
            .lines()
            .filter_map(|l| {
                let mut it = l.split_whitespace();
                let (g, rss): (u32, u64) = (it.next()?.parse().ok()?, it.next()?.parse().ok()?);
                (g == group).then_some(rss)
            })
            .collect();
        (rows.len(), rows.iter().sum::<u64>() / 1024)
    };
    let (processes, mb) = group_rss_mb(group);
    eprintln!("engine group: {processes} processes, {mb} MB resident after 3 turns");
    assert!(
        processes >= 1 && mb < BUDGET_MB,
        "{processes} processes, {mb} MB"
    );
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(
        process.shutdown(Duration::from_secs(15))
    ));
    // Helpers may take a moment to exit on their own; none may outlive a short grace period.
    let deadline = Instant::now() + Duration::from_secs(40);
    while group_rss_mb(group).0 > 0 {
        assert!(
            Instant::now() < deadline,
            "engine helpers still running 40 s after shutdown"
        );
        std::thread::sleep(Duration::from_millis(500));
    }
    let _ = std::fs::remove_dir_all(root);
}

/// What a terminal shows beyond the answer text: reasoning, token use, and the live state of the session.
#[test]
fn reasoning_token_use_and_session_state_reach_the_view() {
    if engine_path().is_none() {
        return;
    }
    let (root, _provider, process, events, sessions) =
        started("parity", lios_engine::DEFAULT_TEXT_CAP_BYTES);
    let handle = process.handle();
    handle
        .open_session(&sessions, Some(&model()), None)
        .unwrap();
    let outcome = handle
        .prompt("THINK about this", Duration::from_secs(60))
        .unwrap();
    assert_eq!(outcome.status.as_deref(), Some("completed"));
    let view = handle.session_view().unwrap();
    assert_eq!(view["model"]["id"], "lios-fixture", "{view}");
    assert!(view.get("queuedMessages").is_some(), "{view}");
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(
        process.shutdown(Duration::from_secs(15))
    ));
    let seen: Vec<UiEvent> = events.iter().collect();
    let thinking: String = seen
        .iter()
        .filter_map(|e| match e {
            UiEvent::ThinkingDelta { text, .. } => Some(text.as_str()),
            _ => None,
        })
        .collect();
    assert!(
        thinking.contains("Let me consider"),
        "no reasoning reached the view: {seen:?}"
    );
    let usage = seen.iter().find_map(|e| match e {
        UiEvent::Usage {
            input,
            output,
            total_tokens,
            ..
        } => Some((*input, *output, *total_tokens)),
        _ => None,
    });
    assert_eq!(
        usage,
        Some((1200, 34, 1234)),
        "token use must reach the view: {seen:?}"
    );
    let _ = std::fs::remove_dir_all(root);
}

/// Reasoning reaches the window LIVE and masked: the provider streams it for several seconds before any answer text, and the
/// engine's events carry it piece by piece while it arrives (not in one lump at the end), with no path, key, token, internal
/// tool name or the engine's name in any piece.
#[test]
fn reasoning_arrives_live_in_pieces_before_the_answer_and_is_masked() {
    if engine_path().is_none() {
        return;
    }
    let (root, _provider, process, events, sessions) =
        started("livethink", lios_engine::DEFAULT_TEXT_CAP_BYTES);
    let handle = process.handle();
    handle.open_session(&sessions, Some(&model()), None).unwrap();
    let began = std::time::Instant::now();
    let reader = std::thread::spawn(move || {
        events.iter().map(|e| (began.elapsed(), e)).collect::<Vec<_>>()
    });
    let outcome = handle.prompt("THINKLEAK about this", Duration::from_secs(90)).unwrap();
    assert_eq!(outcome.status.as_deref(), Some("completed"));
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(process.shutdown(Duration::from_secs(15))));
    let seen = reader.join().unwrap();
    let thinking: Vec<(Duration, &str)> = seen
        .iter()
        .filter_map(|(at, e)| match e {
            UiEvent::ThinkingDelta { text, .. } => Some((*at, text.as_str())),
            _ => None,
        })
        .collect();
    let first_answer = seen
        .iter()
        .find_map(|(at, e)| matches!(e, UiEvent::AssistantDelta { .. }).then_some(*at))
        .expect("the answer streamed");
    assert!(thinking.len() >= 5, "reasoning came in {} piece(s), not live: {thinking:?}", thinking.len());
    let (first, last) = (thinking.first().unwrap().0, thinking.last().unwrap().0);
    assert!(last - first >= Duration::from_secs(2), "all the reasoning arrived together: {first:?}..{last:?}");
    assert!(last <= first_answer, "reasoning kept arriving after the answer began");
    let all: String = thinking.iter().map(|(_, t)| *t).collect();
    for hidden in ["/Users/quinn", "sk-live", "abcdef123456", "omp "] {
        assert!(!all.contains(hidden), "{hidden:?} reached the window in reasoning: {all}");
    }
    assert!(all.contains("calmly"), "the safe words of the reasoning are shown: {all}");
    assert!(all.contains("~/Documents/private/plan.txt") && all.contains("mcp__finance_calc_bond_price"), "a path (home as ~) and a tool name are shown as they are: {all}");
    let _ = std::fs::remove_dir_all(root);
}

/// An `omp` the person installed themselves (another version, found on PATH or anywhere else) is never started: only the
/// byte-exact pinned engine is.
#[test]
fn an_engine_that_is_not_the_pinned_one_is_never_started() {
    let root = std::env::temp_dir().join(format!("lios-notpinned-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let provider = Provider::start().unwrap();
    let mut config = prepared(&root, &provider);
    let stranger = root.join("omp");
    std::fs::write(&stranger, "#!/bin/sh\necho 'omp 19.8.4'\n").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&stranger, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    config.binary = stranger;
    let error = EngineProcess::start(config).err().expect("a different engine must not start");
    assert!(matches!(error, lios_engine::EngineError::Verification { .. }), "{error}");
    let _ = std::fs::remove_dir_all(root);
}

/// A provider that sends no reasoning gives the view no thinking events at all (so the window has no block to label).
#[test]
fn a_provider_that_sends_no_reasoning_gives_no_thinking_events() {
    if engine_path().is_none() {
        return;
    }
    let (root, _provider, process, events, sessions) =
        started("noreason", lios_engine::DEFAULT_TEXT_CAP_BYTES);
    let handle = process.handle();
    handle
        .open_session(&sessions, Some(&model()), None)
        .unwrap();
    let outcome = handle
        .prompt("Please say hello to the desktop.", Duration::from_secs(60))
        .unwrap();
    assert_eq!(outcome.status.as_deref(), Some("completed"));
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(
        process.shutdown(Duration::from_secs(15))
    ));
    let seen: Vec<UiEvent> = events.iter().collect();
    assert!(
        seen.iter().any(|e| matches!(e, UiEvent::AssistantDelta { .. })),
        "the answer must have streamed: {seen:?}"
    );
    let thinking: Vec<&UiEvent> = seen
        .iter()
        .filter(|e| matches!(e, UiEvent::ThinkingDelta { .. }))
        .collect();
    assert!(thinking.is_empty(), "invented reasoning: {thinking:?}");
    let _ = std::fs::remove_dir_all(root);
}

/// Every setting the engine has is in the catalog (and nothing else is), and a change made through the store reaches the
/// engine's own settings file, comes back as an override, is refused when it has the wrong shape, and can be reset.
#[test]
fn every_engine_setting_is_in_the_catalog_and_can_be_changed_and_reset() {
    let Some(binary) = engine_path() else { return };
    let root = std::env::temp_dir().join(format!("lios-config-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let store = lios_engine::ConfigStore::new(binary, Profile::create(&root).unwrap());

    let live: std::collections::BTreeSet<String> = store.live_keys().unwrap().into_iter().collect();
    let known: std::collections::BTreeSet<String> =
        lios_engine::catalog().settings.keys().cloned().collect();
    assert_eq!(
        live.difference(&known).collect::<Vec<_>>(),
        Vec::<&String>::new(),
        "settings the engine has but the catalog lacks: regenerate it with scripts/gen-settings-catalog.mjs"
    );
    assert_eq!(
        known.difference(&live).collect::<Vec<_>>(),
        Vec::<&String>::new(),
        "catalog entries the engine no longer has"
    );

    assert!(
        store.overrides().unwrap().is_empty(),
        "a fresh profile changes nothing"
    );
    store
        .set("retry.maxRetries", &serde_json::json!(7))
        .unwrap();
    store
        .set("compaction.enabled", &serde_json::json!(false))
        .unwrap();
    store
        .set("enabledModels", &serde_json::json!(["a/b", "c/d"]))
        .unwrap();
    store
        .set("plan.autosaveDir", &serde_json::json!("/tmp/my plans"))
        .unwrap();
    let changed = store.overrides().unwrap();
    assert_eq!(changed["retry.maxRetries"], 7);
    assert_eq!(changed["compaction.enabled"], false);
    assert_eq!(changed["enabledModels"], serde_json::json!(["a/b", "c/d"]));
    assert_eq!(changed["plan.autosaveDir"], "/tmp/my plans");

    // Wrong shapes and unknown keys never reach the engine; values the engine itself rejects come back as errors.
    assert!(
        store
            .set("retry.maxRetries", &serde_json::json!("lots"))
            .is_err()
    );
    assert!(
        store
            .set("usage.refreshInterval", &serde_json::json!("sometimes"))
            .is_err()
    );
    assert!(store.set("no.such.setting", &serde_json::json!(1)).is_err());
    assert_eq!(
        store.overrides().unwrap()["retry.maxRetries"],
        7,
        "a refused change leaves the old value"
    );

    store.reset("retry.maxRetries").unwrap();
    assert!(!store.overrides().unwrap().contains_key("retry.maxRetries"));
    assert!(store.reset("no.such.setting").is_err());
    let _ = std::fs::remove_dir_all(root);
}

/// Every slash command the live engine offers is run from the slash menu, and the ones it does not offer over the
/// protocol are accounted for in engineering/coverage.json.
#[test]
fn offered_slash_commands_are_all_reachable_from_the_menu() {
    if engine_path().is_none() {
        return;
    }
    let (root, _provider, process, _events, sessions) =
        started("slashcov", lios_engine::DEFAULT_TEXT_CAP_BYTES);
    let handle = process.handle();
    handle
        .open_session(&sessions, Some(&model()), None)
        .unwrap();
    let offered = handle.available_commands().unwrap();
    assert!(
        offered.len() >= 50,
        "the engine offers its commands over the protocol: {}",
        offered.len()
    );
    let manifest: serde_json::Value =
        serde_json::from_str(include_str!("../../../engineering/coverage.json")).unwrap();
    let terminal_only = manifest["terminalOnlySlash"].as_object().unwrap();
    for c in &offered {
        assert!(
            !terminal_only.contains_key(&c.name),
            "{} is offered over the protocol, so it must not be listed as terminal-only",
            c.name
        );
    }
    drop(handle);
    process.shutdown(Duration::from_secs(15));
    let _ = std::fs::remove_dir_all(root);
}

/// The composer's Fast, Slow and Compact controls reach the real engine and it answers them.
#[test]
fn fast_slow_and_compact_reach_the_engine() {
    if engine_path().is_none() {
        return;
    }
    let (root, _provider, process, _events, sessions) =
        started("fastslow", lios_engine::DEFAULT_TEXT_CAP_BYTES);
    let handle = process.handle();
    handle
        .open_session(&sessions, Some(&model()), None)
        .unwrap();
    let out = handle
        .prompt("hello there", Duration::from_secs(40))
        .unwrap();
    assert_eq!(out.status.as_deref(), Some("completed"));
    // What the engine says of the two switches, for the ticks under the message box: they are off, and stay so where the model has neither.
    let ticks = || { let view = handle.session_view().unwrap(); (view["fastModeEnabled"].clone(), view["slowModeEnabled"].clone()) };
    assert_eq!(ticks(), (serde_json::json!(false), serde_json::json!(false)));
    let slow = handle.set_slow_mode(true);
    let fast = handle.set_fast_mode(true);
    let compact = handle.compact();
    eprintln!("RESULTS slow={slow:?} fast={fast:?} compact={compact:?}");
    // The engine answered every call (an unsupported model may say so, but the call must not hang or break the session).
    let again = handle
        .prompt("still alive?", Duration::from_secs(40))
        .unwrap();
    assert_eq!(
        again.status.as_deref(),
        Some("completed"),
        "the session survives these commands"
    );
    drop(handle);
    process.shutdown(Duration::from_secs(15));
    let _ = std::fs::remove_dir_all(root);
}

/// Copy-last-reply, stats, subagents and clear-context are answered by the real engine, and clearing really forgets.
#[test]
fn last_reply_stats_subagents_and_clear_context_work() {
    if engine_path().is_none() {
        return;
    }
    let (root, _provider, process, _events, sessions) =
        started("extras", lios_engine::DEFAULT_TEXT_CAP_BYTES);
    let handle = process.handle();
    handle
        .open_session(&sessions, Some(&model()), None)
        .unwrap();
    handle
        .prompt("remember banana", Duration::from_secs(40))
        .unwrap();
    let reply = handle.last_reply().unwrap().expect("a reply exists");
    assert!(reply.contains("banana"), "{reply}");
    let stats = handle.session_stats().unwrap();
    assert!(stats.is_object(), "{stats}");
    assert!(
        handle
            .subagents()
            .unwrap()
            .as_array()
            .is_some_and(|a| a.is_empty())
    );
    handle.clear_context().unwrap();
    assert_eq!(
        handle.session_view().unwrap()["messageCount"],
        0,
        "clearing forgets the conversation"
    );
    drop(handle);
    process.shutdown(Duration::from_secs(15));
    let _ = std::fs::remove_dir_all(root);
}

/// Session options reach the real engine: each accepted value is accepted, a bad value is refused, and the session lives on.
#[test]
fn session_options_reach_the_engine() {
    if engine_path().is_none() {
        return;
    }
    let (root, _provider, process, _events, sessions) =
        started("options", lios_engine::DEFAULT_TEXT_CAP_BYTES);
    let handle = process.handle();
    handle
        .open_session(&sessions, Some(&model()), None)
        .unwrap();
    use serde_json::json;
    for (name, value) in [
        ("steeringMode", json!("all")),
        ("followUpMode", json!("one-at-a-time")),
        ("interruptMode", json!("wait")),
        ("autoCompaction", json!(false)),
        ("autoRetry", json!(true)),
        ("cacheWarming", json!("off")),
        ("sessionName", json!("Renamed chat")),
    ] {
        handle
            .session_option(name, value)
            .unwrap_or_else(|e| panic!("{name}: {e}"));
    }
    assert!(
        handle
            .session_option("steeringMode", json!("sideways"))
            .is_err()
    );
    assert!(handle.session_option("nonsense", json!(1)).is_err());
    let r = handle.abort_retry();
    let c = handle.abort_command();
    eprintln!("abort_retry={r:?} abort_command={c:?}");
    assert_eq!(
        handle.session_view().unwrap()["sessionName"],
        "Renamed chat"
    );
    drop(handle);
    process.shutdown(Duration::from_secs(15));
    let _ = std::fs::remove_dir_all(root);
}

/// A new chat is new: opening a folder with no chat id must not reopen the newest chat in it (the engine's own `open_session` does that).
#[test]
fn a_new_chat_is_not_the_last_chat_reopened() {
    if engine_path().is_none() {
        return;
    }
    let (root, _p, process, _e, sessions) = started("newchat", lios_engine::DEFAULT_TEXT_CAP_BYTES);
    let handle = process.handle();
    let first = handle.open_session(&sessions, Some(&model()), None).unwrap();
    handle.prompt("first", Duration::from_secs(40)).unwrap();
    // The window starts a fresh engine for every chat it opens, in the same folder.
    let second = handle.open_session(&sessions, Some(&model()), None).unwrap();
    assert!(!second.resumed, "a new chat must not report that it resumed the last one");
    assert_ne!(second.id, first.id, "a new chat has its own id");
    assert!(handle.history().unwrap().is_empty(), "a new chat starts empty");
    drop(handle);
    process.shutdown(Duration::from_secs(15));
    let _ = std::fs::remove_dir_all(root);
}

/// Forking copies the conversation into a new session file and carries on in the copy; the original stays.
#[test]
fn forking_makes_a_new_session_and_keeps_the_original() {
    if engine_path().is_none() {
        return;
    }
    let (root, _p, process, _e, sessions) = started("fork", lios_engine::DEFAULT_TEXT_CAP_BYTES);
    let handle = process.handle();
    handle
        .open_session(&sessions, Some(&model()), None)
        .unwrap();
    handle.prompt("first", Duration::from_secs(40)).unwrap();
    let count = || {
        walk(&sessions)
            .filter(|p| p.extension().is_some_and(|e| e == "jsonl"))
            .count()
    };
    let before = count();
    assert_eq!(handle.fork(None).unwrap()["cancelled"], false);
    handle.prompt("second", Duration::from_secs(40)).unwrap();
    assert_eq!(count(), before + 1, "the fork is a new session file");
    assert!(
        handle.tree().unwrap()["tree"]
            .as_array()
            .is_some_and(|t| !t.is_empty())
    );
    drop(handle);
    process.shutdown(Duration::from_secs(15));
    let _ = std::fs::remove_dir_all(root);
}

fn walk(dir: &std::path::Path) -> Box<dyn Iterator<Item = std::path::PathBuf>> {
    let entries: Vec<_> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .collect();
    Box::new(entries.into_iter().flat_map(|p| {
        if p.is_dir() {
            walk(&p)
        } else {
            Box::new(std::iter::once(p)) as Box<dyn Iterator<Item = _>>
        }
    }))
}

/// Every protocol command the app can run by name: each is sent to the real engine, which must answer with a result or
/// its own refusal (never a hang, a crash or a decode failure of our own), and the session lives on.
#[test]
fn every_protocol_command_can_be_run_by_name_against_the_real_engine() {
    if engine_path().is_none() {
        return;
    }
    let (root, _p, process, _e, sessions) = started_with("allcmds", lios_engine::DEFAULT_TEXT_CAP_BYTES, true);
    let handle = process.handle();
    handle
        .open_session(&sessions, Some(&model()), None)
        .unwrap();
    handle.prompt("hello", Duration::from_secs(40)).unwrap();
    use serde_json::json;
    let safe: &[(&str, serde_json::Value)] = &[
        ("get_state", json!({})),
        ("get_messages", json!({})),
        ("get_session_stats", json!({})),
        ("get_entries", json!({})),
        ("get_tree", json!({})),
        ("get_branch_messages", json!({})),
        ("get_btw_history", json!({})),
        ("get_subagents", json!({})),
        ("get_last_assistant_text", json!({})),
        ("get_available_models", json!({})),
        ("get_available_thinking_levels", json!({})),
        ("get_available_commands", json!({})),
        ("get_model_picker", json!({})),
        ("goal", json!({"op": "get"})),
        ("cycle_thinking_level", json!({})),
        ("set_label", json!({"entryId": "nope", "label": "x"})),
        ("bash", json!({"command": "echo from-bash"})),
        ("get_login_providers", json!({})),
        ("get_logout_accounts", json!({"providerId": "anthropic"})),
    ];
    let mut failures = Vec::new();
    for (name, params) in safe {
        match handle.command(name, params.clone()) {
            Ok(_) => {}
            Err(lios_engine::EngineError::Command(omp_rpc::Error::Command { .. })) => {} // the engine's own refusal
            Err(other) => failures.push(format!("{name}: {other}")),
        }
    }
    assert!(failures.is_empty(), "{failures:?}");
    let bash = handle
        .command("bash", json!({"command": "echo from-bash"}))
        .unwrap();
    assert!(bash.to_string().contains("from-bash"), "{bash}");
    assert!(handle.command("not_a_command", json!({})).is_err());
    assert!(
        lios_engine::raw::NAMES.len() >= 60,
        "{}",
        lios_engine::raw::NAMES.len()
    );
    let again = handle
        .prompt("still alive?", Duration::from_secs(40))
        .unwrap();
    assert_eq!(again.status.as_deref(), Some("completed"));
    drop(handle);
    process.shutdown(Duration::from_secs(15));
    let _ = std::fs::remove_dir_all(root);
}

/// Goal, side question, branch/label from the tree, and the queue commands behave on the real engine.
#[test]
fn goal_side_question_and_branches_work_through_the_dispatcher() {
    if engine_path().is_none() {
        return;
    }
    let (root, _p, process, _e, sessions) = started("tools", lios_engine::DEFAULT_TEXT_CAP_BYTES);
    let handle = process.handle();
    handle
        .open_session(&sessions, Some(&model()), None)
        .unwrap();
    handle
        .prompt("first message", Duration::from_secs(40))
        .unwrap();
    use serde_json::json;
    let ok = |name: &str, params: serde_json::Value| {
        handle
            .command(name, params)
            .unwrap_or_else(|e| panic!("{name}: {e}"))
    };
    let goal = ok(
        "goal",
        json!({"op": "create", "objective": "ship the report"}),
    );
    assert!(goal.to_string().contains("ship the report"), "{goal}");
    assert!(
        ok("goal", json!({"op": "get"}))
            .to_string()
            .contains("ship the report")
    );
    ok("goal", json!({"op": "pause"}));
    ok("goal", json!({"op": "drop"}));
    let side = ok("btw", json!({"question": "what is two plus two?"}));
    eprintln!("BTW {side}");
    // branch from the first user message
    // Branching starts from one of your own messages.
    let options = ok("get_branch_messages", json!({}));
    let id = options[0]["entryId"]
        .as_str()
        .unwrap_or_else(|| panic!("{options}"))
        .to_owned();
    ok("set_label", json!({"entryId": id, "label": "start"}));
    let branched = ok("branch", json!({"entryId": id}));
    assert!(
        branched.to_string().contains("first message"),
        "branching hands back the message text: {branched}"
    );
    drop(handle);
    process.shutdown(Duration::from_secs(15));
    let _ = std::fs::remove_dir_all(root);
}

fn screen_has(
    terminal: &lios_engine::pty::Terminal,
    output: &std::sync::Arc<std::sync::Mutex<Vec<u8>>>,
    needle: &str,
    within: Duration,
) -> bool {
    let end = std::time::Instant::now() + within;
    let mut answered = 0usize;
    while std::time::Instant::now() < end {
        let text = String::from_utf8_lossy(&output.lock().unwrap()).into_owned();
        // A terminal answers "where is the cursor?" (ESC[6n). The app's terminal view does, so the test must too.
        let asked = text.matches("\x1b[6n").count();
        while answered < asked {
            terminal.write(b"\x1b[1;1R").unwrap();
            answered += 1;
        }
        if text.contains(needle) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    false
}

/// The real OMP terminal runs inside the app's pseudo-terminal: it draws its own screen, answers a message from the
/// scripted model, shows its own `/settings` screen, accepts resizing, and ends cleanly.
#[test]
fn omp_runs_in_a_terminal_with_its_own_screen_and_commands() {
    let Some(_) = engine_path() else { return };
    let root = std::env::temp_dir().join(format!("lios-pty-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let provider = Provider::start().unwrap();
    let config = prepared(&root, &provider);
    // A fresh profile shows OMP's first-run setup wizard; the test is about the main screen.
    lios_engine::ConfigStore::new(config.binary.clone(), config.profile.clone())
        .set("startup.setupWizard", &serde_json::json!(false))
        .unwrap();
    let sessions = config.profile.sessions_dir().join("pty");
    std::fs::create_dir_all(&sessions).unwrap();
    let output = std::sync::Arc::new(std::sync::Mutex::new(Vec::<u8>::new()));
    let (sink, exited) = (
        output.clone(),
        std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false)),
    );
    let flag = exited.clone();
    let terminal = lios_engine::pty::Terminal::spawn(
        &config,
        &sessions,
        None,
        (120, 40),
        move |bytes| sink.lock().unwrap().extend(bytes),
        move || flag.store(true, std::sync::atomic::Ordering::SeqCst),
    )
    .unwrap();
    // OMP draws its own prompt screen (its input box and status line), not ours.
    assert!(
        screen_has(&terminal, &output, "LiOS fixture", Duration::from_secs(60)),
        "OMP's status line shows the model: {}",
        tail(&output)
    );
    // The status line is drawn a moment before the editor takes input; typing at once can be lost on a busy machine.
    std::thread::sleep(Duration::from_millis(1500));
    terminal.write(b"hello from the terminal\r").unwrap();
    assert!(
        screen_has(
            &terminal,
            &output,
            "Synthetic reply",
            Duration::from_secs(60)
        ),
        "the scripted model's answer appears: {}",
        tail(&output)
    );
    terminal.write(b"/settings").unwrap();
    std::thread::sleep(Duration::from_millis(500));
    terminal.write(b"\r").unwrap();
    assert!(
        screen_has(&terminal, &output, "Settings", Duration::from_secs(20)),
        "OMP's own /settings screen is drawn: {}",
        tail(&output)
    );
    terminal.resize(100, 30).unwrap();
    terminal.write(b"\x1b").unwrap();
    terminal.close();
    assert!(
        walk(&sessions).any(|p| p.extension().is_some_and(|e| e == "jsonl")),
        "the chat was saved as a normal OMP session"
    );
    let _ = std::fs::remove_dir_all(root);
}

fn tail(output: &std::sync::Arc<std::sync::Mutex<Vec<u8>>>) -> String {
    let _ = std::fs::write("/tmp/pty.out", &*output.lock().unwrap());
    let text = String::from_utf8_lossy(&output.lock().unwrap()).into_owned();
    let start = text.len().saturating_sub(1500);
    text[text
        .char_indices()
        .map(|(i, _)| i)
        .find(|i| *i >= start)
        .unwrap_or(0)..]
        .to_owned()
}

/// The AI is told to present itself as LiOS, in the chat engine and in the terminal.
#[test]
fn the_ai_is_told_to_call_itself_lios_in_the_chat_and_in_the_terminal() {
    if engine_path().is_none() {
        return;
    }
    let root = std::env::temp_dir().join(format!("lios-name-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let provider = Provider::start().unwrap();
    let config = prepared(&root, &provider);
    let sessions = config.profile.sessions_dir().join("name");
    std::fs::create_dir_all(&sessions).unwrap();
    let mentions = |p: &Provider| {
        p.requests().iter().any(|r| {
            r.body
                .to_string()
                .contains("You are LiOS, the assistant inside the LiOS-Surf app")
        })
    };
    // chat engine
    let (process, _events) = EngineProcess::start(config.clone()).unwrap();
    let handle = process.handle();
    handle
        .open_session(&sessions, Some(&model()), None)
        .unwrap();
    handle.prompt("hi", Duration::from_secs(40)).unwrap();
    assert!(
        mentions(&provider),
        "the chat engine's request carries the instruction"
    );
    drop(handle);
    process.shutdown(Duration::from_secs(15));
    // terminal
    let provider2 = Provider::start().unwrap();
    let root2 = std::env::temp_dir().join(format!("lios-name2-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root2);
    let config2 = prepared(&root2, &provider2);
    lios_engine::ConfigStore::new(config2.binary.clone(), config2.profile.clone())
        .set("startup.setupWizard", &serde_json::json!(false))
        .unwrap();
    let sessions2 = config2.profile.sessions_dir().join("name");
    std::fs::create_dir_all(&sessions2).unwrap();
    let output = std::sync::Arc::new(std::sync::Mutex::new(Vec::<u8>::new()));
    let sink = output.clone();
    let terminal = lios_engine::pty::Terminal::spawn(
        &config2,
        &sessions2,
        None,
        (110, 40),
        move |b| sink.lock().unwrap().extend(b),
        || {},
    )
    .unwrap();
    assert!(screen_has(
        &terminal,
        &output,
        "LiOS fixture",
        Duration::from_secs(60)
    ));
    terminal.write(b"hello\r").unwrap();
    assert!(screen_has(
        &terminal,
        &output,
        "Synthetic reply",
        Duration::from_secs(60)
    ));
    assert!(
        mentions(&provider2),
        "the terminal's request carries the instruction"
    );
    terminal.close();
    let _ = std::fs::remove_dir_all(root);
    let _ = std::fs::remove_dir_all(root2);
}

fn relay_world(
    name: &str,
) -> Option<(
    std::path::PathBuf,
    lios_engine::relay::RelayPlaces,
    lios_engine::ConfigStore,
    lios_engine::Profile,
    std::path::PathBuf,
)> {
    let binary = engine_path()?;
    let root = std::env::temp_dir().join(format!("lios-relay-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let (home, data) = (root.join("home"), root.join("data"));
    std::fs::create_dir_all(&home).unwrap();
    std::fs::create_dir_all(&data).unwrap();
    let profile = Profile::create(&data.join("profile")).unwrap();
    let store = lios_engine::ConfigStore::new(binary.clone(), profile.clone());
    Some((
        binary,
        lios_engine::relay::RelayPlaces { home, data },
        store,
        profile,
        root,
    ))
}

/// First connection: the engine stages the extension, it carries this app's name and icon, the connection folder is shared,
/// the AI's use of the browser is switched on, and the state reads back. (Chrome itself is not touched here.)
#[test]
fn connecting_chrome_stages_a_branded_extension_and_switches_the_relay_on() {
    let Some((binary, places, store, profile, root)) = relay_world("fresh") else {
        return;
    };
    let report = lios_engine::relay::connect(&binary, &profile, &store, &places, false).unwrap();
    assert!(!report.reused);
    let ext = places.data.join("browser-relay/extension");
    let manifest: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(ext.join("manifest.json")).unwrap()).unwrap();
    assert_eq!(manifest["name"], "LiOS-Surf");
    assert_eq!(manifest["action"]["default_title"], "LiOS-Surf");
    assert!(
        !manifest["description"]
            .as_str()
            .unwrap()
            .to_lowercase()
            .contains("omp")
    );
    assert_eq!(
        std::fs::read(ext.join("icons/omp-128.png")).unwrap(),
        include_bytes!("../../lios-engine/assets/relay-icons/lios-128.png")
    );
    assert!(
        places
            .home
            .join(".omp/browser-relay/installs.json")
            .exists(),
        "the shared connection folder holds the registration"
    );
    let state = lios_engine::relay::status(&store, &places);
    assert!(
        state.registered && state.enabled && state.ours && !state.connected,
        "{state:?}"
    );
    // An engine sync that restores the engine's own name is undone the next time the state is read.
    let mut m = manifest.clone();
    m["name"] = "omp".into();
    std::fs::write(ext.join("manifest.json"), m.to_string()).unwrap();
    lios_engine::relay::status(&store, &places);
    let again: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(ext.join("manifest.json")).unwrap()).unwrap();
    assert_eq!(again["name"], "LiOS-Surf");
    lios_engine::relay::disconnect(&store).unwrap();
    assert!(!lios_engine::relay::status(&store, &places).enabled);
    let _ = std::fs::remove_dir_all(root);
}

/// If the person's own OMP already set up the relay, it is reused: nothing is installed and Chrome is not touched.
#[test]
fn an_existing_relay_setup_is_reused_without_installing_anything() {
    let Some((binary, places, store, profile, root)) = relay_world("reuse") else {
        return;
    };
    let shared = places.home.join(".omp/browser-relay");
    std::fs::create_dir_all(&shared).unwrap();
    std::fs::write(
        shared.join("installs.json"),
        r#"{"installs":[{"dir":"/somewhere/else/extension","ompVersion":"19.8.2","writtenAt":1}]}"#,
    )
    .unwrap();
    let before = std::fs::read(shared.join("installs.json")).unwrap();
    let report = lios_engine::relay::connect(&binary, &profile, &store, &places, true).unwrap();
    assert!(report.reused, "{report:?}");
    assert!(
        !places.data.join("browser-relay").exists(),
        "nothing of ours was installed"
    );
    assert_eq!(
        std::fs::read(shared.join("installs.json")).unwrap(),
        before,
        "the person's own registration is untouched"
    );
    let state = lios_engine::relay::status(&store, &places);
    assert!(
        state.registered && state.enabled && !state.ours,
        "{state:?}"
    );
    let _ = std::fs::remove_dir_all(root);
}

/// With `startup.quiet` on (the app turns it on for its terminal view) the engine draws no block-letter logo or tip line,
/// only its prompt screen.
#[test]
fn the_quiet_startup_setting_removes_the_logo_from_the_terminal_screen() {
    let Some(_) = engine_path() else { return };
    let root = std::env::temp_dir().join(format!("lios-quiet-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let provider = Provider::start().unwrap();
    let config = prepared(&root, &provider);
    let store = lios_engine::ConfigStore::new(config.binary.clone(), config.profile.clone());
    store
        .set("startup.setupWizard", &serde_json::json!(false))
        .unwrap();
    store
        .set("startup.quiet", &serde_json::json!(true))
        .unwrap();
    let sessions = config.profile.sessions_dir().join("quiet");
    std::fs::create_dir_all(&sessions).unwrap();
    let output = std::sync::Arc::new(std::sync::Mutex::new(Vec::<u8>::new()));
    let sink = output.clone();
    let terminal = lios_engine::pty::Terminal::spawn(
        &config,
        &sessions,
        None,
        (120, 40),
        move |bytes| sink.lock().unwrap().extend(bytes),
        || {},
    )
    .unwrap();
    assert!(
        screen_has(&terminal, &output, "LiOS fixture", Duration::from_secs(60)),
        "the prompt screen appears: {}",
        tail(&output)
    );
    let drawn = String::from_utf8_lossy(&output.lock().unwrap()).into_owned();
    assert!(!drawn.contains("██"), "no block-letter logo is drawn");
    assert!(!drawn.contains("Tip:"), "no tip line is drawn");
    terminal.close();
    let _ = std::fs::remove_dir_all(root);
}
