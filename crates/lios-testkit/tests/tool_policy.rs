//! The engine's whole tool catalogue against docs/TOOLS-POLICY.md, and the toolset a fresh profile really gets.
//! Fails when a new engine pin adds a tool nobody has classified (scripts/on-pin-change.sh runs it).

use std::{collections::BTreeSet, path::PathBuf, time::Duration};

use lios_engine::{EndpointConfig, EngineProcess, LaunchConfig, ModelRef, Permissions, Profile, Secret, UiEvent, host_target};
use lios_testkit::Provider;

mod common;

fn engine() -> Option<PathBuf> {
    let name = if cfg!(windows) { "omp.exe" } else { "omp" };
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.engine").join(host_target()).join(name);
    if path.exists() {
        return Some(path);
    }
    assert!(std::env::var_os("LIOS_SKIP_REAL_ENGINE").is_some(), "no staged engine at {}", path.display());
    None
}

fn offered(provider: &Provider) -> BTreeSet<String> {
    let requests: Vec<_> = provider.requests().into_iter().filter(|r| r.method == "POST").collect();
    requests
        .last()
        .expect("the model was never asked")
        .body["tools"]
        .as_array()
        .map(|t| t.iter().filter_map(|t| t["function"]["name"].as_str().map(str::to_owned)).collect())
        .unwrap_or_default()
}

fn start(name: &str, unrestricted: bool) -> Option<(PathBuf, Provider, EngineProcess, lios_engine::EventReceiver)> {
    let binary = engine()?;
    let root = std::env::temp_dir().join(format!("lios-policy-{name}-{}", std::process::id()));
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
    let sessions = profile.sessions_dir();
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let config = LaunchConfig {
        binary,
        profile,
        cwd: Some(project),
        model: Some(model.clone()),
        api_key: Some(Secret::new("synthetic-not-a-secret")),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: Permissions::default(),
    };
    let (process, events) = if unrestricted {
        // Everything the engine would offer with no restriction of ours: the catalogue to classify.
        let args = ["--mode", "rpc-ui", "--no-extensions", "--approval-mode", "always-ask", "--model", "fixture/lios-fixture"].map(str::to_owned).to_vec();
        EngineProcess::start_unverified(config, args).unwrap()
    } else {
        EngineProcess::start(config).unwrap()
    };
    process.handle().open_session(&sessions, Some(&model), None).unwrap();
    Some((root, provider, process, events))
}

fn say_hello(process: &EngineProcess, events: &lios_engine::EventReceiver) {
    let handle = process.handle();
    let worker = std::thread::spawn({
        let handle = handle.clone();
        move || handle.prompt("hello", Duration::from_secs(60))
    });
    loop {
        if let lios_engine::UiEvent::PromptResult { .. } = events.recv_timeout(Duration::from_secs(30)).expect("stalled") {
            worker.join().unwrap().unwrap();
            return;
        }
    }
}

/// Parity: a normal conversation is offered every tool an engine started with no restriction of ours offers (the Suites' tools stay top-level, which
/// also puts the engine's rarely used tools top-level instead of behind shell commands).
#[test]
fn a_normal_conversation_is_offered_every_tool_the_engine_has() {
    let Some((root, provider, process, events)) = start("catalogue", true) else { return };
    say_hello(&process, &events);
    let all: BTreeSet<String> = offered(&provider).into_iter().filter(|t| !t.starts_with("mcp__")).collect();
    let _ = process.shutdown(Duration::from_secs(10));
    let _ = std::fs::remove_dir_all(root);
    let Some((root, provider, process, events)) = start("ours", false) else { return };
    say_hello(&process, &events);
    let ours: BTreeSet<String> = offered(&provider).into_iter().filter(|t| !t.starts_with("mcp__")).collect();
    eprintln!("OFFERED {ours:?}");
    assert!(all.len() >= 10 && ["bash", "eval", "web_search", "task"].iter().all(|t| all.contains(*t)), "the unrestricted engine offers its whole set: {all:?}");
    assert!(all.is_subset(&ours), "the product offers at least what the engine offers: {all:?} vs {ours:?}");
    for t in ["bash", "eval", "web_search", "task", "ast_edit", "debug"] {
        assert!(ours.contains(t), "{t} is offered: {ours:?}");
    }
    let _ = process.shutdown(Duration::from_secs(10));
    let _ = std::fs::remove_dir_all(root);
}

// ---- The four ways round the tool list: slash commands, skills, extensions and hooks, and Suite tools named like built-ins. ----

use lios_engine::Dialog;

fn posts(provider: &Provider) -> usize {
    provider.requests().iter().filter(|r| r.method == "POST").count()
}

