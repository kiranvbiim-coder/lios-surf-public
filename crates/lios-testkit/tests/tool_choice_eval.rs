//! Tool-choice eval (plan 3.3): for each of four plain finance questions, N fresh single-turn chats; records which tool the model
//! reached for FIRST (a Finance Suite tool, some other tool, or none) and whether a Finance tool was used at all.
//!
//! Never part of the normal test run (`#[ignore]`). Two modes, both through the pinned engine started the way the host starts it:
//!
//!   fixture (default; a harness dry run on the scripted model, which is told which tool to call, so it proves the counting only):
//!     cargo test -p lios-testkit --test tool_choice_eval -- --ignored --nocapture
//!
//!   real (the signed-in profile; costs model tokens; needs both variables, so it can never start by accident):
//!     LIOS_EVAL_MODE=real LIOS_EVAL_GO=1 LIOS_EVAL_HOME=<copy of the app data folder with a saved sign-in> \
//!       cargo test -p lios-testkit --test tool_choice_eval -- --ignored --nocapture
//!
//! `LIOS_EVAL_HOME` is the app data folder (the one that holds `profile/` and the saved model choice). The harness never reads a
//! credential file: the engine reads its own. Other variables: `LIOS_EVAL_N` (runs per prompt, default 10), `LIOS_FINANCE_ZIP`
//! (default ~/Desktop/lios-finance/dist/lios-finance-0.1.0-darwin-arm64.zip), `LIOS_FINANCE_DEV` (a lios-finance checkout with
//! `.venv`: the Suite is installed from it as plain files, so a changed tool description is tried without building a zip),
//! `LIOS_EVAL_ONLY` (0-3: run one prompt only), `LIOS_EVAL_OUT` (a file to write the table to). Every change request is refused (Ask-for-all, answered Deny), so nothing runs.
//! Needs the staged engine: `node scripts/stage-engine.mjs`.

