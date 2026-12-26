//! Records the logs in `tests/replay/` from the REAL pinned engine and the scripted model (never a real model). Each test does nothing unless
//! `LIOS_RECORD_FRAMES` names the file `tests/replay/<its id>.jsonl`, so a plain `cargo test` only compiles it. Run them one at a time with
//! `sh scripts/replay/record.sh [id ...]` (the engine writes the masked frames, see `lios-engine/src/record.rs`).
//!
//! After each scenario the log is replayed and its window events are compared with the ones the live pump really sent in the same run
//! (their kinds, in order): that is what keeps the replay honest about what the pump does.

mod common;

use std::{path::PathBuf, time::Duration};

use common::*;
use lios_engine::{Dialog, DialogAnswer, UiEvent, replay};
use serde_json::{Value, json};

/// The file to record into when this scenario was asked for.
fn target(id: &str) -> Option<PathBuf> {
    let path = PathBuf::from(std::env::var_os("LIOS_RECORD_FRAMES")?);
    (path.file_name()?.to_string_lossy() == format!("{id}.jsonl")).then_some(path)
}

/// Collects events (answering dialogs with `answer`) until the engine has been quiet for `quiet`.
fn drain(w: &World, quiet: Duration, mut answer: impl FnMut(&Dialog) -> DialogAnswer) {
    let handle = w.process.handle();
    while let Ok(event) = w.events.recv_timeout(quiet) {
        w.log.borrow_mut().push(event.clone());
        if let UiEvent::Dialog { id, dialog } = event {
            handle.answer_dialog(&id, answer(&dialog)).unwrap();
        }
    }
}

/// The kinds in order (without what only the host makes from its own policy: `decision`, `changed`, `usageWarning`, `resync`), a run of the same streamed kind counted once (masking re-cuts a stream into other pieces; the order is what must agree).
/// `helpers` is left out: it is sent at most every so often by the clock, so where it falls between two steps differs from run to run.
fn kinds(events: impl Iterator<Item = Value>) -> Vec<String> {
    let mut out: Vec<String> = events.filter_map(|e| e.get("kind").and_then(Value::as_str).map(str::to_owned)).filter(|k| !matches!(k.as_str(), "ready" | "decision" | "changed" | "usageWarning" | "resync" | "helpers")).collect();
    out.dedup_by(|a, b| a == b && matches!(a.as_str(), "assistantDelta" | "thinkingDelta" | "toolDraft"));
    out
}

/// Shuts the engine down (which ends the pump and flushes the log), then checks the log against what the pump really sent.
fn finish(w: World, id: &str, path: &PathBuf) {
    let live: Vec<Value> = w.log.borrow().iter().map(|e| serde_json::to_value(e).unwrap()).collect();
    w.finish();
    std::thread::sleep(Duration::from_millis(500));
    let log = std::fs::read_to_string(path).expect("the pump wrote the log");
    assert!(log.lines().count() > 3, "{id}: the log is empty");
    let replayed = replay::replay(&log, std::path::Path::new("/replay/project")).unwrap();
    let replayed: Vec<Value> = replayed.iter().map(|t| t.line()["event"].clone()).collect();
    // The live list ends where the last prompt result was seen; the replay also holds what came after (a helper's wake-up turn) and `closed`.
    let (live_kinds, replay_kinds) = (kinds(live.into_iter()), kinds(replayed.into_iter()));
    let n = live_kinds.len().min(replay_kinds.len());
    assert_eq!(live_kinds[..n], replay_kinds[..n], "{id}: the replay made different window events than the live pump\nlive:   {live_kinds:?}\nreplay: {replay_kinds:?}");
    assert!(replay_kinds.len() >= live_kinds.len(), "{id}: the replay lost events\nlive:   {live_kinds:?}\nreplay: {replay_kinds:?}");
}

macro_rules! scenario {
    ($id:literal, $name:ident, $shell:expr, |$w:ident| $body:block) => {
        #[test]
        fn $name() {
            let Some(path) = target($id) else { return };
            let Some($w) = world($id, $shell, |_, project, _| {
                std::fs::write(project.join("notes.txt"), "alpha one\nbeta two\ngamma three\n").unwrap();
            }) else {
                return;
            };
            $body
            finish($w, $id, &path);
        }
    };
}

scenario!("streaming-reasoning", streaming_reasoning, false, |w| {
    w.run("THINK about what a bond is, then answer in one sentence", approve);
    drain(&w, Duration::from_secs(1), approve);
});

scenario!("block-order", block_order, false, |w| {
    w.run("BLOCKORDER please", approve);
    drain(&w, Duration::from_secs(1), approve);
    let mut order = Vec::new();
    for event in w.log.borrow().iter() {
        let block = match event {
            UiEvent::AssistantDelta { .. } => "text",
            UiEvent::ThinkingDelta { .. } => "thinking",
            UiEvent::ToolStart { .. } => "tool",
            _ => continue,
        };
        if order.last() != Some(&block) {
            order.push(block);
        }
    }
    assert_eq!(order, ["text", "tool", "text", "thinking", "text"]);
});

scenario!("bash-step", bash_step, true, |w| {
    w.run("Please TOOLCALL:bash:echo hello from the step && printf 'one\\ntwo\\n' && ls", approve);
    w.run("Please TOOLCALL:bash:ls /no/such/folder-here", approve);
    drain(&w, Duration::from_secs(1), approve);
});

scenario!("edit-with-diff", edit_with_diff, false, |w| {
    w.run("Please TOOLCALL:write:draft.txt", approve);
    w.run("Please TOOLCALL:edit:draft.txt", approve);
    drain(&w, Duration::from_secs(1), approve);
});

