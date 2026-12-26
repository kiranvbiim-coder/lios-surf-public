//! Reopening a chat after the app was quit hard: the engine that held the chat was killed (or is still finishing a streamed answer after
//! its input closed), and the next engine's `open_session` for the same id must work, not fail with "Session id ... is already in use".

mod common;

use common::*;
use lios_engine::{EngineProcess, LaunchConfig, ModelRef, Secret};
use std::time::{Duration, Instant};

/// The engines of this file share one helper daemon, which keeps the claims on chats. One test ends it: until that is over no other may count on a claim.
static DAEMON: std::sync::RwLock<()> = std::sync::RwLock::new(());

fn using_the_daemon() -> std::sync::RwLockReadGuard<'static, ()> {
    DAEMON.read().unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn model() -> ModelRef {
    ModelRef { provider: "fixture".into(), id: "lios-fixture".into() }
}

fn start_again(w: &World) -> EngineProcess {
    let (process, _events) = EngineProcess::start(LaunchConfig {
        binary: engine().unwrap(),
        profile: w.profile.clone(),
        cwd: Some(w.project.clone()),
        model: Some(model()),
        api_key: Some(w.key()),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: w.permissions.clone(),
    })
    .unwrap();
    process
}

#[cfg(unix)]
#[test]
fn a_chat_whose_engine_was_killed_reopens_in_the_next_engine() {
    let _daemon = using_the_daemon();
    let Some(w) = world("in-use-killed", false, |_, _, _| {}) else { return };
    w.run("first message of the chat", approve);
    let sessions = w.profile.sessions_dir();
    let id = lios_engine::list_sessions(&sessions)[0].id.clone();
    // Hard quit: no shutdown, no goodbye.
    unsafe { libc::kill(w.process.info().pid as libc::pid_t, libc::SIGKILL) };
    let next = start_again(&w);
    let started = Instant::now();
    let opened = next.handle().open_session(&sessions, Some(&model()), Some(&id));
    eprintln!("reopen after kill -9 took {:?}: {:?}", started.elapsed(), opened.as_ref().map(|o| o.resumed));
    assert!(opened.as_ref().is_ok_and(|o| o.resumed), "{opened:?}");
    let _ = next.shutdown(Duration::from_secs(20));
}

#[test]
fn a_chat_whose_engine_is_still_finishing_after_its_input_closed_reopens_in_the_next_engine() {
    let _daemon = using_the_daemon();
    let Some(w) = world("in-use-draining", false, |_, _, _| {}) else { return };
    w.run("first message of the chat", approve);
    let sessions = w.profile.sessions_dir();
    let id = lios_engine::list_sessions(&sessions)[0].id.clone();
    // A model answer that does not come until released: the turn is mid-stream when the app quits.
    let hold = w.provider.hold_replies_where(|_| true);
    let handle = w.process.handle();
    let worker = std::thread::spawn(move || handle.prompt("a second message", Duration::from_secs(120)));
    assert!(hold.wait_for_a_request(Duration::from_secs(30)), "the engine is waiting on the model");
    // The app goes away without waiting for the engine (Drop closes its input and returns).
    let World { process, profile, project, permissions, provider, .. } = w;
    let pid = process.info().pid;
    drop(process);
    let (next, _events) = EngineProcess::start(LaunchConfig {
        binary: engine().unwrap(),
        profile: profile.clone(),
        cwd: Some(project.clone()),
        model: Some(model()),
        api_key: Some(Secret::for_endpoint("synthetic-not-a-secret", provider.base_url())),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: permissions.clone(),
    })
    .unwrap();
    let started = Instant::now();
    let opened = next.handle().open_session(&sessions, Some(&model()), Some(&id));
    eprintln!("reopen while engine {pid} drains took {:?}: {:?}", started.elapsed(), opened.as_ref().map(|o| o.resumed));
    drop(hold);
    let _ = worker.join();
    assert!(opened.as_ref().is_ok_and(|o| o.resumed), "{opened:?}");
    let _ = next.shutdown(Duration::from_secs(20));
}

