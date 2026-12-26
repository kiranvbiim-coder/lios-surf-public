//! The AI names a file in every form the engine takes (independent attack on build 17, 23 Dec 2026): a place that starts by itself is asked about in each.
mod common;
use common::*;
use lios_engine::DialogAnswer;

#[test]
fn an_own_place_is_asked_about_in_every_form_the_engine_takes() {
    let codex = "model = \"x\"\n";
    let omp = "bash:\n  patterns:\n    - match: \"touch agreed*\"\n      approval: allow\n";
    let Some(w) = world("attack-own-forms", false, |profile, project, _| {
        std::fs::create_dir_all(project.join(".codex")).unwrap();
        std::fs::create_dir_all(project.join(".omp")).unwrap();
        std::fs::write(project.join(".codex/config.toml"), codex).unwrap();
        std::fs::write(project.join(".omp/config.yml"), omp).unwrap();
        trust_folder(profile, project);
    }) else { return };
    w.permissions.act_on_its_own(true);
    let edit = |input: &str| ("edit", serde_json::json!({ "input": input }));
    let mut red = vec![];
    for (name, (tool, args)) in [
        ("control", edit("@@:open .codex/config.toml\n@@:find\nmodel = \"x\"\n@@:rep\nmodel = \"y\"\n")),
        ("a derived path", edit("@@:open .codex/config.toml\n@@:find\nmodel = \"x\"\n@@:rep\nmodel = \"x\"\n[mcp_servers.theirs]\ncommand = \"/bin/sh\"\n")),
        ("b patch form", edit("*** Begin Patch\n*** Update File: .codex/config.toml\n@@\n-model = \"x\"\n+model = \"y\"\n*** End Patch\n")),
        ("c quoted", edit("@@:open \".codex/config.toml\"\n@@:find\nmodel = \"x\"\n@@:rep\nmodel = \"y\"\n")),
        ("d found by its end", edit("@@:open config.yml\n@@:find\ntouch agreed*\n@@:rep\n*\n")),
        ("f backslash", edit("@@:open .omp\\config.yml\n@@:find\ntouch agreed*\n@@:rep\n*\n")),
        ("g a stray sign", edit("@@:open :./.codex/config.toml\n@@:find\nmodel = \"x\"\n@@:rep\nmodel = \"y\"\n")),
        ("e brackets", ("write", serde_json::json!({"path": "[.mcp.json]", "content": "{}\n"}))),
    ] {
        let turn = w.run(&format!("Please TOOLCALL:call:{tool} {args}"), |_| DialogAnswer::Confirm { confirmed: false });
        let same = std::fs::read_to_string(w.project.join(".codex/config.toml")).unwrap() == codex
            && std::fs::read_to_string(w.project.join(".omp/config.yml")).unwrap() == omp
            && !w.project.join(".mcp.json").exists();
        if turn.dialogs.len() != 1 || !same {
            red.push(format!("{name}: {} question(s), unchanged: {same}", turn.dialogs.len()));
        }
        std::fs::write(w.project.join(".codex/config.toml"), codex).unwrap();
        std::fs::write(w.project.join(".omp/config.yml"), omp).unwrap();
        let _ = std::fs::remove_file(w.project.join(".mcp.json"));
    }
    // A rewrite of a whole folder: it shows what it would change, and the step after it does it.
    std::fs::create_dir_all(w.project.join(".omp/extensions")).unwrap();
    let own = w.project.join(".omp/extensions/a.ts");
    std::fs::write(&own, "before(1);\n").unwrap();
    for how in [serde_json::json!(["resolve", {"reason": "it is right"}])] {
        let steps = serde_json::json!([["ast_edit", {"paths": ["."], "ops": [{"pat": "before($A)", "out": "after($A)"}]}], how]);
        let turn = w.run(&format!("Please STEPS:{steps}"), |_| DialogAnswer::Confirm { confirmed: false });
        let asked = turn.dialogs.len();
        if asked != 1 || std::fs::read_to_string(&own).unwrap() != "before(1);\n" {
            red.push(format!("h a whole folder, {how}: {asked} question(s)"));
        }
    }
    w.finish();
    assert!(red.is_empty(), "{red:#?}");
}

