//! A shipping macOS build refuses to start the engine when the app carries no add-on, instead of letting the engine unpack
//! one into the person's folder (where macOS would warn). Runs only in a release build on macOS:
//! `cargo test --release -p lios-testkit --test natives_missing_release`.
#![cfg(all(target_os = "macos", not(debug_assertions)))]

use std::time::Duration;

use lios_engine::{EngineError, EngineProcess, LaunchConfig, Profile, host_target};

#[test]
fn no_bundled_add_on_means_no_engine_start() {
    lios_testkit::isolate_home();
    let repo = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    let engine = repo.join(".engine").join(host_target()).join("omp");
    if !engine.exists() {
        assert!(std::env::var_os("LIOS_SKIP_REAL_ENGINE").is_some(), "engine not staged");
        return;
    }
    let root = std::env::temp_dir().join(format!("lios-no-natives-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let profile = Profile::create(&root.join("profile")).unwrap();
    let config = LaunchConfig {
        binary: engine,
        profile,
        model: None,
        cwd: None,
        api_key: None,
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(20),
        permissions: Default::default(),
    };
    match EngineProcess::start(config) {
        Err(EngineError::Pin(text)) => assert!(text.contains("add-on is missing"), "{text}"),
        Err(other) => panic!("wrong refusal: {other}"),
        Ok(_) => panic!("the engine started without a bundled add-on"),
    }
    let _ = std::fs::remove_dir_all(&root);
}
