//! Which chats have Team mode switched on. Off for every chat until the person switches it on; the setting takes effect when the
//! chat's engine starts, so the window reopens the chat after a change.

use std::{collections::BTreeSet, path::Path, sync::atomic::Ordering};

use tauri::{AppHandle, Manager, State};

use crate::state::AppState;

const FILE: &str = "team-chats.json";

fn chats(data_dir: &Path) -> BTreeSet<String> {
    lios_engine::safe_file::read(&data_dir.join(FILE)).unwrap_or_default()
}

pub fn is_on(data_dir: &Path, session: &str) -> bool {
    chats(data_dir).contains(session)
}

pub fn remember(data_dir: &Path, session: &str, on: bool) -> Result<(), String> {
    if is_on(data_dir, session) == on {
        return Ok(());
    }
    lios_engine::safe_file::change(&data_dir.join(FILE), "Which chats use helpers", BTreeSet::new, |all: &mut BTreeSet<String>| {
        if on { all.insert(session.to_owned()) } else { all.remove(session) };
    })
    .map_err(|_| "The choice of helpers could not be saved.".to_owned())
}

/// `session_id` is the chat to change; `None` is the next new chat (one with no messages yet has nothing to reopen).
#[tauri::command]
pub fn set_team_mode(app: AppHandle, state: State<'_, AppState>, session_id: Option<String>, on: bool) -> Result<(), String> {
    match session_id {
        Some(id) => remember(&app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?, &id, on),
        None => {
            state.team_next.store(on, Ordering::SeqCst);
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn team_mode_is_off_until_switched_on_and_is_remembered_per_chat() {
        let dir = std::env::temp_dir().join(format!("lios-team-chats-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        assert!(!is_on(&dir, "a"));
        remember(&dir, "a", true).unwrap();
        assert!(is_on(&dir, "a") && !is_on(&dir, "b"));
        remember(&dir, "a", false).unwrap();
        assert!(!is_on(&dir, "a"));
        let _ = fs::remove_dir_all(&dir);
    }
}
