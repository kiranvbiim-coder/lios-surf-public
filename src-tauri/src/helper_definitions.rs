//! The person's own helpers (`lios_engine::helper_definitions`): the list, writing one, and putting one into the computer's Trash.

use lios_engine::helper_definitions::{self, HelperDefinition, HelperWords};
use tauri::AppHandle;

use crate::suite_secrets::profile;

/// A file as the page saw it.
#[derive(serde::Deserialize)]
pub struct Seen {
    file: String,
    mark: String,
}

#[tauri::command]
pub fn own_helpers(app: AppHandle) -> Result<Vec<HelperDefinition>, String> {
    helper_definitions::helper_definitions(&profile(&app)?)
}

/// `was`: the one that is changed; none for a new one.
#[tauri::command]
pub fn save_own_helper(app: AppHandle, was: Option<Seen>, typed: HelperWords) -> Result<HelperDefinition, String> {
    helper_definitions::save_helper(&profile(&app)?, was.as_ref().map(|w| (w.file.as_str(), w.mark.as_str())), &typed)
}

#[tauri::command]
pub fn remove_own_helper(app: AppHandle, was: Seen) -> Result<(), String> {
    crate::trash::put(&helper_definitions::helper_file(&profile(&app)?, &was.file, &was.mark)?)
}