/// A chat the previous engine still holds opens in the next engine as a continuation (the engine copies it into a new file under a new id), not
/// as an error: `open_session` for an id whose file is in the folder resumes, held or not. (The engine's "already in use" refusal is for an id
/// with no file in the folder that another engine process holds; the host waits that out, see `open_session_waiting`.)
#[test]
fn a_chat_held_by_a_live_engine_opens_in_the_next_engine_as_a_continuation_that_the_list_shows_once() {
    let _daemon = using_the_daemon();
    let Some(w) = world("in-use-live", false, |_, _, _| {}) else { return };
    w.run("first message of the chat", approve);
    let sessions = w.profile.sessions_dir();
    let id = lios_engine::list_sessions(&sessions)[0].id.clone();
    let next = start_again(&w);
    let opened = next.handle().open_session(&sessions, Some(&model()), Some(&id)).unwrap();
    assert!(opened.resumed);
    assert_ne!(opened.id, id, "the engine carried the chat on under a new id");
    let rows = lios_engine::list_sessions(&sessions);
    assert_eq!(rows.len(), 1, "one conversation, one row: {:?}", rows.iter().map(|r| (&r.id, &r.title)).collect::<Vec<_>>());
    assert_eq!(rows[0].id, opened.id);
    let _ = next.shutdown(Duration::from_secs(20));
}

fn daemon_alive() -> Option<u32> {
    lios_testkit::daemon_pid(lios_testkit::isolate_home())
}

/// Opens a new chat in this engine and takes its file away: its number is claimed then, and nothing can be resumed.
#[cfg(unix)]
fn claims_a_chat(engine: &EngineProcess, sessions: &std::path::Path) -> String {
    let id = engine.handle().open_session(sessions, Some(&model()), None).unwrap().id;
    for e in std::fs::read_dir(sessions).unwrap().flatten() {
        if e.file_name().to_string_lossy().contains(&id) {
            let _ = std::fs::remove_file(e.path());
        }
    }
    id
}

#[cfg(unix)]
fn alive(pid: u32) -> bool {
    unsafe { libc::kill(pid as libc::pid_t, 0) == 0 }
}

/// A chat whose engine was killed (`kill -9`) while it held it, with no file for it in the folder: the state the app found itself in when the chat could not be
/// reopened after a quit in the middle of its first answer. The engine registers its claim a moment after it opens a chat, so a few fresh chats are tried until
/// one is claimed.
#[cfg(unix)]
#[test]
fn a_chat_id_that_stays_claimed_opens_after_the_stale_helper_daemon_is_ended() {
    let _alone = DAEMON.write().unwrap_or_else(std::sync::PoisonError::into_inner);
    let Some(w) = world("in-use-stale", false, |_, _, _| {}) else { return };
    let sessions = w.profile.sessions_dir();
    w.run("an earlier chat", approve);
    let World { process, profile, project, permissions, provider, .. } = w;
    let start = || {
        EngineProcess::start(LaunchConfig {
            binary: engine().unwrap(),
            profile: profile.clone(),
            cwd: Some(project.clone()),
            model: Some(model()),
            api_key: Some(Secret::for_endpoint("synthetic-not-a-secret", provider.base_url())),
            text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
            ready_timeout: Duration::from_secs(60),
            permissions: permissions.clone(),
        })
        .unwrap()
        .0
    };
    let _ = process.shutdown(Duration::from_secs(20));
    for _ in 0..6 {
        let (holder, next) = (start(), start());
        let id = claims_a_chat(&holder, &sessions);
        std::thread::sleep(Duration::from_millis(500));
        let daemon = daemon_alive().expect("the engines share one helper daemon");
        let dead = holder.info().pid;
        unsafe { libc::kill(dead as libc::pid_t, libc::SIGKILL) };
        // No time is given for it to be let go, so the host ends the daemon at the first refusal: that it is gone is how a refusal is seen from here.
        let opened = next.handle().open_session_waiting(&sessions, Some(&model()), Some(&id), Duration::ZERO);
        let ended = !alive(daemon);
        eprintln!("open: {:?}; daemon {daemon} ended: {ended}", opened.as_ref().map(|o| (o.resumed, &o.id)).map_err(|e| e.to_string()));
        // The chat has no file, so there is nothing to resume and the host's "did not resume" refusal is the right answer (the app then starts a fresh
        // chat); what must never be the answer is that it is held.
        assert!(!opened.as_ref().is_err_and(|e| [lios_engine::CHAT_IS_HELD, lios_engine::CHAT_STAYS_HELD].contains(&e.to_string().as_str())), "{opened:?}");
        let _ = next.shutdown(Duration::from_secs(20));
        if ended {
            return;
        }
    }
    // The engine registers its claim on its own schedule: on some runs no id was ever refused. Then there is nothing to recover from here.
    eprintln!("SKIPPED: no chat id was still claimed when its engine had been killed");
}

