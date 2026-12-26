//! A presentation of the chat's folder, opened on the slides screen. It becomes a chosen file of Office (office.rs), so it is read and saved like one the person picked.

use tauri::{AppHandle, Manager};

#[tauri::command]
pub fn slides_in_folder(app: AppHandle, project_id: String, path: String) -> Result<crate::office::Picked, String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let project = crate::projects::find(&data_dir, &project_id)?;
    let file = crate::files::confine(std::path::Path::new(&project.path), &path)?;
    if !file.extension().is_some_and(|e| e.eq_ignore_ascii_case("pptx")) {
        return Err("Only a PowerPoint file (.pptx) opens as slides.".into());
    }
    crate::office::keep(file)
}
