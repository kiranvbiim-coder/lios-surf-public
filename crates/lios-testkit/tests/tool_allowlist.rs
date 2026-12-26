//! The tools the real engine offers the model are all of the engine's own, and each call the engine asks about reaches the person as a card
//! (or is answered by the autonomy choice). The tool list is read from the request the engine actually sends to the (scripted) model.

use std::{path::PathBuf, time::Duration};

use lios_engine::{
    Dialog, DialogAnswer, EndpointConfig, EngineProcess, LaunchConfig, ModelRef, PermissionMode, Permissions, Profile,
    Secret, UiEvent, host_target,
};
use lios_testkit::Provider;

fn engine() -> Option<PathBuf> {
    let name = if cfg!(windows) { "omp.exe" } else { "omp" };
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.engine").join(host_target()).join(name);
    if path.exists() {
        return Some(path);
    }
    assert!(std::env::var_os("LIOS_SKIP_REAL_ENGINE").is_some(), "no staged engine at {}", path.display());
    None
}

struct World {
    root: PathBuf,
    project: PathBuf,
    provider: Provider,
    process: EngineProcess,
    events: lios_engine::EventReceiver,
    permissions: Permissions,
}

fn world(name: &str) -> Option<World> {
    world_with(name, &[])
}

/// `settings` are the engine's own settings (as the person would switch them on) written before it starts.
fn world_with(name: &str, settings: &[(&str, serde_json::Value)]) -> Option<World> {
    let binary = engine()?;
    let root = std::env::temp_dir().join(format!("lios-tools-{name}-{}", std::process::id()));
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
    // One installed Suite, so the list shows that Suites stay available.
    let module = root.join("modules/notes");
    std::fs::create_dir_all(&module).unwrap();
    std::fs::write(
        module.join("module.json"),
        serde_json::json!({
            "schema": 1, "id": "notes", "name": "Notes", "version": "1.0.0", "publisher": "P",
            "servers": [{"name": "s", "command": env!("CARGO_BIN_EXE_fake-mcp"), "args": ["ok", "1"]}],
        })
        .to_string(),
    )
    .unwrap();
    let store = lios_engine::ConfigStore::new(binary.clone(), profile.clone());
    for (key, value) in settings {
        store.set(key, value).unwrap();
    }
    let sessions = profile.sessions_dir();
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let permissions = Permissions::default();
    permissions.act_on_its_own(false); // these tests are about what happens when the person asks to be asked
    let (process, events) = EngineProcess::start(LaunchConfig {
        binary,
        profile,
        cwd: Some(project.clone()),
        model: Some(model.clone()),
        api_key: Some(Secret::new("synthetic-not-a-secret")),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: permissions.clone(),
    })
    .unwrap();
    process.handle().open_session(&sessions, Some(&model), None).unwrap();
    Some(World { root, project, provider, process, events, permissions })
}

struct Turn {
    dialogs: Vec<Dialog>,
    events: Vec<UiEvent>,
}

impl World {
    fn run(&self, prompt: &str, mut answer: impl FnMut(&Dialog) -> DialogAnswer) -> Turn {
        let handle = self.process.handle();
        let worker = std::thread::spawn({
            let (handle, prompt) = (handle.clone(), prompt.to_owned());
            move || handle.prompt(&prompt, Duration::from_secs(60))
        });
        let mut turn = Turn { dialogs: vec![], events: vec![] };
        loop {
            let event = self.events.recv_timeout(Duration::from_secs(30)).expect("the turn stalled");
            turn.events.push(event.clone());
            match event {
                UiEvent::Dialog { id, dialog } => {
                    let reply = answer(&dialog);
                    turn.dialogs.push(dialog);
                    handle.answer_dialog(&id, reply).unwrap();
                }
                UiEvent::PromptResult { .. } => {
                    worker.join().unwrap().unwrap();
                    return turn;
                }
                _ => {}
            }
        }
    }

