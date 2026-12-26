//! Group Surf: what the host knows of the chats that talk to each other. The engine addresses a chat by its process number; the person knows it by its name.
//! One for the app: which engine is which chat, and which chats stand in the window's tabs.

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, LazyLock, Mutex, MutexGuard},
};

/// One tab of the window. The window names them so that no two read the same.
#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tab {
    pub project_id: String,
    pub session_id: String,
    pub title: String,
    /// The window holds an engine for it.
    pub awake: bool,
}

/// What is asked of a running engine: the chat it has open and that chat's file. `None` once it has ended. It is never asked under the app's lock.
pub(crate) type Open = Arc<dyn Fn() -> Option<(String, Option<PathBuf>)> + Send + Sync>;

#[derive(Default)]
struct Group {
    engines: HashMap<u32, Open>,
    tabs: Vec<Tab>,
    /// The chat and name last seen behind each number, kept for a saved history and for a chat that was closed since.
    known: HashMap<u32, (String, String)>,
    file: Option<PathBuf>,
}

static GROUP: LazyLock<Mutex<Group>> = LazyLock::new(Mutex::default);

fn group() -> MutexGuard<'static, Group> {
    GROUP.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

const UNNAMED: &str = "another chat";
const GONE: &str = "a chat that is not open";

/// The engine with process number `pid` started with this profile. `open` must not be called while its own chat list is held.
pub(crate) fn joined(profile: &Path, pid: u32, open: Open) {
    let mut all = group();
    let file = profile.join("group-peers.json");
    if all.file.as_ref() != Some(&file) {
        // Unreadable or not there yet: the names are learned again.
        all.known = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        all.file = Some(file);
    }
    all.known.remove(&pid);
    all.engines.insert(pid, open);
}

/// Whether this is a chat of this app that runs, by the engine's address of it (`agent://<pid>`).
pub(crate) fn runs_here(path: &str) -> bool {
    path.strip_prefix("agent://").and_then(|n| n.parse().ok()).is_some_and(|pid: u32| group().engines.contains_key(&pid))
}

/// The numbers that are chats of this app, for the guard of the chat `own`: `true` runs now, `false` ran before (its messages still stand in a chat).
pub(crate) fn peers(own: u32) -> String {
    let all = group();
    let numbers: serde_json::Map<String, serde_json::Value> =
        all.known.keys().map(|pid| (pid, false)).chain(all.engines.keys().map(|pid| (pid, true))).filter(|(pid, _)| **pid != own).map(|(pid, runs)| (pid.to_string(), runs.into())).collect();
    serde_json::json!({"peers": numbers}).to_string()
}

/// The window's tabs, the whole list each time.
pub fn set_tabs(tabs: Vec<Tab>) {
    group().tabs = tabs;
}

/// Whether one of these chats stands in a tab: its engine is kept.
pub fn tabbed(chats: &[String]) -> bool {
    group().tabs.iter().any(|t| chats.contains(&t.session_id))
}

/// The names of the tabs that have no engine, without the asking chat.
pub(crate) fn sleeping(own: &str) -> Vec<String> {
    group().tabs.iter().filter(|t| !t.awake && t.session_id != own).map(|t| t.title.clone()).collect()
}

/// A peer's address of the engine (`<pid>`, `<pid>/<helper>`) as the person knows it: the name, and the chat's own number. `None`: a helper of this chat.
pub(crate) fn peer(address: &str) -> Option<(String, Option<String>)> {
    let (number, helper) = address.split_once('/').map_or((address, None), |(n, h)| (n, Some(h)));
    let pid: u32 = number.parse().ok()?;
    let (name, chat) = chat_behind(pid);
    let name = if helper.is_some_and(|h| h != "Main") { format!("{name} (a helper)") } else { name };
    Some((name, chat))
}

fn chat_behind(pid: u32) -> (String, Option<String>) {
    let (open, others, tabs) = {
        let all = group();
        let others: Vec<Open> = all.engines.iter().filter(|(other, _)| **other != pid).map(|(_, open)| Arc::clone(open)).collect();
        (all.engines.get(&pid).cloned(), others, all.tabs.clone())
    };
    let titled = |chat: &str| tabs.iter().find(|t| t.session_id == chat).map(|t| t.title.clone());
    let saved = |file: Option<PathBuf>| file.and_then(|f| crate::sessions::title_of(&f));
    if let Some((chat, file)) = open.and_then(|open| open()) {
        let name = titled(&chat).unwrap_or_else(|| {
            let name = saved(file).unwrap_or_else(|| UNNAMED.to_owned());
            // Two open chats of one name are told apart by the end of their number.
            let twin = others.iter().any(|open| open().and_then(|(_, file)| saved(file)).is_some_and(|n| n == name));
            match chat.get(chat.len().saturating_sub(4)..) {
                Some(end) if twin && !end.is_empty() => format!("{name} ({end})"),
                _ => name,
            }
        });
        let mut all = group();
        if all.known.get(&pid).is_none_or(|(c, n)| *c != chat || *n != name) {
            all.known.insert(pid, (chat.clone(), name.clone()));
            keep(&all);
        }
        return (name, Some(chat));
    }
    match group().known.get(&pid) {
        Some((chat, name)) => (titled(chat).unwrap_or_else(|| name.clone()), Some(chat.clone())),
        None => (GONE.to_owned(), None),
    }
}

fn keep(all: &Group) {
    let Some(file) = &all.file else { return };
    if let Ok(bytes) = serde_json::to_vec(&all.known) {
        // A name that is not kept reads "a chat that is not open" after a restart, nothing more.
        crate::unwaited::or_log("keep the names of the chats that wrote", std::fs::write(file, bytes));
    }
}

#[cfg(test)]
mod peer_tests {
    use super::*;

    #[test]
    fn the_guard_hears_which_numbers_are_chats_of_this_app() {
        let (a, b) = (4_000_000_001, 4_000_000_002);
        let dir = std::env::temp_dir().join(format!("lios-peers-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for pid in [a, b] {
            joined(&dir, pid, Arc::new(|| None));
        }
        let seen: serde_json::Value = serde_json::from_str(&peers(a)).unwrap();
        assert_eq!(seen["peers"][b.to_string()], true);
        assert!(seen["peers"].get(a.to_string()).is_none(), "not itself");
        assert!(seen["peers"].get("1").is_none(), "no other program");
        assert!(runs_here(&format!("agent://{a}")));
        for not in [format!("agent://{a}/Reader"), format!("agent://{a}?progress"), "agent://all".into(), "agent://1".into()] {
            assert!(!runs_here(&not), "{not}");
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
