//! The About page's host side: the product's name and version, and the shipped legal notices.

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Manager};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AboutInfo {
    pub name: String,
    pub version: String,
    /// The start of the commit a shipping build was made from (`scripts/tauri-build.mjs` checks it is in the binary); none in a development build.
    pub build: Option<&'static str>,
    /// Which build this is ("19", or "19.1" for a cure of 19): every build that is installed has its own. The same number is the bundle's CFBundleVersion.
    pub build_number: String,
    /// Short stable text for this copy's data folder: the window keeps its own settings (Developer mode) under it, so two profiles never share them.
    pub data_key: String,
}

/// The commit this binary was compiled from, whole.
pub(crate) const COMMIT: Option<&str> = option_env!("LIOS_COMMIT");

/// `engineering/build-number.json`, which `scripts/tauri-build.mjs` also writes into the bundle.
fn build_number() -> String {
    #[derive(serde::Deserialize)]
    struct Number {
        build: String,
    }
    serde_json::from_str::<Number>(include_str!("../../engineering/build-number.json")).map_or(String::new(), |n| n.build)
}

pub(crate) fn build() -> Option<&'static str> {
    COMMIT.map(|c| c.get(..7).unwrap_or(c))
}

pub(crate) fn data_key_of(dir: &std::path::Path) -> String {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    dir.hash(&mut h);
    format!("{:08x}", h.finish() as u32)
}

#[tauri::command]
pub fn about_info(app: AppHandle) -> AboutInfo {
    let info = app.package_info();
    let dir = app.path().app_local_data_dir().unwrap_or_default();
    AboutInfo { name: "LiOS-Surf".into(), version: info.version.to_string(), build: build(), build_number: build_number(), data_key: data_key_of(&dir) }
}

const NOT_FOUND: &str = "The legal notices could not be found in this copy of the app. Reinstalling the app brings them back.";

/// Text of every `*.md` file in the first folder that has any, in name order, separated by a rule. A plain sentence on failure:
/// the error never carries a path.
pub fn read_notices(folders: &[PathBuf]) -> Result<String, String> {
    for dir in folders {
        let Ok(entries) = std::fs::read_dir(dir) else { continue };
        let mut files: Vec<PathBuf> = entries
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.extension().is_some_and(|x| x == "md"))
            .collect();
        files.sort();
        let parts: Vec<String> = files.iter().filter_map(|p| std::fs::read_to_string(p).ok()).collect();
        if !parts.is_empty() {
            return Ok(parts.join("\n\n---\n\n"));
        }
    }
    Err(NOT_FOUND.into())
}

/// An installed app ships them under Resources/notices; a development run reads the repository's docs folder.
fn folders(app: &AppHandle) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Ok(res) = app.path().resource_dir() {
        out.push(res.join("notices"));
    }
    #[cfg(debug_assertions)]
    out.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs"));
    out
}

#[tauri::command]
pub fn read_legal_notices(app: AppHandle) -> Result<String, String> {
    read_notices(&folders(&app))
}

/// Does the computer save its battery just now (macOS: Low Power Mode)? The window then moves nothing that need not move. Elsewhere it is not known, so it is no.
#[tauri::command]
pub fn saves_battery() -> bool {
    #[cfg(target_os = "macos")]
    {
        use objc2::{class, msg_send, runtime::AnyObject};
        // SAFETY: `processInfo` is the one shared object of this process and lives as long as it; the question takes nothing and answers with a BOOL.
        unsafe {
            let info: *mut AnyObject = msg_send![class!(NSProcessInfo), processInfo];
            !info.is_null() && msg_send![info, isLowPowerModeEnabled]
        }
    }
    #[cfg(not(target_os = "macos"))]
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("lios-about-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn reads_the_shipped_notice_from_the_first_folder_that_has_one() {
        let empty = tmp("empty");
        let shipped = tmp("shipped");
        std::fs::write(shipped.join("B.md"), "second").unwrap();
        std::fs::write(shipped.join("A.md"), "first").unwrap();
        std::fs::write(shipped.join("skip.txt"), "no").unwrap();
        let text = read_notices(&[empty.join("missing"), empty, shipped]).unwrap();
        assert_eq!(text, "first\n\n---\n\nsecond");
    }

    #[test]
    fn the_repository_notice_is_found_in_development() {
        let docs = Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs");
        let text = read_notices(&[docs]).unwrap();
        assert!(text.to_lowercase().contains("license") || text.to_lowercase().contains("licence"));
    }

    #[test]
    fn a_missing_folder_is_a_plain_sentence_without_a_path() {
        let gone = std::env::temp_dir().join("lios-about-does-not-exist-xyz");
        let err = read_notices(&[gone.clone()]).unwrap_err();
        assert!(!err.contains(gone.to_str().unwrap()) && !err.contains('/') && !err.to_lowercase().contains("os error"));
        assert!(read_notices(&[]).is_err());
    }

    #[test]
    fn the_build_number_file_can_be_read() {
        let number = build_number();
        assert!(!number.is_empty() && number.split('.').count() <= 3 && number.split('.').all(|part| part.parse::<u32>().is_ok()), "engineering/build-number.json holds {{\"build\": \"<number>\"}} as macOS takes it: {number}");
    }

    #[test]
    fn two_data_folders_never_share_a_window_settings_key() {
        let a = data_key_of(std::path::Path::new("/tmp/a/lios"));
        let b = data_key_of(std::path::Path::new("/tmp/b/lios"));
        assert_ne!(a, b);
        assert_eq!(a, data_key_of(std::path::Path::new("/tmp/a/lios")));
    }
}

