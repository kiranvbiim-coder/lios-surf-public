//! Alone in its file: the shell's PATH is read once in a program's life.
#![cfg(unix)]

use std::{path::PathBuf, sync::{Arc, atomic::{AtomicBool, Ordering}, mpsc}, time::Duration};

use lios_engine::{EngineProcess, LaunchConfig, Permissions, Profile};

/// A line in the person's shell settings starts something that stays (`something &`). It holds the pipe, so the PATH is not read to the pipe's end.
#[test]
fn a_shell_that_leaves_something_running_does_not_hold_the_start_and_the_start_can_be_stopped() {
    lios_testkit::isolate_home();
    let dir = std::env::temp_dir().join(format!("lios-shell-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let shell = dir.join("sh");
    std::fs::write(&shell, "#!/bin/sh\nsleep 40 &\nprintf '__LIOS_PATH__%s__LIOS_END__' \"$PATH\"\n").unwrap();
    std::fs::set_permissions(&shell, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    unsafe { std::env::set_var("SHELL", &shell) };
    let config = LaunchConfig {
        binary: PathBuf::from(env!("CARGO_BIN_EXE_fake-engine")),
        profile: Profile::create(&dir.join("profile")).unwrap(),
        model: None,
        cwd: None,
        api_key: None,
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(10),
        permissions: Permissions::default(),
    };
    let stop = Arc::new(AtomicBool::new(false));
    let (done, over) = mpsc::channel();
    let cancelled = Arc::clone(&stop);
    std::thread::spawn(move || done.send(EngineProcess::start_unverified_unless(config, vec!["--scenario".into(), "v1-only".into()], &cancelled).is_ok()));
    std::thread::sleep(Duration::from_secs(1));
    stop.store(true, Ordering::SeqCst);
    let ended = over.recv_timeout(Duration::from_secs(10));
    let _ = std::fs::remove_dir_all(&dir);
    assert!(ended.is_ok(), "the start was stopped ten seconds ago and still waits");
}