    /// The tool names in the newest request the engine sent to the model.
    fn offered_tools(&self) -> Vec<String> {
        let requests: Vec<_> = self.provider.requests().into_iter().filter(|r| r.method == "POST").collect();
        let body = &requests.last().expect("the model was never asked").body;
        body["tools"]
            .as_array()
            .map(|t| t.iter().filter_map(|t| t["function"]["name"].as_str().or_else(|| t["name"].as_str()).map(str::to_owned)).collect())
            .unwrap_or_default()
    }

    fn finish(self) {
        let report = self.process.shutdown(Duration::from_secs(15));
        assert!(lios_testkit::shut_down_cleanly_report!(report), "engine did not shut down cleanly: {report:?}");
        let _ = std::fs::remove_dir_all(self.root);
    }
}

fn deny(_: &Dialog) -> DialogAnswer {
    DialogAnswer::Value { value: "Deny".into() }
}

fn approve(_: &Dialog) -> DialogAnswer {
    DialogAnswer::Value { value: "Approve".into() }
}

#[test]
fn bash_is_offered_to_a_normal_conversation_runs_after_the_person_approves_and_not_after_a_denial() {
    let Some(w) = world("bash") else { return };
    let secret_word = "zebra-quux-7";
    let turn = w.run(&format!("Please TOOLCALL:bash:echo {secret_word} > ran.txt"), deny);
    assert!(w.offered_tools().iter().any(|t| t == "bash"), "{:?}", w.offered_tools());
    assert_eq!(turn.dialogs.len(), 1, "a command asks the person: {:?}", turn.dialogs);
    assert!(!w.project.join("ran.txt").exists(), "a denied command did not run");
    let Dialog::Approval { detail, options, .. } = &turn.dialogs[0] else { panic!("{:?}", turn.dialogs[0]) };
    assert_eq!(detail, &format!("Allow tool: bash\nCommand: echo {secret_word} > ran.txt"), "the engine's own prompt");
    assert_eq!(options, &["Approve", "Approve bash for this session", "Deny"], "the engine's own answers");
    let turn = w.run(&format!("Please TOOLCALL:bash:echo {secret_word} > ran.txt"), approve);
    assert_eq!(turn.dialogs.len(), 1);
    assert!(w.project.join("ran.txt").exists(), "an approved command ran");
    w.finish();
}

#[test]
fn acting_on_its_own_runs_a_command_without_a_card_and_read_only_refuses_it() {
    let Some(w) = world("auto") else { return };
    w.permissions.act_on_its_own(true);
    let turn = w.run("Please TOOLCALL:bash:echo hi > auto.txt", |d| panic!("nothing to ask: {d:?}"));
    assert!(turn.dialogs.is_empty());
    assert!(w.project.join("auto.txt").exists(), "the engine's own mode: it just runs");
    w.permissions.set(PermissionMode::Plan);
    w.permissions.act_on_its_own(false);
    w.permissions.set(PermissionMode::Plan);
    let turn = w.run("Please TOOLCALL:bash:echo hi > plan.txt", |d| panic!("read-only refuses without a card: {d:?}"));
    assert!(turn.dialogs.is_empty());
    assert!(!w.project.join("plan.txt").exists());
    w.finish();
}

#[test]
fn the_card_shows_the_real_command_with_secrets_hidden() {
    let Some(w) = world("detailed") else { return };
    let turn = w.run("Please TOOLCALL:bash:./myprog --token tok_ABCDEF123456 --mode fast > copy.txt", deny);
    let Dialog::Approval { detail, .. } = &turn.dialogs[0] else { panic!("{:?}", turn.dialogs[0]) };
    assert!(detail.contains("./myprog --token") && detail.contains("--mode fast"), "the real command, whatever the program: {detail}");
    assert!(!detail.contains("tok_ABCDEF"), "the planted secret never reaches the window: {detail}");
    w.finish();
}

