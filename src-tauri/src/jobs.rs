//! The saved jobs of the window (`src/jobs`): the list in `<app data>/jobs/`.

use std::path::PathBuf;

use lios_engine::saved_jobs::{self, SavedJob};
use tauri::{AppHandle, Manager, State};

use crate::{projects, state::AppState, usage_caps};

/// Ends the loop of this chat.
#[tauri::command]
pub async fn stop_repeating(state: State<'_, AppState>, run: u64) -> Result<(), String> {
    let chat = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || chat.stop_repeating().map_err(|e| lios_engine::redact::redact(&e.to_string())))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

fn said(e: std::io::Error) -> String {
    lios_engine::redact::redact(&e.to_string())
}

#[tauri::command]
pub fn saved_jobs(app: AppHandle) -> Result<Vec<SavedJob>, String> {
    Ok(saved_jobs::list(&data_dir(&app)?))
}

#[tauri::command]
pub fn save_job(app: AppHandle, job: SavedJob) -> Result<SavedJob, String> {
    let data = data_dir(&app)?;
    if job.daily_at.is_some() {
        let folder = projects::find(&data, &job.project_id)?;
        let limit = usage_caps::caps_for_start(&data, &folder.path, None);
        if limit.stop_cents.is_none() && limit.stop_requests.is_none() {
            return Err("A time can be saved only when the folder of this job has a usage limit.".to_owned());
        }
    }
    saved_jobs::save(&data, job).map_err(said)
}

#[tauri::command]
pub fn mark_job_run(app: AppHandle, id: String, at: Option<u64>, session_id: Option<String>, failed: bool, cost_micro: Option<u64>, over: bool) -> Result<(), String> {
    saved_jobs::mark_run(&data_dir(&app)?, &id, at, session_id, failed, cost_micro, over).map_err(said)
}

#[tauri::command]
pub fn mark_job_timed(app: AppHandle, id: String, day: String, not_run: Option<String>) -> Result<(), String> {
    saved_jobs::mark_timed(&data_dir(&app)?, &id, day, not_run).map_err(said)
}

/// When the saved jobs ran or did not, the last 14 days, the oldest first.
#[tauri::command]
pub fn job_runs(app: AppHandle) -> Result<Vec<saved_jobs::RunNote>, String> {
    Ok(saved_jobs::runs(&data_dir(&app)?))
}

#[tauri::command]
pub fn mark_job_missed(app: AppHandle, id: String, days: Vec<String>, why: String) -> Result<(), String> {
    saved_jobs::note_missed(&data_dir(&app)?, &id, &days, &why).map_err(said)
}

/// At the start: a run that was never ended was cut off when the program closed.
pub fn end_cut_off(app: &AppHandle) {
    if let Err(e) = data_dir(app).and_then(|data| saved_jobs::end_begun(&data).map_err(said)) {
        eprintln!("jobs: {e}");
    }
}

#[tauri::command]
pub fn night_stop(app: AppHandle) -> Result<Option<u32>, String> {
    saved_jobs::night_stop(&data_dir(&app)?).map_err(said)
}

#[tauri::command]
pub fn set_night_stop(app: AppHandle, cents: Option<u32>) -> Result<(), String> {
    saved_jobs::set_night_stop(&data_dir(&app)?, cents).map_err(said)
}

#[tauri::command]
pub fn delete_job(app: AppHandle, id: String) -> Result<(), String> {
    saved_jobs::delete(&data_dir(&app)?, &id).map_err(said)
}
