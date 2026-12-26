//! The engine's native add-on ships inside the app, and the engine runs from it without unpacking anything.
//! (macOS shows "Apple could not verify it is free of malware" for an add-on the engine unpacks into a person's folder.)
//! Needs the staged engine and add-on: `node scripts/stage-engine.mjs`. Works in a debug and a `--release` test build.

#[cfg(unix)]
mod common;

use std::{
    path::{Path, PathBuf},
    time::Duration,
};

use lios_engine::{
    EndpointConfig, EngineProcess, LaunchConfig, ModelRef, Profile, Secret, host_target, natives,
};
use lios_testkit::Provider;

fn copy_dir(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for entry in std::fs::read_dir(from).unwrap().flatten() {
        let target = to.join(entry.file_name());
        if entry.file_type().unwrap().is_dir() {
            copy_dir(&entry.path(), &target);
        } else {
            std::fs::copy(entry.path(), target).unwrap();
        }
    }
}

fn set_writable(path: &Path, writable: bool) {
    let mut may = std::fs::metadata(path).unwrap().permissions();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        may.set_mode(if writable { may.mode() | 0o200 } else { may.mode() & !0o222 });
    }
    #[cfg(windows)]
    may.set_readonly(!writable);
    std::fs::set_permissions(path, may).unwrap();
    if path.is_dir() {
        for entry in std::fs::read_dir(path).unwrap().flatten() {
            set_writable(&entry.path(), writable);
        }
    }
}

fn walk(dir: &Path, found: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        if entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            walk(&path, found);
        } else {
            found.push(path);
        }
    }
}

