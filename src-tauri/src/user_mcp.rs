//! What the tool servers screen adds to the engine's own server files (`lios_engine::mcp_servers`): a program with settings and keys, whether a server
//! works and how many tools it gives, and the key fields. A key is typed into the app's secret field and goes to the computer's password store and
//! nowhere else; nothing here returns a value, only whether a key is saved (see `lios_engine::user_mcp` for how the engine gets it).

use std::{collections::BTreeMap, time::Duration};

use lios_engine::{
    mcp_servers::Scope,
    redact::redact,
    secrets::{self, SuiteSecretStore},
    user_mcp::{self, ServerStatus, suite_id},
};
use serde::Serialize;
use tauri::{AppHandle, State};

use crate::{
    ipc::{mcp_file, mcp_reload},
    state::AppState,
    suite_secrets::{profile, store},
};

/// One key of one server: its name and whether it is saved. There is no field for the value.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct KeyView {
    pub id: String,
    pub set: bool,
}

fn plain(e: impl ToString) -> String {
    redact(&e.to_string())
}

pub fn views(states: Vec<(String, bool)>) -> Vec<KeyView> {
    states.into_iter().map(|(id, set)| KeyView { id, set }).collect()
}

/// Forgets a removed server's keys (called by the remove command, before the entry goes).
pub fn forget(app: &AppHandle, project_id: &str, scope: Scope, name: &str) {
    if let (Ok(file), Ok(p)) = (mcp_file(app, project_id, scope), profile(app)) {
        user_mcp::forget_keys(&p, &file, name, store());
    }
}

/// Starts the server and asks for its tools. Takes up to ten seconds, so it runs off the interface thread.
#[tauri::command]
pub async fn mcp_status(app: AppHandle, project_id: String, scope: Scope, name: String) -> Result<ServerStatus, String> {
    let file = mcp_file(&app, &project_id, scope)?;
    let p = profile(&app)?;
    tauri::async_runtime::spawn_blocking(move || user_mcp::check_entry(&p, &file, &name, store(), Duration::from_secs(10))).await.map_err(plain)
}

/// Adds a program with settings (plain `NAME=value`) and the NAMES of its keys. The values of the keys come later, from the secret fields.
#[tauri::command]
pub fn mcp_add_program(app: AppHandle, state: State<'_, AppState>, project_id: String, scope: Scope, name: String, command_line: String, env: BTreeMap<String, String>, keys: Vec<String>) -> Result<(), String> {
    let words = lios_engine::mcp_servers::split_words(&command_line);
    let file = mcp_file(&app, &project_id, scope)?;
    user_mcp::add_program_with_keys(&profile(&app)?, &file, &name, words.first().map_or("", String::as_str), words.get(1..).unwrap_or_default(), &env, &keys)?;
    mcp_reload(&state);
    Ok(())
}

#[tauri::command]
pub fn mcp_keys(app: AppHandle, project_id: String, scope: Scope, name: String) -> Result<Vec<KeyView>, String> {
    Ok(views(user_mcp::key_states(&mcp_file(&app, &project_id, scope)?, &name, store())))
}

fn declared(file: &std::path::Path, name: &str, key: &str) -> Result<(), String> {
    if user_mcp::key_states(file, name, store()).iter().any(|(k, _)| k == key) { Ok(()) } else { Err("That server does not ask for this key.".into()) }
}

fn remember(p: &lios_engine::Profile, file: &std::path::Path, name: &str) -> Result<Vec<KeyView>, String> {
    let states = user_mcp::key_states(file, name, store());
    let saved = states.iter().filter(|(_, set)| *set).map(|(k, _)| k.clone()).collect();
    secrets::remember_saved_names(&p.suite_state_dir(&suite_id(name)), &saved).map_err(|_| "Couldn't remember which keys are saved.".to_owned())?;
    Ok(views(states))
}

/// Saves one key (checked, then to the password store and nowhere else). The answer says which keys are saved, never a value.
#[tauri::command]
pub fn mcp_key_set(app: AppHandle, state: State<'_, AppState>, project_id: String, scope: Scope, name: String, key: String, value: String) -> Result<Vec<KeyView>, String> {
    let file = mcp_file(&app, &project_id, scope)?;
    declared(&file, &name, &key)?;
    let value = secrets::check_value(&value)?;
    store().set(&suite_id(&name), &key, &value).map_err(plain)?;
    #[cfg(debug_assertions)]
    if secrets::dev_store_selected() {
        // SAFETY: development runs only (see suite_secrets.rs); set before the next engine starts.
        unsafe { std::env::set_var(secrets::dev_variable(&suite_id(&name), &key), &value) };
    }
    let out = remember(&profile(&app)?, &file, &name)?;
    mcp_reload(&state);
    Ok(out)
}

#[tauri::command]
pub fn mcp_key_clear(app: AppHandle, state: State<'_, AppState>, project_id: String, scope: Scope, name: String, key: String) -> Result<Vec<KeyView>, String> {
    let file = mcp_file(&app, &project_id, scope)?;
    declared(&file, &name, &key)?;
    store().delete(&suite_id(&name), &key).map_err(plain)?;
    let out = remember(&profile(&app)?, &file, &name)?;
    mcp_reload(&state);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_view_says_whether_a_key_is_saved_and_has_no_place_for_its_value() {
        let shown = serde_json::to_string(&views(vec![("NOTES_API_KEY".into(), true), ("OTHER_KEY".into(), false)])).unwrap();
        assert_eq!(shown, r#"[{"id":"NOTES_API_KEY","set":true},{"id":"OTHER_KEY","set":false}]"#);
    }
}
