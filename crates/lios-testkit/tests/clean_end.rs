//! After the app is closed nothing of the engine lives on (docs/OPEN.md 17-21). REAL pinned engine.
//!
//! Not here: with no language model of its memory yet and a network that takes the question and never answers, the engine asks registry.npmjs.org for the
//! memory's runtime at its start and waits for that answer at its end, for ever. The app ends it by force: 1.5 s after a quit, 60 s behind a chat that was left.
#![cfg(unix)]

mod common;

use common::*;
use std::{path::Path, process::Command, time::Duration};

/// Every program that belongs to this home: started from it, or a child (however far down) of `root`.
fn programs(home: &Path, root: u32) -> Vec<(u32, u32, u32, String)> {
    let out = Command::new("ps").args(["-Awwo", "pid=,ppid=,pgid=,command="]).output().unwrap();
    let all: Vec<(u32, u32, u32, String)> = String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|l| {
            let mut w = l.split_whitespace();
            Some((w.next()?.parse().ok()?, w.next()?.parse().ok()?, w.next()?.parse().ok()?, w.collect::<Vec<_>>().join(" ")))
        })
        .collect();
    let mut mine = vec![root];
    loop {
        let more: Vec<u32> = all.iter().filter(|(pid, parent, ..)| mine.contains(parent) && !mine.contains(pid)).map(|p| p.0).collect();
        if more.is_empty() { break; }
        mine.extend(more);
    }
    let daemon = lios_testkit::daemon_pid(home);
    all.into_iter().filter(|(pid, ..)| mine.contains(pid) || Some(*pid) == daemon).collect()
}

/// One at a time: the helper stays while any engine is at work, also one of the test beside.
static ALONE: std::sync::Mutex<()> = std::sync::Mutex::new(());
fn alone() -> std::sync::MutexGuard<'static, ()> {
    ALONE.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn alive(pid: u32) -> bool {
    unsafe { libc::kill(pid as libc::pid_t, 0) == 0 }
}

/// The language model is there: the engine ends by itself, and when the app closes its helper goes as well (it stayed for more than 170 s, 24 Dec 2026).
#[test]
fn after_the_last_engine_the_helper_daemon_goes_too() {
    let _alone = alone();
    let home = lios_testkit::isolate_home().to_owned();
    let Some(w) = world("clean-end-warm", false, |_, _, _| {}) else { return };
    w.run("Hello", |d| panic!("no question here: {d:?}"));
    let engine = w.process.info().pid;
    let daemon = lios_testkit::daemon_pid(&home).expect("the engine has its helper");
    assert!(!lios_engine::let_daemon_go(&home) && alive(daemon), "not while an engine is at work");
    let report = w.process.shutdown(Duration::from_secs(15));
    assert!(!report.forced, "{report:?}");
    assert!(lios_engine::let_daemon_go(&home));
    let until = std::time::Instant::now() + Duration::from_secs(5);
    while alive(daemon) && std::time::Instant::now() < until {
        std::thread::sleep(Duration::from_millis(50));
    }
    let left = programs(&home, engine);
    assert!(!alive(daemon) && left.is_empty(), "{left:?}");
}

/// Starts another program every 20 ms, as a build or a test runner does; the second takes no hint to end. Both stop by themselves after some seconds, and so does all they started: a test that fails must not fill the computer.
const BREEDS: &str = "/bin/sh -c 'i=0; while [ $i -lt 400 ]; do /bin/sleep 19.7325 & /bin/sleep 0.02; i=$((i+1)); done'";
const BREEDS_ON: &str = "/bin/sh -c 'trap \"\" TERM HUP INT; i=0; while [ $i -lt 400 ]; do /bin/sleep 19.7326 & /bin/sleep 0.02; i=$((i+1)); done'";

const AS_THE_APP: &str = "LIOS_TEST_IS_THE_APP";

/// The app itself, in a process of its own so that it can be killed. Does nothing in an ordinary run.
#[test]
fn the_app_that_is_killed() {
    let Some(command) = std::env::var_os(AS_THE_APP).map(|c| c.into_string().unwrap()) else { return };
    let w = world("killed-app", true, |_, _, _| {}).expect("the engine");
    if !command.is_empty() {
        w.run(&format!("Please TOOLCALL:call:bash {}", serde_json::json!({ "command": command })), |_| lios_engine::DialogAnswer::Value { value: "Approve".into() });
    } else {
        w.run("Hello", |d| panic!("no question here: {d:?}"));
        println!("READY");
    }
    std::thread::sleep(Duration::from_secs(120));
}

