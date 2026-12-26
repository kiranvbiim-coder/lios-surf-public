//! The saved history of a project folder, with the REAL pinned engine and the scripted model: the assistant changes files, a step is saved, going back
//! puts the files as they were, the person's own `.git` is never touched, secrets never reach a label or a file list, and folders that are too
//! broad or too big are skipped in plain words.

mod common;

use std::{collections::BTreeMap, path::Path, process::Command};

use common::*;
use lios_engine::{
    history::{self, Recorder, Step},
    UiEvent,
};

const MODEL_TEXT: &str = "written by the scripted model\n";
const KEY: &str = "sk-abcdefghijklmnopqrstuvwxyz123456";

/// The step a finished turn saved, through the same events the app uses to decide.
fn saved(w: &World, turn: &Turn) -> Option<Step> {
    let mut recorder = Recorder::new(&w.project);
    let ended = turn.events.iter().filter_map(|event| recorder.observe(event)).next();
    let label = ended.unwrap_or_else(|| panic!("a turn that wrote a file must be seen to end: {:?}", turn.events.iter().map(|e| matches!(e, UiEvent::AgentEnd)).collect::<Vec<_>>()));
    history::record_turn(&w.project, &label).unwrap()
}

/// A turn as the app runs it: before_turn when the message is sent, the engine's events, then the step.
fn turn(w: &World, message: &str) -> (Turn, Option<Step>) {
    history::before_turn(&w.project, message).unwrap();
    let t = w.run(message, approve);
    let step = saved(w, &t);
    (t, step)
}

fn git_in(dir: &Path, args: &[&str]) -> String {
    // Git's own upkeep after a commit goes on in the background and would look like somebody's hand in `.git`.
    let out = Command::new("git")
        .args(["-c", "maintenance.auto=false", "-c", "gc.auto=0"])
        .args(args)
        .current_dir(dir)
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_AUTHOR_NAME", "me")
        .env("GIT_AUTHOR_EMAIL", "me@example.com")
        .env("GIT_COMMITTER_NAME", "me")
        .env("GIT_COMMITTER_EMAIL", "me@example.com")
        .output()
        .unwrap();
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).into_owned()
}

/// Every file under a folder with its bytes, so "byte-identical" is checked on all of it.
fn snapshot(dir: &Path) -> BTreeMap<String, Vec<u8>> {
    let mut out = BTreeMap::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        for entry in std::fs::read_dir(&d).unwrap().flatten() {
            let path = entry.path();
            if entry.file_type().unwrap().is_dir() {
                stack.push(path);
            } else {
                out.insert(path.strip_prefix(dir).unwrap().to_string_lossy().into_owned(), std::fs::read(&path).unwrap());
            }
        }
    }
    out
}

fn read(w: &World, name: &str) -> String {
    std::fs::read_to_string(w.project.join(name)).unwrap()
}

#[test]
fn a_step_is_saved_for_what_the_assistant_changed_and_going_back_puts_the_files_back_without_touching_the_persons_own_git() {
    let Some(w) = world("history-back", false, |_, _, _| {}) else { return };
    // The person's own repository, made before anything else.
    std::fs::write(w.project.join("doc.txt"), "old\n").unwrap();
    git_in(&w.project, &["init", "-q"]);
    git_in(&w.project, &["add", "-A"]);
    git_in(&w.project, &["commit", "-q", "-m", "mine"]);
    let own_git = snapshot(&w.project.join(".git"));
    w.permissions.set(lios_engine::PermissionMode::AskAll);

    let (_, first) = turn(&w, "Please TOOLCALL:write:doc.txt");
    let first = first.expect("the turn changed doc.txt, so a step is saved");
    assert_eq!(first.label, "Please TOOLCALL:write:doc.txt");
    assert_eq!(first.kind, "assistant");
    let names: Vec<(&str, &str)> = first.files.iter().map(|f| (f.path.as_str(), f.change.as_str())).collect();
    assert_eq!(names, vec![("doc.txt", "changed")], "exactly the file the assistant changed, nothing of the history's own");
    assert_eq!(read(&w, "doc.txt").replace("\r\n", "\n"), MODEL_TEXT);

    let (_, second) = turn(&w, "Please TOOLCALL:write:added.txt");
    let second = second.unwrap();
    assert_eq!(second.files.iter().map(|f| (f.path.as_str(), f.change.as_str())).collect::<Vec<_>>(), vec![("added.txt", "added")]);

    let view = history::view(&w.project);
    assert!(view.enabled && view.reason.is_none());
    let kinds: Vec<&str> = view.steps.iter().map(|s| s.kind.as_str()).collect();
    assert_eq!(kinds, vec!["assistant", "assistant", "start"], "newest first: {:?}", view.steps.iter().map(|s| &s.label).collect::<Vec<_>>());
    let start = view.steps.last().unwrap().clone();

    // Back to the very start: the old text returns and the file the assistant added goes.
    let after = history::go_back(&w.project, &start.id).unwrap();
    assert_eq!(read(&w, "doc.txt"), "old\n");
    assert!(!w.project.join("added.txt").exists(), "a file the assistant created is taken away");
    assert_eq!(after.steps.first().map(|s| s.kind.as_str()), Some("back"), "going back is itself a step");
    assert!(after.steps.first().unwrap().label.starts_with("Went back to"), "{:?}", after.steps.first());

    // And that can be undone: back to the step where the assistant had written both files.
    history::go_back(&w.project, &second.id).unwrap();
    assert_eq!(read(&w, "doc.txt").replace("\r\n", "\n"), MODEL_TEXT);
    assert!(w.project.join("added.txt").exists());

    // A change the person made by hand is kept when going back (saved as a step first).
    std::fs::write(w.project.join("mine.txt"), "by hand").unwrap();
    history::go_back(&w.project, &start.id).unwrap();
    assert!(!w.project.join("mine.txt").exists());
    let listed = history::view(&w.project);
    assert!(listed.steps.iter().any(|s| s.kind == "yours" && s.files.iter().any(|f| f.path == "mine.txt")), "{listed:?}");
    let newest_yours = listed.steps.iter().find(|s| s.kind == "yours" && s.files.iter().any(|f| f.path == "mine.txt")).unwrap();
    history::go_back(&w.project, &newest_yours.id).unwrap();
    assert_eq!(read(&w, "mine.txt"), "by hand", "the hand-made file comes back from its own step");

    // The person's repository is byte-identical, and does not list the history's folder as new files.
    assert_eq!(snapshot(&w.project.join(".git")), own_git, "the person's .git was not touched");
    let status = git_in(&w.project, &["status", "--porcelain"]);
    assert!(!status.contains(".lios-history"), "their own git must not list the history folder: {status}");
    assert!(status.contains("added.txt"), "(control: their git still sees real changes) {status}");
    assert_eq!(history::go_back(&w.project, "not-a-step").unwrap_err(), "That step could not be found.");
    w.finish();
}

