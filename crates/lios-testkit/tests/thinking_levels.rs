//! The footer's thinking menu on the real pinned engine: a model that reasons offers `auto` among the levels the engine reports, choosing
//! one through `set_thinking_level` changes what `get_state` says, and the engine announces the change.

mod common;

use common::*;
use lios_engine::UiEvent;

#[test]
fn choosing_a_thinking_level_changes_the_chats_state_for_a_model_that_offers_auto() {
    let Some(w) = world("thinking-levels", false, |profile, _, _| {
        let path = profile.root().join("config/agent/models.yml");
        let text = std::fs::read_to_string(&path).unwrap().replace("reasoning: false", "reasoning: true");
        std::fs::write(path, text).unwrap();
    }) else {
        return;
    };
    let handle = w.process.handle();
    let view = handle.session_view().unwrap();
    let levels: Vec<String> = view["thinkingLevels"].as_array().expect("the engine lists levels for a reasoning model").iter().filter_map(|l| l.as_str().map(str::to_owned)).collect();
    assert!(levels.iter().any(|l| l == "auto"), "a reasoning model offers auto: {levels:?}");
    let current = view["configuredThinkingLevel"].as_str().or(view["thinkingLevel"].as_str()).unwrap().to_owned();
    let other = levels.iter().find(|l| **l != current && l.as_str() != "auto").expect("a second level to choose").clone();

    handle.set_thinking_level(&other).unwrap();
    let after = handle.session_view().unwrap();
    assert_eq!(after["configuredThinkingLevel"].as_str().or(after["thinkingLevel"].as_str()), Some(other.as_str()), "{after}");

    handle.set_thinking_level("auto").unwrap();
    let after = handle.session_view().unwrap();
    assert_eq!(after["configuredThinkingLevel"], "auto", "{after}");
    assert_eq!(after["thinkingLevels"], view["thinkingLevels"], "the list does not change with the choice");

    std::thread::sleep(std::time::Duration::from_millis(500));
    let mut changes = 0;
    while let Some(e) = w.events.try_recv() {
        if matches!(e, UiEvent::SessionChanged { thinking_level: Some(_), .. }) {
            changes += 1;
        }
    }
    assert!(changes >= 1, "the engine announced the change");
}
