//! Opening and saving the files of the Office screens. The window never names a path: the person chooses the file in the computer's own dialog here, the window gets a
//! number for it, and only chosen files can be read or written.

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::SystemTime;

use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

const MOST_BYTES: u64 = 40 * 1024 * 1024;

struct Chosen {
    path: PathBuf,
    /// As it was when last read or written here; saving over something another program has changed since is refused.
    seen: Option<(u64, SystemTime)>,
}
static CHOSEN: Mutex<Vec<Chosen>> = Mutex::new(Vec::new());

#[derive(Serialize)]
pub struct Picked {
    id: usize,
    name: String,
    /// Names the file without naming its path to the window.
    key: String,
    folders: Vec<String>,
}

fn files() -> Result<std::sync::MutexGuard<'static, Vec<Chosen>>, String> {
    CHOSEN.lock().map_err(|_| "Files cannot be used just now. Close the app and open it again.".to_owned())
}
/// Also for another Office screen that registers a file of the project folder itself (slides.rs).
pub(crate) fn keep(path: PathBuf) -> Result<Picked, String> {
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let key = key_of(&path);
    let folders = path.ancestors().skip(1).map(key_of).collect();
    let mut all = files()?;
    all.push(Chosen { path, seen: None });
    Ok(Picked {
        id: all.len() - 1,
        name,
        key,
        folders,
    })
}
/// The window makes the same of a chat's folder (src/office/link/store.ts).
fn key_of(path: &std::path::Path) -> String {
    Sha256::digest(path.to_string_lossy().as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}
fn stamp(path: &std::path::Path) -> Option<(u64, SystemTime)> {
    let meta = std::fs::metadata(path).ok()?;
    Some((meta.len(), meta.modified().ok()?))
}

/// The person chooses a file to open; `None` when they leave the dialog.
#[tauri::command]
pub async fn office_pick(app: tauri::AppHandle, extensions: Vec<String>) -> Result<Option<Picked>, String> {
    let filter: Vec<&str> = extensions.iter().map(String::as_str).collect();
    let Some(chosen) = app.dialog().file().add_filter("Files", &filter).blocking_pick_file() else { return Ok(None) };
    keep(chosen.into_path().map_err(|_| "That file cannot be opened from here.".to_owned())?).map(Some)
}

/// The person chooses where to save; `None` when they leave the dialog.
#[tauri::command]
pub async fn office_place(app: tauri::AppHandle, name: String, extensions: Vec<String>) -> Result<Option<Picked>, String> {
    let filter: Vec<&str> = extensions.iter().map(String::as_str).collect();
    let Some(chosen) = app.dialog().file().add_filter("Files", &filter).set_file_name(name).blocking_save_file() else { return Ok(None) };
    keep(chosen.into_path().map_err(|_| "A file cannot be saved there.".to_owned())?).map(Some)
}

#[tauri::command]
pub async fn office_read(id: usize) -> Result<Response, String> {
    let mut all = files()?;
    let file = all.get_mut(id).ok_or("Choose the file again.")?;
    let meta = std::fs::metadata(&file.path).map_err(|_| "That file is no longer there.".to_owned())?;
    if !meta.is_file() || meta.len() > MOST_BYTES {
        return Err("Only files up to 40 MB can be opened here.".into());
    }
    let seen = stamp(&file.path);
    let bytes = std::fs::read(&file.path).map_err(|_| "That file could not be read.".to_owned())?;
    file.seen = seen;
    Ok(Response::new(bytes))
}

/// The bytes are the body of the request and the file's number a header. The new file is written beside the old one and then takes its place, so a fault leaves the old one whole.
#[tauri::command]
pub async fn office_write(request: Request<'_>) -> Result<(), String> {
    let InvokeBody::Raw(bytes) = request.body() else { return Err("There is nothing to save.".into()) };
    let id: usize = request.headers().get("x-office-id").and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok()).ok_or("Choose where to save again.")?;
    let mut all = files()?;
    let file = all.get_mut(id).ok_or("Choose where to save again.")?;
    if file.seen.is_some() && stamp(&file.path) != file.seen {
        return Err("Another program has changed this file since it was opened. Use Save as, so that neither version is lost.".into());
    }
    let mut beside = file.path.clone().into_os_string();
    beside.push(format!(".lios-{}", std::process::id()));
    let beside = PathBuf::from(beside);
    let written = std::fs::write(&beside, bytes).and_then(|()| {
        if let Ok(meta) = std::fs::metadata(&file.path) {
            std::fs::set_permissions(&beside, meta.permissions())?;
        }
        std::fs::rename(&beside, &file.path)
    });
    if written.is_err() {
        let _ = std::fs::remove_file(&beside); // ignored: the save has already failed and says so
        return Err("The file could not be saved there.".into());
    }
    file.seen = stamp(&file.path);
    Ok(())
}

