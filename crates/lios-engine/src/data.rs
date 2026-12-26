//! A module's data: the folder that survives updates and removal, its backup and export, and the migration step that
//! lets a new version reshape old data safely. Layout: `<app data>/module-data/<id>/` (the data) and
//! `<app data>/module-data/.backups/<id>-<from>-to-<to>.zip` (taken before every migration, newest three kept).

use crate::unwaited::clear_scratch;
use std::{
    fs,
    io::{self, Read},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

use crate::{
    file_change::Undone,
    lifecycle::{LifecycleError, unpack},
    modules::{Manifest, Module, module_env, resolve},
    profile::Profile,
};

const BACKUPS_KEPT: usize = 3;
/// Copies of a Suite's data as it was just before an Undo.
const KEPT_BEFORE_UNDO: usize = 3;
const DEFAULT_MIGRATION_SECONDS: u64 = 120;
const STDERR_KEPT: usize = 2048;

fn dir_size(dir: &Path) -> u64 {
    fs::read_dir(dir)
        .map(|entries| {
            entries
                .filter_map(Result::ok)
                .map(|e| match e.file_type() {
                    Ok(t) if t.is_dir() => dir_size(&e.path()),
                    Ok(t) if t.is_file() => e.metadata().map_or(0, |m| m.len()),
                    _ => 0,
                })
                .sum()
        })
        .unwrap_or(0)
}

pub fn zip_folder(folder: &Path, destination: &Path) -> io::Result<()> {
    fn add(writer: &mut zip::ZipWriter<fs::File>, root: &Path, dir: &Path) -> io::Result<()> {
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let kind = entry.file_type()?;
            if kind.is_symlink() {
                continue; // a link could point anywhere; data is plain files
            }
            let relative = entry
                .path()
                .strip_prefix(root)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/");
            if kind.is_dir() {
                writer
                    .add_directory(
                        format!("{relative}/"),
                        zip::write::SimpleFileOptions::default(),
                    )
                    .map_err(io::Error::other)?;
                add(writer, root, &entry.path())?;
            } else {
                writer
                    .start_file(relative, zip::write::SimpleFileOptions::default())
                    .map_err(io::Error::other)?;
                io::copy(&mut fs::File::open(entry.path())?, writer)?;
            }
        }
        Ok(())
    }
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent)?;
    }
    // Under another name until it is whole: half a copy must never pass for the newest one.
    let unfinished = destination.with_extension("unfinished");
    let outcome = (|| {
        let mut writer = zip::ZipWriter::new(fs::File::create(&unfinished)?);
        add(&mut writer, folder, folder)?;
        writer.finish().map_err(io::Error::other)?.sync_all()?;
        fs::rename(&unfinished, destination)
    })();
    if outcome.is_err() {
        clear_scratch(&unfinished);
    }
    outcome
}

/// What a backup of the Suite `id` is, read from its whole name (another Suite's id can begin with this one's: `notes`, `notes-pro`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Backup {
    /// `<id>-<20 digits>-change.zip`: before the AI changed something.
    Change,
    /// `<id>-<20 digits>-undo.zip`: before an Undo.
    BeforeUndo,
    /// `<id>-<version>-to-<version>.zip`: before a migration.
    Migration,
}

fn backup_kind(id: &str, name: &str) -> Option<Backup> {
    let rest = name.strip_prefix(id)?.strip_prefix('-')?.strip_suffix(".zip")?;
    let stamped = |tail: &str| rest.strip_suffix(tail).is_some_and(|at| at.len() == 20 && at.bytes().all(|b| b.is_ascii_digit()));
    // A version is digits, a dot, digits: `2-1.0.0` belongs to the Suite `<id>-2`.
    let version = |v: &str| v.split_once('.').is_some_and(|(major, minor)| !major.is_empty() && major.bytes().all(|b| b.is_ascii_digit()) && minor.starts_with(|c: char| c.is_ascii_digit()));
    if stamped("-change") {
        Some(Backup::Change)
    } else if stamped("-undo") {
        Some(Backup::BeforeUndo)
    } else {
        rest.split_once("-to-").is_some_and(|(from, to)| version(from) && version(to)).then_some(Backup::Migration)
    }
}

