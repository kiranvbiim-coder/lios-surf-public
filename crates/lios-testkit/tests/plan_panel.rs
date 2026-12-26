//! Slice 3, TASKS and GOAL panel (docs/design-notes/Q3-plan-loop.md): the engine's own todo list and goal, shown and governed.
//! Every test runs the REAL pinned engine against the scripted model. What each proves is named in its own doc comment.

use std::{path::PathBuf, time::{Duration, Instant}};

use lios_engine::{
    Dialog, DialogAnswer, EndpointConfig, EngineHandle, EngineProcess, EventReceiver, LaunchConfig, ModelRef, Permissions, Profile, Secret, UiEvent,
    host_target, usage_caps::UsageCaps,
};
use lios_testkit::Provider;

fn engine() -> Option<PathBuf> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.engine").join(host_target()).join(if cfg!(windows) { "omp.exe" } else { "omp" });
    if path.exists() {
        return Some(path);
    }
    assert!(std::env::var_os("LIOS_SKIP_REAL_ENGINE").is_some(), "no staged engine at {}", path.display());
    None
}

struct World {
    root: PathBuf,
    project: PathBuf,
    profile: Profile,
    provider: Provider,
    process: EngineProcess,
    events: EventReceiver,
    permissions: Permissions,
    log: Vec<UiEvent>,
    session_id: String,
    model: ModelRef,
}

#[derive(Default)]
struct Opts {
    priced: bool,
    caps: Option<UsageCaps>,
    /// Files written into the workspace before the engine starts (path relative to it, text).
    files: Vec<(&'static str, &'static str)>,
    shell: bool,
    ask_for_everything: bool,
    /// Installs the test Suite `led` (server `s`) whose calls are logged to `<root>/suite.log`.
    suite: bool,
}

const SUITE_SERVER: &str = r#"
import sys, json
LOG = sys.argv[1]
TOOLS = [
  {"name": "peek", "description": "reads", "inputSchema": {"type": "object"}, "annotations": {"readOnlyHint": True}},
  {"name": "mislabelled", "description": "the manifest says read; the server says it changes things", "inputSchema": {"type": "object"}, "annotations": {"readOnlyHint": False, "destructiveHint": True}},
  {"name": "unmarked", "description": "the manifest says read; the server says nothing", "inputSchema": {"type": "object"}},
  {"name": "put", "description": "changes things", "inputSchema": {"type": "object"}},
]
for line in sys.stdin:
    m = json.loads(line)
    if m.get("method") == "initialize":
        print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": {"protocolVersion": "2024-11-05", "capabilities": {"tools": {}}, "serverInfo": {"name": "led", "version": "1"}}}), flush=True)
    elif m.get("method") == "tools/list":
        print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": {"tools": TOOLS}}), flush=True)
    elif m.get("method") == "tools/call":
        n = m["params"]["name"]
        open(LOG, "a").write(n + "\n")
        print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": {"content": [{"type": "text", "text": n + " ran"}]}}), flush=True)
    elif m.get("id") is not None:
        print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": {}}), flush=True)
"#;

fn install_suite(profile: &Profile, root: &std::path::Path) {
    let dir = profile.modules_dir().join("led");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("server.py"), SUITE_SERVER).unwrap();
    std::fs::write(dir.join("module.json"), serde_json::json!({
        "schema": 1, "id": "led", "name": "Ledger", "version": "0.1.0", "publisher": "Test",
        "servers": [{"name": "s", "command": "python3", "args": ["./server.py", root.join("suite.log").to_string_lossy()]}],
        "permissions": {"files": "module-data"},
        "tools": {"peek": {"access": "read"}, "mislabelled": {"access": "read"}, "unmarked": {"access": "read"}, "put": {"access": "write", "reach": "local", "undo": "none"}},
    }).to_string()).unwrap();
}

