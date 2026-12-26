//! Opening a project file in the person's own app, showing it in its folder, and reading a picture a step names.
//! Every path from the window is checked here first: it must be inside the project folder (symlinks followed), never in the app's
//! data or the engine's profile, and a picture may also come from the engine's temporary screenshot folder and nowhere else.

use std::path::{Path, PathBuf};

use lios_engine::project_path::{in_forbidden, inside_project, locate, plain};

use crate::files::Preview;

const MAX_PICTURE_BYTES: u64 = 8 * 1024 * 1024;

/// Kinds of file the system would run rather than show. They can be shown in their folder, never opened from here.
const LAUNCHERS: &[&str] = &[
    "app", "command", "sh", "bash", "zsh", "csh", "ksh", "fish", "bat", "cmd", "com", "exe", "msi", "scr", "pif", "jar", "js", "jse", "vbs", "vbe", "wsf", "wsh",
    "ps1", "psm1", "lnk", "url", "webloc", "inetloc", "terminal", "workflow", "action", "tool", "scpt", "scptd", "applescript", "pkg", "mpkg", "dmg", "run",
    "appimage", "desktop", "deb", "rpm", "py", "pl", "rb", "php",
];

/// The file to hand to the system's default app (`for_open`) or to show in its folder (`!for_open`).
pub fn open_target(root: &Path, path: &str, forbidden: &[PathBuf], for_open: bool) -> Result<PathBuf, String> {
    let resolved = inside_project(root, &locate(root, path)?, forbidden)?;
    if !for_open {
        return Ok(resolved);
    }
    if !resolved.is_file() {
        return Err("Only a file can be opened. Use Show in folder for a folder.".into());
    }
    let ext = resolved.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    #[cfg(unix)]
    let program = {
        use std::os::unix::fs::PermissionsExt;
        std::fs::metadata(&resolved).map(|m| m.permissions().mode() & 0o111 != 0).unwrap_or(false) && ext.is_empty()
    };
    #[cfg(not(unix))]
    let program = false;
    if program || LAUNCHERS.contains(&ext.as_str()) {
        return Err("This kind of file runs as a program, so it is not opened from here. Use Show in folder.".into());
    }
    Ok(resolved)
}

/// The engine's screenshot files: `omp-sshots-<hash>.<image>`, which the window shows as `lios-sshots-…`.
fn screenshot_name(name: &str) -> bool {
    name.starts_with("omp-sshots-") && crate::files::image_mime(name).is_some()
}

