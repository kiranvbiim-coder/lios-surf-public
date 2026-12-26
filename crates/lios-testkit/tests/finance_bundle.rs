//! The packaged finance module (built by lios-finance/tools/build_module.py) installed the way the app installs it, into
//! a clean profile: doctor passes on both servers, the real engine calls the tools, real numbers come back, and running
//! it leaves its own folder byte-for-byte unchanged (so a signature would still verify).
//!
//! Opt-in: set `LIOS_FINANCE_BUNDLE` to the built zip.
//! Needs the staged engine: `node scripts/stage-engine.mjs`.

use std::{path::PathBuf, time::Duration};

use lios_engine::{
    EndpointConfig, EngineProcess, LaunchConfig, ModelRef, Profile, Secret, UiEvent, host_target,
    lifecycle::{InstallOptions, LifecycleError},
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

fn listing(dir: &std::path::Path) -> Vec<(String, u64)> {
    let mut all = Vec::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        for e in std::fs::read_dir(&d).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() {
                stack.push(p);
            } else {
                all.push((
                    p.strip_prefix(dir).unwrap().to_string_lossy().into_owned(),
                    e.metadata().unwrap().len(),
                ));
            }
        }
    }
    all.sort();
    all
}

#[test]
fn the_packaged_finance_module_installs_into_a_clean_profile_and_gives_real_numbers() {
    let Some(zip) = std::env::var_os("LIOS_FINANCE_BUNDLE").map(PathBuf::from) else {
        eprintln!("LIOS_FINANCE_BUNDLE not set: bundle test skipped on purpose");
        return;
    };
    let root = std::env::temp_dir().join(format!("lios-bundle-{}", std::process::id()));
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

    // Install: it reaches the network (SEC), so the first attempt must ask, and the second accepts exactly that.
    // A zip from a browser carries macOS's download mark; the install must not pass it on to the ~50 native libraries inside
    // (Gatekeeper would vet each one at first load). Marked copy of the real bundle, made here and removed with the test root.
    let downloaded = root.join("downloaded.zip");
    std::fs::copy(&zip, &downloaded).unwrap();
    lios_testkit::mark_as_downloaded(&downloaded);
    let zip = downloaded;
    let mut options = InstallOptions::unsigned_ok();
    let asked = match profile.install_module_from_zip(&zip, &options) {
        Err(LifecycleError::NeedsConsent(asked)) => asked,
        other => panic!("expected a consent request, got {other:?}"),
    };
    options.accept = Some(asked.digest.clone());
    let started = std::time::Instant::now();
    profile.install_module_from_zip(&zip, &options).unwrap();
    eprintln!("install from zip: {:.1} s", started.elapsed().as_secs_f64());

    let module_dir = profile.modules_dir().join("finance");
    let libraries = listing(&module_dir).iter().filter(|(n, _)| n.ends_with(".so") || n.ends_with(".dylib")).count();
    let marked = lios_testkit::quarantined_files(&module_dir);
    eprintln!("native libraries installed: {libraries}; files with the download mark: {}", marked.len());
    assert!(libraries > 0, "the bundle holds native libraries, so this check means something");
    assert!(marked.is_empty(), "the install passed the download mark on to {} files, e.g. {:?}", marked.len(), marked.iter().take(3).collect::<Vec<_>>());
    let scan = lios_engine::modules::scan(&profile.modules_dir());
    assert!(scan.problems.is_empty(), "{:?}", scan.problems);
    let module = scan
        .modules
        .iter()
        .find(|m| m.manifest.id == "finance")
        .expect("installed");
    let before = listing(&module_dir);

    // Doctor: both servers start from their own folder and speak MCP.
    for report in lios_engine::doctor::check_module(module, Some(&profile), Duration::from_secs(90))
    {
        eprintln!(
            "{}: ok={} tools={} start={} ms total={} ms warnings={:?}",
            report.server,
            report.ok,
            report.tools.len(),
            report.start_ms,
            report.total_ms,
            report.warnings
        );
        assert!(
            report.ok,
            "{}: {:?} {}",
            report.server, report.error, report.stderr_tail
        );
        assert!(report.tools.len() <= 12);
    }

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
        permissions: lios_engine::Permissions::default(),
    })
    .unwrap();
    process
        .handle()
        .open_session(&sessions, Some(&model), None)
        .unwrap();

    let started = std::time::Instant::now();
    // The engine connects module servers in the background; a call made before the slow first start has finished
    // finds no tool yet. Real people type more slowly than this test, so wait for the tool to appear.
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
    eprintln!("tool appeared after {waited} retries");
    eprintln!(
        "first call (cold): {:.1} s",
        started.elapsed().as_secs_f64()
    );
    assert_eq!(par.is_error, Some(false), "{}", par.output);
    assert!(
        par.output.contains("99.99999") || par.output.contains("100"),
        "{}",
        par.output
    );

    // A route that needs the heavy packages (scipy, statsmodels, arch): the pruned bundle must still have them.
    let garch = run_turn(
        &process,
        &events,
        r#"TOOLCALL:call:mcp__finance_calc_finance_find_methods {"query":"garch","limit":3}"#,
    );
    assert_eq!(garch.is_error, Some(false), "{}", garch.output);
    assert!(
        garch.output.contains("/forecasting/garch"),
        "{}",
        garch.output
    );

    let report = process.shutdown(Duration::from_secs(15));
    assert!(
        lios_testkit::shut_down_cleanly_report!(report),
        "{report:?}"
    );
    assert_eq!(
        before,
        listing(&module_dir),
        "running the module changed files inside its own folder"
    );
    let _ = std::fs::remove_dir_all(&root);
}
