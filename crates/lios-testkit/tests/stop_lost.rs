//! Second look at build 17: where a stop, an abort at a limit or a no is still lost. Each test here was seen RED on 1f2bbd1 (or says that it held).
#![cfg(unix)]

use std::{
    path::PathBuf,
    sync::mpsc,
    time::{Duration, Instant},
};

use lios_engine::{DialogAnswer, EngineProcess, EventReceiver, LaunchConfig, ModelRef, Permissions, Profile, UiEvent, usage_caps::UsageCaps};
use serde_json::{Value, json};

struct Case {
    dir: PathBuf,
    process: Option<EngineProcess>,
    events: EventReceiver,
}

impl Case {
    fn start(name: &str, permissions: Permissions, args: &[&str], says: &[Value]) -> Self {
        lios_testkit::isolate_home();
        let dir = std::env::temp_dir().join(format!("lios-lost-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("says"), says.iter().map(|v| format!("{v}\n")).collect::<String>()).unwrap();
        let config = LaunchConfig {
            binary: PathBuf::from(env!("CARGO_BIN_EXE_fake-engine")),
            profile: Profile::create(&dir.join("profile")).unwrap(),
            model: Some(ModelRef { provider: "fixture".into(), id: "lios-fixture".into() }),
            cwd: None,
            api_key: None,
            text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
            ready_timeout: Duration::from_secs(10),
            permissions,
        };
        let at = |n: &str| dir.join(n).to_str().unwrap().to_owned();
        let own = ["--scenario".into(), "second-look".into(), "--root".into(), at("beat"), "--log".into(), at("log"), "--send".into(), at("says")];
        let args = args.iter().map(|a| if *a == "CHILD" { at("child") } else { (*a).to_owned() }).chain(own).collect();
        let (process, events) = EngineProcess::start_unverified(config, args).unwrap();
        let case = Self { dir, process: Some(process), events };
        assert!(within(10, || case.got().len() >= 2), "the engine has started");
        case
    }

    fn process(&self) -> &EngineProcess {
        self.process.as_ref().unwrap()
    }

    fn got(&self) -> Vec<Value> {
        std::fs::read_to_string(self.dir.join("log")).unwrap_or_default().lines().filter_map(|l| serde_json::from_str(l).ok()).collect()
    }

    fn got_a(&self, kind: &str) -> bool {
        self.got().iter().any(|f| f["type"] == kind)
    }

    /// Whether the file still grows.
    fn alive(&self, file: &str) -> bool {
        let size = || std::fs::metadata(self.dir.join(file)).map_or(0, |m| m.len());
        let before = size();
        std::thread::sleep(Duration::from_millis(300));
        size() > before
    }

    fn event(&self, seconds: u64, is_it: impl Fn(&UiEvent) -> bool) -> Option<UiEvent> {
        let end = Instant::now() + Duration::from_secs(seconds);
        while let Some(left) = end.checked_duration_since(Instant::now()) {
            match self.events.recv_timeout(left) {
                Ok(event) if is_it(&event) => return Some(event),
                Ok(_) => {}
                Err(_) => return None,
            }
        }
        None
    }
}

/// Nothing of a red test stays behind: the group is ended by force first (a red test may hang its own shutdown).
impl Drop for Case {
    fn drop(&mut self) {
        if let Some(process) = &self.process {
            unsafe { libc::kill(-(process.info().pid as i32), libc::SIGKILL) };
        }
        self.process.take();
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn within(seconds: u64, is_so: impl Fn() -> bool) -> bool {
    let end = Instant::now() + Duration::from_secs(seconds);
    while Instant::now() < end {
        if is_so() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    false
}

fn asks(call: &str, options: &[&str]) -> Value {
    json!({"type": "extension_ui_request", "id": "a1", "method": "select", "title": "Allow tool: bash\nCommand: rm notes.txt", "options": options, "approval": true, "toolCallId": call})
}

fn asking_mode() -> Permissions {
    let p = Permissions::default();
    p.set(lios_engine::PermissionMode::AskAll);
    p
}

fn pause(p: &Permissions) {
    p.set_governance(lios_engine::govern::Governance { read_only: true, ..p.governance() });
}

fn helper(cost: f64) -> Value {
    json!({"type": "subagent_progress", "payload": {"index": 0, "agent": "task", "agentSource": "bundled", "task": "counter", "assignment": "do the work",
        "progress": {"id": "counter", "index": 0, "agent": "task", "status": "running", "requests": 1, "cost": cost, "durationMs": 280}}})
}

/// 1. Stop pressed while the message is still on its way to the engine: the stop finds an idle engine, the message goes out after it.
#[test]
fn a_stop_before_the_message_has_left_holds_it_back() {
    let case = Case::start("early", Permissions::default(), &["--slow", "get_available_commands"], &[]);
    let handle = case.process().handle();
    let sending = std::thread::spawn(move || handle.prompt("/plan my week", Duration::from_secs(8)).map(|o| o.status));
    assert!(within(5, || case.got_a("get_available_commands")), "the message is being looked at");
    case.process().handle().abort().expect("the stop is taken");
    let went_out = within(4, || case.got_a("prompt"));
    let kinds: Vec<_> = case.got().iter().map(|f| f["type"].as_str().unwrap_or_default().to_owned()).collect();
    assert!(!went_out, "the person pressed Stop, was told yes, and the message went out after it: {kinds:?}");
    let _ = sending.join();
}

/// 2. An engine that no longer reads, with the pipe full: closing waits for the writer's lock and never comes to ending the program.
#[test]
fn an_engine_that_reads_no_more_is_ended_when_the_chat_closes() {
    let mut case = Case::start("full", Permissions::default(), &["--reads-no-more", "yes"], &[]);
    let handle = case.process().handle();
    std::thread::spawn(move || handle.steer(&"x".repeat(1 << 20), &[]));
    std::thread::sleep(Duration::from_millis(500));
    let process = case.process.take().unwrap();
    let pid = process.info().pid;
    let (done, closed) = mpsc::channel();
    std::thread::spawn(move || done.send(process.shutdown(Duration::from_secs(2))));
    let report = closed.recv_timeout(Duration::from_secs(45));
    let alive = case.alive("beat");
    unsafe { libc::kill(-(pid as i32), libc::SIGKILL) };
    assert!(report.is_ok() && !alive, "a chat closed with 2 s of grace: after 45 s it is still closing, and the engine runs: {alive}");
}

/// 3. A helper goes over the limit within half a second after its frame before, then works on in silence.
#[test]
fn a_helper_over_the_limit_is_stopped_also_when_it_says_nothing_more() {
    let p = Permissions::default();
    p.set_usage_caps(UsageCaps { stop_cents: Some(100), ..Default::default() });
    let started = json!({"type": "subagent_lifecycle", "payload": {"id": "counter", "index": 0, "agent": "task", "agentSource": "bundled", "status": "started", "description": "do the work"}});
    let case = Case::start("helper", p, &[], &[started, helper(0.5), helper(5.0)]);
    assert!(case.event(5, |e| matches!(e, UiEvent::Helpers { helpers } if helpers[0].cost > 4.0)).is_some(), "its spending is known here");
    assert!(within(5, || case.got_a("cancel_subagent")), "five dollars against a limit of one, and nobody stops it");
}

/// 4. A step the window's yes was given for after the AI was paused, when the no is not spelled `Deny`.
#[test]
fn a_yes_after_the_pause_is_a_no_whatever_the_engine_calls_it() {
    let p = asking_mode();
    let case = Case::start("no-word", p.clone(), &[], &[asks("c1", &["Approve", "Reject"])]);
    assert!(case.event(5, |e| matches!(e, UiEvent::Dialog { .. })).is_some());
    pause(&p);
    let _ = case.process().handle().answer_dialog("a1", DialogAnswer::Value { value: "Approve".into() });
    assert!(within(5, || case.got_a("extension_ui_response")));
    let answer = case.got().into_iter().find(|f| f["type"] == "extension_ui_response").unwrap();
    assert_ne!(answer["value"], "Approve", "the AI is paused, and the step got its yes");
}

/// 4. The same with the other kind of yes.
#[test]
fn a_confirmed_yes_after_the_pause_is_a_no_too() {
    let p = asking_mode();
    let case = Case::start("confirmed", p.clone(), &[], &[asks("c1", &["Approve", "Deny"])]);
    assert!(case.event(5, |e| matches!(e, UiEvent::Dialog { .. })).is_some());
    pause(&p);
    // Refused with the card left standing, or sent on as a no: both are right, a yes is not.
    if case.process().handle().answer_dialog("a1", DialogAnswer::Confirm { confirmed: true }).is_ok() {
        assert!(within(5, || case.got_a("extension_ui_response")));
    }
    std::thread::sleep(Duration::from_millis(300));
    let answers: Vec<_> = case.got().into_iter().filter(|f| f["type"] == "extension_ui_response").collect();
    assert!(answers.iter().all(|a| a["cancelled"] == true), "{answers:?}");
}

/// 5. A question that cannot be read is not answered at all: the step waits for ever. Whatever its id is.
#[test]
fn a_question_that_cannot_be_read_gets_a_no() {
    for id in [json!("a1"), json!(7)] {
        let odd = json!({"type": "extension_ui_request", "id": id, "method": "select", "title": "Allow tool: bash", "options": "Approve", "approval": true});
        let case = Case::start("odd", Permissions::default(), &[], &[odd]);
        assert!(within(5, || case.got_a("extension_ui_response")), "before the start is over the same question is cancelled (launch.rs), afterwards nobody answers it");
        let answer = case.got().into_iter().find(|f| f["type"] == "extension_ui_response").unwrap();
        assert!(answer["cancelled"] == true && answer["id"] == id, "{answer}");
        assert!(case.event(5, |e| matches!(e, UiEvent::Notice { message } if message.contains("could not read"))).is_some(), "the person is told");
    }
}

// 6 (a question that says it is our add-on's) is build 20: its test and its cure are on helper/b20-seal.

/// 7. The thread that hears the engine falls over: no limit, no gate and no end any more, and the engine goes on.
#[test]
fn an_engine_nobody_hears_any_more_is_ended() {
    let p = Permissions::default();
    p.set_usage_caps(UsageCaps { stop_cents: Some(100), ..Default::default() });
    let dear = json!({"type": "turn_end", "toolResults": [], "message": {"role": "assistant", "content": [{"type": "text", "text": "ok"}],
        "api": "openai-completions", "provider": "fixture", "model": "lios-fixture",
        "usage": {"input": 1200, "output": 10, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 1210,
            "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 1e300}},
        "stopReason": "stop", "timestamp": 0}});
    let case = Case::start("fallen", p, &[], &[dear, helper(1.0), json!({"type": "turn_start"})]);
    let ended = case.event(8, |e| matches!(e, UiEvent::Closed)).is_some();
    assert!(ended || case.got_a("abort"), "nobody hears it: no stop was sent, the window was told nothing, the engine runs: {}", case.alive("beat"));
}

/// 8. The engine ends when it is told to; a program it started, in its own group, does not and is left.
#[test]
fn what_the_ended_engine_started_does_not_go_on() {
    let case = Case::start("child", Permissions::default(), &["--deaf-to", "abort", "--child", "CHILD"], &[]);
    assert!(within(5, || case.alive("child")));
    assert!(case.process().handle().abort().is_err(), "the stop is not taken, so the engine is ended");
    assert!(within(6, || !case.alive("beat")), "the engine has gone");
    std::thread::sleep(Duration::from_secs(3));
    assert!(!case.alive("child"), "what it started goes on, three seconds after \"its program was ended\"");
}

/// 9. The window's Stop asks first for the waiting messages back (App.tsx `stop`), and that way has no last resort: the engine has twice 30 s.
#[test]
fn the_stop_the_window_really_sends_ends_an_engine_that_does_not_take_it() {
    let case = Case::start("window-stop", Permissions::default(), &["--deaf-to", "abort"], &[]);
    let asked = Instant::now();
    assert!(case.process().handle().command_for_window("abort_and_restore_queue", json!({})).is_err());
    assert!(asked.elapsed() < Duration::from_secs(13));
    assert!(within(4, || !case.alive("beat")), "the first stop was not taken in ten seconds, and the engine goes on");
}

/// The kinds of command the engine got that this is about, in order.
fn order(case: &Case) -> Vec<String> {
    let kinds = ["abort", "prompt", "steer", "follow_up", "abort_and_prompt", "abort_and_restore_queue", "resume"];
    case.got().iter().filter_map(|f| f["type"].as_str()).filter(|k| kinds.contains(k)).map(str::to_owned).collect()
}

/// A message is through the last look but has not left when Stop comes: the stop is asked once more behind it. Whatever way the message takes, whichever stop
/// it is, and also when a turn nobody asked for starts meanwhile.
#[test]
fn a_stop_that_overtakes_a_message_is_asked_again_behind_it() {
    for way in ["prompt", "steer", "follow_up", "abort_and_prompt", "resume"] {
        for stop in ["abort", "abort_and_restore_queue"] {
            let case = Case::start(&format!("overtaken-{way}-{stop}"), Permissions::default(), &["--starts-at", stop], &[]);
            let held = case.process().handle().hold_messages();
            let handle = case.process().handle();
            let sending = std::thread::spawn(move || {
                let time = Duration::from_secs(3);
                match way {
                    "prompt" => drop(handle.prompt("go on", time)),
                    "steer" => drop(handle.steer("go on", &[])),
                    "follow_up" => drop(handle.follow_up("go on", &[])),
                    "resume" => drop(handle.command("resume", json!({}))),
                    _ => drop(handle.instead("go on")),
                }
            });
            std::thread::sleep(Duration::from_millis(300));
            let handle = case.process().handle();
            let stopping = std::thread::spawn(move || if stop == "abort" { handle.abort().is_ok() } else { handle.command_for_window(stop, json!({})).is_ok() });
            assert!(within(5, || case.got_a(stop)), "{way}, {stop}: the stop goes out at once");
            std::thread::sleep(Duration::from_millis(300));
            drop(held);
            assert!(stopping.join().unwrap(), "{way}, {stop}: taken");
            assert_eq!(order(&case), [stop, way, "abort"], "{way}, {stop}");
            let _ = sending.join();
        }
    }
}

/// A program the engine started does not outlive an engine that fell over by itself.
#[test]
fn what_a_fallen_engine_started_does_not_go_on() {
    let mut case = Case::start("fell", Permissions::default(), &["--falls-at", "get_available_commands", "--child", "CHILD"], &[]);
    assert!(within(5, || case.alive("child")));
    let _ = case.process().handle().available_commands();
    let _ = case.process.take().unwrap().shutdown(Duration::from_secs(2));
    assert!(!case.alive("child"), "it goes on without anybody");
}

/// LiOS is quit while an engine that answers nothing any more has a turn running: the time given for closing holds.
#[test]
fn closing_keeps_its_time_with_an_engine_that_answers_no_stop() {
    let mut case = Case::start("quit", Permissions::default(), &["--deaf-to", "abort"], &[]);
    let handle = case.process().handle();
    std::thread::spawn(move || handle.prompt("work", Duration::from_secs(20)));
    assert!(within(5, || case.got_a("prompt")));
    let began = Instant::now();
    let _ = case.process.take().unwrap().shutdown(Duration::from_millis(1500));
    assert!(began.elapsed() < Duration::from_secs(6), "{:?}", began.elapsed());
}

/// The thread that hears the engine falls over for a reason nobody thought of.
#[test]
fn when_the_app_loses_track_the_engine_is_ended_and_it_is_said() {
    let case = Case::start("lost-track", Permissions::default(), &["--starts-at", "get_available_commands"], &[]);
    case.process().handle().make_the_pump_fall();
    let _ = case.process().handle().available_commands();
    assert!(case.event(5, |e| matches!(e, UiEvent::Notice { message } if message.contains("could no longer follow"))).is_some(), "it is said");
    assert!(case.event(8, |e| matches!(e, UiEvent::Closed)).is_some(), "the window knows that it is over");
    assert!(within(4, || !case.alive("beat")), "the engine goes on");
}

/// The other stops of the window: one that is not taken ends the engine, too.
#[test]
fn every_stop_that_is_not_taken_ends_the_engine() {
    let all: [(&str, fn(&lios_engine::EngineHandle) -> bool); 3] = [
        ("abort_bash", |h| h.abort_command().is_err()),
        ("abort_retry", |h| h.abort_retry().is_err()),
        ("abort_and_deliver_queue", |h| h.command_for_window("abort_and_deliver_queue", json!({})).is_err()),
    ];
    for (name, stop) in all {
        let case = Case::start(&format!("stop-{name}"), Permissions::default(), &["--deaf-to", name], &[]);
        let asked = Instant::now();
        assert!(stop(&case.process().handle()), "{name}");
        assert!(asked.elapsed() < Duration::from_secs(13), "{name}: {:?}", asked.elapsed());
        assert!(within(4, || !case.alive("beat")), "{name}: the engine goes on");
    }
}

/// "Nothing is running" is an answer to the stop of a command, no deaf engine.
#[test]
fn a_command_that_had_ended_already_costs_nobody_the_chat() {
    let case = Case::start("says-no", Permissions::default(), &["--says-no", "abort_bash"], &[]);
    assert!(case.process().handle().abort_command().is_err());
    std::thread::sleep(Duration::from_secs(4));
    assert!(case.alive("beat"));
}

/// Two helpers over the limit, and only the first can be stopped: the person still hears that it was the limit.
#[test]
fn the_second_helper_over_the_limit_is_named_as_the_limit_too() {
    let p = Permissions::default();
    p.set_usage_caps(UsageCaps { stop_cents: Some(100), ..Default::default() });
    let of = |mut frame: Value, id: &str| {
        for at in ["/payload/id", "/payload/progress/id"] {
            if let Some(v) = frame.pointer_mut(at) { *v = json!(id); }
        }
        frame
    };
    let started = json!({"type": "subagent_lifecycle", "payload": {"id": "counter", "index": 0, "agent": "task", "agentSource": "bundled", "status": "started", "description": "do the work"}});
    let says = [started.clone(), of(started, "second"), helper(0.2), of(helper(0.2), "second"), of(helper(5.0), "second")];
    let case = Case::start("two-helpers", p, &["--takes-one", "cancel_subagent"], &says);
    let said = case.event(20, |e| matches!(e, UiEvent::Notice { message } if message.contains("its program was ended")));
    assert_eq!(said, Some(UiEvent::Notice { message: lios_engine::PROGRAM_ENDED_AT_LIMIT.to_owned() }));
}

/// An engine that goes by itself at the stop leaves nothing running either.
#[test]
fn what_an_engine_started_that_goes_at_the_stop_does_not_go_on() {
    let case = Case::start("goes-at-stop", Permissions::default(), &["--deaf-to", "abort", "--falls-at", "abort", "--child", "CHILD"], &[]);
    assert!(within(5, || case.alive("child")));
    let _ = case.process().handle().abort();
    assert!(within(5, || !case.alive("child")), "it goes on without anybody");
}
