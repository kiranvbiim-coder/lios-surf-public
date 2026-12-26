//! Design note R, slice 1: the AI usage limit, against the real pinned engine and the synthetic provider.
//!
//! The engine counts and stops (`--warn-cost`, `--max-cost`); this test proves the host's wiring: the numbers reach the engine,
//! the engine's warning and its refusal reach the window as the host's own events (no engine words), a refused turn sends nothing to
//! the model, and after "Raise the limit for this chat" the same chat carries on.
//!
//! The synthetic model has no price, and the engine only reports a cost for a model it has a price for. So the test gives the fixture
//! model one in the profile's model list (`write_endpoint_priced`): $1000 per million input tokens; the fixture reports 1200 input
//! tokens a step, so one model call costs $1.20.

use std::{path::PathBuf, time::Duration};

use lios_engine::{
    EndpointConfig, EngineProcess, LaunchConfig, ModelRef, Profile, Secret, UiEvent, host_target,
    signing::TrustStore,
    usage_caps::{self, UsageCaps, WorkspaceLevels},
};
use lios_testkit::Provider;

const WORKSPACE: &str = "/work/plan";

fn engine_path() -> Option<PathBuf> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.engine").join(host_target()).join(if cfg!(windows) { "omp.exe" } else { "omp" });
    if path.exists() {
        return Some(path);
    }
    assert!(std::env::var_os("LIOS_SKIP_REAL_ENGINE").is_some(), "no staged engine at {}", path.display());
    None
}

fn model() -> ModelRef {
    ModelRef { provider: "fixture".into(), id: "lios-fixture".into() }
}

fn config(root: &std::path::Path, provider: &Provider) -> LaunchConfig {
    let profile = Profile::create(root).unwrap();
    profile
        .write_endpoint_priced(
            &EndpointConfig { provider: "fixture".into(), model_id: "lios-fixture".into(), model_name: "LiOS fixture".into(), base_url: provider.base_url(), context_window: 200_000_000, max_tokens: 1_000 },
            Some((1000.0, 0.0)),
        )
        .unwrap();
    LaunchConfig {
        binary: engine_path().unwrap(),
        profile,
        model: Some(model()),
        cwd: None,
        api_key: Some(Secret::new("synthetic-not-a-secret")),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: Default::default(),
    }
}

fn posts(provider: &Provider) -> usize {
    provider.requests().iter().filter(|r| r.method == "POST").count()
}

fn drain(events: &lios_engine::EventReceiver) -> Vec<UiEvent> {
    let mut seen = Vec::new();
    loop {
        match events.recv_timeout(Duration::from_secs(20)) {
            Ok(UiEvent::Closed) => return seen,
            Ok(event) => seen.push(event),
            Err(error) => panic!("event stream stalled after {seen:?}: {error}"),
        }
    }
}

fn statuses(events: &[UiEvent]) -> Vec<String> {
    events.iter().filter_map(|e| if let UiEvent::PromptResult { status, .. } = e { Some(status.clone()) } else { None }).collect()
}

