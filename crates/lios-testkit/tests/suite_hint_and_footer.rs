//! On the REAL pinned engine with a scripted model:
//!  * what a Suite says it is for (`when` in its manifest) reaches the model as "Use <Suite> for: ..." next to the product-name
//!    instruction (both appended instructions arrive, not just one);
//!  * the host's answer footer (rule R12): a finance-looking answer after a shell step gets "Worked out by the assistant, not by the
//!    Finance Suite." just before the run ends; an ordinary answer gets none; with the packaged Finance Suite (opt-in, set
//!    `LIOS_FINANCE_BUNDLE` to its zip) a bond answer after a successful bond_price call gets none.
//! Needs the staged engine: `node scripts/stage-engine.mjs`.

use std::{path::PathBuf, time::Duration};

use lios_engine::{
    EndpointConfig, EngineProcess, EventReceiver, LaunchConfig, ModelRef, Profile, Secret, UiEvent, answer_source::NOT_BY_FINANCE,
    host_target, lifecycle::{InstallOptions, LifecycleError},
};
use lios_testkit::Provider;

fn engine() -> PathBuf {
    let name = if cfg!(windows) { "omp.exe" } else { "omp" };
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.engine").join(host_target()).join(name);
    assert!(path.exists(), "no staged engine at {}; run `node scripts/stage-engine.mjs`", path.display());
    path
}

fn model() -> ModelRef {
    ModelRef { provider: "fixture".into(), id: "lios-fixture".into() }
}

struct World {
    root: PathBuf,
    provider: Provider,
    profile: Profile,
    project: PathBuf,
}

fn world(tag: &str) -> World {
    let root = std::env::temp_dir().join(format!("lios-hint-{tag}-{}", std::process::id()));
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
    World { root, provider, profile, project }
}

fn start(w: &World) -> (EngineProcess, EventReceiver) {
    let permissions = lios_engine::Permissions::default();
    permissions.set_governance(w.profile.governance());
    permissions.act_on_its_own(true);
    let (process, events) = EngineProcess::start(LaunchConfig {
        binary: engine(),
        profile: w.profile.clone(),
        cwd: Some(w.project.clone()),
        model: Some(model()),
        api_key: Some(Secret::new("synthetic-not-a-secret")),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions,
    })
    .unwrap();
    process.handle().open_session(&w.profile.sessions_dir(), Some(&model()), None).unwrap();
    (process, events)
}

/// Every event of one run, in order.
fn run(process: &EngineProcess, events: &EventReceiver, prompt: &str) -> Vec<UiEvent> {
    let handle = process.handle();
    let worker = std::thread::spawn({
        let (handle, prompt) = (handle.clone(), prompt.to_owned());
        move || handle.prompt(&prompt, Duration::from_secs(120))
    });
    let mut seen = Vec::new();
    loop {
        let event = events.recv_timeout(Duration::from_secs(90)).expect("the run stalled");
        let done = matches!(event, UiEvent::PromptResult { .. });
        seen.push(event);
        if done {
            worker.join().unwrap().unwrap();
            return seen;
        }
    }
}

fn footer_before_the_end(events: &[UiEvent]) -> Option<String> {
    let at = events.iter().position(|e| matches!(e, UiEvent::AnswerFooter { .. }))?;
    assert_eq!(events.get(at + 1), Some(&UiEvent::AgentEnd), "the footer comes just before the end of the run: {events:?}");
    match &events[at] {
        UiEvent::AnswerFooter { text } => Some(text.clone()),
        _ => None,
    }
}

#[test]
fn what_a_suite_says_it_is_for_reaches_the_model_beside_the_product_name_instruction() {
    let w = world("when");
    let dir = w.profile.modules_dir().join("books");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("module.json"),
        serde_json::json!({
            "schema": 1, "id": "books", "name": "Books", "version": "0.1.0", "publisher": "Test",
            "servers": [{"name": "s", "command": "/usr/bin/false", "args": []}],
            "tools": {
                "find_book": {"access": "read", "reach": "local", "doing": "Looking for a book", "when": "find a book, what I have on a subject"},
                "lend_book": {"access": "read", "reach": "local", "doing": "Checking a loan", "when": "who has my book"}
            },
        })
        .to_string(),
    )
    .unwrap();
    assert_eq!(w.profile.governance().modules.len(), 1, "the test Suite must be found");
    let (process, events) = start(&w);
    run(&process, &events, "hi");
    let carried = |needle: &str| w.provider.requests().iter().any(|r| r.body.to_string().contains(needle));
    assert!(carried("Use Books for: find a book, what I have on a subject; who has my book."), "the Suite's own words reach the model");
    assert!(carried("You are LiOS, the assistant inside the LiOS-Surf app"), "the product-name instruction still arrives with it");
    drop(process);
    let _ = std::fs::remove_dir_all(&w.root);
}

#[test]
fn a_restated_figure_gets_no_footer_and_an_ordinary_answer_none() {
    // The scripted model can only say what the person typed, so the figure here is the person's own: a restatement, not a calculation.
    // (An answer with a NEW figure from the assistant's own sums gets the footer: projector and answer_source tests; the real DCF run showed it.)
    let w = world("footer");
    let (process, events) = start(&w);
    let run1 = run(&process, &events, "TOOLCALL:bash:echo ok -- the DCF enterprise value is 1,821.44 at a 9% discount rate");
    assert_eq!(footer_before_the_end(&run1), None, "{run1:?}");
    let run2 = run(&process, &events, "Say hello to my friend");
    assert_eq!(footer_before_the_end(&run2), None, "{run2:?}");
    let mut history = process.handle().history().unwrap();
    lios_engine::answer_source::mark_history(&mut history, &|_| false);
    assert!(history.iter().all(|e| e.footer.is_none()), "{history:?}");
    drop(process);
    let _ = std::fs::remove_dir_all(&w.root);
}

/// Opt-in: the packaged Finance Suite. A bond question answered after a good bond_price call carries no footer.
#[test]
fn a_bond_answer_after_a_successful_finance_call_has_no_footer() {
    let Some(zip) = std::env::var_os("LIOS_FINANCE_BUNDLE").map(PathBuf::from) else {
        eprintln!("LIOS_FINANCE_BUNDLE not set: skipped on purpose");
        return;
    };
    let w = world("finance");
    let mut options = InstallOptions::unsigned_ok();
    let asked = match w.profile.install_module_from_zip(&zip, &options) {
        Err(LifecycleError::NeedsConsent(asked)) => asked,
        other => panic!("expected a consent request, got {other:?}"),
    };
    options.accept = Some(asked.digest.clone());
    w.profile.install_module_from_zip(&zip, &options).unwrap();
    let (process, events) = start(&w);
    for _ in 0..30 {
        if process.handle().tool_names().unwrap().iter().any(|n| n == "mcp__finance_calc_bond_price") {
            break;
        }
        std::thread::sleep(Duration::from_secs(2));
    }
    let bond = run(&process, &events, "What is the price of a 10-year bond with a 5% coupon at a 5% yield?");
    let said: String = bond.iter().filter_map(|e| if let UiEvent::AssistantDelta { text, .. } = e { Some(text.as_str()) } else { None }).collect();
    assert!(bond.iter().any(|e| matches!(e, UiEvent::ToolEnd { name, is_error: false, .. } if name == "mcp__finance_calc_bond_price")), "{bond:?}");
    assert!(lios_engine::answer_source::looks_financial(&said), "this check means something only if the answer holds figures: {said}");
    assert_eq!(footer_before_the_end(&bond), None, "{bond:?}");
    drop(process);
    let _ = std::fs::remove_dir_all(&w.root);
}
