//! Instruction files from OUTSIDE a project folder that the engine gives the AI by itself: the person's own `~/.agents/AGENTS.md`, and what lies in the
//! folders above the project. Each has a switch for each folder, on until the person switches it off (owner's decision 17); it holds from the next chat on.
//!
//! The engine leaves such a file out by its setting `disabledExtensions` with `context-file:<level>:<file name>`. That names no folder, so files of one name
//! and one level share a switch, and the page shows them as one row with every place. Of the person's level the engine gives ONE file: as soon as the app has
//! instructions of its own (`config/agent/AGENTS.md`) it drops `~/.agents/AGENTS.md`, and in a folder that opens without its own things it reads neither. The
//! switch says on, so the host then hands the text over itself, as `folder_trust` does with our own. Read in the engine's 19.8.2 source
//! (`capability/context-file.ts`, `capability/index.ts`, `discovery/agents.ts`, `discovery/helpers.ts`) and measured in `tests/outside_texts.rs`.

use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
};

use serde::Serialize;
use serde_json::Value;

use crate::{error::EngineError, folder_trust, profile::Profile, project_path::ordinary, redact::redact, safe_file};

/// Folder -> the switches that are off.
type Store = BTreeMap<String, BTreeSet<String>>;
const PERSON: &str = "user:AGENTS.md";

/// One switch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutsideText {
    /// `user:AGENTS.md`, `project:CLAUDE.md`: what the engine calls it, without its first word.
    pub id: String,
    pub on: bool,
    /// The person has switched it off in the settings themselves: that holds everywhere, and this switch cannot change it.
    pub locked: bool,
    pub places: Vec<TextPlace>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextPlace {
    /// With `~` for the home folder.
    pub path: String,
    /// It lies in the project folder itself and only shares the switch.
    pub inside: bool,
    /// The AI is given it in the next chat. Of several files in one folder the engine takes one.
    pub given: bool,
}

struct Text {
    id: &'static str,
    path: PathBuf,
    inside: bool,
}

fn store(profile: &Profile) -> PathBuf {
    profile.root().join("config/outside-texts.json")
}

fn has_words(file: &Path) -> bool {
    fs::metadata(file).is_ok_and(|m| m.is_file() && m.len() > 0)
}

/// The files the engine looks at, those of one folder together in the order in which it chooses among them.
fn found(home: &Path, project: &Path) -> Vec<Vec<Text>> {
    let mut all = vec![[".agent", ".agents"].map(|dir| home.join(dir).join("AGENTS.md")).into_iter().filter(|f| has_words(f)).map(|path| Text { id: PERSON, path, inside: false }).collect::<Vec<_>>()];
    let project = project.canonicalize().unwrap_or_else(|_| project.to_path_buf());
    let home = home.canonicalize().unwrap_or_else(|_| home.to_path_buf());
    let repository = project.ancestors().find(|d| d.join(".git").exists());
    let below_home = project.starts_with(&home);
    // Past the repository up to the home folder where it lies below that; the home folder's own file counts only without a repository.
    let last = match repository {
        Some(top) if top != home && top.starts_with(&home) => &home,
        Some(top) => top,
        None if below_home => &home,
        None => Path::new("/"),
    };
    let nearest = folder_trust::folder_dirs(&project).into_iter().next();
    for dir in project.ancestors() {
        let mut here = Vec::new();
        let at_home = dir == home;
        if let Some(own) = nearest.as_ref().filter(|own| own.parent() == Some(dir)) {
            here.push(("project:AGENTS.md", own.join("AGENTS.md")));
        }
        if dir == project {
            here.push(("project:CLAUDE.md", dir.join(".claude/CLAUDE.md")));
        }
        if !at_home && repository.is_none_or(|top| dir.starts_with(top)) {
            here.extend([".agent", ".agents"].map(|own| ("project:AGENTS.md", dir.join(own).join("AGENTS.md"))));
        }
        let settings_folder = dir.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.')) && dir != repository.unwrap_or(&project);
        if !settings_folder && !(at_home && repository.is_some_and(|top| top != home)) {
            here.extend([("project:AGENTS.md", dir.join("AGENTS.md")), ("project:CLAUDE.md", dir.join("CLAUDE.md"))]);
        }
        all.push(here.into_iter().filter(|(_, file)| has_words(file)).map(|(id, path)| Text { id, path: ordinary(path), inside: dir == project }).collect());
        if dir == last {
            break;
        }
    }
    all
}

