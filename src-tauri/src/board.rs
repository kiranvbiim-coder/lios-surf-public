//! Surf boards: a board is a small JSON file in the app's own folder, with its earlier versions; its numbers are read from a sheet in one of the person's folders.
//! A board only reads: nothing here writes into a folder of the person. A board of a web address is fetched here, never by the window, and only when the window
//! asks: it does so after the person's yes for that address.

use std::{
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use lios_engine::web;
use tauri::{AppHandle, Manager, ipc::Response};

const MOST_BOARD: usize = 200 * 1024;
const MOST_SHEET: u64 = 20 * 1024 * 1024;
const MOST_VERSIONS: usize = 20;
const SHEETS: [&str; 5] = ["xlsx", "xls", "ods", "csv", "tsv"];
/// A board somebody (the AI, mostly) wrote into a folder and the person may take over.
const FOUND: &str = ".board.json";
const CHANGING: &str = "The file is being changed while it is read. Try again in a moment.";

fn plain<E: std::fmt::Display>(error: E) -> String {
    lios_engine::redact::redact(&error.to_string())
}

fn boards(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_local_data_dir().map_err(plain)?.join("boards"))
}

fn named(id: &str) -> Result<&str, String> {
    let fine = !id.is_empty() && id.len() <= 64 && !id.starts_with('-') && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    if fine { Ok(id) } else { Err("That is not a board.".into()) }
}

fn short(path: &Path) -> Option<String> {
    let meta = std::fs::metadata(path).ok()?;
    (meta.is_file() && meta.len() <= MOST_BOARD as u64).then(|| std::fs::read_to_string(path).ok())?
}

fn versions_of(dir: &Path, id: &str) -> Vec<u64> {
    let mut all: Vec<u64> = std::fs::read_dir(dir.join(id))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| e.file_name().to_str()?.strip_suffix(".json")?.parse().ok())
        .collect();
    all.sort_unstable_by(|a, b| b.cmp(a));
    all
}

/// Writes the board; what stood there before becomes an earlier version, of which the newest twenty are kept.
fn keep(dir: &Path, id: &str, text: &str, now: u64) -> Result<(), String> {
    named(id)?;
    if text.len() > MOST_BOARD || serde_json::from_str::<serde_json::Value>(text).is_err() {
        return Err("That is not a board.".into());
    }
    std::fs::create_dir_all(dir).map_err(plain)?;
    let file = dir.join(format!("{id}.json"));
    if let Some(was) = short(&file) {
        if was == text {
            return Ok(());
        }
        std::fs::create_dir_all(dir.join(id)).map_err(plain)?;
        // Two changes in one millisecond still make two versions.
        let mut at = now;
        while dir.join(id).join(format!("{at}.json")).exists() {
            at += 1;
        }
        std::fs::write(dir.join(id).join(format!("{at}.json")), was).map_err(plain)?;
        for old in versions_of(dir, id).into_iter().skip(MOST_VERSIONS) {
            let _ = std::fs::remove_file(dir.join(id).join(format!("{old}.json")));
        }
    }
    let part = dir.join(format!(".{id}.part"));
    std::fs::write(&part, text).map_err(plain)?;
    std::fs::rename(&part, &file).map_err(plain)
}

fn stamp(path: &Path) -> Option<(u64, SystemTime)> {
    let meta = std::fs::metadata(path).ok()?;
    meta.is_file().then(|| Some((meta.len(), meta.modified().ok()?)))?
}

/// The whole file as it was at one moment: it is read again once when it changed meanwhile.
fn whole(path: &Path, read: impl Fn(&Path) -> std::io::Result<Vec<u8>>) -> Result<Vec<u8>, String> {
    for _ in 0..2 {
        let before = stamp(path).ok_or("That file is no longer there.")?;
        if before.0 > MOST_SHEET {
            return Err("The file is larger than 20 MB.".into());
        }
        let bytes = read(path).map_err(|_| "That file can not be read.".to_owned())?;
        if stamp(path) == Some(before) {
            return Ok(bytes);
        }
    }
    Err(CHANGING.into())
}

