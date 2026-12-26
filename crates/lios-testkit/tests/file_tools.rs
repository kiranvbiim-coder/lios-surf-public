//! The engine's `edit` and `write` on the REAL pinned engine with a scripted model: refused (plain words, no card) while read-only, paused or
//! the product licence has ended; otherwise the mode decides, as in omp. The card is the engine's own prompt, every change can be
//! undone, and a copy that cannot be made never stops or delays a change.

mod common;

use common::*;
use lios_engine::file_change::Undone;
use lios_engine::{Dialog, DialogAnswer, ModelRef, PermissionMode, UiEvent, govern::Governance};

const MODEL_TEXT: &str = "written by the scripted model\n";

fn decisions(turn: &Turn) -> Vec<String> {
    turn.events.iter().filter_map(|e| match e { UiEvent::Decision { text, .. } => Some(text.clone()), _ => None }).collect()
}

fn card_of(turn: &Turn) -> (String, bool, Option<String>) {
    let Dialog::Approval { card, detail, tool_call_id, .. } = turn.dialogs.first().expect("a card must be shown") else { panic!("{:?}", turn.dialogs) };
    (detail.clone(), card.as_ref().is_some_and(|c| c.undoable), tool_call_id.clone())
}

#[test]
fn edit_and_write_are_refused_in_plain_words_with_no_card_when_read_only_paused_or_the_licence_has_lapsed() {
    let Some(w) = world("refuse", false, |_, _, _| {}) else { return };
    std::fs::write(w.project.join("doc.txt"), MODEL_TEXT).unwrap();
    let base = w.permissions.governance();
    type Set = Box<dyn Fn(&World)>;
    let states: Vec<(&str, Set)> = vec![
        ("read-only", Box::new(|w: &World| w.permissions.set(PermissionMode::Plan))),
        ("paused", Box::new({ let base = base.clone(); move |w: &World| w.permissions.set_governance(Governance { read_only: true, ..base.clone() }) })),
        ("product licence lapsed", Box::new({ let base = base.clone(); move |w: &World| w.permissions.set_governance(Governance { product_lapsed: true, ..base.clone() }) })),
    ];
    for (name, set) in &states {
        set(&w);
        let wrote = w.run("Please TOOLCALL:write:new.txt", |d| panic!("{name}: no card for a refused change: {d:?}"));
        let edited = w.run("Please TOOLCALL:edit:doc.txt", |d| panic!("{name}: no card for a refused change: {d:?}"));
        assert!(!w.project.join("new.txt").exists(), "{name}: the write must not happen");
        assert_eq!(std::fs::read_to_string(w.project.join("doc.txt")).unwrap(), MODEL_TEXT, "{name}: the file must be unchanged");
        for turn in [&wrote, &edited] {
            let said = decisions(turn);
            assert_eq!(said.len(), 1, "{name}: the refusal is reported once: {said:?}");
            let lower = said[0].to_lowercase();
            assert!(lower.contains("nothing was changed") && !lower.contains("tool") && !lower.contains("/"), "{name}: plain words: {}", said[0]);
        }
        // Back to normal: the same change goes through, so the refusal above was the state and not a broken tool.
        w.permissions.set(PermissionMode::Auto);
        w.permissions.set_governance(base.clone());
        w.permissions.act_on_its_own(true);
        w.run("Please TOOLCALL:write:new.txt", |d| panic!("acting on its own asks nothing: {d:?}"));
        assert!(w.project.join("new.txt").exists(), "{name}: control: the write works once the state is lifted");
        std::fs::remove_file(w.project.join("new.txt")).unwrap();
    }
    w.finish();
}

