//! The folders a person has opened as projects. The engine works inside exactly one of them at a time.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

const FILE: &str = "projects.json";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    pub path: String,
    /// When a chat was last opened in it (seconds since 1970); 0 for a folder never opened. Orders the recent-folders list.
    #[serde(default)]
    pub last_used: u64,
    /// The folder this one is a second copy of (`/wt`): it stands under that one in the list.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub copy_of: Option<String>,
}

fn project_id(path: &Path) -> String {
    let digest = Sha256::digest(path.to_string_lossy().as_bytes());
    digest
        .iter()
        .take(6)
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// The first time the app runs there is already a place to work, so nobody meets a folder chooser before their first message.
/// Made once (a marker remembers it), so a person who removes it is not given it back.
pub fn ensure_default(data_dir: &Path) -> Result<(), String> {
    let marker = data_dir.join("workspace-created");
    let file = data_dir.join(FILE);
    if std::fs::read(&file).is_ok_and(|bytes| serde_json::from_slice::<Vec<Project>>(&bytes).is_err()) {
        // Nothing works while the list cannot be read: it is kept beside a new one, and opening a folder again brings its chats back.
        lios_engine::safe_file::keep_aside(&file).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
        lios_engine::safe_file::say_unreadable("The list of your folders", "Open each folder again and its chats come back. The old list is kept.");
        lios_engine::unwaited::clear_scratch(&marker);
    }
    // A remembered folder that is gone (deleted, unplugged, a temporary test folder) would leave the engine unable to start.
    let dropped = prune_missing(data_dir)?;
    if (marker.exists() && dropped == 0) || !load(data_dir)?.is_empty() {
        return Ok(());
    }
    let folder = data_dir.join(lios_engine::project_path::FIRST_FOLDER);
    std::fs::create_dir_all(&folder).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    add(data_dir, &folder.to_string_lossy())?;
    std::fs::write(marker, "").map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

/// Drops folders that no longer exist from the list; returns how many it dropped.
pub fn prune_missing(data_dir: &Path) -> Result<usize, String> {
    let all = load(data_dir)?;
    let kept: Vec<Project> = all.iter().filter(|p| Path::new(&p.path).is_dir()).cloned().collect();
    let dropped = all.len() - kept.len();
    if dropped > 0 {
        save(data_dir, &kept)?;
    }
    Ok(dropped)
}

pub fn load(data_dir: &Path) -> Result<Vec<Project>, String> {
    match std::fs::read_to_string(data_dir.join(FILE)) {
        Ok(text) => {
            serde_json::from_str(&text).map_err(|e| lios_engine::redact::redact(&format!("projects.json is damaged: {e}")))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(lios_engine::redact::redact(&e.to_string())),
    }
}

fn save(data_dir: &Path, projects: &[Project]) -> Result<(), String> {
    let text = serde_json::to_vec_pretty(projects).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    lios_engine::safe_file::write(&data_dir.join(FILE), &text).map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

/// Folders too broad to hand to an engine that can read and write.
fn refuse_if_too_broad(path: &Path) -> Result<(), String> {
    if path.parent().is_none() {
        return Err("The top of a drive is too broad to be a project.".into());
    }
    let home =
        std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from);
    if home.and_then(|h| h.canonicalize().ok()).as_deref() == Some(path) {
        return Err(
            "Your whole home folder is too broad to be a project. Choose a folder inside it."
                .into(),
        );
    }
    Ok(())
}

pub fn add(data_dir: &Path, path: &str) -> Result<Project, String> {
    let canonical = Path::new(path)
        .canonicalize()
        .map_err(|e| lios_engine::redact::redact(&format!("Cannot open that folder: {e}")))?;
    if !canonical.is_dir() {
        return Err("That is not a folder.".into());
    }
    refuse_if_too_broad(&canonical)?;
    let canonical = lios_engine::project_path::ordinary(canonical);
    let id = project_id(&canonical);
    let mut projects = load(data_dir)?;
    if let Some(existing) = projects.iter().find(|p| p.id == id) {
        return Ok(existing.clone());
    }
    let name = canonical.file_name().map_or_else(
        || canonical.to_string_lossy().into_owned(),
        |n| n.to_string_lossy().into_owned(),
    );
    let project = Project {
        id,
        name,
        path: canonical.to_string_lossy().into_owned(),
        last_used: 0,
        copy_of: None,
    };
    projects.push(project.clone());
    save(data_dir, &projects)?;
    Ok(project)
}

/// Notes that a chat was just opened in this folder, so it heads the recent-folders list.
pub fn touch(data_dir: &Path, id: &str, now_seconds: u64) -> Result<(), String> {
    let mut projects = load(data_dir)?;
    let Some(project) = projects.iter_mut().find(|p| p.id == id) else { return Ok(()) };
    project.last_used = now_seconds;
    save(data_dir, &projects)
}

/// Notes that a folder is a second copy of another. A copy of a copy stands under the first one too.
pub fn mark_copy(data_dir: &Path, id: &str, of: &str) -> Result<(), String> {
    let mut projects = load(data_dir)?;
    let first = projects.iter().find(|p| p.id == of).and_then(|p| p.copy_of.clone()).unwrap_or_else(|| of.to_owned());
    let Some(project) = projects.iter_mut().find(|p| p.id == id && p.id != first) else { return Ok(()) };
    project.copy_of = Some(first);
    save(data_dir, &projects)
}

/// A folder as the screen shows it: its name, and where it is with the home folder as `~`.
pub fn shown_path(path: &str) -> String {
    // No workspace root: nothing is "inside" it, so only the home folder is rewritten.
    lios_engine::display_path::display_path(path, Path::new("/lios-no-workspace-root"))
}

pub fn remove(data_dir: &Path, id: &str) -> Result<(), String> {
    let mut projects = load(data_dir)?;
    projects.retain(|p| p.id != id);
    save(data_dir, &projects)
}

pub fn find(data_dir: &Path, id: &str) -> Result<Project, String> {
    load(data_dir)?
        .into_iter()
        .find(|p| p.id == id)
        .ok_or_else(|| "That project is no longer in your list.".to_owned())
}

/// Said instead of starting an AI that has nowhere to work. The window knows it by these words and offers the choice of a folder (`ux.chatFolderGone`).
pub const FOLDER_GONE: &str = "The folder of this chat isn't there any more. If it is on another drive, connect it and try again. If it was moved, choose it again.";

/// Whether a chat can be opened in this folder at all. Only a folder that is surely gone is refused: anything else the start itself judges.
pub fn still_there(project: &Project) -> Result<(), String> {
    use std::io::ErrorKind::{NotADirectory, NotFound};
    match std::fs::metadata(&project.path) {
        Ok(found) if !found.is_dir() => Err(FOLDER_GONE.into()),
        Err(e) if matches!(e.kind(), NotFound | NotADirectory) => Err(FOLDER_GONE.into()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_chat_whose_folder_is_gone_says_so_in_plain_words() {
        let (data, folder) = (scratch("still-there"), scratch("still-there-folder"));
        let project = add(&data, &folder.to_string_lossy()).unwrap();
        assert_eq!(still_there(&project), Ok(()));
        std::fs::remove_dir_all(&folder).unwrap();
        assert_eq!(still_there(&project), Err(FOLDER_GONE.to_owned()));
        std::fs::write(&project.path, "a file now").unwrap();
        assert_eq!(still_there(&project), Err(FOLDER_GONE.to_owned()));
        std::fs::remove_file(&project.path).unwrap();
    }

    #[test]
    fn a_damaged_projects_file_never_puts_what_is_inside_it_on_the_screen() {
        let dir = scratch("damaged-secret");
        std::fs::write(dir.join(FILE), "\"sk-proj-abcdefghijklmnopqrstuvwxyz123456\"").unwrap();
        let said = load(&dir).unwrap_err();
        assert!(!said.contains("abcdefghijklmnopqrstuvwxyz"), "the error repeats the key: {said}");
        assert!(said.contains("damaged"), "{said}");
    }

    /// A folder opened by another way to it (a link, `/tmp` for `/private/tmp`) is the same project, so its chats are there.
    #[cfg(unix)]
    #[test]
    fn a_folder_opened_through_a_link_is_the_same_project() {
        let data = scratch("through-a-link");
        let real = data.join("real");
        std::fs::create_dir_all(&real).unwrap();
        std::os::unix::fs::symlink(&real, data.join("link")).unwrap();
        let first = add(&data, real.to_str().unwrap()).unwrap();
        let again = add(&data, data.join("link").to_str().unwrap()).unwrap();
        assert_eq!((first.id, first.path), (again.id, again.path));
        assert_eq!(load(&data).unwrap().len(), 1);
    }

    #[test]
    fn a_damaged_list_is_kept_and_the_app_works_again() {
        let data = scratch("damaged-repair");
        std::fs::write(data.join("workspace-created"), "").unwrap();
        std::fs::write(data.join(FILE), "[{\"id\": \"a").unwrap();
        ensure_default(&data).unwrap();
        assert_eq!(load(&data).unwrap()[0].name, "My workspace");
        assert_eq!(std::fs::read_to_string(data.join("projects (could not be read).json")).unwrap(), "[{\"id\": \"a");
    }

    #[test]
    fn a_folder_that_no_longer_exists_is_dropped_and_a_workspace_is_made_again() {
        let data = scratch("gone");
        let gone = scratch("gone-folder");
        add(&data, &gone.to_string_lossy()).unwrap();
        std::fs::write(data.join("workspace-created"), "").unwrap();
        std::fs::remove_dir_all(&gone).unwrap();
        ensure_default(&data).unwrap();
        let all = load(&data).unwrap();
        assert_eq!(all.len(), 1, "the list still holds a folder that is gone, and the engine cannot start in it");
        assert_eq!(all[0].name, "My workspace");
        assert!(Path::new(&all[0].path).is_dir());
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("lios-projects-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn first_run_has_a_workspace_and_removing_it_is_final() {
        let data = scratch("first");
        ensure_default(&data).unwrap();
        ensure_default(&data).unwrap();
        let all = load(&data).unwrap();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].name, "My workspace");
        remove(&data, &all[0].id).unwrap();
        ensure_default(&data).unwrap();
        assert!(load(&data).unwrap().is_empty(), "a person who removed it is not given it back");
    }

    #[test]
    fn adding_is_idempotent_and_reaches_the_same_folder_through_any_spelling() {
        let data = scratch("data");
        let folder = scratch("work").join("Apple model");
        std::fs::create_dir_all(&folder).unwrap();
        let first = add(&data, folder.to_str().unwrap()).unwrap();
        let again = add(&data, &format!("{}/../Apple model/", folder.display())).unwrap();
        assert_eq!(first, again);
        assert_eq!(first.name, "Apple model");
        assert_eq!(load(&data).unwrap().len(), 1);
        remove(&data, &first.id).unwrap();
        assert!(load(&data).unwrap().is_empty());
    }

    #[test]
    fn files_missing_folders_roots_and_home_are_refused() {
        let data = scratch("refuse");
        let file = data.join("a.txt");
        std::fs::write(&file, "x").unwrap();
        assert!(add(&data, file.to_str().unwrap()).is_err());
        assert!(add(&data, data.join("nope").to_str().unwrap()).is_err());
        assert!(add(&data, if cfg!(windows) { "C:\\" } else { "/" }).is_err());
        let home = std::env::var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).unwrap();
        assert!(add(&data, &home).is_err());
        assert!(load(&data).unwrap().is_empty());
    }

    #[test]
    fn opening_a_chat_in_a_folder_remembers_when_and_old_lists_still_load() {
        let dir = scratch("touch");
        let one = dir.join("one");
        let two = dir.join("two");
        std::fs::create_dir_all(&one).unwrap();
        std::fs::create_dir_all(&two).unwrap();
        let a = add(&dir, &one.to_string_lossy()).unwrap();
        let b = add(&dir, &two.to_string_lossy()).unwrap();
        assert_eq!((a.last_used, b.last_used), (0, 0));
        touch(&dir, &b.id, 500).unwrap();
        touch(&dir, "no-such-folder", 900).unwrap();
        let all = load(&dir).unwrap();
        assert_eq!(all.iter().find(|p| p.id == b.id).unwrap().last_used, 500);
        assert_eq!(all.iter().find(|p| p.id == a.id).unwrap().last_used, 0);
        // A list saved before this field existed has no `lastUsed` and still opens.
        std::fs::write(dir.join(FILE), r#"[{"id":"x","name":"old","path":"/tmp/old"}]"#).unwrap();
        assert_eq!(load(&dir).unwrap()[0].last_used, 0);
    }

    #[test]
    fn a_folder_is_shown_with_the_home_folder_as_a_tilde() {
        let home = std::env::var("HOME").unwrap_or_else(|_| "/Users/someone".into());
        assert_eq!(shown_path(&format!("{home}/Documents/Reports")), "~/Documents/Reports");
        assert_eq!(shown_path("/Users/other/Documents/Reports"), "~/Documents/Reports");
        assert_eq!(shown_path("/tmp/work"), "/tmp/work");
    }
}
