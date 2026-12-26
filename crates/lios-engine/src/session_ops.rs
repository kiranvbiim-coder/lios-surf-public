//! What a person can do to a saved chat from the list: rename it, pin it, delete it. The chat files are the engine's own (`sessions/<stamp>_<id>.jsonl`,
//! and a folder of the same name for what a chat made); these functions edit them the way the engine does, so the engine reads the result
//! as its own: a rename rewrites the title in the fixed-width first line and appends a `title_change` entry, a pin is an id in
//! `session-pins.json` in the engine's own settings folder (the engine floats pinned chats to the top of its list), a delete puts the file
//! and its folder into the computer's Trash. None of this is done to a chat the engine has open: the caller renames an open chat through the engine (`set_session_name`)
//! and closes it before deleting.

use std::{
    collections::BTreeSet,
    fs,
    path::{Path, PathBuf},
};

use serde_json::{Value, json};


const PINS_FILE: &str = "session-pins.json";
const MAX_TITLE_CHARS: usize = 120;
/// The end of the name of what [`delete_saved`] copies until the Trash has taken all of a chat.
const IN_DELETE: &str = ".deleting";

#[derive(Debug, PartialEq, Eq)]
pub enum OpError {
    NoSuchChat,
    EmptyTitle,
    /// The Trash did not take it: nothing was deleted.
    NoTrash,
    Io(String),
}

impl std::fmt::Display for OpError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NoSuchChat => f.write_str("That chat is no longer there."),
            Self::EmptyTitle => f.write_str("A chat needs a name."),
            Self::NoTrash => f.write_str("The chat could not be moved to the Trash, so it was not deleted."),
            Self::Io(e) => write!(f, "The chat could not be changed: {e}"),
        }
    }
}

fn io(e: impl std::fmt::Display) -> OpError {
    OpError::Io(crate::redact::redact(&e.to_string()))
}

fn file_of(sessions_dir: &Path, id: &str) -> Result<PathBuf, OpError> {
    crate::sessions::all_sessions(sessions_dir).into_iter().find(|s| s.id == id).map(|s| s.file).ok_or(OpError::NoSuchChat)
}

/// `2026-12-21T09:00:00.123Z` for a time given as milliseconds since 1970 (the form the engine writes).
pub fn iso_from_millis(ms: u64) -> String {
    let (days, rest) = ((ms / 86_400_000) as i64, ms % 86_400_000);
    // Civil date from a day count (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z", rest / 3_600_000, rest / 60_000 % 60, rest / 1000 % 60, rest % 1000)
}

/// The time now, in the engine's form, and a fresh eight-letter entry id made from it.
pub fn now_and_entry_id() -> (String, String) {
    let ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis());
    let id = format!("{:08x}", (ms as u32).wrapping_mul(2_654_435_761) ^ std::process::id().rotate_left(16));
    (iso_from_millis(ms as u64), id)
}

/// One line, no control characters, at most [`MAX_TITLE_CHARS`].
pub fn clean_title(title: &str) -> Result<String, OpError> {
    let one: String = title.split_whitespace().collect::<Vec<_>>().join(" ").chars().filter(|c| !c.is_control()).take(MAX_TITLE_CHARS).collect();
    if one.trim().is_empty() { Err(OpError::EmptyTitle) } else { Ok(one.trim().to_owned()) }
}

