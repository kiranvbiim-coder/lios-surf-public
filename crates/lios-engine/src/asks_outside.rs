//! What the engine asks of the internet by itself, and what only a press of the person does (Quinn, 24 December 2026). The model lists are held back by our hook
//! (`before-tool.js`); here are the two things it asks a package service for, and the press.

use std::{path::Path, time::{Duration, SystemTime, UNIX_EPOCH}};

use crate::{ConfigStore, EngineError};

/// Many services are asked, some slow.
const LOOKING: Duration = Duration::from_secs(180);
const CODEX_VERSION: &str = "codex-client-version.json";

/// The engine asks registry.npmjs.org for the newest version of another program, to give it as its own to one service, unless it did in the last six hours. It is
/// told that it just did: with the version it found last, or none, and then it takes the one it came with.
pub(crate) fn no_version_asked(agent_dir: &Path) {
    let file = agent_dir.join(CODEX_VERSION);
    let known = crate::safe_file::read::<serde_json::Value>(&file).ok().and_then(|v| v["version"].as_str().map(str::to_owned));
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |t| t.as_millis() as u64);
    let text = serde_json::json!({"version": known.unwrap_or_else(|| "0.0.0".into()), "checkedAt": now}).to_string();
    crate::unwaited::or_log("keep the engine from asking for a version", crate::safe_file::write(&file, text.as_bytes()));
}

/// Whether what the memory needs to find things by meaning is on this computer. Without it the engine would fetch it from registry.npmjs.org at its start.
pub(crate) fn memory_model_is_here(config_dir: &Path) -> bool {
    config_dir.join("cache").join("fastembed-runtime").read_dir().is_ok_and(|mut all| all.next().is_some())
}

/// The person's press: the engine's own `models refresh`. The lists are kept on this computer, and the next chat has them.
pub fn look_for_models(store: &ConfigStore) -> Result<(), EngineError> {
    store.omp_within(&["models", "refresh", "--no-extensions", "--json"], LOOKING).map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_version_found_last_is_kept_and_none_is_asked_for() {
        let dir = std::env::temp_dir().join(format!("lios-no-version-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let read = || crate::safe_file::read::<serde_json::Value>(&dir.join(CODEX_VERSION)).unwrap();
        no_version_asked(&dir);
        assert_eq!(read()["version"], "0.0.0");
        std::fs::write(dir.join(CODEX_VERSION), r#"{"version":"0.180.1","checkedAt":5}"#).unwrap();
        no_version_asked(&dir);
        assert!(read()["version"] == "0.180.1" && read()["checkedAt"].as_u64().unwrap() > 1_700_000_000_000);
        assert!(!memory_model_is_here(&dir));
        std::fs::create_dir_all(dir.join("cache/fastembed-runtime/x")).unwrap();
        assert!(memory_model_is_here(&dir));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
