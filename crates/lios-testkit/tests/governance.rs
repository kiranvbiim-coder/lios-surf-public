//! Host governance on the REAL engine (see also module_hold.rs) (docs/design-notes/A): on the REAL engine, what happens to a module call that is
//! held for a long time (an approval card waits for a person)? Does the engine time out? Does it retry (a write would run
//! twice)? And does the engine itself ask the person about module tools when it is set to "Ask for all" (double approval)?
//!
//! Opt-in (slow, about 9 minutes): `LIOS_FINANCE_DIR=<lios-finance checkout with .venv> LIOS_HOLD_EXPERIMENT=1`.
//! It prints a table; it asserts only what the design relies on and records the rest.

use std::{path::PathBuf, time::Duration};

use lios_engine::file_change::Undone;
use lios_engine::{
    Dialog, DialogAnswer, EndpointConfig, EngineProcess, LaunchConfig, ModelRef, Profile, UiEvent,
    host_target,
};
use lios_testkit::Provider;

fn engine() -> PathBuf {
    let name = if cfg!(windows) { "omp.exe" } else { "omp" };
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.engine").join(host_target()).join(name)
}


fn drive(process: &EngineProcess, events: &lios_engine::EventReceiver, tag: &str, answer: Option<&str>) -> (Vec<Dialog>, Vec<String>, Option<bool>, String) {
    let handle = process.handle();
    let prompt = format!(r#"TOOLCALL:call:mcp__gov_s_put {{"seconds":0,"tag":"{tag}"}}"#);
    let worker = std::thread::spawn({ let handle = handle.clone(); move || handle.prompt(&prompt, Duration::from_secs(120)) });
    let (mut dialogs, mut changed, mut error) = (vec![], vec![], None);
    let mut step = String::new();
    loop {
        match events.recv_timeout(Duration::from_secs(120)).expect("the turn stalled") {
            UiEvent::Dialog { id, dialog } => {
                dialogs.push(dialog);
                handle.answer_dialog(&id, DialogAnswer::Value { value: answer.unwrap_or("Deny").into() }).unwrap();
            }
            UiEvent::Changed { text, .. } => changed.push(text),
            UiEvent::ToolEnd { is_error, id, .. } => { error = Some(is_error); step = id; }
            UiEvent::PromptResult { .. } => { let _ = worker.join(); return (dialogs, changed, error, step); }
            _ => {}
        }
    }
}

#[test]
fn the_host_decides_every_suite_change_on_the_real_engine() {
    let Some(finance) = std::env::var_os("LIOS_FINANCE_DIR") else {
        eprintln!("skipped on purpose (set LIOS_FINANCE_DIR to a lios-finance checkout with .venv)");
        return;
    };
    let python = PathBuf::from(finance).join(".venv/bin/python");
    let root = std::env::temp_dir().join(format!("lios-gov-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let project = root.join("project");
    std::fs::create_dir_all(&project).unwrap();
    let project = project.canonicalize().unwrap();
    let log = root.join("gov.log");
    let provider = Provider::start().unwrap();
    let profile = Profile::create(&root.join("profile")).unwrap();
    profile.write_endpoint(&EndpointConfig {
        provider: "fixture".into(), model_id: "lios-fixture".into(), model_name: "fixture".into(),
        base_url: provider.base_url(), context_window: 200_000_000, max_tokens: 1_000,
    }).unwrap();
    let module_dir = profile.modules_dir().join("gov");
    std::fs::create_dir_all(&module_dir).unwrap();
    let server = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("fixtures/hold_server.py");
    std::fs::write(module_dir.join("module.json"), serde_json::json!({
        "schema": 1, "id": "gov", "name": "Ledger", "version": "0.1.0", "publisher": "Test",
        "servers": [{"name": "s", "command": python.to_string_lossy(), "args": [server.to_string_lossy()],
                     "env": {"HOLD_LOG": log.to_string_lossy()}}],
        "permissions": {"files": "module-data"},
        "tools": {"put": {"access": "write", "reach": "local", "confirm": "Change {tag} in the ledger", "undo": {"restore": "data"}}},
    }).to_string()).unwrap();
    let data = profile.module_data_dir("gov");
    std::fs::create_dir_all(&data).unwrap();
    std::fs::write(data.join("ledger.txt"), "before").unwrap();
    let base = profile.governance();
    let owner = base.profile.clone().unwrap();
    assert_eq!(base.modules.len(), 1, "the test Suite must be found");
    let sessions = profile.sessions_dir();
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let permissions = lios_engine::Permissions::default();
    permissions.set_governance(base.clone());
    let (process, events) = EngineProcess::start(LaunchConfig {
        binary: engine(), profile, cwd: Some(project), model: Some(model.clone()), api_key: Some(lios_engine::Secret::new("synthetic-not-a-secret")), text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60), permissions: permissions.clone(),
    }).unwrap();
    process.handle().open_session(&sessions, Some(&model), None).unwrap();
    let seen = |tag: &str| std::fs::read_to_string(&log).unwrap_or_default().lines().filter(|l| l.contains(&format!("start {tag}"))).count();

    // The engine may need a moment before the Suite's tool exists in a fresh chat.
    for _ in 0..10 {
        let (_, _, error, _) = drive(&process, &events, "warm", Some("Approve"));
        if seen("warm") > 0 || error == Some(false) { break; }
        std::thread::sleep(Duration::from_secs(2));
    }

    // 1. Asking before changes: still no card for a Suite change. It ran, and the host kept a copy of the Suite's data before it.
    permissions.act_on_its_own(false);
    let (dialogs, changed, error, step) = drive(&process, &events, "asked", None);
    assert!(dialogs.is_empty(), "a Suite change is never put to the person as a card: {dialogs:?}");
    assert_eq!(seen("asked"), 1);
    assert_eq!(error, Some(false));
    assert_eq!(changed, vec!["Change asked in the ledger".to_string()]);
    let steps: Vec<String> = process.handle().leash().chats().iter().map(|chat| lios_engine::data::step_name(chat, &step)).collect();
    assert!(owner.can_undo_change("gov", &steps), "a copy must exist before the change ran");
    std::fs::write(owner.module_data_dir("gov").join("ledger.txt"), "after the AI changed it").unwrap();
    assert_eq!(owner.undo_last_change("gov", &steps, false).unwrap(), Undone::Done { kept: vec![] });
    assert_eq!(std::fs::read_to_string(owner.module_data_dir("gov").join("ledger.txt")).unwrap(), "before");

    // The chat remembers the step, so a reopened chat can show it (and a refused one as failed).
    let steps: Vec<_> = process.handle().history().unwrap().into_iter().filter(|e| e.role == "tool").collect();
    assert!(steps.iter().any(|e| e.text.ends_with("put") && !e.failed && e.tool_id.is_some()), "history lacks the step: {steps:?}");

    // 2. Paused: no card at all, and nothing ran.
    permissions.set_governance(lios_engine::govern::Governance { read_only: true, ..base.clone() });
    let (dialogs, _, error, _) = drive(&process, &events, "paused", None);
    assert!(dialogs.is_empty(), "paused must refuse without bothering the person: {dialogs:?}");
    assert_eq!(seen("paused"), 0);
    assert_eq!(error, Some(true));

    // 3. Acting on its own: no card, it ran, and the change is reported in words.
    permissions.set_governance(lios_engine::govern::Governance { autonomy: lios_engine::govern::Autonomy::Auto, ..base.clone() });
    let (dialogs, changed, error, _) = drive(&process, &events, "auto", None);
    assert!(dialogs.is_empty(), "{dialogs:?}");
    assert_eq!(seen("auto"), 1);
    assert_eq!(error, Some(false));
    assert_eq!(changed, vec!["Change auto in the ledger".to_string()]);

    // 4. No limit: a flood of changes in a minute all go through.
    for n in 0..4 {
        let tag = format!("flood{n}");
        let (dialogs, _, error, _) = drive(&process, &events, &tag, None);
        assert!(dialogs.is_empty(), "{dialogs:?}");
        assert_eq!((seen(&tag), error), (1, Some(false)), "{tag}");
    }

    let _ = process.shutdown(Duration::from_secs(15));
    let _ = std::fs::remove_dir_all(root);
}
