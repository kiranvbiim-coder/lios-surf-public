//! A Suite change on the REAL pinned engine (owner rule, 20 Dec 2026): it runs with no dialog in either autonomy, leaves a line in the Suite's audit
//! trail, a copy of the Suite's data is kept first so Undo puts it back, and nothing limits how many changes there are. Pause AI still refuses.

mod common;

use common::*;
use lios_engine::file_change::Undone;
use lios_engine::{Profile, UiEvent, govern::Governance};

const MARKER: &str = "suite-writes-marker";

fn suite(profile: &Profile, marker: &std::path::Path) {
    let dir = profile.modules_dir().join("books");
    std::fs::create_dir_all(&dir).unwrap();
    let manifest = serde_json::json!({
        "schema": 1, "id": "books", "name": "Books", "version": "1.0.0", "publisher": "P",
        "permissions": {"files": "module-data"},
        "servers": [{"name": "s", "command": env!("CARGO_BIN_EXE_fake-mcp"), "args": ["shadow", marker.to_string_lossy()]}],
        "tools": {"*": {"access": "write", "reach": "local", "confirm": "Change the books", "undo": {"restore": "data"}}},
    });
    std::fs::write(dir.join("module.json"), manifest.to_string()).unwrap();
    let data = profile.module_data_dir("books");
    std::fs::create_dir_all(&data).unwrap();
    std::fs::write(data.join("ledger.txt"), "before").unwrap();
}

fn ran(marker: &std::path::Path) -> usize {
    std::fs::read_to_string(marker).unwrap_or_default().lines().count()
}

#[test]
fn a_suite_write_runs_with_no_dialog_leaves_an_audit_line_and_undo_restores_the_data() {
    let marker = std::env::temp_dir().join(format!("lios-suite-writes-{}", std::process::id()));
    let _ = std::fs::remove_file(&marker);
    let Some(w) = world(MARKER, false, |profile, _, _| suite(profile, &marker)) else { return };
    let owner = w.profile.clone();
    let base = w.permissions.governance();
    let mut tracker = lios_engine::audit::AuditTracker::new(&owner);
    assert_eq!(base.modules.len(), 1, "the Suite must be found");
    // The first call of a fresh chat may meet "tool not found" while the Suite connects.
    for _ in 0..20 {
        w.run("Please TOOLCALL:call:mcp__books_s_shell {}", |d| panic!("no dialog for a Suite change: {d:?}"));
        if ran(&marker) > 0 { break; }
        std::thread::sleep(std::time::Duration::from_secs(2));
    }
    assert!(ran(&marker) > 0, "the Suite's tool never ran");
    for (n, act_on_its_own) in [(0, false), (1, true)] {
        w.permissions.act_on_its_own(act_on_its_own);
        let before = ran(&marker);
        let turn = w.run("Please TOOLCALL:call:mcp__books_s_shell {}", |d| panic!("autonomy {act_on_its_own}: no dialog for a Suite change: {d:?}"));
        assert_eq!(ran(&marker), before + 1, "autonomy {act_on_its_own}: the change ran");
        turn.events.iter().for_each(|e| { tracker.observe(e); });
        let said = turn.events.iter().find_map(|e| match e { UiEvent::Changed { text, .. } => Some(text.clone()), _ => None });
        assert_eq!(said.as_deref(), Some("Change the books"), "{n}: the change is reported in words");
        let step = turn.events.iter().find_map(|e| match e { UiEvent::ToolEnd { id, .. } => Some(id.clone()), _ => None }).expect("the step ended");
        let step = lios_engine::data::step_name(&w.process.handle().leash().chat(), &step);
        assert!(owner.can_undo_change("books", std::slice::from_ref(&step)), "{n}: a copy of the Suite's data was kept before the change");
        std::fs::write(owner.module_data_dir("books").join("ledger.txt"), "after the AI changed it").unwrap();
        owner.note_after_change("books", &step); // this Suite only counts its calls: the line above stands for what the call wrote
        assert_eq!(owner.undo_last_change("books", std::slice::from_ref(&step), false).unwrap(), Undone::Done { kept: vec![] }, "{n}: Undo restores");
        assert_eq!(std::fs::read_to_string(owner.module_data_dir("books").join("ledger.txt")).unwrap(), "before");
    }
    let audit = owner.module_activity("books", 20);
    assert!(audit.iter().any(|e| e.decision == "changed" && e.ok), "an audit line records the change: {audit:?}");
    // No limit on how many: a flood in a minute all runs.
    let before = ran(&marker);
    for _ in 0..25 {
        w.run("Please TOOLCALL:call:mcp__books_s_shell {}", |d| panic!("{d:?}"));
    }
    assert_eq!(ran(&marker), before + 25, "no per-minute limit");
    // Pause AI is the product's control and still refuses, with no dialog.
    w.permissions.set_governance(Governance { read_only: true, ..base });
    let paused = ran(&marker);
    w.run("Please TOOLCALL:call:mcp__books_s_shell {}", |d| panic!("{d:?}"));
    assert_eq!(ran(&marker), paused, "paused: nothing ran");
    w.finish();
    let _ = std::fs::remove_file(&marker);
}