// Work that is not saved yet, kept aside in the app's own folder so that a quit or a crash does not lose it. The window names a draft by a number of its own.

fn drafts(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_local_data_dir().map_err(|_| "There is no place to keep unsaved work.".to_owned())?.join("office-drafts");
    std::fs::create_dir_all(&dir).map_err(|_| "There is no place to keep unsaved work.".to_owned())?;
    Ok(dir)
}
fn draft(app: &tauri::AppHandle, name: &str) -> Result<PathBuf, String> {
    if name.is_empty() || name.len() > 20 || !name.bytes().all(|b| b.is_ascii_digit()) {
        return Err("That is not a piece of unsaved work.".into());
    }
    Ok(drafts(app)?.join(name))
}

#[tauri::command]
pub async fn office_draft_write(app: tauri::AppHandle, request: Request<'_>) -> Result<(), String> {
    let InvokeBody::Raw(bytes) = request.body() else { return Err("There is nothing to keep.".into()) };
    let name = request.headers().get("x-office-draft").and_then(|v| v.to_str().ok()).unwrap_or_default();
    let path = draft(&app, name)?;
    let beside = path.with_extension("new");
    std::fs::write(&beside, bytes).and_then(|()| std::fs::rename(&beside, &path)).map_err(|_| "The unsaved work could not be kept aside.".to_owned())
}

/// The pieces of unsaved work there are, the oldest first.
#[tauri::command]
pub async fn office_draft_list(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    let mut names: Vec<String> = std::fs::read_dir(drafts(&app)?)
        .map_err(|_| "The unsaved work could not be looked for.".to_owned())?
        .flatten()
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| name.bytes().all(|b| b.is_ascii_digit()))
        .collect();
    names.sort();
    Ok(names)
}

#[tauri::command]
pub async fn office_draft_read(app: tauri::AppHandle, name: String) -> Result<Response, String> {
    std::fs::read(draft(&app, &name)?).map(Response::new).map_err(|_| "That unsaved work is no longer there.".to_owned())
}

/// The person saved it, or said to leave it.
#[tauri::command]
pub async fn office_draft_remove(app: tauri::AppHandle, name: String) -> Result<(), String> {
    match std::fs::remove_file(draft(&app, &name)?) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err("The unsaved work could not be removed.".into()),
        _ => Ok(()),
    }
}

/// A file of the chat's folder as a chosen file of Office: then read and written like any the person picked.
#[tauri::command]
pub async fn office_in_folder(app: tauri::AppHandle, project_id: String, path: String) -> Result<Picked, String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let project = crate::projects::find(&data_dir, &project_id)?;
    let file = crate::files::confine(std::path::Path::new(&project.path), &path)?;
    let known = ["xlsx", "csv", "docx", "md", "markdown"];
    if !file.extension().and_then(|e| e.to_str()).is_some_and(|e| known.contains(&e.to_ascii_lowercase().as_str())) {
        return Err("This kind of file does not open here.".into());
    }
    keep(file)
}

/// "Save as PDF" for every Office screen: the screen hands over a finished page, shown in the window for printing with the system's print dialog over it
/// (print_page.rs: that window runs no script and reaches no address; only inline styles and pictures held in the page are drawn).
#[tauri::command]
pub async fn office_print(app: tauri::AppHandle, title: String, html: String) -> Result<(), String> {
    crate::print_page::show(&app, &title, &html)
}