#[test]
fn the_engine_warns_then_refuses_at_the_limit_and_a_raised_limit_lets_the_same_chat_go_on() {
    if engine_path().is_none() {
        return;
    }
    let root = std::env::temp_dir().join(format!("lios-usage-cap-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let provider = Provider::start().unwrap();
    let config = config(&root, &provider);
    let sessions = config.profile.sessions_dir();
    let trust = TrustStore::new(Vec::new());

    // The person's own levels: remind at $1.00, stop at $2.00. A call costs $1.20.
    usage_caps::save_workspace(config.profile.root(), WORKSPACE, WorkspaceLevels { warn_cents: Some(100), stop_cents: Some(200), stop_requests: None }).unwrap();
    let applied = usage_caps::load(config.profile.root(), WORKSPACE, None, &trust);
    assert_eq!(applied.caps, UsageCaps { warn_cents: Some(100), stop_cents: Some(200), stop_requests: None });
    config.permissions.set_usage_caps(applied.caps);

    let (process, events) = EngineProcess::start(config.clone()).expect("engine starts with the limit flags");
    let handle = process.handle();
    let session = handle.open_session(&sessions, Some(&model()), None).expect("session opens");

    let first = handle.prompt("first question", Duration::from_secs(60)).unwrap();
    assert_eq!(first.status.as_deref(), Some("completed"));
    let second = handle.prompt("second question", Duration::from_secs(60)).unwrap();
    assert_eq!(second.status.as_deref(), Some("completed"), "the second call starts below the limit, so it is allowed to finish past it");
    // What the person would see as "used so far" is the engine's own figure.
    let stats = handle.session_stats().unwrap();
    let spent = stats["cost"].as_f64().expect("the engine reports a cost");
    assert!((spent - 2.4).abs() < 0.01, "two calls at $1.20: {stats}");
    // What the header chip shows is read from these figures after each turn: the cost, and the request count for a sign-in with no price.
    assert_eq!(stats["assistantMessages"].as_u64(), Some(2), "one request a turn: {stats}");

    let before = posts(&provider);
    let third = handle.prompt("third question", Duration::from_secs(60)).unwrap();
    // The engine refuses it; the host words that refusal as the limit (status "limit"), the same word a helper-driven stop uses.
    assert_eq!(third.status.as_deref(), Some("limit"), "the engine refuses the prompt at the limit");
    assert_eq!(posts(&provider), before, "a refused prompt sends nothing to the model");
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(process.shutdown(Duration::from_secs(15))));

    let seen = drain(&events);
    assert_eq!(statuses(&seen), ["completed", "completed", "limit"], "{seen:?}");
    assert_eq!(seen.iter().filter(|e| matches!(e, UiEvent::UsageWarning)).count(), 1, "one reminder, once: {seen:?}");
    let text = format!("{seen:?}");
    for engine_word in ["--max-cost", "--warn-cost", "session.maxCost", "session.warnCost", "cost_cap", "Cost cap"] {
        assert!(!text.contains(engine_word), "the engine's own words must not reach the window ({engine_word}): {text}");
    }

    // "Raise the limit for this chat": the stop level for this chat only, then the same chat reopens under it.
    let raised = usage_caps::raise_chat(config.profile.root(), WORKSPACE, &session.id, &trust).unwrap();
    assert_eq!(raised, (Some(400), None));
    assert_eq!(usage_caps::load(config.profile.root(), WORKSPACE, Some("another-chat"), &trust).caps.stop_cents, Some(200), "other chats keep their limit");
    config.permissions.set_usage_caps(usage_caps::load(config.profile.root(), WORKSPACE, Some(&session.id), &trust).caps);
    let (again, events) = EngineProcess::start(config.clone()).expect("engine restarts");
    let handle = again.handle();
    let resumed = handle.open_session(&sessions, Some(&model()), Some(&session.id)).expect("the same chat reopens");
    assert!(resumed.resumed && resumed.id == session.id);
    let earlier = handle.history().unwrap();
    for question in ["first question", "second question"] {
        assert!(earlier.iter().any(|e| e.role == "user" && e.text.contains(question)), "the raised chat keeps its history: {earlier:?}");
    }
    let carried = handle.session_stats().unwrap()["cost"].as_f64().unwrap();
    assert!((carried - 2.4).abs() < 0.01, "the chat's spend carries over the restart: {carried}");
    let fourth = handle.prompt("fourth question", Duration::from_secs(60)).unwrap();
    assert_eq!(fourth.status.as_deref(), Some("completed"), "under the raised limit the chat works again");
    // $3.60 is still under the raised $4.00, so the fifth call is let in (and ends at $4.80); the sixth is refused: raised, not unlimited.
    let fifth = handle.prompt("fifth question", Duration::from_secs(60)).unwrap();
    assert_eq!(fifth.status.as_deref(), Some("completed"));
    let sixth = handle.prompt("sixth question", Duration::from_secs(60)).unwrap();
    assert_eq!(sixth.status.as_deref(), Some("limit"), "past the raised limit the chat stops again");
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(again.shutdown(Duration::from_secs(15))));
    let seen = drain(&events);
    assert_eq!(statuses(&seen), ["completed", "completed", "limit"], "{seen:?}");
    assert!(!seen.iter().any(|e| matches!(e, UiEvent::UsageWarning)), "no second reminder after a restart past the warn level: {seen:?}");
    let _ = std::fs::remove_dir_all(&root);
}

