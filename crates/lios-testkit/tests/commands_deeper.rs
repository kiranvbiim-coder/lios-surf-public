//! Typed commands whose work goes on after the answer, on the REAL pinned engine with a scripted model: a chat that is asked to move to
//! another folder, a long chat handed over, a server for remote work that is noted and forgotten.

mod common;

use std::{path::Path, process::Command, time::Duration};

use common::*;
use lios_engine::UiEvent;

fn git(dir: &Path, args: &[&str]) -> String {
    let out = Command::new("git").args(["-c", "user.name=T", "-c", "user.email=t@example.test"]).args(args).current_dir(dir).output().unwrap();
    assert!(out.status.success(), "{args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).trim().to_owned()
}

/// Types a command that runs without the model; what it says.
fn says(w: &World, line: &str) -> String {
    while w.events.try_recv().is_some() {}
    w.process.handle().prompt(line, Duration::from_secs(60)).unwrap();
    let mut said = String::new();
    while let Ok(event) = w.events.recv_timeout(Duration::from_millis(1500)) {
        if let UiEvent::CommandOutput { text } | UiEvent::Notice { message: text } | UiEvent::Progress { message: text, .. } = event {
            said.push_str(&text);
            said.push('\n');
        }
    }
    eprintln!("ANSWER {line} | {}", said.replace('\n', "\\n"));
    said
}

/// The engine moves the file of such a chat to the other folder's chats (seen on 24 December 2026: `profile/config/agent/sessions/`, where the list does not look).
/// Until the chats of a second copy stand in the list, the chat stays where it is.
#[test]
fn a_chat_does_not_leave_its_folder_and_the_list() {
    let Some(w) = world("wt-inside", false, |_, project, _| {
        git(project, &["init", "-q", "-b", "main"]);
        std::fs::write(project.join("letter.txt"), "first").unwrap();
        git(project, &["add", "."]);
        git(project, &["commit", "-q", "-m", "first"]);
    }) else { return };
    w.run("hello", approve);
    let there = || lios_engine::list_sessions(&w.profile.sessions_dir()).into_iter().map(|s| s.id).collect::<Vec<_>>();
    let before = there();
    assert_eq!(before.len(), 1);
    for line in ["/wt ideas".to_owned(), format!("/move {}", w.outside.display()), format!("/cd {}", w.outside.display())] {
        let no = w.process.handle().prompt(&line, Duration::from_secs(30)).unwrap_err().to_string();
        assert!(no.contains("Nothing was moved"), "{line}: {no}");
    }
    assert_eq!(git(&w.project, &["worktree", "list"]).lines().count(), 1, "a second copy was made");
    w.run("Please TOOLCALL:write:made-after.txt", approve);
    assert!(w.project.join("made-after.txt").exists());
    assert_eq!(there(), before, "the chat is not in the list any more");
    w.finish();
}

#[test]
fn a_long_chat_is_handed_over_as_a_note_and_goes_on() {
    let Some(w) = world("handoff-long", false, |_, _, _| {}) else { return };
    for part in ["The bank is in Vienna", "The letter is due on Friday", "The sum is forty", "The trip is in May"] {
        w.run(&format!("{part}. {}", "More words that make the chat long enough to be worth a note. ".repeat(1600)), approve);
    }
    let asked = || w.provider.requests().iter().filter(|r| r.method == "POST").count();
    let before = asked();
    let said = says(&w, "/handoff");
    eprintln!("HANDOFF {} requests", asked() - before);
    assert!(asked() > before, "the model was not asked for a note: {said}");
    assert!(!said.contains("failed"), "{said}");
    let turn = w.run("And now?", deny);
    assert!(turn.events.iter().any(|e| matches!(e, UiEvent::PromptResult { .. })));
    let body = w.provider.requests().into_iter().rfind(|r| r.method == "POST" && r.body.to_string().contains("And now?")).unwrap().body.to_string();
    eprintln!("AFTER {} characters", body.len());
    assert!(body.contains("The note of the scripted model"), "the AI goes on without the note");
    assert!(!body.contains("The bank is in Vienna. More words"), "the long chat is still sent whole");
    w.finish();
}

#[test]
fn a_place_to_work_in_from_afar_is_noted_and_forgotten() {
    let Some(w) = world("ssh-noted", false, |_, _, _| {}) else { return };
    let said = says(&w, "/ssh add workshop --host server.example.test --user kim --port 2222");
    assert!(said.contains("workshop"), "{said}");
    let listed = says(&w, "/ssh list");
    assert!(listed.contains("workshop") && listed.contains("server.example.test"), "{listed}");
    assert!(says(&w, "/ssh remove workshop").contains("workshop"));
    let listed = says(&w, "/ssh list");
    assert!(!listed.contains("workshop"), "{listed}");
    w.finish();
}