#[test]
fn keys_never_reach_a_label_or_a_file_list_and_key_files_are_never_saved() {
    let Some(w) = world("history-secrets", false, |_, _, _| {}) else { return };
    std::fs::write(w.project.join(".env"), format!("API_KEY={KEY}\n")).unwrap();
    std::fs::write(w.project.join("server.pem"), format!("-----BEGIN PRIVATE KEY-----\n{KEY}\n-----END PRIVATE KEY-----\n")).unwrap();
    std::fs::write(w.project.join("id_rsa_work"), KEY).unwrap();
    // A file whose very name is a key, and files that must be left out for size and for being someone else's repository.
    std::fs::write(w.project.join(format!("{KEY}.txt")), "named like a key").unwrap();
    let huge = std::fs::File::create(w.project.join("huge.bin")).unwrap();
    huge.set_len(history::MAX_FILE_BYTES + 1).unwrap();
    std::fs::create_dir_all(w.project.join("vendored/.git")).unwrap();
    std::fs::write(w.project.join("vendored/lib.txt"), "someone else's repository").unwrap();
    std::fs::create_dir_all(w.project.join("node_modules/pkg")).unwrap();
    std::fs::write(w.project.join("node_modules/pkg/index.js"), "x").unwrap();
    w.permissions.set(lios_engine::PermissionMode::AskAll);

    let message = format!("Use {KEY} to call the api\nPlease TOOLCALL:write:out.txt");
    w.process.handle().send_with_its_key(&message);
    let (_, step) = turn(&w, &message);
    let step = step.unwrap();
    assert!(!step.label.contains(KEY) && step.label.contains("[hidden]"), "{}", step.label);

    let view = history::view(&w.project);
    let shown = serde_json::to_string(&view).unwrap();
    assert!(!shown.contains(KEY), "a key reached what the screen shows: {shown}");
    for left_out in [".env", "server.pem", "id_rsa", "huge.bin", "vendored", "node_modules"] {
        assert!(!shown.contains(left_out), "{left_out} must never be in a step: {shown}");
    }
    assert!(shown.contains("out.txt"), "(control) the real change is listed: {shown}");

    // Not in the storage either, in any step.
    let storage = w.project.join(history::HISTORY_DIR);
    let everything = git_in(&w.project, &["--git-dir", storage.to_str().unwrap(), "log", "--all", "-p", "--format=%B"]);
    let names = git_in(&w.project, &["--git-dir", storage.to_str().unwrap(), "ls-tree", "-r", "--name-only", "HEAD"]);
    assert!(names.contains("out.txt"));
    for left_out in [".env", "server.pem", "id_rsa_work", "huge.bin", "vendored", "node_modules"] {
        assert!(!names.contains(left_out), "{left_out} was saved: {names}");
    }
    // (a file named like a key is a name only the history's own storage holds; what is inside the key files must not be there at all)
    assert!(!everything.contains("API_KEY=") && !everything.contains("PRIVATE KEY"), "the inside of a key file was saved in a step");

    // Going back never touches the key files.
    let start = view.steps.last().unwrap().id.clone();
    history::go_back(&w.project, &start).unwrap();
    assert_eq!(std::fs::read_to_string(w.project.join(".env")).unwrap(), format!("API_KEY={KEY}\n"));
    assert!(w.project.join("huge.bin").exists() && w.project.join("node_modules/pkg/index.js").exists());
    assert!(!w.project.join("out.txt").exists());
    w.finish();
}