/// What is switched off for this folder. A list that cannot be read may have held anything, so then all of it is off, and the person is told.
fn switched_off(profile: &Profile, project: &Path) -> BTreeSet<String> {
    match safe_file::read::<Store>(&store(profile)) {
        Ok(mut all) => all.remove(&folder_trust::key(project)).unwrap_or_default(),
        Err(_) => {
            safe_file::say_unreadable("Your switches for instructions from outside a folder", "None of them is given to the AI until you switch them on again.");
            [PERSON, "project:AGENTS.md", "project:CLAUDE.md"].map(str::to_owned).into()
        }
    }
}

/// What the person's own settings leave out, in the engine's words.
fn left_out(own: &BTreeMap<String, Value>) -> Vec<Value> {
    own.get("disabledExtensions").and_then(Value::as_array).cloned().unwrap_or_default()
}

fn engine_id(id: &str) -> String {
    format!("context-file:{id}")
}

/// The switches for one folder. `own`: the settings the person changed.
pub fn outside_texts(profile: &Profile, home: &Path, project: &Path, own: &BTreeMap<String, Value>) -> Vec<OutsideText> {
    let (off, own) = (switched_off(profile, project), left_out(own));
    let mut rows: Vec<OutsideText> = Vec::new();
    for folder in found(home, project) {
        let mut taken = false;
        for text in folder {
            let locked = own.contains(&engine_id(text.id).into());
            let on = !locked && !off.contains(text.id);
            let place = TextPlace { path: redact(&text.path.to_string_lossy()), inside: text.inside, given: on && !taken };
            taken |= on;
            match rows.iter_mut().find(|r| r.id == text.id) {
                Some(row) => row.places.push(place),
                None => rows.push(OutsideText { id: text.id.into(), on, locked, places: vec![place] }),
            }
        }
    }
    // What lies in the folder alone is the folder's, not from outside.
    rows.retain(|r| r.places.iter().any(|p| !p.inside));
    rows
}

/// Switches one of them for this folder; the next chat has it.
pub fn switch_outside_text(profile: &Profile, home: &Path, project: &Path, id: &str, on: bool) -> Result<(), String> {
    if !found(home, project).iter().flatten().any(|t| t.id == id) {
        return Err("That file is not there any more.".into());
    }
    safe_file::change(&store(profile), "Your switches for instructions from outside a folder", Store::new, |all| {
        let off = all.entry(folder_trust::key(project)).or_default();
        if on { off.remove(id) } else { off.insert(id.to_owned()) };
        all.retain(|_, off| !off.is_empty());
    })
    .map_err(|e| redact(&e.to_string()))
}

