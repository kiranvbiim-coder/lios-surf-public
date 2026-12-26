//! A stop or a no that does not reach the engine: the person is told, and the engine does not go on. The stand-in engine closes its input, or never answers
//! a stop, and keeps running; the real one has never been seen to do either.
#![cfg(unix)]

use std::{
    path::PathBuf,
    time::{Duration, Instant},
};

use lios_engine::{DialogAnswer, EngineProcess, EventReceiver, LaunchConfig, ModelRef, PROGRAM_ENDED, PROGRAM_ENDED_AT_LIMIT, PermissionMode, Permissions, Profile, UiEvent, usage_caps::UsageCaps};

struct Case {
    dir: PathBuf,
    process: EngineProcess,
    events: EventReceiver,
}

impl Case {
    fn start(name: &str, permissions: Permissions, args: &[&str]) -> Self {
        lios_testkit::isolate_home();
        let dir = std::env::temp_dir().join(format!("lios-stop-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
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
        let beat = dir.join("beat").to_str().unwrap().to_owned();
        let args = args.iter().map(|a| (*a).to_owned()).chain(["--root".to_owned(), beat]).collect();
        let (process, events) = EngineProcess::start_unverified(config, args).unwrap();
        Self { dir, process, events }
    }

    fn beats(&self) -> u64 {
        std::fs::metadata(self.dir.join("beat")).map_or(0, |m| m.len())
    }

    fn wait_for_beats(&self) {
        let end = Instant::now() + Duration::from_secs(10);
        while self.beats() < 3 {
            assert!(Instant::now() < end, "the engine runs");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    /// What the person was told until the window heard that the AI had ended, or `within` was over.
    fn told(&self, words: &str, within: Duration) -> (usize, bool) {
        let end = Instant::now() + within;
        let mut told = 0;
        while let Some(left) = end.checked_duration_since(Instant::now()) {
            match self.events.recv_timeout(left) {
                Ok(UiEvent::Notice { message }) if message == words => told += 1,
                Ok(UiEvent::Closed) => return (told, true),
                _ => {}
            }
        }
        (told, false)
    }

    fn told_once_and_ended(self, words: &str, within: Duration) {
        assert_eq!(self.told(words, within), (1, true), "told once, and the window hears the end");
        let before = self.beats();
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(self.beats(), before, "the engine goes on");
        let report = self.process.shutdown(Duration::from_secs(5));
        assert!(!report.forced && report.elapsed < Duration::from_secs(3), "{report:?}");
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn paused() -> Permissions {
    let p = Permissions::default();
    p.set_governance(lios_engine::govern::Governance { read_only: true, ..p.governance() });
    p
}

#[test]
fn a_no_that_does_not_arrive_ends_the_engine() {
    Case::start("no", paused(), &["--scenario", "deaf", "--then", "question"]).told_once_and_ended(PROGRAM_ENDED, Duration::from_secs(10));
}

/// The person's own Deny: it goes the same way, and what became of it is said in the chat.
#[test]
fn a_deny_of_the_persons_that_does_not_arrive_ends_the_engine() {
    let p = Permissions::default();
    p.set(PermissionMode::AskAll);
    let case = Case::start("deny", p, &["--scenario", "deaf", "--then", "question"]);
    let end = Instant::now() + Duration::from_secs(10);
    let id = loop {
        assert!(Instant::now() < end, "the question never came");
        if let Ok(UiEvent::Dialog { id, .. }) = case.events.recv_timeout(Duration::from_millis(100)) {
            break id;
        }
    };
    // Whether this call already knows depends on which came first, the answer or the broken pipe; the person is told either way.
    let _ = case.process.handle().answer_dialog(&id, DialogAnswer::Value { value: "Deny".into() });
    case.told_once_and_ended(PROGRAM_ENDED, Duration::from_secs(10));
}

#[test]
fn a_limit_that_does_not_arrive_ends_the_engine() {
    let p = Permissions::default();
    p.set_usage_caps(UsageCaps { stop_requests: Some(1), ..Default::default() });
    Case::start("limit", p, &["--scenario", "deaf", "--then", "turn"]).told_once_and_ended(PROGRAM_ENDED_AT_LIMIT, Duration::from_secs(10));
}

#[test]
fn a_pause_that_does_not_arrive_ends_the_engine_also_one_that_does_not_want_to_end() {
    for extra in [&[][..], &["--stubborn", "yes"][..]] {
        let case = Case::start("pause", Permissions::default(), &[&["--scenario", "deaf"][..], extra].concat());
        case.wait_for_beats();
        assert!(case.process.handle().stop_everything(lios_engine::REASON_PAUSED).is_err());
        case.told_once_and_ended(PROGRAM_ENDED, Duration::from_secs(10));
    }
}

fn dollars(cents: u32) -> Permissions {
    let p = Permissions::default();
    p.set_usage_caps(UsageCaps { stop_cents: Some(cents), ..Default::default() });
    p
}

#[test]
fn a_dollar_limit_that_does_not_arrive_ends_the_engine() {
    Case::start("money", dollars(100), &["--scenario", "deaf", "--then", "money"]).told_once_and_ended(PROGRAM_ENDED_AT_LIMIT, Duration::from_secs(10));
}

#[test]
fn a_helper_over_the_limit_that_cannot_be_stopped_ends_the_engine() {
    Case::start("helper", dollars(100), &["--scenario", "deaf", "--then", "helper"]).told_once_and_ended(PROGRAM_ENDED_AT_LIMIT, Duration::from_secs(10));
}

/// The banner says "stopping" from the pause until the engine has ended, and an engine that hears but does not answer has ten seconds.
#[test]
fn a_pause_says_stopping_until_the_engine_that_does_not_answer_has_ended() {
    let case = Case::start("pause-unanswered", Permissions::default(), &["--scenario", "takes-no-stop"]);
    case.wait_for_beats();
    let asked = Instant::now();
    assert!(case.process.handle().stop_everything(lios_engine::REASON_PAUSED).is_err());
    assert!((Duration::from_secs(9)..Duration::from_secs(14)).contains(&asked.elapsed()), "{:?}", asked.elapsed());
    let (mut said, mut told) = (Vec::new(), 0);
    while let Ok(event) = case.events.recv_timeout(Duration::from_secs(3)) {
        match event {
            UiEvent::Stopping { on } => said.push(on),
            UiEvent::Notice { message } if message == PROGRAM_ENDED => {
                assert_eq!(said, [true], "still stopping when the engine is ended");
                told += 1;
            }
            _ => {}
        }
    }
    assert_eq!((said.first(), told), (Some(&true), 1), "{said:?}");
    let _ = std::fs::remove_dir_all(&case.dir);
}

/// A stop behind a long command of the person's own waits for it: that engine is not deaf.
#[test]
fn a_stop_behind_a_long_command_is_waited_for() {
    let case = Case::start("long", Permissions::default(), &["--scenario", "takes-no-stop", "--then", "stop"]);
    case.wait_for_beats();
    let handle = case.process.handle();
    std::thread::scope(|s| {
        let long = s.spawn(|| handle.compact());
        std::thread::sleep(Duration::from_millis(300));
        let asked = Instant::now();
        case.process.handle().stop_everything(lios_engine::REASON_PAUSED).ok();
        assert!(asked.elapsed() > Duration::from_secs(11), "{:?}", asked.elapsed());
        let _ = long.join();
    });
    let mut said = Vec::new();
    while let Ok(event) = case.events.recv_timeout(Duration::from_millis(500)) {
        assert!(!matches!(&event, UiEvent::Notice { message } if message == PROGRAM_ENDED), "it was ended");
        if let UiEvent::Stopping { on } = event { said.push(on) }
    }
    assert_eq!(said, [true, false]);
    let _ = std::fs::remove_dir_all(&case.dir);
}

/// Ten seconds: longer than any honest stop took, much shorter than the thirty it was.
#[test]
fn an_engine_that_never_takes_the_stop_is_ended() {
    let case = Case::start("takes-no-stop", Permissions::default(), &["--scenario", "takes-no-stop"]);
    case.wait_for_beats();
    let asked = Instant::now();
    assert!(case.process.handle().abort().is_err());
    assert!(asked.elapsed() < Duration::from_secs(13), "{:?}", asked.elapsed());
    case.told_once_and_ended(PROGRAM_ENDED, Duration::from_secs(5));
}

#[test]
fn an_engine_that_has_gone_by_itself_or_is_being_closed_is_no_failed_stop() {
    let case = Case::start("gone", Permissions::default(), &["--scenario", "deaf"]);
    case.wait_for_beats();
    let handle = case.process.handle();
    unsafe { libc::kill(case.process.info().pid as i32, libc::SIGKILL) };
    assert_eq!(case.told(PROGRAM_ENDED, Duration::from_secs(10)), (0, true));
    assert!(handle.abort().is_err());
    assert_eq!(case.told(PROGRAM_ENDED, Duration::from_millis(1500)), (0, false), "nothing is said afterwards either");
    drop(handle);
    case.process.shutdown(Duration::from_secs(5));
    let _ = std::fs::remove_dir_all(&case.dir);

    let case = Case::start("closing", Permissions::default(), &["--scenario", "takes-no-stop"]);
    case.wait_for_beats();
    let (events, dir) = (case.events, case.dir);
    let report = case.process.shutdown(Duration::from_secs(5));
    assert!(report.clean(), "{report:?}");
    while let Ok(event) = events.recv_timeout(Duration::from_millis(200)) {
        assert!(!matches!(&event, UiEvent::Notice { message } if message == PROGRAM_ENDED), "{event:?}");
    }
    let _ = std::fs::remove_dir_all(dir);
}
