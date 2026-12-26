//! Which files of the project the window may read, open or play. Every path that comes from the window or from the AI's own words is checked here:
//! it must be inside the project folder (symlinks followed), never in the app's data or the engine's profile.
//!
//! The same rule serves the Open and Show in folder buttons, a picture in a step, and a saved video or page the window plays or offers: a file
//! the AI made with a command or a code cell (a screen recording, a page it built) is found by the path it printed, and is shown only if it is
//! a file inside the project.

use std::path::{Component, Path, PathBuf};

use serde::Serialize;

pub const OUTSIDE: &str = "That file is outside the project folder.";
/// The largest video the window loads to play. Larger ones are opened in the person's own player.
pub const MAX_VIDEO_BYTES: u64 = 256 * 1024 * 1024;

fn expand_home(path: &str) -> PathBuf {
    match path.strip_prefix("~/") {
        Some(rest) => crate::home_dir().map(|h| h.join(rest)).unwrap_or_else(|| PathBuf::from(path)),
        None => PathBuf::from(path),
    }
}

/// Windows gives a real path in its long form (`\\\\?\\C:\\Users\\...`). Git, `cmd.exe` and many other programs refuse it, so what is handed to another program, kept or shown is
/// the ordinary form. `None`: it is ordinary already, or it means something only in the long form (too long, a reserved name, an ending dot or space).
fn ordinary_text(path: &str) -> Option<String> {
    let rest = path.strip_prefix(r"\\?\")?;
    let short = match rest.strip_prefix(r"UNC\") {
        Some(share) => format!(r"\\{share}"),
        None if matches!(rest.as_bytes(), [drive, b':', b'\\', ..] if drive.is_ascii_alphabetic()) => rest.to_owned(),
        None => return None,
    };
    let reserved = |part: &str| {
        let name = part.split('.').next().unwrap_or_default().trim_end().to_ascii_uppercase();
        ["CON", "PRN", "AUX", "NUL"].contains(&name.as_str()) || (name.len() == 4 && (name.starts_with("COM") || name.starts_with("LPT")) && name.ends_with(|c: char| c.is_ascii_digit()))
    };
    // 248 is what Windows allows a folder; a file name in it still has room up to 260.
    let means_the_same = short.len() < 248 && !short.contains('/') && !short.split('\\').any(|part| part.ends_with(['.', ' ']) || reserved(part));
    means_the_same.then_some(short)
}

/// [`ordinary_text`] of a path; other systems have one form only.
pub fn ordinary(path: PathBuf) -> PathBuf {
    if !cfg!(windows) {
        return path;
    }
    path.to_str().and_then(ordinary_text).map_or(path, PathBuf::from)
}

/// The folder as the engine names it once it works there: its real path, on a Mac without the `/private` before `/tmp`, `/var` and `/etc`
/// (pin `utils/src/dirs.ts`, `standardizeMacOSPath`). It compares two folders by these words.
pub fn as_the_engine_spells(folder: &Path) -> PathBuf {
    let real = ordinary(folder.canonicalize().unwrap_or_else(|_| folder.to_path_buf()));
    if cfg!(target_os = "macos") && let Ok(rest) = real.strip_prefix("/private") {
        let short = Path::new("/").join(rest);
        if short.canonicalize().is_ok_and(|s| s == real) {
            return short;
        }
    }
    real
}

pub fn plain(e: &std::io::Error) -> String {
    crate::redact::redact(&e.to_string())
}

/// `path` as a location: a relative path is taken inside `root` and may not climb out of it by name.
pub fn locate(root: &Path, path: &str) -> Result<PathBuf, String> {
    let path = expand_home(path);
    if path.is_absolute() {
        return Ok(path);
    }
    if path.components().any(|c| !matches!(c, Component::Normal(_) | Component::CurDir)) {
        return Err(OUTSIDE.into());
    }
    Ok(root.join(path))
}

/// The folder every new person starts in. It lies in the app's own data folder, which is closed otherwise.
pub const FIRST_FOLDER: &str = "My workspace";

/// `root` and `resolved` are real paths. Only the first folder itself is open inside a forbidden one, and only when it is the project: what lies beside it stays closed.
pub fn in_forbidden(root: &Path, resolved: &Path, forbidden: &[PathBuf]) -> bool {
    forbidden.iter().filter_map(|f| f.canonicalize().ok()).any(|f| resolved.starts_with(&f) && !(root == f.join(FIRST_FOLDER) && resolved.starts_with(root)))
}

/// `candidate` resolved through symlinks, and inside `root` but not in any forbidden folder.
pub fn inside_project(root: &Path, candidate: &Path, forbidden: &[PathBuf]) -> Result<PathBuf, String> {
    let root = root.canonicalize().map_err(|e| plain(&e))?;
    let resolved = candidate.canonicalize().map_err(|_| "That file is not there any more.".to_owned())?;
    if !resolved.starts_with(&root) || in_forbidden(&root, &resolved, forbidden) {
        return Err(OUTSIDE.into());
    }
    Ok(resolved)
}

/// What a result file is, for choosing how the window shows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum MediaKind {
    Video,
    Image,
    Page,
    Document,
}