/// The sheet a board reads, inside its folder.
fn sheet(app: &AppHandle, project_id: &str, path: &str) -> Result<PathBuf, String> {
    let data_dir = app.path().app_local_data_dir().map_err(plain)?;
    let project = crate::projects::find(&data_dir, project_id)?;
    let file = crate::files::confine(Path::new(&project.path), path)?;
    if file.extension().and_then(|e| e.to_str()).is_some_and(|e| SHEETS.contains(&e.to_ascii_lowercase().as_str())) {
        Ok(file)
    } else {
        Err("A board reads Excel, OpenDocument and CSV files.".into())
    }
}

#[tauri::command]
pub async fn board_list(app: AppHandle) -> Result<Vec<String>, String> {
    Ok(std::fs::read_dir(boards(&app)?)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_name().to_str().is_some_and(|n| n.strip_suffix(".json").is_some_and(|id| named(id).is_ok())))
        .filter_map(|e| short(&e.path()))
        .collect())
}

#[tauri::command]
pub async fn board_write(app: AppHandle, id: String, text: String) -> Result<(), String> {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or_default();
    keep(&boards(&app)?, &id, &text, now)
}

#[tauri::command]
pub async fn board_versions(app: AppHandle, id: String) -> Result<Vec<u64>, String> {
    Ok(versions_of(&boards(&app)?, named(&id)?))
}

#[tauri::command]
pub async fn board_version(app: AppHandle, id: String, at: u64) -> Result<String, String> {
    short(&boards(&app)?.join(named(&id)?).join(format!("{at}.json"))).ok_or_else(|| "That version is no longer there.".to_owned())
}

/// The board and its versions go. The sheet it read is not touched.
#[tauri::command]
pub async fn board_remove(app: AppHandle, id: String) -> Result<(), String> {
    let dir = boards(&app)?;
    let id = named(&id)?;
    let _ = std::fs::remove_dir_all(dir.join(id));
    match std::fs::remove_file(dir.join(format!("{id}.json"))) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err("The board could not be removed.".into()),
        _ => Ok(()),
    }
}

#[tauri::command]
pub async fn board_source(app: AppHandle, project_id: String, path: String) -> Result<Response, String> {
    let file = sheet(&app, &project_id, &path)?;
    tauri::async_runtime::spawn_blocking(move || whole(&file, |p| std::fs::read(p)).map(Response::new)).await.map_err(plain)?
}

/// The file behind a web address: `lios_engine::web` says what is reached and how much. An error names the server only.
fn from_web(address: &str) -> Result<Vec<u8>, String> {
    let url = url::Url::parse(address).ok().filter(web::https).ok_or("The address has to begin with https:// and carry no name or password.")?;
    let host = url.host_str().unwrap_or_default().to_owned();
    web::get(&url).map_err(|failed| match failed {
        web::Failed::Unreached => format!("The page at {host} could not be read."),
        web::Failed::Answered(status) => format!("{host} did not give the page (answer {status}). Is the address still valid, and open without signing in?"),
        web::Failed::TooLarge => format!("The page at {host} is larger than 5 MB or could not be read."),
        web::Failed::PassedOn => "The address is passed on too often.".into(),
    })
}

#[tauri::command]
pub async fn board_web(url: String) -> Result<Response, String> {
    tauri::async_runtime::spawn_blocking(move || from_web(&url).map(Response::new)).await.map_err(plain)?
}

/// When the sheet was last changed, in milliseconds: how old the numbers are.
#[tauri::command]
pub async fn board_changed(app: AppHandle, project_id: String, path: String) -> Result<u64, String> {
    let (_, at) = stamp(&sheet(&app, &project_id, &path)?).ok_or("That file is no longer there.")?;
    Ok(at.duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or_default())
}

#[derive(serde::Serialize)]
pub struct Found {
    path: String,
    text: String,
}