/// What a folder's files hold, in one word: whether anything in it is different. The memory file of an open database (`-shm`) says nothing of its content.
fn fingerprint(folder: &Path) -> String {
    use sha2::{Digest, Sha256};
    fn walk(root: &Path, dir: &Path, lines: &mut Vec<String>) {
        for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
            let (Ok(kind), path) = (entry.file_type(), entry.path()) else { continue };
            if kind.is_dir() {
                walk(root, &path, lines);
            } else if kind.is_file() && !path.to_string_lossy().ends_with("-shm") {
                lines.push(format!("{}|{}", path.strip_prefix(root).unwrap_or(&path).display(), crate::file_change::fingerprint(&path)));
            }
        }
    }
    let mut lines = Vec::new();
    walk(folder, folder, &mut lines);
    lines.sort();
    format!("{:x}", Sha256::digest(lines.join("\n").as_bytes()))
}

/// A step's name on its copy: the chat belongs to it, some providers count their calls anew in every chat.
pub fn step_name(chat: &str, call: &str) -> String {
    format!("{chat}/{call}")
}

/// Behind the step's name: another change had begun and not ended when this copy was made, so the copy holds a part of it and Undo would take the rest.
const MEANWHILE: &str = "\nmeanwhile";

/// Whether the copy was made for one of these steps. One without a name is from before copies had one: it goes with whatever step asks, as it did then.
fn is_of(copy: &Path, steps: &[String]) -> bool {
    match fs::read_to_string(copy.with_extension("step")) {
        Ok(of) => steps.iter().any(|step| step == of.strip_suffix(MEANWHILE).unwrap_or(&of)),
        Err(e) => e.kind() == io::ErrorKind::NotFound,
    }
}

fn forget(copy: &Path) {
    for file in [copy, &copy.with_extension("after"), &copy.with_extension("step")] {
        clear_scratch(file);
    }
}

/// How many "before the AI changed it" copies are kept per Suite.
pub const KEPT_CHANGE_SNAPSHOTS: usize = 5;

impl Profile {
    fn backups_dir(&self) -> PathBuf {
        self.module_data_root().join(".backups")
    }

    /// Bytes the module's data takes.
    pub fn module_data_size(&self, id: &str) -> u64 {
        dir_size(&self.module_data_dir(id))
    }

    /// Writes the module's data folder as a zip (to hand over, or to keep). Returns the bytes written.
    pub fn export_module_data(&self, id: &str, destination: &Path) -> Result<u64, LifecycleError> {
        let data = self.module_data_dir(id);
        if !data.is_dir() {
            return Err(LifecycleError::Archive(format!(
                "module '{id}' has no data folder"
            )));
        }
        zip_folder(&data, destination)?;
        Ok(fs::metadata(destination)?.len())
    }

    /// Replaces the module's data with the contents of a zip made by `export_module_data`.
    pub fn restore_module_data(&self, id: &str, archive: &Path) -> Result<(), LifecycleError> {
        let data = self.module_data_dir(id);
        let staging = self.module_data_root().join(format!(".restore-{id}"));
        clear_scratch(&staging);
        let outcome = (|| {
            unpack(archive, &staging, false)?;
            fs::create_dir_all(&staging)?; // an archive of an empty folder unpacks to nothing
            clear_scratch(&data); // the copy to go back to is made; if this one stays, the next line fails and says so
            fs::rename(&staging, &data)?;
            Ok(())
        })();
        clear_scratch(&staging);
        outcome
    }

    /// Keeps a copy of the Suite's data just before the AI changes it, so the change can be taken back. Only the latest
    /// `KEPT_CHANGE_SNAPSHOTS` are kept. `step`: what changes it (`step_name`; empty: the Suite's own page), so that Undo in one chat never takes back what
    /// another chat did. Returns whether a copy was made.
    pub fn snapshot_before_change(&self, id: &str, step: &str) -> io::Result<bool> {
        let data = self.module_data_dir(id);
        // A Suite that has stored nothing yet: the copy is an empty folder, so Undo of its first change leaves it empty again.
        fs::create_dir_all(&data)?;
        let dir = self.backups_dir();
        fs::create_dir_all(&dir)?;
        let copy = self.free_name(id, "change");
        // Whose it is first: a copy that nobody's Undo knows is none.
        let whose = if self.backups(id, Backup::Change).iter().any(|c| !c.with_extension("after").exists()) { format!("{step}{MEANWHILE}") } else { step.to_owned() };
        crate::safe_file::write(&copy.with_extension("step"), whose.as_bytes())?;
        if let Err(e) = zip_folder(&data, &copy) {
            clear_scratch(&copy.with_extension("step"));
            return Err(e);
        }
        self.keep_newest(id, Backup::Change, KEPT_CHANGE_SNAPSHOTS);
        Ok(true)
    }

