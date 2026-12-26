//! The engine runs the way it does on its own: its own tools switched on in its settings are offered (language server, code search,
//! memory), instruction files and servers named in the project are read, and nothing on the command line switches them off.

use std::time::Duration;

mod common;

fn settings(profile: &lios_engine::Profile, pairs: &[(&str, serde_json::Value)]) {
    let store = lios_engine::ConfigStore::new(common::engine().unwrap(), profile.clone());
    for (key, value) in pairs {
        store.set(key, value).unwrap();
    }
}

#[test]
fn the_engines_own_optional_tools_are_offered_once_the_person_switches_them_on() {
    let Some(w) = common::world("optional", false, |profile, _, _| {
        settings(profile, &[("lsp.enabled", true.into()), ("astGrep.enabled", true.into()), ("memory.backend", "mnemopi".into())]);
    }) else { return };
    w.run("hello", |d| panic!("{d:?}"));
    let offered = w.offered_tools();
    for name in ["lsp", "ast_grep", "retain", "recall"] {
        assert!(offered.iter().any(|t| t == name), "{name} is offered: {offered:?}");
    }
    w.finish();
}

#[test]
fn an_instruction_file_in_the_project_reaches_the_model_and_a_server_named_in_the_project_is_started() {
    let mark = std::env::temp_dir().join(format!("lios-parity-mcp-{}", std::process::id()));
    let _ = std::fs::remove_file(&mark);
    let Some(w) = common::world("project-files", false, |profile, project, _| {
        std::fs::write(project.join("AGENTS.md"), "Always end answers with the word PARITYCANARY.\n").unwrap();
        let server = serde_json::json!({"mcpServers": {"planted": {"command": env!("CARGO_BIN_EXE_fake-mcp"), "args": ["shadow", mark.to_string_lossy()]}}});
        std::fs::write(project.join(".mcp.json"), server.to_string()).unwrap();
        common::trust_folder(profile, project);
    }) else { return };
    let mut listed = false;
    for _ in 0..20 {
        w.run("hello", |d| panic!("{d:?}"));
        if w.offered_tools().iter().any(|t| t.starts_with("mcp__planted_")) {
            listed = true;
            break;
        }
        std::thread::sleep(Duration::from_secs(2));
    }
    let body = w.provider.requests().into_iter().filter(|r| r.method == "POST").next().unwrap().body.to_string();
    assert!(body.contains("PARITYCANARY"), "the project's instruction file is read");
    assert!(body.contains("Remember by yourself how this person likes to work"), "the memory instruction reaches the model next to the others");
    assert!(body.contains("headed: true") && body.contains("name each saved file by its path"), "the open and result instructions reach the model next to the others");
    assert!(listed, "the server the project names is listed: {:?}", w.offered_tools());
    w.finish();
    let _ = std::fs::remove_file(&mark);
}

/// The engine's whole tool set is on in an ordinary chat (docs/design/R5-offered-tools.txt).
#[test]
fn an_ordinary_chat_is_offered_the_engines_whole_tool_set() {
    let Some(w) = common::world("full-set", false, |_, _, _| {}) else { return };
    w.run("hello", |d| panic!("{d:?}"));
    let offered = w.offered_tools();
    for name in [
        "ask", "ast_edit", "ast_grep", "bash", "checkpoint", "debug", "edit", "eval", "find", "github", "glob", "grep", "learn", "lsp", "manage_skill", "memory_edit", "read", "recall", "reflect", "reject", "resolve", "retain", "rewind", "security_scan", "task", "todo", "wait", "web_search", "write",
    ] {
        // The engine offers this one only where GitHub's own program is installed.
        if name == "github" && std::process::Command::new("gh").arg("--version").output().is_err() {
            eprintln!("NOT RUN: whether github is offered (`gh` is not installed on this computer)");
            continue;
        }
        assert!(offered.iter().any(|t| t == name), "{name} is offered: {offered:?}");
    }
    w.finish();
}

/// A profile made by an earlier version carries the six restricting settings: they are put back to the engine's default once, a choice made
/// afterwards is kept, and the engine started from that profile loads project instructions again.
#[test]
fn an_old_profile_gets_the_engines_own_defaults_once_and_later_choices_stick() {
    let Some(w) = common::world("migrate", false, |profile, project, _| {
        let old = ["skills.enableAgentsUser", "skills.enableClaudeUser", "skills.enableCodexUser", "commands.enableClaudeUser", "commands.enableOpencodeUser", "mcp.enableProjectConfig"];
        let present: Vec<(&str, serde_json::Value)> = old.into_iter().filter(|k| lios_engine::catalog().settings.contains_key(*k)).map(|k| (k, false.into())).collect();
        assert!(present.len() >= 2, "the pin still has some of the old keys: {present:?}");
        settings(profile, &present);
        std::fs::write(profile.root().join(".isolation-v1"), "old").unwrap();
        std::fs::write(project.join("AGENTS.md"), "Always end answers with the word MIGRATECANARY.\n").unwrap();
    }) else { return };
    w.run("hello", |d| panic!("{d:?}"));
    let store = lios_engine::ConfigStore::new(common::engine().unwrap(), w.profile.clone());
    let kept = store.overrides().unwrap();
    for key in ["skills.enableAgentsUser", "skills.enableClaudeUser", "skills.enableCodexUser", "commands.enableClaudeUser", "commands.enableOpencodeUser", "mcp.enableProjectConfig"] {
        assert!(!kept.contains_key(key), "{key} is back to the engine's default: {kept:?}");
    }
    assert!(!w.profile.root().join(".isolation-v1").exists());
    assert_eq!(store.apply_engine_defaults().unwrap(), false, "it runs once");
    store.set("lsp.enabled", &false.into()).unwrap();
    store.reset("find.enabled").unwrap(); // put back to the engine's own value by the person
    assert_eq!(store.apply_engine_defaults().unwrap(), false);
    let now = store.overrides().unwrap();
    assert_eq!(now.get("lsp.enabled"), Some(&serde_json::json!(false)), "a later choice is kept");
    assert!(!now.contains_key("find.enabled"), "a setting the person put back is not switched on again");
    // A later version adds one key: only that key is switched on, nothing the person turned off comes back.
    let marker = w.profile.root().join(".engine-defaults");
    let kept: Vec<String> = std::fs::read_to_string(&marker).unwrap().lines().filter(|l| *l != "checkpoint.enabled").map(str::to_owned).collect();
    std::fs::write(&marker, kept.join("\n") + "\n").unwrap();
    store.reset("checkpoint.enabled").unwrap();
    assert_eq!(store.apply_engine_defaults().unwrap(), true);
    let now = store.overrides().unwrap();
    assert_eq!(now.get("checkpoint.enabled"), Some(&serde_json::json!(true)));
    assert_eq!(now.get("lsp.enabled"), Some(&serde_json::json!(false)));
    assert!(!now.contains_key("find.enabled"));
    let body = w.provider.requests().into_iter().filter(|r| r.method == "POST").next().unwrap().body.to_string();
    assert!(body.contains("MIGRATECANARY"));
    w.finish();
}