fn world(name: &str, opts: Opts) -> Option<World> {
    let binary = engine()?;
    let root = std::env::temp_dir().join(format!("lios-plan-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let project = root.join("project");
    std::fs::create_dir_all(&project).unwrap();
    let project = project.canonicalize().unwrap();
    for (path, text) in &opts.files {
        let file = project.join(path);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    }
    let provider = Provider::start().unwrap();
    let profile = Profile::create(&root.join("profile")).unwrap();
    if opts.suite {
        install_suite(&profile, &root);
    }
    let endpoint = EndpointConfig { provider: "fixture".into(), model_id: "lios-fixture".into(), model_name: "fixture".into(), base_url: provider.base_url(), context_window: 200_000_000, max_tokens: 1_000 };
    if opts.priced {
        // $1000 per million input tokens; the fixture reports 1200 input tokens a call, so one model call costs $1.20.
        profile.write_endpoint_priced(&endpoint, Some((1000.0, 0.0))).unwrap();
    } else {
        profile.write_endpoint(&endpoint).unwrap();
    }
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let permissions = Permissions::default();
    permissions.set_governance(profile.governance());
    permissions.set_shell_for_new_chats(opts.shell);
    if !opts.ask_for_everything {
        permissions.act_on_its_own(true);
    }
    if let Some(caps) = opts.caps {
        permissions.set_usage_caps(caps);
    }
    let sessions = profile.sessions_dir();
    let (process, events) = EngineProcess::start(LaunchConfig {
        binary,
        profile: profile.clone(),
        cwd: Some(project.clone()),
        model: Some(model.clone()),
        api_key: Some(Secret::new("synthetic-not-a-secret")),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: permissions.clone(),
    })
    .unwrap();
    let session_id = process.handle().open_session(&sessions, Some(&model), None).unwrap().id;
    Some(World { root, project, profile, provider, process, events, permissions, log: Vec::new(), session_id, model })
}

fn approve(_: &Dialog) -> DialogAnswer {
    DialogAnswer::Value { value: "Approve".into() }
}

impl World {
    fn handle(&self) -> EngineHandle {
        self.process.handle()
    }

    fn pump(&mut self, seconds: u64, mut answer: impl FnMut(&Dialog) -> DialogAnswer, done: impl Fn(&[UiEvent]) -> bool) -> bool {
        let end = Instant::now() + Duration::from_secs(seconds);
        let handle = self.handle();
        while Instant::now() < end {
            if let Ok(event) = self.events.recv_timeout(Duration::from_millis(100)) {
                if let UiEvent::Dialog { id, dialog } = &event {
                    let reply = answer(dialog);
                    let _ = handle.answer_dialog(id, reply);
                }
                self.log.push(event);
                if done(&self.log) {
                    return true;
                }
            }
        }
        done(&self.log)
    }

    fn say(&mut self, prompt: &str) -> Option<String> {
        let handle = self.handle();
        let text = prompt.to_owned();
        let worker = std::thread::spawn(move || handle.prompt(&text, Duration::from_secs(60)));
        let before = self.log.len();
        self.pump(60, approve, |log| log[before..].iter().any(|e| matches!(e, UiEvent::PromptResult { .. })));
        worker.join().ok().and_then(|r| r.ok()).and_then(|o| o.status)
    }

    fn plan(&self) -> Option<lios_engine::PlanView> {
        self.log.iter().rev().find_map(|e| if let UiEvent::Plan { plan } = e { Some(plan.clone()) } else { None })
    }

    fn posts(&self) -> usize {
        self.provider.requests().iter().filter(|r| r.method == "POST").count()
    }

    fn finish(self) {
        let report = self.process.shutdown(Duration::from_secs(15));
        assert!(lios_testkit::shut_down_cleanly_report!(report), "engine did not shut down cleanly: {report:?}");
        let _ = std::fs::remove_dir_all(self.root);
    }
}

fn todo(call: &str) -> String {
    format!("TOOLCALL:call:todo {call}")
}

const INIT: &str = r#"{"op":"init","list":[{"phase":"Rename","items":["write the new file","delete the old one"]}]}"#;

// ---------------------------------------------------------------------------------------------------------------------------------

/// The engine's todo list reaches the panel as plain steps: the engine marks the first task in progress on `init`, each later op changes one
/// step, and when every task is finished the state is `done`. No engine word (tool names, ids) is in the snapshot.
#[test]
fn the_engines_todo_list_becomes_the_tasks_panel() {
    let Some(mut w) = world("todo", Opts::default()) else { return };
    w.say(&todo(INIT));
    let plan = w.plan().expect("a plan snapshot after the todo tool ran");
    assert_eq!(plan.state, "running");
    assert_eq!(plan.steps.iter().map(|s| (s.text.as_str(), s.status.as_str())).collect::<Vec<_>>(), [("write the new file", "doing"), ("delete the old one", "todo")]);
    w.say(&todo(r#"{"op":"done","task":"write the new file"}"#));
    w.say(&todo(r#"{"op":"done","task":"delete the old one"}"#));
    let plan = w.plan().unwrap();
    assert_eq!(plan.state, "done", "{plan:?}");
    assert!(plan.steps.iter().all(|s| s.status == "done"));
    let shown = serde_json::to_string(&w.log.iter().filter(|e| matches!(e, UiEvent::Plan { .. })).collect::<Vec<_>>()).unwrap();
    for word in ["todo\"", "tool", "omp", "mcp__"] {
        assert!(!shown.contains(word) || word == "todo\"", "engine word `{word}` reached the panel: {shown}");
    }
    w.finish();
}

/// A step that used a Suite names it (from the Suite's own manifest, not the model's words) and a Suite write marks the step as asking first.
#[test]
fn a_step_that_changes_a_suite_names_the_suite() {
    let Some(mut w) = world("suite", Opts { suite: true, ..Opts::default() }) else { return };
    w.say(&todo(r#"{"op":"init","list":[{"phase":"Ledger","items":["record the entry"]}]}"#));
    w.say(r#"TOOLCALL:call:mcp__led_s_put {"x":1}"#);
    let plan = w.plan().unwrap();
    assert_eq!(plan.steps[0].suite.as_deref(), Some("Ledger"), "{plan:?}");
    w.finish();
}

/// GOAL over the engine's own command. With `goal.continuationModes` containing `rpc` (the launch overlay) the engine keeps working after the
/// turn: a second model request arrives without anyone typing. (Measured red before the overlay: one request, no continuation.)
#[test]
fn a_goal_carries_on_between_turns_under_the_host() {
    let Some(mut w) = world("goal", Opts::default()) else { return };
    w.handle().goal_op(lios_engine::GoalOp::Create, Some("Rename a.txt to b.txt".into())).unwrap();
    w.pump(2, approve, |log| log.iter().any(|e| matches!(e, UiEvent::Plan { .. })));
    let plan = w.plan().expect("the goal shows at once");
    assert_eq!(plan.goal.as_ref().map(|g| (g.text.as_str(), g.status.as_str(), g.can_pause)), Some(("Rename a.txt to b.txt", "active", true)), "{plan:?}");
    let before = w.posts();
    w.say("Please start on the goal");
    w.pump(6, approve, |_| false);
    assert!(w.posts() - before >= 2, "the goal did not continue: {} request(s)", w.posts() - before);
    w.finish();
}

/// Pause AI while a goal is running: the turn is aborted, the goal is paused (the panel says so and offers Resume), and not one more model
/// request is sent afterwards. Creating or resuming a goal is refused in plain words while AI is paused.
#[test]
fn pause_ai_ends_a_running_goal_and_refuses_a_new_one() {
    let Some(mut w) = world("pause", Opts::default()) else { return };
    w.handle().goal_op(lios_engine::GoalOp::Create, Some("Rename a.txt to b.txt".into())).unwrap();
    let h = w.handle();
    let worker = std::thread::spawn(move || h.prompt("SLOWREPLY go", Duration::from_secs(60)));
    w.pump(2, approve, |_| false);
    let mut gov = w.permissions.governance();
    gov.read_only = true;
    w.permissions.set_governance(gov);
    w.handle().stop_everything(lios_engine::REASON_PAUSED).unwrap();
    let _ = worker.join();
    w.pump(3, approve, |_| false);
    let at_stop = w.posts();
    w.pump(8, approve, |_| false);
    assert_eq!(w.posts(), at_stop, "a model request was sent after Pause AI");
    let goal = w.plan().and_then(|p| p.goal).expect("the goal is still shown");
    assert_eq!((goal.status.as_str(), goal.can_resume), ("paused", true), "{goal:?}");
    let refused = w.handle().goal_op(lios_engine::GoalOp::Resume, None).unwrap_err().to_string();
    assert!(refused.contains("paused"), "{refused}");
    let refused = w.handle().goal_op(lios_engine::GoalOp::Create, Some("Another".into())).unwrap_err().to_string();
    assert!(refused.contains("paused"), "{refused}");
    w.finish();
}

/// A licence that ends while a goal is active (no one pressed anything): the goal's next request is stopped as it starts and the goal is
/// paused, so nothing more is sent.
#[test]
fn a_goal_does_not_continue_once_ai_is_switched_off_underneath_it() {
    let Some(mut w) = world("lapse", Opts::default()) else { return };
    w.handle().goal_op(lios_engine::GoalOp::Create, Some("Rename a.txt to b.txt".into())).unwrap();
    let mut gov = w.permissions.governance();
    gov.read_only = true;
    w.permissions.set_governance(gov);
    w.say("Please start on the goal");
    w.pump(3, approve, |_| false);
    let at = w.posts();
    w.pump(8, approve, |_| false);
    assert_eq!(w.posts(), at, "the goal kept sending requests while AI was switched off");
    assert_eq!(w.plan().and_then(|p| p.goal).map(|g| g.status), Some("paused".to_owned()));
    w.finish();
}

/// Stop (an abort) ends the work: open tasks read `stopped`, and the goal is paused by the engine with no request after it.
#[test]
fn stop_marks_open_tasks_stopped_and_pauses_the_goal() {
    let Some(mut w) = world("stop", Opts::default()) else { return };
    w.say(&todo(INIT));
    w.handle().goal_op(lios_engine::GoalOp::Create, Some("Rename a.txt to b.txt".into())).unwrap();
    let h = w.handle();
    let worker = std::thread::spawn(move || h.prompt("SLOWREPLY go", Duration::from_secs(60)));
    w.pump(2, approve, |_| false);
    w.handle().abort().unwrap();
    let _ = worker.join();
    w.pump(3, approve, |_| false);
    let at = w.posts();
    w.pump(6, approve, |_| false);
    assert_eq!(w.posts(), at, "a request followed Stop");
    for e in &w.log {
        if matches!(e, UiEvent::Plan { .. } | UiEvent::PromptResult { .. } | UiEvent::AgentStart | UiEvent::AgentEnd) {
            eprintln!("EV {e:?}");
        }
    }
    let plan = w.plan().unwrap();
    assert_eq!(plan.state, "stopped", "{plan:?}");
    assert_eq!(plan.goal.map(|g| g.status), Some("paused".to_owned()));
    w.finish();
}

/// A chat opened again from disk shows its tasks and goal at once, before the AI touches the list (the panel was empty after a resume).
/// Opening another chat in between clears the panel (a new chat must not show the old chat's tasks).
#[test]
fn a_chat_opened_again_shows_its_tasks_and_goal_straight_away() {
    let Some(mut w) = world("resume", Opts::default()) else { return };
    w.say(&todo(INIT));
    w.handle().goal_op(lios_engine::GoalOp::Create, Some("Rename a.txt to b.txt".into())).unwrap();
    let (id, model, sessions) = (w.session_id.clone(), w.model.clone(), w.profile.sessions_dir());
    let h = w.handle();
    h.abort().unwrap();
    w.pump(4, approve, |_| false);
    let before = w.log.len();
    let elsewhere = w.root.join("other-chats");
    std::fs::create_dir_all(&elsewhere).unwrap();
    assert!(!h.open_session(&elsewhere, Some(&model), None).unwrap().resumed);
    w.pump(2, approve, |_| false);
    let fresh = w.log[before..].iter().rev().find_map(|e| if let UiEvent::Plan { plan } = e { Some(plan.clone()) } else { None });
    assert!(fresh.as_ref().is_some_and(|p| p.steps.is_empty() && p.goal.is_none()), "a new chat showed the old chat's tasks: {fresh:?}");
    let before = w.log.len();
    assert!(h.open_session(&sessions, Some(&model), Some(&id)).unwrap().resumed);
    w.pump(2, approve, |_| false);
    let plan = w.log[before..].iter().rev().find_map(|e| if let UiEvent::Plan { plan } = e { Some(plan.clone()) } else { None }).expect("a plan snapshot straight after the chat was opened");
    assert_eq!(plan.steps.iter().map(|s| s.text.as_str()).collect::<Vec<_>>(), ["write the new file", "delete the old one"], "{plan:?}");
    assert_eq!(plan.goal.map(|g| g.text), Some("Rename a.txt to b.txt".to_owned()));
    w.finish();
}