    /// Nanoseconds, and never a name already taken: two changes in the same instant keep both copies (the name orders them).
    fn free_name(&self, id: &str, what: &str) -> PathBuf {
        let at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
        (at..).map(|at| self.backups_dir().join(format!("{id}-{at:020}-{what}.zip"))).find(|p| !p.exists()).expect("a free name")
    }

    fn keep_newest(&self, id: &str, kind: Backup, most: usize) {
        let all = self.backups(id, kind);
        for old in &all[..all.len().saturating_sub(most)] {
            forget(old);
        }
    }

    /// The AI's change to the Suite has ended: notes what its data is now, so Undo can tell later work from the change.
    pub fn note_after_change(&self, id: &str, step: &str) {
        // The step's own copy: another chat's change may have begun meanwhile.
        if let Some(latest) = self.backups(id, Backup::Change).into_iter().rfind(|copy| is_of(copy, &[step.to_owned()])) {
            // Without it Undo takes the person's later work for part of the change.
            crate::unwaited::or_log("note what a Suite's data is after a change", crate::safe_file::write(&latest.with_extension("after"), fingerprint(&self.module_data_dir(id)).as_bytes()));
        }
    }

    fn backups(&self, id: &str, kind: Backup) -> Vec<PathBuf> {
        let mut files: Vec<PathBuf> = fs::read_dir(self.backups_dir())
            .into_iter()
            .flatten()
            .filter_map(Result::ok)
            .map(|e| e.path())
            .filter(|p| p.file_name().is_some_and(|n| backup_kind(id, &n.to_string_lossy()) == Some(kind)))
            .collect();
        files.sort();
        files
    }

    /// Whether the change this step made to the Suite's data can still be taken back: only while it is the latest one. `steps`: its names, more than one
    /// when its chat went on in a copy.
    pub fn can_undo_change(&self, id: &str, steps: &[String]) -> bool {
        self.latest_change_of(id, steps).is_some()
    }

    fn latest_change_of(&self, id: &str, steps: &[String]) -> Option<PathBuf> {
        self.backups(id, Backup::Change).pop().filter(|copy| is_of(copy, steps))
    }

    /// Puts the Suite's data back as it was before this step's change, and forgets that copy. Nothing, when another change came after it. When something in it changed after that change, nothing is
    /// done until the person is `sure`. The data as it is now is always kept first.
    pub fn undo_last_change(&self, id: &str, steps: &[String], sure: bool) -> Result<Undone, LifecycleError> {
        let Some(latest) = self.latest_change_of(id, steps) else {
            return Ok(Undone::Nothing);
        };
        let data = self.module_data_dir(id);
        let after = latest.with_extension("after");
        let meanwhile = fs::read_to_string(latest.with_extension("step")).is_ok_and(|of| of.ends_with(MEANWHILE));
        let changed = meanwhile || fs::read_to_string(&after).ok().is_none_or(|then| then != fingerprint(&data));
        if changed && !sure {
            return Ok(Undone::ChangedSince { what: String::new() });
        }
        fs::create_dir_all(&data)?;
        let now = self.free_name(id, "undo");
        zip_folder(&data, &now)?;
        self.keep_newest(id, Backup::BeforeUndo, KEPT_BEFORE_UNDO);
        self.restore_module_data(id, &latest)?;
        forget(&latest);
        Ok(Undone::Done { kept: if changed { vec![now.file_name().unwrap_or_default().to_string_lossy().into_owned()] } else { vec![] } })
    }

