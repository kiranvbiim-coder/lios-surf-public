//! The host's own small files (limits, chosen models, switches, lists): one way to read them and one to write them.
//!
//! A write goes to another name first and takes the file's place whole, so a crash leaves the old file or the new one. A file that is there and cannot
//! be read is never taken for an empty one: the reader is told, and the first write after that keeps it beside the new one
//! (`limits (could not be read).json`) and says so.

use std::{
    fs,
    io::{self, Write as _},
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError},
};

use serde::{Serialize, de::DeserializeOwned};

/// The file is there and is not what the app wrote.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Unreadable;

static WRITING: Mutex<()> = Mutex::new(());
static SAID: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// The value behind a lock also after somebody panicked while holding it. Every value we keep this way is changed in one step, so it is whole; to give up
/// instead would leave a question, a permission or a limit without its guard for the rest of the run.
pub(crate) fn hold<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// What is to be told to the person at the next chance, once each.
pub fn take_said() -> Vec<String> {
    std::mem::take(&mut *hold(&SAID))
}

pub(crate) fn say(words: String) {
    let mut said = hold(&SAID);
    if !said.contains(&words) {
        said.push(words);
    }
}

/// The file's value; `T::default()` when there is no such file.
pub fn read<T: DeserializeOwned + Default>(file: &Path) -> Result<T, Unreadable> {
    match fs::read(file) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| Unreadable),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(T::default()),
        Err(_) => Err(Unreadable),
    }
}

/// Writes the whole file in one step.
pub fn write(file: &Path, bytes: &[u8]) -> io::Result<()> {
    let _one = hold(&WRITING);
    write_held(file, bytes)
}

/// The new version has the rights the old one had; a new file is the person's alone. A link stays a link: what it points to is written.
fn write_held(file: &Path, bytes: &[u8]) -> io::Result<()> {
    let file = &file.canonicalize().unwrap_or_else(|_| file.to_path_buf());
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir)?;
    }
    let mut name = file.file_name().unwrap_or_default().to_owned();
    name.push(".tmp");
    let temporary = file.with_file_name(name);
    let written = (|| {
        crate::unwaited::clear_scratch(&temporary); // one that stays makes the next line fail
        let mut how = fs::OpenOptions::new();
        how.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut how, 0o600);
        let mut out = how.open(&temporary)?;
        if let Ok(old) = fs::metadata(file) {
            out.set_permissions(old.permissions())?;
        }
        out.write_all(bytes)?;
        out.sync_all()?;
        fs::rename(&temporary, file)
    })();
    if written.is_err() {
        crate::unwaited::clear_scratch(&temporary);
    }
    written
}

/// Writes `value` in the file's place. When what is there cannot be read it is kept beside the new one, and that is said. `what`: as in [`change`].
pub fn replace<T: Serialize>(file: &Path, what: &str, value: &T) -> io::Result<()> {
    let _one = hold(&WRITING);
    if fs::read(file).is_ok_and(|bytes| serde_json::from_slice::<serde::de::IgnoredAny>(&bytes).is_err()) {
        aside_and_say(file, what)?;
    }
    write_held(file, &serde_json::to_vec_pretty(value)?)
}

fn aside_and_say(file: &Path, what: &str) -> io::Result<()> {
    let kept = keep_aside(file)?;
    say(format!("{what} could not be read, so they start again. The old file is kept as {}.", kept.file_name().unwrap_or_default().to_string_lossy()));
    Ok(())
}

/// Reads, changes and writes as one, so two changes at once both stay. `what` names the file's content for the person ("Your usage limits"); `lost`
/// is what the change starts from when the file cannot be read, which is then kept beside the new one.
pub fn change<T: DeserializeOwned + Default + Serialize>(file: &Path, what: &str, lost: impl FnOnce() -> T, change: impl FnOnce(&mut T)) -> io::Result<()> {
    let _one = hold(&WRITING);
    let mut value = match read(file) {
        Ok(value) => value,
        Err(Unreadable) => {
            aside_and_say(file, what)?;
            lost()
        }
    };
    change(&mut value);
    write_held(file, &serde_json::to_vec_pretty(&value)?)
}

