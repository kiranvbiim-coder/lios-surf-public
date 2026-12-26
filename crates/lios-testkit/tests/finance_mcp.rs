//! The finance tools through the real engine: the app's module host installs the LiOS Finance module, the real OMP engine
//! starts its MCP server, a scripted model calls the tools, and the real calculation results come back.
//!
//! Opt-in: set `LIOS_FINANCE_DIR` to a checkout of `lios-finance` that has its `.venv` (see its README). Without it
//! the test says so and passes, so lios-pi's own test runs do not depend on the other repository.
//! Needs the staged engine: `node scripts/stage-engine.mjs`.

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

fn finance_dir() -> Option<PathBuf> {
    let dir = PathBuf::from(std::env::var_os("LIOS_FINANCE_DIR")?);
    let python = if cfg!(windows) {
        dir.join(".venv/Scripts/python.exe")
    } else {
        dir.join(".venv/bin/python")
    };
    assert!(
        python.exists() && dir.join("mcp_server/server.py").exists(),
        "LIOS_FINANCE_DIR must point at lios-finance with a .venv and mcp_server/server.py: {}",
        dir.display()
    );
    Some(dir)
}

struct Turn {
    tool_name: Option<String>,
    tool_args: Option<String>,
    is_error: Option<bool>,
    output: String,
}

fn run_turn(process: &EngineProcess, events: &lios_engine::EventReceiver, prompt: &str) -> Turn {
    let handle = process.handle();
    let worker = std::thread::spawn({
        let (handle, prompt) = (handle.clone(), prompt.to_owned());
        move || handle.prompt(&prompt, Duration::from_secs(120))
    });
    let mut turn = Turn {
        tool_name: None,
        tool_args: None,
        is_error: None,
        output: String::new(),
    };
    loop {
        let event = events
            .recv_timeout(Duration::from_secs(90))
            .expect("the turn stalled");
        match event {
            UiEvent::ToolStart { name, view, .. } => {
                turn.tool_name = Some(name);
                turn.tool_args = lios_testkit::step_args(&view).map(|a| a.to_string());
            }
            UiEvent::ToolEnd {
                is_error, view, ..
            } => {
                turn.is_error = Some(is_error);
                turn.output = lios_testkit::step_text(&view);
            }
            UiEvent::PromptResult { .. } => {
                worker.join().unwrap().unwrap();
                return turn;
            }
            _ => {}
        }
    }
}

#[test]
fn the_real_engine_calls_the_finance_tools_and_gets_real_numbers() {
    let Some(finance) = finance_dir() else {
        eprintln!("LIOS_FINANCE_DIR not set: finance MCP integration test skipped on purpose");
        return;
    };
    let python = if cfg!(windows) {
        finance.join(".venv/Scripts/python.exe")
    } else {
        finance.join(".venv/bin/python")
    };
    let root = std::env::temp_dir().join(format!("lios-fin-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let project = root.join("project");
    std::fs::create_dir_all(&project).unwrap();
    let project = project.canonicalize().unwrap();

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
    // Install the finance tools as a module, the way the app does: the host turns the manifest into the engine's
    // own MCP configuration when the engine starts.
    let module_dir = root.join("modules/finance");
    std::fs::create_dir_all(&module_dir).unwrap();
    let manifest = serde_json::json!({
        "schema": 1, "id": "finance", "name": "LiOS Finance", "version": "0.1.0", "publisher": "Limuria",
        "servers": [{"name": "calc", "command": python.to_string_lossy(),
                     "args": [finance.join("mcp_server/server.py").to_string_lossy()]}],
    });
    std::fs::write(module_dir.join("module.json"), manifest.to_string()).unwrap();

    let sessions = profile.sessions_dir();
    let model = ModelRef {
        provider: "fixture".into(),
        id: "lios-fixture".into(),
    };
    let (process, events) = EngineProcess::start(LaunchConfig {
        binary: engine(),
        profile,
        cwd: Some(project.clone()),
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

    // 1. A curated tool: a par bond (coupon equals yield) must price at 100.
    // The engine connects module servers in the background; a call made before a slow first start has finished
    // finds no tool yet. Wait for it to appear (people type more slowly than this test).
    let mut par;
    let mut waited = 0;
    loop {
        par = run_turn(
            &process,
            &events,
            r#"TOOLCALL:call:mcp__finance_calc_bond_price {"faceValue":100,"couponRatePct":5,"frequency":1,"yearsToMaturity":10,"marketYieldPct":5}"#,
        );
        if !par.output.contains("not found") || waited >= 15 {
            break;
        }
        waited += 1;
        std::thread::sleep(Duration::from_secs(2));
    }
    assert_eq!(
        par.tool_name.as_deref(),
        Some("mcp__finance_calc_bond_price"),
        "the engine must expose the finance tool by its MCP name"
    );
    assert_eq!(
        par.is_error,
        Some(false),
        "bond price failed: {}",
        par.output
    );
    assert!(
        par.output.contains("cleanPricePct"),
        "no price in the result: {}",
        par.output
    );
    assert!(
        par.output.contains("99.99999") || par.output.contains("100"),
        "a par bond must price at 100: {}",
        par.output
    );

    // 2. Discovery tool.
    let found = run_turn(
        &process,
        &events,
        r#"TOOLCALL:call:mcp__finance_calc_finance_find_methods {"query":"garch","limit":3}"#,
    );
    assert_eq!(found.is_error, Some(false), "{}", found.output);
    assert!(
        found.output.contains("/forecasting/garch"),
        "{}",
        found.output
    );

    // 3. A bad input is a precise tool error, not a crash.
    let bad = run_turn(
        &process,
        &events,
        r#"TOOLCALL:call:mcp__finance_calc_bond_price {"faceValue":-1}"#,
    );
    assert_eq!(bad.is_error, Some(true), "{}", bad.output);
    assert!(bad.output.contains("faceValue"), "{}", bad.output);

    let report = process.shutdown(Duration::from_secs(15));
    assert!(
        lios_testkit::shut_down_cleanly_report!(report),
        "engine did not shut down cleanly: {report:?}"
    );
    let _ = std::fs::remove_dir_all(&root);
}