/// Renames a saved chat. `now` is an ISO-8601 time, `entry_id` a fresh eight-letter id for the entry.
pub fn rename_saved(sessions_dir: &Path, id: &str, title: &str, now: &str, entry_id: &str) -> Result<(), OpError> {
    let title = clean_title(title)?;
    let file = file_of(sessions_dir, id)?;
    let text = fs::read_to_string(&file).map_err(io)?;
    let mut lines: Vec<String> = text.lines().map(str::to_owned).collect();
    let mut previous = String::new();
    if let Some(first) = lines.first().cloned()
        && let Ok(Value::Object(header)) = serde_json::from_str::<Value>(&first)
        && header.get("type").and_then(Value::as_str) == Some("title")
    {
        previous = header.get("title").and_then(Value::as_str).unwrap_or_default().to_owned();
        // The engine keeps this line a fixed width (`pad`) so it can rewrite the title in place: do the same, and grow the line only when it must.
        let build = |pad: usize| json!({"type": "title", "v": 1, "title": title, "source": "user", "updatedAt": now, "pad": " ".repeat(pad)}).to_string();
        let bare = build(0);
        lines[0] = if bare.len() <= first.len() { build(first.len() - bare.len()) } else { bare };
    }
    let entries: Vec<Value> = lines.iter().rev().filter_map(|l| serde_json::from_str::<Value>(l).ok()).collect();
    let parent = entries.iter().find_map(|v| v.get("id").and_then(Value::as_str)).map_or(Value::Null, |id| json!(id));
    let runtime = entries.iter().find_map(|v| v.get("runtime").cloned());
    let mut entry = json!({"type": "title_change", "id": entry_id, "parentId": parent, "timestamp": now, "title": title, "source": "user"});
    if let Some(runtime) = runtime {
        entry["runtime"] = runtime;
    }
    if !previous.is_empty() {
        entry["previousTitle"] = json!(previous);
    }
    lines.push(entry.to_string());
    let tmp = file.with_extension("jsonl.rename");
    fs::write(&tmp, lines.join("\n") + "\n").map_err(io)?;
    fs::rename(&tmp, &file).map_err(io)
}

/// Puts a saved chat into the computer's Trash (`to_trash`, the app's own way there): its file and the folder of the same name; its pin goes. All of it or
/// nothing: where the Trash refuses a part, the parts it took already stand in their places again.
pub fn delete_saved(sessions_dir: &Path, agent_dir: &Path, id: &str, to_trash: impl Fn(&Path) -> Result<(), String>) -> Result<(), OpError> {
    // The chat's earlier parts (files the engine copied its history out of) go with it, or they would come back as chats of their own.
    file_of(sessions_dir, id)?;
    let ids: Vec<String> = std::iter::once(id.to_owned()).chain(crate::sessions::earlier_parts(sessions_dir, id)).collect();
    // The chat's own file comes last: where the Trash refuses, it was never away, and its time in the list stays.
    let files = ids.iter().rev().filter_map(|part| file_of(sessions_dir, part).ok());
    let all: Vec<PathBuf> = files.flat_map(|file| [file.with_extension(""), file]).filter(|p| p.exists()).collect();
    // What the Trash took cannot be taken back from here, so all but the last part have a copy until the last one is gone too. Not a name of a chat.
    let copy_of = |p: &Path| { let mut name = p.file_name().unwrap_or_default().to_owned(); name.push(IN_DELETE); p.with_file_name(name) };
    let copied = &all[..all.len() - 1];
    let clear = || copied.iter().for_each(|p| crate::unwaited::clear_scratch(&copy_of(p)));
    clear(); // left by a delete that was broken off
    for part in copied {
        let copy = copy_of(part);
        if let Err(e) = if part.is_dir() { copy_folder(part, &copy) } else { fs::copy(part, &copy).map(drop) } {
            clear();
            return Err(io(e));
        }
    }
    if let Some(refused) = all.iter().position(|part| to_trash(part).is_err()) {
        for part in &all[..refused] {
            fs::rename(copy_of(part), part).map_err(io)?;
        }
        clear();
        return Err(OpError::NoTrash);
    }
    clear();
    ids.iter().try_for_each(|gone| set_pinned(agent_dir, gone, false))
}

/// Asked at the start only: a delete that was broken off (a crash, the power gone) leaves copies that hold a whole chat. They go, in every folder of
/// chats under `all_chats`. Only a folder whose chat is still there comes back in its place, so that this chat is whole.
pub fn clear_broken_deletes(all_chats: &Path) {
    let within = |dir: &Path| fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).collect::<Vec<_>>();
    for copy in within(all_chats).iter().flat_map(|chats| within(chats)).filter(|p| p.to_string_lossy().ends_with(IN_DELETE)) {
        let place = copy.with_extension("");
        if copy.is_dir() && !place.exists() && place.with_extension("jsonl").is_file() {
            crate::unwaited::or_log("put back what belongs to a chat", fs::rename(&copy, &place));
        } else {
            crate::unwaited::clear_scratch(&copy);
        }
    }
}