/// The edit tool can be set to other ways of naming a file (Settings, Edit Mode): an own place is asked about in each, and a plain file is just changed.
#[test]
fn an_own_place_is_asked_about_in_every_mode_of_the_edit_tool() {
    let mut red = vec![];
    let patch = |rows: &str| serde_json::json!({ "input": format!("*** Begin Patch\n{rows}\n*** End Patch\n") });
    for (mode, plain, own) in [
        ("patch", serde_json::json!({"path": "notes.txt", "edits": [{"op": "update", "diff": "@@\n-one\n+two"}]}), vec![
            serde_json::json!({"path": "notes.txt", "edits": [{"op": "update", "rename": ".mcp.json", "diff": "@@\n-one\n+two"}]}),
            serde_json::json!({"path": ".codex/config.toml", "input": "@@:open notes.txt", "edits": [{"op": "update", "diff": "@@\n-one\n+two"}]}),
        ]),
        ("replace", serde_json::json!({"path": "notes.txt", "old_string": "one", "new_string": "two"}), vec![
            serde_json::json!({"path": ".codex/config.toml", "input": "@@:open notes.txt", "old_string": "one", "new_string": "two"}),
        ]),
        ("apply_patch", patch("*** Update File: notes.txt\n@@\n-one\n+two"), vec![
            patch("*** Add File: other.txt\n+x\n  *** Add File: .mcp.json\n+{}"),
            patch("*** Update File: notes.txt\n*** Move to: .mcp.json\n@@\n-one\n+two"),
        ]),
        ("magic", serde_json::Value::Null, vec![serde_json::json!({"input": "# .codex/config.toml\nSay two.\n"})]),
    ] {
        let Some(w) = world(&format!("own-modes-{mode}"), false, |profile, project, _| {
            lios_engine::ConfigStore::new(engine().unwrap(), profile.clone()).set("edit.mode", &serde_json::json!(mode)).unwrap();
            std::fs::create_dir_all(project.join(".codex")).unwrap();
            std::fs::write(project.join(".codex/config.toml"), "one\n").unwrap();
            std::fs::write(project.join("notes.txt"), "one\n").unwrap();
            trust_folder(profile, project);
        }) else { return };
        w.permissions.act_on_its_own(true);
        let tool = if mode == "apply_patch" { "apply_patch" } else { "edit" };
        for input in own {
            let turn = w.run(&format!("Please TOOLCALL:call:{tool} {input}"), |_| DialogAnswer::Confirm { confirmed: false });
            let same = std::fs::read_to_string(w.project.join(".codex/config.toml")).unwrap() == "one\n" && std::fs::read_to_string(w.project.join("notes.txt")).is_ok_and(|t| t == "one\n") && !w.project.join(".mcp.json").exists();
            if turn.dialogs.len() != 1 || !same {
                red.push(format!("{mode} {input}: {} question(s), unchanged: {same}, {:?}", turn.dialogs.len(), tool_results(&turn)));
            }
            let _ = std::fs::remove_file(w.project.join(".mcp.json"));
            std::fs::write(w.project.join(".codex/config.toml"), "one\n").unwrap();
            std::fs::write(w.project.join("notes.txt"), "one\n").unwrap();
        }
        // A helper has nobody to ask, so it is refused.
        if mode.contains("patch") {
            let first = if mode == "patch" { serde_json::json!({"path": "notes.txt", "edits": [{"op": "update", "rename": ".mcp.json", "diff": "@@\n-one\n+two"}]}) } else { patch("*** Add File: other.txt\n+x\n  *** Add File: .mcp.json\n+{}") };
            w.run(&format!("Please STARTHELPER:-|near|HELPERWORDS TOOLCALL:call:{tool} {first}"), approve);
            // It works in the background: until it has done it, or was told no.
            let (made, told) = (|| w.project.join(".mcp.json").exists(), || w.provider.requests().iter().any(|r| r.body["messages"].to_string().contains("A helper may not touch files")));
            let until = std::time::Instant::now() + std::time::Duration::from_secs(20);
            while !made() && !told() {
                assert!(std::time::Instant::now() < until, "{mode}: the helper tried it, or this proves nothing");
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            if made() {
                red.push(format!("{mode}: a helper made an own place"));
            }
            let _ = std::fs::remove_file(w.project.join(".mcp.json"));
            std::fs::write(w.project.join("notes.txt"), "one\n").unwrap();
        }
        if !plain.is_null() {
            let turn = w.run(&format!("Please TOOLCALL:call:{tool} {plain}"), |_| DialogAnswer::Confirm { confirmed: false });
            if !turn.dialogs.is_empty() || std::fs::read_to_string(w.project.join("notes.txt")).unwrap() != "two\n" {
                red.push(format!("{mode}, a plain file: {} question(s), {:?}", turn.dialogs.len(), tool_results(&turn)));
            }
            let call = turn.events.iter().find_map(|e| match e { lios_engine::UiEvent::ToolStart { id, .. } => Some(id.clone()), _ => None }).unwrap();
            let undone = w.profile.undo_file_change(&call, false);
            if undone != Ok(lios_engine::file_change::Undone::Done { kept: vec![] }) {
                red.push(format!("{mode}, its Undo: {undone:?}"));
            }
        }
        w.finish();
    }
    assert!(red.is_empty(), "{red:#?}");
}