#[test]
fn the_card_is_the_engines_own_prompt_and_every_approved_change_can_be_undone() {
    let Some(w) = world("undo", false, |_, _, _| {}) else { return };
    w.permissions.set(PermissionMode::AskAll);

    // A new file: the card, then Undo deletes it.
    let turn = w.run("Please TOOLCALL:write:created.txt", approve);
    let (text, undoable, call) = card_of(&turn);
    assert_eq!(text.trim_end(), format!("Allow tool: write\nPath: created.txt\nContent:\n{MODEL_TEXT}").trim_end());
    assert!(undoable);
    assert_eq!(std::fs::read_to_string(w.project.join("created.txt")).unwrap(), MODEL_TEXT);
    let call = call.unwrap();
    assert!(w.profile.can_undo_file_change(&call));
    assert_eq!(w.profile.undo_file_change(&call, false), Ok(Undone::Done { kept: vec![] }));
    assert!(!w.project.join("created.txt").exists(), "Undo deletes a file the change created");
    assert_eq!(w.profile.undo_file_change(&call, false), Ok(Undone::Nothing), "and it is only undone once");

    // Overwriting: the old bytes come back exactly.
    let old: &[u8] = b"old\r\nno newline at the end";
    std::fs::write(w.project.join("doc.txt"), old).unwrap();
    let turn = w.run("Please TOOLCALL:write:doc.txt", approve);
    let (_, _, call) = card_of(&turn);
    // (the engine keeps the file's own line endings, so the new text arrives with its CRLF)
    assert_eq!(std::fs::read_to_string(w.project.join("doc.txt")).unwrap().replace("\r\n", "\n"), MODEL_TEXT);
    assert_eq!(w.profile.undo_file_change(&call.unwrap(), false), Ok(Undone::Done { kept: vec![] }));
    assert_eq!(std::fs::read(w.project.join("doc.txt")).unwrap(), old, "the previous bytes, exactly");

    // An edit: the engine's prompt names the file (the change itself is in the step above the card), Undo puts the file back.
    let before = format!("{MODEL_TEXT}line two\n");
    std::fs::write(w.project.join("doc.txt"), &before).unwrap();
    let turn = w.run("Please TOOLCALL:edit:doc.txt", approve);
    let (text, undoable, call) = card_of(&turn);
    assert_eq!(text, "Allow tool: edit\nFile: doc.txt");
    assert!(undoable);
    assert_eq!(std::fs::read_to_string(w.project.join("doc.txt")).unwrap(), format!("changed by the scripted model\nline two\n"));
    assert_eq!(w.profile.undo_file_change(&call.unwrap(), false), Ok(Undone::Done { kept: vec![] }));
    assert_eq!(std::fs::read_to_string(w.project.join("doc.txt")).unwrap(), before);

    // Acting on its own (no card): the step itself is the only thing that tells of the change (the engine says it once), and it can be undone.
    w.permissions.act_on_its_own(true);
    std::fs::write(w.project.join("doc.txt"), "mine").unwrap();
    let turn = w.run("Please TOOLCALL:write:doc.txt", |d| panic!("no card in free mode: {d:?}"));
    assert!(!turn.events.iter().any(|e| matches!(e, UiEvent::Changed { .. })), "{:?}", turn.events);
    let call = turn.events.iter().find_map(|e| match e { UiEvent::ToolStart { id, name, .. } if name == "write" => Some(id.clone()), _ => None }).unwrap();
    assert_eq!(w.profile.undo_file_change(&call, false), Ok(Undone::Done { kept: vec![] }));
    assert_eq!(std::fs::read_to_string(w.project.join("doc.txt")).unwrap(), "mine");
    w.finish();
}

