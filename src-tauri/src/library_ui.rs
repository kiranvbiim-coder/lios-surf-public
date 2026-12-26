//! The Library screen's host side: thin commands over `lios_engine::library_screen`, run off the window's thread. The rules (what is listed, how a
//! switch is written, what an outside skill may do before it is allowed) are in the engine crate and are tested there against the real engine.

use std::path::PathBuf;

use lios_engine::{ConfigStore, Profile, library_screen as screen};
use tauri::{AppHandle, Manager};

use crate::projects;

struct Context {
    store: ConfigStore,
    profile: Profile,
    project: Option<PathBuf>,
}

fn context(app: &AppHandle, project_id: Option<&str>) -> Result<Context, String> {
    let hide = |e: String| lios_engine::redact::redact(&e);
    let data = app.path().app_local_data_dir().map_err(|e| hide(e.to_string()))?;
    let profile = Profile::create(&data.join("profile")).map_err(|e| hide(e.to_string()))?;
    let project = match project_id {
        Some(id) => Some(PathBuf::from(projects::find(&data, id)?.path)),
        None => None,
    };
    Ok(Context { store: ConfigStore::new(crate::state::engine_binary()?, profile.clone()), profile, project })
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

#[tauri::command]
pub async fn library_view(app: AppHandle, project_id: Option<String>) -> Result<screen::View, String> {
    let c = context(&app, project_id.as_deref())?;
    blocking(move || screen::view(&c.store, &c.profile, c.project.as_deref())).await
}

/// Switches an agent or skill on or off. It applies from the next chat.
#[tauri::command]
pub async fn library_switch(app: AppHandle, kind: String, name: String, on: bool) -> Result<(), String> {
    let c = context(&app, None)?;
    blocking(move || screen::set_on(&c.store, &c.profile, &kind, &name, on)).await?
}

/// Lists the skills of the person's other apps to the assistant, or keeps them for when one is asked for. It applies from the next chat.
#[tauri::command]
pub async fn library_list_other_apps(app: AppHandle, list: bool, source: Option<String>) -> Result<(), String> {
    let c = context(&app, None)?;
    blocking(move || screen::list_other_apps(&c.store, &c.profile, source.as_deref(), list)).await?
}

#[tauri::command]
pub async fn library_forget(app: AppHandle, name: String) -> Result<(), String> {
    let c = context(&app, None)?;
    blocking(move || screen::forget_learned(&c.profile, &name)).await?
}

#[tauri::command]
pub async fn library_outside_search(app: AppHandle, words: String) -> Result<Vec<screen::Found>, String> {
    let c = context(&app, None)?;
    blocking(move || screen::outside_search(&c.store, &words)).await?
}

#[tauri::command]
pub async fn library_outside_add(app: AppHandle, spec: String) -> Result<screen::Added, String> {
    let c = context(&app, None)?;
    blocking(move || screen::outside_add(&c.store, &c.profile, &spec)).await?
}

#[tauri::command]
pub async fn library_outside_allow(app: AppHandle, name: String) -> Result<(), String> {
    let c = context(&app, None)?;
    blocking(move || screen::outside_allow(&c.store, &c.profile, &name)).await?
}

#[tauri::command]
pub async fn library_outside_remove(app: AppHandle, name: String) -> Result<(), String> {
    let c = context(&app, None)?;
    blocking(move || screen::outside_remove(&c.store, &c.profile, &name)).await?
}
