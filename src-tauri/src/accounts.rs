//! The window's side of several accounts: what is left of each, using a saved reset, and which account the open chat keeps to. The rules are in
//! `lios_engine::accounts`; which accounts there are and signing out are in `ipc.rs`. Names go to the window only.

use lios_engine::accounts::{self, AccountMove, Reset, Usage};
use tauri::{AppHandle, Manager, State};

use crate::state::AppState;

fn say(e: impl ToString) -> String {
    lios_engine::redact::redact(&e.to_string())
}

async fn off_the_window<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(say)?
}

/// Asks every provider what each account has left. It takes some seconds and needs the internet, so only when the person asks.
#[tauri::command]
pub async fn picture_providers(app: AppHandle) -> Result<Vec<String>, String> {
    off_the_window(move || accounts::picture_providers(&crate::ipc::config_store(&app)?).map_err(say)).await
}

#[tauri::command]
pub async fn account_usage(app: AppHandle) -> Result<Vec<Usage>, String> {
    off_the_window(move || accounts::usage(&crate::ipc::config_store(&app)?).map_err(say)).await
}

#[tauri::command]
pub async fn account_resets(app: AppHandle) -> Result<Vec<Reset>, String> {
    off_the_window(move || accounts::resets(&crate::ipc::config_store(&app)?).map_err(say)).await
}

/// Uses one saved reset. The window asked first.
#[tauri::command]
pub async fn account_use_reset(app: AppHandle, provider: String, account: i64) -> Result<(), String> {
    off_the_window(move || accounts::spend_reset(&crate::ipc::config_store(&app)?, &provider, account).map_err(say)).await
}

/// The account the person chose for the open chat, by provider; a provider that is not named chooses by itself.
#[tauri::command]
pub fn account_kept(app: AppHandle, state: State<'_, AppState>, run: Option<u64>) -> Result<std::collections::BTreeMap<String, i64>, String> {
    let data_dir = app.path().app_local_data_dir().map_err(say)?;
    state.handle_or(run).ok().map(|h| h.leash().chat()).map_or(Ok(Default::default()), |chat| accounts::pins_of(&data_dir, &chat)).map_err(|_| "The accounts you chose for your chats could not be read.".into())
}

/// The open chat keeps to one account of its model's provider, or (`null`) chooses by itself again.
#[tauri::command]
pub async fn account_keep(app: AppHandle, state: State<'_, AppState>, provider: String, account: Option<i64>, run: Option<u64>) -> Result<(), String> {
    let handle = state.handle_or(run)?;
    let data_dir = app.path().app_local_data_dir().map_err(say)?;
    let chat = Some(handle.leash().chat());
    off_the_window(move || {
        handle.keep_to_account(account).map_err(say)?;
        chat.map_or(Ok(()), |chat| accounts::remember_pin(&data_dir, &chat, &provider, account))
    })
    .await
}

/// A typed `/session pin` chooses past the window.
pub fn heed_typed(app: &AppHandle, chat: Option<&str>, message: &str) {
    // Only to spare the look at the folder: the engine's side reads the words itself.
    if message.contains("/session")
        && let Ok(data_dir) = app.path().app_local_data_dir()
    {
        accounts::heed_typed(&data_dir, chat, message);
    }
}

/// The last time the open chat went on with another account: from which to which, by number, and when. For "Why" in the chat.
#[tauri::command]
pub fn account_moved(state: State<'_, AppState>, run: Option<u64>) -> Option<AccountMove> {
    state.handle_or(run).ok()?.account_move()
}