/// Moves a saved chat to another folder, as the engine's `/move` does, though with the chat closed: it then opens there with everything that is asked and
/// watched for a folder. The new place is whole before the old one goes. The AI is told by an entry like the engine's own.
pub fn move_saved(from: &Path, to: &Path, id: &str, was: &Path, folder: &Path, now: &str, entry_id: &str, more: &str) -> Result<(), OpError> {
    let parts: Vec<PathBuf> = std::iter::once(id.to_owned()).chain(crate::sessions::earlier_parts(from, id)).map(|part| file_of(from, &part)).collect::<Result<_, _>>()?;
    fs::create_dir_all(to).map_err(io)?;
    let place = |file: &Path| to.join(file.file_name().unwrap_or_default());
    if parts.iter().any(|file| place(file).exists() || place(&file.with_extension("")).exists()) {
        return Err(OpError::Io("it is in the other folder already".into()));
    }
    let made = (|| {
        for (nth, file) in parts.iter().enumerate() {
            let mut lines: Vec<String> = fs::read_to_string(file).map_err(io)?.lines().map(str::to_owned).collect();
            let mut read = Vec::new();
            for line in &mut lines {
                let Ok(mut entry) = serde_json::from_str::<Value>(line) else { continue };
                if entry["type"] == "session" {
                    entry["cwd"] = json!(folder);
                    // More folders were allowed for the old one.
                    entry.as_object_mut().map(|e| e.remove("additionalDirectories"));
                    *line = entry.to_string();
                }
                read.push(entry);
            }
            // Where the chat stands, which after going back is not the last line.
            if nth == 0 && read.len() > 2 {
                let last = crate::saved_chat::leaf_id(&read);
                let text = format!("This chat was moved from {} to {}. Work in {} from now on; a path from before may still name the old folder.{more}", was.display(), folder.display(), folder.display());
                lines.push(json!({"type": "custom_message", "id": entry_id, "parentId": last, "timestamp": now, "customType": "session-move", "content": text, "display": true, "details": {"fromCwd": was, "cwd": folder}}).to_string());
            }
            let beside = file.with_extension("");
            if beside.is_dir() {
                copy_folder(&beside, &place(&beside)).map_err(io)?;
            }
            // Last, under its own name: only then it stands in a list.
            let tmp = place(file).with_extension("jsonl.moving");
            // On the disk before the old one goes: a power cut may not cost the chat.
            crate::safe_file::write(&tmp, (lines.join("\n") + "\n").as_bytes()).map_err(io)?;
            fs::rename(&tmp, place(file)).map_err(io)?;
        }
        Ok(())
    })();
    let gone = if made.is_ok() { parts.clone() } else { parts.iter().map(|file| place(file)).collect() };
    for file in gone {
        crate::unwaited::clear_scratch(&file.with_extension(""));
        crate::unwaited::clear_scratch(&file.with_extension("jsonl.moving"));
        crate::unwaited::clear_scratch(&file);
    }
    made
}

fn copy_folder(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let place = to.join(entry.file_name());
        if entry.file_type()?.is_dir() { copy_folder(&entry.path(), &place)? } else { fs::copy(entry.path(), place).map(drop)? }
    }
    Ok(())
}

/// The ids pinned in the engine's own file (an unreadable file pins nothing).
pub fn pinned(agent_dir: &Path) -> BTreeSet<String> {
    fs::read_to_string(agent_dir.join(PINS_FILE))
        .ok()
        .and_then(|t| serde_json::from_str::<Vec<Value>>(&t).ok())
        .map(|v| v.into_iter().filter_map(|x| x.as_str().map(str::to_owned)).collect())
        .unwrap_or_default()
}

