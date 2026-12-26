//! Where a saved chat lies and which folder stands in it. The engine keeps both by rules of its own; here they are held together with what the app shows.

use std::{
    fs::{self, File},
    io::{self, BufRead, BufReader, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
};

use serde_json::Value;

use crate::{Profile, project_path, unwaited::or_log};

/// The first lines of a chat: at most this many are read for its head.
const HEAD: usize = 8;

/// The line that says what the chat is, without its end, and how much stands before it.
fn head(file: &Path) -> Option<(u64, String, Value)> {
    let (mut from, mut before) = (BufReader::new(File::open(file).ok()?), 0);
    for _ in 0..HEAD {
        let mut line = String::new();
        let long = from.read_line(&mut line).ok().filter(|n| *n > 0)? as u64;
        if let Some(entry) = serde_json::from_str::<Value>(&line).ok().filter(|e| e["type"] == "session") {
            return Some((before, line.trim_end_matches(['\n', '\r']).to_owned(), entry));
        }
        before += long;
    }
    None
}

fn chat_file(dir: &Path, id: &str) -> Option<PathBuf> {
    let end = format!("_{id}.jsonl");
    fs::read_dir(dir).ok()?.flatten().map(|e| e.path()).find(|f| f.file_name().is_some_and(|n| n.to_string_lossy().ends_with(&end)))
}

/// Both name one folder that is there, in whatever spelling.
fn same_folder(a: &Path, b: &Path) -> bool {
    a.canonicalize().is_ok_and(|a| b.canonicalize().is_ok_and(|b| a == b))
}

/// The engine refuses a chat whose folder is spelled in another way than it spells its own (a link, `/private/var` of a Mac, a name in other capitals are
/// another folder to it). Asked only when it did refuse: the same folder in another spelling is then written as the engine writes it. `true`: it was.
///
/// Whether another engine still has the chat is not known here (each takes a chat with its first word). So a spelling that is no longer than the old one,
/// as without `/private` or in other capitals, is written into the very file: who writes in it goes on writing in it. For a longer one the chat is
/// written anew, and left as it is if anything came to it meanwhile.
pub(crate) fn settle(dir: &Path, id: &str, project: &Path) -> io::Result<bool> {
    let Some(file) = chat_file(dir, id) else { return Ok(false) };
    let Some((before, line, mut entry)) = head(&file) else { return Ok(false) };
    let (Some(kept), ours) = (entry["cwd"].as_str().map(str::to_owned), project_path::as_the_engine_spells(project)) else { return Ok(false) };
    if Path::new(&kept) == ours || !same_folder(Path::new(&kept), &ours) {
        return Ok(false);
    }
    entry["cwd"] = Value::from(ours.to_string_lossy().into_owned());
    let (old, new) = (format!("\"cwd\":{}", Value::from(kept)), format!("\"cwd\":{}", entry["cwd"]));
    let mut settled = if line.contains(&old) { line.replacen(&old, &new, 1) } else { entry.to_string() };
    let said = fs::metadata(&file)?;
    if settled.len() <= line.len() {
        settled.extend(std::iter::repeat_n(' ', line.len() - settled.len()));
        let mut out = File::options().write(true).open(&file)?;
        out.seek(SeekFrom::Start(before))?;
        out.write_all(settled.as_bytes())?;
        out.sync_all()?;
        out.set_modified(said.modified()?)?; // it was not talked in today
        return Ok(true);
    }
    let part = file.with_extension("jsonl.part");
    let written = (|| {
        let (mut from, mut to) = (File::open(&file)?, new_file(&part)?);
        io::copy(&mut Read::by_ref(&mut from).take(before), &mut to)?;
        to.write_all(settled.as_bytes())?;
        from.seek(SeekFrom::Start(before + line.len() as u64))?;
        io::copy(&mut from, &mut to)?;
        to.set_modified(said.modified()?)?;
        to.sync_all()?;
        if fs::metadata(&file)?.len() != said.len() {
            return Err(io::Error::other("something is written in this chat"));
        }
        drop((from, to)); // Windows does not put a file in the place of an open one
        fs::rename(&part, &file)
    })();
    if written.is_err() {
        or_log("take half a chat away", fs::remove_file(&part));
    }
    written.map(|()| true)
}

/// The person's alone, as the engine's own files are. What a start that was broken off left is written over.
fn new_file(path: &Path) -> io::Result<File> {
    let mut how = File::options();
    how.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut how, 0o600);
    how.open(path)
}

/// Whether a person said something in it.
fn was_talked_in(file: &Path) -> bool {
    let Ok(open) = File::open(file) else { return false };
    BufReader::new(open).lines().map_while(Result::ok).any(|line| {
        line.starts_with("{\"type\":\"message\"") && line.contains("\"role\":\"user\"") && serde_json::from_str::<Value>(&line).is_ok_and(|e| e["message"]["role"] == "user")
    })
}