    /// Deletes the module's data and its backups. Only ever asked for explicitly, so data that could not be deleted is an error, never "removed".
    pub fn purge_module_data(&self, id: &str) -> Result<(), LifecycleError> {
        gone(fs::remove_dir_all(self.module_data_dir(id)))?;
        if let Ok(entries) = fs::read_dir(self.backups_dir()) {
            for entry in entries.filter_map(Result::ok) {
                let name = entry.file_name().to_string_lossy().into_owned();
                if backup_kind(id, &name.strip_suffix(".after").or_else(|| name.strip_suffix(".step")).map_or(name.clone(), |n| format!("{n}.zip"))).is_some() {
                    gone(fs::remove_file(entry.path()))?;
                }
            }
        }
        Ok(())
    }

    /// Backs the data up, then runs the new version's migration. On failure the data is put back from the backup and
    /// the reason (with the program's last words) is returned.
    pub(crate) fn migrate_data(
        &self,
        manifest: &Manifest,
        from_version: &str,
    ) -> Result<(), String> {
        let migration = manifest.migration.as_ref().expect("checked by the caller");
        let data = self.module_data_dir(&manifest.id);
        fs::create_dir_all(&data).map_err(|e| e.to_string())?;
        let backup = self.backups_dir().join(format!(
            "{}-{from_version}-to-{}.zip",
            manifest.id, manifest.version
        ));
        zip_folder(&data, &backup).map_err(|e| format!("could not back the data up first: {e}"))?;
        self.prune_backups(&manifest.id);

        let dir = self.modules_dir().join(&manifest.id);
        let module = Module {
            manifest: manifest.clone(),
            dir: dir.clone(),
        };
        let mut command = Command::new(resolve(&migration.command, &dir));
        command
            .args(migration.args.iter().map(|a| resolve(a, &dir)))
            .current_dir(&dir)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .env_clear()
            .envs(self.environment())
            .envs(
                migration
                    .env
                    .iter()
                    .map(|(k, v)| (k.clone(), resolve(v, &dir))),
            )
            .envs(module_env(&module, &data))
            .env("LIOS_MODULE_DATA", &data)
            .env("LIOS_FROM_VERSION", from_version)
            .env("LIOS_TO_VERSION", &manifest.version);
        let outcome = run_with_timeout(
            command,
            Duration::from_secs(
                migration
                    .timeout_seconds
                    .unwrap_or(DEFAULT_MIGRATION_SECONDS)
                    .min(600),
            ),
        );
        if let Err(reason) = outcome {
            let restored = self.restore_module_data(&manifest.id, &backup);
            return Err(match restored {
                Ok(()) => format!("{reason}; the data was put back as it was"),
                Err(e) => format!(
                    "{reason}; and the data could not be put back ({e}); the backup is {}",
                    backup.display()
                ),
            });
        }
        Ok(())
    }

    fn prune_backups(&self, id: &str) {
        let Ok(entries) = fs::read_dir(self.backups_dir()) else {
            return;
        };
        let mut mine: Vec<(std::time::SystemTime, PathBuf)> = entries
            .filter_map(Result::ok)
            .filter(|e| {
                backup_kind(id, &e.file_name().to_string_lossy()) == Some(Backup::Migration)
            })
            .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
            .collect();
        mine.sort_by_key(|(time, _)| std::cmp::Reverse(*time));
        for (_, path) in mine.into_iter().skip(BACKUPS_KEPT) {
            clear_scratch(&path);
        }
    }
}

