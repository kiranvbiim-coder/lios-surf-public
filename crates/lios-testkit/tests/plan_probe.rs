//! Slice 3, probe P2 (docs/design-notes/Q3-plan-loop.md): what the REAL pinned engine does with plan mode, todo, goal, /loop and /schedule over
//! rpc-ui. The engine runs behind a wrapper that writes every frame it reads and writes (with a time) to `<root>/frames/in.log` / `out.log`;
//! each probe prints what it saw. Run: `cargo test -p lios-testkit --test plan_probe -- --nocapture --test-threads=1 --ignored`.
//! Kept as documentation of how the answers in the note were measured; ignored by default because it prints rather than asserts.

use std::{path::PathBuf, time::{Duration, Instant}};

use lios_engine::{DialogAnswer, EndpointConfig, EngineHandle, EngineProcess, EventReceiver, LaunchConfig, ModelRef, Permissions, Profile, Secret, UiEvent, host_target};
use lios_testkit::Provider;

struct Probe {
    root: PathBuf,
    provider: Provider,
    process: EngineProcess,
    events: EventReceiver,
    log: Vec<(f64, UiEvent)>,
    t0: Instant,
}

/// The host refuses a typed command that would only reach the model as words (`typed_command.rs`), so a question to the ENGINE goes past it: the wrapper
/// turns these letters into the `/` on the way in.
const PAST_THE_HOST: &str = "PASTTHEHOST";

