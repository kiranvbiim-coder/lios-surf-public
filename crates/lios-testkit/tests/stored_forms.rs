//! Going back from 17 to 16.1 and forward again keeps everything (FIX 17-33). One file, built from BOTH versions; what only 17 can write is in `only17`
//! (16.1 gets an empty one). `scripts/forms/run.sh` gives each build the SAME copied data folder, in turn, and compares what each of them saw.
//! Ignored on its own: it needs that folder. LIOS_FORMS_DATA the app's data folder, LIOS_FORMS_OUT where to write, LIOS_FORMS_STEP a word for this pass.

#![cfg(unix)] // the pass in the middle is 16.1 on a Mac, and a chat is cut off by ending the program

mod common;
mod only17;

use std::path::PathBuf;
use std::time::Duration;

use common::*;
use lios_engine::{ConfigStore, EndpointConfig, EngineProcess, LaunchConfig, ModelRef, Permissions, Profile, Secret, saved_chat::read_chat, session_ops};
use lios_testkit::Provider;
use serde_json::{Value, json};

fn var(name: &str) -> PathBuf {
    PathBuf::from(std::env::var_os(name).unwrap_or_else(|| panic!("{name} is not set")))
}

#[test]
#[ignore = "needs a copied data folder: scripts/forms/run.sh"]
fn this_version_reads_everything_and_goes_on() {
    let (data, out, step) = (var("LIOS_FORMS_DATA"), var("LIOS_FORMS_OUT"), std::env::var("LIOS_FORMS_STEP").unwrap());
    let root = data.join("profile");
    let agent = root.join("config/agent");
    let blobs = agent.join("blobs");
    let binary = engine().unwrap();
    let profile = Profile::create(&root).unwrap();
    let project = data.join("My workspace").canonicalize().unwrap();
    let sessions = std::fs::read_dir(profile.sessions_dir()).unwrap().flatten().map(|e| e.path()).find(|p| p.is_dir()).expect("the workspace's chats");
    let store = ConfigStore::new(binary.clone(), profile.clone());
    let undo_ids = || -> Vec<String> {
        let mut ids: Vec<String> = std::fs::read_dir(root.join("file-undo")).into_iter().flatten().flatten()
            .filter_map(|e| serde_json::from_slice::<Value>(&std::fs::read(e.path().join("manifest.json")).ok()?).ok()?["call_id"].as_str().map(str::to_owned)).collect();
        ids.sort();
        ids
    };

    // What is there before this version writes anything, by its own reading.
    let listed = lios_engine::list_sessions(&sessions);
    let chats: Vec<Value> = listed.iter().map(|s| match read_chat(&s.file, &blobs, &project) {
        Ok(entries) => json!({"id": s.id, "title": s.title, "entries": entries}),
        Err(e) => json!({"id": s.id, "title": s.title, "unreadable": e.to_string()}),
    }).collect();
    let undo: Vec<Value> = undo_ids().iter().map(|id| json!({"id": id, "can": profile.can_undo_file_change(id)})).collect();
    let mut seen = json!({"step": step, "chats": chats, "pins": session_ops::pinned(&agent), "undo": undo, "settings": store.overrides().unwrap(),
        "model": lios_engine::signin::saved_model(&data, None).map(|m| m.selector()), "own": only17::seen(&data, &root, &project)});

    let provider = Provider::start().unwrap();
    profile.write_endpoint(&EndpointConfig { provider: "fixture".into(), model_id: "lios-fixture".into(), model_name: "fixture".into(),
        base_url: provider.base_url(), context_window: 200_000_000, max_tokens: 1_000 }).unwrap();
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let permissions = Permissions::default();
    permissions.set(lios_engine::PermissionMode::Project);
    permissions.set_shell_for_new_chats(true);
    permissions.set_governance(profile.governance());
    permissions.act_on_its_own(true);
    let start = || EngineProcess::start(LaunchConfig { binary: binary.clone(), profile: profile.clone(), cwd: Some(project.clone()), model: Some(model.clone()),
        api_key: Some(Secret::new("synthetic-not-a-secret")), text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES, ready_timeout: Duration::from_secs(90),
        permissions: permissions.clone() }).unwrap();

    // The real engine opens every chat, and shows what the file alone shows.
    let (process, events) = start();
    let handle = process.handle();
    let mut opened = Vec::new();
    for s in &listed {
        let result = handle.open_session(&sessions, Some(&model), Some(&s.id)).map(|o| (o.resumed, serde_json::to_value(handle.history().unwrap()).unwrap()));
        opened.push(match result {
            Ok((resumed, history)) => json!({"id": s.id, "resumed": resumed, "entries": history}),
            Err(e) => json!({"id": s.id, "failed": e.to_string()}),
        });
    }
    seen["opened"] = json!(opened);
    std::fs::write(&out, serde_json::to_vec_pretty(&seen).unwrap()).unwrap();

    // Now it works: a chat of its own with a turn, a changed file, a name and a pin; and one turn more in every chat an earlier pass began.
    let w = World { permissions: permissions.clone(), root: root.clone(), project: project.clone(), outside: root.clone(), profile: profile.clone(), provider, process, events, log: Default::default() };
    for s in listed.iter().filter(|s| s.title.starts_with("forms ")) {
        assert!(w.process.handle().open_session(&sessions, Some(&model), Some(&s.id)).unwrap().resumed);
        let turn = w.run(&format!("Please say hello from {step}"), approve);
        assert!(turn.events.iter().any(|e| matches!(e, lios_engine::UiEvent::PromptResult { .. })), "{} goes on", s.title);
    }
    let id = w.process.handle().open_session(&sessions, Some(&model), None).unwrap().id;
    w.run(&format!("Please say hello, first words of {step}"), approve);
    w.run(&format!("Please TOOLCALL:write:forms-{step}.txt"), approve);
    assert!(project.join(format!("forms-{step}.txt")).exists(), "the file was written");
    // Leaves the chat, so its name is written into a file nobody holds.
    w.process.handle().open_session(&sessions, Some(&model), None).unwrap();
    session_ops::rename_saved(&sessions, &id, &format!("forms {step}"), "2026-12-23T08:00:00.000Z", &format!("name-{step}")).unwrap();
    session_ops::set_pinned(&agent, &id, true).unwrap();
    store.set("autolearn.enabled", &json!(step.len() % 2 == 0)).unwrap();
    store.set("autolearn.enabled", &json!(true)).unwrap();
    let report = w.process.shutdown(Duration::from_secs(20));
    println!("closed: {report:?}");
    only17::work(&data, &root, &project, &sessions, &model, &step, &start);
}