scenario!("write-long", write_long, false, |w| {
    w.run("Please TOOLCALL:writelong:reports/figures.txt", approve);
    w.run(r#"Please TOOLCALL:call:read {"path":"reports/figures.txt"}"#, approve);
    drain(&w, Duration::from_secs(1), approve);
});

scenario!("read-tools", read_tools, false, |w| {
    w.run(r#"Please TOOLCALL:call:read {"path":"notes.txt"}"#, approve);
    w.run(r#"Please TOOLCALL:call:grep {"pattern":"beta","path":"."}"#, approve);
    w.run(r#"Please TOOLCALL:call:glob {"pattern":"*.txt"}"#, approve);
    w.run(r#"Please TOOLCALL:call:read {"path":"/etc/hosts"}"#, approve);
    drain(&w, Duration::from_secs(1), approve);
});

scenario!("ask-form", ask_form, false, |w| {
    let html = r#"<form><fieldset><legend>Which size?</legend><label><input type="radio" name="size" value="small"> Small</label><label><input type="radio" name="size" value="large"> Large</label></fieldset></form>"#;
    w.run(&format!("Please TOOLCALL:call:ask {}", json!({"html": html})), |_| {
        let mut data = serde_json::Map::new();
        data.insert("size".into(), json!("large"));
        DialogAnswer::Data { data }
    });
    drain(&w, Duration::from_secs(1), approve);
});

scenario!("todo", todo, false, |w| {
    let call = |c: &str| format!("Please TOOLCALL:call:todo {c}");
    w.run(&call(r#"{"op":"init","list":[{"phase":"Rename","items":["write the new file","delete the old one"]}]}"#), approve);
    w.run(&call(r#"{"op":"done","task":"write the new file"}"#), approve);
    w.run(&call(r#"{"op":"done","task":"delete the old one"}"#), approve);
    drain(&w, Duration::from_secs(1), approve);
});

scenario!("helper-run", helper_run, false, |w| {
    w.run("Please STARTHELPER:-|counter|do the work", approve);
    drain(&w, Duration::from_secs(4), approve);
});

scenario!("big-reply", big_reply, false, |w| {
    w.run("Please BIGREPLY:12000", approve);
    drain(&w, Duration::from_secs(1), approve);
});

// ---- Engine notes: retries, compaction, extension requests, side questions, commands from the message box ----

/// Runs an engine command on its own thread while this one collects window events (answering dialogs), until the command has answered and the
/// engine has been quiet for `quiet`.
fn command_while_draining(w: &World, name: &str, params: Value, quiet: Duration) -> Result<Value, String> {
    let handle = w.process.handle();
    let worker = {
        let (handle, name) = (handle.clone(), name.to_owned());
        std::thread::spawn(move || handle.command(&name, params).map_err(|e| e.to_string()))
    };
    while !worker.is_finished() {
        while let Ok(event) = w.events.recv_timeout(Duration::from_millis(200)) {
            w.log.borrow_mut().push(event.clone());
            if let UiEvent::Dialog { id, dialog } = event {
                handle.answer_dialog(&id, approve(&dialog)).unwrap();
            }
        }
    }
    drain(w, quiet, approve);
    worker.join().unwrap()
}

/// One prompt whose turn may be silent for a long time (the engine waiting to retry): waits up to two minutes for any sign of life.
fn run_slow(w: &World, prompt: &str) {
    let handle = w.process.handle();
    let worker = std::thread::spawn({
        let (handle, prompt) = (handle.clone(), prompt.to_owned());
        move || handle.prompt(&prompt, Duration::from_secs(300))
    });
    loop {
        let event = w.events.recv_timeout(Duration::from_secs(120)).expect("the turn stalled");
        w.log.borrow_mut().push(event.clone());
        match event {
            UiEvent::Dialog { id, dialog } => handle.answer_dialog(&id, approve(&dialog)).unwrap(),
            UiEvent::PromptResult { .. } => break,
            _ => {}
        }
    }
    let _ = worker.join();
}

macro_rules! scenario_with {
    ($id:literal, $name:ident, $shell:expr, $window:expr, |$profile:ident, $project:ident| $prepare:block, |$w:ident| $body:block) => {
        #[test]
        fn $name() {
            let Some(path) = target($id) else { return };
            let Some($w) = world_with($id, $shell, $window, |$profile, $project, _| $prepare) else { return };
            $body
            finish($w, $id, &path);
        }
    };
}

scenario_with!("retry", retry, false, 200_000_000u32, |_p, _d| {}, |w| {
    run_slow(&w, "FLAKY:4 please say hello");
    drain(&w, Duration::from_secs(1), approve);
});

scenario_with!("retry-failed", retry_failed, false, 200_000_000u32, |profile, _d| {
    std::fs::write(profile.root().join("config/agent/config.yml"), "retry:\n  maxRetries: 2\n").unwrap();
}, |w| {
    run_slow(&w, "FLAKY:99 please say hello");
    drain(&w, Duration::from_secs(1), approve);
});

scenario_with!("retry-fallback", retry_fallback, false, 200_000_000u32, |profile, _d| {
    let models = profile.root().join("config/agent/models.yml");
    let text = std::fs::read_to_string(&models).unwrap();
    let second = text.split("      - id:").nth(1).map(|m| format!("      - id:{}", m.replace("lios-fixture", "lios-fallback").replace("\"fixture\"", "\"fallback model\""))).unwrap();
    std::fs::write(&models, format!("{}\n{second}", text.trim_end())).unwrap();
    std::fs::write(profile.root().join("config/agent/config.yml"), "retry:\n  maxRetries: 1\n  baseDelayMs: 500\n  fallbackChains:\n    fixture/lios-fixture:\n      - fixture/lios-fallback\n").unwrap();
}, |w| {
    run_slow(&w, "FAILMODEL:lios-fixture please say hello");
    drain(&w, Duration::from_secs(1), approve);
});

/// A chat long enough for the engine to find something to summarise: several turns of a few hundred words.
fn long_turns(w: &World, n: usize) {
    for i in 0..n {
        run_slow(w, &format!("turn {i}: {}", "tell me about bonds and stocks and rates ".repeat(60)));
    }
}

scenario_with!("compaction-manual", compaction_manual, false, 200_000_000u32, |profile, _d| {
    std::fs::write(profile.root().join("config/agent/config.yml"), "compaction:\n  keepRecentTokens: 100\n").unwrap();
}, |w| {
    long_turns(&w, 3);
    let _ = command_while_draining(&w, "compact", json!({}), Duration::from_secs(2));
});

const UI_EXTENSION: &str = r#"
export default function (pi: any) {
  pi.registerCommand("uidemo", {
    description: "Exercise the extension interface",
    handler: async (_args: string, ctx: any) => {
      ctx.ui.notify("Heads up: the build is running", "warning");
      ctx.ui.notify("Plain information", "info");
      ctx.ui.notify("It broke at /Users/zed_user/secretplan with sk-proj-abcdefghijklmnopqrstuvwxyz012345", "error");
      ctx.ui.setStatus("demo", "Build 3 of 5");
      ctx.ui.setStatus("cache", "cache warm");
      ctx.ui.setWidget("dash", ["\u001b[1mDashboard\u001b[0m", "runs 3   \u001b[32mkept 2\u001b[0m   \u001b[31mdiscarded 1\u001b[0m", ""]);
      ctx.ui.setWidget("foot", ["below the message box"], { placement: "belowEditor" });
      ctx.ui.setTitle("Quarterly numbers");
      ctx.ui.setEditorText("Summarise the notes");
    },
  });
  pi.registerCommand("uiclear", {
    description: "Take the extension interface away",
    handler: async (_args: string, ctx: any) => {
      ctx.ui.setStatus("demo", undefined);
      ctx.ui.setWidget("dash", undefined);
      ctx.ui.notify("Cleared", "info");
    },
  });
}
"#;

scenario_with!("extension-ui", extension_ui, false, 200_000_000u32, |profile, _d| {
    let dir = profile.root().join("config/agent/extensions/uidemo");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("index.ts"), UI_EXTENSION).unwrap();
}, |w| {
    w.run("/uidemo", approve);
    drain(&w, Duration::from_secs(1), approve);
    w.run("/uiclear", approve);
    drain(&w, Duration::from_secs(1), approve);
});

scenario!("btw", btw, false, |w| {
    let first = command_while_draining(&w, "btw", json!({"question": "What is a bond?"}), Duration::from_secs(2)).expect("the side question was accepted");
    let id = first["id"].as_str().expect("the record has an id").to_owned();
    let _ = command_while_draining(&w, "btw", json!({"question": "And a stock?", "recordId": id}), Duration::from_secs(2));
});

scenario!("context-report", context_report, false, |w| {
    w.run("Tell me about bonds", approve);
    // The engine answers it without a turn.
    w.process.handle().prompt("/context", Duration::from_secs(20)).unwrap();
    drain(&w, Duration::from_secs(2), approve);
});

// ---- The person's own MCP server and a skill ----

scenario_with!("user-mcp-tool", user_mcp_tool, false, 200_000_000u32, |profile, _d| {
    let args = ["ok".to_owned(), "2".to_owned()];
    lios_engine::user_mcp::add_program_with_keys(profile, &lios_engine::mcp_servers::user_file(profile.root()), "mine", env!("CARGO_BIN_EXE_fake-mcp"), &args, &Default::default(), &[]).unwrap();
}, |w| {
    w.run("TOOLCALL:call:mcp__mine_tool_0 {}", approve);
    drain(&w, Duration::from_secs(1), approve);
});

scenario_with!("skill-use", skill_use, false, 200_000_000u32, |profile, _d| {
    let dir = profile.root().join("config/agent/skills/lios-demo");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("SKILL.md"), "---\nname: lios-demo\ndescription: A demo skill for the test\n---\nWhen this skill is used, mention the marker PURPLE-ELEPHANT-42.\n").unwrap();
}, |w| {
    w.run("/skill:lios-demo please do the thing", approve);
    drain(&w, Duration::from_secs(1), approve);
});

// ---- Group 4: rules, peer messages, advisors, the queue, goals ----

scenario_with!("ttsr-rule", ttsr_rule, false, 200_000_000u32, |_p, project| {
    let rules = project.join(".omp/rules");
    std::fs::create_dir_all(&rules).unwrap();
    std::fs::write(rules.join("no-synthetic.md"), "---\ndescription: Never open a reply with the word Synthetic\ncondition:\n  - \"Synthetic reply\"\n---\nStart the reply some other way: do not begin it with the word Synthetic.\n").unwrap();
}, |w| {
    w.run("Please say hello", approve);
    drain(&w, Duration::from_secs(1), approve);
});

scenario!("irc-from-helper", irc_from_helper, false, |w| {
    w.run(r#"Please STARTHELPER:-|pinger|TOOLCALL:call:write {"path":"agent://Main","content":"found the file: notes.txt has three lines"}"#, approve);
    drain(&w, Duration::from_secs(4), approve);
});

scenario_with!("advisor-catchup", advisor_catchup, false, 200_000_000u32, |profile, _d| {
    std::fs::write(profile.root().join("config/agent/config.yml"), "modelRoles:\n  advisor: fixture/lios-fixture\nadvisor:\n  enabled: true\n  syncBacklog: strict\n").unwrap();
    // A priced model, so the advisor's review has a cost to report (an unpriced custom endpoint reports none).
    let models = profile.root().join("config/agent/models.yml");
    let text = std::fs::read_to_string(&models).unwrap();
    std::fs::write(&models, format!("{}\n        cost:\n          input: 3\n          output: 15\n          cacheRead: 0\n          cacheWrite: 0\n", text.trim_end())).unwrap();
}, |w| {
    w.run("Please say hello", approve);
    drain(&w, Duration::from_secs(3), approve);
    // Opening the chat again makes the engine read the advisors' spend back from their saved transcripts and say so (`advisor_cost_changed`).
    let handle = w.process.handle();
    let id = handle.session_stats().unwrap()["sessionId"].as_str().unwrap().to_owned();
    let model = lios_engine::ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    handle.open_session(&w.profile.sessions_dir(), Some(&model), Some(&id)).unwrap();
    drain(&w, Duration::from_secs(3), approve);
});

scenario!("queue-update", queue_update, false, |w| {
    let handle = w.process.handle();
    let worker = std::thread::spawn({
        let handle = handle.clone();
        move || handle.prompt("SLOWREPLY please write a long answer", Duration::from_secs(60))
    });
    // Let the answer start streaming, then queue one message of each kind behind it.
    std::thread::sleep(Duration::from_millis(600));
    handle.follow_up("then say it again", &[]).unwrap();
    handle.steer("keep it short please", &[]).unwrap();
    loop {
        let event = w.events.recv_timeout(Duration::from_secs(60)).expect("the turn stalled");
        w.log.borrow_mut().push(event.clone());
        let ended = matches!(event, UiEvent::PromptResult { .. });
        if let UiEvent::Dialog { id, dialog } = event {
            handle.answer_dialog(&id, approve(&dialog)).unwrap();
        }
        if ended {
            break;
        }
    }
    let _ = worker.join();
    drain(&w, Duration::from_secs(3), approve);
});

// The goal commands make their own plan snapshot at the moment the command answers, not at a frame, so the live order of `plan` against
// `widget` differs from the replay's (the replay makes the plan from the `goal_updated` frames); the kinds are compared as a set here.
#[test]
fn goal_set() {
    let id = "goal-set";
    let Some(path) = target(id) else { return };
    let Some(w) = world(id, false, |_, project, _| {
        std::fs::write(project.join("notes.txt"), "alpha one\nbeta two\ngamma three\n").unwrap();
    }) else {
        return;
    };
    let handle = w.process.handle();
    handle.goal_op(omp_rpc::GoalOp::Create, Some("Tidy the notes".into())).unwrap();
    drain(&w, Duration::from_secs(2), approve);
    handle.goal_op(omp_rpc::GoalOp::Pause, None).unwrap();
    drain(&w, Duration::from_secs(2), approve);
    w.finish();
    std::thread::sleep(Duration::from_millis(500));
    let log = std::fs::read_to_string(&path).expect("the pump wrote the log");
    let replayed = replay::replay(&log, std::path::Path::new("/replay/project")).unwrap();
    assert!(replayed.iter().any(|t| matches!(&t.event, UiEvent::Plan { plan } if plan.goal.as_ref().is_some_and(|g| g.status == "paused"))), "the replay never showed the paused goal");
}

// ---- What a turn can end with, the engine making room by itself, helpers that fail or are stopped ----

fn config(profile: &lios_engine::Profile, yaml: &str) {
    std::fs::write(profile.root().join("config/agent/config.yml"), yaml).unwrap();
}

/// The scripted model with a price, in dollars per million tokens.
fn priced(profile: &lios_engine::Profile, input: f64, output: f64) {
    let models = profile.root().join("config/agent/models.yml");
    let text = std::fs::read_to_string(&models).unwrap();
    std::fs::write(&models, format!("{}\n        cost:\n          input: {input}\n          output: {output}\n          cacheRead: 0\n          cacheWrite: 0\n", text.trim_end())).unwrap();
}

/// The address of the scripted model's computer, without `/v1`, out of the profile.
fn local_address(profile: &lios_engine::Profile) -> String {
    let text = std::fs::read_to_string(profile.root().join("config/agent/models.yml")).unwrap();
    let from = text.find("http://").unwrap();
    text[from..].split("/v1").next().unwrap().to_owned()
}

fn call(tool: &str, arguments: Value) -> String {
    format!("Please TOOLCALL:call:{tool} {arguments}")
}

scenario_with!("provider-errors", provider_errors, false, 200_000_000u32, |profile, _d| {
    config(profile, "retry:\n  maxRetries: 1\n  baseDelayMs: 200\n");
}, |w| {
    for status in ["401", "429", "400"] {
        run_slow(&w, &format!("HTTPERR:{status} what is a bond?"));
    }
    run_slow(&w, "Thank you, and now?");
    drain(&w, Duration::from_secs(1), approve);
});

const MAKES_ROOM: &str = "models:\n  offline: true\ncompaction:\n  methodOrder: [soft]\n  asyncEnabled: false\n  thresholdTokens: 30000\n  keepRecentTokens: 100\nretry:\n  maxRetries: 0\n";

scenario_with!("compaction-auto", compaction_auto, false, 200_000u32, |profile, _d| {
    config(profile, MAKES_ROOM);
}, |w| {
    long_turns(&w, 2);
    run_slow(&w, "USAGE:60000 and what about rates?");
    drain(&w, Duration::from_secs(4), approve);
    run_slow(&w, "Thank you.");
    drain(&w, Duration::from_secs(2), approve);
});

scenario_with!("compaction-auto-failed", compaction_auto_failed, false, 200_000u32, |profile, _d| {
    config(profile, MAKES_ROOM);
}, |w| {
    run_slow(&w, "NOSUMMARY tell me about bonds");
    long_turns(&w, 1);
    run_slow(&w, "USAGE:60000 and what about rates?");
    drain(&w, Duration::from_secs(6), approve);
});

scenario_with!("helper-tools", helper_tools, true, 200_000_000u32, |profile, _d| {
    priced(profile, 3.0, 15.0);
}, |w| {
    std::fs::write(w.project.join("notes.txt"), "alpha one\nbeta two\ngamma three\n").unwrap();
    w.run("Please STARTHELPER:-|reader|TOOLCALL:bash:sleep 3 && wc -l notes.txt", approve);
    drain(&w, Duration::from_secs(6), approve);
});

scenario_with!("helper-failed", helper_failed, false, 200_000_000u32, |profile, _d| {
    config(profile, "retry:\n  maxRetries: 0\n");
}, |w| {
    w.run("Please STARTHELPER:-|broken|HTTPERR:400 count the lines", approve);
    drain(&w, Duration::from_secs(6), approve);
});

scenario!("helper-stopped", helper_stopped, false, |w| {
    let handle = w.process.handle();
    let worker = std::thread::spawn({
        let handle = handle.clone();
        move || handle.prompt("Please STARTHELPER:-|slow|SLOWREPLY write a long report", Duration::from_secs(60))
    });
    let mut running = None;
    while running.is_none() {
        let event = w.events.recv_timeout(Duration::from_secs(60)).expect("the helper never ran");
        w.log.borrow_mut().push(event.clone());
        match event {
            UiEvent::Dialog { id, dialog } => handle.answer_dialog(&id, approve(&dialog)).unwrap(),
            UiEvent::Helpers { helpers } => running = helpers.iter().find(|h| h.can_stop && h.status == "working").map(|h| h.id.clone()),
            _ => {}
        }
    }
    drain_for(&w, Duration::from_secs(2));
    handle.stop_helper(&running.unwrap()).unwrap();
    drain(&w, Duration::from_secs(5), approve);
    let _ = worker.join();
});

/// Collects events for a while, however many come.
fn drain_for(w: &World, time: Duration) {
    let until = std::time::Instant::now() + time;
    while let Some(left) = until.checked_duration_since(std::time::Instant::now()) {
        if let Ok(event) = w.events.recv_timeout(left) {
            w.log.borrow_mut().push(event.clone());
            if let UiEvent::Dialog { id, dialog } = event {
                w.process.handle().answer_dialog(&id, approve(&dialog)).unwrap();
            }
        }
    }
}

// ---- The tools nobody had recorded ----

const SHEET: &str = r#"
rows = [("Copper", 9812, 1.2), ("Zinc", 2730, -0.4), ("Nickel", 15120, 0.3)]
print("Metal    Price  Week")
for name, price, week in rows:
    print(f"{name:<8} {price:>6} {week:>5}%")
sum(price for _, price, _ in rows) / len(rows)
"#;

scenario!("tool-eval", tool_eval, false, |w| {
    w.run(&call("eval", json!({"language": "py", "title": "Average price", "code": SHEET})), approve);
    w.run(&call("eval", json!({"language": "js", "code": "const prices = [9812, 2730, 15120];\nprint(Math.max(...prices));"})), approve);
    w.run(&call("eval", json!({"language": "py", "code": "print(1 / 0)"})), approve);
    drain(&w, Duration::from_secs(1), approve);
});

scenario_with!("tool-web-search", tool_web_search, false, 200_000_000u32, |profile, _d| {
    config(profile, &format!("searxng:\n  endpoint: {}\nproviders:\n  webKeyless: false\n", local_address(profile)));
}, |w| {
    w.run(&call("web_search", json!({"query": "copper price today"})), approve);
    drain(&w, Duration::from_secs(1), approve);
});

scenario_with!("tool-ast", tool_ast, false, 200_000_000u32, |_p, project| {
    std::fs::write(project.join("price.js"), "function price(kg) {\n  console.log(\"price\", kg);\n  return kg * 9.8;\n}\nconsole.log(price(3));\n").unwrap();
}, |w| {
    w.run(&call("ast_grep", json!({"pat": "console.log($$$A)", "path": "price.js"})), approve);
    let edit = |decision: &str, pat: &str, out: &str| format!("NEXT:{decision}; {}", call("ast_edit", json!({"ops": [{"pat": pat, "out": out}], "paths": ["price.js"]})));
    w.run(&edit("resolve:Both calls are the ones that were meant", "console.log($$$A)", "logger.info($$$A)"), approve);
    w.run(&edit("reject:The name is too short", "logger.info($$$A)", "log($$$A)"), approve);
    drain(&w, Duration::from_secs(1), approve);
});

scenario!("tool-wait", tool_wait, true, |w| {
    w.run("Please TOOLCALL:bash:(sleep 4; echo the long job is over) &", approve);
    w.run(&call("wait", json!({})), approve);
    drain(&w, Duration::from_secs(4), approve);
});

scenario!("tool-memory", tool_memory, false, |w| {
    w.run(&call("retain", json!({"items": [{"content": "The office in Pune closes at 18:00 on Fridays.", "context": "said while planning a visit"}]})), approve);
    w.run(&call("recall", json!({"query": "When does the Pune office close?"})), approve);
    w.run(&call("reflect", json!({"query": "What do I know about the Pune office?"})), approve);
    w.run(&call("learn", json!({"memory": "Quote prices per tonne, not per kilogram."})), approve);
    drain(&w, Duration::from_secs(1), approve);
});

scenario_with!("tool-browser", tool_browser, false, 200_000_000u32, |profile, _d| {
    // A browser that is there already, without a window: otherwise the engine downloads one (its WebKit, or 300 MB of Chrome) into the throwaway home.
    assert!(std::env::var_os("PUPPETEER_EXECUTABLE_PATH").is_some(), "set PUPPETEER_EXECUTABLE_PATH to a Chrome for Testing");
    config(profile, "browser:\n  webkit: false\n  headless: true\n");
}, |w| {
    let address = w.provider.base_url().replace("/v1", "/page");
    run_slow(&w, &call("eval", json!({"language": "js", "title": "Look at the price page", "timeout": 60, "code": format!("const tab = await browser.open({{ name: \"prices\", url: \"{address}\", viewport: {{ width: 480, height: 300 }} }});\nprint(await tab.evaluate(\"document.querySelector('p').innerText\"));\nawait tab.screenshot();")})));
    drain(&w, Duration::from_secs(1), approve);
});

/// A language server of a few lines: one warning for every TODO, a hover text and one definition.
const LANGUAGE_SERVER: &str = r#"
import json, sys
def send(m):
    b = json.dumps({"jsonrpc": "2.0", **m}).encode()
    sys.stdout.buffer.write(b"Content-Length: %d\r\n\r\n" % len(b) + b); sys.stdout.buffer.flush()
def check(uri, text):
    found = [{"range": {"start": {"line": n, "character": max(l.find("TODO"), 0)}, "end": {"line": n, "character": len(l)}}, "severity": 2, "source": "notes", "message": "Something is still to do here"} for n, l in enumerate(text.split("\n")) if "TODO" in l]
    send({"method": "textDocument/publishDiagnostics", "params": {"uri": uri, "diagnostics": found}})
while True:
    size = 0
    while True:
        line = sys.stdin.buffer.readline()
        if not line: sys.exit(0)
        if line.strip() == b"": break
        if line.lower().startswith(b"content-length:"): size = int(line.split(b":")[1])
    m = json.loads(sys.stdin.buffer.read(size)); kind = m.get("method"); p = m.get("params") or {}
    if kind == "initialize": send({"id": m["id"], "result": {"capabilities": {"textDocumentSync": 1, "hoverProvider": True, "definitionProvider": True}}})
    elif kind == "textDocument/didOpen": check(p["textDocument"]["uri"], p["textDocument"]["text"])
    elif kind == "textDocument/didChange": check(p["textDocument"]["uri"], p["contentChanges"][-1]["text"])
    elif kind == "textDocument/hover": send({"id": m["id"], "result": {"contents": {"kind": "markdown", "value": "**price** (number): dollars per tonne"}}})
    elif kind == "textDocument/definition": send({"id": m["id"], "result": [{"uri": p["textDocument"]["uri"], "range": {"start": {"line": 0, "character": 0}, "end": {"line": 0, "character": 5}}}]})
    elif kind == "exit": sys.exit(0)
    elif "id" in m: send({"id": m["id"], "result": None})
"#;

scenario_with!("tool-lsp", tool_lsp, false, 200_000_000u32, |profile, project| {
    config(profile, "lsp:\n  shared: false\n");
    std::fs::write(project.join("server.py"), LANGUAGE_SERVER).unwrap();
    std::fs::write(project.join("prices.notes"), "price = 9812\nTODO ask for the zinc price\ntotal = price * 3\n").unwrap();
    std::fs::write(project.join("lsp.json"), json!({"servers": {"notes": {"command": "python3", "args": [project.join("server.py")], "fileTypes": [".notes"], "rootMarkers": ["lsp.json"]}}}).to_string()).unwrap();
}, |w| {
    w.run(&call("lsp", json!({"action": "diagnostics", "file": "prices.notes"})), approve);
    w.run(&call("lsp", json!({"action": "hover", "file": "prices.notes", "line": 3, "symbol": "price"})), approve);
    w.run(&call("lsp", json!({"action": "definition", "file": "prices.notes", "line": 3, "symbol": "price"})), approve);
    drain(&w, Duration::from_secs(1), approve);
});

scenario!("tool-checkpoint", tool_checkpoint, false, |w| {
    w.run(&format!("NEXT:rewind:The second line of notes.txt names beta; {}", call("checkpoint", json!({"goal": "Find which line names the second letter"}))), approve);
    drain(&w, Duration::from_secs(1), approve);
});

// A skill made in the middle of a chat adds a command: the engine sends its list of commands again.
scenario!("tool-skill", tool_skill, false, |w| {
    w.run(&call("manage_skill", json!({"action": "create", "name": "price-notes", "description": "How we write prices", "body": "Write prices per tonne, with the date."})), approve);
    drain(&w, Duration::from_secs(2), approve);
});

// ---- Commands, money, an intent, Stop while a call is written, an add-on that throws ----

scenario!("commands", commands, false, |w| {
    for command in ["/jobs", "/tools", "/shake", "/perf", "/prewalk", "/no-such-command", "/add-dir /no/such/folder"] {
        // A command that asks no model gets no result of its own; the answer to the call is all there is.
        let handle = w.process.handle();
        let worker = std::thread::spawn(move || handle.prompt(command, Duration::from_secs(60)));
        while !worker.is_finished() {
            drain(&w, Duration::from_millis(200), approve);
        }
        let _ = worker.join();
        drain(&w, Duration::from_millis(600), approve);
    }
});

scenario_with!("spend", spend, false, 200_000_000u32, |profile, _d| {
    priced(profile, 3.0, 15.0);
    config(profile, "session:\n  warnCost: 0.03\n  maxCost: 0.06\n");
}, |w| {
    run_slow(&w, "USAGE:12000 what is a bond?");
    run_slow(&w, "USAGE:12000 and a stock?");
    run_slow(&w, "and a share?");
    drain(&w, Duration::from_secs(1), approve);
});

scenario!("provider-hangs-up", provider_hangs_up, false, |w| {
    run_slow(&w, "HANGUP:2 what is a bond?");
});

// The engine asks for an intent only in its own terminal unless the setting says so.
scenario_with!("intent-and-stop", intent_and_stop, false, 200_000_000u32, |profile, _d| {
    config(profile, "tools:\n  intentTracing: true\n");
}, |w| {
    std::fs::write(w.project.join("notes.txt"), "alpha one\nbeta two\ngamma three\n").unwrap();
    w.run(&call("read", json!({"i": "Checking the second line", "path": "notes.txt"})), approve);
    let content: String = (1..=60).map(|n| format!("{n}. The price for region {n} is {}.\n", n * 37)).collect();
    let handle = w.process.handle();
    let worker = std::thread::spawn({
        let handle = handle.clone();
        let prompt = format!("Please TOOLCALL:slowcall:write {}", json!({"path": "prices.txt", "content": content}));
        move || handle.prompt(&prompt, Duration::from_secs(60))
    });
    drain_for(&w, Duration::from_secs(5));
    handle.abort().unwrap();
    drain(&w, Duration::from_secs(2), approve);
    let _ = worker.join();
});

scenario_with!("extension-error", extension_error, false, 200_000_000u32, |profile, _d| {
    let dir = profile.root().join("config/agent/extensions/broken");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("index.ts"), "export default function (pi: any) {\n  pi.on(\"agent_start\", async () => { throw new Error(\"The price list could not be read\"); });\n}\n").unwrap();
}, |w| {
    w.run("What is a bond?", approve);
    drain(&w, Duration::from_secs(1), approve);
});

scenario_with!("picture-by-the-model", picture_by_the_model, false, 200_000_000u32, |profile, _d| {
    let models = profile.root().join("config/agent/models.yml");
    let text = std::fs::read_to_string(&models).unwrap();
    std::fs::write(&models, text.replace("api: openai-completions", "api: openai-responses")).unwrap();
}, |w| {
    w.run("Draw the four prices as bars", approve);
    drain(&w, Duration::from_secs(1), approve);
    assert!(w.log.borrow().iter().any(|e| matches!(e, UiEvent::Picture { .. })), "no picture came");
});

// A fallback model of a provider whose models are only known once it has answered: the warning comes, or goes, after the start.
scenario_with!("settings-warning", settings_warning, false, 200_000_000u32, |profile, _d| {
    let models = profile.root().join("config/agent/models.yml");
    let text = std::fs::read_to_string(&models).unwrap();
    std::fs::write(&models, format!("{}\n  local:\n    baseUrl: \"{}/v1\"\n    auth: none\n    api: openai-completions\n    discovery:\n      type: openai-models-list\n", text.trim_end(), local_address(profile))).unwrap();
    config(profile, "retry:\n  fallbackChains:\n    fixture/lios-fixture:\n      - local/no-such-model\n");
}, |w| {
    w.run("What is a bond?", approve);
    drain(&w, Duration::from_secs(5), approve);
});

// ---- The tools of section 3 that were still without a log: a debugger, GitHub, GitLab, a memory put right, notes, a security scan, a web page ----

/// A small program of this name comes first on the engine's path: a stand-in for one this computer may not have, or that would go to the net.
fn stand_in(profile: &lios_engine::Profile, name: &str, text: &str) {
    let file = profile.root().join("bin").join(name);
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(&file, text).unwrap();
    #[cfg(unix)]
    std::fs::set_permissions(&file, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
}

/// What a step came back with, as text.
fn came_back(turn: &Turn) -> String {
    tool_results(turn).into_iter().map(|(_, _, text)| text).collect::<Vec<_>>().join("\n")
}

/// A debugger of a few lines: one thread that stops in `total` of prices.c, with one variable.
const DEBUGGER: &str = r#"#!/usr/bin/env python3
import json, os, sys
count = 0
def send(m):
    global count
    count += 1
    b = json.dumps({"seq": count, **m}).encode()
    sys.stdout.buffer.write(b"Content-Length: %d\r\n\r\n" % len(b) + b); sys.stdout.buffer.flush()
def event(name, **body): send({"type": "event", "event": name, "body": body})
while True:
    size = 0
    while True:
        line = sys.stdin.buffer.readline()
        if not line: sys.exit(0)
        if line.strip() == b"": break
        if line.lower().startswith(b"content-length:"): size = int(line.split(b":")[1])
    r = json.loads(sys.stdin.buffer.read(size)); kind = r["command"]; given = r.get("arguments") or {}
    body = {
        "initialize": {"supportsConfigurationDoneRequest": True},
        "threads": {"threads": [{"id": 1, "name": "main"}]},
        "stackTrace": {"stackFrames": [{"id": 1, "name": "total", "line": 3, "column": 1, "source": {"name": "prices.c", "path": os.path.join(os.getcwd(), "prices.c")}}], "totalFrames": 1},
        "scopes": {"scopes": [{"name": "Locals", "variablesReference": 7, "expensive": False}]},
        "variables": {"variables": [{"name": "price", "value": "9812", "type": "int", "variablesReference": 0}]},
        "setBreakpoints": {"breakpoints": [{"id": 1, "verified": True, "line": b["line"]} for b in given.get("breakpoints", [])]},
        "continue": {"allThreadsContinued": True},
    }.get(kind, {})
    send({"type": "response", "request_seq": r["seq"], "success": True, "command": kind, "body": body})
    if kind == "initialize": event("initialized")
    if kind == "configurationDone": event("stopped", reason="entry", threadId=1, allThreadsStopped=True)
    if kind == "continue": event("stopped", reason="breakpoint", threadId=1, allThreadsStopped=True)
    if kind in ("disconnect", "terminate"): event("terminated"); sys.exit(0)
"#;

scenario_with!("tool-debug", tool_debug, true, 200_000_000u32, |profile, project| {
    stand_in(profile, "gdb", DEBUGGER);
    std::fs::write(project.join("Makefile"), "prices: prices.c\n").unwrap();
    std::fs::write(project.join("prices.c"), "int total(int price) {\n  int tax = price / 5;\n  return price + tax;\n}\n").unwrap();
    std::fs::write(project.join("prices"), "a program\n").unwrap();
}, |w| {
    let debug = |arguments: Value| came_back(&w.run(&call("debug", arguments), approve));
    let started = debug(json!({"action": "launch", "adapter": "gdb", "program": "prices"}));
    assert!(!started.contains("available"), "no debugger: {started}");
    debug(json!({"action": "set_breakpoint", "file": "prices.c", "line": 3}));
    debug(json!({"action": "continue"}));
    debug(json!({"action": "stack_trace"}));
    let seen = debug(json!({"action": "variables", "variable_ref": 7}));
    assert!(seen.contains("9812"), "{seen}");
    debug(json!({"action": "terminate"}));
    drain(&w, Duration::from_secs(1), approve);
});

const GH: &str = r#"#!/bin/sh
case "$*" in
  "repo view"*) echo '{"nameWithOwner":"example/prices","description":"Metal prices, by day","url":"https://github.com/example/prices","defaultBranchRef":{"name":"main"},"forkCount":2,"isArchived":false,"isFork":false,"primaryLanguage":{"name":"Python"},"repositoryTopics":[],"stargazerCount":14,"updatedAt":"2026-12-20T09:00:00Z","viewerPermission":"WRITE","visibility":"PUBLIC"}' ;;
  *search/issues*) echo '{"total_count":2,"items":[{"number":12,"title":"Zinc is missing on Mondays","state":"open","html_url":"https://github.com/example/prices/issues/12","repository_url":"https://api.github.com/repos/example/prices","user":{"login":"asha"},"labels":[{"name":"bug"}],"created_at":"2026-12-18T09:00:00Z","updated_at":"2026-12-19T09:00:00Z"},{"number":9,"title":"Add nickel","state":"closed","html_url":"https://github.com/example/prices/issues/9","repository_url":"https://api.github.com/repos/example/prices","user":{"login":"ravi"},"labels":[],"created_at":"2026-12-01T09:00:00Z","updated_at":"2026-12-02T09:00:00Z"}]}' ;;
  *) echo "gh: Not Found (HTTP 404)" >&2; exit 1 ;;
esac
"#;

const GLAB: &str = r#"#!/bin/sh
case "$*" in
  *repository/files*) echo '{"message":"404 File Not Found"}'; echo "glab: 404 File Not Found (HTTP 404)" >&2; exit 1 ;;
  *projects/example%2Fprices*) echo '{"name":"prices","path_with_namespace":"example/prices","description":"Metal prices, by day","visibility":"public","default_branch":"main","web_url":"https://gitlab.com/example/prices","star_count":3,"forks_count":1,"open_issues_count":2,"archived":false,"topics":["metals"],"last_activity_at":"2026-12-20T09:00:00Z"}' ;;
  *) echo "glab: 404 Not Found" >&2; exit 1 ;;
esac
"#;

scenario_with!("tool-forges", tool_forges, true, 200_000_000u32, |profile, _d| {
    stand_in(profile, "gh", GH);
    stand_in(profile, "glab", GLAB);
    config(profile, "github:\n  enabled: true\ngitlab:\n  enabled: true\n");
}, |w| {
    let repo = came_back(&w.run(&call("github", json!({"op": "repo_view", "repo": "example/prices"})), approve));
    assert!(repo.contains("Metal prices"), "{repo}");
    let issues = came_back(&w.run(&call("github", json!({"op": "search_issues", "query": "zinc", "repo": "example/prices"})), approve));
    assert!(issues.contains("Zinc is missing"), "{issues}");
    w.run(&call("github", json!({"op": "file_read", "repo": "example/prices", "path": "no-such-file.md"})), approve);
    let project = came_back(&w.run(&call("gitlab", json!({"op": "repo_view", "repo": "example/prices"})), approve));
    assert!(project.contains("example/prices"), "{project}");
    drain(&w, Duration::from_secs(1), approve);
});

scenario!("tool-memory-edit", tool_memory_edit, false, |w| {
    w.run(&call("retain", json!({"items": [{"content": "The office in Pune closes at 18:00 on Fridays.", "context": "said while planning a visit"}]})), approve);
    let found = came_back(&w.run(&call("recall", json!({"query": "When does the Pune office close?"})), approve));
    let ids: Vec<String> = found.lines().filter(|l| l.contains("coding-agent-retain")).filter_map(|l| Some(l.split_once("(id: ")?.1.split(')').next()?.to_owned())).collect();
    let id = ids.first().unwrap_or_else(|| panic!("nothing was recalled: {found}"));
    let put_right = came_back(&w.run(&call("memory_edit", json!({"op": "update", "id": id, "content": "The office in Pune closes at 17:00 on Fridays."})), approve));
    assert!(put_right.contains(id.as_str()), "{put_right}");
    w.run(&call("memory_edit", json!({"op": "forget", "id": id})), approve);
    w.run(&call("memory_edit", json!({"op": "forget", "id": "no-such-memory"})), approve);
    drain(&w, Duration::from_secs(1), approve);
});

scenario_with!("tool-context-notes", tool_context_notes, false, 200_000_000u32, |profile, _d| {
    config(profile, "compaction:\n  experimentalContextManagement: true\n");
}, |w| {
    w.run(&call("context_notes", json!({"text": "Prices are per tonne. Zinc is still missing."})), approve);
    let kept = came_back(&w.run(&call("context_notes", json!({})), approve));
    assert!(kept.contains("Zinc is still missing"), "{kept}");
    w.run(&call("new_context", json!({})), approve);
    drain(&w, Duration::from_secs(4), approve);
});

scenario_with!("tool-security-scan", tool_security_scan, true, 200_000_000u32, |profile, project| {
    config(profile, "security:\n  enabled: true\n");
    std::fs::write(project.join("login.js"), "const query = \"select * from people where name = '\" + name + \"'\";\n").unwrap();
    for arguments in [&["init", "-q"][..], &["add", "."], &["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "first"]] {
        assert!(std::process::Command::new("git").current_dir(project).args(arguments).status().unwrap().success());
    }
}, |w| {
    w.run(&call("security_scan", json!({"action": "preflight", "target_kind": "repository"})), approve);
    w.run(&call("security_scan", json!({"action": "status", "operation_id": "no-such-scan"})), approve);
    drain(&w, Duration::from_secs(2), approve);
});

// A page of the web is opened with `read`; this engine has no tool called fetch.
scenario!("tool-web-page", tool_web_page, false, |w| {
    let address = w.provider.base_url().replace("/v1", "/page");
    let page = came_back(&w.run(&call("read", json!({"path": address})), approve));
    assert!(!page.is_empty(), "the page came back empty");
    drain(&w, Duration::from_secs(1), approve);
});

// ---- Every kind of question an add-on can ask, answered, let run out, and taken back; the chat's own facts changing; a turn replaced; a helper told something ----

const QUESTIONS: &str = r#"
export default function (pi: any) {
  pi.registerCommand("questions", {
    description: "Asks one question of each kind",
    handler: async (_args: string, ctx: any) => {
      const paper = await ctx.ui.select("Which paper?", [{ label: "A4", description: "the usual one" }, { label: "A3", description: "twice as large" }], { initialIndex: 1, selectionMarker: "radio" });
      const print = await ctx.ui.confirm("Print now?", "Twelve pages go to the printer in the office.");
      const name = await ctx.ui.input("Who is it for?", "a name");
      const code = await ctx.ui.input("The code of the printer", "", { secret: true });
      const note = await ctx.ui.editor("A word for the cover", "With best wishes");
      const asked = await ctx.ui.askDialog([
        { id: "side", question: "One side or two?", header: "Sides", options: [{ label: "One" }, { label: "Two", description: "saves paper" }], recommended: 1 },
        { id: "extras", question: "What else?", options: [{ label: "Staple" }, { label: "Holes" }], multi: true },
      ]);
      ctx.ui.notify(`Paper ${paper}, print ${print}, for ${name}, code of ${String(code).length} letters, "${note}", ${asked?.results.map((r: any) => r.selectedOptions.join(" and ")).join("; ")}`, "info");
      const late = await ctx.ui.confirm("Still there?", "This question ends by itself.", { timeout: 1500 });
      const size = await ctx.ui.select("Which tray?", ["Upper", "Lower"], { timeout: 1500 });
      const again = await ctx.ui.askDialog([{ id: "copies", question: "How many copies?", options: [{ label: "1" }, { label: "2" }], recommended: 0 }], { timeout: 1500 });
      ctx.ui.notify(`Nobody answered: ${late}, ${size}, ${again?.results.map((r: any) => r.selectedOptions.join()).join()}`, "warning");
    },
  });
}
"#;

scenario_with!("questions", questions, false, 200_000_000u32, |profile, _d| {
    let dir = profile.root().join("config/agent/extensions/questions");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("index.ts"), QUESTIONS).unwrap();
}, |w| {
    let value = |v: &str| Some(DialogAnswer::Value { value: v.into() });
    w.run_answering("/questions", |engine, id, dialog| {
        let answer = match dialog {
            Dialog::Select { title, .. } if title == "Which paper?" => value("A3"),
            Dialog::Confirm { title, .. } if title == "Print now?" => Some(DialogAnswer::Confirm { confirmed: true }),
            Dialog::Input { secret: false, .. } => value("Asha"),
            Dialog::Input { .. } => value("1234"),
            Dialog::Editor { prefill, .. } => value(&format!("{prefill}, and thank you")),
            Dialog::Ask { questions, .. } if questions.len() == 2 => {
                let picked = |id: &str, options: &[&str]| lios_engine::AskAnswerIn { id: id.into(), selected_options: options.iter().map(|o| (*o).to_owned()).collect(), custom_input: None };
                Some(DialogAnswer::Answers { answers: vec![picked("side", &["Two"]), picked("extras", &["Staple", "Holes"])] })
            }
            // Nobody is there: the engine ends these itself.
            _ => None,
        };
        if let Some(answer) = answer {
            engine.answer_dialog(id, answer).unwrap();
        }
    });
    drain_for(&w, Duration::from_secs(8));
    let log = w.log.borrow();
    let said: Vec<&String> = log.iter().filter_map(|e| if let UiEvent::Progress { message, .. } = e { Some(message) } else { None }).collect();
    assert!(said.iter().any(|s| s.contains("Paper A3, print true, for Asha, code of 4 letters") && s.contains("and thank you") && s.contains("Two; Staple and Holes")), "{said:?}");
    assert!(said.iter().any(|s| s.contains("Nobody answered: false, undefined, 1")), "{said:?}");
    assert_eq!(log.iter().filter(|e| matches!(e, UiEvent::DialogClosed { .. })).count(), 3, "each question nobody answered is taken back");
});

scenario_with!("chat-facts", chat_facts, false, 200_000_000u32, |profile, _d| {
    let models = profile.root().join("config/agent/models.yml");
    let text = std::fs::read_to_string(&models).unwrap().replace("reasoning: false", "reasoning: true");
    let second = text.split("      - id:").nth(1).map(|m| format!("      - id:{}", m.replace("lios-fixture", "lios-second").replace("\"fixture\"", "\"second model\""))).unwrap();
    std::fs::write(&models, format!("{}\n{second}", text.trim_end())).unwrap();
}, |w| {
    w.run("What is a bond?", approve);
    let handle = w.process.handle();
    handle.set_thinking_level("high").unwrap();
    drain(&w, Duration::from_secs(1), approve);
    handle.set_model("fixture", "lios-second").unwrap();
    drain(&w, Duration::from_secs(1), approve);
    for command in ["/rename Prices of copper", "/effort low", "/model fixture/lios-fixture", "/fast on", "/slow on"] {
        handle.prompt(command, Duration::from_secs(60)).unwrap();
        drain(&w, Duration::from_secs(1), approve);
    }
    handle.clear_context().unwrap();
    drain(&w, Duration::from_secs(1), approve);
    w.run("And what is a share?", approve);
    drain(&w, Duration::from_secs(1), approve);
});

scenario!("sent-instead", sent_instead, false, |w| {
    let handle = w.process.handle();
    let worker = std::thread::spawn({
        let handle = handle.clone();
        move || handle.prompt("SLOWREPLY please write a long answer", Duration::from_secs(60))
    });
    let mut said = false;
    while !said {
        let event = w.events.recv_timeout(Duration::from_secs(60)).expect("the first answer never began");
        said = matches!(event, UiEvent::AssistantDelta { .. });
        w.log.borrow_mut().push(event);
    }
    handle.instead("Only one sentence please").unwrap();
    drain(&w, Duration::from_secs(8), approve);
    let _ = worker.join();
    let ended = w.log.borrow().iter().filter(|e| matches!(e, UiEvent::PromptResult { .. })).count();
    assert_eq!(ended, 2, "the running turn ends and the new one is answered");
});

scenario!("helper-told", helper_told, false, |w| {
    let handle = w.process.handle();
    let worker = std::thread::spawn({
        let handle = handle.clone();
        move || handle.prompt("Please STARTHELPER:-|slow|SLOWREPLY write a long report", Duration::from_secs(60))
    });
    let mut running = None;
    while running.is_none() {
        let event = w.events.recv_timeout(Duration::from_secs(60)).expect("the helper never ran");
        w.log.borrow_mut().push(event.clone());
        match event {
            UiEvent::Dialog { id, dialog } => handle.answer_dialog(&id, approve(&dialog)).unwrap(),
            UiEvent::Helpers { helpers } => running = helpers.iter().find(|h| h.can_stop && h.status == "working").map(|h| h.id.clone()),
            _ => {}
        }
    }
    drain_for(&w, Duration::from_secs(2));
    command_while_draining(&w, "steer_subagent", json!({"subagentId": running.unwrap(), "message": "Say only how many lines it has"}), Duration::from_secs(6)).unwrap();
    let _ = worker.join();
    assert!(w.provider.requests().iter().any(|r| r.body.to_string().contains("Say only how many lines it has")), "the helper's model never got the words");
});
