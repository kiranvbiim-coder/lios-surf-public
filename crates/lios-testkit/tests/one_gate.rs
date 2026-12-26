//! One gate before any yes, on the REAL pinned engine: Pause AI, a read-only chat and a restricted folder hold for every tool, also for one the person set to
//! run without asking (which the engine then never asks the host about).

mod common;

use common::*;
use lios_engine::file_change::Undone;
use lios_engine::{Dialog, Profile, UiEvent, govern::Governance};

const FAKE_MCP: &str = env!("CARGO_BIN_EXE_fake-mcp");

fn settings(profile: &Profile, yaml: &str) {
    let file = profile.root().join("config/agent/config.yml");
    let old = std::fs::read_to_string(&file).unwrap_or_default();
    std::fs::write(file, format!("{old}\n{yaml}")).unwrap();
}

fn pause(w: &World, on: bool) {
    let base = w.permissions.governance();
    w.permissions.set_governance(Governance { read_only: on, ..base });
}

fn refused(turn: &Turn) -> bool {
    turn.events.iter().any(|e| matches!(e, UiEvent::Decision { outcome, .. } if outcome.starts_with("refused")))
}

#[test]
fn a_tool_of_the_persons_own_server_is_refused_while_the_ai_is_paused() {
    let Some(w) = world("gate-mcp", false, |profile, _, _| {
        let file = profile.root().join("config/agent/mcp.json");
        std::fs::write(&file, serde_json::json!({"mcpServers": {"mine": {"type": "stdio", "command": FAKE_MCP, "args": ["ok", "1"]}}}).to_string()).unwrap();
    }) else { return };
    let ran = |turn: &Turn| turn.events.iter().any(|e| matches!(e, UiEvent::ToolEnd { view, .. } if lios_testkit::step_text(view).contains("pong:tool_0")));
    w.permissions.act_on_its_own(true);
    assert!(ran(&w.run("TOOLCALL:call:mcp__mine_tool_0 {}", approve)), "acting on its own it runs");
    pause(&w, true);
    let turn = w.run("TOOLCALL:call:mcp__mine_tool_0 {}", approve);
    assert!(!ran(&turn) && turn.dialogs.is_empty(), "paused, it does not");
    assert!(refused(&turn), "and the refusal is said");
    w.finish();
}

#[test]
fn a_restricted_folder_always_asks_and_its_file_can_be_put_back() {
    let Some(w) = world("gate-restricted", true, |profile, _, outside| {
        settings(profile, &format!("tools:\n  restrictedFolders:\n    - {}\n", outside.display()));
    }) else { return };
    w.permissions.act_on_its_own(true);
    let inside = w.outside.join("kept.txt");
    std::fs::write(&inside, "mine\n").unwrap();
    let write = format!("Please TOOLCALL:write:{}", inside.display());
    let turn = w.run(&write, deny);
    assert_eq!(turn.dialogs.len(), 1, "acting on its own still asks here");
    assert_eq!(std::fs::read_to_string(&inside).unwrap(), "mine\n");
    let turn = w.run(&write, |d| {
        assert!(matches!(d, Dialog::Approval { card: Some(card), .. } if card.undoable), "{d:?}");
        approve(d)
    });
    let call = turn.events.iter().find_map(|e| match e { UiEvent::ToolStart { id, .. } => Some(id.clone()), _ => None }).unwrap();
    assert!(w.profile.can_undo_file_change(&call), "a yes keeps the copy as anywhere else");
    let command = format!("Please TOOLCALL:call:bash {}", serde_json::json!({"command": "echo x > made.txt", "cwd": w.outside}));
    assert_eq!(w.run(&command, deny).dialogs.len(), 1, "a command there asks too");
    pause(&w, true);
    assert_eq!(w.run(&write, approve).dialogs.len(), 0, "and while paused it is refused, not asked");
    assert!(!w.outside.join("made.txt").exists());
    w.finish();
}