pub fn set_pinned(agent_dir: &Path, id: &str, on: bool) -> Result<(), OpError> {
    let mut all = pinned(agent_dir);
    if on == all.contains(id) {
        return Ok(());
    }
    if on {
        all.insert(id.to_owned());
    } else {
        all.remove(id);
    }
    fs::create_dir_all(agent_dir).map_err(io)?;
    let tmp = agent_dir.join(format!("{PINS_FILE}.tmp"));
    fs::write(&tmp, serde_json::to_string_pretty(&all.iter().collect::<Vec<_>>()).map_err(io)?.replace("  ", "\t")).map_err(io)?;
    fs::rename(&tmp, agent_dir.join(PINS_FILE)).map_err(io)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sessions::list_sessions;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("lios-session-ops-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// A Trash of the test's own.
    fn trash(bin: &Path) -> impl Fn(&Path) -> Result<(), String> {
        move |p| fs::rename(p, bin.join(p.file_name().unwrap())).map_err(|e| e.to_string())
    }
    fn names(dir: &Path) -> BTreeSet<String> {
        fs::read_dir(dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect()
    }
    fn names_of(id: &str) -> BTreeSet<String> {
        ["", ".jsonl"].map(|end| format!("2026-12-20T10-00-00-000Z_{id}{end}")).into()
    }

    fn chat(dir: &Path, id: &str, title: &str) -> PathBuf {
        let stem = format!("2026-12-20T10-00-00-000Z_{id}");
        let path = dir.join(format!("{stem}.jsonl"));
        let head = json!({"type": "title", "v": 1, "title": title, "updatedAt": "2026-12-20T10:00:00.000Z", "pad": " ".repeat(60)}).to_string();
        let lines = [
            head,
            json!({"type": "session", "version": 3, "id": id, "timestamp": "2026-12-20T10:00:00.000Z", "cwd": "/w"}).to_string(),
            json!({"type": "custom", "id": "aaaa1111", "parentId": null, "timestamp": "t", "runtime": {"version": "19.8.2"}}).to_string(),
            json!({"type": "message", "id": "bbbb2222", "parentId": "aaaa1111", "timestamp": "t", "message": {"role": "user", "content": "What is a bond?"}}).to_string(),
        ];
        fs::write(&path, lines.join("\n") + "\n").unwrap();
        fs::create_dir_all(dir.join(&stem)).unwrap();
        fs::write(dir.join(&stem).join("artifact.txt"), "x").unwrap();
        path
    }

    #[test]
    fn a_moved_chat_is_in_the_other_folder_only_and_a_move_that_fails_leaves_all_as_it_was() {
        let (a, b) = (scratch("move-a"), scratch("move-b"));
        let path = chat(&a, "c1", "Letter");
        let (was, folder) = (Path::new("/w"), Path::new("/w-ideas"));
        // Somebody's file stands where one of its own should go: nothing is lost, nothing half done is left.
        let stem = path.file_stem().unwrap();
        fs::write(b.join(stem), "in the way").unwrap();
        assert!(move_saved(&a, &b, "c1", was, folder, "n", "dddd4444", "").is_err());
        assert_eq!((list_sessions(&a).len(), list_sessions(&b).len(), a.join(stem).join("artifact.txt").exists()), (1, 0, true));
        let _ = fs::remove_file(b.join(stem));

        move_saved(&a, &b, "c1", was, folder, "2026-12-21T09:00:00.000Z", "dddd4444", " And more.").unwrap();
        let there = list_sessions(&b);
        assert_eq!((list_sessions(&a).len(), there.len(), there[0].id.as_str(), there[0].title.as_str()), (0, 1, "c1", "Letter"));
        assert!(b.join(stem).join("artifact.txt").exists() && !a.join(stem).exists());
        let all: Vec<Value> = fs::read_to_string(&there[0].file).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect();
        assert_eq!((all[1]["cwd"].as_str(), all[4]["customType"].as_str(), all[4]["parentId"].as_str()), (Some("/w-ideas"), Some("session-move"), Some("bbbb2222")));
        assert_eq!(all.len(), 5, "everything else is as it was");
        assert!(all[4]["content"].as_str().unwrap().ends_with("the old folder. And more."));
    }

    #[test]
    fn a_chat_in_which_somebody_went_back_stands_there_after_the_move_too() {
        let (a, b) = (scratch("back-a"), scratch("back-b"));
        let path = chat(&a, "c1", "Letter");
        let more = [
            json!({"type": "message", "id": "cccc3333", "parentId": "bbbb2222", "timestamp": "t", "message": {"role": "user", "content": "left again"}}),
            // The engine's closing line: it stands last and says where the chat is.
            json!({"type": "custom", "id": "eeee5555", "parentId": "cccc3333", "timestamp": "t", "activeLeafId": "bbbb2222"}),
        ];
        fs::write(&path, fs::read_to_string(&path).unwrap() + &more.map(|l| format!("{l}\n")).concat()).unwrap();
        move_saved(&a, &b, "c1", Path::new("/w"), Path::new("/x"), "t", "dddd4444", "").unwrap();
        let text = fs::read_to_string(&list_sessions(&b)[0].file).unwrap();
        let last: Value = serde_json::from_str(text.lines().last().unwrap()).unwrap();
        assert_eq!((last["id"].as_str(), last["parentId"].as_str()), (Some("dddd4444"), Some("bbbb2222")));
    }

    #[test]
    fn a_rename_keeps_the_first_line_the_same_width_and_adds_the_engines_own_entry() {
        let dir = scratch("rename");
        let path = chat(&dir, "c1", "");
        let width = fs::read_to_string(&path).unwrap().lines().next().unwrap().len();
        rename_saved(&dir, "c1", "  Bond   pricing\nQ4 ", "2026-12-21T09:00:00.000Z", "cccc3333").unwrap();
        let text = fs::read_to_string(&path).unwrap();
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines[0].len(), width, "the header stays the width the engine made it");
        assert_eq!(list_sessions(&dir)[0].title, "Bond pricing Q4");
        let last: Value = serde_json::from_str(lines.last().unwrap()).unwrap();
        assert_eq!((last["type"].as_str(), last["parentId"].as_str(), last["source"].as_str(), last["title"].as_str()), (Some("title_change"), Some("bbbb2222"), Some("user"), Some("Bond pricing Q4")));
        assert_eq!(last["runtime"]["version"], "19.8.2");
        assert_eq!(lines.len(), 5, "everything else is as it was");
        // A second rename names the first as the previous title.
        rename_saved(&dir, "c1", "Final", "2026-12-21T09:05:00.000Z", "dddd4444").unwrap();
        let again = fs::read_to_string(&path).unwrap();
        let last: Value = serde_json::from_str(again.lines().last().unwrap()).unwrap();
        assert_eq!((last["title"].as_str(), last["previousTitle"].as_str()), (Some("Final"), Some("Bond pricing Q4")));
        assert_eq!(rename_saved(&dir, "c1", " \n ", "t", "e"), Err(OpError::EmptyTitle));
        assert_eq!(rename_saved(&dir, "nope", "x", "t", "e"), Err(OpError::NoSuchChat));
        let long = "x".repeat(500);
        rename_saved(&dir, "c1", &long, "t", "eeee5555").unwrap();
        assert_eq!(list_sessions(&dir)[0].title.chars().count(), MAX_TITLE_CHARS);
    }

    #[test]
    fn times_are_written_the_way_the_engine_writes_them() {
        assert_eq!(iso_from_millis(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso_from_millis(1_797_795_681_291), "2026-12-20T19:41:21.291Z");
        assert_eq!(iso_from_millis(1_709_164_800_000 + 86_399_999), "2024-02-29T23:59:59.999Z");
        let (now, id) = now_and_entry_id();
        assert!(now.len() == 24 && now.ends_with('Z') && id.len() == 8, "{now} {id}");
    }

    #[test]
    fn pins_are_the_engines_own_file_and_a_delete_puts_the_file_and_its_folder_into_the_trash_and_removes_the_pin() {
        let (dir, agent, bin) = (scratch("pins"), scratch("pins-agent"), scratch("pins-trash"));
        let path = chat(&dir, "c2", "Keep");
        chat(&dir, "c3", "Other");
        assert!(pinned(&agent).is_empty());
        set_pinned(&agent, "c2", true).unwrap();
        set_pinned(&agent, "c3", true).unwrap();
        assert_eq!(pinned(&agent), BTreeSet::from(["c2".to_owned(), "c3".to_owned()]));
        assert!(fs::read_to_string(agent.join(PINS_FILE)).unwrap().contains('\t'), "written as the engine writes it (tab indented)");
        set_pinned(&agent, "c3", false).unwrap();
        let was = fs::read(&path).unwrap();
        delete_saved(&dir, &agent, "c2", trash(&bin)).unwrap();
        assert!(!path.exists() && !dir.join("2026-12-20T10-00-00-000Z_c2").exists());
        assert_eq!(fs::read(bin.join(path.file_name().unwrap())).unwrap(), was, "whole, under its own name");
        assert!(bin.join("2026-12-20T10-00-00-000Z_c2/artifact.txt").is_file());
        assert_eq!(names(&dir), names_of("c3"), "no copy stays behind");
        assert_eq!(list_sessions(&dir).len(), 1);
        assert!(pinned(&agent).is_empty());
        assert_eq!(delete_saved(&dir, &agent, "c2", trash(&bin)), Err(OpError::NoSuchChat));
    }

    #[test]
    fn a_trash_that_refuses_any_part_deletes_nothing() {
        let (dir, agent) = (scratch("refused"), scratch("refused-agent"));
        let path = chat(&dir, "c2", "Keep");
        set_pinned(&agent, "c2", true).unwrap();
        let (was, all) = (fs::read(&path).unwrap(), names(&dir));
        // The folder and the file: the Trash may refuse at the first or only at the second.
        for takes in 0..2 {
            let (bin, asked) = (scratch("refused-trash"), std::cell::Cell::new(0));
            let some = |p: &Path| { asked.set(asked.get() + 1); if asked.get() > takes { Err("no".to_owned()) } else { trash(&bin)(p) } };
            let said = delete_saved(&dir, &agent, "c2", some).unwrap_err();
            assert_eq!((said.to_string().as_str(), asked.get()), ("The chat could not be moved to the Trash, so it was not deleted.", takes + 1));
            assert_eq!((fs::read(&path).unwrap(), names(&dir)), (was.clone(), all.clone()), "after {takes} parts");
            assert!(path.with_extension("").join("artifact.txt").is_file() && pinned(&agent).contains("c2"));
        }
    }

    #[test]
    fn what_a_broken_off_delete_left_is_cleared_at_the_start_in_every_folder_of_chats() {
        let all = scratch("broken");
        let (one, two) = (all.join("p1"), all.join("p2"));
        [&one, &two].map(|p| fs::create_dir_all(p).unwrap());
        // c1: broken off before the Trash was asked. c2: its folder was in the Trash already, its file not yet. c3: both were.
        let (c1, c2) = (chat(&one, "c1", "Stays"), chat(&one, "c2", "Half"));
        let c3 = chat(&two, "c3", "Gone");
        let copy = |p: &Path| p.with_file_name(format!("{}.deleting", p.file_name().unwrap().to_string_lossy()));
        copy_folder(&c1.with_extension(""), &copy(&c1.with_extension(""))).unwrap();
        fs::rename(c2.with_extension(""), copy(&c2.with_extension(""))).unwrap();
        fs::rename(c3.with_extension(""), copy(&c3.with_extension(""))).unwrap();
        fs::rename(&c3, copy(&c3)).unwrap();
        clear_broken_deletes(&all);
        assert_eq!(names(&one), &names_of("c1") | &names_of("c2"), "both chats whole, no copies");
        assert!(c2.with_extension("").join("artifact.txt").is_file());
        assert!(names(&two).is_empty(), "nothing of a deleted chat stays: {:?}", names(&two));
    }

    #[test]
    fn deleting_a_chat_the_engine_carried_on_removes_its_earlier_files_too() {
        let (dir, agent) = (scratch("chain"), scratch("chain-agent"));
        let old = chat(&dir, "c1", "Old");
        let newer = dir.join("2026-12-21T10-00-00-000Z_c2.jsonl");
        let text = fs::read_to_string(&old).unwrap().replace("\"id\":\"c1\"", "\"id\":\"c2\",\"continuationOf\":\"c1\"").replace("\"id\": \"c1\"", "\"id\": \"c2\", \"continuationOf\": \"c1\"");
        fs::write(&newer, text).unwrap();
        assert_eq!(list_sessions(&dir).iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["c2"], "one row for the whole chain");
        let bin = scratch("chain-trash");
        delete_saved(&dir, &agent, "c2", trash(&bin)).unwrap();
        assert_eq!(names(&bin).len(), 3, "both files, and the folder of the old one");
        assert!(!old.exists() && !newer.exists());
        assert!(list_sessions(&dir).is_empty(), "the earlier file does not come back as a chat");
    }
}