/// `.` or `c` alone in the window: the AI goes on without a message of the person, and past the limit it does not.
#[test]
fn going_on_without_a_message_asks_the_model_again_but_not_past_the_limit() {
    if engine_path().is_none() {
        return;
    }
    let root = std::env::temp_dir().join(format!("lios-usage-cap-go-on-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let provider = Provider::start().unwrap();
    let config = config(&root, &provider);
    config.permissions.set_usage_caps(UsageCaps { warn_cents: None, stop_cents: Some(200), stop_requests: None });
    let sessions = config.profile.sessions_dir();
    let (process, events) = EngineProcess::start(config).expect("engine starts");
    let handle = process.handle();
    handle.open_session(&sessions, Some(&model()), None).unwrap();
    assert_eq!(handle.prompt("first question", Duration::from_secs(60)).unwrap().status.as_deref(), Some("completed"));
    let one = posts(&provider);
    handle.command("resume", serde_json::json!({})).expect("it goes on");
    let until = std::time::Instant::now() + Duration::from_secs(60);
    while handle.session_stats().unwrap()["assistantMessages"].as_u64() != Some(2) {
        assert!(std::time::Instant::now() < until, "no second answer");
        std::thread::sleep(Duration::from_millis(100));
    }
    assert_eq!(posts(&provider), one + 1, "the model was asked once more");
    let asked = handle.history().unwrap().iter().filter(|e| e.role == "user").count();
    assert_eq!(asked, 1, "nothing stands in the chat that the person did not write");
    // Two calls at $1.20 are past $2.00.
    handle.command("resume", serde_json::json!({})).expect("the stop line is the answer");
    std::thread::sleep(Duration::from_secs(2));
    assert_eq!(posts(&provider), one + 1, "past the limit the model is not asked");
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(process.shutdown(Duration::from_secs(15))));
    assert_eq!(statuses(&drain(&events)).last().map(String::as_str), Some("limit"));
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_model_that_reports_no_price_never_trips_the_limit_and_says_so_in_its_figures() {
    if engine_path().is_none() {
        return;
    }
    let root = std::env::temp_dir().join(format!("lios-usage-cap-free-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let provider = Provider::start().unwrap();
    let mut config = config(&root, &provider);
    // The same fixture, but with no price in the model list: this is what a sign-in or endpoint with no price table reports.
    config
        .profile
        .write_endpoint(&EndpointConfig { provider: "fixture".into(), model_id: "lios-fixture".into(), model_name: "LiOS fixture".into(), base_url: provider.base_url(), context_window: 200_000_000, max_tokens: 1_000 })
        .unwrap();
    config.permissions.set_usage_caps(UsageCaps { warn_cents: Some(1), stop_cents: Some(2), stop_requests: None });
    let sessions = config.profile.sessions_dir();
    let (process, events) = EngineProcess::start(config.clone()).expect("engine starts");
    let handle = process.handle();
    handle.open_session(&sessions, Some(&model()), None).unwrap();
    for question in ["one", "two", "three"] {
        assert_eq!(handle.prompt(question, Duration::from_secs(60)).unwrap().status.as_deref(), Some("completed"));
    }
    let stats = handle.session_stats().unwrap();
    assert_eq!(stats["cost"].as_f64(), Some(0.0), "no price, no cost: {stats}");
    assert!(stats["tokens"]["total"].as_i64().unwrap_or(0) > 0, "but the use is counted in tokens: {stats}");
    drop(handle);
    config.permissions.set_usage_caps(UsageCaps::default());
    assert!(lios_testkit::shut_down_cleanly_report!(process.shutdown(Duration::from_secs(15))));
    let seen = drain(&events);
    assert_eq!(statuses(&seen), ["completed", "completed", "completed"]);
    let said = seen.iter().filter(|e| matches!(e, UiEvent::Notice { message } if message.contains("reports no prices"))).count();
    assert_eq!(said, 1, "a limit in dollars that cannot work is said, once");
    assert!(!seen.iter().any(|e| matches!(e, UiEvent::UsageWarning)));
    let _ = std::fs::remove_dir_all(&root);
}

fn priceless_config(root: &std::path::Path, provider: &Provider) -> LaunchConfig {
    let mut config = config(root, provider);
    config
        .profile
        .write_endpoint(&EndpointConfig { provider: "fixture".into(), model_id: "lios-fixture".into(), model_name: "LiOS fixture".into(), base_url: provider.base_url(), context_window: 200_000_000, max_tokens: 1_000 })
        .unwrap();
    config.api_key = Some(Secret::new("synthetic-not-a-secret"));
    config
}

fn argv(pid: u32) -> String {
    String::from_utf8(std::process::Command::new("ps").args(["-o", "args=", "-p", &pid.to_string()]).output().unwrap().stdout).unwrap()
}

#[test]
fn by_default_no_limit_is_set_and_the_engine_is_started_without_a_limit_flag() {
    if engine_path().is_none() {
        return;
    }
    let root = std::env::temp_dir().join(format!("lios-usage-cap-unset-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let provider = Provider::start().unwrap();
    let config = config(&root, &provider); // priced: $1.20 a call, so a default $3 stop would trip on the third
    let sessions = config.profile.sessions_dir();
    assert!(config.permissions.usage_caps().is_unset(), "nothing is set until a person or a signed policy sets it");
    let (process, events) = EngineProcess::start(config.clone()).unwrap();
    let line = argv(process.info().pid);
    assert!(!line.contains("--max-cost") && !line.contains("--warn-cost"), "no limit flag by default: {line}");
    let handle = process.handle();
    handle.open_session(&sessions, Some(&model()), None).unwrap();
    for question in ["one", "two", "three", "four"] {
        assert_eq!(handle.prompt(question, Duration::from_secs(60)).unwrap().status.as_deref(), Some("completed"), "{question}: unlimited as the engine is");
    }
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(process.shutdown(Duration::from_secs(15))));
    let seen = drain(&events);
    assert!(!seen.iter().any(|e| matches!(e, UiEvent::UsageWarning)), "{seen:?}");
    let _ = std::fs::remove_dir_all(&root);
}

/// A sign-in that reports no price (cost 0) cannot trip a dollar limit. The request limit is counted by the host from the engine's
/// own turn results; the engine has no per-chat request limit (`task.softRequestBudget` is per helper, default 200).
#[test]
fn the_request_limit_stops_a_priceless_chat_and_a_raise_carries_the_count_over_the_restart() {
    if engine_path().is_none() {
        return;
    }
    let root = std::env::temp_dir().join(format!("lios-usage-cap-req-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let provider = Provider::start().unwrap();
    let config = priceless_config(&root, &provider);
    let sessions = config.profile.sessions_dir();
    let trust = TrustStore::new(Vec::new());
    usage_caps::save_workspace(config.profile.root(), WORKSPACE, WorkspaceLevels { warn_cents: None, stop_cents: None, stop_requests: Some(3) }).unwrap();
    config.permissions.set_usage_caps(usage_caps::load(config.profile.root(), WORKSPACE, None, &trust).caps);
    let (process, events) = EngineProcess::start(config.clone()).unwrap();
    assert!(!argv(process.info().pid).contains("--max-cost"), "the request limit is the host's: no dollar flag");
    let handle = process.handle();
    let session = handle.open_session(&sessions, Some(&model()), None).unwrap();
    for question in ["one", "two", "three"] {
        assert_eq!(handle.prompt(question, Duration::from_secs(60)).unwrap().status.as_deref(), Some("completed"));
    }
    let stats = handle.session_stats().unwrap();
    assert_eq!((stats["cost"].as_f64(), stats["assistantMessages"].as_u64()), (Some(0.0), Some(3)), "no price, three requests: {stats}");
    let before = posts(&provider);
    let fourth = handle.prompt("four", Duration::from_secs(60)).unwrap();
    assert_eq!(fourth.status.as_deref(), Some("limit_requests"));
    assert_eq!(posts(&provider), before, "a refused prompt sends nothing to the model");
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(process.shutdown(Duration::from_secs(15))));
    let seen = drain(&events);
    assert_eq!(statuses(&seen), ["completed", "completed", "completed", "limit_requests"], "{seen:?}");
    let text = format!("{seen:?}");
    assert!(!text.contains("assistantMessages") && !text.contains("softRequestBudget"), "no engine words reach the window: {text}");

    // Raise: three more requests are allowed (3 -> 6), counted on top of the three already made.
    assert_eq!(usage_caps::raise_chat(config.profile.root(), WORKSPACE, &session.id, &trust).unwrap(), (None, Some(6)));
    config.permissions.set_usage_caps(usage_caps::load(config.profile.root(), WORKSPACE, Some(&session.id), &trust).caps);
    let (again, events) = EngineProcess::start(config.clone()).unwrap();
    let handle = again.handle();
    handle.open_session(&sessions, Some(&model()), Some(&session.id)).unwrap();
    assert_eq!(handle.session_stats().unwrap()["assistantMessages"].as_u64(), Some(3), "the reopened chat counts what it already used");
    for question in ["five", "six", "seven"] {
        assert_eq!(handle.prompt(question, Duration::from_secs(60)).unwrap().status.as_deref(), Some("completed"), "{question}");
    }
    assert_eq!(handle.prompt("eight", Duration::from_secs(60)).unwrap().status.as_deref(), Some("limit_requests"), "raised, not unlimited");
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(again.shutdown(Duration::from_secs(15))));
    let seen = drain(&events);
    assert_eq!(statuses(&seen), ["completed", "completed", "completed", "limit_requests"], "{seen:?}");
    let _ = std::fs::remove_dir_all(&root);
}

/// Closing the app and reopening the same chat (no raise): the host's count starts from what the chat already used, not from zero.
#[test]
fn a_resumed_chat_counts_the_requests_it_already_made_and_does_not_start_again_from_zero() {
    if engine_path().is_none() {
        return;
    }
    let root = std::env::temp_dir().join(format!("lios-usage-cap-resume-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let provider = Provider::start().unwrap();
    let config = priceless_config(&root, &provider);
    let sessions = config.profile.sessions_dir();
    let trust = TrustStore::new(Vec::new());
    usage_caps::save_workspace(config.profile.root(), WORKSPACE, WorkspaceLevels { warn_cents: None, stop_cents: None, stop_requests: Some(3) }).unwrap();
    config.permissions.set_usage_caps(usage_caps::load(config.profile.root(), WORKSPACE, None, &trust).caps);
    let (process, events) = EngineProcess::start(config.clone()).unwrap();
    let handle = process.handle();
    let session = handle.open_session(&sessions, Some(&model()), None).unwrap();
    for question in ["one", "two"] {
        assert_eq!(handle.prompt(question, Duration::from_secs(60)).unwrap().status.as_deref(), Some("completed"));
    }
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(process.shutdown(Duration::from_secs(15)))); // the app is closed
    drain(&events);

    // Reopened by a fresh engine with fresh host state.
    config.permissions.set_usage_caps(usage_caps::load(config.profile.root(), WORKSPACE, Some(&session.id), &trust).caps);
    let (again, events) = EngineProcess::start(config.clone()).unwrap();
    let handle = again.handle();
    handle.open_session(&sessions, Some(&model()), Some(&session.id)).unwrap();
    assert_eq!(handle.session_stats().unwrap()["assistantMessages"].as_u64(), Some(2));
    assert_eq!(handle.prompt("three", Duration::from_secs(60)).unwrap().status.as_deref(), Some("completed"), "the third request is within the limit");
    let before = posts(&provider);
    assert_eq!(handle.prompt("four", Duration::from_secs(60)).unwrap().status.as_deref(), Some("limit_requests"), "seeded with 2, not 0: a count from zero would allow two more");
    assert_eq!(posts(&provider), before, "a refused prompt sends nothing to the model");
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(again.shutdown(Duration::from_secs(15))));
    assert_eq!(statuses(&drain(&events)), ["completed", "limit_requests"]);
    let _ = std::fs::remove_dir_all(&root);
}

/// A signed policy's request ceiling holds against the raise logic and keeps stopping the chat afterwards.
#[test]
fn a_signed_request_ceiling_cannot_be_raised_and_the_chat_still_stops_at_it() {
    if engine_path().is_none() {
        return;
    }
    let root = std::env::temp_dir().join(format!("lios-usage-cap-ceiling-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let provider = Provider::start().unwrap();
    let config = priceless_config(&root, &provider);
    let sessions = config.profile.sessions_dir();
    let publisher = ed25519_dalek::SigningKey::from_bytes(&[7; 32]);
    let trust = TrustStore::new(vec![lios_engine::signing::TrustedKey { id: "limuria-1".into(), publisher: "Limuria".into(), public: publisher.verifying_key().to_bytes() }]);
    let policy = lios_engine::chat_policy::AdminPolicy { max_requests: Some(2), ..Default::default() };
    std::fs::write(config.profile.root().join(lios_engine::chat_policy::SIGNED_POLICY_FILE), lios_engine::chat_policy::sign_policy(&policy, &publisher, "limuria-1")).unwrap();
    usage_caps::save_workspace(config.profile.root(), WORKSPACE, WorkspaceLevels { warn_cents: None, stop_cents: None, stop_requests: Some(50) }).unwrap();
    let applied = usage_caps::load(config.profile.root(), WORKSPACE, None, &trust);
    assert_eq!(applied.caps.stop_requests, Some(2), "the person asked for 50; the signed ceiling is 2");
    config.permissions.set_usage_caps(applied.caps);
    let (process, _events) = EngineProcess::start(config.clone()).unwrap();
    let handle = process.handle();
    let session = handle.open_session(&sessions, Some(&model()), None).unwrap();
    for question in ["one", "two"] {
        assert_eq!(handle.prompt(question, Duration::from_secs(60)).unwrap().status.as_deref(), Some("completed"));
    }
    assert_eq!(handle.prompt("three", Duration::from_secs(60)).unwrap().status.as_deref(), Some("limit_requests"));
    let refused = usage_caps::raise_chat(config.profile.root(), WORKSPACE, &session.id, &trust).unwrap_err();
    assert!(refused.contains("administrator"), "{refused}");
    let after = usage_caps::load(config.profile.root(), WORKSPACE, Some(&session.id), &trust);
    assert_eq!((after.caps.stop_requests, after.can_raise), (Some(2), false), "nothing changed");
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(process.shutdown(Duration::from_secs(15))));
    let _ = std::fs::remove_dir_all(&root);
}

/// A turn that needs a second request (a tool step) is stopped as the second one starts, and says so as the limit.
#[test]
fn the_request_limit_stops_a_turn_that_is_already_running_at_its_next_request() {
    if engine_path().is_none() {
        return;
    }
    let root = std::env::temp_dir().join(format!("lios-usage-cap-mid-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let provider = Provider::start().unwrap();
    let config = priceless_config(&root, &provider);
    std::fs::write(config.profile.project_dir().join("hello.txt"), "hello\n").unwrap();
    config.permissions.set_usage_caps(UsageCaps { warn_cents: None, stop_cents: None, stop_requests: Some(1) });
    let sessions = config.profile.sessions_dir();
    let (process, events) = EngineProcess::start(config.clone()).unwrap();
    let handle = process.handle();
    handle.open_session(&sessions, Some(&model()), None).unwrap();
    let outcome = handle.prompt(r#"TOOLCALL:call:read {"path":"hello.txt"}"#, Duration::from_secs(60)).unwrap();
    assert_eq!(outcome.status.as_deref(), Some("limit_requests"), "the limit is one request; the answer to the tool step would be a second");
    // The stop is the host's abort right after the second turn starts; like the engine's own dollar stop ("requests already in flight
    // can finish past it") the second request can already be on its way (seen about one run in three under parallel load).
    assert!((1..=2).contains(&posts(&provider)), "at most the one request already in flight goes past the limit: {}", posts(&provider));
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(process.shutdown(Duration::from_secs(15))));
    let seen = drain(&events);
    assert_eq!(statuses(&seen), ["limit_requests"], "{seen:?}");
    let _ = std::fs::remove_dir_all(&root);
}

/// "Raise the limit for this chat" restarts the chat. What the restart does with work in flight: running work is stopped cleanly (the
/// engine exits normally, nothing is forced), a message that was still waiting in the queue is not sent, and the history stays.
#[test]
fn restarting_to_raise_keeps_the_history_stops_running_work_cleanly_and_drops_the_queue_without_sending_it() {
    if engine_path().is_none() {
        return;
    }
    let root = std::env::temp_dir().join(format!("lios-usage-cap-restart-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let provider = Provider::start().unwrap();
    let config = priceless_config(&root, &provider);
    let sessions = config.profile.sessions_dir();
    let (process, events) = EngineProcess::start(config.clone()).unwrap();
    let handle = process.handle();
    let session = handle.open_session(&sessions, Some(&model()), None).unwrap();
    assert_eq!(handle.prompt("KEEPME earlier question", Duration::from_secs(60)).unwrap().status.as_deref(), Some("completed"));
    // The first turn's own events are read past, so the next AssistantDelta is the slow turn's.
    loop {
        if matches!(events.recv_timeout(Duration::from_secs(30)).expect("no output"), UiEvent::SessionSettled) {
            break;
        }
    }
    let running = std::thread::spawn({
        let handle = handle.clone();
        move || handle.prompt("SLOWREPLY still working", Duration::from_secs(90))
    });
    loop {
        if matches!(events.recv_timeout(Duration::from_secs(30)).expect("no output"), UiEvent::AssistantDelta { .. }) {
            break;
        }
    }
    handle.follow_up("QUEUEDMARK never sent", &[]).unwrap();
    // The restart: the running engine is shut down (what `stop()` does before the same chat is reopened).
    drop(handle);
    let report = process.shutdown(Duration::from_secs(20));
    assert!(lios_testkit::shut_down_cleanly_report!(report), "running work is stopped cleanly, not killed");
    let _ = &report;
    let _ = running.join().unwrap();
    assert!(!provider.requests().iter().any(|r| r.method == "POST" && r.body.to_string().contains("QUEUEDMARK")), "the waiting message was not sent: {:?} / {:?}", provider.requests().iter().map(|r| format!("{} {}", r.method, r.path)).collect::<Vec<_>>(), report);

    let (again, _events) = EngineProcess::start(config.clone()).unwrap();
    let handle = again.handle();
    let resumed = handle.open_session(&sessions, Some(&model()), Some(&session.id)).unwrap();
    assert!(resumed.resumed);
    let history = handle.history().unwrap();
    assert!(history.iter().any(|e| e.role == "user" && e.text.contains("KEEPME")), "history kept: {history:?}");
    // The restart withdraws what was waiting (`abort_and_restore_queue`): it is neither sent nor left in the chat as an unanswered line.
    assert!(!history.iter().any(|e| e.text.contains("QUEUEDMARK")), "the withdrawn message is not in the chat: {history:?}");
    assert_eq!(handle.prompt("after the restart", Duration::from_secs(60)).unwrap().status.as_deref(), Some("completed"));
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(again.shutdown(Duration::from_secs(15))));
    let _ = std::fs::remove_dir_all(&root);
}

/// Shortening a long chat asks a model too, and hides the older answers from the engine's own figures. Closing and opening the chat must not give
/// back what they cost.
#[test]
fn a_shortened_chat_that_is_reopened_still_counts_every_request_it_made() {
    if engine_path().is_none() {
        return;
    }
    let root = std::env::temp_dir().join(format!("lios-usage-short-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let provider = Provider::start().unwrap();
    let config = priceless_config(&root, &provider);
    let sessions = config.profile.sessions_dir();
    let (process, events) = EngineProcess::start(config.clone()).unwrap();
    std::thread::spawn(move || while events.recv().is_some() {});
    let handle = process.handle();
    let session = handle.open_session(&sessions, Some(&model()), None).unwrap();
    for words in ["one", "two", "three"] {
        handle.prompt(&format!("{words} {}", "a long question ".repeat(8000)), Duration::from_secs(60)).unwrap();
    }
    handle.compact().unwrap();
    let asked = posts(&provider);
    let shown = handle.session_stats().unwrap()["assistantMessages"].as_u64().unwrap();
    eprintln!("the model was asked {asked} times; the engine's figures show {shown} answers");
    assert!(asked >= 4 && shown < asked as u64, "the chat was shortened, or this test proves nothing");
    drop(process);

    config.permissions.set_usage_caps(UsageCaps { warn_cents: None, stop_cents: None, stop_requests: Some(asked as u32) });
    let (process, events) = EngineProcess::start(config).unwrap();
    std::thread::spawn(move || while events.recv().is_some() {});
    let handle = process.handle();
    handle.open_session(&sessions, Some(&model()), Some(&session.id)).unwrap();
    assert_eq!(handle.prompt("one more", Duration::from_secs(60)).unwrap().status.as_deref(), Some("limit_requests"));
    assert_eq!(posts(&provider), asked, "nothing more was sent");
    drop(process);
    let _ = std::fs::remove_dir_all(&root);
}

/// A chat with a left branch that was shortened shows the same amount whichever way it is opened. A copy carries what the copied file says.
#[test]
fn a_chat_shows_the_same_amount_however_it_is_opened() {
    if engine_path().is_none() {
        return;
    }
    let root = std::env::temp_dir().join(format!("lios-usage-ways-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let provider = Provider::start().unwrap();
    let config = config(&root, &provider);
    let sessions = config.profile.sessions_dir();
    let start = || {
        let (process, events) = EngineProcess::start(config.clone()).unwrap();
        std::thread::spawn(move || while events.recv().is_some() {});
        process
    };
    let shows = |handle: &lios_engine::EngineHandle| {
        let stats = handle.session_stats().unwrap();
        ((stats["cost"].as_f64().unwrap() * 100.0).round() as u64, stats["requests"].as_u64().unwrap())
    };
    let file_of = |handle: &lios_engine::EngineHandle| handle.command("get_state", serde_json::json!({})).unwrap()["sessionFile"].as_str().unwrap().to_owned();
    let process = start();
    let handle = process.handle();
    let session = handle.open_session(&sessions, Some(&model()), None).unwrap();
    for words in ["one", "two", "three"] {
        handle.prompt(&format!("{words} {}", "a long question ".repeat(8000)), Duration::from_secs(60)).unwrap();
    }
    handle.compact().unwrap();
    let (live, first) = (shows(&handle), file_of(&handle));
    assert_eq!(live.1, posts(&provider) as u64, "every request is in the count");
    drop(handle);
    drop(process);

    // The first answer once more under another name: what going back and asking again leaves in the file.
    let text = std::fs::read_to_string(&first).unwrap();
    let mut lines: Vec<String> = text.lines().map(str::to_owned).collect();
    let at = lines.iter().position(|l| l.contains("\"role\":\"assistant\"")).unwrap();
    let mut left: serde_json::Value = serde_json::from_str(&lines[at]).unwrap();
    left["id"] = "leftleft".into();
    lines.insert(at, left.to_string());
    std::fs::write(&first, lines.join("\n") + "\n").unwrap();
    let whole = (live.0 + 120, live.1 + 1);

    let process = start();
    let handle = process.handle();
    handle.open_session(&sessions, Some(&model()), Some(&session.id)).unwrap();
    assert_eq!(shows(&handle), whole, "opened from the list");
    handle.command("new_session", serde_json::json!({})).unwrap();
    assert_eq!(shows(&handle), (0, 0), "a new chat");
    handle.command("switch_session", serde_json::json!({ "sessionPath": first })).unwrap();
    assert_eq!(shows(&handle), whole, "switched to by a command");
    handle.fork(None).unwrap();
    let (copied, copy) = (shows(&handle), file_of(&handle));
    assert_ne!(copy, first);
    handle.command("switch_session", serde_json::json!({ "sessionPath": first })).unwrap();
    assert_eq!(shows(&handle), whole, "back from the copy");
    handle.command("switch_session", serde_json::json!({ "sessionPath": copy })).unwrap();
    assert_eq!(shows(&handle), copied, "the copy, opened again");
    drop(handle);
    drop(process);
    let _ = std::fs::remove_dir_all(&root);
}

/// Pause AI with a message waiting: the engine takes the stop and goes on with the waiting message, a new request while the AI is paused.
#[test]
fn a_pause_does_not_send_the_message_that_was_waiting() {
    if engine_path().is_none() {
        return;
    }
    let root = std::env::temp_dir().join(format!("lios-pause-queue-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let provider = Provider::start().unwrap();
    let config = priceless_config(&root, &provider);
    let (sessions, permissions) = (config.profile.sessions_dir(), config.permissions.clone());
    let (process, events) = EngineProcess::start(config).unwrap();
    let handle = process.handle();
    handle.open_session(&sessions, Some(&model()), None).unwrap();
    let running = std::thread::spawn({
        let handle = handle.clone();
        move || handle.prompt("SLOWREPLY still working", Duration::from_secs(90))
    });
    while !matches!(events.recv_timeout(Duration::from_secs(30)).expect("no output"), UiEvent::AssistantDelta { .. }) {}
    handle.follow_up("QUEUEDMARK waits", &[]).unwrap();
    permissions.set_governance(lios_engine::govern::Governance { read_only: true, ..permissions.governance() });
    handle.stop_everything(lios_engine::REASON_PAUSED).unwrap();
    let _ = running.join();
    std::thread::sleep(Duration::from_secs(5));
    let sent = provider.requests().iter().any(|r| r.method == "POST" && r.body.to_string().contains("QUEUEDMARK"));
    drop(handle);
    process.shutdown(Duration::from_secs(20));
    let _ = std::fs::remove_dir_all(&root);
    assert!(!sent, "the AI was paused, and the waiting message went to the model after it");
}

/// A limit in dollars is for money that is billed (Quinn, 24 December 2026): what a subscription covers does not count towards it, and what is billed in the same chat does.
#[test]
fn what_a_subscription_covers_does_not_count_towards_the_limit_and_what_is_billed_does() {
    if engine_path().is_none() {
        return;
    }
    let root = std::env::temp_dir().join(format!("lios-usage-covered-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let provider = Provider::start().unwrap();
    let mut config = config(&root, &provider);
    let sessions = config.profile.sessions_dir();
    let caps = UsageCaps { warn_cents: Some(100), stop_cents: Some(200), stop_requests: None };
    let priced = |name: &str| {
        config.profile.write_endpoint_priced(&EndpointConfig { provider: name.into(), model_id: "lios-fixture".into(), model_name: "LiOS fixture".into(), base_url: provider.base_url(), context_window: 200_000_000, max_tokens: 1_000 }, Some((1000.0, 0.0))).unwrap();
    };

    // A service there is only a subscription for. The first answer tells the host so; the engine's own limit is left out from the next start on.
    priced("xai-oauth");
    config.model = Some(ModelRef { provider: "xai-oauth".into(), id: "lios-fixture".into() });
    let (process, events) = EngineProcess::start(config.clone()).expect("engine starts");
    let handle = process.handle();
    let session = handle.open_session(&sessions, config.model.as_ref(), None).expect("session opens");
    assert_eq!(handle.prompt("first", Duration::from_secs(60)).unwrap().status.as_deref(), Some("completed"));
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(process.shutdown(Duration::from_secs(15))));
    drain(&events);

    config.permissions.set_usage_caps(caps);
    let (process, events) = EngineProcess::start(config.clone()).expect("engine starts again");
    let handle = process.handle();
    handle.open_session(&sessions, config.model.as_ref(), Some(&session.id)).expect("the chat reopens");
    for question in ["second", "third", "fourth"] {
        assert_eq!(handle.prompt(question, Duration::from_secs(60)).unwrap().status.as_deref(), Some("completed"), "{question}: nothing of it is billed");
    }
    // What is covered is read from the chat's file, which the engine writes a moment after the answer; the window reads it when the page of the usage is opened.
    let four = |stats: &serde_json::Value| stats["coveredCost"].as_f64().is_some_and(|c| (c - 4.8).abs() < 0.01);
    let (mut stats, end) = (handle.session_stats().unwrap(), std::time::Instant::now() + Duration::from_secs(10));
    while !four(&stats) && std::time::Instant::now() < end {
        std::thread::sleep(Duration::from_millis(100));
        stats = handle.session_stats().unwrap();
    }
    assert_eq!(stats["cost"].as_f64(), Some(0.0), "{stats}");
    assert!(four(&stats), "four answers at a list price of $1.20: {stats}");
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(process.shutdown(Duration::from_secs(15))));
    let seen = drain(&events);
    assert!(!seen.iter().any(|e| matches!(e, UiEvent::UsageWarning)), "{seen:?}");
    assert_eq!(seen.iter().filter(|e| matches!(e, UiEvent::Notice { message } if message.contains("subscription covers this model"))).count(), 1, "said once: {seen:?}");

    // The same chat goes on with a model that is billed: the host alone warns at $1.00 and stops after $2.00.
    priced("fixture");
    config.model = Some(model());
    let (process, events) = EngineProcess::start(config.clone()).expect("engine starts with the billed model");
    let handle = process.handle();
    handle.open_session(&sessions, config.model.as_ref(), Some(&session.id)).expect("the chat reopens");
    for question in ["fifth", "sixth"] {
        assert_eq!(handle.prompt(question, Duration::from_secs(60)).unwrap().status.as_deref(), Some("completed"), "{question}");
    }
    let before = posts(&provider);
    let over = handle.prompt("seventh", Duration::from_secs(60));
    assert_eq!(posts(&provider), before, "nothing is sent past the limit: {over:?}");
    let stats = handle.session_stats().unwrap();
    assert!((stats["cost"].as_f64().unwrap() - 2.4).abs() < 0.01, "only the two billed answers: {stats}");
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(process.shutdown(Duration::from_secs(15))));
    assert_eq!(drain(&events).iter().filter(|e| matches!(e, UiEvent::UsageWarning)).count(), 1, "warned once");
    let _ = std::fs::remove_dir_all(&root);
}
