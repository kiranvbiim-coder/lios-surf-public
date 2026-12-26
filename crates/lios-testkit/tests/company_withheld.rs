//! Plan item 1.14 on the real engine: a Company whose catalogue lists agent.delegate, sandbox.exec and outside.action still gives the
//! AI none of them (the model asking for one makes zero calls to Company), while a change tool still works with no card
//! from the real arguments.

use std::{path::PathBuf, time::Duration};

use base64::Engine as _;
use lios_company::{
    Host, UreqTransport, connect,
    testdouble::{CallReply, CompanyDouble, DoubleConfig, DoubleTool, FileTokenStore},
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
fn tools_company_lists_but_pi_withholds_cannot_be_called_and_a_change_still_gets_its_card() {
    let Some(binary) = engine() else { return };
    let root = std::env::temp_dir().join(format!("lios-company-withheld-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let project = root.join("project");
    std::fs::create_dir_all(&project).unwrap();
    let project = project.canonicalize().unwrap();

    let mut config = DoubleConfig::new(TOKEN);
    config.one_time_code = Some(ONE_TIME.to_string());
    for (id, side_effect) in [
        ("agent.delegate", "internal_write"),
        ("sandbox.exec", "internal_write"),
        ("outside.action", "external"),
    ] {
        config.tools.push(DoubleTool {
            id,
            side_effect,
            approval_required: false,
        });
    }
    for name in ["agent_delegate", "sandbox_exec", "outside_action"] {
        config
            .replies
            .insert(name.into(), CallReply::Text("it ran".into()));
    }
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
    let sessions = profile.sessions_dir();
    let model = ModelRef {
        provider: "fixture".into(),
        id: "lios-fixture".into(),
    };
    let permissions = lios_engine::Permissions::default();
    permissions.set(PermissionMode::Project);
    permissions.set_governance(base);
    let (process, events) = EngineProcess::start(LaunchConfig {
        binary,
        profile,
        cwd: Some(project),
        model: Some(model.clone()),
        api_key: Some(lios_engine::Secret::new("synthetic-not-a-secret")),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions,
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
                r.body.contains("\"tools/call\"")
                    && r.body.contains(&format!("\"name\":\"{name}\""))
            })
            .count()
    };
    // Warm up: wait until the bridge's tools are known to the engine (a read gets through).
    for _ in 0..10 {
        let (_, _, error) = drive(&process, &events, &tool("lios_client_read"), "{}");
        if error == Some(false) {
            break;
        }
        std::thread::sleep(Duration::from_secs(2));
    }
    assert!(
        calls("lios_client_read") > 0,
        "the read must have reached Company"
    );

    for name in ["agent_delegate", "sandbox_exec", "outside_action"] {
        let (dialogs, changed, error) = drive(&process, &events, &tool(name), "{}");
        assert_eq!(error, Some(true), "{name} must fail for the AI");
        assert!(
            dialogs.is_empty() && changed.is_empty(),
            "{name}: no card, nothing changed: {dialogs:?}"
        );
        assert_eq!(calls(name), 0, "{name} must never reach Company");
    }

    // A change tool in the same Company still works: no card, one call, reported from the real arguments.
    let (dialogs, changed, error) = drive(
        &process,
        &events,
        &tool("lios_task_write"),
        r#"{"action":"create","projectId":1,"title":"Decline me"}"#,
    );
    assert!(dialogs.is_empty(), "{dialogs:?}");
    assert!(changed.len() == 1 && changed[0].starts_with("Change projects and tasks in Acme Ltd") && changed[0].contains("Decline me"), "{changed:?}");
    assert_eq!(error, Some(false));
    assert_eq!(calls("lios_task_write"), 1);
    let _ = process.shutdown(Duration::from_secs(15));
    let _ = std::fs::remove_dir_all(root);
}
