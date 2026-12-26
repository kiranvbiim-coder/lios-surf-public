//! The AI usage limit, in the orders the real engine cannot be made to produce on demand (scripted engine, `fake-engine --scenario cost`).
//!
//! A prompt the spend limit refuses must always end as the plain "limit", whoever refuses it: the host before it sends anything, or the
//! engine's own cap after the host did not foresee it. `usage_cap.rs` proves the numbers against the real engine; this file proves the order
//! of events (a host whose own tally lags the engine) and the shapes of the engine's refusal.

use std::{
    path::PathBuf,
    thread,
    time::{Duration, Instant},
};

use lios_engine::{
    EngineProcess, EventReceiver, LaunchConfig, ModelRef, Permissions, Profile, UiEvent,
    usage_caps::UsageCaps,
};

struct Scratch(PathBuf);

impl Scratch {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("lios-cap-order-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn log(&self) -> Vec<String> {
        std::fs::read_to_string(self.0.join("prompts.log")).unwrap_or_default().lines().map(str::to_owned).collect()
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// A scripted engine (a call costs $1.20) under the host's own stop levels, in dollars and in requests.
fn start(name: &str, host_stop_cents: Option<u32>, engine_args: &[&str]) -> (Scratch, EngineProcess, EventReceiver) {
    start_with(name, UsageCaps { warn_cents: None, stop_cents: host_stop_cents, stop_requests: None }, engine_args)
}

fn start_with(name: &str, caps: UsageCaps, engine_args: &[&str]) -> (Scratch, EngineProcess, EventReceiver) {
    start_scenario(name, "cost", caps, engine_args)
}

fn start_scenario(name: &str, scenario: &str, caps: UsageCaps, engine_args: &[&str]) -> (Scratch, EngineProcess, EventReceiver) {
    let scratch = Scratch::new(name);
    let permissions = Permissions::default();
    permissions.set_usage_caps(caps);
    let config = LaunchConfig {
        binary: PathBuf::from(env!("CARGO_BIN_EXE_fake-engine")),
        profile: Profile::create(&scratch.0.join("profile")).unwrap(),
        model: Some(ModelRef { provider: "fixture".into(), id: "lios-fixture".into() }),
        cwd: None,
        api_key: None,
        text_cap_bytes: 1024 * 1024,
        ready_timeout: Duration::from_secs(20),
        permissions,
    };
    let mut args: Vec<String> = ["--scenario", scenario, "--log"].map(str::to_owned).to_vec();
    args.push(scratch.0.join("prompts.log").to_string_lossy().into_owned());
    args.extend(engine_args.iter().map(|a| (*a).to_owned()));
    let (process, events) = EngineProcess::start_unverified(config, args).expect("scripted engine starts");
    (scratch, process, events)
}

fn statuses(events: &EventReceiver) -> Vec<String> {
    let mut seen = Vec::new();
    let deadline = Instant::now() + Duration::from_secs(20);
    loop {
        match events.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok(UiEvent::Closed) => break,
            Ok(UiEvent::PromptResult { status, .. }) => seen.push(status),
            Ok(_) => {}
            Err(error) => panic!("event stream stalled after {seen:?}: {error}"),
        }
    }
    seen
}

fn status_of(handle: &lios_engine::EngineHandle, message: &str) -> Option<String> {
    handle.prompt(message, Duration::from_secs(30)).expect("the prompt gets an answer").status
}

/// The host's own tally (what decides whether to send at all) is applied by the event pump, a different thread from the one the caller of
/// `prompt` waits on. When the pump is behind, the turn that just ended must still be in the tally by the time `prompt` returns.
#[test]
fn a_prompt_after_a_turn_the_event_pump_is_still_applying_is_stopped_by_the_host_and_never_sent() {
    // The host stops at $2.00; a call costs $1.20; the engine would refuse too, but it must not even be asked.
    let (scratch, process, events) = start("lag", Some(200), &["--cap", "2.0"]);
    let handle = process.handle();
    assert_eq!(status_of(&handle, "one").as_deref(), Some("completed"));
    // The second turn's frames reach the pump while it is busy elsewhere; it catches up after a moment.
    let hold = handle.hold_event_pump();
    let catch_up = thread::spawn(move || {
        thread::sleep(Duration::from_millis(400));
        drop(hold);
    });
    assert_eq!(status_of(&handle, "two").as_deref(), Some("completed"), "the second call starts below the limit");
    assert_eq!(status_of(&handle, "three").as_deref(), Some("limit"), "$2.40 is past $2.00: the chat stops, with the limit's word");
    catch_up.join().unwrap();
    drop(handle);
    assert!(process.shutdown(Duration::from_secs(10)).clean());
    assert_eq!(scratch.log(), ["ran", "ran"], "the refused prompt sent nothing to the engine");
    assert_eq!(statuses(&events), ["completed", "completed", "limit"]);
}

/// The request limit is counted by the host alone (the engine has none), so a tally that lags would let a request go to the model.
#[test]
fn a_request_past_the_request_limit_is_stopped_by_the_host_when_the_event_pump_lags_the_last_turn() {
    let (scratch, process, events) = start_with("lag-requests", UsageCaps { warn_cents: None, stop_cents: None, stop_requests: Some(2) }, &[]);
    let handle = process.handle();
    assert_eq!(status_of(&handle, "one").as_deref(), Some("completed"));
    let hold = handle.hold_event_pump();
    let catch_up = thread::spawn(move || {
        thread::sleep(Duration::from_millis(400));
        drop(hold);
    });
    assert_eq!(status_of(&handle, "two").as_deref(), Some("completed"));
    assert_eq!(status_of(&handle, "three").as_deref(), Some("limit_requests"));
    catch_up.join().unwrap();
    drop(handle);
    assert!(process.shutdown(Duration::from_secs(10)).clean());
    assert_eq!(scratch.log(), ["ran", "ran"], "nothing was sent to the model past the request limit");
    assert_eq!(statuses(&events), ["completed", "completed", "limit_requests"]);
}

/// The engine's own cap can refuse a prompt the host had no reason to stop (the host has no level here, or counts fewer dollars than the
/// engine does). That refusal is still the plain limit, in the answer to the caller and in what the window is shown.
#[test]
fn an_engine_refusal_the_host_did_not_foresee_still_ends_as_the_plain_limit() {
    let (scratch, process, events) = start("unforeseen", None, &["--cap", "2.0"]);
    let handle = process.handle();
    assert_eq!(status_of(&handle, "one").as_deref(), Some("completed"));
    assert_eq!(status_of(&handle, "two").as_deref(), Some("completed"));
    assert_eq!(status_of(&handle, "three").as_deref(), Some("limit"));
    drop(handle);
    assert!(process.shutdown(Duration::from_secs(10)).clean());
    assert_eq!(scratch.log(), ["ran", "ran", "refused"], "the engine did refuse it itself");
    assert_eq!(statuses(&events), ["completed", "completed", "limit"]);
}

/// A refusal in a shape this host has no type for cannot be decoded; it must still end as the limit when it talks about cost, and as a
/// plain error when it does not, for the caller exactly as for the window.
#[test]
fn a_refusal_in_a_shape_nobody_decodes_ends_as_the_limit_when_it_is_about_cost_and_as_an_error_when_it_is_not() {
    for (name, args, want) in [
        ("code", ["--code", "budget_exhausted", "--message", "Spending stopped: the session cost reached its cap"], "limit"),
        ("other", ["--code", "overloaded", "--message", "the model is overloaded"], "error"),
    ] {
        let mut engine_args = vec!["--cap", "1.0"];
        engine_args.extend(args);
        let (scratch, process, events) = start(name, None, &engine_args);
        let handle = process.handle();
        assert_eq!(status_of(&handle, "one").as_deref(), Some("completed"), "{name}");
        assert_eq!(status_of(&handle, "two").as_deref(), Some(want), "{name}");
        drop(handle);
        assert!(process.shutdown(Duration::from_secs(10)).clean(), "{name}");
        assert_eq!(scratch.log(), ["ran", "refused"], "{name}");
        assert_eq!(statuses(&events), ["completed", want], "{name}");
    }
}

/// When the pump does not apply a turn within the wait (here 300 ms instead of 5 s) the tallies are of unknown age. With a limit set the next
/// prompt is refused with the plain limit and never sent; once the pump catches up the chat works again.
#[test]
fn a_prompt_the_pump_never_applied_in_time_stops_the_next_one_when_a_limit_is_set_and_the_chat_resumes_once_it_catches_up() {
    // The limit is $5.00 and two calls cost $2.40: the figures, were they current, would allow a third.
    let (scratch, process, events) = start("unknown-limit", Some(500), &[]);
    let handle = process.handle();
    handle.set_apply_wait(Duration::from_millis(300));
    assert_eq!(status_of(&handle, "one").as_deref(), Some("completed"));
    let hold = handle.hold_event_pump();
    assert_eq!(status_of(&handle, "two").as_deref(), Some("completed"), "the turn itself ended well");
    assert_eq!(status_of(&handle, "three").as_deref(), Some("limit"), "its cost is unknown: the plain limit, not a request");
    drop(hold);
    let deadline = Instant::now() + Duration::from_secs(20);
    let resumed = loop {
        match status_of(&handle, "four").as_deref() {
            Some("completed") => break true,
            _ if Instant::now() > deadline => break false,
            _ => thread::sleep(Duration::from_millis(50)),
        }
    };
    assert!(resumed, "after the pump caught up the chat is not stopped for good");
    drop(handle);
    assert!(process.shutdown(Duration::from_secs(10)).clean());
    assert_eq!(scratch.log().iter().filter(|l| *l == "ran").count(), 3, "one, two and four reached the model; three did not");
    let seen = statuses(&events);
    assert_eq!(seen.iter().filter(|s| *s == "limit").count(), seen.len() - 3, "every refusal ended as the limit: {seen:?}");
}

/// The same lag with no limit set stops nothing: there is nothing to be past.
#[test]
fn a_prompt_the_pump_never_applied_in_time_does_not_stop_the_next_one_when_no_limit_is_set() {
    let (scratch, process, events) = start_with("unknown-no-limit", UsageCaps { warn_cents: None, stop_cents: None, stop_requests: None }, &[]);
    let handle = process.handle();
    handle.set_apply_wait(Duration::from_millis(300));
    let hold = handle.hold_event_pump();
    assert_eq!(status_of(&handle, "one").as_deref(), Some("completed"));
    assert_eq!(status_of(&handle, "two").as_deref(), Some("completed"));
    assert_eq!(status_of(&handle, "three").as_deref(), Some("completed"));
    drop(hold);
    drop(handle);
    assert!(process.shutdown(Duration::from_secs(10)).clean());
    assert_eq!(scratch.log(), ["ran", "ran", "ran"]);
    assert_eq!(statuses(&events), ["completed", "completed", "completed"]);
}

/// The dollar limit with a helper in the chat, the order where the helper finishes INSIDE the run the person started (the real engine does this
/// when the helper answers before the parent's own answer is done, by a few tens of milliseconds): parent 1.20 + helper 1.20 is past $2.00, the
/// engine refuses the request the helper's notice would send, and that run ends as the one plain limit, once, with the parent's answer already
/// shown. The next prompt is stopped by the host before anything is sent. This is what `helpers.rs` showed as a first prompt ending `limit`
/// instead of `completed` on a loaded computer: the host's words are right in both orders, only the engine's order varies.
#[test]
fn a_helper_that_finishes_inside_the_run_ends_that_run_as_the_limit_and_the_next_prompt_is_never_sent() {
    let (scratch, process, events) = start_scenario("helper-inside", "helper-run", UsageCaps { warn_cents: None, stop_cents: Some(200), stop_requests: None }, &["--order", "inside", "--cap", "2.0"]);
    let handle = process.handle();
    assert_eq!(status_of(&handle, "one").as_deref(), Some("limit"));
    assert_eq!(status_of(&handle, "two").as_deref(), Some("limit"), "$2.40 is past $2.00: stopped by the host, nothing sent");
    drop(handle);
    assert!(process.shutdown(Duration::from_secs(10)).clean());
    assert_eq!(scratch.log(), ["ran"], "only the first prompt reached the engine");
    assert_eq!(statuses(&events), ["limit", "limit"], "one result for each prompt, never an engine error");
}

/// The other order: the run ends `completed` first and the helper's $1.20 reaches the host in frames of their own afterwards. Once the helper's
/// card shows it finished the host has counted that money, so the next prompt is stopped by the host and never sent (the engine, which also
/// counts it, would have refused it too; here nothing reaches it).
#[test]
fn a_helper_that_finishes_after_the_run_is_counted_before_the_next_prompt_is_sent() {
    let (scratch, process, events) = start_scenario("helper-after", "helper-run", UsageCaps { warn_cents: None, stop_cents: Some(200), stop_requests: None }, &["--order", "after", "--cap", "2.0"]);
    let handle = process.handle();
    assert_eq!(status_of(&handle, "one").as_deref(), Some("completed"), "the run itself ended before the helper's money was known");
    let mut seen = Vec::new();
    let deadline = Instant::now() + Duration::from_secs(20);
    loop {
        let event = events.recv_timeout(deadline.saturating_duration_since(Instant::now())).expect("the helper's card shows it finished");
        let done = matches!(&event, UiEvent::Helpers { helpers } if helpers.iter().all(|h| !h.can_stop) && helpers.iter().any(|h| h.status == "done"));
        seen.push(event);
        if done {
            break;
        }
    }
    assert_eq!(status_of(&handle, "two").as_deref(), Some("limit"), "parent 1.20 + helper 1.20 is past $2.00");
    drop(handle);
    assert!(process.shutdown(Duration::from_secs(10)).clean());
    assert_eq!(scratch.log(), ["ran"], "the second prompt sent nothing to the engine");
    let mut results: Vec<String> = seen.iter().filter_map(|e| if let UiEvent::PromptResult { status, .. } = e { Some(status.clone()) } else { None }).collect();
    results.extend(statuses(&events));
    assert_eq!(results, ["completed", "limit"]);
}

/// A limit saved in Settings has to hold for the chat that is open now, not only for the next one: the host's own tallies (requests and
/// dollars) are checked before every message, so a change reaches a running chat from its next message on.
#[test]
fn a_limit_set_while_a_chat_is_open_stops_that_chat_from_its_next_message_and_clearing_it_lets_it_go_on() {
    let (scratch, process, events) = start_with("live-requests", UsageCaps::default(), &[]);
    let handle = process.handle();
    assert_eq!(status_of(&handle, "one").as_deref(), Some("completed"), "no limit is set yet");
    handle.set_usage_caps(UsageCaps { warn_cents: None, stop_cents: None, stop_requests: Some(1) });
    assert_eq!(status_of(&handle, "two").as_deref(), Some("limit_requests"), "one request is already used, so the chat stops");
    handle.set_usage_caps(UsageCaps::default());
    assert_eq!(status_of(&handle, "three").as_deref(), Some("completed"), "the limit was put back to none");
    drop(handle);
    assert!(process.shutdown(Duration::from_secs(10)).clean());
    assert_eq!(scratch.log(), ["ran", "ran"], "the stopped message sent nothing to the model");
    assert_eq!(statuses(&events), ["completed", "limit_requests", "completed"]);
}

#[test]
fn a_dollar_limit_set_while_a_chat_is_open_stops_that_chat_once_the_spend_so_far_reaches_it() {
    let (scratch, process, events) = start_with("live-dollars", UsageCaps::default(), &[]);
    let handle = process.handle();
    assert_eq!(status_of(&handle, "one").as_deref(), Some("completed"));
    // A call costs $1.20: a $1.00 stop is already passed.
    handle.set_usage_caps(UsageCaps { warn_cents: None, stop_cents: Some(100), stop_requests: None });
    assert_eq!(status_of(&handle, "two").as_deref(), Some("limit"));
    drop(handle);
    assert!(process.shutdown(Duration::from_secs(10)).clean());
    assert_eq!(scratch.log(), ["ran"]);
    assert_eq!(statuses(&events), ["completed", "limit"]);
}
