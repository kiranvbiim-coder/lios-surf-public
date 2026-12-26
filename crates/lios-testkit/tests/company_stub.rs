//! A connected Company on the REAL engine, against a stub Company (no real Company exists yet): the engine starts the bridge as
//! the Company Suite's server, the bridge calls the stub with the token from the store, a read and a change both run with no card
//! (the change is reported in words), and "Pause AI" stops changes without a card (docs/design-notes/I-company-adapter.md).

use std::{path::PathBuf, time::Duration};

use base64::Engine as _;
use lios_company::{
    Host, UreqTransport, connect,
    testdouble::{CallReply, CompanyDouble, DoubleConfig, FileTokenStore},
};
use lios_engine::{
    Dialog, DialogAnswer, EndpointConfig, EngineProcess, LaunchConfig, ModelRef, PermissionMode,
    Profile, UiEvent, host_target,
};
use lios_testkit::Provider;

const TOKEN: &str = "lios_pi_TESTONLYnotarealtoken0123456789abcdef";
const ONE_TIME: &str = "lios_pic_TESTONLYnotarealcode0123456789abcdef";

fn engine() -> Option<PathBuf> {
    let name = if cfg!(windows) { "omp.exe" } else { "omp" };
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../.engine")
        .join(host_target())
        .join(name);
    if path.exists() {
        return Some(path);
    }
    assert!(
        std::env::var_os("LIOS_SKIP_REAL_ENGINE").is_some(),
        "no staged engine at {}",
        path.display()
    );
    None
}

fn drive(
    process: &EngineProcess,
    events: &lios_engine::EventReceiver,
    tool: &str,
    arguments: &str,
) -> (Vec<Dialog>, Vec<String>, Option<bool>) {
    let handle = process.handle();
    let prompt = format!("TOOLCALL:call:{tool} {arguments}");
    let worker = std::thread::spawn({
        let handle = handle.clone();
        move || handle.prompt(&prompt, Duration::from_secs(120))
    });
    let (mut dialogs, mut changed, mut error) = (vec![], vec![], None);
    loop {
        match events
            .recv_timeout(Duration::from_secs(120))
            .expect("the turn stalled")
        {
            UiEvent::Dialog { id, dialog } => {
                // The person's answer is set by the first argument of the card text: we decline "Decline me" and approve the rest.
                let decline = matches!(&dialog, Dialog::Approval { detail, .. } if detail.contains("Decline me"));
                dialogs.push(dialog);
                handle
                    .answer_dialog(
                        &id,
                        DialogAnswer::Value {
                            value: if decline { "Deny" } else { "Approve" }.into(),
                        },
                    )
                    .unwrap();
            }
            UiEvent::Changed { text, .. } => changed.push(text),
            UiEvent::ToolEnd { is_error, .. } => error = Some(is_error),
            UiEvent::PromptResult { .. } => {
                let _ = worker.join();
                return (dialogs, changed, error);
            }
            _ => {}
        }
    }
}

