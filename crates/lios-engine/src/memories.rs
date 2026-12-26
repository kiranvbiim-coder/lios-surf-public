//! What the AI remembers from chat to chat, for the person to read, correct and take away. The engine keeps a book of memories for each folder
//! (`memories/mnemopi/banks/NAME/mnemopi.db` in its own folder) and changes them only through a tool of the AI; here it does so with the same code
//! (jobs/memories.js).

use std::{
    path::{Path, PathBuf},
    sync::{
        Mutex, PoisonError,
        atomic::{AtomicBool, Ordering},
    },
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{ConfigStore, EngineError, engine_job};

const JOB: &str = include_str!("jobs/memories.js");
const NOT_READ: &str = "What the AI remembers could not be read. Try again.";
const NOT_CHANGED: &str = "Nothing was changed. Try again.";
pub const NOT_CHECKED: &str = "What was kept before could not be checked for passwords and keys, so remembering is off. It is tried again at the next start.";
/// The same words the guard keeps out of memory (before-tool.js), for what was stored before it did.
const GUARD: &str = include_str!("before-tool.js");
/// Beside the books: stands for "what was stored here has passed the mask". While it stands nothing is checked again; what a build with the mask writes has
/// passed the guard. Restoring a backup takes it away (backup.rs).
pub const CHECKED: &str = "config/agent/memories/.checked-1";
/// Said in the chat too, once while the app runs.
const OFF_FOR_NOW: &str = "What LiOS remembered earlier could not be checked for passwords, so its memory is off for now.";
/// In the profile while the app holds remembering off because the check failed.
const HELD: &str = ".memory-held";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Memory {
    pub bank: String,
    /// `said`: kept as it was told; `summary`: written by the AI from several.
    pub store: String,
    pub id: String,
    pub text: String,
    pub at: String,
    /// The name of the folder it belongs to; empty when it holds everywhere.
    #[serde(default)]
    pub folder: String,
    /// Something in it is not shown (a key): then it can be taken away, not rewritten.
    #[serde(default)]
    pub hidden: bool,
}

/// `text`: the new words; without them the memory is forgotten. `was`: the words the person saw, so that a memory that changed since is left alone.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryChange {
    pub bank: String,
    pub store: String,
    pub id: String,
    pub was: Option<String>,
    pub text: Option<String>,
}

fn root(store: &ConfigStore) -> PathBuf {
    store.engine().1.root().join("config/agent/memories/mnemopi")
}

/// `My-workspace-38m1qkqiz75uf` is the book of the folder My-workspace.
fn folder_of(bank: &str) -> String {
    bank.rsplit_once('-').map_or("", |(name, _)| name).to_owned()
}

/// What older builds stored goes through the guard's own mask once, before a chat starts: changed rows are written again and the old words are wiped from
/// the files. Nothing else is taken away and no copy is kept. Where that fails, remembering stays off until a later start manages it.
///
/// What this build writes has passed the guard, so the note of the check stands for good: it is taken away only when a backup is restored (backup.rs).
pub(crate) fn check_stored(store: &ConfigStore) {
    // Chats that start together check once, one after the other.
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(PoisonError::into_inner);
    let profile = store.engine().1.root();
    let (marker, held, root) = (profile.join(CHECKED), profile.join(HELD), root(store));
    let skills = profile.join("config/agent/managed-skills");
    if marker.exists() && !held.exists() {
        return;
    }
    let ok = marker.exists() || {
        let done = (!root.exists() && !skills.exists()) || {
            let mask = GUARD.split_once("// ---- Nothing that opens a door").and_then(|(_, rest)| rest.split_once("// Every text of the call")).map(|(block, _)| block);
            mask.is_some_and(|mask| {
                let ask = json!({"op": "clean", "root": root.parent(), "skills": skills});
                engine_job::run(store, &JOB.replace("//__MASK__", &format!("//{mask}")), ask, NOT_CHECKED).is_ok_and(|job| job.said["done"] == true)
            })
        };
        done && std::fs::create_dir_all(marker.parent().unwrap_or(profile)).and_then(|()| std::fs::write(&marker, "")).is_ok()
    };
    // The file of the hold says what the setting was before, so that exactly that is put back. Who had memory off is left alone.
    let chosen = |key: &str| store.overrides().ok().map(|all| all.get(key).cloned());
    if ok {
        let Ok(was) = std::fs::read(&held) else { return };
        let was: Option<Value> = serde_json::from_slice(&was).unwrap_or_default();
        // Changed by the person meanwhile: their word stands.
        let done = match (chosen("memory.backend"), was) {
            (Some(Some(now)), was) if now == "off" => was.map_or_else(|| store.reset("memory.backend"), |v| store.set("memory.backend", &v)).is_ok(),
            (Some(_), _) => true,
            (None, _) => false,
        };
        if done {
            crate::unwaited::clear_scratch(&held);
        }
    } else if !held.exists() {
        let Some(was) = chosen("memory.backend") else { return };
        if was.as_ref().is_some_and(|v| v == "off") {
            return;
        }
        if std::fs::write(&held, serde_json::to_vec(&was).unwrap_or_default()).is_ok() && store.set("memory.backend", &json!("off")).is_err() {
            crate::unwaited::clear_scratch(&held);
        }
    }
    static TOLD: AtomicBool = AtomicBool::new(false);
    if !ok && held.exists() && !TOLD.swap(true, Ordering::SeqCst) {
        crate::safe_file::say(OFF_FOR_NOW.to_owned());
    }
}

/// Every memory that still holds, newest first, and whether there are more than are given.
pub fn memories(store: &ConfigStore) -> Result<(Vec<Memory>, bool), EngineError> {
    if store.engine().1.root().join(HELD).exists() {
        return Err(EngineError::Setting(NOT_CHECKED.into()));
    }
    let root = root(store);
    if !root.exists() {
        return Ok((Vec::new(), false));
    }
    let job = engine_job::run(store, JOB, json!({"op": "list", "root": root}), NOT_READ)?;
    let mut all: Vec<Memory> = serde_json::from_value(job.said["memories"].clone()).map_err(|_| EngineError::Setting(NOT_READ.into()))?;
    for memory in &mut all {
        let shown = crate::redact::redact(&memory.text);
        memory.hidden = shown != memory.text;
        memory.text = shown;
        memory.folder = folder_of(&memory.bank);
    }
    Ok((all, job.said["more"] == true))
}

/// Rewrites one memory or takes it away. `false`: it is not there any more, or not as the person saw it.
pub fn change_memory(store: &ConfigStore, change: &MemoryChange) -> Result<bool, EngineError> {
    if change.bank.contains(['/', '\\']) || change.bank == ".." {
        return Err(EngineError::Setting(NOT_CHANGED.into()));
    }
    let text = change.text.as_deref().map(str::trim);
    if text.is_some_and(str::is_empty) {
        return Err(EngineError::Setting("Write what the AI should remember, or forget it.".into()));
    }
    let ask = json!({"op": if text.is_some() { "change" } else { "forget" }, "root": root(store), "bank": change.bank, "store": change.store, "id": change.id, "was": change.was, "text": text});
    Ok(engine_job::run(store, JOB, ask, NOT_CHANGED)?.said["done"] == true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_book_is_named_after_its_folder() {
        assert_eq!(folder_of("My-workspace-38m1qkqiz75uf"), "My-workspace");
        assert_eq!(folder_of("default"), "");
        assert_eq!(folder_of(""), "");
    }
}
