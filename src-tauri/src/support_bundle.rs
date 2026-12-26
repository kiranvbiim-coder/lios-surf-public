//! Settings > Help > Make a support file. The zip is built by `lios_engine::support` (every text cleaned on its way in);
//! here: where the data is, which Suites there are, and where the file goes (the person's Downloads folder).

use lios_engine::support::{self, SuiteStatus};
use serde::Serialize;
use tauri::{AppHandle, Manager};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SupportFile {
    /// The file's name, never its path.
    pub file_name: String,
    /// What the window says: "Downloads".
    pub folder: &'static str,
}

fn say(e: impl ToString) -> String {
    lios_engine::redact::redact(&e.to_string())
}

fn suite_statuses(app: &AppHandle) -> Vec<SuiteStatus> {
    let Ok(view) = crate::modules::list_modules(app.clone()).and_then(|v| serde_json::to_value(v).map_err(say)) else {
        return vec![SuiteStatus { id: "-".into(), name: "Suites".into(), version: "-".into(), status: "could not be read".into() }];
    };
    let text = |row: &serde_json::Value, key: &str| row[key].as_str().unwrap_or_default().to_owned();
    let flag = |row: &serde_json::Value, key: &str| row[key].as_bool().unwrap_or(false);
    let mut out: Vec<SuiteStatus> = view["modules"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|row| {
            let status = if flag(row, "licenceBlocked") {
                "its licence does not allow it to run"
            } else if flag(row, "needsKey") {
                "needs a key before it can run"
            } else if flag(row, "enabled") {
                "on"
            } else {
                "off"
            };
            SuiteStatus { id: text(row, "id"), name: text(row, "name"), version: text(row, "version"), status: status.into() }
        })
        .collect();
    for row in view["problems"].as_array().into_iter().flatten() {
        let errors = row["errors"].as_array().map(|e| e.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join("; ")).unwrap_or_default();
        out.push(SuiteStatus { id: text(row, "folder"), name: text(row, "folder"), version: "-".into(), status: format!("could not be read: {errors}") });
    }
    out
}

/// Writes the support file into the person's Downloads folder.
#[tauri::command]
pub async fn make_support_bundle(app: AppHandle) -> Result<SupportFile, String> {
    let data_dir = app.path().app_local_data_dir().map_err(say)?;
    let downloads = app.path().download_dir().map_err(|_| "The Downloads folder could not be found.".to_owned())?;
    let version = format!("{} (build {})", app.package_info().version, crate::about::build().unwrap_or("development"));
    let suites = suite_statuses(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let home = std::env::var("HOME").ok().or_else(|| std::env::var("USERPROFILE").ok()).filter(|h| h.len() > 1);
        let bytes = support::zip(&support::collect(&data_dir, &version, &suites, home.as_deref())).map_err(say)?;
        std::fs::create_dir_all(&downloads).map_err(|_| "The Downloads folder could not be used.".to_owned())?;
        let file_name = support::file_name();
        std::fs::write(downloads.join(&file_name), bytes).map_err(|_| "The support file could not be saved in the Downloads folder.".to_owned())?;
        support::note(&data_dir, "A support file was made.");
        Ok(SupportFile { file_name, folder: "Downloads" })
    })
    .await
    .map_err(say)?
}