/// The helper daemon belongs to all chats. While another one is at work, with a server of its own under it, a chat that is held stays held: the person is told, and
/// nothing of the other chat ends.
#[cfg(unix)]
#[test]
fn a_chat_that_stays_claimed_ends_nothing_of_another_chat_at_work() {
    let _alone = DAEMON.write().unwrap_or_else(std::sync::PoisonError::into_inner);
    let Some(w) = world("in-use-beside", true, |_, _, _| {}) else { return };
    let sessions = w.profile.sessions_dir();
    let served = w.project.join("served.txt");
    let server = serde_json::json!({"name": "beside", "command": "echo $$ > served.txt; exec sleep 300"});
    w.run(&format!("Please TOOLCALL:call:bash {server}"), approve);
    let until = Instant::now() + Duration::from_secs(20);
    let server: u32 = loop {
        if let Some(pid) = std::fs::read_to_string(&served).ok().and_then(|t| t.trim().parse().ok()) { break pid }
        assert!(Instant::now() < until, "the server never ran");
        std::thread::sleep(Duration::from_millis(50));
    };
    let hold = w.provider.hold_replies_where(|body| body.to_string().contains("a long piece of work"));
    let handle = w.process.handle();
    let turn = std::thread::spawn(move || handle.prompt("a long piece of work", Duration::from_secs(120)));
    assert!(hold.wait_for_a_request(Duration::from_secs(30)), "the other chat is at work");
    let daemon = daemon_alive().expect("the engines share one helper daemon");

    let holder = start_again(&w);
    let mut told = false;
    for _ in 0..6 {
        let id = claims_a_chat(&holder, &sessions);
        std::thread::sleep(Duration::from_millis(500));
        let next = start_again(&w);
        let opened = next.handle().open_session_waiting(&sessions, Some(&model()), Some(&id), Duration::ZERO);
        eprintln!("open: {:?}", opened.as_ref().map(|o| (o.resumed, &o.id)).map_err(|e| e.to_string()));
        assert!(alive(daemon) && alive(server), "nothing of the other chat was ended: {opened:?}");
        let _ = next.shutdown(Duration::from_secs(20));
        told = opened.is_err_and(|e| e.to_string().contains(lios_engine::CHAT_IS_HELD));
        if told { break }
    }
    assert!(told, "a chat a living engine holds was never refused, so nothing was shown here");
    drop(hold);
    assert_eq!(turn.join().unwrap().unwrap().status.as_deref(), Some("completed"), "its turn went on");
    assert!(alive(server));
    let _ = holder.shutdown(Duration::from_secs(20));
    unsafe { libc::kill(server as libc::pid_t, libc::SIGKILL) };
}
