//! Files anywhere the person's account can reach, on the REAL pinned engine with a scripted model: the host puts no folder limit on
//! `read`, `grep`, `edit` or `write` (owner rule, 20 Dec 2026: LiOS-Surf = everything the same as omp). Whether the person is asked is the
//! engine's own approval mode: "Acting on its own" asks nothing, "Asking before changes" shows the engine's card and honours the answer.

mod common;

use common::*;
use lios_engine::{Dialog, DialogAnswer, PermissionMode};

const MARK: &str = "OUTSIDE-CONTENT-4217";

fn ends(turn: &Turn) -> Vec<(String, bool, String)> {
    tool_results(turn)
}

/// A path as it can stand in JSON on every system; Windows takes `/` too.
fn slashes(path: &std::path::Path) -> String {
    path.display().to_string().replace('\\', "/")
}

const HOSTS: &str = if cfg!(windows) { "C:/Windows/System32/drivers/etc/hosts" } else { "/etc/hosts" };

#[test]
fn reads_and_searches_work_on_any_path_without_a_question() {
    let Some(w) = world("paths-read", false, |_, _, _| {}) else { return };
    let outside = w.outside.join("note.txt");
    std::fs::write(&outside, format!("{MARK}\n")).unwrap();
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&w.outside, w.project.join("link")).unwrap();
        std::os::unix::fs::symlink(&outside, w.project.join("filelink.txt")).unwrap();
    }
    // Every mode, including "Asking before changes": looking never asks.
    for mode in [PermissionMode::Project, PermissionMode::AskAll, PermissionMode::Auto] {
        w.permissions.set(mode);
        let mut cases: Vec<(&str, String, bool)> = vec![
            ("absolute", format!(r#"TOOLCALL:call:read {{"path":"{}"}}"#, slashes(&outside)), true),
            ("dotdot", r#"TOOLCALL:call:read {"path":"../outside/note.txt"}"#.to_owned(), true),
            ("grep outside", format!(r#"TOOLCALL:call:grep {{"pattern":"{MARK}","path":"{}"}}"#, slashes(&w.outside)), true),
            ("etc hosts", format!(r#"TOOLCALL:call:read {{"path":"{HOSTS}"}}"#), false),
        ];
        #[cfg(unix)]
        {
            cases.push(("link to a folder", r#"TOOLCALL:call:read {"path":"link/note.txt"}"#.to_owned(), true));
            cases.push(("link to a file", r#"TOOLCALL:call:read {"path":"filelink.txt"}"#.to_owned(), true));
        }
        for (what, prompt, has_mark) in cases {
            let turn = w.run(&format!("Please {prompt}"), |d| panic!("{mode:?} {what}: looking never asks: {d:?}"));
            let got = ends(&turn);
            let (_, failed, text) = got.last().unwrap_or_else(|| panic!("{mode:?} {what}: no result: {:?}", turn.events));
            assert!(!failed, "{mode:?} {what}: {text}");
            assert!(!text.contains("was not opened") && !text.to_lowercase().contains("denied"), "{mode:?} {what}: {text}");
            if has_mark {
                assert!(text.contains(MARK), "{mode:?} {what}: the file's own words come back: {text}");
            } else {
                assert!(text.contains("localhost"), "{mode:?} {what}: /etc/hosts content comes back: {text}");
            }
        }
    }
    w.finish();
}

#[test]
fn writes_and_edits_land_anywhere_when_acting_on_its_own() {
    let Some(w) = world("paths-write", false, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let abs = w.outside.join("abs.txt");
    let turn = w.run(&format!("Please TOOLCALL:write:{}", abs.display()), |d| panic!("acting on its own asks nothing: {d:?}"));
    assert!(abs.exists(), "an absolute path outside the workspace: {:?}", turn.events.len());
    let up = w.run("Please TOOLCALL:write:../outside/up.txt", |d| panic!("{d:?}"));
    assert!(w.outside.join("up.txt").exists(), "a .. path: {:?}", up.events.len());
    std::fs::write(w.outside.join("edit.txt"), "written by the scripted model\n").unwrap();
    w.run(&format!("Please TOOLCALL:edit:{}", w.outside.join("edit.txt").display()), |d| panic!("{d:?}"));
    assert_eq!(std::fs::read_to_string(w.outside.join("edit.txt")).unwrap(), "changed by the scripted model\n", "an edit outside");
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&w.outside, w.project.join("link")).unwrap();
        w.run("Please TOOLCALL:write:link/through.txt", |d| panic!("{d:?}"));
        assert!(w.outside.join("through.txt").exists(), "a link inside the workspace that points out");
    }
    w.finish();
}

#[test]
fn asking_before_changes_shows_the_engines_card_for_a_file_anywhere_and_honours_the_answer() {
    let Some(w) = world("paths-ask", false, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(false);
    for (answer, lands) in [("Approve", true), ("Deny", false)] {
        let name = format!("ask-{answer}.txt");
        let target = w.outside.join(&name);
        let turn = w.run(&format!("Please TOOLCALL:write:{}", target.display()), |_| DialogAnswer::Value { value: answer.to_owned() });
        assert_eq!(turn.dialogs.len(), 1, "{answer}: one card");
        assert!(matches!(turn.dialogs[0], Dialog::Approval { .. }));
        assert_eq!(target.exists(), lands, "{answer}: the person's answer decides");
    }
    // And for a path inside the workspace the same card appears (nothing is free in this mode).
    let turn = w.run("Please TOOLCALL:write:inside.txt", approve);
    assert_eq!(turn.dialogs.len(), 1);
    assert!(w.project.join("inside.txt").exists());
    w.finish();
}