#[test]
fn the_engine_runs_from_the_bundled_add_on_and_unpacks_nothing() {
    let repo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    let engine = repo.join(".engine").join(host_target()).join(format!("omp{}", std::env::consts::EXE_SUFFIX));
    let staged = repo.join(".engine").join(host_target()).join("natives");
    if engine.exists() && !staged.exists() && natives::NativesPin::for_host().is_none() {
        eprintln!("the add-on of {} is not pinned: there the engine unpacks its own", host_target());
        return;
    }
    if !engine.exists() || !staged.exists() {
        assert!(
            std::env::var_os("LIOS_SKIP_REAL_ENGINE").is_some(),
            "engine or add-on not staged under {}; run `node scripts/stage-engine.mjs`",
            repo.join(".engine").display()
        );
        return;
    }
    let root = std::env::temp_dir().join(format!("lios-bundled-natives-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    // What the app bundle holds: a copy of the staged folder that nobody can write to.
    let bundled = root.join("App.app/Contents/Resources/natives");
    copy_dir(&staged, &bundled);
    let pin = natives::NativesPin::for_host().expect("the host's add-on is pinned");
    let addon = pin.file_in(&bundled);
    assert!(addon.is_file(), "{}", addon.display());
    let before = {
        let mut files = Vec::new();
        walk(&bundled, &mut files);
        files.sort();
        let stamp = std::fs::metadata(&addon).unwrap();
        (files, stamp.len(), stamp.modified().unwrap())
    };
    set_writable(&bundled, false);
    natives::register(bundled.clone());

    let provider = Provider::start().unwrap();
    let profile = Profile::create(&root.join("profile")).unwrap();
    assert_eq!(profile.natives_dir(), bundled, "the host points the engine at the bundled add-on");
    assert!(
        profile.overrides().iter().any(|(k, v)| k == "PI_NATIVES_DIR" && Path::new(v) == bundled),
        "PI_NATIVES_DIR is the bundled folder"
    );
    assert!(!root.join("profile/natives").exists(), "creating the profile makes no natives folder");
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
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let sessions = profile.sessions_dir();
    let config = LaunchConfig {
        binary: engine.clone(),
        profile,
        model: Some(model.clone()),
        cwd: None,
        api_key: Some(Secret::new("synthetic-not-a-secret")),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: Default::default(),
    };
    // A read-only add-on folder: if the engine looked anywhere else it would have to unpack, and unpacking into
    // this folder fails, so a working engine proves it used the add-on that was already there.
    let (process, _events) = EngineProcess::start(config.clone()).expect("the engine starts from the bundled add-on");
    let handle = process.handle();
    handle.open_session(&sessions, Some(&model), None).expect("session opens");
    let outcome = handle.prompt("Please say hello.", Duration::from_secs(60)).expect("a turn completes");
    assert_eq!(outcome.status.as_deref(), Some("completed"));
    drop(handle);
    let report = process.shutdown(Duration::from_secs(15));
    assert!(lios_testkit::shut_down_cleanly_report!(report), "{report:?}");

    assert!(!root.join("profile/natives").exists(), "the engine unpacked nothing into the profile");
    let mut anywhere = Vec::new();
    walk(&root.join("profile"), &mut anywhere);
    assert!(
        !anywhere.iter().any(|p| p.extension().is_some_and(|e| e == "node")),
        "no add-on file in the profile: {anywhere:?}"
    );
    let after = {
        let mut files = Vec::new();
        walk(&bundled, &mut files);
        files.sort();
        let stamp = std::fs::metadata(&addon).unwrap();
        (files, stamp.len(), stamp.modified().unwrap())
    };
    assert_eq!(before, after, "the bundled folder is exactly as it was");

    // Another program takes it away, or changes it: it is put back, said once, and closed to others again.
    for taken in [true, false] {
        set_writable(&bundled, true);
        if taken {
            std::fs::remove_dir_all(bundled.join(&pin.version)).unwrap();
            std::fs::create_dir_all(bundled.join("99.0.0")).unwrap();
        } else {
            std::fs::write(&addon, "not ours").unwrap();
        }
        let (process, events) = EngineProcess::start(config.clone()).expect("the engine starts all the same");
        let mut said = 0;
        while let Ok(event) = events.recv_timeout(Duration::from_secs(2)) {
            said += usize::from(matches!(event, lios_engine::UiEvent::Notice { message } if message == natives::PUT_BACK));
        }
        assert_eq!(said, 1);
        process.shutdown(Duration::from_secs(15));
        assert_eq!(std::fs::metadata(&addon).unwrap().len(), before.1);
        assert!(std::fs::metadata(&addon).unwrap().permissions().readonly());
        assert!(std::fs::read_dir(&bundled).unwrap().flatten().all(|e| !e.file_name().to_string_lossy().starts_with(".new-")), "nothing of the work is left");
    }
    set_writable(&bundled, true);
    let _ = std::fs::remove_dir_all(&root);
}

/// What happened to an installed app: a second OMP with our folder clears out every version but its own.
#[cfg(unix)]
#[test]
fn a_foreign_omp_in_the_same_folder_cannot_take_our_add_on_away() {
    let Some(pin) = lios_engine::natives::NativesPin::for_host() else { return };
    let dir = std::env::temp_dir().join(format!("lios-foreign-{}", std::process::id()));
    let dir = dir.as_path();
    let ours = pin.file_in(dir);
    std::fs::create_dir_all(ours.parent().unwrap()).unwrap();
    std::fs::write(&ours, "ours").unwrap();
    lios_engine::natives::protect(dir);
    assert!(std::fs::remove_dir_all(dir.join(&pin.version)).is_err());
    assert_eq!(std::fs::read_to_string(&ours).unwrap(), "ours");
    std::fs::create_dir_all(dir.join("99.0.0")).expect("the other one still finds room for its own");
    set_writable(&dir.join(&pin.version), true);
    let _ = std::fs::remove_dir_all(dir);
}

/// A real `open` of a real app, from a command of the AI: the app writes down what it was handed.
#[cfg(target_os = "macos")]
#[test]
fn what_the_ai_opens_is_not_handed_this_apps_settings() {
    let Some(w) = common::world("open-clean", false, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let app = w.outside.join("Told.app/Contents/MacOS");
    std::fs::create_dir_all(&app).unwrap();
    std::fs::write(app.parent().unwrap().join("Info.plist"), "<?xml version=\"1.0\"?><plist version=\"1.0\"><dict><key>CFBundleExecutable</key><string>told</string><key>CFBundleIdentifier</key><string>test.lios.told</string><key>LSUIElement</key><true/></dict></plist>").unwrap();
    let (exe, said) = (app.join("told"), w.outside.join("said.txt"));
    std::fs::write(&exe, format!("#!/bin/sh\nenv > '{}'\n", said.display())).unwrap();
    std::fs::set_permissions(&exe, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    w.run(&format!("Please TOOLCALL:bash:open -n -W '{}'", w.outside.join("Told.app").display()), common::approve);
    let env = std::fs::read_to_string(&said).expect("the app was opened");
    let ours: Vec<&str> = env.lines().filter_map(|l| l.split_once('=')).map(|(name, _)| name).filter(|n| ["PI_CONFIG_DIR", "PI_CODING_AGENT_DIR", "PI_NATIVES_DIR", "PI_AUTO_QA", "PI_SHELL_PREFIX", "OTEL_SDK_DISABLED", "LIOS_MODEL_API_KEY"].contains(n)).collect();
    assert!(ours.is_empty(), "handed on: {ours:?}");
    w.finish();
}

/// The key of a person's own endpoint is for the endpoint alone (FIX 17-31).
#[cfg(target_os = "macos")]
#[test]
fn a_command_of_the_ai_cannot_read_the_endpoints_key() {
    let Some(w) = common::world("key-hidden", false, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let said = w.outside.join("said.txt");
    w.run(&format!("Please TOOLCALL:bash:env > '{}'", said.display()), common::approve);
    let env = std::fs::read_to_string(&said).expect("the command ran");
    let seen: Vec<&str> = env.lines().filter(|l| l.contains("synthetic-not-a-secret")).filter_map(|l| l.split('=').next()).collect();
    assert!(seen.is_empty(), "the key stands in {seen:?}");
    w.finish();
}

/// The engine shortens long output of commands it knows. What stands in front of a command must not switch that off: it would cost the person money.
#[cfg(target_os = "macos")]
#[test]
fn long_output_is_shortened_as_before() {
    let Some(w) = common::world("short-output", false, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let repo = w.outside.join("repo");
    std::fs::create_dir_all(&repo).unwrap();
    for n in 0..120 {
        std::fs::write(repo.join(format!("a-new-file-with-a-long-name-{n}.txt")), "x").unwrap();
    }
    let turn = w.run(&format!("Please TOOLCALL:bash:git init -q '{0}'; cd '{0}' && git status", repo.display()), common::approve);
    let shown = |turn: &common::Turn| turn.events.iter().find_map(|e| match e { lios_engine::UiEvent::ToolEnd { view, .. } => Some(lios_testkit::step_text(view)), _ => None }).unwrap_or_default();
    let joined = shown(&turn);
    let turn = w.run(&format!("Please TOOLCALL:bash:git -C '{}' status", repo.display()), common::approve);
    for text in [joined, shown(&turn)] {
        assert!(text.contains("untracked 120") && text.len() < 2500, "{} letters: {}", text.len(), text.chars().take(200).collect::<String>());
    }
    w.finish();
}

/// The engine itself needs the key while it runs. Whether a command can look into the engine for it is measured here, not promised: see SECURITY.md.
#[cfg(unix)]
#[test]
#[ignore = "a measurement; red means the key can be read out of the running engine"]
fn a_command_cannot_look_into_the_engine_for_the_key() {
    let Some(w) = common::world("key-inside", false, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let said = w.outside.join("said.txt");
    let look = format!("p=$$; while [ \"$p\" -gt 1 ]; do ps eww -o command= -p $p; cat /proc/$p/environ 2>/dev/null | tr '\\0' ' '; p=$(ps -o ppid= -p $p | tr -d ' '); done > '{}' 2>&1", said.display());
    w.run(&format!("Please TOOLCALL:bash:{look}"), common::approve);
    let seen = std::fs::read_to_string(&said).expect("the command ran");
    assert!(seen.len() > 40, "it looked at the programs above it: {seen}");
    assert!(!seen.contains("synthetic-not-a-secret"), "the key was read out of the engine");
    w.finish();
}