/// "Approve <tool> for this session" is kept by the host, not by the engine, so the product's own stops and Undo still see every later call.
#[test]
fn a_yes_for_the_session_covers_later_calls_of_that_tool_but_never_a_paused_or_lapsed_one_and_ends_with_the_chat() {
    let Some(w) = world("session", true, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(false);
    let session = |tool: &'static str| move |_: &Dialog| DialogAnswer::Value { value: format!("Approve {tool} for this session") };
    for (tool, first, second, third) in [
        ("write", "TOOLCALL:write:one.txt", "TOOLCALL:write:two.txt", "TOOLCALL:write:three.txt"),
        ("bash", "TOOLCALL:bash:echo a > a.txt", "TOOLCALL:bash:echo b > b.txt", "TOOLCALL:bash:echo c > c.txt"),
    ] {
        let file = |call: &str| w.project.join(call.rsplit([':', ' ']).next().unwrap());
        let turn = w.run(&format!("Please {first}"), session(tool));
        assert_eq!(turn.dialogs.len(), 1, "{tool}");
        assert!(file(first).exists(), "{tool}: the yes approves this call");
        let turn = w.run(&format!("Please {second}"), |d| panic!("{tool} was approved for the session: {d:?}"));
        assert!(file(second).exists(), "{tool}: and the next one, without a card");
        if tool == "write" {
            let call = turn.events.iter().find_map(|e| match e { UiEvent::ToolStart { id, .. } => Some(id.clone()), _ => None }).unwrap();
            assert!(w.profile.can_undo_file_change(&call), "Undo stays");
        }
        let base = w.permissions.governance();
        for stop in [Governance { read_only: true, ..base.clone() }, Governance { product_lapsed: true, ..base.clone() }] {
            w.permissions.set_governance(stop);
            w.run(&format!("Please {third}"), |d| panic!("{tool}: refused without a card: {d:?}"));
            assert!(!file(third).exists(), "{tool}: a session yes never outranks Pause AI or an ended licence");
        }
        w.permissions.set_governance(base);
    }
    // Another chat starts with no yes.
    w.process.handle().open_session(&w.profile.sessions_dir(), Some(&ModelRef { provider: "fixture".into(), id: "lios-fixture".into() }), None).unwrap();
    let turn = w.run("Please TOOLCALL:write:four.txt", approve);
    assert_eq!(turn.dialogs.len(), 1, "a new chat asks again");
    w.finish();
}

/// Pause AI pressed while the card is open: the yes becomes a No, for a command as for a file.
#[test]
fn a_yes_given_after_pause_runs_nothing() {
    let Some(w) = world("latepause", true, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(false);
    let base = w.permissions.governance();
    for (call, name) in [("TOOLCALL:bash:echo x > late.txt", "late.txt"), ("TOOLCALL:write:late2.txt", "late2.txt")] {
        w.run(&format!("Please {call}"), |_| {
            w.permissions.set_governance(Governance { read_only: true, ..base.clone() });
            DialogAnswer::Value { value: "Approve".into() }
        });
        assert!(!w.project.join(name).exists(), "{call}");
        w.permissions.set_governance(base.clone());
    }
    w.finish();
}

#[test]
fn a_copy_that_cannot_be_made_never_stops_a_change_and_the_change_is_still_reported() {
    let Some(w) = world("nocopy", false, |_, _, _| {}) else { return };
    // The place the copies are kept cannot be used (a file stands where the folder should be).
    std::fs::write(w.profile.root().join("file-undo"), "in the way").unwrap();
    for act_on_its_own in [true, false] {
        w.permissions.act_on_its_own(act_on_its_own);
        let name = format!("nocopy-{act_on_its_own}.txt");
        let turn = w.run(&format!("Please TOOLCALL:write:{name}"), approve);
        assert_eq!(turn.dialogs.len(), usize::from(!act_on_its_own), "{act_on_its_own}: asked only when asking before changes");
        assert!(w.project.join(&name).exists(), "{act_on_its_own}: the change went through");
        let call = turn.events.iter().find_map(|e| match e { UiEvent::ToolStart { id, name, .. } if name == "write" => Some(id.clone()), _ => None }).unwrap();
        assert!(!w.profile.can_undo_file_change(&call), "{act_on_its_own}: no copy, so no Undo");
        let said = turn.events.iter().filter(|e| matches!(e, UiEvent::Notice { message } if message.contains(&name) && message.contains("cannot be undone"))).count();
        assert_eq!(said, 1, "{act_on_its_own}: and the person is told, in every mode");
    }
    w.finish();
}

/// Independent attack on build 17, 23 Dec 2026.
#[test]
fn undo_never_says_done_when_the_old_text_is_not_back() {
    let Some(w) = world("undo-other-name", false, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    std::fs::create_dir_all(w.project.join("deep")).unwrap();
    let (deep, top) = (w.project.join("deep/doc.txt"), w.project.join("top.txt"));
    let mut red = vec![];
    for (file, step) in [
        (&deep, "TOOLCALL:edit:doc.txt".to_owned()),
        (&top, format!("TOOLCALL:call:write {}", serde_json::json!({"path": "[top.txt#AB12]", "content": "new\n"}))),
    ] {
        std::fs::write(file, MODEL_TEXT).unwrap();
        let turn = w.run(&format!("Please {step}"), approve);
        assert_ne!(std::fs::read_to_string(file).unwrap(), MODEL_TEXT, "the engine changed it, or this proves nothing");
        let call = turn.events.iter().find_map(|e| match e { UiEvent::ToolStart { id, .. } => Some(id.clone()), _ => None }).unwrap();
        let said = w.profile.undo_file_change(&call, false);
        if matches!(said, Ok(Undone::Done { .. })) && std::fs::read_to_string(file).unwrap() != MODEL_TEXT {
            red.push(step);
        }
    }
    // Two files in one step, the second by a name with a stray sign: both come back.
    let (a, b) = (w.project.join("a.txt"), w.project.join("deep/b.txt"));
    std::fs::write(&a, "one\n").unwrap();
    std::fs::write(&b, "one\n").unwrap();
    let both = "@@:open a.txt\n@@:find\none\n@@:rep\ntwo\n@@:open :./deep/b.txt\n@@:find\none\n@@:rep\ntwo\n";
    let turn = w.run(&format!("Please TOOLCALL:call:edit {}", serde_json::json!({ "input": both })), approve);
    assert_eq!((std::fs::read_to_string(&a).unwrap(), std::fs::read_to_string(&b).unwrap()), ("two\n".into(), "two\n".into()), "{:?}", turn.events);
    let call = turn.events.iter().find_map(|e| match e { UiEvent::ToolStart { id, .. } => Some(id.clone()), _ => None }).unwrap();
    assert!(matches!(w.profile.undo_file_change(&call, false), Ok(Undone::Done { .. })));
    assert_eq!((std::fs::read_to_string(&a).unwrap(), std::fs::read_to_string(&b).unwrap()), ("one\n".into(), "one\n".into()));
    w.finish();
    assert!(red.is_empty(), "Undo said done and the old text is gone: {red:?}");
}

fn call_of(turn: &Turn) -> String {
    turn.events.iter().find_map(|e| match e { UiEvent::ToolStart { id, .. } => Some(id.clone()), _ => None }).unwrap()
}

#[test]
fn a_line_that_looks_like_a_file_name_asks_nothing_and_keeps_its_undo() {
    let Some(w) = world("line-no-name", false, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let doc = w.project.join("doc.txt");
    let mut red = vec![];
    for line in ["*** Update File: .codex/config.toml", "[.mcp.json#1A2B]", "[http://x#1A2B]"] {
        std::fs::write(&doc, "one\n").unwrap();
        let input = format!("@@:open doc.txt\n@@:find\none\n@@:rep\n{line}\n");
        let turn = w.run(&format!("Please TOOLCALL:call:edit {}", serde_json::json!({ "input": input })), |_| DialogAnswer::Confirm { confirmed: true });
        assert_eq!(std::fs::read_to_string(&doc).unwrap(), format!("{line}\n"), "{:?}", tool_results(&turn));
        let undone = w.profile.undo_file_change(&call_of(&turn), false);
        if !turn.dialogs.is_empty() || undone != Ok(Undone::Done { kept: vec![] }) || std::fs::read_to_string(&doc).unwrap() != "one\n" {
            red.push(format!("{line}: {} question(s), {undone:?}", turn.dialogs.len()));
        }
    }
    w.finish();
    assert!(red.is_empty(), "{red:#?}");
}

#[test]
fn an_edit_that_names_no_file_goes_back_to_the_ai_with_the_reason() {
    let Some(w) = world("no-name", false, |_, _, _| {}) else { return };
    for own in [true, false] {
        w.permissions.act_on_its_own(own);
        let input = serde_json::json!({ "input": "@@:find\none\n@@:rep\ntwo\n" });
        let turn = w.run(&format!("Please TOOLCALL:call:edit {input}"), |_| DialogAnswer::Confirm { confirmed: false });
        let said = tool_results(&turn);
        assert!(turn.dialogs.is_empty(), "{own}: {:?}", turn.dialogs);
        assert!(said.iter().any(|(_, error, text)| *error && text.contains("does not say which file")), "{own}: {said:?}");
    }
    w.finish();
}

/// Two files of one name, one of them too large for a copy and left out by Git: the engine takes the other, and that one has its Undo.
#[test]
fn a_file_too_large_to_copy_does_not_cost_its_namesake_the_undo() {
    let Some(w) = world("namesake", false, |_, project, _| {
        for folder in ["a", "b", ".git"] {
            std::fs::create_dir_all(project.join(folder)).unwrap();
        }
        std::fs::write(project.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        std::fs::write(project.join(".gitignore"), "/b/\n").unwrap();
        std::fs::write(project.join("a/plan.txt"), MODEL_TEXT).unwrap();
        std::fs::File::create(project.join("b/plan.txt")).unwrap().set_len(65 * 1024 * 1024).unwrap();
    }) else { return };
    w.permissions.act_on_its_own(true);
    let turn = w.run("Please TOOLCALL:edit:plan.txt", |d| panic!("{d:?}"));
    let file = w.project.join("a/plan.txt");
    assert_ne!(std::fs::read_to_string(&file).unwrap(), MODEL_TEXT, "the engine changed it, or this proves nothing: {:?}", tool_results(&turn));
    assert_eq!(w.profile.undo_file_change(&call_of(&turn), false), Ok(Undone::Done { kept: vec![] }));
    assert_eq!(std::fs::read_to_string(&file).unwrap(), MODEL_TEXT);
    assert!(!turn.events.iter().any(|e| matches!(e, UiEvent::Notice { message } if message.contains("cannot be undone"))));
    w.finish();
}