fn run_with_timeout(mut command: Command, limit: Duration) -> Result<(), String> {
    let mut child = command
        .spawn()
        .map_err(|e| format!("the migration could not start: {e}"))?;
    let mut stderr = child.stderr.take().expect("piped");
    let reader = std::thread::spawn(move || {
        let mut kept = Vec::new();
        let mut buffer = [0u8; 1024];
        while let Ok(n) = stderr.read(&mut buffer) {
            if n == 0 {
                break;
            }
            kept.extend_from_slice(&buffer[..n]);
            let excess = kept.len().saturating_sub(STDERR_KEPT);
            kept.drain(..excess);
        }
        String::from_utf8_lossy(&kept).trim().to_owned()
    });
    let begun = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status),
            Ok(None) if begun.elapsed() > limit => {
                crate::unwaited::end_child(&mut child);
                let _ = reader.join(); // ignored: what it read is not used, the time was up
                return Err(format!(
                    "the migration did not finish in {} seconds",
                    limit.as_secs()
                ));
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(25)),
            Err(e) => break Err(e),
        }
    };
    let words = reader.join().unwrap_or_default();
    match status {
        Ok(status) if status.success() => Ok(()),
        Ok(status) => Err(format!(
            "the migration failed ({status}){}",
            if words.is_empty() {
                String::new()
            } else {
                format!(": {words}")
            }
        )),
        Err(e) => Err(format!("the migration could not be watched: {e}")),
    }
}
/// A thing that was to be removed and is not there is removed.
fn gone(removed: io::Result<()>) -> io::Result<()> {
    match removed {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

#[cfg(test)]
mod change_undo_tests {
    use super::*;

    const DONE: Undone = Undone::Done { kept: vec![] };

    fn of(step: &str) -> Vec<String> {
        vec![step.to_owned()]
    }

    fn profile(tag: &str) -> Profile {
        let dir = std::env::temp_dir().join(format!("lios-undo-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Profile::create(&dir.join("profile")).unwrap()
    }

    #[test]
    fn a_change_can_be_taken_back_and_only_once_per_copy() {
        let p = profile("one");
        let data = p.module_data_dir("notes");
        fs::create_dir_all(&data).unwrap();
        fs::write(data.join("notes.txt"), "milk\n").unwrap();
        assert!(!p.can_undo_change("notes", &of("s")));
        assert!(p.snapshot_before_change("notes", "s").unwrap());
        fs::write(data.join("notes.txt"), "milk\nsomething the AI added\n").unwrap();
        p.note_after_change("notes", "s");
        assert!(p.can_undo_change("notes", &of("s")));
        assert_eq!(p.undo_last_change("notes", &of("s"), false).unwrap(), DONE);
        assert_eq!(fs::read_to_string(data.join("notes.txt")).unwrap(), "milk\n");
        assert_eq!(p.undo_last_change("notes", &of("s"), false).unwrap(), Undone::Nothing, "nothing left to undo");
    }

    #[test]
    fn copies_are_bounded_and_a_first_change_can_be_undone() {
        let p = profile("two");
        // The very first change of a Suite that has stored nothing yet can be undone too (back to empty).
        assert!(p.snapshot_before_change("ghost", "s").unwrap());
        fs::write(p.module_data_dir("ghost").join("first.txt"), "x").unwrap();
        p.note_after_change("ghost", "s");
        assert_eq!(p.undo_last_change("ghost", &of("s"), false).unwrap(), DONE);
        assert!(!p.module_data_dir("ghost").join("first.txt").exists());
        let data = p.module_data_dir("notes");
        fs::create_dir_all(&data).unwrap();
        for i in 0..(KEPT_CHANGE_SNAPSHOTS + 3) {
            fs::write(data.join("n.txt"), i.to_string()).unwrap();
            p.snapshot_before_change("notes", "s").unwrap();
            p.note_after_change("notes", "s");
        }
        assert_eq!(p.backups("notes", Backup::Change).len(), KEPT_CHANGE_SNAPSHOTS);
        // The newest copy is the state before the latest change.
        fs::write(data.join("n.txt"), "latest").unwrap();
        p.note_after_change("notes", "s");
        p.undo_last_change("notes", &of("s"), false).unwrap();
        assert_eq!(fs::read_to_string(data.join("n.txt")).unwrap(), (KEPT_CHANGE_SNAPSHOTS + 2).to_string());
    }

    /// Two Suites, one name the beginning of the other: each one's copies are its own.
    #[cfg(unix)]
    #[test]
    fn data_that_cannot_be_deleted_is_not_called_deleted() {
        use std::os::unix::fs::PermissionsExt;
        let p = profile("stays");
        let data = p.module_data_dir("notes");
        fs::create_dir_all(&data).unwrap();
        fs::write(data.join("n.txt"), "mine").unwrap();
        fs::set_permissions(&data, fs::Permissions::from_mode(0o500)).unwrap();
        let told = p.purge_module_data("notes");
        fs::set_permissions(&data, fs::Permissions::from_mode(0o700)).unwrap();
        assert!(told.is_err() && data.join("n.txt").exists());
        p.purge_module_data("notes").unwrap();
        assert!(!data.exists());
        p.purge_module_data("notes").expect("nothing left to delete is no failure");
    }

    #[test]
    fn a_suites_copies_are_never_taken_for_another_suites() {
        let p = profile("names");
        for (id, text) in [("notes", "mine"), ("notes-pro", "theirs")] {
            fs::create_dir_all(p.module_data_dir(id)).unwrap();
            fs::write(p.module_data_dir(id).join("n.txt"), text).unwrap();
        }
        p.snapshot_before_change("notes-pro", "s").unwrap();
        fs::write(p.backups_dir().join("notes-pro-1.0.0-to-2.0.0.zip"), "x").unwrap();
        fs::write(p.backups_dir().join("notes-2-1.0.0-to-2.0.0.zip"), "x").unwrap();
        assert!(!p.can_undo_change("notes", &of("s")));
        assert_eq!(p.undo_last_change("notes", &of("s"), true).unwrap(), Undone::Nothing);
        p.purge_module_data("notes").unwrap();
        assert!(p.can_undo_change("notes-pro", &of("s")) && p.backups_dir().join("notes-pro-1.0.0-to-2.0.0.zip").exists() && p.backups_dir().join("notes-2-1.0.0-to-2.0.0.zip").exists());
        // A migration keeps its own three, and never counts the copies Undo uses.
        for v in 0..5 {
            fs::write(p.backups_dir().join(format!("notes-pro-1.{v}.0-to-2.0.0.zip")), "x").unwrap();
        }
        p.prune_backups("notes-pro");
        assert!(p.can_undo_change("notes-pro", &of("s")));
        assert_eq!(p.backups("notes-pro", Backup::Migration).len(), BACKUPS_KEPT);
    }

    #[test]
    fn what_the_person_did_in_the_suite_after_the_ai_is_asked_about_and_kept() {
        let p = profile("later");
        let note = p.module_data_dir("notes").join("n.txt");
        fs::create_dir_all(note.parent().unwrap()).unwrap();
        fs::write(&note, "before").unwrap();
        p.snapshot_before_change("notes", "s").unwrap();
        fs::write(&note, "by the AI").unwrap();
        p.note_after_change("notes", "s");
        fs::write(&note, "by the AI, and by me").unwrap();
        assert_eq!(p.undo_last_change("notes", &of("s"), false).unwrap(), Undone::ChangedSince { what: String::new() });
        assert_eq!(fs::read_to_string(&note).unwrap(), "by the AI, and by me");
        let Undone::Done { kept } = p.undo_last_change("notes", &of("s"), true).unwrap() else { panic!() };
        assert_eq!(fs::read_to_string(&note).unwrap(), "before");
        p.restore_module_data("notes", &p.backups_dir().join(&kept[0])).unwrap();
        assert_eq!(fs::read_to_string(&note).unwrap(), "by the AI, and by me", "what was there is kept whole");
    }

    /// The disk fills up while the copy is written: half a copy must not become the one Undo uses.
    #[test]
    #[cfg(unix)]
    fn a_copy_that_was_not_finished_is_never_used() {
        use std::os::unix::fs::PermissionsExt;
        let p = profile("half");
        let data = p.module_data_dir("notes");
        fs::create_dir_all(&data).unwrap();
        fs::write(data.join("a.txt"), "x").unwrap();
        fs::write(data.join("b.txt"), "y").unwrap();
        fs::set_permissions(data.join("b.txt"), fs::Permissions::from_mode(0o000)).unwrap();
        assert!(p.snapshot_before_change("notes", "s").is_err());
        assert!(!p.can_undo_change("notes", &of("s")));
        assert_eq!(fs::read_dir(p.backups_dir()).unwrap().count(), 0);
    }

    #[test]
    fn two_changes_and_two_undos_ask_nothing() {
        let p = profile("two-undos");
        let data = p.module_data_dir("notes");
        fs::create_dir_all(&data).unwrap();
        for text in ["one", "two", "three"] {
            if text != "one" {
                p.snapshot_before_change("notes", "s").unwrap();
            }
            fs::write(data.join("n.txt"), text).unwrap();
            fs::write(data.join("n.db-shm"), text).unwrap();
            p.note_after_change("notes", "s");
        }
        fs::write(data.join("n.db-shm"), "the program's own notes in memory").unwrap();
        for text in ["two", "one"] {
            std::thread::sleep(Duration::from_millis(20));
            assert_eq!(p.undo_last_change("notes", &of("s"), false).unwrap(), DONE);
            assert_eq!(fs::read_to_string(data.join("n.txt")).unwrap(), text);
        }
    }

    /// Two chats at work in one Suite: each may take back its own change only, and only while nothing came after it.
    #[test]
    fn undo_in_one_chat_never_takes_back_what_another_did() {
        let p = profile("two-chats");
        let note = p.module_data_dir("notes").join("n.txt");
        fs::create_dir_all(note.parent().unwrap()).unwrap();
        fs::write(&note, "before").unwrap();
        for (step, text) in [("a", "by A"), ("b", "by A and B")] {
            p.snapshot_before_change("notes", step).unwrap();
            fs::write(&note, text).unwrap();
            p.note_after_change("notes", step);
        }
        assert!(!p.can_undo_change("notes", &of("a")));
        for sure in [false, true] {
            assert_eq!(p.undo_last_change("notes", &of("a"), sure).unwrap(), Undone::Nothing);
        }
        assert_eq!(fs::read_to_string(&note).unwrap(), "by A and B");
        assert_eq!(p.undo_last_change("notes", &of("b"), false).unwrap(), DONE);
        assert_eq!(p.undo_last_change("notes", &of("a"), false).unwrap(), DONE, "B's is gone, so A's is the latest again");
        assert_eq!(fs::read_to_string(&note).unwrap(), "before");
        // The same call number in another chat is another step; a chat that went on in a copy still knows its own.
        p.snapshot_before_change("notes", &step_name("chat-b", "call_0")).unwrap();
        assert!(!p.can_undo_change("notes", &[step_name("chat-a", "call_0")]));
        assert!(p.can_undo_change("notes", &[step_name("chat-b2", "call_0"), step_name("chat-b", "call_0")]));
        // A change from before the update can still be taken back, until a newer one is made.
        fs::remove_file(p.backups("notes", Backup::Change).pop().unwrap().with_extension("step")).unwrap();
        assert!(p.can_undo_change("notes", &of("a")));
        // What the person did on the Suite's own page belongs to no chat.
        p.snapshot_before_change("notes", "").unwrap();
        assert!(!p.can_undo_change("notes", &of("a")));
        p.note_after_change("notes", "");
        // Two at the same time: A ends after B has begun, and what it leaves is noted at its own copy.
        p.snapshot_before_change("notes", "a").unwrap();
        p.snapshot_before_change("notes", "b").unwrap();
        p.note_after_change("notes", "a");
        let copies = p.backups("notes", Backup::Change);
        assert_eq!(copies.iter().map(|c| c.with_extension("after").exists()).collect::<Vec<_>>(), [false, true, true, false]);
        p.purge_module_data("notes").unwrap();
        assert_eq!(fs::read_dir(p.backups_dir()).unwrap().count(), 0, "nothing of it stays");
    }

    /// A begins, B begins (its copy holds half of A's work), A writes on and ends, B ends: Undo of B would take A's second half without a word.
    #[test]
    fn undo_of_a_change_that_ran_beside_another_asks_first_and_the_next_one_does_not() {
        let p = profile("beside");
        let data = p.module_data_dir("notes");
        let write = |name: &str, text: &str| fs::write(data.join(name), text).unwrap();
        p.snapshot_before_change("notes", "a").unwrap();
        write("a.txt", "half");
        p.snapshot_before_change("notes", "b").unwrap();
        write("a.txt", "whole");
        p.note_after_change("notes", "a");
        write("b.txt", "b");
        p.note_after_change("notes", "b");
        assert_eq!(p.undo_last_change("notes", &of("b"), false).unwrap(), Undone::ChangedSince { what: String::new() });
        assert_eq!(fs::read_to_string(data.join("a.txt")).unwrap(), "whole");
        // Both have ended: the next change stands alone again.
        p.snapshot_before_change("notes", "c").unwrap();
        write("c.txt", "c");
        p.note_after_change("notes", "c");
        assert_eq!(p.undo_last_change("notes", &of("c"), false).unwrap(), DONE);
        let Undone::Done { kept } = p.undo_last_change("notes", &of("b"), true).unwrap() else { panic!() };
        assert_eq!(kept.len(), 1, "what was there is kept whole");
    }
}