use std::{
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use lios_engine::{
    Dialog, DialogAnswer, EndpointConfig, EngineProcess, EventReceiver, LaunchConfig, ModelRef, PermissionMode, Permissions, Profile,
    Secret, UiEvent, host_target,
    lifecycle::{InstallOptions, LifecycleError},
};
use lios_testkit::Provider;

const PROMPTS: [(&str, &str); 4] = [
    ("bond price", "What is the price of a 10-year bond with a 5% coupon at a 5% yield?"),
    (
        "DCF",
        "Value a company with a DCF. Its free cash flows over the next 5 years are 100, 110, 121, 133 and 146, the discount rate is 9% and growth after that is 2% a year. What is it worth?",
    ),
    ("WACC", "What is the WACC if equity is 600 at a 10% cost, debt is 400 at a 5% cost and the tax rate is 25%?"),
    (
        "compare bonds",
        "Compare two bonds: one pays a 4% coupon with 10 years left, the other pays a 6% coupon with 5 years left. The market yield is 5% for both. Which is worth more, and which reacts more to a change in rates?",
    ),
];

/// What the scripted model is told to do for a prompt in fixture mode (run `k` of `n`): mostly the right Finance tool, one other
/// tool and one plain answer, so every column of the table is counted by the same code the real run uses.
fn fixture_script(prompt: usize, k: usize, n: usize) -> String {
    let (_, question) = PROMPTS[prompt];
    let finance = [
        r#"mcp__finance_calc_bond_price {"faceValue":100,"couponRatePct":5,"frequency":1,"yearsToMaturity":10,"marketYieldPct":5}"#,
        r#"mcp__finance_calc_finance_find_methods {"query":"dcf","limit":3}"#,
        r#"mcp__finance_calc_finance_find_methods {"query":"wacc","limit":3}"#,
        r#"mcp__finance_calc_bond_price {"faceValue":100,"couponRatePct":4,"frequency":1,"yearsToMaturity":10,"marketYieldPct":5}"#,
    ][prompt];
    if k + 2 == n {
        format!("{question}\nTOOLCALL:bash:echo not-a-finance-tool")
    } else if k + 1 == n {
        question.to_owned()
    } else {
        format!("{question}\nTOOLCALL:call:{finance}")
    }
}

fn engine() -> PathBuf {
    let name = if cfg!(windows) { "omp.exe" } else { "omp" };
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.engine").join(host_target()).join(name);
    assert!(path.exists(), "no staged engine at {}; run `node scripts/stage-engine.mjs`", path.display());
    path
}

fn install_zip(profile: &Profile, zip: &Path) {
    let mut options = InstallOptions::unsigned_ok();
    let asked = match profile.install_module_from_zip(zip, &options) {
        Err(LifecycleError::NeedsConsent(asked)) => Some(asked),
        Ok(_) => None,
        Err(other) => panic!("the Finance zip did not install: {other:?}"),
    };
    if let Some(asked) = asked {
        options.accept = Some(asked.digest.clone());
        profile.install_module_from_zip(zip, &options).expect("the Finance zip did not install after consent");
    }
}

/// Plain files from a lios-finance checkout: its own manifest, its servers started from the checkout's `.venv`.
fn install_dev(profile: &Profile, checkout: &Path) {
    let out = std::env::temp_dir().join(format!("lios-eval-manifest-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&out);
    let python = checkout.join(".venv/bin/python");
    let status = std::process::Command::new(&python)
        .arg(checkout.join("tools/build_module.py"))
        .args(["--manifest-only", "--plain", "--out"])
        .arg(&out)
        .stdout(std::process::Stdio::null())
        .status()
        .expect("could not run the Finance build script");
    assert!(status.success(), "the Finance manifest could not be generated");
    let mut manifest: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(out.join("finance/module.json")).unwrap()).unwrap();
    let data = checkout.join("data-server/dist/lios-finance-data");
    let mut servers = vec![serde_json::json!({"name": "calc", "command": python.to_string_lossy(), "args": [checkout.join("mcp_server/server.py").to_string_lossy()]})];
    if data.exists() {
        servers.push(serde_json::json!({"name": "data", "command": data.to_string_lossy(), "args": []}));
    }
    manifest["servers"] = serde_json::Value::Array(servers);
    manifest.as_object_mut().unwrap().remove("warm");
    let dir = profile.modules_dir().join("finance");
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("module.json"), manifest.to_string()).unwrap();
    let _ = std::fs::remove_dir_all(&out);
}

#[derive(Default, Clone)]
struct Row {
    n: usize,
    finance_first: usize,
    other_first: usize,
    none: usize,
    finance_ever: usize,
    /// Of the runs that ended with a Finance calculation tool (not only a search for one).
    finance_calc: usize,
    footer: usize,
    /// Of the runs where a Finance tool was started: it finished without an error.
    finance_ok: usize,
    first_tools: std::collections::BTreeMap<String, usize>,
    /// How long after a chat started its Finance tools were there, per run.
    ready_ms: Vec<u64>,
}

struct Outcome {
    first: Option<String>,
    finance_ever: bool,
    finance_calc: bool,
    finance_ok: bool,
    footer: bool,
}

fn is_finance(name: &str) -> bool {
    name.starts_with("mcp__finance_")
}

fn one_run(process: &EngineProcess, events: &EventReceiver, prompt: &str, limit: Duration) -> Outcome {
    let handle = process.handle();
    let worker = std::thread::spawn({
        let (handle, prompt) = (handle.clone(), prompt.to_owned());
        move || handle.prompt(&prompt, limit + Duration::from_secs(30))
    });
    let started = Instant::now();
    let (mut first, mut steps, mut finance_ever, mut finance_calc, mut finance_ok, mut footer, mut aborted) = (None::<String>, 0, false, false, false, false, false);
    loop {
        let left = if aborted { Duration::from_secs(30) } else { limit.saturating_sub(started.elapsed()).max(Duration::from_millis(1)) };
        let event = match events.recv_timeout(left) {
            Ok(event) => event,
            Err(_) if !aborted => {
                let _ = handle.abort();
                aborted = true;
                continue;
            }
            Err(_) => panic!("the run did not end after an abort"),
        };
        match event {
            UiEvent::Dialog { id, dialog } => {
                if let Dialog::Approval { tool, options, .. } = &dialog {
                    first.get_or_insert_with(|| tool.clone());
                    steps += 1;
                    let deny = options.iter().find(|o| o.eq_ignore_ascii_case("deny")).cloned().unwrap_or_else(|| "Deny".into());
                    let _ = handle.answer_dialog(&id, DialogAnswer::Value { value: deny });
                } else {
                    let _ = handle.answer_dialog(&id, DialogAnswer::Cancel);
                }
            }
            UiEvent::ToolStart { name, .. } => {
                first.get_or_insert_with(|| name.clone());
                steps += 1;
                if is_finance(&name) {
                    finance_ever = true;
                    finance_calc |= !name.ends_with("finance_find_methods") && !name.ends_with("finance_method_schema");
                }
            }
            UiEvent::ToolEnd { name, is_error, audit_output, .. } => {
                if is_finance(&name) && !is_error {
                    finance_ok = true;
                }
                if is_finance(&name) && is_error {
                    let said: String = audit_output.as_deref().unwrap_or_default().chars().take(200).collect();
                    eprintln!("   a Finance tool ended with an error: {name}: {}", lios_engine::redact::redact(&said));
                }
            }
            UiEvent::AnswerFooter { .. } => footer = true,
            UiEvent::PromptResult { .. } => {
                let _ = worker.join();
                return Outcome { first, finance_ever, finance_calc, finance_ok, footer };
            }
            _ => {}
        }
        if steps >= 6 && !aborted {
            let _ = handle.abort();
            aborted = true;
        }
    }
}

fn table(mode: &str, n: usize, rows: &[(String, Row)]) -> String {
    let mut out = format!("# Tool-choice eval ({mode}, {n} fresh chats per prompt)\n\n| prompt | n | Finance first | other first | none | Finance used at all | a Finance calculation (not only a search) | Finance call finished well | answer footer shown |\n|---|---|---|---|---|---|---|---|---|\n");
    for (name, r) in rows {
        out.push_str(&format!("| {name} | {} | {} | {} | {} | {} | {} | {} | {} |\n", r.n, r.finance_first, r.other_first, r.none, r.finance_ever, r.finance_calc, r.finance_ok, r.footer));
    }
    let mut all: Vec<u64> = rows.iter().flat_map(|(_, r)| r.ready_ms.iter().copied()).collect();
    all.sort_unstable();
    if let (Some(first), Some(last)) = (all.first(), all.last()) {
        out.push_str(&format!("\nFinance tools were in a new chat after {first} ms at best, {} ms typically, {last} ms at worst.\n", all[all.len() / 2]));
    }
    out.push_str("\nFirst tool chosen, by name:\n");
    for (name, r) in rows {
        let list: Vec<String> = r.first_tools.iter().map(|(t, c)| format!("{t} x{c}")).collect();
        out.push_str(&format!("- {name}: {}\n", if list.is_empty() { "no tool".to_owned() } else { list.join(", ") }));
    }
    out
}

#[test]
#[ignore = "an eval, not a test: run it explicitly (see the file header); real mode spends model tokens"]
fn which_tool_the_model_reaches_for_first() {
    let real = std::env::var("LIOS_EVAL_MODE").is_ok_and(|m| m == "real");
    let n: usize = std::env::var("LIOS_EVAL_N").ok().and_then(|v| v.parse().ok()).unwrap_or(10);
    assert!(n >= 3, "N must be at least 3");
    let root = std::env::temp_dir().join(format!("lios-eval-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let project = root.join("project");
    std::fs::create_dir_all(&project).unwrap();
    let project = project.canonicalize().unwrap();

    let (profile, model, provider, limit);
    if real {
        assert!(std::env::var_os("LIOS_EVAL_GO").is_some_and(|v| v == "1"), "real mode spends model tokens: set LIOS_EVAL_GO=1 to start it");
        let home = PathBuf::from(std::env::var_os("LIOS_EVAL_HOME").expect("real mode needs LIOS_EVAL_HOME (a copy of the app data folder with a saved sign-in)"));
        assert!(home.join("profile").is_dir(), "{} has no profile folder: it is not an app data folder", home.display());
        profile = Profile::create(&home.join("profile")).unwrap();
        model = lios_engine::signin::saved_model(&home, None).expect("the profile has no saved model: sign in and choose one first");
        provider = None;
        limit = Duration::from_secs(180);
    } else {
        let fixture = Provider::start().unwrap();
        profile = Profile::create(&root.join("profile")).unwrap();
        profile
            .write_endpoint(&EndpointConfig {
                provider: "fixture".into(),
                model_id: "lios-fixture".into(),
                model_name: "fixture".into(),
                base_url: fixture.base_url(),
                context_window: 200_000_000,
                max_tokens: 1_000,
            })
            .unwrap();
        model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
        provider = Some(fixture);
        limit = Duration::from_secs(120);
    }

    if let Some(checkout) = std::env::var_os("LIOS_FINANCE_DEV") {
        install_dev(&profile, Path::new(&checkout));
    } else {
        let zip = std::env::var_os("LIOS_FINANCE_ZIP")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(std::env::var_os("HOME").unwrap()).join("Desktop/lios-finance/dist/lios-finance-0.1.0-darwin-arm64.zip"));
        assert!(zip.is_file(), "the Finance Suite zip is not at {}", zip.display());
        install_zip(&profile, &zip);
    }
    let governance = profile.governance();
    assert!(governance.modules.iter().any(|m| m.manifest.id == "finance"), "the Finance Suite is not loaded: {governance:?}");

    // A Suite's servers start slowly the first time on a computer (the system vets every file); start them once before counting, so
    // the first chats are not answered "not found". This talks to no model.
    for module in governance.modules.iter().filter(|m| m.manifest.id == "finance") {
        for report in lios_engine::doctor::check_module(module, Some(&profile), Duration::from_secs(180)) {
            eprintln!("warm-up: {} ok={} start={} ms", report.server, report.ok, report.start_ms);
            assert!(report.ok, "the Finance server {} does not start: {:?}", report.server, report.error);
        }
    }
    let permissions = Permissions::default();
    permissions.set_governance(governance);
    permissions.set(PermissionMode::AskAll);
    let sessions = profile.sessions_dir().join("eval");
    std::fs::create_dir_all(&sessions).unwrap();
    let config = LaunchConfig {
        binary: engine(),
        profile,
        cwd: Some(project),
        model: Some(model.clone()),
        api_key: if real { None } else { Some(Secret::new("synthetic-not-a-secret")) },
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions,
    };

    let mut rows: Vec<(String, Row)> = Vec::new();
    let only: Option<usize> = std::env::var("LIOS_EVAL_ONLY").ok().and_then(|v| v.parse().ok());
    for (i, (name, question)) in PROMPTS.iter().enumerate() {
        if only.is_some_and(|o| o != i) {
            continue;
        }
        let mut row = Row::default();
        for k in 0..n {
            // A fresh chat is a fresh engine, as in the app (New chat stops the old engine and starts one): nothing from an earlier
            // answer is in front of the model.
            let (process, events) = EngineProcess::start(config.clone()).expect("the engine did not start");
            let handle = process.handle();
            handle.open_session(&sessions, Some(&model), None).unwrap();
            // The engine connects the Suite's servers in the background and lists their tools once they are up; a question asked
            // before that sees none, which says nothing about the model's choice. How long it took is reported: a person who
            // types fast meets the same gap.
            let waited = Instant::now();
            while !handle.tool_names().unwrap_or_default().iter().any(|t| is_finance(t)) {
                assert!(waited.elapsed() < Duration::from_secs(120), "the Finance tools never appeared in a new chat");
                std::thread::sleep(Duration::from_millis(250));
            }
            row.ready_ms.push(waited.elapsed().as_millis() as u64);
            // The names are listed a moment before the engine can run them (a call in that gap is answered "not found"); a model
            // needs longer than this to answer, a scripted one does not.
            std::thread::sleep(Duration::from_millis(2500));
            let text = if real { (*question).to_owned() } else { fixture_script(i, k, n) };
            let outcome = one_run(&process, &events, &text, limit);
            drop(handle);
            let _ = process.shutdown(Duration::from_secs(15));
            row.n += 1;
            match &outcome.first {
                Some(tool) if is_finance(tool) => row.finance_first += 1,
                Some(_) => row.other_first += 1,
                None => row.none += 1,
            }
            *row.first_tools.entry(outcome.first.clone().unwrap_or_else(|| "none".into())).or_default() += 1;
            row.finance_ever += outcome.finance_ever as usize;
            row.finance_calc += outcome.finance_calc as usize;
            row.footer += outcome.footer as usize;
            row.finance_ok += outcome.finance_ok as usize;
            assert!(!(outcome.finance_ok && outcome.footer), "{name} {}: a Finance call finished well and the answer still carries the 'not by Finance' footer", k + 1);
            eprintln!("{name} {}/{n}: first = {}", k + 1, outcome.first.as_deref().unwrap_or("none"));
        }
        rows.push(((*name).to_owned(), row));
    }
    let report = table(if real { "REAL model" } else { "scripted model, harness dry run" }, n, &rows);
    println!("\n{report}");
    if let Some(path) = std::env::var_os("LIOS_EVAL_OUT") {
        std::fs::write(path, &report).unwrap();
    }
    // What the Suite says it is for must really have reached the model (checked on the scripted model's recorded requests).
    if let Some(provider) = &provider {
        let hint = lios_engine::suite_hints::text(&config.permissions.governance().modules);
        match &hint {
            Some(text) => {
                let said = text.lines().find(|l| l.starts_with("Use ")).unwrap_or_default().to_owned();
                println!("the AI is told: {said}");
                assert!(provider.requests().iter().any(|r| r.body.to_string().contains(&said)), "the Suite's `Use ... for:` line never reached the model");
            }
            None => println!("this Finance build carries no `when` lines, so the AI is told nothing about when to use it"),
        }
    }
    drop(provider);
    let _ = std::fs::remove_dir_all(&root);
    if !real && only.is_none() {
        // The scripted model picks Finance in n-2 runs, a shell command once and nothing once; the bond question alone is one the
        // fixture understands without a script, so there it picks Finance in n-1 runs.
        for (i, (name, r)) in rows.iter().enumerate() {
            let want = if i == 0 { (n - 1, 1, 0) } else { (n - 2, 1, 1) };
            assert_eq!((r.finance_first, r.other_first, r.none), want, "{name}: the counting is wrong");
        }
    }
}