/// Until 19.1 the engine wrote what went on from an opened chat (a copy, a new one) into a folder of its own, where the list of chats does not look. What
/// lies there and was talked in goes to the chats of its folder; `folders` are the app's, each with the place of its chats. It is moved as it is, with what
/// lies beside it: nothing is there twice, and a chat deleted later is gone. Asked at the start only, before any engine of ours runs, since a chat that is
/// being written may not change its place. Gives back how many came.
pub fn bring_home(profile: &Profile, folders: &[(PathBuf, PathBuf)]) -> usize {
    let real = |e: &fs::DirEntry, dir: bool| e.file_type().is_ok_and(|t| if dir { t.is_dir() } else { t.is_file() });
    let mut came = 0;
    // A folder on a disk that is not there can take long to answer: asked once, and only when no folder has the chat's by its very words.
    let real_folders = std::cell::OnceCell::<Vec<Option<PathBuf>>>::new();
    let chats_of = |cwd: &Path| {
        let nth = folders.iter().position(|(folder, _)| cwd == folder).or_else(|| {
            let real = cwd.canonicalize().ok()?;
            real_folders.get_or_init(|| folders.iter().map(|(folder, _)| folder.canonicalize().ok()).collect()).iter().position(|folder| folder.as_ref() == Some(&real))
        })?;
        Some(&folders[nth].1)
    };
    for place in fs::read_dir(profile.root().join("config/agent/sessions")).into_iter().flatten().flatten().filter(|e| real(e, true)) {
        for entry in fs::read_dir(place.path()).into_iter().flatten().flatten().filter(|e| real(e, false)) {
            let file = entry.path();
            if file.extension().is_none_or(|e| e != "jsonl") {
                continue;
            }
            let Some((_, _, says)) = head(&file) else { continue };
            let (Some(cwd), Some(id)) = (says["cwd"].as_str(), says["id"].as_str()) else { continue };
            let Some(chats) = chats_of(Path::new(cwd)) else { continue };
            if chat_file(chats, id).is_some() || !was_talked_in(&file) {
                continue;
            }
            if or_log("bring a chat to its folder", move_chat(&file, chats)).is_some() {
                came += 1;
            }
        }
    }
    came
}