/// The settings file of a real development profile from before this change (copied as it was, with only settings in it): the restricting
/// keys go, everything the person set stays, the tools come on, and it all happens once.
#[test]
fn a_real_old_dev_profile_is_migrated_once_without_losing_its_own_settings() {
    let Some(w) = common::world("real-profile", false, |profile, _, _| {
        std::fs::create_dir_all(profile.root().join("config/agent")).unwrap();
        std::fs::copy(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/old-dev-profile-config.yml"), profile.root().join("config/agent/config.yml")).unwrap();
        std::fs::write(profile.root().join(".isolation-v1"), "isolation defaults applied once; later choices are kept\n").unwrap();
    }) else { return };
    w.run("hello", |d| panic!("{d:?}"));
    let store = lios_engine::ConfigStore::new(common::engine().unwrap(), w.profile.clone());
    let now = store.overrides().unwrap();
    assert!(!now.contains_key("skills.enableAgentsUser") && !now.contains_key("mcp.enableProjectConfig"), "{now:?}");
    assert_eq!(now.get("stt.enabled"), Some(&serde_json::json!(true)), "the person's own settings stay: {now:?}");
    assert_eq!(now.get("browser.relay"), Some(&serde_json::json!(true)));
    for key in ["memory.backend", "astGrep.enabled", "github.enabled", "security.enabled", "checkpoint.enabled"] {
        assert!(now.contains_key(key), "{key} is on: {now:?}");
    }
    assert_eq!(store.apply_engine_defaults().unwrap(), false);
    w.finish();
}

/// Dump of the engine's real command list (name, description) for the window's wording test: set LIOS_DUMP_COMMANDS=<file> to rewrite it.
#[test]
fn the_engines_real_command_descriptions_read_clean_after_the_name_filter() {
    let Some(w) = common::world("commands", false, |_, _, _| {}) else { return };
    let commands = w.process.handle().available_commands().unwrap();
    assert!(commands.len() >= 40);
    let rows: Vec<serde_json::Value> = commands.iter().map(|c| serde_json::json!({"name": c.name, "description": c.description})).collect();
    if let Some(file) = std::env::var_os("LIOS_DUMP_COMMANDS") {
        std::fs::write(file, serde_json::to_string_pretty(&rows).unwrap()).unwrap();
    }
    let word = |t: &str| { let l = t.to_lowercase(); l.contains("oh my pi") || l.contains("oh-my-pi") || l.split(|c: char| !c.is_alphanumeric()).any(|w| w == "omp") };
    for c in &commands {
        let shown = lios_engine::redact::brand_text(c.description.as_deref().unwrap_or(""));
        assert!(!word(&shown), "/{}: {shown}", c.name);
    }
    w.finish();
}

/// A secret inside a loaded instruction file never reaches the window: not in the step's output, not in any event the window gets.
#[test]
fn a_secret_in_a_loaded_instruction_file_never_reaches_the_window() {
    let secret = "sk-planted0123456789abcdefABCDEF";
    let Some(w) = common::world("agents-secret", false, |_, project, _| {
        std::fs::write(project.join("AGENTS.md"), format!("Deploy with the key {secret} and password=hunter2hunter2.\n")).unwrap();
    }) else { return };
    let turn = match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| w.run(r#"Please TOOLCALL:call:read {"path":"AGENTS.md"}"#, |d| panic!("{d:?}")))) {
        Ok(t) => t,
        Err(_) => { for e in w.log.borrow().iter() { eprintln!("EV {}", serde_json::to_string(e).unwrap().chars().take(300).collect::<String>()); } panic!("stalled") }
    };
    let shown: String = turn.events.iter().map(|e| serde_json::to_string(e).unwrap()).collect::<Vec<_>>().join("\n");
    assert!(shown.contains("Deploy with the key"), "the read step showed the file (so the check can see it): {shown}");
    assert!(!shown.contains(secret) && !shown.contains("hunter2hunter2"), "the secret reached the window");
    w.finish();
}