#[test]
fn the_home_folder_and_a_folder_with_too_many_files_or_too_much_in_it_are_skipped_with_the_reason_in_plain_words() {
    let home = lios_testkit::isolate_home().to_path_buf();
    let root = std::env::temp_dir().join(format!("lios-hist-skip-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);

    // The home folder, Desktop and the disk's root: nothing is created there.
    for broad in [home.clone(), home.join("Desktop"), std::path::PathBuf::from("/")] {
        std::fs::create_dir_all(&broad).ok();
        let had_before = broad.join(history::HISTORY_DIR).exists();
        let reason = history::begin(&broad).unwrap_err();
        assert!(reason.contains("too much of your computer"), "{reason}");
        assert!(!reason.to_lowercase().contains("git"), "plain words: {reason}");
        assert_eq!(broad.join(history::HISTORY_DIR).exists(), had_before, "nothing is written in {}", broad.display());
        let view = history::view(&broad);
        assert!(!view.enabled && view.steps.is_empty() && view.reason.as_deref() == Some(reason.as_str()));
    }
    // A project folder inside the home folder is fine.
    let ok = home.join("Desktop/shop");
    std::fs::create_dir_all(&ok).unwrap();
    std::fs::write(ok.join("a.txt"), "a").unwrap();
    history::begin(&ok).expect("a project folder inside the home folder gets a history");
    assert_eq!(history::view(&ok).steps.len(), 1);

    // Too many files.
    let many = root.join("many");
    std::fs::create_dir_all(&many).unwrap();
    for i in 0..=history::MAX_FILES {
        std::fs::write(many.join(format!("f{i}")), "").unwrap();
    }
    let reason = history::begin(&many).unwrap_err();
    assert_eq!(reason, "This folder has more than 20,000 files, so a history is not kept for it. A smaller project folder gets one.");
    assert!(!many.join(history::HISTORY_DIR).exists());
    assert!(!history::view(&many).enabled);

    // Too much in it: sparse files cost no disk.
    let heavy = root.join("heavy");
    std::fs::create_dir_all(&heavy).unwrap();
    let each = history::MAX_FILE_BYTES;
    for i in 0..(history::MAX_BYTES / each + 1) {
        std::fs::File::create(heavy.join(format!("b{i}"))).unwrap().set_len(each).unwrap();
    }
    let reason = history::begin(&heavy).unwrap_err();
    assert!(reason.starts_with("This folder holds more than 1 GB"), "{reason}");
    assert!(!heavy.join(history::HISTORY_DIR).exists());
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_turn_that_only_looked_saves_nothing_and_a_folder_the_assistant_did_not_change_makes_no_step() {
    let Some(w) = world("history-quiet", false, |_, _, _| {}) else { return };
    std::fs::write(w.project.join("notes.txt"), "keep\n").unwrap();
    history::before_turn(&w.project, "Tell me about the notes").unwrap();
    let t = w.run("Tell me about the notes", approve);
    let mut recorder = Recorder::new(&w.project);
    assert!(t.events.iter().all(|e| recorder.observe(e).is_none()), "a chat with no change to make asks for no save");
    assert_eq!(history::record_turn(&w.project, "Tell me about the notes").unwrap(), None, "and even when asked, an unchanged folder makes no step");
    assert_eq!(history::view(&w.project).steps.len(), 1, "only the starting point");
    w.finish();
}

/// Today's version of a file has grown too large to be saved: going back must not write the old one over it.
#[test]
fn going_back_leaves_a_file_alone_when_todays_version_could_not_be_saved() {
    let root = std::env::temp_dir().join(format!("lios-back-big-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(root.join("inner")).unwrap();
    for file in ["data.csv", "small.txt", "inner/a.txt"] {
        std::fs::write(root.join(file), "old\n").unwrap();
    }
    history::begin(&root).unwrap();
    let start = history::view(&root).steps[0].clone();
    let big = vec![b'x'; history::MAX_FILE_BYTES as usize + 1];
    std::fs::write(root.join("data.csv"), &big).unwrap();
    std::fs::write(root.join("small.txt"), "new\n").unwrap();
    std::fs::write(root.join("inner/a.txt"), "new\n").unwrap();
    git_in(&root.join("inner"), &["init", "-q"]);
    let after = history::go_back(&root, &start.id).unwrap();
    assert!(std::fs::read(root.join("data.csv")).unwrap() == big, "today's large file was overwritten, and no copy of it exists");
    assert_eq!(std::fs::read_to_string(root.join("inner/a.txt")).unwrap(), "new\n", "a file in a repository of its own by now");
    assert_eq!(std::fs::read_to_string(root.join("small.txt")).unwrap(), "old\n", "the rest goes back");
    assert!(after.steps[0].label.contains("2 files left as they are now"), "{}", after.steps[0].label);
    let _ = std::fs::remove_dir_all(root);
}