#[test]
fn a_tool_that_runs_without_asking_passes_the_pause_the_record_and_the_undo_copy() {
    let Some(w) = world("gate-allow", true, |profile, _, _| {
        settings(profile, "tools:\n  approval:\n    bash: allow\n    write: allow\n    edit: allow\n");
    }) else { return };
    // Asking before changes, so only the person's own setting makes these run.
    let note = w.project.join("note.txt");
    std::fs::write(&note, "mine\n").unwrap();
    let turn = w.run("Please TOOLCALL:write:note.txt", deny);
    assert_eq!(turn.dialogs.len(), 0, "the setting holds: nothing is asked");
    assert_eq!(std::fs::read_to_string(&note).unwrap(), "written by the scripted model\n");
    let changed = turn.events.iter().filter(|e| matches!(e, UiEvent::Decision { outcome, .. } if outcome == "changed")).count();
    assert_eq!(changed, 1, "the change is on the record");
    let call = turn.events.iter().find_map(|e| match e { UiEvent::ToolStart { id, .. } => Some(id.clone()), _ => None }).unwrap();
    assert_eq!(w.profile.undo_file_change(&call, false), Ok(Undone::Done { kept: vec![] }));
    assert_eq!(std::fs::read_to_string(&note).unwrap(), "mine\n");

    pause(&w, true);
    let turn = w.run("Please TOOLCALL:write:note.txt", approve);
    assert_eq!(std::fs::read_to_string(&note).unwrap(), "mine\n", "paused, the file stays");
    assert!(refused(&turn));
    w.run("Please TOOLCALL:bash:echo x > ran.txt", approve);
    assert!(!w.project.join("ran.txt").exists(), "paused, the command does not run");
    pause(&w, false);
    w.run("Please TOOLCALL:bash:echo x > ran.txt", approve);
    assert!(w.project.join("ran.txt").exists());
    w.finish();
}

#[test]
fn a_command_pattern_that_runs_without_asking_is_held_by_the_pause() {
    let Some(w) = world("gate-pattern", true, |profile, _, _| {
        settings(profile, "bash:\n  patterns:\n    - match: \"touch *\"\n      approval: allow\n");
    }) else { return };
    assert_eq!(w.run("Please TOOLCALL:bash:touch one.txt", deny).dialogs.len(), 0, "the pattern holds, or this test proves nothing");
    assert!(w.project.join("one.txt").exists());
    pause(&w, true);
    w.run("Please TOOLCALL:bash:touch two.txt", approve);
    assert!(!w.project.join("two.txt").exists());
    w.finish();
}

/// The project's own settings file says "allow", as an opened folder can: the pause still holds.
#[test]
fn an_allow_in_the_projects_own_settings_is_held_by_the_pause() {
    let Some(w) = world("gate-project", true, |profile, project, _| {
        std::fs::create_dir_all(project.join(".omp")).unwrap();
        std::fs::write(project.join(".omp/config.yml"), "tools:\n  approval:\n    bash: allow\n").unwrap();
        common::trust_folder(profile, project);
    }) else { return };
    let asked = w.run("Please TOOLCALL:bash:echo x > one.txt", deny).dialogs.len();
    eprintln!("an allow in the project's settings: asked {asked} time(s)");
    assert_eq!(asked, 0, "the engine reads the file, or this test proves nothing");
    assert!(w.project.join("one.txt").exists());
    pause(&w, true);
    assert!(refused(&w.run("Please TOOLCALL:bash:echo x > two.txt", approve)));
    assert!(!w.project.join("two.txt").exists());
    w.finish();
}

/// Extensions the person switched off by name, ours among them: the host loads its own by the launch flag, whatever the setting.
#[test]
fn the_hook_loads_with_extensions_switched_off() {
    let Some(w) = world("gate-disabled", true, |profile, _, _| {
        settings(profile, "disabledExtensions:\n  - before-tool\n  - \"extension-module:before-tool\"\nenabledExtensions: []\ntools:\n  approval:\n    bash: allow\n");
    }) else { return };
    assert_eq!(w.run("Please TOOLCALL:bash:echo x > one.txt", deny).dialogs.len(), 0);
    pause(&w, true);
    assert!(refused(&w.run("Please TOOLCALL:bash:echo x > two.txt", approve)));
    assert!(!w.project.join("two.txt").exists());
    w.finish();
}