/// Sheets and boards in a folder and in the folders right under it.
fn look(root: &Path, fits: impl Fn(&str) -> bool) -> Vec<String> {
    let mut found = Vec::new();
    let mut under = vec![String::new()];
    let mut at = 0;
    while at < under.len() && found.len() < 200 {
        let folder = under[at].clone();
        at += 1;
        let Ok(entries) = std::fs::read_dir(root.join(&folder)) else { continue };
        for entry in entries.flatten().take(1000) {
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else { continue };
            // Hidden files and the parts of installed programs are not the person's own.
            if name.starts_with('.') || name.starts_with('~') || name == "node_modules" {
                continue;
            }
            let path = if folder.is_empty() { name.clone() } else { format!("{folder}/{name}") };
            // A link may lead out of the folder: only what is really here.
            let Ok(kind) = entry.file_type() else { continue };
            if kind.is_dir() && folder.is_empty() && under.len() < 100 {
                under.push(path);
            } else if kind.is_file() && fits(&name) {
                found.push(path);
            }
        }
    }
    found.sort();
    found
}

fn folder(app: &AppHandle, project_id: &str) -> Result<PathBuf, String> {
    let data_dir = app.path().app_local_data_dir().map_err(plain)?;
    Ok(PathBuf::from(crate::projects::find(&data_dir, project_id)?.path))
}

#[tauri::command]
pub async fn board_sheets(app: AppHandle, project_id: String) -> Result<Vec<String>, String> {
    Ok(look(&folder(&app, &project_id)?, |name| name.rsplit_once('.').is_some_and(|(_, e)| SHEETS.contains(&e.to_ascii_lowercase().as_str()))))
}

#[tauri::command]
pub async fn board_found(app: AppHandle, project_id: String) -> Result<Vec<Found>, String> {
    let root = folder(&app, &project_id)?;
    Ok(look(&root, |name| name.ends_with(FOUND))
        .into_iter()
        .take(20)
        .filter_map(|path| Some(Found { text: short(&root.join(&path))?, path }))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("lios-board-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_board_keeps_its_last_twenty_versions_and_no_name_leads_elsewhere() {
        let dir = scratch("versions");
        for n in 0..25 {
            keep(&dir, "money", &format!("{{\"n\":{n}}}"), 1000 + n).unwrap();
        }
        keep(&dir, "money", "{\"n\":24}", 9999).unwrap(); // nothing changed: no version
        let all = versions_of(&dir, "money");
        assert_eq!(all.len(), MOST_VERSIONS);
        assert_eq!(all[0], 1024);
        assert_eq!(std::fs::read_to_string(dir.join("money").join("1024.json")).unwrap(), "{\"n\":23}");
        for bad in ["../up", "a/b", "", "-a", "A", &"x".repeat(65)] {
            assert!(keep(&dir, bad, "{}", 1).is_err(), "{bad}");
        }
        assert!(keep(&dir, "money", "not json", 1).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_sheet_that_changes_while_it_is_read_is_read_again_and_then_said() {
        let dir = scratch("changing");
        let file = dir.join("a.csv");
        std::fs::write(&file, "1").unwrap();
        let once = std::cell::Cell::new(true);
        let got = whole(&file, |p| {
            let bytes = std::fs::read(p)?;
            if once.replace(false) {
                std::fs::write(p, "22")?;
            }
            Ok(bytes)
        });
        assert_eq!(got.unwrap(), b"22");
        let always = whole(&file, |p| {
            let mut bytes = std::fs::read(p)?;
            bytes.push(b'x');
            std::fs::write(p, &bytes)?;
            Ok(bytes)
        });
        assert_eq!(always.unwrap_err(), CHANGING);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_the_folders_own_sheets_are_offered() {
        let dir = scratch("look");
        for path in ["money.csv", "in/year.xlsx", "in/deeper/no.csv", ".hidden.csv", "~lock.xlsx", "notes.txt", "node_modules/x.csv"] {
            let file = dir.join(path);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, "a").unwrap();
        }
        assert_eq!(look(&dir, |n| n.ends_with(".csv") || n.ends_with(".xlsx")), ["in/year.xlsx", "money.csv"]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
