//! What the settings page says of a setting, asked of the REAL pinned engine: a saved key is known to be there and never shown, and a change holds in the
//! chat that is open.

mod common;

use std::time::{Duration, Instant};

use common::*;
use lios_engine::{ConfigStore, UiEvent};
use serde_json::json;

/// A key of an earlier version stands in the settings (put there as that version did it). None can be written any more, whoever asks; each can be taken away.
#[test]
fn the_window_learns_that_a_key_is_saved_and_nothing_else_about_it_and_none_can_be_written() {
    const KEYS: [&str; 3] = ["live.apiKey", "searxng.token", "searxng.basicPassword"];
    let Some(w) = world("settings-secret", false, |_, _, _| {}) else { return };
    let store = ConfigStore::new(engine().unwrap(), w.profile.clone());
    let file = || std::fs::read_to_string(w.profile.root().join("config/agent/config.yml")).unwrap_or_default();
    for name in KEYS.into_iter().chain(["images.urls.credentials"]) {
        for value in [json!("plantedkey"), json!({"imgur": "plantedkey"}), json!(["plantedkey"]), json!({"key": "plantedkey"})] {
            let e = store.set(name, &value).unwrap_err().to_string();
            assert!(e.contains(lios_engine::NO_SAFE_PLACE) && !e.contains("planted"), "{name}: {e}");
        }
    }
    assert!(!file().contains("planted"), "a key was written into the settings");
    let mut seen = Vec::new();
    for key in ["plantedkey-0123456789", "k"] {
        for name in KEYS {
            store.omp(&["config", "set", name, key]).unwrap();
        }
        store.omp(&["config", "set", "images.urls.credentials", &json!({"imgur": key}).to_string()]).unwrap();
        store.set("retry.maxRetries", &json!(7)).unwrap();
        let all = store.overrides().unwrap();
        let sent = serde_json::to_string(&all).unwrap();
        assert!(!sent.contains("planted"), "a part of the key reached the window");
        for name in KEYS {
            assert_eq!(all.get(name), Some(&json!({"saved": true})), "{name} is not said to be saved: {sent}");
        }
        assert_eq!(all["images.urls.credentials"], json!({"saved": true, "names": ["imgur"]}), "for which services is told, the keys are not");
        assert_eq!(all["retry.maxRetries"], 7, "what is no key is shown as it is");
        seen.push(sent);
    }
    assert_eq!(seen[0], seen[1], "how long a key is can be seen");
    store.omp(&["config", "set", "images.urls.credentials", "{}"]).unwrap();
    assert_ne!(store.overrides().unwrap().get("images.urls.credentials"), Some(&json!({"saved": true})), "an empty one is said to be saved");
    for name in KEYS {
        store.reset(name).unwrap();
        assert!(!store.overrides().unwrap().contains_key(name), "{name}: a key that was taken away is gone");
    }
    w.finish();
}

/// What a command answers that runs without the model (it ends without a result of its own).
fn says(w: &World, line: &str) -> String {
    while w.events.try_recv().is_some() {}
    w.process.handle().prompt(line, Duration::from_secs(30)).unwrap();
    let mut said = String::new();
    while let Ok(event) = w.events.recv_timeout(Duration::from_millis(700)) {
        if let UiEvent::CommandOutput { text } = event {
            said.push_str(&text);
        }
    }
    said
}

#[test]
fn a_changed_setting_holds_in_the_chat_that_is_open() {
    let Some(w) = world("settings-now", false, |_, _, _| {}) else { return };
    let store = ConfigStore::new(engine().unwrap(), w.profile.clone());
    let mut wrong = Vec::new();
    for (name, value, line, before, after) in [
        ("extendedContext", json!(true), "/extended-context status", "is off", "is on"),
        ("skillful", json!(false), "/skillful status", "listing: on", "listing: off"),
    ] {
        assert!(says(&w, line).contains(before));
        store.set(name, &value).unwrap();
        let end = Instant::now() + Duration::from_secs(12);
        let mut last = says(&w, line);
        while !last.contains(after) && Instant::now() < end {
            std::thread::sleep(Duration::from_millis(500));
            last = says(&w, line);
        }
        eprintln!("NOW {name}: {last}");
        if !last.contains(after) {
            wrong.push(format!("{name}: {last}"));
        }
    }
    w.finish();
    assert!(wrong.is_empty(), "{wrong:#?}");
}
