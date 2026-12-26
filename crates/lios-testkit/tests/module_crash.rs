//! What the stock engine does when a module's server dies in the middle of a chat. Characterisation: this pins the
//! behaviour the host relies on (and would have to add to, if it were missing).

use std::{path::PathBuf, time::Duration};

use lios_engine::{
    EndpointConfig, EngineProcess, LaunchConfig, ModelRef, Profile, Secret, UiEvent, host_target,
};
use lios_testkit::Provider;

fn engine() -> PathBuf {
    let name = if cfg!(windows) { "omp.exe" } else { "omp" };
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../.engine")
        .join(host_target())
        .join(name);
    assert!(
        path.exists(),
        "no staged engine at {}; run `node scripts/stage-engine.mjs`",
        path.display()
    );
    path
}

fn turn(
    process: &EngineProcess,
    events: &lios_engine::EventReceiver,
    prompt: &str,
) -> (Option<bool>, String) {
    let handle = process.handle();
    let worker = std::thread::spawn({
        let (handle, prompt) = (handle.clone(), prompt.to_owned());
        move || handle.prompt(&prompt, Duration::from_secs(120))
    });
    let (mut is_error, mut output) = (None, String::new());
    loop {
        match events
            .recv_timeout(Duration::from_secs(90))
            .expect("the turn stalled")
        {
            UiEvent::ToolEnd {
                is_error: e,
                view,
                ..
            } => {
                is_error = Some(e);
                output = lios_testkit::step_text(&view);
            }
            UiEvent::PromptResult { .. } => {
                worker.join().unwrap().unwrap();
                return (is_error, output);
            }
            _ => {}
        }
    }
}

#[test]
fn a_module_server_that_dies_on_a_call_gives_a_clear_error_and_works_on_the_next_call() {
    let root = std::env::temp_dir().join(format!("lios-crash-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let project = root.join("project");
    std::fs::create_dir_all(&project).unwrap();
    let provider = Provider::start().unwrap();
    let profile = Profile::create(&root.join("profile")).unwrap();
    profile
        .write_endpoint(&EndpointConfig {
            provider: "fixture".into(),
            model_id: "lios-fixture".into(),
            model_name: "fixture".into(),
            base_url: provider.base_url(),
            context_window: 200_000_000,
            max_tokens: 1_000,
        })
        .unwrap();
    let marker = root.join("crashed.marker");
    let module = root.join("modules/flaky");
    std::fs::create_dir_all(&module).unwrap();
    std::fs::write(
        module.join("module.json"),
        serde_json::json!({
            "schema": 1, "id": "flaky", "name": "Flaky", "version": "1.0.0", "publisher": "P",
            "servers": [{"name": "s", "command": env!("CARGO_BIN_EXE_fake-mcp"), "args": ["crash-once", marker.to_string_lossy()]}],
        })
        .to_string(),
    )
    .unwrap();
    let sessions = profile.sessions_dir();
    let model = ModelRef {
        provider: "fixture".into(),
        id: "lios-fixture".into(),
    };
    let (process, events) = EngineProcess::start(LaunchConfig {
        binary: engine(),
        profile,
        cwd: Some(project),
        model: Some(model.clone()),
        api_key: Some(Secret::new("synthetic-not-a-secret")),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: {
            // A scripted module has no contract, so the host would ask about its calls; these tests are about the module.
            let p = lios_engine::Permissions::default();
            p.act_on_its_own(true);
            p
        },
    })
    .unwrap();
    process
        .handle()
        .open_session(&sessions, Some(&model), None)
        .unwrap();

    let call = r#"TOOLCALL:call:mcp__flaky_s_tool_0 {}"#;
    let (first_error, first) = turn(&process, &events, call);
    eprintln!("FIRST (server dies): is_error={first_error:?} output={first:?}");
    let (second_error, second) = turn(&process, &events, call);
    eprintln!("SECOND: is_error={second_error:?} output={second:?}");
    assert_eq!(
        first_error,
        Some(true),
        "a dead server must be an error, not a silent success: {first}"
    );
    assert_eq!(
        second_error,
        Some(false),
        "the next call must reach a working server: {second}"
    );
    assert!(second.contains("pong:tool_0"), "{second}");

    let _ = process.shutdown(Duration::from_secs(15));
    let _ = std::fs::remove_dir_all(root);
}
