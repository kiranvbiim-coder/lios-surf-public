//! A model on this computer (llama.cpp, Ollama, LM Studio) wants no key. With none saved the chat starts all the same, the server is asked and its answer comes.

mod common;

use std::time::Duration;

use common::*;
use lios_engine::{EndpointConfig, EngineProcess, LaunchConfig, ModelRef};

#[test]
fn a_local_server_without_a_key_is_asked_and_its_answer_stands_in_the_chat() {
    let Some(w) = world("local-server", false, |_, _, _| {}) else { return };
    let _ = w.process.shutdown(Duration::from_secs(15));
    // As the app writes it for an own endpoint without a key: the address itself, nothing between.
    let endpoint = EndpointConfig {
        provider: "custom".into(),
        model_id: "llama-local".into(),
        model_name: "Llama on this computer".into(),
        base_url: w.provider.base_url(),
        context_window: 128_000,
        max_tokens: 8_192,
    };
    let name = w.profile.write_endpoint(&endpoint).unwrap();
    let model = ModelRef { provider: name, id: "llama-local".into() };
    let before = w.provider.requests().len();
    let (process, _events) = EngineProcess::start(LaunchConfig {
        binary: engine().unwrap(),
        profile: w.profile.clone(),
        cwd: Some(w.project.clone()),
        model: Some(model.clone()),
        api_key: None,
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: w.permissions.clone(),
    })
    .unwrap();
    let handle = process.handle();
    handle.open_session(&w.profile.sessions_dir(), Some(&model), None).unwrap();
    let done = handle.prompt("hello from this computer", Duration::from_secs(60)).unwrap();
    assert_eq!(done.status.as_deref(), Some("completed"), "{done:?}");
    assert!(done.assistant_text.as_deref().is_some_and(|t| !t.trim().is_empty()), "{done:?}");
    let asked = &w.provider.requests()[before..];
    let chat = asked.iter().find(|r| r.method == "POST").expect("the server was not asked");
    assert!(chat.body.to_string().contains("hello from this computer") && chat.body["model"] == "llama-local");
    let told = chat.authorization.clone().unwrap_or_default();
    assert!(!told.contains("synthetic-not-a-secret"), "the key of another server went along: {told}");
    let _ = process.shutdown(Duration::from_secs(15));
    let _ = std::fs::remove_dir_all(&w.root);
}