pub fn media_of(name: &str) -> Option<(MediaKind, &'static str)> {
    Some(match name.rsplit_once('.')?.1.to_ascii_lowercase().as_str() {
        "mp4" | "m4v" => (MediaKind::Video, "video/mp4"),
        "mov" => (MediaKind::Video, "video/quicktime"),
        "webm" => (MediaKind::Video, "video/webm"),
        "png" => (MediaKind::Image, "image/png"),
        "jpg" | "jpeg" => (MediaKind::Image, "image/jpeg"),
        "gif" => (MediaKind::Image, "image/gif"),
        "webp" => (MediaKind::Image, "image/webp"),
        "html" | "htm" => (MediaKind::Page, "text/html"),
        "pdf" => (MediaKind::Document, "application/pdf"),
        _ => return None,
    })
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfo {
    pub kind: MediaKind,
    pub mime: String,
    pub size: u64,
    /// A video the window can load to play (not larger than [`MAX_VIDEO_BYTES`]).
    pub playable: bool,
}

fn media_file(root: &Path, path: &str, forbidden: &[PathBuf]) -> Result<(PathBuf, MediaKind, &'static str, u64), String> {
    let resolved = inside_project(root, &locate(root, path)?, forbidden)?;
    let meta = std::fs::metadata(&resolved).map_err(|_| "That file is not there any more.".to_owned())?;
    if !meta.is_file() {
        return Err("Only a file can be shown here.".into());
    }
    let name = resolved.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let (kind, mime) = media_of(&name).ok_or_else(|| "That is not a page, picture or video the window can show.".to_owned())?;
    Ok((resolved, kind, mime, meta.len()))
}

/// What the file at `path` is, if it is a page, picture, document or video inside the project. Nothing else is described, and nothing outside the project.
pub fn media_info(root: &Path, path: &str, forbidden: &[PathBuf]) -> Result<MediaInfo, String> {
    let (_, kind, mime, size) = media_file(root, path, forbidden)?;
    Ok(MediaInfo { kind, mime: mime.to_owned(), size, playable: kind == MediaKind::Video && size > 0 && size <= MAX_VIDEO_BYTES })
}

/// The bytes of a video inside the project, for the window to play. Only a video (`.mp4`, `.m4v`, `.mov`, `.webm`), only inside the project, never
/// larger than [`MAX_VIDEO_BYTES`].
pub fn video_bytes(root: &Path, path: &str, forbidden: &[PathBuf]) -> Result<(String, Vec<u8>), String> {
    let (resolved, kind, mime, size) = media_file(root, path, forbidden)?;
    if kind != MediaKind::Video {
        return Err("That is not a video.".into());
    }
    if size > MAX_VIDEO_BYTES {
        return Err("That video is too large to play here. Use Open to play it in your own player.".into());
    }
    let bytes = std::fs::read(&resolved).map_err(|_| "That file is not there any more.".to_owned())?;
    Ok((mime.to_owned(), bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(tag: &str) -> PathBuf {
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let d = std::env::temp_dir().join(format!("lios-media-{tag}-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// A project with a recording, a page, a picture, a script and a data folder the app keeps inside it.
    fn project() -> (PathBuf, Vec<PathBuf>) {
        let root = dir("proj");
        std::fs::create_dir_all(root.join("out")).unwrap();
        std::fs::create_dir_all(root.join("appdata")).unwrap();
        std::fs::write(root.join("out/tour.mp4"), b"\0\0\0\x18ftypmp42video").unwrap();
        std::fs::write(root.join("out/clip.webm"), b"webm").unwrap();
        std::fs::write(root.join("index.html"), "<h1>hi</h1>").unwrap();
        std::fs::write(root.join("shot.png"), [137u8, 80, 78, 71]).unwrap();
        std::fs::write(root.join("run.sh"), "echo hi").unwrap();
        std::fs::write(root.join("appdata/secret.mp4"), b"x").unwrap();
        let forbidden = vec![root.join("appdata")];
        (root, forbidden)
    }

    #[test]
    fn a_saved_video_is_served_back_by_relative_or_full_path_with_its_kind() {
        let (root, forbidden) = project();
        let (mime, bytes) = video_bytes(&root, "out/tour.mp4", &forbidden).unwrap();
        assert_eq!((mime.as_str(), bytes.as_slice()), ("video/mp4", &b"\0\0\0\x18ftypmp42video"[..]));
        let full = root.join("out/clip.webm");
        assert_eq!(video_bytes(&root, full.to_str().unwrap(), &forbidden).unwrap().0, "video/webm");
        let info = media_info(&root, "out/tour.mp4", &forbidden).unwrap();
        assert_eq!((info.kind, info.size, info.playable), (MediaKind::Video, 17, true));
        assert_eq!(media_info(&root, "index.html", &forbidden).unwrap().kind, MediaKind::Page);
        assert_eq!(media_info(&root, "shot.png", &forbidden).unwrap().kind, MediaKind::Image);
    }

    #[test]
    fn only_a_video_inside_the_project_is_served_and_nothing_else_is_described() {
        let (root, forbidden) = project();
        let outside = root.parent().unwrap().join(format!("lios-outside-video-{}.mp4", std::process::id()));
        std::fs::write(&outside, b"secret").unwrap();
        for bad in ["../x.mp4", "out/../../x.mp4", "/etc/hosts", outside.to_str().unwrap(), "appdata/secret.mp4", "out/missing.mp4", "out"] {
            assert!(video_bytes(&root, bad, &forbidden).is_err(), "{bad}");
            assert!(media_info(&root, bad, &forbidden).is_err(), "{bad}");
        }
        assert!(video_bytes(&root, "index.html", &forbidden).unwrap_err().contains("not a video"), "a page is not served as a video");
        assert!(media_info(&root, "run.sh", &forbidden).is_err(), "a script is not a page, picture or video");
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&outside, root.join("link.mp4")).unwrap();
            std::os::unix::fs::symlink(root.join("appdata/secret.mp4"), root.join("tolink.mp4")).unwrap();
            for bad in ["link.mp4", "tolink.mp4"] {
                assert!(video_bytes(&root, bad, &forbidden).is_err(), "{bad}");
            }
        }
        let _ = std::fs::remove_file(outside);
    }

    #[test]
    fn a_video_over_the_player_limit_is_described_but_not_loaded() {
        let (root, forbidden) = project();
        let big = std::fs::File::create(root.join("big.mp4")).unwrap();
        big.set_len(MAX_VIDEO_BYTES + 1).unwrap();
        let info = media_info(&root, "big.mp4", &forbidden).unwrap();
        assert!(!info.playable && info.size > MAX_VIDEO_BYTES);
        assert!(video_bytes(&root, "big.mp4", &forbidden).unwrap_err().contains("too large"));
        std::fs::write(root.join("empty.mp4"), b"").unwrap();
        assert!(!media_info(&root, "empty.mp4", &forbidden).unwrap().playable, "a file with nothing in it cannot be played");
    }
}

#[cfg(test)]
mod ordinary_tests {
    use super::ordinary_text;

    /// Run on every system: the words of a Windows path, not the path itself.
    #[test]
    fn the_long_windows_form_becomes_the_ordinary_one_where_both_mean_the_same() {
        assert_eq!(ordinary_text(r"\\?\C:\Users\Asha\My Work").as_deref(), Some(r"C:\Users\Asha\My Work"));
        assert_eq!(ordinary_text(r"\\?\d:\").as_deref(), Some(r"d:\"));
        assert_eq!(ordinary_text(r"\\?\UNC\server\share\x").as_deref(), Some(r"\\server\share\x"));
        for kept in [r"C:\Users", "/Users/asha", r"\\server\share", r"\\?\Volume{1}\x", r"\\?\C:\a\con", r"\\?\C:\a\nul.txt", r"\\?\C:\a\Com1", r"\\?\C:\ends.", r"\\?\C:\ends \x", r"\\?\C:\a/b"] {
            assert_eq!(ordinary_text(kept), None, "{kept}");
        }
        assert_eq!(ordinary_text(&format!(r"\\?\C:\{}", "a".repeat(250))), None);
        assert!(ordinary_text(r"\\?\C:\console\comma").is_some());
    }
}