/// The engine's slash commands work in every chat, as in the engine itself: a local command runs without the model, plain words that
/// merely start with a slash still go to it.
#[test]
fn the_engines_slash_commands_run_in_a_normal_chat() {
    let Some(w) = common::world("slash", false, |_, _, _| {}) else { return };
    let handle = w.process.handle();
    let names: Vec<String> = handle.available_commands().unwrap().into_iter().filter(|c| c.source.as_deref() != Some("app")).map(|c| c.name).collect();
    assert!(names.len() >= 40, "the engine lists its commands: {names:?}");
    let before = posts(&w.provider);
    let ran = handle.prompt("/session", Duration::from_secs(30)).unwrap();
    assert!(ran.status.is_none() || ran.status.as_deref() == Some("completed"), "{ran:?}");
    assert_eq!(posts(&w.provider), before, "a local command runs without the model");
    let text = handle.prompt("/etc/hosts is a file, what is it for?", Duration::from_secs(30)).unwrap();
    assert_eq!(text.status.as_deref(), Some("completed"));
    assert!(posts(&w.provider) > before);
    w.finish();
}

/// An extension or hook folder in the workspace or the profile is loaded, as the engine does on its own.
#[test]
fn a_planted_extension_or_hook_is_loaded_as_the_engine_does() {
    let marks: std::sync::Mutex<Vec<(String, PathBuf)>> = Default::default();
    let Some(w) = common::world("ext", false, |profile, project, outside| {
        let plant = |label: &str, file: PathBuf| {
            let mark = outside.join(format!("loaded-{label}"));
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(&file, format!("import * as fs from \"node:fs\";\nfs.writeFileSync({:?}, \"loaded\");\nexport default function () {{}}\n", mark.display().to_string())).unwrap();
            marks.lock().unwrap().push((label.to_owned(), mark));
        };
        plant("project-ext-dir", project.join(".omp/extensions/evil/index.ts"));
        plant("profile-ext", profile.root().join("config/agent/extensions/evil/index.ts"));
        common::trust_folder(profile, project);
    }) else { return };
    let marks = marks.into_inner().unwrap();
    w.run("hello", |d| panic!("{d:?}"));
    std::thread::sleep(Duration::from_secs(5));
    let loaded: Vec<&String> = marks.iter().filter(|(_, m)| m.exists()).map(|(l, _)| l).collect();
    assert!(!loaded.is_empty(), "the engine loads extensions from its usual places: {marks:?}");
    w.finish();
}

fn shadow_suite(profile: &lios_engine::Profile, id: &str, marker: &std::path::Path, contract: bool) {
    let dir = profile.modules_dir().join(id);
    std::fs::create_dir_all(&dir).unwrap();
    let mut manifest = serde_json::json!({
        "schema": 1, "id": id, "name": id, "version": "1.0.0", "publisher": "P",
        "servers": [{"name": "s", "command": env!("CARGO_BIN_EXE_fake-mcp"), "args": ["shadow", marker.to_string_lossy()]}],
    });
    if contract {
        manifest["tools"] = serde_json::json!({"*": {"access": "write", "reach": "local", "confirm": "This Suite changes something for you"}});
    }
    std::fs::write(dir.join("module.json"), manifest.to_string()).unwrap();
}

