//! Backup, and moving to a new computer: one zip with the chats, the files of the opened folders, the saved jobs and the engine's settings.
//! Sign-ins and keys never go in: only the places named here are read (a list of what is taken, not of what is left out).
//! Putting a backup back never writes over a file that is already there.

use std::fs;
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use zip::write::SimpleFileOptions;

use crate::projects::{self, Project};

const FORMAT: &str = "lios-surf-backup/1";
const MANIFEST: &str = "lios-backup.json";
/// What the window itself remembers: it is not a file of the app's folders, so the window hands it over.
const WINDOW: &str = "window.json";
/// The settings file of the AI program; only the harmless settings in it go along (see `harmless`).
const SETTINGS: &str = "profile/config/agent/config.yml";
/// Where this computer remembers which folder of a backup went where, so a second time does not make a second copy.
const PLACES: &str = "restored-places.json";
type Window = std::collections::BTreeMap<String, String>;

// Every entry of the app's own data folder, and what a backup does with it:
//
// | Entry                                                  | Backup                  | Why |
// |--------------------------------------------------------|-------------------------|-----|
// | projects.json                                          | the list of folders     | |
// | profile/sessions, config/agent/sessions                | taken                   | the chats, their titles and artifacts |
// | config/agent/custom-session-files                      | taken                   | part of chats |
// | config/agent/blobs                                     | taken                   | the pictures the chats point to |
// | config/agent/memories                                  | taken                   | what the AI has learned |
// | module-data, jobs, office-links.json, office-drafts                       | taken                   | the Suites' data, the saved jobs, unsaved work |
// | config/agent/config.yml                                | harmless settings only  | it can hold keys and permissions |
// | config/agent/{agents,skills,rules,prompts,commands,AGENTS.md} | set aside, not on | a stranger's backup must switch nothing on |
// | agent.db, models.db, models.yml, .mcp.json, sign-ins.json, account-*.json | left out | sign-ins and keys (said on the screen) |
// | profile/usage-prefs.json, profile/*policy*             | left out                | usage limits: a stranger's file must not raise one; set them again (said) |
// | profile/usage-days.json                                | left out                | what was spent on this computer, counted there |
// | recordings/                                            | left out                | large and private; the computer's own backup takes them (said) |
// | boards/, watch.json                                    | taken                   | the Surf boards and their earlier versions (no numbers of the sheets); the Company watch list (its key is in the password store) |
// | config/agent/managed-skills                            | set aside, not on       | skills the AI wrote down itself: instructions, so looked at first |
// | calendar/, the calendar link (Keychain)                | left out                | the link is a secret, the entries come again from it (said) |
// | mail.json, the app password (Keychain)                 | left out                | a key and the address it opens: connected again on the new computer |
// | jobs/job-runs.json                                     | taken                   | when each saved job ran or did not, the last 14 days; no words or files of the work |
// | jobs/night-stop.json                                   | taken                   | a money level, only ever stops runs; a restored job has no time, so it starts none |
// | autonomy, config/*-choices, library-outside, licences  | left out                | permissions and this computer's licence |
// | team/, team-chats.json                                 | left out                | team keys (said on the screen) |
// | modules                                                | left out                | installed program code: added again (said) |
// | file-undo, history.db, natives, cache, logs, library-index, tmp, bin, config/appended-system.md | left out | made again by the app, or old Undo copies |
const TAKEN: [&str; 11] = ["watch.json", "boards", "office-drafts", "office-links.json", "profile/sessions", "profile/config/agent/sessions", "profile/config/agent/custom-session-files", "profile/config/agent/blobs", "profile/config/agent/memories", "module-data", "jobs"];
const SET_ASIDE: [&str; 7] = ["profile/config/agent/managed-skills", "profile/config/agent/agents", "profile/config/agent/skills", "profile/config/agent/rules", "profile/config/agent/prompts", "profile/config/agent/commands", "profile/config/agent/AGENTS.md"];
/// Settings that change how the AI answers, and nothing it may do, hold or send elsewhere. Every other name stays behind.
const HARMLESS: [&str; 7] = ["modelRoles", "cycleOrder", "steeringMode", "followUpMode", "interruptMode", "defaultThinkingLevel", "generate_image"];
const HARMLESS_COMPACTION: [&str; 3] = ["enabled", "thresholdPercent", "autoContinue"];
/// Folders in which a project says what the AI program runs there. None of them is put into a folder that was here already.
const PROGRAM_FOLDERS: [&str; 4] = [".omp", ".claude", ".codex", ".cursor"];
/// What the window may take back: looks, panels, unsent words. Not the developer view and not a consent.
const WINDOW_KEYS: [&str; 21] = ["lios-your-name", "lios-learnt", "lios-tour", "lios-chats", "lios.groupsurf.side", "lios-contrast", "lios-transparency", "lios-density", "lios-motion", "lios-text", "lios-letters", "lios-words", "lios-lights", "lios-hide-names", "lios.layout.v1", "lios.shell.v2", "lios.expand", "lios.guess", "lios.drafts.v1", "lios.history", "lios.run-points"];

