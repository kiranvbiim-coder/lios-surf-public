//! Experiments for the gateway design (docs/design-notes/A): on the REAL engine, what happens to a module call that is
//! held for a long time (an approval card waits for a person)? Does the engine time out? Does it retry (a write would run
//! twice)? And does the engine itself ask the person about module tools when it is set to "Ask for all" (double approval)?
//!
//! Opt-in (slow, about 9 minutes): `LIOS_FINANCE_DIR=<lios-finance checkout with .venv> LIOS_HOLD_EXPERIMENT=1`.
//! It prints a table; it asserts only what the design relies on and records the rest.

use std::{path::PathBuf, time::{Duration, Instant}};

use lios_engine::{
    Dialog, DialogAnswer, EndpointConfig, EngineProcess, LaunchConfig, ModelRef, PermissionMode, Profile, UiEvent,
    host_target,
};
use lios_testkit::Provider;

fn engine() -> PathBuf {
    let name = if cfg!(windows) { "omp.exe" } else { "omp" };
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.engine").join(host_target()).join(name)
}

struct Outcome {
    secs: f64,
    is_error: Option<bool>,
    output: String,
    dialogs: Vec<String>,
}

#[test]
fn held_module_calls_on_the_real_engine() {
    let (Some(finance), Some(_)) = (std::env::var_os("LIOS_FINANCE_DIR"), std::env::var_os("LIOS_HOLD_EXPERIMENT")) else {
        eprintln!("hold experiment skipped on purpose (set LIOS_FINANCE_DIR and LIOS_HOLD_EXPERIMENT=1)");
        return;
    };
    let python = PathBuf::from(finance).join(".venv/bin/python");
    let root = std::env::temp_dir().join(format!("lios-hold-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let project = root.join("project");
    std::fs::create_dir_all(&project).unwrap();
    let project = project.canonicalize().unwrap();
    let log = root.join("hold.log");
    let provider = Provider::start().unwrap();
    let profile = Profile::create(&root.join("profile")).unwrap();
    profile.write_endpoint(&EndpointConfig {
        provider: "fixture".into(), model_id: "lios-fixture".into(), model_name: "fixture".into(),
        base_url: provider.base_url(), context_window: 200_000_000, max_tokens: 1_000,
    }).unwrap();
    let module_dir = root.join("modules/hold");
    std::fs::create_dir_all(&module_dir).unwrap();
    let server = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("fixtures/hold_server.py");
    std::fs::write(module_dir.join("module.json"), serde_json::json!({
        "schema": 1, "id": "hold", "name": "Hold", "version": "0.1.0", "publisher": "Test",
        "servers": [{"name": "s", "command": python.to_string_lossy(), "args": [server.to_string_lossy()],
                     "env": {"HOLD_LOG": log.to_string_lossy()}}],
    }).to_string()).unwrap();
    let sessions = profile.sessions_dir();
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let permissions = lios_engine::Permissions::default();
    let (process, events) = EngineProcess::start(LaunchConfig {
        binary: engine(), profile, cwd: Some(project), model: Some(model.clone()), api_key: Some(lios_engine::Secret::new("synthetic-not-a-secret")), text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60), permissions: permissions.clone(),
    }).unwrap();
    process.handle().open_session(&sessions, Some(&model), None).unwrap();

    let mut run = |seconds: u32, tag: &str, wait_for_tool: bool| -> Outcome {
        let prompt = format!(r#"TOOLCALL:call:mcp__hold_s_put {{"seconds":{seconds},"tag":"{tag}"}}"#);
        let handle = process.handle();
        let started = Instant::now();
        let worker = std::thread::spawn({
            let (handle, prompt) = (handle.clone(), prompt.clone());
            move || handle.prompt(&prompt, Duration::from_secs(900))
        });
        let mut out = Outcome { secs: 0.0, is_error: None, output: String::new(), dialogs: vec![] };
        loop {
            let event = events.recv_timeout(Duration::from_secs(900)).expect("the turn stalled");
            match event {
                UiEvent::Dialog { id, dialog } => {
                    out.dialogs.push(format!("{dialog:?}").chars().take(120).collect());
                    handle.answer_dialog(&id, DialogAnswer::Value { value: "Approve".into() }).unwrap();
                }
                UiEvent::ToolEnd { is_error, view, .. } => {
                    out.is_error = Some(is_error);
                    out.output = lios_testkit::step_text(&view).chars().take(160).collect();
                    out.secs = started.elapsed().as_secs_f64();
                }
                UiEvent::PromptResult { .. } => { let _ = worker.join(); return out; }
                _ => {}
            }
            let _ = wait_for_tool;
        }
    };
    let starts = |tag: &str| std::fs::read_to_string(&log).unwrap_or_default().lines().filter(|l| l.contains(&format!("start {tag}"))).count();

    // Wait for the server to connect (the first call of a fresh chat can meet "tool not found").
    let mut warm = run(1, "warm", false);
    for _ in 0..10 { if !warm.output.contains("not found") { break; } std::thread::sleep(Duration::from_secs(2)); warm = run(1, "warm", false); }
    eprintln!("RESULT warm: {:.1}s error={:?} out={}", warm.secs, warm.is_error, warm.output);

    permissions.set(PermissionMode::AskAll);
    let ask = run(1, "askall", false);
    eprintln!("RESULT ask-all mode: dialogs shown by the engine for a module tool = {:?}; error={:?} out={}", ask.dialogs, ask.is_error, ask.output);
    permissions.act_on_its_own(true);

    for (secs, tag) in [(20u32, "h20"), (70, "h70"), (130, "h130"), (310, "h310")] {
        let r = run(secs, tag, false);
        eprintln!("RESULT held {secs}s: returned after {:.1}s error={:?} server saw {} call(s) out={}", r.secs, r.is_error, starts(tag), r.output);
    }
    let _ = process.shutdown(Duration::from_secs(15));
    let _ = std::fs::remove_dir_all(root);
}