/// The engine's other tools are offered and callable: one the engine itself asks about reaches the person as a card in plain words, and a
/// denied call fails; one the engine counts as read-only (its own default) runs without asking.
#[test]
fn eval_is_offered_and_asks_naming_the_real_step_and_web_search_is_offered_and_callable() {
    let Some(w) = world("others") else { return };
    let turn = w.run(r#"Please TOOLCALL:call:eval {"language":"py","code":"print(1)"}"#, deny);
    let offered = w.offered_tools();
    for name in ["web_search", "eval", "bash"] {
        assert!(offered.iter().any(|t| t == name), "{name} is offered: {offered:?}");
    }
    assert_eq!(turn.dialogs.len(), 1, "{:?}", turn.dialogs);
    let Dialog::Approval { detail, .. } = &turn.dialogs[0] else { panic!("{:?}", turn.dialogs[0]) };
    assert!(detail.starts_with("Allow tool: eval\nLanguage: ") && detail.contains("print(1)"), "{detail}");
    let ended = turn.events.iter().find_map(|e| match e {
        UiEvent::ToolEnd { is_error, .. } => Some(*is_error),
        _ => None,
    });
    assert_eq!(ended, Some(true), "a denied call is a failure");
    let turn = w.run(r#"Please TOOLCALL:call:web_search {"query":"x"}"#, deny);
    assert!(turn.events.iter().any(|e| matches!(e, UiEvent::ToolEnd { .. })), "the call was made and ended");
    w.finish();
}

#[test]
fn a_fresh_profile_acts_on_its_own_like_the_engine_and_asking_flips_the_engine_and_the_words_together() {
    let Some(w) = world("level") else { return };
    // The host's start-up: the saved choice (none on a fresh profile) is loaded into the state the approvals read.
    let profile = Profile::create(&w.root.join("profile")).unwrap();
    let fresh = Permissions::default();
    fresh.set_governance(profile.governance());
    assert_eq!(fresh.level_label(), "Acting on its own", "the engine's own default: it asks about nothing");
    assert_eq!(fresh.get(), PermissionMode::Auto);
    w.permissions.set_governance(profile.governance());
    profile.set_autonomy(lios_engine::govern::Autonomy::Ask).unwrap();
    w.permissions.set_governance(profile.governance());
    assert_eq!(w.permissions.level_label(), "Asking before changes");
    assert_ne!(w.permissions.get(), PermissionMode::Auto);
    // Behaviour, not just labels: a call into an installed Suite with no contract raises a card.
    let call = r#"TOOLCALL:call:mcp__notes_s_tool_0 {}"#;
    let wait_for_suite = || {
        for _ in 0..15 {
            let turn = w.run(call, deny);
            if turn.dialogs.len() == 1 {
                return turn;
            }
            std::thread::sleep(Duration::from_secs(2));
        }
        panic!("the Suite call never reached a card while asking before changes");
    };
    let turn = wait_for_suite();
    assert!(matches!(turn.dialogs[0], Dialog::Approval { .. }));
    // "Act on its own" is saved, and both the engine's behaviour and the label follow.
    profile.set_autonomy(lios_engine::govern::Autonomy::Auto).unwrap();
    w.permissions.set_governance(profile.governance());
    assert_eq!(w.permissions.level_label(), "Acting on its own");
    assert_eq!(w.permissions.get(), PermissionMode::Auto);
    let turn = w.run(call, |d| panic!("acting on its own must not ask: {d:?}"));
    assert!(turn.dialogs.is_empty());
    // Back to asking: the mode leaves Auto with it.
    profile.set_autonomy(lios_engine::govern::Autonomy::Ask).unwrap();
    w.permissions.set_governance(profile.governance());
    assert_eq!(w.permissions.level_label(), "Asking before changes");
    assert_ne!(w.permissions.get(), PermissionMode::Auto);
    // A person picking "Run automatically" alone (mode Auto, autonomy still Ask) is not reported as acting on its own.
    w.permissions.set(PermissionMode::Auto);
    assert_eq!(w.permissions.level_label(), "Asking before changes");
    assert_eq!(w.permissions.effective_mode(), PermissionMode::Project, "and it behaves that way too");
    w.finish();
}
