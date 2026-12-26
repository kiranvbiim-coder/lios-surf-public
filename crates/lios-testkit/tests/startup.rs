//! G1.1 negative cases: the host must refuse or survive each of these startups and never leave a process behind.

use std::{
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use lios_engine::{
    Dialog, DialogAnswer, EngineError, EngineProcess, LaunchConfig, ModelRef, Profile,
    RefusedDialog, UiEvent,
};

fn fake() -> PathBuf {
    PathBuf::from(env!("CARGO_BIN_EXE_fake-engine"))
}

struct Scratch(PathBuf);

impl Scratch {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("lios-startup-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn config(scratch: &Scratch, ready_timeout: Duration) -> LaunchConfig {
    LaunchConfig {
        binary: fake(),
        profile: Profile::create(&scratch.0.join("profile")).unwrap(),
        model: Some(ModelRef {
            provider: "fixture".into(),
            id: "lios-fixture".into(),
        }),
        cwd: None,
        api_key: None,
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout,
        permissions: careful(),
    }
}

fn args(scenario: &str, pidfile: &Path) -> Vec<String> {
    [
        "--scenario",
        scenario,
        "--pidfile",
        pidfile.to_str().unwrap(),
    ]
    .map(str::to_owned)
    .to_vec()
}

#[cfg(unix)]
fn alive(pid: i32) -> bool {
    unsafe { libc::kill(pid, 0) == 0 }
}

#[cfg(windows)]
fn alive(pid: i32) -> bool {
    let listing = std::process::Command::new("tasklist")
        .args(["/FI", &format!("PID eq {pid}"), "/NH", "/FO", "CSV"])
        .output()
        .expect("tasklist runs");
    String::from_utf8_lossy(&listing.stdout).contains(&format!("\"{pid}\""))
}

fn pid_of(pidfile: &Path) -> i32 {
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        if let Ok(text) = std::fs::read_to_string(pidfile)
            && let Ok(pid) = text.trim().parse()
        {
            return pid;
        }
        assert!(
            Instant::now() < deadline,
            "fake engine never recorded its pid"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// Waits briefly for a reaped group: kill and wait have completed, but the table entry can lag a tick.
fn assert_gone(pid: i32) {
    let deadline = Instant::now() + Duration::from_secs(3);
    while alive(pid) {
        assert!(
            Instant::now() < deadline,
            "engine process {pid} survived a failed startup"
        );
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn start_failing(scenario: &str, ready_timeout: Duration) -> EngineError {
    let scratch = Scratch::new(scenario);
    let pidfile = scratch.0.join("pid");
    let started =
        EngineProcess::start_unverified(config(&scratch, ready_timeout), args(scenario, &pidfile));
    let error = match started {
        Ok(_) => panic!("{scenario}: startup unexpectedly succeeded"),
        Err(error) => error,
    };
    assert_gone(pid_of(&pidfile));
    error
}

#[test]
fn an_engine_that_only_speaks_protocol_v1_is_rejected() {
    lios_testkit::isolate_home();
    let error = start_failing("v1-only", Duration::from_secs(10));
    assert!(
        matches!(error, EngineError::ProtocolVersion { negotiated: 1 }),
        "{error}"
    );
}

#[test]
fn malformed_startup_output_fails_startup() {
    lios_testkit::isolate_home();
    let error = start_failing("garbage", Duration::from_secs(10));
    assert!(
        matches!(
            error,
            EngineError::Startup {
                source: omp_rpc::Error::Protocol(_),
                ..
            }
        ),
        "{error}"
    );
}

#[test]
fn an_engine_that_exits_before_ready_fails_startup() {
    lios_testkit::isolate_home();
    let error = start_failing("eof", Duration::from_secs(10));
    assert!(matches!(error, EngineError::Startup { .. }), "{error}");
}

#[test]
fn an_engine_that_never_becomes_ready_times_out_and_is_reaped() {
    lios_testkit::isolate_home();
    let started = Instant::now();
    let error = start_failing("silent", Duration::from_millis(500));
    assert!(
        started.elapsed() < Duration::from_secs(8),
        "startup should give up near the ready timeout"
    );
    assert!(
        matches!(
            error,
            EngineError::Startup {
                source: omp_rpc::Error::Timeout { .. },
                ..
            }
        ),
        "{error}"
    );
}

/// The person pressed for another chat while this one's engine hangs before it is ready: it is ended at once, not after `ready_timeout`.
#[test]
fn a_start_nobody_wants_any_more_ends_an_engine_that_is_not_ready() {
    lios_testkit::isolate_home();
    let cancelled = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let press = std::sync::Arc::clone(&cancelled);
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(300));
        press.store(true, std::sync::atomic::Ordering::SeqCst);
    });
    let started = Instant::now();
    let scratch = Scratch::new("silent-unwanted");
    let pidfile = scratch.0.join("pid");
    assert!(EngineProcess::start_unverified_unless(config(&scratch, Duration::from_secs(60)), args("silent", &pidfile), &cancelled).is_err());
    assert!(started.elapsed() < Duration::from_secs(4), "{:?}", started.elapsed());
    assert_gone(pid_of(&pidfile));
}

#[test]
fn a_dialog_before_ready_is_cancelled_instead_of_deadlocking_startup() {
    lios_testkit::isolate_home();
    let scratch = Scratch::new("dialog-before");
    let pidfile = scratch.0.join("pid");
    let started = Instant::now();
    let (process, _events) = EngineProcess::start_unverified(
        config(&scratch, Duration::from_secs(10)),
        args("dialog-before-ready", &pidfile),
    )
    .unwrap();
    assert!(
        started.elapsed() < Duration::from_secs(5),
        "startup waited on a dialog nobody could answer"
    );
    assert_eq!(
        process.info().startup_refused,
        vec![RefusedDialog {
            method: "select".into(),
            id: "d1".into()
        }]
    );
    let report = process.shutdown(Duration::from_secs(5));
    assert!(
        report.clean(),
        "the fake exits 0 only if it received the cancel: {report:?}"
    );
}

#[test]
fn approvals_follow_the_project_policy_and_other_dialogs_reach_the_person() {
    lios_testkit::isolate_home();
    let scratch = Scratch::new("dialogs");
    let project = scratch.0.join("project");
    std::fs::create_dir_all(&project).unwrap();
    let root = project.canonicalize().unwrap();
    let mut launch = config(&scratch, Duration::from_secs(10));
    launch.cwd = Some(root.clone());
    launch.permissions.set_governance(launch.profile.governance()); // as the app does: the profile is where undo copies are kept
    launch.permissions.act_on_its_own(false);
    launch.permissions.set_shell_for_new_chats(true); // this scenario asks about a command and a write outside the project
    let args = ["--scenario", "dialogs", "--root", root.to_str().unwrap()]
        .map(str::to_owned)
        .to_vec();
    let (process, events) = EngineProcess::start_unverified(launch, args).unwrap();
    let handle = process.handle();
    let mut shown = Vec::new();
    let mut notices = Vec::new();
    // Answers in the order the person would give them; each dialog must arrive exactly once and in order.
    let answers: Vec<(&str, DialogAnswer)> = vec![
        // Asking before changes: every change asks, inside the project or out (no tool is judged by its path since R4).
        (
            "a1",
            DialogAnswer::Value {
                value: "Approve".into(),
            },
        ),
        (
            "a2",
            DialogAnswer::Value {
                value: "Deny".into(),
            },
        ),
        (
            "a3",
            DialogAnswer::Value {
                value: "Approve".into(),
            },
        ),
        ("c1", DialogAnswer::Confirm { confirmed: true }),
        ("i1", DialogAnswer::Cancel),
        ("s1", DialogAnswer::Value { value: "y".into() }),
        (
            "f1",
            DialogAnswer::Data {
                data: serde_json::json!({"color": "red"})
                    .as_object()
                    .unwrap()
                    .clone(),
            },
        ),
    ];
    let mut next = answers.iter();
    while shown.len() < answers.len() {
        match events
            .recv_timeout(Duration::from_secs(10))
            .expect("a dialog never reached the view")
        {
            UiEvent::Dialog { id, dialog } => {
                let (want, answer) = next.next().expect("more dialogs than expected");
                assert_eq!(
                    &id, want,
                    "dialogs must arrive in order"
                );
                match (&id[..1], &dialog) {
                    ("a", Dialog::Approval { tool, options, .. }) => {
                        assert!(["write", "bash"].contains(&tool.as_str()));
                        assert!(options.contains(&"Deny".to_owned()));
                    }
                    ("c", Dialog::Confirm { .. })
                    | ("s", Dialog::Select { .. })
                    | ("f", Dialog::Form { .. }) => {}
                    ("i", Dialog::Input { secret: true, .. }) => {}
                    other => panic!("unexpected dialog {other:?}"),
                }
                handle.answer_dialog(&id, answer.clone()).unwrap();
                shown.push(id);
            }
            UiEvent::Notice { message } => notices.push(message),
            _ => {}
        }
    }
    // The last request (an unsupported dialog type) is cancelled by the host with a notice.
    loop {
        match events
            .recv_timeout(Duration::from_secs(10))
            .expect("no notice for the unsupported dialog")
        {
            UiEvent::Notice { message } => {
                notices.push(message);
                break;
            }
            UiEvent::Dialog { id, .. } => panic!("unexpected dialog {id}"),
            _ => {}
        }
    }
    assert!(
        notices.iter().any(|n| n.contains("cannot show")),
        "{notices:?}"
    );
    drop(handle);
    let report = process.shutdown(Duration::from_secs(5));
    assert!(
        report.clean(),
        "the fake exits 0 only if every reply was exactly right: {report:?}"
    );
}

#[test]
fn an_engine_that_ignores_eof_is_terminated_and_reported_as_forced() {
    lios_testkit::isolate_home();
    let scratch = Scratch::new("ignores-eof");
    let pidfile = scratch.0.join("pid");
    let (process, events) = EngineProcess::start_unverified(
        config(&scratch, Duration::from_secs(10)),
        args("ignores-eof", &pidfile),
    )
    .unwrap();
    let pid = pid_of(&pidfile);
    let report = process.shutdown(Duration::from_millis(600));
    assert!(report.forced, "{report:?}");
    assert!(!report.clean());
    assert_gone(pid);
    // The event stream always ends with Closed, even after a forced stop.
    let last = events.iter().last();
    assert_eq!(last, Some(UiEvent::Closed));
}

/// An MCP server or a background program can outlive the engine with its pipes in hand; closing the chat must not wait for it.
#[cfg(unix)]
#[test]
fn a_program_that_outlives_the_engine_does_not_hold_up_the_close() {
    lios_testkit::isolate_home();
    for held in ["stderr", "stdout"] {
        let scratch = Scratch::new(&format!("holds-{held}"));
        let mut args = args("leaves-a-program", &scratch.0.join("pid"));
        args.extend(["--holds".to_owned(), held.to_owned()]);
        let (process, events) = EngineProcess::start_unverified(config(&scratch, Duration::from_secs(10)), args).unwrap();
        // The program is started before the fake waits for the end of its input; its last words show that it got there.
        let deadline = Instant::now() + Duration::from_secs(5);
        while !process.diagnostics().contains("last words") {
            assert!(Instant::now() < deadline, "{held}: the fake never got there");
            std::thread::sleep(Duration::from_millis(10));
        }
        std::thread::sleep(Duration::from_millis(200));
        let grace = Duration::from_secs(2);
        let started = Instant::now();
        let report = process.shutdown(grace);
        assert!(started.elapsed() < grace + Duration::from_secs(2), "{held}: closing took {:?}", started.elapsed());
        assert!(!report.forced && report.stderr_tail.contains("last words"), "{held}: {report:?}");
        assert_eq!(events.iter().last(), Some(UiEvent::Closed), "{held}: the window is told");
    }
}

#[test]
fn a_binary_that_is_not_the_pinned_release_is_never_launched() {
    lios_testkit::isolate_home();
    let scratch = Scratch::new("unpinned");
    let marker = scratch.0.join("was-launched");
    let imposter = scratch.0.join("omp");
    std::fs::write(
        &imposter,
        format!("#!/bin/sh\ntouch '{}'\nexit 0\n", marker.display()),
    )
    .unwrap();
    #[cfg(unix)]
    std::fs::set_permissions(
        &imposter,
        std::os::unix::fs::PermissionsExt::from_mode(0o700),
    )
    .unwrap();
    let mut launch = config(&scratch, Duration::from_secs(10));
    launch.binary = imposter;
    let error = EngineProcess::start(launch)
        .err()
        .expect("an unpinned binary must be refused");
    assert!(matches!(error, EngineError::Verification { .. }), "{error}");
    std::thread::sleep(Duration::from_millis(300));
    assert!(!marker.exists(), "the unpinned binary was executed");
}

/// These tests are about approvals reaching the person, so the careful mode is used (the app's default runs automatically).
fn careful() -> lios_engine::Permissions {
    let p = lios_engine::Permissions::default();
    p.set(lios_engine::PermissionMode::Project);
    p
}

/// Pause AI: the running turn is stopped first, whatever the helpers' list does.
#[test]
fn stopping_everything_stops_the_turn_even_when_the_helpers_cannot_be_listed() {
    lios_testkit::isolate_home();
    let scratch = Scratch::new("helpers-unanswered");
    let stopped = scratch.0.join("stopped");
    let args = ["--scenario", "helpers-unanswered", "--root", stopped.to_str().unwrap()].map(str::to_owned).to_vec();
    let (process, _events) = EngineProcess::start_unverified(config(&scratch, Duration::from_secs(10)), args).unwrap();
    let handle = process.handle();
    std::thread::spawn(move || handle.stop_everything(lios_engine::REASON_PAUSED));
    let end = Instant::now() + Duration::from_secs(3);
    while !stopped.exists() && Instant::now() < end {
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(stopped.exists(), "the turn went on while the list of helpers was awaited");
    drop(process);
}