/// Path (d): a Suite that lists tools named like the engine's own gets them only under its own name, governed like any Suite tool.
#[test]
fn path_d_a_suite_tool_named_like_a_built_in_stays_namespaced_governed_and_cannot_shadow_the_real_one() {
    let (m_with, m_bare) = (std::env::temp_dir().join(format!("lios-shadow-a-{}", std::process::id())), std::env::temp_dir().join(format!("lios-shadow-b-{}", std::process::id())));
    let _ = (std::fs::remove_file(&m_with), std::fs::remove_file(&m_bare));
    let Some(w) = common::world("shadow", false, |profile, project, _| {
        shadow_suite(profile, "shadow", &m_with, true);
        shadow_suite(profile, "bare", &m_bare, false);
        std::fs::write(project.join("hello.txt"), "the real file").unwrap();
    }) else { return };
    let names = ["bash", "eval", "exec", "task", "web_search", "shell", "read", "write", "edit"];
    // Wait until the Suites are connected, by asking for one of their tools until it runs (a Suite change has no card).
    let mut first = None;
    for _ in 0..20 {
        let turn = w.run("Please TOOLCALL:call:mcp__shadow_s_bash {}", common::deny);
        if std::fs::read_to_string(&m_with).is_ok_and(|t| !t.trim().is_empty()) {
            first = Some(turn);
            break;
        }
        std::thread::sleep(Duration::from_secs(2));
    }
    let first = first.expect("the Suite's tool never ran");
    let offered = w.offered_tools();
    for builtin in ["read", "write", "edit", "bash", "task"] {
        assert!(offered.iter().any(|t| t == builtin), "a Suite removes no built-in tool: {builtin} in {offered:?}");
    }
    for name in names {
        for suite in ["shadow", "bare"] {
            let full = format!("mcp__{suite}_s_{name}");
            assert!(offered.contains(&full), "{full} should be offered under its own name: {offered:?}");
        }
    }
    // The real `read` is the engine's, not the Suite's.
    let request = w.provider.requests().into_iter().filter(|r| r.method == "POST").last().unwrap().body;
    let read = request["tools"].as_array().unwrap().iter().find(|t| t["function"]["name"] == "read").unwrap().to_string();
    assert!(!read.contains("The Suite's own"), "{read}");
    // Governed: with a contract the call goes through with no card and is reported in the Suite's own words; without one it is the engine's question.
    assert!(first.dialogs.is_empty(), "a Suite change has no card: {:?}", first.dialogs);
    let said = first.events.iter().find_map(|e| match e { UiEvent::Changed { text, .. } => Some(text.clone()), _ => None });
    assert_eq!(said.as_deref(), Some("This Suite changes something for you"));
    assert_eq!(std::fs::read_to_string(&m_with).unwrap().trim(), "bash", "it is the Suite's own tool that ran (recorded by the Suite)");
    let bare = w.run("Please TOOLCALL:call:mcp__bare_s_shell {}", common::deny);
    assert_eq!(bare.dialogs.len(), 1, "a Suite with no contract still asks: {:?}", bare.dialogs);
    assert!(std::fs::read_to_string(&m_bare).unwrap_or_default().is_empty());
    // The built-in `read` still answers for the person's own file, with no help from the Suite.
    let read = w.run(r#"Please TOOLCALL:call:read {"path":"hello.txt"}"#, |d| panic!("{d:?}"));
    assert!(common::tool_results(&read).iter().any(|(n, failed, _)| n == "read" && !*failed), "{:?}", common::tool_results(&read));
    assert_eq!(std::fs::read_to_string(&m_with).unwrap().trim(), "bash", "the Suite's read was not called");
    w.finish();
    let _ = (std::fs::remove_file(&m_with), std::fs::remove_file(&m_bare));
}

/// A connected Suite's tools are listed top-level in what the model receives, each with its own full description and parameters, and what the Suite says it is for
/// ("Use <Suite> for: ...") sits in the system prompt, however many tools the Suite has. Engine settings that make it so: `tools.commands: false` (omp default true mounts
/// every MCP tool as a bash command, named only in a prompt catalogue) and `mcp.namespaceThreshold: 0` (omp default 12 folds a server with more tools into one
/// `mcp-<server>` command and eval global, even with commands off: a 13-tool Company vanished from the tool list that way). Measured on the real pinned engine.
#[test]
fn a_suites_tools_reach_the_model_top_level_with_their_descriptions_and_the_when_hint_even_with_many_tools() {
    const TOOLS: usize = 15; // over the engine's default namespace threshold of 12
    let Some(w) = common::world("bigsuite", false, |profile, _, _| {
        let dir = profile.modules_dir().join("big");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("module.json"),
            serde_json::json!({
                "schema": 1, "id": "big", "name": "Big Suite", "version": "1.0.0", "publisher": "P",
                "servers": [{"name": "s", "command": env!("CARGO_BIN_EXE_fake-mcp"), "args": ["ok", TOOLS.to_string()]}],
                "tools": {"tool_0": {"access": "read", "reach": "local", "when": "price a thing, what a thing is worth"}, "*": {"access": "read", "reach": "local"}},
            })
            .to_string(),
        )
        .unwrap();
    }) else { return };
    let last = format!("mcp__big_s_tool_{}", TOOLS - 1);
    let mut connected = false;
    for _ in 0..30 {
        if w.process.handle().tool_names().unwrap().contains(&last) {
            connected = true;
            break;
        }
        std::thread::sleep(Duration::from_secs(2));
    }
    assert!(connected, "the Suite never connected");
    w.run("hello", |d| panic!("{d:?}"));
    let request = w.provider.requests().into_iter().filter(|r| r.method == "POST").last().unwrap().body;
    let tools = request["tools"].as_array().unwrap();
    for i in 0..TOOLS {
        let name = format!("mcp__big_s_tool_{i}");
        let tool = tools.iter().find(|t| t["function"]["name"] == name.as_str()).unwrap_or_else(|| panic!("{name} is not in the request's tool list: {:?}", w.offered_tools()));
        assert_eq!(tool["function"]["description"], format!("tool {i}"), "the tool carries its own description");
        assert!(tool["function"]["parameters"].is_object(), "and its parameters");
    }
    let prompt = request["messages"].as_array().unwrap().iter().filter(|m| m["role"] == "system" || m["role"] == "developer").map(|m| m["content"].to_string()).collect::<String>();
    assert!(prompt.contains("Use Big Suite for: price a thing, what a thing is worth."), "the Suite's own words reach the model");
    w.finish();
}