fn start(name: &str, extra: &[&str], overlay: &str, files: &[(&str, &str)]) -> Option<Probe> {
    let real = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.engine").join(host_target()).join("omp");
    if !real.exists() {
        return None;
    }
    let root = std::env::temp_dir().join(format!("lios-planprobe-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let project = root.join("project");
    std::fs::create_dir_all(&project).unwrap();
    let project = project.canonicalize().unwrap();
    for (p, t) in files {
        std::fs::write(project.join(p), t).unwrap();
    }
    let frames = root.join("frames");
    std::fs::create_dir_all(&frames).unwrap();
    let wrapper = root.join("omp-wrapper.sh");
    let stamp = "perl -MTime::HiRes=time -e '$|=1; while(<STDIN>){printf \"%.3f %s\", time, $_}'";
    // The engine gets its two pipes as stdin and stdout only: bash keeps its own ends of them open under high numbers, and the engine's worker
    // daemon would inherit those and hold the logging programs (and with them this test) for as long as it lives.
    let script = [
        "#!/bin/bash".to_owned(),
        format!("exec 3< <(perl -pe 'BEGIN{{$|=1}} s/{PAST_THE_HOST}/\\//' | tee >({stamp} >> '{}/in.log') 2>/dev/null) 4> >(tee >({stamp} >> '{}/out.log') 2>/dev/null)", frames.display(), frames.display()),
        "for fd in 57 58 59 60 61 62 63; do eval \"exec $fd>&-\"; done".to_owned(),
        format!("exec '{}' \"$@\" <&3 >&4 3<&- 4>&-", real.canonicalize().unwrap().display()),
    ];
    std::fs::write(&wrapper, script.join("\n") + "\n").unwrap();
    std::process::Command::new("chmod").arg("+x").arg(&wrapper).status().unwrap();
    let provider = Provider::start().unwrap();
    let profile = Profile::create(&root.join("profile")).unwrap();
    let endpoint = EndpointConfig { provider: "fixture".into(), model_id: "lios-fixture".into(), model_name: "fixture".into(), base_url: provider.base_url(), context_window: 200_000_000, max_tokens: 1_000 };
    profile.write_endpoint(&endpoint).unwrap();
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let permissions = Permissions::default();
    permissions.set_governance(profile.governance());
    permissions.set_shell_for_new_chats(true);
    permissions.act_on_its_own(true);
    let config = LaunchConfig {
        binary: wrapper,
        profile: profile.clone(),
        cwd: Some(project.clone()),
        model: Some(model.clone()),
        api_key: Some(Secret::new("synthetic-not-a-secret")),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions,
    };
    let mut args = EngineProcess::probe_args(&config).unwrap();
    if !overlay.is_empty() {
        use std::io::Write;
        std::fs::OpenOptions::new().append(true).open(profile.root().join("config/launch-tools.yml")).unwrap().write_all(overlay.as_bytes()).unwrap();
    }
    args.extend(extra.iter().map(|s| s.to_string()));
    let (process, events) = EngineProcess::start_unverified(config, args).unwrap();
    process.handle().open_session(&profile.sessions_dir(), Some(&model), None).unwrap();
    Some(Probe { root, provider, process, events, log: Vec::new(), t0: Instant::now() })
}

impl Probe {
    fn h(&self) -> EngineHandle {
        self.process.handle()
    }
    fn pump(&mut self, seconds: u64, done: impl Fn(&[(f64, UiEvent)]) -> bool) -> bool {
        let end = Instant::now() + Duration::from_secs(seconds);
        let handle = self.h();
        while Instant::now() < end {
            if let Ok(event) = self.events.recv_timeout(Duration::from_millis(100)) {
                if let UiEvent::Dialog { id, dialog } = &event {
                    eprintln!("  DIALOG {dialog:?}");
                    let _ = handle.answer_dialog(id, DialogAnswer::Value { value: "Approve".into() });
                }
                self.log.push((self.t0.elapsed().as_secs_f64(), event));
                if done(&self.log) {
                    return true;
                }
            }
        }
        done(&self.log)
    }
    /// Sends a prompt on a thread; waits for its result (up to `seconds`).
    fn say(&mut self, text: &str, seconds: u64) -> Option<String> {
        let h = self.h();
        let t = text.to_owned();
        let worker = std::thread::spawn(move || h.prompt(&t, Duration::from_secs(seconds)));
        let before = self.log.len();
        self.pump(seconds, |l| l[before..].iter().any(|(_, e)| matches!(e, UiEvent::PromptResult { .. })));
        worker.join().ok().and_then(|r| r.ok()).and_then(|o| o.status)
    }
    fn frames(&self, which: &str) -> String {
        std::thread::sleep(Duration::from_millis(500));
        std::fs::read_to_string(self.root.join("frames").join(which)).unwrap_or_default()
    }
    fn state(&self) -> serde_json::Value {
        self.h().command("get_state", serde_json::json!({})).unwrap_or_default()
    }
    fn finish(self) {
        let _ = self.process.shutdown(Duration::from_secs(15));
        let _ = self.provider;
    }
}

fn short(frames: &str, skip: &[&str]) -> String {
    frames.lines().filter(|l| !skip.iter().any(|s| l.contains(s))).map(|l| if l.len() > 700 { format!("{}…", &l[..700]) } else { l.to_owned() }).collect::<Vec<_>>().join("\n")
}

const NOISE: &[&str] = &["message_update", "tool_stream_update", "\"type\":\"ready\"", "live_levels"];

/// (a) How plan mode is entered over rpc-ui and what frames it makes.
#[test]
#[ignore]
fn probe_a_plan_mode() {
    let Some(mut p) = start("a", &[], "", &[("a.txt", "hello\n")]) else { return };
    eprintln!("STATE BEFORE {}", short(&p.state().to_string(), &[]));
    let cmds = p.h().available_commands().unwrap();
    eprintln!("COMMANDS {:?}", cmds.iter().map(|c| format!("{}:{:?}", c.name, c.source)).collect::<Vec<_>>());
    let before = p.frames("out.log").len();
    let status = p.say("/plan make a three-step plan to rename a.txt to b.txt", 40);
    eprintln!("STATUS {status:?}");
    eprintln!("STATE AFTER {}", p.state());
    let out = p.frames("out.log");
    eprintln!("---- FRAMES AFTER /plan ----\n{}", short(&out[before..], NOISE));
    eprintln!("---- UI EVENTS ----");
    for (t, e) in &p.log {
        eprintln!("{t:.2} {e:?}");
    }
    eprintln!("MODEL REQUESTS {}", p.provider.requests().iter().filter(|r| r.method == "POST").count());
    for r in p.provider.requests().iter().filter(|r| r.method == "POST") {
        let tools: Vec<String> = r.body["tools"].as_array().map(|t| t.iter().filter_map(|t| t["function"]["name"].as_str().map(str::to_owned)).collect()).unwrap_or_default();
        eprintln!("REQUEST tools={tools:?}\n  last={}", r.body["messages"].as_array().and_then(|m| m.last()).map(|m| m.to_string()).unwrap_or_default().chars().take(600).collect::<String>());
    }
    p.finish();
}

fn report(p: &Probe, from: usize) {
    eprintln!("STATE planMode={:?} goal={:?} todo={:?}", p.state().get("planMode"), p.state().get("goal"), p.state().get("todoPhases"));
    let out = p.frames("out.log");
    let keep: Vec<&str> = out[from.min(out.len())..].lines().filter(|l| l.contains("extension_ui_request") && !l.contains("setWidget") || l.contains("\"notice\"") || l.contains("propose") && l.contains("tool_execution_end")).collect(); for l in keep { eprintln!("FRAME {}", &l[..l.len().min(500)]); }
    for (t, e) in &p.log {
        if !matches!(e, UiEvent::AssistantDelta { .. } | UiEvent::Usage { .. }) {
            eprintln!("{t:.2} {e:?}");
        }
    }
    for r in p.provider.requests().iter().filter(|r| r.method == "POST") {
        let tools: Vec<String> = r.body["tools"].as_array().map(|t| t.iter().filter_map(|t| t["function"]["name"].as_str().map(str::to_owned)).collect()).unwrap_or_default();
        eprintln!("REQUEST tools={tools:?}");
    }
}

/// Plan mode through the engine's own startup switches: `--plan-yolo`, and the setting `plan.defaultOnStartup`.
#[test]
#[ignore]
fn probe_b_plan_yolo_and_startup() {
    for (name, extra, overlay) in [("yolo", vec!["--plan-yolo"], "")] {
        let Some(mut p) = start(name, &extra, overlay, &[("a.txt", "hello\n")]) else { return };
        eprintln!("=========== {name}");
        eprintln!("STATE planMode={:?}", p.state().get("planMode"));
        let from = p.frames("out.log").len();
        p.say("TOOLCALL:write:local://rename-plan.md", 30);
        p.say("TOOLCALL:write:b.txt", 30);
        p.say("TOOLCALL:call:propose {\"title\":\"rename\"}", 30);
        p.say("TOOLCALL:write:b2.txt", 30);
        report(&p, from);
        eprintln!("FILES b.txt={} b2.txt={}", p.root.join("project/b.txt").exists(), p.root.join("project/b2.txt").exists());
        p.finish();
    }
}

fn grep_frames(p: &Probe, from: usize, needles: &[&str]) {
    let out = p.frames("out.log");
    for l in out[from.min(out.len())..].lines() {
        if needles.iter().any(|n| l.contains(n)) {
            eprintln!("FRAME {}", &l[..l.len().min(900)]);
        }
    }
}

fn requests(p: &Probe) -> usize {
    p.provider.requests().iter().filter(|r| r.method == "POST").count()
}

/// (c) which slash commands the engine lists, and what /loop, /schedule, /plan-review, /goal, /todo do as a prompt over rpc-ui.
#[test]
#[ignore]
fn probe_c_slash_over_rpc() {
    let Some(mut p) = start("c", &[], "", &[]) else { return };
    for c in p.h().available_commands().unwrap() {
        if ["plan", "plan-review", "loop", "schedule", "goal", "guided-goal", "todo", "queue"].contains(&c.name.as_str()) {
            eprintln!("COMMAND {c:?}");
        }
    }
    for text in ["/loop 2 say hi", "/schedule 1m say hi", "/plan-review", "/schedule list", "/todo append check this"] {
        let (from, n) = (p.frames("out.log").len(), requests(&p));
        let status = p.say(text, 20);
        eprintln!("== {text:?} -> {status:?}; new model requests {}; todo={:?}", requests(&p) - n, p.state().get("todoPhases"));
        grep_frames(&p, from, &["\"notice\"", "command_output", "available_commands"]);
    }
    p.finish();
}

/// (b) todo tool and host `set_todos`.
#[test]
#[ignore]
fn probe_d_todo() {
    let Some(mut p) = start("d", &[], "", &[]) else { return };
    let init = r#"TOOLCALL:call:todo {"op":"init","list":[{"phase":"Rename","items":["write the new file","delete the old one"]}]}"#;
    for text in [init, r#"TOOLCALL:call:todo {"op":"start","task":"write the new file"}"#, r#"TOOLCALL:call:todo {"op":"done","task":"write the new file"}"#] {
        let from = p.frames("out.log").len();
        let status = p.say(text, 20);
        eprintln!("== {text:?} -> {status:?}");
        eprintln!("STATE todo={}", p.state().get("todoPhases").map(|v| v.to_string()).unwrap_or_default());
        grep_frames(&p, from, &["tool_execution_end", "todo_reminder", "todo_auto_clear", "\"todo"]);
        for (_, e) in p.log.iter().rev().take(6) {
            if matches!(e, UiEvent::ToolStart { .. } | UiEvent::ToolEnd { .. }) {
                eprintln!("UIEVENT {e:?}");
            }
        }
    }
    let r = p.h().command("set_todos", serde_json::json!({"phases":[{"name":"Host","tasks":[{"content":"typed by the person","status":"pending"}]}]}));
    eprintln!("set_todos -> {r:?}");
    p.finish();
}

/// (b) goal: the `goal` command, continuation, and what `goal.continuationModes` changes.
#[test]
#[ignore]
fn probe_e_goal() {
    for (name, overlay) in [("goal-default", ""), ("goal-rpc", "goal:\n  continuationModes: [interactive, rpc]\n")] {
        let Some(mut p) = start(name, &[], overlay, &[]) else { return };
        eprintln!("=========== {name}");
        let r = p.h().command("goal", serde_json::json!({"op":"create","objective":"Rename a.txt to b.txt","token_budget":null}));
        eprintln!("goal create -> {r:?}");
        let from = p.frames("out.log").len();
        let n = requests(&p);
        let status = p.say("Please start on the goal", 20);
        p.pump(6, |_| false);
        eprintln!("status {status:?}; model requests after the goal turn: {} (a continuation would add more)", requests(&p) - n);
        grep_frames(&p, from, &["goal_updated", "\"notice\""]);
        eprintln!("state goal={}", p.state().get("goal").map(|v| v.to_string()).unwrap_or_default());
        for op in ["pause", "resume", "drop"] {
            eprintln!("goal {op} -> {:?}", p.h().command("goal", serde_json::json!({"op":op})).map(|v| v.to_string()));
        }
        p.finish();
    }
}

/// (c) does a goal continuation re-arm after `abort`? A slow turn is aborted; then nothing may send another model request.
#[test]
#[ignore]
fn probe_f_goal_abort() {
    let Some(mut p) = start("f", &[], "goal:\n  continuationModes: [interactive, rpc]\n", &[]) else { return };
    p.h().command("goal", serde_json::json!({"op":"create","objective":"Rename a.txt to b.txt"})).unwrap();
    let h = p.h();
    let worker = std::thread::spawn(move || h.prompt("SLOWREPLY go", Duration::from_secs(60)));
    p.pump(2, |_| false);
    let t = Instant::now();
    let n0 = requests(&p);
    p.h().abort().unwrap();
    let r = worker.join().unwrap();
    eprintln!("abort -> prompt {:?}; requests at abort {n0}", r.map(|o| o.status));
    for s in [3u64, 6, 10] {
        p.pump(s.saturating_sub(t.elapsed().as_secs()), |_| false);
        eprintln!("t+{}s requests {} goal={}", t.elapsed().as_secs(), requests(&p), p.state().get("goal").map(|v| v["goal"]["status"].to_string()).unwrap_or_default());
    }
    p.finish();
}

// ---- PIN-CHANGE GUARD (scripts/on-pin-change.sh runs these) ------------------------------------------------------------------------------
// Owner decision (Q3): loop, schedule and plan approval are OFF because the pinned engine has none of them over rpc-ui. These fail the day a pin
// bump adds one, so the decision is re-made on purpose instead of the feature staying hidden by accident.

/// `/loop`, `/schedule`, `/plan`, `/plan-review` are not engine commands over rpc-ui: each is listed nowhere and, sent as a prompt, is plain text
/// for the model (exactly one model request, no engine notice or command output).
#[test]
fn pin_guard_loop_schedule_and_plan_commands_are_still_not_available_over_rpc() {
    let Some(mut p) = start("guard-c", &[], "", &[]) else { return };
    let listed: Vec<String> = p.h().available_commands().unwrap().into_iter().map(|c| c.name).collect();
    for name in ["loop", "schedule", "plan", "plan-review"] {
        assert!(!listed.iter().any(|n| n == name), "the engine now lists /{name} over rpc-ui: revisit docs/design-notes/Q3-plan-loop.md");
    }
    for text in ["/loop 2 say hi", "/schedule 1m say hi", "/plan-review"] {
        let n = requests(&p);
        let refused = p.h().prompt(text, Duration::from_secs(20));
        assert!(refused.is_err() && requests(&p) == n, "{text}: this host does not pass on what the model would read as words: {refused:?}");
        let from = p.frames("out.log").len();
        p.say(&text.replacen('/', PAST_THE_HOST, 1), 20);
        assert!(p.frames("in.log").contains(&format!("\"{text}\"")), "{text} did not reach the engine as typed");
        assert_eq!(requests(&p) - n, 1, "{text} was handled by the engine (no model request): revisit Q3");
        let out = p.frames("out.log");
        assert!(!out[from..].contains("command_output") && !out[from..].contains("\"notice\""), "{text} produced an engine answer: revisit Q3");
    }
    p.finish();
}

/// The plan-approval tool (`propose`) exists only while the engine is in plan mode, and nothing over rpc-ui puts it there: the commands that
/// would (`/plan`) are not offered (the test above), and the engine's own `--plan-yolo` start flag, which does, is never passed by this host.
/// So in a normal start a model that calls it is told the tool is not found (a plan cannot be approved by a host that cannot start one).
/// Measured on the pin 19.8.2: with `--plan-yolo` the engine is in plan mode, `propose` reads `local://<title>-plan.md` (written first with
/// `write`; missing file: "Plan file not found") and approves itself ("Plan approved. Implementing now"), with no question to the host.
#[test]
fn pin_guard_the_plan_approval_tool_is_still_missing_over_rpc() {
    let Some(mut p) = start("guard-b", &[], "", &[]) else { return };
    p.say("TOOLCALL:call:propose {\"title\":\"rename\"}", 20);
    let out = p.frames("out.log");
    assert!(out.contains("Tool propose not found"), "a normal start now offers `propose` over rpc-ui: revisit docs/design-notes/Q3-plan-loop.md");
    p.finish();
}

/// With the engine's own `--plan-yolo` (the only way into plan mode over rpc-ui; this host never passes it) `propose` exists and approves
/// itself, so there is nothing for a host to answer. If a later pin starts asking the host a question here, this fails and Q3 is re-decided.
#[test]
fn pin_guard_plan_mode_propose_approves_itself_and_asks_the_host_nothing() {
    let Some(mut p) = start("guard-b2", &["--plan-yolo"], "", &[]) else { return };
    p.say("TOOLCALL:call:write {\"path\":\"local://rename-plan.md\",\"content\":\"# Rename\\n1. rename a to b\\n\"}", 20);
    p.say("TOOLCALL:call:propose {\"title\":\"rename\"}", 30);
    let out = p.frames("out.log");
    assert!(out.contains("Plan approved. Implementing now"), "propose no longer approves itself: revisit docs/design-notes/Q3-plan-loop.md");
    assert!(!p.log.iter().any(|(_, e)| matches!(e, UiEvent::Dialog { .. })), "propose now asks the host a question: {:?}", p.log);
    p.finish();
}