/// The arguments of a start with these switches in them. `own`, the settings the person changed, is asked for only when it is needed: the engine has to say it.
///
/// The engine adds a list in an overlay to the person's own (pin `extensibility/settings.ts`, `merge: "append"`). An open chat reads its overlays again while
/// it runs, so the file holds only what its name says and never changes: a press later, or another folder's chat, does not reach a chat that is open.
pub(crate) fn at_start(mut args: Vec<String>, profile: &Profile, home: &Path, project: &Path, own: impl FnOnce() -> Result<BTreeMap<String, Value>, EngineError>) -> Result<Vec<String>, EngineError> {
    let texts: Vec<Text> = found(home, project).into_iter().flatten().collect();
    if texts.is_empty() {
        return Ok(args);
    }
    let off = switched_off(profile, project);
    let ours = has_words(&profile.root().join("config/agent/AGENTS.md"));
    // With instructions of our own the engine passes over the person's file by itself, and its name for that file would take ours away. Where nothing from
    // outside has a name any more there is no switch on the page either, and the folder's own file is given again.
    let names: BTreeSet<&str> = texts.iter().filter(|t| !t.inside).map(|t| t.id).filter(|id| off.contains(*id) && !(*id == PERSON && ours)).collect();
    if !names.is_empty() {
        let overlay = profile.root().join("config").join(format!("without-{}.yml", names.iter().map(|id| id.replace([':', '.'], "-")).collect::<Vec<_>>().join("-")));
        // JSON is YAML.
        let words = serde_json::json!({"disabledExtensions": names.iter().map(|id| engine_id(id)).collect::<Vec<_>>()}).to_string();
        if fs::read_to_string(&overlay).ok().as_deref() != Some(&words) {
            safe_file::write(&overlay, words.as_bytes()).map_err(EngineError::Profile)?;
        }
        args.extend(["--config".to_owned(), overlay.to_string_lossy().into_owned()]);
        // Where the folder's own things are left out, its texts are handed over by name.
        for text in texts.iter().filter(|t| names.contains(t.id)) {
            while let Some(at) = args.windows(2).position(|w| w[0] == "--append-system-prompt" && ordinary(PathBuf::from(&w[1])) == text.path) {
                args.drain(at..at + 2);
            }
        }
    }
    let passed_over = ours || args.iter().any(|a| a == "--cwd");
    if let Some(text) = texts.iter().find(|t| t.id == PERSON).filter(|_| passed_over && !off.contains(PERSON))
        && !left_out(&own()?).contains(&engine_id(PERSON).into())
    {
        args.extend(["--append-system-prompt".to_owned(), text.path.to_string_lossy().into_owned()]);
    }
    Ok(args)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Its home folder is called `person`: a path below any `/home/…` is shown with `~`.
    struct Place(PathBuf);
    impl Place {
        fn new(name: &str) -> Self {
            let root = std::env::temp_dir().join(format!("lios-outside-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&root);
            fs::create_dir_all(root.join("person")).unwrap();
            Self(ordinary(root.canonicalize().unwrap())) // as the app hands in the home folder: from the environment, never in Windows' long form
        }
        fn put(&self, file: &str) {
            let file = self.0.join("person").join(file);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, "words").unwrap();
        }
        fn rows(&self, profile: &Profile, project: &str, own: Value) -> Vec<OutsideText> {
            outside_texts(profile, &self.0.join("person"), &self.0.join("person").join(project), &serde_json::from_value(own).unwrap())
        }
    }
    impl Drop for Place {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    /// The end of its path, with `/` on every system.
    fn end(place: &TextPlace) -> String {
        assert!(!place.path.contains(r"\\?\"), "Windows' long form is not for people: {}", place.path);
        place.path.replace('\\', "/").rsplit("/person/").next().unwrap().to_owned()
    }
    /// Which places are given.
    fn given(rows: &[OutsideText]) -> Vec<(&str, bool, Vec<(String, bool)>)> {
        rows.iter().map(|r| (r.id.as_str(), r.on, r.places.iter().map(|p| (end(p), p.given)).collect())).collect()
    }

    #[test]
    fn files_of_one_name_share_a_switch_and_every_place_is_named() {
        let place = Place::new("rows");
        let profile = Profile::create(&place.0.join("profile")).unwrap();
        fs::create_dir_all(place.0.join("person/work/shop")).unwrap();
        assert_eq!(place.rows(&profile, "work/shop", json!({})), []);
        place.put("work/shop/AGENTS.md");
        assert_eq!(place.rows(&profile, "work/shop", json!({})), [], "the folder's own is not from outside");
        for file in [".agents/AGENTS.md", "work/AGENTS.md", "work/CLAUDE.md", ".claude/CLAUDE.md", ".codex/AGENTS.md"] {
            place.put(file);
        }
        let s = |p: &str, on: bool| (p.to_owned(), on);
        let rows = place.rows(&profile, "work/shop", json!({}));
        assert_eq!(given(&rows), [("user:AGENTS.md", true, vec![s(".agents/AGENTS.md", true)]), ("project:AGENTS.md", true, vec![s("work/shop/AGENTS.md", true), s("work/AGENTS.md", true)]), ("project:CLAUDE.md", true, vec![s("work/CLAUDE.md", false)])]);
        assert!(rows[1].places[0].inside && !rows[1].places[1].inside);
        let (home, shop) = (place.0.join("person"), place.0.join("person/work/shop"));
        switch_outside_text(&profile, &home, &shop, "project:AGENTS.md", false).unwrap();
        assert_eq!(given(&place.rows(&profile, "work/shop", json!({})))[1..], [("project:AGENTS.md", false, vec![s("work/shop/AGENTS.md", false), s("work/AGENTS.md", false)]), ("project:CLAUDE.md", true, vec![s("work/CLAUDE.md", true)])], "then the engine takes the other one of that folder");
        assert!(place.rows(&profile, "work", json!({})).iter().all(|r| r.on), "another folder keeps its own choice");
        switch_outside_text(&profile, &home, &shop, "project:AGENTS.md", true).unwrap();
        assert_eq!(place.rows(&profile, "work/shop", json!({})), rows);
        assert!(switch_outside_text(&profile, &home, &shop, "user:OTHER.md", false).is_err());
        let own = place.rows(&profile, "work/shop", json!({"disabledExtensions": ["context-file:user:AGENTS.md"]}));
        assert!(own[0].locked && !own[0].on && !own[0].places[0].given);
        fs::write(store(&profile), "{ damaged").unwrap();
        assert!(place.rows(&profile, "work/shop", json!({})).iter().all(|r| !r.on), "what was off is not given because a list cannot be read");
    }

    #[test]
    fn a_repository_below_the_home_folder_is_left_upwards_and_the_home_folders_own_file_is_not_read_then() {
        let place = Place::new("walk");
        let profile = Profile::create(&place.0.join("profile")).unwrap();
        for file in ["AGENTS.md", "work/AGENTS.md", "work/repo/AGENTS.md", "work/repo/part/x", "work/.agents/AGENTS.md"] {
            place.put(file);
        }
        let names = |rows: Vec<OutsideText>| rows.iter().flat_map(|r| r.places.iter().map(end)).collect::<Vec<_>>();
        assert_eq!(names(place.rows(&profile, "work/repo/part", json!({}))), ["work/repo/AGENTS.md", "work/.agents/AGENTS.md", "work/AGENTS.md", "AGENTS.md"]);
        fs::create_dir_all(place.0.join("person/work/repo/.git")).unwrap();
        assert_eq!(names(place.rows(&profile, "work/repo/part", json!({}))), ["work/repo/AGENTS.md", "work/AGENTS.md"]);
    }

    #[test]
    fn a_start_leaves_out_what_is_switched_off_here_and_hands_over_what_the_engine_passes_over() {
        let place = Place::new("start");
        let profile = Profile::create(&place.0.join("profile")).unwrap();
        for file in [".agents/AGENTS.md", "work/CLAUDE.md", "work/one/x", "work/two/x"] {
            place.put(file);
        }
        let (home, person) = (place.0.join("person"), place.0.join("person/.agents/AGENTS.md").to_string_lossy().into_owned());
        let start = |folder: &str, args: &[&str], own: Value| at_start(args.iter().map(|a| (*a).to_owned()).collect(), &profile, &home, &home.join("work").join(folder), || Ok(serde_json::from_value(own).unwrap())).unwrap();
        let handed = ["--append-system-prompt".to_owned(), person.clone()];
        assert_eq!(start("one", &[], json!({})), Vec::<String>::new(), "with nothing chosen the engine does it all");
        assert!(start("one", &["--cwd", "x"], json!({})).ends_with(&handed), "a folder without its own things: the person's file is still theirs");
        assert!(!start("one", &["--cwd", "x"], json!({"disabledExtensions": ["context-file:user:AGENTS.md"]})).contains(&person));
        for id in [PERSON, "project:CLAUDE.md"] {
            switch_outside_text(&profile, &home, &home.join("work/one"), id, false).unwrap();
        }
        let args = start("one", &["--cwd", "x"], json!({}));
        assert_eq!((args.len(), args[2].as_str()), (4, "--config"), "{args:?}");
        let written: Value = serde_json::from_slice(&fs::read(&args[3]).unwrap()).unwrap();
        assert_eq!(written, json!({"disabledExtensions": ["context-file:project:CLAUDE.md", "context-file:user:AGENTS.md"]}));
        assert_eq!(start("two", &[], json!({})), Vec::<String>::new(), "another folder keeps its own choice");
        place.put("work/one/CLAUDE.md");
        fs::rename(home.join("work/CLAUDE.md"), home.join("work/away.md")).unwrap();
        let alone = start("one", &[], json!({}));
        assert!(alone[1].ends_with("without-user-AGENTS-md.yml"), "the folder's own file is not left out by a switch that is gone: {alone:?}");
        fs::rename(home.join("work/away.md"), home.join("work/CLAUDE.md")).unwrap();
        switch_outside_text(&profile, &home, &home.join("work/one"), PERSON, true).unwrap();
        assert_ne!(start("one", &[], json!({}))[1], args[3], "a chat that is open reads its file again, so another choice is another file");
        fs::create_dir_all(profile.root().join("config/agent")).unwrap();
        fs::write(profile.root().join("config/agent/AGENTS.md"), "ours").unwrap();
        assert_eq!(start("two", &[], json!({})), handed, "with ours the engine drops the person's");
        switch_outside_text(&profile, &home, &home.join("work/two"), PERSON, false).unwrap();
        assert_eq!(start("two", &[], json!({})), Vec::<String>::new(), "and the switch does not take ours away");
    }
}