/// What lies beside it first: the chat is in the list only when all of it is there. Broken off in between, the next start does the rest.
fn move_chat(file: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    let (beside, there) = (file.with_extension(""), to.join(file.file_stem().unwrap_or_default()));
    if beside.is_dir() && !there.exists() {
        fs::rename(&beside, &there)?;
    }
    fs::rename(file, to.join(file.file_name().unwrap_or_default()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const USER: &str = "{\"type\":\"message\",\"id\":\"m1\",\"message\":{\"role\":\"user\",\"content\":\"Sort the invoices\"}}\n";

    struct Place(PathBuf);
    impl Place {
        fn new(name: &str) -> (Self, Profile) {
            let root = std::env::temp_dir().join(format!("lios-chat-folder-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&root);
            fs::create_dir_all(root.join("work")).unwrap();
            let profile = Profile::create(&root.join("profile")).unwrap();
            (Self(root), profile)
        }
        /// A chat in the engine's own folder.
        fn strayed(&self, bucket: &str, id: &str, cwd: &Path, rest: &str) -> PathBuf {
            let dir = self.0.join("profile/config/agent/sessions").join(bucket);
            fs::create_dir_all(&dir).unwrap();
            let file = dir.join(format!("2026-12-24T04-49-20-386Z_{id}.jsonl"));
            fs::write(&file, format!("{}\n{}\n{rest}", json!({"type": "title", "title": "Invoices"}), json!({"type": "session", "id": id, "cwd": cwd}))).unwrap();
            file
        }
    }
    impl Drop for Place {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn a_chat_in_the_engines_folder_comes_home_once_and_whole() {
        let (place, profile) = Place::new("home");
        let (work, chats) = (place.0.join("work"), profile.sessions_dir().join("p1"));
        let folders = [(work.clone(), chats.clone())];
        assert_eq!(bring_home(&profile, &folders), 0, "nothing there, not even the folder");
        let one = place.strayed("-work", "one", &work, USER);
        fs::create_dir_all(one.with_extension("")).unwrap();
        fs::write(one.with_extension("").join("helper.jsonl"), format!("{}\n{USER}", json!({"type": "session", "id": "helper", "cwd": work}))).unwrap();
        let old = std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000);
        File::options().write(true).open(&one).unwrap().set_modified(old).unwrap();
        let silent = place.strayed("-work", "silent", &work, "");
        let elsewhere = place.strayed("-work", "elsewhere", Path::new("/not/ours"), USER);
        let taken = place.strayed("-work", "taken", &work, USER);
        fs::create_dir_all(&chats).unwrap();
        fs::write(chats.join("2026-12-24T01-00-00-000Z_taken.jsonl"), "the one here").unwrap();
        let text = fs::read_to_string(&one).unwrap();
        assert_eq!(bring_home(&profile, &folders), 1);
        let there = chats.join(one.file_name().unwrap());
        assert!(!one.exists() && !one.with_extension("").exists(), "it is not there twice");
        assert_eq!((fs::read_to_string(&there).unwrap(), fs::metadata(&there).unwrap().modified().unwrap()), (text, old), "as it was, and not of today");
        assert!(there.with_extension("").join("helper.jsonl").is_file(), "what lies beside it came along");
        assert_eq!(crate::list_sessions(&chats).iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["one"], "and no helper's chat stands in the list");
        assert!(silent.exists() && elsewhere.exists() && taken.exists(), "these stay where they are");
        assert_eq!(fs::read_to_string(chats.join("2026-12-24T01-00-00-000Z_taken.jsonl")).unwrap(), "the one here");
        // The person deletes it: gone, also after the next start.
        crate::session_ops::delete_saved(&chats, &profile.root().join("config/agent"), "one", |p| if p.is_dir() { std::fs::remove_dir_all(p) } else { std::fs::remove_file(p) }.map_err(|e| e.to_string())).unwrap();
        assert_eq!((bring_home(&profile, &folders), crate::list_sessions(&chats).len()), (0, 0));
        // Broken off after what lies beside it had moved.
        let two = place.strayed("-work", "two", &work, USER);
        fs::create_dir_all(chats.join(two.file_stem().unwrap())).unwrap();
        assert_eq!((bring_home(&profile, &folders), crate::list_sessions(&chats).len()), (1, 1));
    }

    #[cfg(unix)]
    #[test]
    fn links_are_not_followed_and_a_folder_is_known_in_both_its_spellings() {
        let (place, profile) = Place::new("links");
        let (work, link, chats) = (place.0.join("work"), place.0.join("link"), profile.sessions_dir().join("p1"));
        std::os::unix::fs::symlink(&work, &link).unwrap();
        place.strayed("-a", "by-link", &link, USER);
        let away = place.0.join("away.jsonl");
        fs::write(&away, format!("{}\n{USER}", json!({"type": "session", "id": "away", "cwd": work}))).unwrap();
        std::os::unix::fs::symlink(&away, place.0.join("profile/config/agent/sessions/-a/x_away.jsonl")).unwrap();
        assert_eq!(bring_home(&profile, &[(work, chats.clone())]), 1);
        assert_eq!(crate::list_sessions(&chats).iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["by-link"]);
    }

    #[cfg(unix)]
    #[test]
    fn the_same_folder_is_written_as_the_engine_spells_it_and_another_is_left() {
        let (place, _) = Place::new("spelled");
        let (work, link, dir) = (place.0.join("work"), place.0.join("link"), place.0.join("chats"));
        std::os::unix::fs::symlink(&work, &link).unwrap();
        fs::create_dir_all(&dir).unwrap();
        let ours = project_path::as_the_engine_spells(&work);
        let file = dir.join("t_c1.jsonl");
        let text = |cwd: &Path| format!("{{\"type\":\"title\",\"title\":\"A\",\"pad\":\"  \"}}\n{{\"type\":\"session\",\"id\":\"c1\",\"cwd\":{},\"version\":3}}\n{USER}", Value::from(cwd.to_string_lossy()));
        let old = std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000);
        let short = place.0.join("l");
        std::os::unix::fs::symlink(&work, &short).unwrap();
        for (kept, then) in [(link.clone(), ours.clone()), (short, ours.clone()), (ours.clone(), ours.clone()), (PathBuf::from("/not/there"), PathBuf::from("/not/there")), (place.0.clone(), place.0.clone())] {
            fs::write(&file, text(&kept)).unwrap();
            File::options().write(true).open(&file).unwrap().set_modified(old).unwrap();
            assert_eq!(settle(&dir, "c1", &link).unwrap(), kept != then);
            assert_eq!(fs::read_to_string(&file).unwrap(), text(&then), "{}", kept.display());
            assert_eq!(fs::metadata(&file).unwrap().modified().unwrap(), old);
        }
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1, "nothing half is left");
        assert!(!settle(&dir, "nobody", &link).unwrap());
        // A longer spelling before: whoever has the chat open goes on writing in the very same file.
        let long = place.0.join("another-and-much-longer-name-of-it");
        std::os::unix::fs::symlink(&work, &long).unwrap();
        fs::write(&file, text(&long)).unwrap();
        let mut other = File::options().append(true).open(&file).unwrap();
        assert!(settle(&dir, "c1", &work).unwrap());
        other.write_all(USER.as_bytes()).unwrap();
        let now = fs::read_to_string(&file).unwrap();
        assert_eq!((now.len(), now.matches("Sort the invoices").count()), (text(&long).len() + USER.len(), 2), "{now}");
        assert_eq!(head(&file).unwrap().2["cwd"].as_str(), ours.to_str());
    }
}