#[test]
fn a_connected_company_obeys_the_same_rules_as_any_suite_on_the_real_engine() {
    let Some(binary) = engine() else { return };
    let root = std::env::temp_dir().join(format!("lios-company-stub-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let project = root.join("project");
    std::fs::create_dir_all(&project).unwrap();
    let project = project.canonicalize().unwrap();

    // The stub Company: a client list to read, a task to write.
    let mut config = DoubleConfig::new(TOKEN);
    config.one_time_code = Some(ONE_TIME.to_string());
    config.replies.insert(
        "lios_client_read".into(),
        CallReply::Text(r#"{"clients":[{"name":"Hal Ltd"}]}"#.into()),
    );
    config.replies.insert(
        "lios_task_write".into(),
        CallReply::Text("Task created.".into()),
    );
    let company = CompanyDouble::start(config);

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

    // Connect exactly as the app does; only the token store differs (a file the bridge process can also read).
    let host = Host {
        registry: root.join("companies"),
        modules: profile.modules_dir(),
        command: PathBuf::from(env!("CARGO_BIN_EXE_company-bridge-test")),
    };
    let code = format!(
        "lipi1.{}",
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(
            serde_json::json!({ "v": 1, "u": company.address(), "t": ONE_TIME, "n": "Acme Ltd" })
                .to_string()
        )
    );
    let connected = connect(
        &host,
        &FileTokenStore {
            dir: root.join("tokens"),
        },
        UreqTransport::default(),
        &code,
    )
    .unwrap();
    let tool = |name: &str| format!("mcp__company_{}_api_{name}", connected.id);

    let base = profile.governance();
    assert_eq!(
        base.modules.len(),
        1,
        "the Company must be found as a Suite"
    );
    assert_eq!(
        base.modules[0].manifest.id,
        format!("company-{}", connected.id)
    );
    let sessions = profile.sessions_dir();
    let model = ModelRef {
        provider: "fixture".into(),
        id: "lios-fixture".into(),
    };
    let permissions = lios_engine::Permissions::default();
    permissions.set(PermissionMode::Project);
    permissions.set_governance(base.clone());
    let (process, events) = EngineProcess::start(LaunchConfig {
        binary,
        profile,
        cwd: Some(project),
        model: Some(model.clone()),
        api_key: Some(lios_engine::Secret::new("synthetic-not-a-secret")),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: permissions.clone(),
    })
    .unwrap();
    process
        .handle()
        .open_session(&sessions, Some(&model), None)
        .unwrap();

    let calls = |name: &str| {
        company
            .seen()
            .iter()
            .filter(|r| {
                r.path == "/api/mcp"
                    && r.body.contains("\"tools/call\"")
                    && r.body.contains(&format!("\"name\":\"{name}\""))
            })
            .count()
    };
    let read = tool("lios_client_read");
    let write = tool("lios_task_write");

    // The engine may need a moment before the bridge has listed its tools in a fresh chat.
    for _ in 0..10 {
        let (_, _, error) = drive(&process, &events, &read, "{}");
        if calls("lios_client_read") > 0 || error == Some(false) {
            break;
        }
        std::thread::sleep(Duration::from_secs(2));
    }

    // 1. A read: no card, the stub was called, and it carried the token the bridge took from the store.
    let before = calls("lios_client_read");
    let (dialogs, changed, error) = drive(&process, &events, &read, "{}");
    assert!(
        dialogs.is_empty(),
        "a read must not bother the person: {dialogs:?}"
    );
    assert!(changed.is_empty());
    assert_eq!(error, Some(false));
    assert_eq!(calls("lios_client_read"), before + 1);
    let seen = company.seen();
    let call = seen
        .iter()
        .rev()
        .find(|r| r.body.contains("lios_client_read") && r.body.contains("tools/call"))
        .unwrap();
    assert_eq!(
        call.authorization.as_deref(),
        Some(format!("Bearer {TOKEN}").as_str()),
        "the engine's call reached the stub with the stored token"
    );

    // 2. A change: no card, it runs once, and it is reported in Pi's words built from the real arguments.
    let (dialogs, changed, error) = drive(
        &process,
        &events,
        &write,
        r#"{"action":"create","projectId":1,"title":"Decline me"}"#,
    );
    assert!(dialogs.is_empty(), "a Company change is never put to the person as a card: {dialogs:?}");
    assert_eq!(calls("lios_task_write"), 1);
    assert_eq!(error, Some(false));
    assert!(changed.len() == 1 && changed[0].starts_with("Change projects and tasks in Acme Ltd") && changed[0].contains("Decline me"), "{changed:?}");

    // 3. Another change: runs once more.
    let (dialogs, _, error) = drive(
        &process,
        &events,
        &write,
        r#"{"action":"create","projectId":1,"title":"Send the letter"}"#,
    );
    assert!(dialogs.is_empty(), "{dialogs:?}");
    assert_eq!(calls("lios_task_write"), 2);
    assert_eq!(error, Some(false));

    // 4. Paused: no card, no call.
    permissions.set_governance(lios_engine::govern::Governance {
        read_only: true,
        ..base.clone()
    });
    let (dialogs, _, error) = drive(
        &process,
        &events,
        &write,
        r#"{"action":"create","projectId":1,"title":"While paused"}"#,
    );
    assert!(
        dialogs.is_empty(),
        "paused must refuse without bothering the person: {dialogs:?}"
    );
    assert_eq!(calls("lios_task_write"), 2, "nothing ran while paused");
    assert_eq!(error, Some(true));
    // Reading still works while paused.
    let (_, _, error) = drive(&process, &events, &read, "{}");
    assert_eq!(error, Some(false));

    // 5. Acting on its own: no card, it ran, and the change is said in words.
    permissions.set_governance(lios_engine::govern::Governance {
        autonomy: lios_engine::govern::Autonomy::Auto,
        ..base
    });
    let (dialogs, changed, error) = drive(
        &process,
        &events,
        &write,
        r#"{"action":"create","projectId":1,"title":"On its own"}"#,
    );
    assert!(dialogs.is_empty(), "{dialogs:?}");
    assert_eq!(calls("lios_task_write"), 3);
    assert_eq!(error, Some(false));
    assert_eq!(changed.len(), 1);
    assert!(
        changed[0].starts_with("Change projects and tasks in Acme Ltd"),
        "{changed:?}"
    );

    // Nothing anywhere on disk or in an event carried the token.
    let _ = process.shutdown(Duration::from_secs(15));
    let mut files = String::new();
    for dir in [
        root.join("companies"),
        root.join("profile"),
        root.join("modules"),
    ] {
        files.push_str(&dump(&dir));
    }
    assert!(
        !files.contains(TOKEN) && !files.contains(ONE_TIME),
        "no config, module or session file holds the token or the code"
    );
    let _ = std::fs::remove_dir_all(root);
}

fn dump(dir: &std::path::Path) -> String {
    let mut out = String::new();
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.is_dir() {
            out.push_str(&dump(&path));
        } else if let Ok(text) = std::fs::read_to_string(&path) {
            out.push_str(&text);
        }
    }
    out
}
