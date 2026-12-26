//! Instruction files from outside a folder (decision 17) on the real engine: what is on reaches the model, what is switched off does not, and only in the folder
//! where it was switched. The home folder is a made-up one of this test program.

mod common;

use std::path::{Path, PathBuf};
use std::time::Duration;

use common::{World, engine, world};
use lios_engine::{EngineProcess, LaunchConfig, ModelRef, outside_texts::switch_outside_text};

const PERSON: &str = "MARMALADE-ORRERY";
const ABOVE: &str = "QUILLWORT-SEXTANT";
const INSIDE: &str = "BRAMBLE-ASTROLABE";

fn put(file: PathBuf, text: &str) {
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(file, text).unwrap();
}

/// Which of the three words a new chat in `folder` sends to the model.
fn sent(w: &World, folder: &Path) -> [bool; 3] {
    let before = w.provider.requests().len();
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let (process, _events) = EngineProcess::start(LaunchConfig {
        binary: engine().unwrap(),
        profile: w.profile.clone(),
        cwd: Some(folder.to_path_buf()),
        model: Some(model.clone()),
        api_key: Some(w.key()),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: w.permissions.clone(),
    })
    .unwrap();
    process.handle().open_session(&w.profile.sessions_dir().join(folder.file_name().unwrap()), Some(&model), None).unwrap();
    process.handle().prompt("hello", Duration::from_secs(60)).unwrap();
    process.shutdown(Duration::from_secs(15));
    let asked: String = w.provider.requests()[before..].iter().filter(|r| r.method == "POST").map(|r| r.body.to_string()).collect();
    assert!(!asked.is_empty(), "the model was asked");
    [PERSON, ABOVE, INSIDE].map(|word| asked.contains(word))
}

#[test]
fn a_file_from_outside_is_given_until_it_is_switched_off_for_that_folder() {
    let Some(w) = world("outside-texts", false, |_, _, _| {}) else { return };
    let home = lios_testkit::isolate_home().to_path_buf();
    // Not in the way of another test program: this home is this one's alone.
    put(home.join(".agents/AGENTS.md"), PERSON);
    let above = w.project.join("above");
    put(above.join("AGENTS.md"), ABOVE);
    let (one, two) = (above.join("one"), above.join("two"));
    put(one.join("AGENTS.md"), INSIDE);
    std::fs::create_dir_all(&two).unwrap();
    let turn = |id: &str, on: bool| switch_outside_text(&w.profile, &home, &one, id, on).unwrap();

    assert_eq!(sent(&w, &one), [true, true, true], "nothing chosen: all of them");
    turn("user:AGENTS.md", false);
    assert_eq!(sent(&w, &one), [false, true, true], "the person's file is off here, and nothing else");
    assert_eq!(sent(&w, &two), [true, true, false], "another folder keeps its own choice");
    turn("project:AGENTS.md", false);
    turn("user:AGENTS.md", true);
    assert_eq!(sent(&w, &one), [true, false, false], "files of one name go together, as the page says");

    // A folder that opens without its own things: the engine reads neither by itself there.
    put(one.join(".omp/config.yml"), "theme:\n  dark: x\n");
    assert!(lios_engine::folder_trust::view(w.profile.root(), &one).ask);
    assert!(sent(&w, &one)[0], "the switch says on");
    turn("user:AGENTS.md", false);
    assert!(!sent(&w, &one)[0], "and off");
    w.finish();
}