/// The app is killed or falls over (`kill -9`: nothing of it can tidy up). Its engine has to see that and go, with the command the AI was running.
#[test]
fn a_killed_app_leaves_no_engine_and_no_running_command() {
    let _alone = alone();
    if engine().is_none() { return }
    // The full path: the engine has a `sleep` of its own, which is no program.
    let mut lived_on = Vec::new();
    for command in ["", "/bin/sleep 7321", "/bin/sh -c \"trap '' HUP TERM INT; /bin/sleep 7322\"", "/bin/sleep 7323 & /bin/sleep 7324", BREEDS, BREEDS_ON] {
        let mut app = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "the_app_that_is_killed", "--nocapture"])
            .env(AS_THE_APP, command)
            .stdout(std::process::Stdio::null())
            .spawn()
            .unwrap();
        let home = std::path::PathBuf::from(format!("/tmp/lh-{}", app.id()));
        let wanted = if command.is_empty() { "--mode rpc-ui" } else { "sleep " };
        let until = std::time::Instant::now() + Duration::from_secs(60);
        while !programs(&home, app.id()).iter().any(|p| p.3.contains(wanted) && p.0 != app.id()) {
            assert!(std::time::Instant::now() < until && app.try_wait().unwrap().is_none(), "{command:?}: it never came to that");
            std::thread::sleep(Duration::from_millis(100));
        }
        std::thread::sleep(Duration::from_secs(3));
        let daemon = lios_testkit::daemon_pid(&home);
        let family: Vec<_> = programs(&home, app.id()).into_iter().filter(|p| p.0 != app.id() && Some(p.0) != daemon).collect();
        app.kill().unwrap();
        app.wait().unwrap();
        let killed = std::time::Instant::now();
        let mut left = family.clone();
        while !left.is_empty() && killed.elapsed() < Duration::from_secs(20) {
            left.retain(|p| alive(p.0));
            std::thread::sleep(Duration::from_millis(100));
        }
        eprintln!("{command:?}: {} programs, {} left after {:?}: {left:?}", family.len(), left.len(), killed.elapsed());
        let _ = std::fs::remove_dir_all(&home);
        // Also those that were born after the look above.
        let now = Command::new("ps").args(["-Awwo", "pid=,command="]).output().unwrap();
        for line in String::from_utf8_lossy(&now.stdout).lines().filter(|l| l.trim_start().split_once(' ').is_some_and(|(_, c)| c.starts_with("/bin/sleep 732") || c.starts_with("/bin/sleep 19.732"))) {
            eprintln!("still there: {line}");
            left.push((line.split_whitespace().next().unwrap().parse().unwrap(), 0, 0, line.to_owned()));
        }
        for p in left.iter().map(|p| p.0).chain(daemon) { unsafe { libc::kill(p as libc::pid_t, libc::SIGKILL) }; }
        lived_on.extend(left.into_iter().map(|p| (command, p.3)));
    }
    assert!(lived_on.is_empty(), "{lived_on:?}");
}

/// The engine is ended by force while a command runs: the command goes with it, and a program of somebody else's with the same words stays.
#[test]
fn an_engine_ended_by_force_takes_the_running_command_with_it() {
    let _alone = alone();
    let home = lios_testkit::isolate_home().to_owned();
    let mut a_strangers = Command::new("/bin/sleep").arg("7331").spawn().unwrap();
    for by_drop in [true, false] {
        let Some(w) = world("forced", true, |_, _, _| {}) else { return };
        let engine = w.process.info().pid;
        let handle = w.process.handle();
        let asking = std::thread::spawn(move || handle.prompt("Please TOOLCALL:call:bash {\"command\":\"/bin/sleep 7331\"}", Duration::from_secs(60)));
        let until = std::time::Instant::now() + Duration::from_secs(40);
        let command = loop {
            while let Some(event) = w.events.try_recv() {
                if let lios_engine::UiEvent::Dialog { id, .. } = event {
                    w.process.handle().answer_dialog(&id, lios_engine::DialogAnswer::Value { value: "Approve".into() }).unwrap();
                }
            }
            if let Some(p) = programs(&home, engine).iter().find(|p| p.3 == "/bin/sleep 7331") { break p.0; }
            assert!(std::time::Instant::now() < until, "the command never ran");
            std::thread::sleep(Duration::from_millis(50));
        };
        let began = std::time::Instant::now();
        if by_drop { drop(w.process) } else { eprintln!("{:?}", w.process.shutdown(Duration::ZERO)) }
        eprintln!("by drop {by_drop}: {:?}", began.elapsed());
        std::thread::sleep(Duration::from_millis(300));
        assert!(!alive(engine) && !alive(command), "by drop {by_drop}: engine {} command {}", alive(engine), alive(command));
        let _ = asking.join().unwrap();
    }
    assert!(a_strangers.try_wait().unwrap().is_none(), "a program of the person's own is nobody's to end");
    a_strangers.kill().unwrap();
    a_strangers.wait().unwrap();
}
