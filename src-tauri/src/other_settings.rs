//! What other AI programs on this computer were told and given (`lios_engine::other_settings`): the list, and one thing copied over at a press.

use lios_engine::other_settings::{self, Brought, Kind, OtherSetting};
use tauri::{AppHandle, State};

use crate::{ipc::mcp_reload, state::AppState, suite_secrets::profile};

fn home() -> Result<std::path::PathBuf, String> {
    lios_engine::home_dir().ok_or_else(|| "The folder of the other program was not found.".into())
}

async fn aside<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[tauri::command]
pub fn other_settings_programs() -> Vec<&'static str> {
    home().map(|home| other_settings::other_settings_programs(&home)).unwrap_or_default()
}

#[tauri::command]
pub async fn other_settings(app: AppHandle, source: String) -> Result<Vec<OtherSetting>, String> {
    aside(move || other_settings::look(&home()?, &profile(&app)?, &source)).await
}

/// Copies one thing. A tool server that is whole starts at once in the open chats, as one that is added by hand does; one that waits for a key starts
/// when the key is saved.
#[tauri::command]
pub async fn bring_setting(app: AppHandle, state: State<'_, AppState>, source: String, kind: Kind, name: String) -> Result<Brought, String> {
    let brought = aside(move || other_settings::bring(&home()?, &profile(&app)?, &source, kind, &name)).await?;
    if kind == Kind::Server && !brought.off && brought.keys.is_empty() {
        mcp_reload(&state);
    }
    Ok(brought)
}