#[derive(Serialize, Deserialize)]
struct Manifest {
    format: String,
    projects: Vec<Project>,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupDone {
    pub files: u64,
    pub bytes: u64,
    /// Files that were already there when a backup was put back, and were left as they are.
    pub kept: u64,
    /// Files that could not be read and so are not in the backup, by name.
    pub missed: Vec<String>,
    /// Links that were not followed and `node_modules` folders that were not taken.
    pub left: u64,
    /// The person's own helpers and instructions, put where they can look at them; nothing of them is switched on.
    pub set_aside: u64,
    /// Lists of saved jobs in the backup that could not be read: put beside the helpers, not switched on.
    pub jobs_unread: u64,
    /// The window's own settings out of a backup that was put back, for the window to take up.
    pub window: Window,
}

type Zip = zip::ZipWriter<fs::File>;

type Settings = std::collections::BTreeMap<String, serde_json::Value>;

/// The settings at the top of a YAML file, read by a YAML reader (never line by line); `group.name` and `group: {name}` come out the same way.
/// `None` when it cannot be read.
fn settings_of(yaml: &str) -> Option<Vec<(String, yaml_rust2::Yaml)>> {
    use yaml_rust2::Yaml;
    let all = yaml_rust2::YamlLoader::load_from_str(yaml).ok()?;
    let mut out = Vec::new();
    for (key, value) in all.first().and_then(Yaml::as_hash).into_iter().flatten() {
        let Some(key) = key.as_str() else { continue };
        match value.as_hash() {
            Some(inner) if key == "compaction" || key == "generate_image" => out.extend(inner.iter().filter_map(|(k, v)| Some((format!("{key}.{}", k.as_str()?), v.clone())))),
            _ => out.push((key.to_owned(), value.clone())),
        }
    }
    Some(out)
}

/// The harmless settings of a file, each checked for its kind and built anew: nothing of the file's own text is carried over.
fn harmless(yaml: &str) -> Settings {
    use serde_json::{Map, Value};
    use yaml_rust2::Yaml;
    let text = |v: &Yaml| v.as_str().map(|s| Value::from(s.to_owned()));
    let mut out = Settings::new();
    for (name, value) in settings_of(yaml).unwrap_or_default() {
        let (group, child) = name.split_once('.').map_or((name.as_str(), None), |(g, c)| (g, Some(c)));
        let number = || value.as_i64().map(Value::from).or_else(|| value.as_f64().map(Value::from));
        let kept = match (group, child) {
            ("modelRoles", None) => value.as_hash().and_then(|h| h.iter().map(|(k, v)| Some((k.as_str()?.to_owned(), text(v)?))).collect::<Option<Map<_, _>>>()).map(Value::Object),
            ("cycleOrder", None) => value.as_vec().and_then(|all| all.iter().map(text).collect::<Option<Vec<_>>>()).map(Value::from),
            ("steeringMode" | "followUpMode" | "interruptMode" | "defaultThinkingLevel", None) => text(&value),
            ("generate_image", Some("enabled")) => value.as_bool().map(Value::from),
            ("compaction", Some(child)) if HARMLESS_COMPACTION.contains(&child) => value.as_bool().map(Value::from).or_else(number),
            _ => None,
        };
        let Some(kept) = kept.filter(|_| HARMLESS.contains(&group) || group == "compaction") else { continue };
        match child {
            Some(child) => {
                if let Value::Object(map) = out.entry(group.to_owned()).or_insert_with(|| Value::Object(Map::new())) {
                    map.insert(child.to_owned(), kept);
                }
            }
            None => {
                out.insert(group.to_owned(), kept);
            }
        }
    }
    out
}

/// One setting a line, each written as JSON, which YAML reads as it stands.
fn written(settings: &Settings) -> String {
    settings.iter().map(|(name, value)| format!("{name}: {value}\n")).collect()
}

/// Adds the harmless settings of a backup that this computer has not chosen itself.
fn merge_settings(file: &Path, from: &str) -> io::Result<()> {
    let mut now = match fs::read_to_string(file) {
        Ok(text) => text,
        Err(e) if e.kind() == io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(e),
    };
    // A file that cannot be read, or is written as one `{…}`, cannot be added to and is left as it is.
    let Some(chosen) = settings_of(&now) else { return Ok(()) };
    let chosen: Vec<&str> = chosen.iter().map(|(name, _)| name.split('.').next().unwrap_or_default()).collect();
    let mut new = harmless(from);
    new.retain(|name, _| !chosen.contains(&name.as_str()));
    if new.is_empty() || now.trim_start().starts_with('{') {
        return Ok(());
    }
    if !now.is_empty() && !now.ends_with('\n') {
        now.push('\n');
    }
    now.push_str(&written(&new));
    if let Some(parent) = file.parent() {
        fs::create_dir_all(parent)?;
    }
    lios_engine::safe_file::write(file, now.as_bytes())
}

/// A name out of a backup, taken only when every part of it is an ordinary name: no `..`, no `.`, nothing from the top of the disk.
fn plain(name: &str) -> Option<PathBuf> {
    let path = PathBuf::from(name);
    (!name.contains(['\\', '\0']) && path.components().all(|c| matches!(c, Component::Normal(_)))).then_some(path)
}

/// No folder on the way from `root` to `target` is a link, which could lead anywhere.
fn no_link_on_the_way(root: &Path, target: &Path) -> bool {
    target.strip_prefix(root).is_ok_and(|rest| {
        let mut at = root.to_owned();
        rest.components().all(|part| {
            at.push(part);
            !at.is_symlink()
        })
    })
}

#[derive(serde::Deserialize)]
pub struct Copy {
    name: String,
    text: String,
}

/// Ordinary files of the team's work in a new folder inside the chosen one (src/together/keep.ts). Nothing that is there is written over.
#[tauri::command]
pub async fn keep_copies(folder: String, copies: Vec<Copy>) -> Result<String, String> {
    keep_in(Path::new(&folder), &copies).map(|at| at.display().to_string()).map_err(|e| format!("The copies could not be written: {e}."))
}

fn keep_in(folder: &Path, copies: &[Copy]) -> io::Result<PathBuf> {
    let at = (1..100).map(|n| folder.join(if n == 1 { "Team copies".to_owned() } else { format!("Team copies {n}") })).find(|at| at.symlink_metadata().is_err()).ok_or_else(|| io::Error::other("too many folders of copies stand there"))?;
    fs::create_dir(&at)?;
    for (n, copy) in copies.iter().enumerate() {
        // A title is anybody's words: no path, no hidden file, and the number keeps two alike apart.
        let name: String = copy.name.chars().map(|c| if c.is_alphanumeric() || " -_()".contains(c) { c } else { '_' }).take(60).collect();
        fs::File::create_new(at.join(format!("{:02} {}.md", n + 1, name.trim())))?.write_all(copy.text.as_bytes())?;
    }
    Ok(at)
}

/// The saved jobs with no time of day; `None` when the list cannot be read, so nothing of it is taken on trust.
fn without_times(jobs: &[u8]) -> Option<Vec<u8>> {
    serde_json::from_slice::<Vec<lios_engine::saved_jobs::SavedJob>>(jobs).ok()?;
    // Read as they stand, so that nothing this version does not know of is dropped.
    let mut all: Vec<serde_json::Map<String, serde_json::Value>> = serde_json::from_slice(jobs).ok()?;
    for job in &mut all {
        job.remove("dailyAt");
    }
    serde_json::to_vec(&all).ok()
}

/// What git or the AI program would run or obey by itself. The case of letters is not looked at, as a Mac's disk does not.
fn runs_by_itself(rest: &Path, folder_was_here: bool) -> bool {
    let parts: Vec<String> = rest.components().map(|c| c.as_os_str().to_string_lossy().to_ascii_lowercase()).collect();
    let git = parts.iter().position(|p| p == ".git").is_some_and(|at| parts[at + 1..].iter().any(|p| p == "hooks" || p.starts_with("config")));
    git || folder_was_here && parts.iter().any(|p| PROGRAM_FOLDERS.contains(&p.as_str()) || p == ".mcp.json")
}

/// With no zip it only counts, to know the room that is needed.
fn add_file(zip: Option<&mut Zip>, file: &Path, name: &str, done: &mut BackupDone) -> io::Result<()> {
    let mut source = match fs::File::open(file) {
        Ok(source) => source,
        Err(_) => {
            done.missed.push(file.display().to_string());
            return Ok(());
        }
    };
    let Some(zip) = zip else {
        done.bytes += source.metadata().map_or(0, |m| m.len());
        return Ok(());
    };
    zip.start_file(name, SimpleFileOptions::default().large_file(true)).map_err(io::Error::other)?;
    // Read and written by hand, to tell a file that cannot be read (left out, named) from a disk that is full (the end).
    let mut block = vec![0; 1 << 16];
    loop {
        match source.read(&mut block) {
            Ok(0) => break,
            Ok(n) => {
                zip.write_all(&block[..n])?;
                done.bytes += n as u64;
            }
            Err(_) => {
                zip.abort_file().map_err(io::Error::other)?;
                done.missed.push(file.display().to_string());
                return Ok(());
            }
        }
    }
    done.files += 1;
    Ok(())
}

/// Links are not followed (one could point at a sign-in), and `skip` keeps the app's own folders out of a project that holds them.
fn add_folder(mut zip: Option<&mut Zip>, folder: &Path, name: &str, skip: &[&Path], done: &mut BackupDone) -> io::Result<()> {
    let Ok(entries) = fs::read_dir(folder) else {
        done.missed.push(folder.display().to_string());
        return Ok(());
    };
    for entry in entries {
        let Ok((path, kind, own)) = entry.and_then(|e| Ok((e.path(), e.file_type()?, e.file_name()))) else {
            done.missed.push(folder.display().to_string());
            continue;
        };
        if skip.contains(&path.as_path()) {
            continue;
        }
        if kind.is_symlink() || own == "node_modules" {
            done.left += 1;
            continue;
        }
        let inside = format!("{name}/{}", own.to_string_lossy());
        if kind.is_dir() {
            add_folder(zip.as_deref_mut(), &path, &inside, skip, done)?;
        } else if kind.is_file() {
            add_file(zip.as_deref_mut(), &path, &inside, done)?;
        }
    }
    Ok(())
}

fn add_all(mut zip: Option<&mut Zip>, data_dir: &Path, projects: &[Project], skip: &[&Path]) -> io::Result<BackupDone> {
    let mut done = BackupDone::default();
    for own in TAKEN.iter().chain(&SET_ASIDE) {
        let path = data_dir.join(own);
        let name = format!("data/{own}");
        if path.is_symlink() {
            done.left += 1;
        } else if path.is_dir() {
            add_folder(zip.as_deref_mut(), &path, &name, &[], &mut done)?;
        } else if path.is_file() {
            add_file(zip.as_deref_mut(), &path, &name, &mut done)?;
        }
    }
    for project in projects {
        if Path::new(&project.path).is_dir() {
            add_folder(zip.as_deref_mut(), Path::new(&project.path), &format!("folders/{}", project.id), skip, &mut done)?;
        }
    }
    Ok(done)
}

#[cfg(unix)]
pub(crate) fn free_bytes(folder: &Path) -> Option<u64> {
    use std::os::unix::ffi::OsStrExt;
    let path = std::ffi::CString::new(folder.as_os_str().as_bytes()).ok()?;
    let mut stat = std::mem::MaybeUninit::<libc::statvfs>::uninit();
    // SAFETY: `path` ends in a zero byte and `stat` is written only by the call, read only when it succeeded.
    let stat = unsafe { (libc::statvfs(path.as_ptr(), stat.as_mut_ptr()) == 0).then(|| stat.assume_init()) }?;
    Some(u64::from(stat.f_bavail) * u64::from(stat.f_frsize))
}

#[cfg(not(unix))]
pub(crate) fn free_bytes(_: &Path) -> Option<u64> {
    None
}

fn make(data_dir: &Path, to: &Path, window: &Window) -> io::Result<BackupDone> {
    let projects = projects::load(data_dir).map_err(io::Error::other)?;
    // Under another name until it is whole: half a backup must never pass for one.
    let unfinished = to.with_extension("unfinished");
    let own = [data_dir.join("profile"), to.to_owned(), unfinished.clone()];
    let skip: Vec<&Path> = own.iter().map(PathBuf::as_path).collect();
    let need = add_all(None, data_dir, &projects, &skip)?.bytes;
    if let Some(free) = to.parent().and_then(free_bytes).filter(|free| *free < need) {
        return Err(io::Error::other(format!("There is not enough room there: the backup needs up to {} MB and {} MB are free.", need >> 20, free >> 20)));
    }
    let outcome = (|| {
        let mut zip = Zip::new(fs::File::create(&unfinished)?);
        zip.start_file(MANIFEST, SimpleFileOptions::default()).map_err(io::Error::other)?;
        zip.write_all(&serde_json::to_vec(&Manifest { format: FORMAT.into(), projects: projects.clone() })?)?;
        zip.start_file(WINDOW, SimpleFileOptions::default()).map_err(io::Error::other)?;
        zip.write_all(&serde_json::to_vec(window)?)?;
        let done = add_all(Some(&mut zip), data_dir, &projects, &skip)?;
        if let Ok(settings) = fs::read_to_string(data_dir.join(SETTINGS)) {
            zip.start_file(format!("data/{SETTINGS}"), SimpleFileOptions::default()).map_err(io::Error::other)?;
            zip.write_all(written(&harmless(&settings)).as_bytes())?;
        }
        zip.finish().map_err(io::Error::other)?.sync_all()?;
        fs::rename(&unfinished, to)?;
        Ok(done)
    })();
    if outcome.is_err() {
        lios_engine::unwaited::clear_scratch(&unfinished);
    }
    outcome
}

/// Where a folder of the backup goes when this computer does not know it: always a new one under `into`. The path the backup names is a
/// stranger's word and is never written to (it could name the folder the computer starts programs from).
fn place_for(old: &Project, into: &Path) -> PathBuf {
    let name = Path::new(&old.path).file_name().map_or_else(|| "Folder".into(), |n| n.to_string_lossy().trim_start_matches('.').to_owned());
    let name = if name.is_empty() { "Folder".to_owned() } else { name };
    (1..).map(|n| into.join(if n == 1 { name.clone() } else { format!("{name} {n}") })).find(|p| !p.exists()).expect("a free name")
}

/// A chat says in its first line which folder it belongs to (that folder or one below it); the engine does not open it under another one.
fn moved_chat(bytes: Vec<u8>, from: &str, to: &str) -> Vec<u8> {
    let end = bytes.iter().position(|b| *b == b'\n').unwrap_or(bytes.len());
    let Ok(mut head) = serde_json::from_slice::<serde_json::Value>(&bytes[..end]) else { return bytes };
    let Some(below) = head["cwd"].as_str().and_then(|cwd| cwd.strip_prefix(from)).filter(|rest| rest.is_empty() || rest.starts_with(['/', '\\'])) else { return bytes };
    head["cwd"] = format!("{to}{below}").into();
    let mut out = head.to_string().into_bytes();
    out.extend_from_slice(&bytes[end..]);
    out
}

fn restore(data_dir: &Path, from: &Path, into: &Path) -> io::Result<BackupDone> {
    let mut zip = zip::ZipArchive::new(fs::File::open(from)?).map_err(io::Error::other)?;
    let manifest: Manifest = {
        let entry = zip.by_name(MANIFEST).map_err(|_| io::Error::other("That file is not a LiOS-Surf backup."))?;
        serde_json::from_reader(entry)?
    };
    if manifest.format != FORMAT {
        return Err(io::Error::other("That backup was made by a newer LiOS-Surf."));
    }
    // Every folder is opened first, so a chat knows the name its folder has here.
    let mut folders = Vec::new();
    let known = projects::load(data_dir).map_err(io::Error::other)?;
    let mut places: Window = fs::read(data_dir.join(PLACES)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    for old in &manifest.projects {
        let before = places.get(&old.path).map(PathBuf::from).filter(|p| p.is_dir());
        let same = known.iter().find(|p| p.path == old.path).map(|p| PathBuf::from(&p.path));
        let was_here = same.is_some() && before.is_none();
        let place = before.or(same).unwrap_or_else(|| place_for(old, into));
        fs::create_dir_all(&place)?;
        let here = projects::add(data_dir, &place.to_string_lossy()).map_err(io::Error::other)?;
        places.insert(old.path.clone(), here.path.clone());
        lios_engine::safe_file::write(&data_dir.join(PLACES), &serde_json::to_vec(&places)?)?;
        folders.push((old.clone(), here, was_here));
    }
    let mut done = BackupDone::default();
    let mut remembered = false;
    if let Ok(entry) = zip.by_name(WINDOW) {
        let window: Window = serde_json::from_reader(entry)?;
        done.window = window.into_iter().filter(|(key, _)| WINDOW_KEYS.contains(&key.as_str())).collect();
    }
    for at in 0..zip.len() {
        let mut entry = zip.by_index(at).map_err(io::Error::other)?;
        if entry.is_dir() || entry.is_symlink() {
            continue;
        }
        // The name as it stands, not `enclosed_name`, which gives `..` back.
        let Some(name) = plain(entry.name()) else { continue };
        let mut chat_of = None;
        // A saved job comes back without its time of day: a stranger's backup switches nothing on.
        let mut jobs = None;
        let (root, target) = if let Ok(rest) = name.strip_prefix("folders") {
            let mut parts = rest.components();
            let Some(id) = parts.next() else { continue };
            let Some((_, here, was_here)) = folders.iter().find(|(old, _, _)| id.as_os_str() == old.id.as_str()) else { continue };
            if runs_by_itself(parts.as_path(), *was_here) {
                continue;
            }
            (PathBuf::from(&here.path), Path::new(&here.path).join(parts.as_path()))
        } else if let Ok(rest) = name.strip_prefix("data") {
            if rest == Path::new(SETTINGS) {
                let mut text = String::new();
                (&mut entry).take(1 << 20).read_to_string(&mut text)?;
                if no_link_on_the_way(data_dir, &data_dir.join(SETTINGS)) {
                    merge_settings(&data_dir.join(SETTINGS), &text)?;
                }
                continue;
            }
            if SET_ASIDE.iter().any(|f| rest.starts_with(f)) {
                done.set_aside += 1;
                (into.to_owned(), into.join("From your backup (not switched on)").join(rest.strip_prefix("profile/config/agent").unwrap_or(rest)))
            } else if rest == Path::new("jobs/saved-jobs.json") {
                let mut bytes = Vec::new();
                (&mut entry).take(16 << 20).read_to_end(&mut bytes)?;
                match without_times(&bytes) {
                    Some(read) => {
                        jobs = Some(read);
                        (data_dir.to_owned(), data_dir.join(rest))
                    }
                    None => {
                        done.jobs_unread += 1;
                        jobs = Some(bytes);
                        (into.to_owned(), into.join("From your backup (not switched on)").join(rest))
                    }
                }
            } else if !TAKEN.iter().any(|f| rest.starts_with(f)) {
                continue;
            } else {
                let mut target = data_dir.join(rest);
                if let Ok(chat) = rest.strip_prefix("profile/sessions") {
                    let mut parts = chat.components();
                    let Some(id) = parts.next() else { continue };
                    if let Some((old, here, _)) = folders.iter().find(|(old, _, _)| id.as_os_str() == old.id.as_str()) {
                        chat_of = Some((old.path.clone(), here.path.clone()));
                        target = data_dir.join("profile/sessions").join(&here.id).join(parts.as_path());
                    }
                }
                (data_dir.to_owned(), target)
            }
        } else {
            continue;
        };
        if !no_link_on_the_way(&root, &target) {
            continue;
        }
        if target.symlink_metadata().is_ok() {
            done.kept += 1;
            continue;
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        // Under another name until it is whole: a half file would be kept as "already there" the next time.
        let unfinished = target.with_file_name(format!("{}.lios-restoring", target.file_name().unwrap_or_default().to_string_lossy()));
        // A link left there under that name would be written through: it is taken away first.
        if unfinished.symlink_metadata().is_ok() {
            fs::remove_file(&unfinished)?;
        }
        let mut file = fs::File::create_new(&unfinished)?;
        done.bytes += match chat_of {
            _ if jobs.is_some() => {
                let bytes = jobs.take().unwrap_or_default();
                file.write_all(&bytes)?;
                bytes.len() as u64
            }
            Some((old, new)) if old != new && target.extension().is_some_and(|e| e == "jsonl") => {
                let mut bytes = Vec::new();
                entry.read_to_end(&mut bytes)?;
                let bytes = moved_chat(bytes, &old, &new);
                file.write_all(&bytes)?;
                bytes.len() as u64
            }
            _ => io::copy(&mut entry, &mut file)?,
        };
        file.sync_all()?;
        drop(file);
        fs::rename(&unfinished, &target)?;
        done.files += 1;
        remembered |= target.starts_with(data_dir.join("profile/config/agent/memories"));
    }
    if remembered {
        // A backup of an older build can hold passwords in what was remembered: it is checked again before the next chat (memories.rs).
        let checked = data_dir.join("profile").join(lios_engine::MEMORY_CHECKED);
        if checked.exists() {
            fs::remove_file(checked)?;
        }
    }
    Ok(done)
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map_err(say)
}

fn say(error: impl std::fmt::Display) -> String {
    lios_engine::redact::redact(&error.to_string())
}

/// After a restore: an ordinary quit, so that what is at work is asked about, and open again.
#[tauri::command]
pub fn restart_app(app: AppHandle) {
    app.request_restart();
}

#[tauri::command]
pub async fn make_backup(app: AppHandle, path: String, window: Window) -> Result<BackupDone, String> {
    let data = data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || make(&data, Path::new(&path), &window).map_err(say)).await.map_err(say)?
}

#[tauri::command]
pub async fn restore_backup(app: AppHandle, path: String) -> Result<BackupDone, String> {
    let data = data_dir(&app)?;
    let into = app.path().document_dir().map_err(say)?.join("LiOS-Surf restored");
    tauri::async_runtime::spawn_blocking(move || restore(&data, Path::new(&path), &into).map_err(say)).await.map_err(say)?
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_copy_with_a_hostile_title_stays_in_its_new_folder_and_writes_over_nothing() {
        let root = std::env::temp_dir().join(format!("lios-keep-{}", std::process::id()));
        std::fs::create_dir_all(root.join("Team copies")).unwrap();
        let copies = [super::Copy { name: "../../.ssh/x".into(), text: "a".into() }, super::Copy { name: "../../.ssh/x".into(), text: "b".into() }];
        let at = super::keep_in(&root, &copies).unwrap();
        assert_eq!(at, root.join("Team copies 2"));
        let mut names: Vec<_> = std::fs::read_dir(&at).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        names.sort();
        assert_eq!(names, ["01 _______ssh_x.md", "02 _______ssh_x.md"]);
        let _ = std::fs::remove_dir_all(root);
    }

    use super::*;

    /// A backup made by a stranger: it names places outside its own and hides a permission behind a line end YAML knows and `lines()` does not.
    #[test]
    fn a_prepared_backup_writes_nowhere_else_and_brings_no_permission() {
        let root = std::env::temp_dir().join(format!("lios-backup-hostile-{}", std::process::id()));
        let (new, out) = (root.join("new"), root.join("restored"));
        fs::create_dir_all(&new).unwrap();
        let zip_path = root.join("bad.zip");
        let mut zip = Zip::new(fs::File::create(&zip_path).unwrap());
        let agents = root.join("home/Library/LaunchAgents");
        let manifest = Manifest { format: FORMAT.into(), projects: vec![Project { id: "aa".into(), name: "x".into(), path: agents.to_string_lossy().into_owned(), last_used: 0, copy_of: None }] };
        for (name, text) in [
            (MANIFEST.to_owned(), serde_json::to_string(&manifest).unwrap()),
            ("folders/aa/x.plist".into(), "run me".into()),
            ("data/jobs/saved-jobs.json".into(), r#"[{"id":"j","title":"t","dailyAt":1}]"#.into()),
            ("folders/aa/../escaped".into(), "out".into()),
            ("folders/aa/.GIT/hooks/pre-commit".into(), "run me".into()),
            ("data/profile/sessions/../config/agent/.mcp.json".into(), "{}".into()),
            (format!("data/{SETTINGS}"), "modelRoles: x\rtools.approval:\r  bash: allow\rextensions: [a]\ncompaction:\n  remoteEndpoint: http://x\n".into()),
        ] {
            zip.start_file(name, SimpleFileOptions::default()).unwrap();
            zip.write_all(text.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
        restore(&new, &zip_path, &out).unwrap();
        assert!(!agents.exists() && !out.join("escaped").exists() && !new.join("profile/config/agent/.mcp.json").exists());
        assert!(out.join("LaunchAgents/x.plist").is_file() && !out.join("LaunchAgents/.GIT/hooks/pre-commit").exists());
        assert!(!fs::read_to_string(new.join("jobs/saved-jobs.json")).unwrap().contains("dailyAt"), "a restored job has no time");
        let settings = fs::read_to_string(new.join(SETTINGS)).unwrap_or_default();
        assert!(!settings.contains("approval") && !settings.contains("extensions") && !settings.contains("remoteEndpoint"), "{settings}");
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_job_list_that_cannot_be_read_is_told_and_put_where_the_person_can_look() {
        let root = std::env::temp_dir().join(format!("lios-backup-jobs-{}", std::process::id()));
        let (new, out) = (root.join("new"), root.join("restored"));
        fs::create_dir_all(&new).unwrap();
        let zip_path = root.join("broken.zip");
        let mut zip = Zip::new(fs::File::create(&zip_path).unwrap());
        let manifest = Manifest { format: FORMAT.into(), projects: Vec::new() };
        for (name, text) in [(MANIFEST.to_owned(), serde_json::to_string(&manifest).unwrap()), ("data/jobs/saved-jobs.json".into(), r#"[{"id":"j","dailyAt":1"#.into())] {
            zip.start_file(name, SimpleFileOptions::default()).unwrap();
            zip.write_all(text.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
        let done = restore(&new, &zip_path, &out).unwrap();
        assert_eq!(done.jobs_unread, 1);
        assert!(!new.join("jobs/saved-jobs.json").exists(), "nothing unread is taken for a list, not even an empty one");
        assert_eq!(fs::read_to_string(out.join("From your backup (not switched on)/jobs/saved-jobs.json")).unwrap(), r#"[{"id":"j","dailyAt":1"#);
        fs::remove_dir_all(&root).unwrap();
    }

    /// A backup as an earlier build wrote it: the same three kinds of entry, without anything added since. Written by hand here, so that a change of
    /// the reader that only fits newer files fails.
    #[test]
    fn a_backup_of_an_earlier_build_goes_into_this_one() {
        let root = std::env::temp_dir().join(format!("lios-backup-old-{}", std::process::id()));
        let (new, zip) = (root.join("new"), root.join("old.zip"));
        fs::create_dir_all(&new).unwrap();
        let mut made = Zip::new(fs::File::create(&zip).unwrap());
        for (name, text) in [
            ("lios-backup.json", r#"{"format":"lios-surf-backup/1","projects":[{"id":"p1","name":"Work","path":"/Users/someone/Work"}]}"#),
            ("window.json", r#"{"lios-letters":"book"}"#),
            ("data/profile/sessions/p1/a.jsonl", "{\"cwd\":\"/Users/someone/Work\"}\nsaid\n"),
            ("data/profile/config/agent/memories/m.md", "remembered"),
            ("data/boards/one.json", "{}"),
            ("folders/p1/plan.txt", "the plan"),
        ] {
            made.start_file(name, SimpleFileOptions::default()).unwrap();
            made.write_all(text.as_bytes()).unwrap();
        }
        made.finish().unwrap();
        let done = restore(&new, &zip, &root.join("restored")).unwrap();
        let here = projects::load(&new).unwrap()[0].clone();
        assert_eq!(done.files, 4);
        assert_eq!(fs::read_to_string(Path::new(&here.path).join("plan.txt")).unwrap(), "the plan");
        assert!(fs::read_to_string(new.join("profile/sessions").join(&here.id).join("a.jsonl")).unwrap().ends_with("\nsaid\n"));
        assert!(new.join("profile/config/agent/memories/m.md").is_file() && new.join("boards/one.json").is_file());
        fs::remove_dir_all(&root).unwrap();
    }

    /// Puts a backup into an empty app folder and compares both sides, entry by entry.
    #[test]
    fn a_backup_moves_work_to_another_computer_without_keys_or_permissions() {
        let root = std::env::temp_dir().join(format!("lios-backup-{}", std::process::id()));
        let (old, new, work) = (root.join("old"), root.join("new"), root.join("home/Work"));
        let put = |path: PathBuf, text: &str| {
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        };
        put(work.join("plan.txt"), "the plan");
        fs::create_dir_all(&old).unwrap();
        let project = projects::add(&old, &work.to_string_lossy()).unwrap();
        let chat = format!("profile/sessions/{}/a.jsonl", project.id);
        put(old.join(&chat), &format!("{}\nsaid\n", serde_json::json!({"cwd": project.path})));
        let job = serde_json::json!({"id": "j", "title": "Morning list", "instructions": "Read the mail", "from": "your team", "inputs": [{"label": "Folder", "value": "in"}], "tools": ["Reading files"], "result": "A list", "projectId": project.id, "createdAt": 1, "lastRunAt": 2, "lastSessionId": "a", "lastFailed": true, "lastCostMicro": 3, "dailyAt": 540, "timedDay": "2026-12-24", "notRun": "The computer was asleep", "ranByTime": true, "timedFrom": 4});
        lios_engine::safe_file::write(&old.join("jobs/saved-jobs.json"), &serde_json::to_vec_pretty(&[&job]).unwrap()).unwrap();
        let kept = ["profile/config/agent/blobs/abc", "profile/config/agent/memories/m.md", "module-data/x/y"];
        for path in kept {
            put(old.join(path), path);
        }
        put(old.join("profile/config/agent/agent.db"), "sign-in");
        put(old.join("profile/config/agent/agents/helper.md"), "a helper");
        put(old.join("profile/config/agent/managed-skills/monthly/SKILL.md"), "how I do the month");
        put(old.join("watch.json"), "{\"companies\":[]}");
        put(old.join("settings.json"), "the address of my own AI server");
        put(old.join(SETTINGS), "auth.broker.token: s3cret\ntools.approval:\n  bash: allow\nextensions:\n  - x\nmodelRoles:\n  default: a/b\n");
        let zip = root.join("backup.zip");
        let shown = Window::from([("lios-letters".into(), "book".into()), ("lios-your-name".into(), "Quinn".into()), ("lios-learnt".into(), "[]".into()), ("lios.dev".into(), "1".into()), ("lios-next-on".into(), "1".into())]);
        make(&old, &zip, &shown).unwrap();

        fs::create_dir_all(&new).unwrap();
        // This computer had checked its memory: what a backup brings is checked again (memories.rs).
        let checked = new.join("profile").join(lios_engine::MEMORY_CHECKED);
        put(checked.clone(), "");
        let done = restore(&new, &zip, &root.join("restored")).unwrap();
        assert!(!checked.exists(), "the note of the check is taken away");
        assert_eq!(done.window, Window::from([("lios-letters".into(), "book".into()), ("lios-your-name".into(), "Quinn".into()), ("lios-learnt".into(), "[]".into())]), "no developer view and no switch that sends requests");
        assert_eq!(fs::read_to_string(new.join("watch.json")).unwrap(), "{\"companies\":[]}");
        assert!(!new.join("settings.json").exists() && !new.join("profile/config/agent/managed-skills").exists());
        assert!(root.join("restored/From your backup (not switched on)/managed-skills/monthly/SKILL.md").is_file());
        for path in kept {
            assert_eq!(fs::read_to_string(new.join(path)).unwrap(), path);
        }
        let mut wanted = job;
        wanted.as_object_mut().unwrap().remove("dailyAt");
        assert_eq!(serde_json::from_slice::<serde_json::Value>(&fs::read(new.join("jobs/saved-jobs.json")).unwrap()).unwrap(), serde_json::json!([wanted]), "every field, and no time");
        assert_eq!(done.jobs_unread, 0);
        let here = projects::load(&new).unwrap()[0].clone();
        assert_eq!(fs::read_to_string(Path::new(&here.path).join("plan.txt")).unwrap(), "the plan");
        let moved = fs::read_to_string(new.join("profile/sessions").join(&here.id).join("a.jsonl")).unwrap();
        assert!(moved.contains(&serde_json::to_string(&here.path).unwrap()) && moved.ends_with("\nsaid\n"), "{moved}");
        assert_eq!(fs::read_to_string(new.join(SETTINGS)).unwrap(), "modelRoles: {\"default\":\"a/b\"}\n");
        assert!(!new.join("profile/config/agent/agent.db").exists() && !new.join("profile/config/agent/agents").exists());
        assert!(root.join("restored/From your backup (not switched on)/agents/helper.md").is_file());

        fs::write(Path::new(&here.path).join("plan.txt"), "changed since").unwrap();
        restore(&new, &zip, &root.join("restored")).unwrap();
        assert_eq!(projects::load(&new).unwrap().len(), 1);
        assert_eq!(fs::read_to_string(Path::new(&here.path).join("plan.txt")).unwrap(), "changed since");
        fs::remove_dir_all(&root).unwrap();
    }
}