/// A picture a step mentions, as the window can draw it: from the project folder or the engine's temporary screenshot folder only.
pub fn step_picture(root: &Path, path: &str, temp_dir: &Path, forbidden: &[PathBuf]) -> Result<Preview, String> {
    let gone = || "That picture is no longer there. The AI's screenshots are temporary files and may have been cleared.".to_owned();
    let located = locate(root, path)?;
    let mut candidates = vec![located.clone()];
    // What the window shows for the engine's screenshot name is not the file's real name.
    if let Some(name) = located.file_name().map(|n| n.to_string_lossy().into_owned()) {
        if let Some(rest) = name.strip_prefix("lios-sshots-") {
            candidates.push(located.with_file_name(format!("omp-sshots-{rest}")));
        }
    }
    let resolved = candidates.iter().find_map(|c| c.canonicalize().ok()).ok_or_else(gone)?;
    let temp = temp_dir.canonicalize().map_err(|e| plain(&e))?;
    let name = resolved.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let in_temp = resolved.parent() == Some(temp.as_path()) && screenshot_name(&name);
    if !in_temp {
        let root = root.canonicalize().map_err(|e| plain(&e))?;
        if !resolved.starts_with(&root) || in_forbidden(&root, &resolved, forbidden) {
            return Err("That picture is outside the project folder.".into());
        }
    }
    let mime = crate::files::image_mime(&name).ok_or_else(|| "That is not a picture the window can show.".to_owned())?;
    let meta = std::fs::metadata(&resolved).map_err(|_| gone())?;
    if !meta.is_file() {
        return Err(gone());
    }
    if meta.len() > MAX_PICTURE_BYTES {
        return Err("That picture is too large to show here.".into());
    }
    let bytes = std::fs::read(&resolved).map_err(|_| gone())?;
    Ok(Preview::Image { mime: mime.into(), base64: crate::files::base64(&bytes) })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(tag: &str) -> PathBuf {
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let d = std::env::temp_dir().join(format!("lios-open-{tag}-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// A project with a page, a script, a launcher, a picture, a folder, and a data folder the app keeps inside it.
    fn project() -> (PathBuf, Vec<PathBuf>) {
        let root = dir("proj");
        std::fs::create_dir_all(root.join("sub")).unwrap();
        std::fs::create_dir_all(root.join("appdata/profile")).unwrap();
        std::fs::write(root.join("index.html"), "<h1>hi</h1>").unwrap();
        std::fs::write(root.join("sub/notes.txt"), "n").unwrap();
        std::fs::write(root.join("run.sh"), "echo hi").unwrap();
        std::fs::write(root.join("Go.command"), "echo hi").unwrap();
        std::fs::write(root.join("pic.png"), [137u8, 80, 78, 71]).unwrap();
        std::fs::write(root.join("appdata/profile/auth.json"), "{}").unwrap();
        std::fs::write(root.join("appdata/shot.png"), [137u8, 80, 78, 71]).unwrap();
        let forbidden = vec![root.join("appdata")];
        (root, forbidden)
    }

    #[test]
    fn a_file_in_the_project_opens_by_relative_or_full_path_and_a_folder_does_not() {
        let (root, forbidden) = project();
        let canon = root.canonicalize().unwrap();
        assert_eq!(open_target(&root, "index.html", &forbidden, true).unwrap(), canon.join("index.html"));
        assert_eq!(open_target(&root, "sub/notes.txt", &forbidden, true).unwrap(), canon.join("sub/notes.txt"));
        assert_eq!(open_target(&root, root.join("index.html").to_str().unwrap(), &forbidden, true).unwrap(), canon.join("index.html"));
        assert!(open_target(&root, "sub", &forbidden, true).is_err(), "a folder is not opened");
        assert_eq!(open_target(&root, "sub", &forbidden, false).unwrap(), canon.join("sub"), "a folder can be shown");
        assert!(open_target(&root, "nope.txt", &forbidden, true).unwrap_err().contains("not there"));
    }

    /// Every new person starts in a folder that lies inside the app's own data. Its files open; what lies beside it stays closed.
    #[test]
    fn the_first_folder_is_open_and_the_app_data_around_it_is_not() {
        let data = dir("first");
        let first = data.join(lios_engine::project_path::FIRST_FOLDER);
        std::fs::create_dir_all(first.join("sub")).unwrap();
        std::fs::create_dir_all(data.join("profile")).unwrap();
        std::fs::create_dir_all(data.join("My workspace 2")).unwrap();
        for (file, bytes) in [("My workspace/report.html", "<p>"), ("My workspace/sub/pic.png", "\u{89}PNG"), ("profile/auth.json", "{}"), ("My workspace 2/x.html", "x"), ("profile/shot.png", "\u{89}PNG")] {
            std::fs::write(data.join(file), bytes).unwrap();
        }
        let forbidden = vec![data.clone(), data.join("profile")];
        assert!(open_target(&first, "report.html", &forbidden, true).is_ok());
        assert!(open_target(&first, "sub", &forbidden, false).is_ok());
        assert!(step_picture(&first, "sub/pic.png", &std::env::temp_dir(), &forbidden).is_ok());
        for bad in ["../profile/auth.json", "../My workspace 2/x.html", data.join("profile/auth.json").to_str().unwrap(), data.join("projects.json").to_str().unwrap()] {
            assert!(open_target(&first, bad, &forbidden, true).is_err() && open_target(&first, bad, &forbidden, false).is_err(), "{bad}");
        }
        assert!(step_picture(&first, data.join("profile/shot.png").to_str().unwrap(), &std::env::temp_dir(), &forbidden).is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(data.join("profile/auth.json"), first.join("way-out.json")).unwrap();
            assert!(open_target(&first, "way-out.json", &forbidden, true).is_err(), "a link out of it");
        }
        // Somebody makes the whole data folder, or another part of it, a project: nothing opens.
        assert!(open_target(&data, "My workspace/report.html", &forbidden, true).is_err());
        assert!(open_target(&data.join("profile"), "auth.json", &forbidden, false).is_err());
        let _ = std::fs::remove_dir_all(data);
    }

    #[test]
    fn nothing_outside_the_project_or_in_the_app_data_is_opened_or_shown() {
        let (root, forbidden) = project();
        let outside = root.parent().unwrap().join(format!("lios-outside-open-{}.txt", std::process::id()));
        std::fs::write(&outside, "secret").unwrap();
        for bad in ["../x", "sub/../../x", "/etc/passwd", "..", outside.to_str().unwrap(), "appdata/profile/auth.json", "appdata", "sub/../appdata/shot.png"] {
            for for_open in [true, false] {
                assert!(open_target(&root, bad, &forbidden, for_open).is_err(), "{bad} open={for_open}");
            }
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&outside, root.join("link.txt")).unwrap();
            std::os::unix::fs::symlink(root.parent().unwrap(), root.join("linkdir")).unwrap();
            std::os::unix::fs::symlink(root.join("appdata/profile/auth.json"), root.join("tolink.json")).unwrap();
            for bad in ["link.txt", "linkdir", "linkdir/lios-outside", "tolink.json"] {
                assert!(open_target(&root, bad, &forbidden, true).is_err(), "{bad}");
                assert!(open_target(&root, bad, &forbidden, false).is_err(), "{bad}");
            }
        }
        let _ = std::fs::remove_file(outside);
    }

    #[test]
    fn programs_and_scripts_are_shown_in_their_folder_but_never_launched() {
        let (root, forbidden) = project();
        for risky in ["run.sh", "Go.command"] {
            let err = open_target(&root, risky, &forbidden, true).unwrap_err();
            assert!(err.contains("Show in folder"), "{risky}: {err}");
            assert!(open_target(&root, risky, &forbidden, false).is_ok(), "{risky} can be shown");
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::write(root.join("tool"), "x").unwrap();
            std::fs::set_permissions(root.join("tool"), std::fs::Permissions::from_mode(0o755)).unwrap();
            assert!(open_target(&root, "tool", &forbidden, true).is_err(), "a program with no extension is not launched");
        }
    }

    #[test]
    fn a_picture_comes_from_the_project_or_the_engines_screenshot_folder_only() {
        let (root, forbidden) = project();
        let temp = dir("tmp");
        let shot = temp.join("omp-sshots-15fd4dfa.webp");
        std::fs::write(&shot, b"RIFF....WEBPVP8 ").unwrap();
        std::fs::write(temp.join("secret.png"), [137u8, 80, 78, 71]).unwrap();
        std::fs::write(temp.join("omp-sshots-notes.txt"), "text").unwrap();
        let ok = step_picture(&root, shot.to_str().unwrap(), &temp, &forbidden).unwrap();
        assert!(matches!(&ok, Preview::Image { mime, .. } if mime == "image/webp"), "{ok:?}");
        // The window shows the engine's file name as `lios-sshots-…`; the same file is found by it.
        let shown = temp.join("lios-sshots-15fd4dfa.webp");
        assert!(matches!(step_picture(&root, shown.to_str().unwrap(), &temp, &forbidden), Ok(Preview::Image { .. })));
        assert!(matches!(step_picture(&root, "pic.png", &temp, &forbidden), Ok(Preview::Image { mime, .. }) if mime == "image/png"));
        assert!(matches!(step_picture(&root, root.join("pic.png").to_str().unwrap(), &temp, &forbidden), Ok(Preview::Image { .. })));
        for bad in [temp.join("secret.png"), temp.join("omp-sshots-notes.txt"), root.join("index.html"), root.join("appdata/shot.png"), PathBuf::from("/etc/passwd"), PathBuf::from("/System/Library/Desktop Pictures/x.png")] {
            assert!(step_picture(&root, bad.to_str().unwrap(), &temp, &forbidden).is_err(), "{bad:?}");
        }
        assert!(step_picture(&root, "../x.png", &temp, &forbidden).is_err());
        #[cfg(unix)]
        {
            let outside = root.parent().unwrap().join(format!("lios-outside-pic-{}.png", std::process::id()));
            std::fs::write(&outside, [137u8, 80, 78, 71]).unwrap();
            std::os::unix::fs::symlink(&outside, temp.join("omp-sshots-evil.webp")).unwrap();
            assert!(step_picture(&root, temp.join("omp-sshots-evil.webp").to_str().unwrap(), &temp, &forbidden).is_err(), "a screenshot name that points elsewhere is refused");
            let _ = std::fs::remove_file(outside);
        }
    }

    #[test]
    fn a_screenshot_that_is_gone_says_so_in_plain_words() {
        let (root, forbidden) = project();
        let temp = dir("gone");
        let err = step_picture(&root, temp.join("omp-sshots-deadbeef.webp").to_str().unwrap(), &temp, &forbidden).unwrap_err();
        assert!(err.contains("no longer there"), "{err}");
        let err = step_picture(&root, "missing.png", &temp, &forbidden).unwrap_err();
        assert!(err.contains("no longer there"), "{err}");
    }
}
