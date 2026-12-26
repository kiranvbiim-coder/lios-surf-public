//! Which numbers of which sheets a document or a presentation uses (`src/office/link`): one JSON value in the app's data folder.

use std::path::PathBuf;

use lios_engine::safe_file;
use serde_json::Value;
use tauri::{AppHandle, Manager};

const WHAT: &str = "the list of numbers used from sheets";

fn file(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map(|dir| dir.join("office-links.json")).map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

/// Null while there is none. One that cannot be read is said, and the next change keeps it beside the new one.
#[tauri::command]
pub fn office_links(app: AppHandle) -> Result<Value, String> {
    Ok(safe_file::read(&file(&app)?).unwrap_or_else(|_| {
        safe_file::say_unreadable(WHAT, "It is kept as it is.");
        Value::Null
    }))
}

#[tauri::command]
pub fn keep_office_links(app: AppHandle, links: Value) -> Result<(), String> {
    safe_file::change(&file(&app)?, WHAT, || Value::Null, |all| *all = links).map_err(|e| lios_engine::redact::redact(&e.to_string()))
}