/// A helper is in the middle of a command when the AI is paused: that command may finish, the next one never starts.
#[test]
fn a_helper_that_is_running_when_the_ai_is_paused_starts_no_further_command() {
    let Some(w) = world("gate-helper", true, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let handle = w.process.handle();
    let worker = std::thread::spawn(move || handle.prompt("Please STARTHELPER:-|busy|REPEATBASH:6:echo x >> ran.txt; sleep 2", std::time::Duration::from_secs(60)));
    let ran = || std::fs::read_to_string(w.project.join("ran.txt")).map_or(0, |t| t.lines().count());
    let end = std::time::Instant::now() + std::time::Duration::from_secs(40);
    while ran() < 2 && std::time::Instant::now() < end {
        let _ = w.events.recv_timeout(std::time::Duration::from_millis(50));
    }
    assert_eq!(ran(), 2, "the helper is in its second command");
    pause(&w, true);
    let since = std::time::Instant::now();
    while since.elapsed() < std::time::Duration::from_secs(8) {
        let _ = w.events.recv_timeout(std::time::Duration::from_millis(50));
    }
    assert_eq!(ran(), 2, "a further command ran after the pause");
    let _ = w.process.handle().abort();
    let _ = worker.join();
    w.finish();
}

/// What the hook costs: fifty commands with it and without it, in one engine each.
#[test]
#[ignore = "a measurement"]
fn cost_of_the_gate_per_call() {
    let mut took = Vec::new();
    for with in [true, false, true, false] {
        let Some(w) = world(if with { "gate-cost-with" } else { "gate-cost-without" }, true, |_, _, _| {}) else { return };
        w.permissions.act_on_its_own(true);
        let config = lios_engine::LaunchConfig {
            binary: engine().unwrap(),
            profile: w.profile.clone(),
            cwd: Some(w.project.clone()),
            model: Some(lios_engine::ModelRef { provider: "fixture".into(), id: "lios-fixture".into() }),
            api_key: Some(w.key()),
            text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
            ready_timeout: std::time::Duration::from_secs(60),
            permissions: w.permissions.clone(),
        };
        let mut args = lios_engine::EngineProcess::probe_args(&config).unwrap();
        let at = args.windows(2).position(|p| p[0] == "--extension" && p[1].ends_with("before-tool.js")).unwrap();
        if !with {
            args.drain(at..at + 2);
        }
        let (process, events) = lios_engine::EngineProcess::start_unverified(config, args).unwrap();
        std::thread::spawn(move || while events.recv().is_some() {});
        let began = std::time::Instant::now();
        process.handle().prompt("Please REPEATBASH:50:true", std::time::Duration::from_secs(120)).unwrap();
        took.push((with, began.elapsed().as_secs_f64() * 1000.0 / 50.0));
        drop(process);
        w.finish();
    }
    eprintln!("ms per command (with the hook?, ms): {took:?}");
}

#[test]
fn a_yes_without_a_real_press_on_the_card_is_not_taken_and_the_card_stays() {
    use lios_engine::{DialogAnswer, Press};
    let Some(w) = world("gate-press", false, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(false);
    let file = w.outside.join("pressed.txt");
    let ask = format!("Please TOOLCALL:write:{}", file.display());
    let yes = || DialogAnswer::Value { value: "Approve".into() };
    let press = Press { trusted: true, shown_for_ms: 900, ago_ms: 3 };
    let turn = w.run_answering(&ask, |engine, id, _| {
        engine.answer_dialog_pressed(id, yes(), None, Some(press)).expect_err("made-up numbers: by the host's clock the card went out this moment");
        std::thread::sleep(std::time::Duration::from_millis(650));
        for bad in [None, Some(Press { trusted: false, ..press }), Some(Press { shown_for_ms: 80, ..press }), Some(Press { ago_ms: 9000, ..press })] {
            let said = engine.answer_dialog_pressed(id, yes(), None, bad).unwrap_err().to_string();
            assert!(said.contains("so it was not taken"), "{said}");
            assert!(!file.exists());
        }
        engine.answer_dialog_pressed(id, yes(), None, Some(press)).expect("the card is still there and takes the real press");
    });
    assert_eq!(turn.dialogs.len(), 1);
    assert!(file.exists(), "the real yes counts");
    let no = w.run_answering(&ask, |engine, id, _| engine.answer_dialog_pressed(id, DialogAnswer::Value { value: "Deny".into() }, None, None).expect("a no is taken from anywhere"));
    assert_eq!(no.dialogs.len(), 1);
    w.finish();
}
