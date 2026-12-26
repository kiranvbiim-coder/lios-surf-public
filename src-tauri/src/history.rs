//! The History tab's host side: the steps the assistant took in a project folder, and going back to one. The storage and the rules are in
//! `lios_engine::history`; this only finds the folder, runs the work off the window's thread and keeps the chat's events flowing into it.

use lios_engine::unwaited::or_log;
use std::{path::{Path, PathBuf}, sync::Mutex};

use lios_engine::{UiEvent, history};
use tauri::{AppHandle, Manager};

use crate::projects;

/// The folder of the chat that is open, so a message sent from the window is noted for the right folder.
static CURRENT: Mutex<Option<PathBuf>> = Mutex::new(None);

/// Follows one chat: starts the folder's history when the chat opens, and saves a step when a turn that changed files ends.
pub struct Watcher {
    folder: PathBuf,
    recorder: history::Recorder,
}

impl Watcher {
    pub fn start(folder: &str) -> Self {
        let folder = PathBuf::from(folder);
        *CURRENT.lock().unwrap_or_else(|e| e.into_inner()) = Some(folder.clone());
        // Best effort and off this thread: a folder that is too broad or too big says so in the History tab.
        let first = folder.clone();
        std::thread::spawn(move || {
            let _ = history::begin(&first); // ignored: the History tab asks again and says why there is none
        });
        Self { recorder: history::Recorder::new(&folder), folder }
    }

    pub fn observe(&mut self, event: &UiEvent) {
        if let Some(label) = self.recorder.observe(event) {
            let folder = self.folder.clone();
            std::thread::spawn(move || {
                or_log("keep this step in the history", history::record_turn(&folder, &label));
            });
        }
    }
}

/// Called with each message the person sends, before the assistant starts: notes it for the step's label and saves the person's own changes.
pub fn before_turn(message: &str) {
    let folder = CURRENT.lock().unwrap_or_else(|e| e.into_inner()).clone();
    if let Some(folder) = folder {
        or_log("keep the person's own changes in the history", history::before_turn(&folder, message));
    }
}

fn folder_of(app: &AppHandle, project_id: &str) -> Result<PathBuf, String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    Ok(PathBuf::from(projects::find(&data_dir, project_id)?.path))
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

#[tauri::command]
pub async fn history_view(app: AppHandle, project_id: String) -> Result<history::HistoryView, String> {
    let folder = folder_of(&app, &project_id)?;
    blocking(move || history::view(Path::new(&folder))).await
}

#[tauri::command]
pub async fn history_compare(app: AppHandle, project_id: String, step: String) -> Result<String, String> {
    let folder = folder_of(&app, &project_id)?;
    blocking(move || history::compare(&folder, &step)).await?
}

#[tauri::command]
pub async fn history_go_back(app: AppHandle, project_id: String, step: String) -> Result<history::HistoryView, String> {
    let folder = folder_of(&app, &project_id)?;
    blocking(move || history::go_back(&folder, &step)).await?
}
