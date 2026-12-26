//! How long a chat takes to start, measured the same way in two versions of this program (`scripts/forms/speed.sh`, build 17 against 16.1).
//! Ignored on its own: it needs the folders that script makes. LIOS_SPEED_HOME is taken as the person's home, LIOS_SPEED_PROJECT as the chat's folder.

mod common;

use std::path::PathBuf;
use std::time::{Duration, Instant};

use common::*;
use lios_engine::{EndpointConfig, EngineProcess, LaunchConfig, ModelRef, Permissions, Profile, Secret};
use lios_testkit::Provider;

#[test]
#[ignore = "needs prepared folders: scripts/forms/speed.sh"]
fn a_chat_starts() {
    let var = |name: &str| PathBuf::from(std::env::var_os(name).unwrap_or_else(|| panic!("{name} is not set")));
    let (home, project) = (var("LIOS_SPEED_HOME"), var("LIOS_SPEED_PROJECT"));
    let binary = engine().unwrap();
    // SAFETY: this test program runs this one test, and nothing else is running yet.
    unsafe { std::env::set_var("HOME", &home) };
    let root = std::env::temp_dir().join(format!("lios-speed-{}", std::process::id()));
    let profile = Profile::create(&root.join("profile")).unwrap();
    let provider = Provider::start().unwrap();
    profile.write_endpoint(&EndpointConfig { provider: "fixture".into(), model_id: "lios-fixture".into(), model_name: "fixture".into(),
        base_url: provider.base_url(), context_window: 200_000, max_tokens: 1_000 }).unwrap();
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let sessions = profile.sessions_dir().join("speed");
    std::fs::create_dir_all(&sessions).unwrap();
    let mut took = Vec::new();
    for _ in 0..5 {
        let begun = Instant::now();
        let (process, _events) = EngineProcess::start(LaunchConfig { binary: binary.clone(), profile: profile.clone(), cwd: Some(project.clone()), model: Some(model.clone()),
            api_key: Some(Secret::new("synthetic-not-a-secret")), text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES, ready_timeout: Duration::from_secs(90),
            permissions: Permissions::default() }).unwrap();
        process.handle().open_session(&sessions, Some(&model), None).unwrap();
        took.push(begun.elapsed().as_millis());
        process.shutdown(Duration::from_secs(20));
    }
    took.sort_unstable();
    println!("start_ms {}", took[took.len() / 2]);
    let _ = std::fs::remove_dir_all(root);
}