/// Moves a file that cannot be read out of the way, under a free name beside it.
pub fn keep_aside(file: &Path) -> io::Result<PathBuf> {
    let (stem, ext) = (file.file_stem().unwrap_or_default().to_string_lossy(), file.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default());
    let kept = (1..)
        .map(|n| file.with_file_name(if n == 1 { format!("{stem} (could not be read){ext}") } else { format!("{stem} (could not be read {n}){ext}") }))
        .find(|p| p.symlink_metadata().is_err())
        .expect("a free name");
    fs::rename(file, &kept)?;
    Ok(kept)
}

/// Says that a file could not be read, where the app goes on without it.
pub fn say_unreadable(what: &str, then: &str) {
    say(format!("{what} could not be read. {then}"));
}

/// Windows has no rights of the kind 0o600 sets; a file under the person's own folder takes them from it. Read with the system's own `icacls`: nobody
/// but the person, the system and administrators may be named.
#[cfg(all(test, windows))]
pub(crate) fn theirs_alone(file: &std::path::Path) {
    let out = std::process::Command::new("icacls").arg(file).output().expect("icacls runs");
    let listed = String::from_utf8_lossy(&out.stdout);
    for open in ["Everyone:", "BUILTIN\\Users:", "Authenticated Users:", "INTERACTIVE:"] {
        assert!(!listed.contains(open), "others may read it: {listed}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    type Map = BTreeMap<String, u32>;

    #[test]
    fn a_damaged_file_is_kept_beside_the_new_one_and_said_and_a_missing_one_is_simply_empty() {
        let dir = std::env::temp_dir().join(format!("lios-safe-file-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let file = dir.join("limits.json");
        change(&file, "Your limits", Map::new, |m| drop(m.insert("a".into(), 1))).unwrap();
        assert_eq!(read::<Map>(&file), Ok(Map::from([("a".into(), 1)])));
        fs::write(&file, "{\"a\": 1, \"b").unwrap();
        assert_eq!(read::<Map>(&file), Err(Unreadable), "never an empty one");
        assert!(file.exists(), "reading touches nothing");
        change(&file, "Your limits", Map::new, |m| drop(m.insert("c".into(), 3))).unwrap();
        assert_eq!(read::<Map>(&file), Ok(Map::from([("c".into(), 3)])));
        assert_eq!(fs::read_to_string(dir.join("limits (could not be read).json")).unwrap(), "{\"a\": 1, \"b");
        assert!(take_said().iter().any(|s| s == "Your limits could not be read, so they start again. The old file is kept as limits (could not be read).json."));
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2, "nothing unfinished is left");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    #[cfg(unix)]
    fn a_new_version_keeps_who_may_read_the_file_and_the_link_it_was_reached_by() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("lios-safe-rights-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let (real, link) = (dir.join("real.json"), dir.join("link.json"));
        let rights = |file: &Path| fs::metadata(file).unwrap().permissions().mode() & 0o777;
        write(&real, b"1").unwrap();
        assert_eq!(rights(&real), 0o600, "a new file is the person's alone");
        fs::set_permissions(&real, fs::Permissions::from_mode(0o640)).unwrap();
        std::os::unix::fs::symlink("real.json", &link).unwrap();
        write(&link, b"2").unwrap();
        assert!(link.symlink_metadata().unwrap().file_type().is_symlink(), "the link stays a link");
        assert_eq!((fs::read_to_string(&real).unwrap().as_str(), rights(&real)), ("2", 0o640));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    #[cfg(windows)]
    fn a_new_file_is_the_persons_alone_on_windows_too() {
        let dir = std::env::temp_dir().join(format!("lios-safe-acl-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        write(&dir.join("real.json"), b"1").unwrap();
        super::theirs_alone(&dir.join("real.json"));
        let _ = fs::remove_dir_all(&dir);
    }
}
