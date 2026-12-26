//! Slice 2, HELPERS (design note Q sections 4 and 5; docs/design-notes/Q2-helper-tools.md): the engine's own sub-agents, governed.
//! Every test here runs the REAL pinned engine against the scripted model. What each proves is named in its own doc comment.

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
    lios_testkit::assert_program_is_fresh("lios-gateway", &["crates/lios-gateway/src", "crates/lios-engine/src/modules.rs"]);
    let root = std::env::temp_dir().join(format!("lios-helpers-{name}-{}", std::process::id()));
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
    process.handle().open_session(&sessions, Some(&model), None).unwrap();
    Some(World { root, project, profile, provider, process, events, permissions, log: Vec::new() })
}

fn approve(_: &Dialog) -> DialogAnswer {
    DialogAnswer::Value { value: "Approve".into() }
}

impl World {
    fn handle(&self) -> EngineHandle {
        self.process.handle()
    }

    /// Reads events into the log until `done` holds for the log or the time runs out. Dialogs are answered by `answer`.
    fn pump(&mut self, seconds: u64, mut answer: impl FnMut(&Dialog) -> DialogAnswer, done: impl Fn(&[UiEvent]) -> bool) -> bool {
        let end = Instant::now() + Duration::from_secs(seconds);
        let handle = self.handle();
        while Instant::now() < end {
            if let Ok(event) = self.events.recv_timeout(Duration::from_millis(200)) {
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

    /// Sends one prompt from a thread and returns its outcome once the turn ended (its events are in the log).
    fn say(&mut self, prompt: &str) -> Option<String> {
        let handle = self.handle();
        let text = prompt.to_owned();
        handle.send_with_its_key(prompt); // the person means it as it is
        let worker = std::thread::spawn(move || handle.prompt(&text, Duration::from_secs(60)));
        let mut status = None;
        let before = self.log.len();
        self.pump(60, approve, |log| log[before..].iter().any(|e| matches!(e, UiEvent::PromptResult { .. })));
        if let Ok(Ok(outcome)) = worker.join() {
            status = outcome.status;
        }
        status
    }

    fn snapshots(&self) -> Vec<&Vec<lios_engine::HelperView>> {
        self.log.iter().filter_map(|e| if let UiEvent::Helpers { helpers } = e { Some(helpers) } else { None }).collect()
    }

    fn last_helpers(&self) -> Vec<lios_engine::HelperView> {
        self.snapshots().last().map(|h| (*h).clone()).unwrap_or_default()
    }

    fn posts(&self) -> Vec<lios_testkit::Recorded> {
        self.provider.requests().into_iter().filter(|r| r.method == "POST").collect()
    }

    fn finish(self) {
        let report = self.process.shutdown(Duration::from_secs(15));
        assert!(lios_testkit::shut_down_cleanly_report!(report), "engine did not shut down cleanly: {report:?}");
        let _ = std::fs::remove_dir_all(self.root);
    }
}

fn tools_of(request: &lios_testkit::Recorded) -> Option<Vec<String>> {
    request.body["tools"].as_array().map(|t| t.iter().filter_map(|t| t["function"]["name"].as_str().map(str::to_owned)).collect())
}

fn last_text(request: &lios_testkit::Recorded) -> String {
    let content = request.body["messages"].as_array().and_then(|m| m.last()).map(|m| m["content"].to_string()).unwrap_or_default();
    content
}

/// The engine has finished the run that the helper's finished notice started: the session settles when a run with no prompt behind it ends,
/// and only a settle after the helper's last card counts (one before it belongs to the person's own run).
fn settled_after_the_helper_finished(log: &[UiEvent]) -> bool {
    let from = log.iter().rposition(|e| matches!(e, UiEvent::Helpers { .. })).map_or(0, |at| at + 1);
    log[from..].iter().any(|e| matches!(e, UiEvent::SessionSettled))
}

fn all_done(log: &[UiEvent]) -> bool {
    log.iter().rev().find_map(|e| if let UiEvent::Helpers { helpers } = e { Some(helpers) } else { None }).is_some_and(|h| !h.is_empty() && h.iter().all(|x| !x.can_stop))
}

// ---------------------------------------------------------------------------------------------------------------------------------

/// Item 1. A helper's spend counts against the chat's dollar limit: with a $2.00 stop level and $1.20 a priced answer (parent 1.20 + helper
/// 1.20 = 2.40) the parent's next request, which the helper's result wakes, is never sent. (Measured on the pin: with the host's own tally
/// switched off the engine's `--max-cost` also stops this, because its session figure includes a FINISHED helper; the host tally is what
/// covers a helper that is still running, from its progress frames, and the request limit below, which the engine does not have.)
///
/// The ORDER is fixed here: the helper's model answer is held back until the parent's run has ended. Left alone the engine decides, by a
/// few tens of milliseconds, whether the helper's finished notice reaches the parent inside the run that started it (the parent's next
/// request is then refused in that same run and the person's prompt ends as the limit, the test below) or after it (this test); with the
/// bundled helper agent, which answers faster than the old restricted one, a loaded computer turned that into a coin toss that this
/// test's first line lost 1 run in 5 to 3 in 5. The host answers both orders correctly (event dumps of passing and failing runs).
#[test]
fn a_helpers_money_counts_against_the_dollar_limit() {
    let Some(mut w) = world("spend", Opts { priced: true, caps: Some(UsageCaps { warn_cents: None, stop_cents: Some(200), stop_requests: None }), ..Opts::default() }) else { return };
    let hold = w.provider.hold_replies_where(lios_testkit::is_helper_request);
    assert_eq!(w.say("Please STARTHELPER:-|counter|do the work").as_deref(), Some("completed"), "the parent's own run ended before the helper answered");
    assert!(hold.wait_for_a_request(Duration::from_secs(30)), "the helper never asked its model for an answer");
    drop(hold);
    w.pump(40, approve, all_done);
    // The helper's finished notice starts a run of its own; once that run has ended (the engine refused its request) nothing more can be sent.
    assert!(w.pump(40, approve, settled_after_the_helper_finished), "the run the helper's notice started never ended");
    let woken = w.posts().iter().filter(|r| last_text(r).contains("Background job counter has completed")).count();
    assert_eq!(woken, 0, "the parent's request that the helper's result would have woken must not be sent: parent 1.20 + helper 1.20 is past $2.00");
    let done = w.last_helpers();
    assert_eq!(done.len(), 1, "{done:?}");
    assert_eq!(done[0].status, "done", "the helper itself finished: {done:?}");
    w.finish();
}

/// The other order of item 1: the helper finishes while the parent's own answer is still being waited for, so the engine hands the helper's
/// finished notice to the parent inside the run the person started. The parent's answer still arrives whole (its request was sent before
/// the helper's money counted); the request that the notice would send is refused, in that same run, and that run ends as the limit, once.
#[test]
fn a_helper_that_finishes_inside_the_parents_run_ends_that_run_as_the_limit_and_the_wake_up_is_never_sent() {
    let Some(mut w) = world("inside", Opts { priced: true, caps: Some(UsageCaps { warn_cents: None, stop_cents: Some(200), stop_requests: None }), ..Opts::default() }) else { return };
    let hold = w.provider.hold_replies_where(lios_testkit::answers_a_tool_result);
    let h = w.handle();
    let worker = std::thread::spawn(move || h.prompt("Please STARTHELPER:-|counter|do the work", Duration::from_secs(60)));
    assert!(hold.wait_for_a_request(Duration::from_secs(50)), "the parent never asked for its answer after starting the helper");
    assert!(w.pump(50, approve, all_done), "the helper did not finish while the parent waited: {:?}", w.last_helpers());
    drop(hold);
    assert!(w.pump(50, approve, |log| log.iter().any(|e| matches!(e, UiEvent::PromptResult { .. }))), "the run never ended");
    let outcome = worker.join().unwrap().unwrap();
    assert_eq!(outcome.status.as_deref(), Some("limit"), "parent 1.20 + helper 1.20 is past $2.00, so the run the helper's notice joined stops there");
    let shown: Vec<&str> = w.log.iter().filter_map(|e| if let UiEvent::PromptResult { status, .. } = e { Some(status.as_str()) } else { None }).collect();
    assert_eq!(shown, ["limit"], "one result for the person's one prompt: {:?}", w.log);
    assert!(w.log.iter().any(|e| matches!(e, UiEvent::AssistantDelta { .. })), "the parent's own answer reached the window before the stop");
    w.pump(3, approve, |_| false);
    let woken = w.posts().iter().filter(|r| last_text(r).contains("Background job counter has completed")).count();
    assert_eq!(woken, 0, "the request the helper's notice would have sent must not be sent");
    assert_eq!(w.last_helpers()[0].status, "done", "{:?}", w.last_helpers());
    w.finish();
}

/// COST, finished helper counted ONCE. Parent 1.20 + one finished helper 1.20 = 2.40, under a $3.00 stop level: the parent's request that the
/// helper's result wakes must still be sent. A tally that counted the finished helper twice (3.60) would block it.
#[test]
fn a_finished_helper_is_counted_once_against_the_dollar_limit() {
    let Some(mut w) = world("once", Opts { priced: true, caps: Some(UsageCaps { warn_cents: None, stop_cents: Some(300), stop_requests: None }), ..Opts::default() }) else { return };
    assert_eq!(w.say("Please STARTHELPER:-|counter|do the work").as_deref(), Some("completed"));
    w.pump(40, approve, all_done);
    // The request is the thing waited for, so poll for it (a loaded computer can be slow to send it) rather than sleep a fixed time.
    let end = Instant::now() + Duration::from_secs(40);
    let wake_ups = |w: &World| w.posts().iter().filter(|r| last_text(r).contains("Background job counter has completed")).count();
    while wake_ups(&w) == 0 && Instant::now() < end {
        w.pump(1, approve, |_| false);
    }
    let woken = wake_ups(&w);
    assert_eq!(woken, 1, "parent 1.20 + helper 1.20 = 2.40 is under $3.00: the wake-up request must be sent");
    w.finish();
}

/// COST, a RUNNING helper still trips the limit. The engine's own `--max-cost` counts a finished helper but cannot stop one whose request is
/// already in flight; the host's tally of helper progress frames can: parent 1.20 + a fast helper alone (1.20) passes a $1.00 stop level while a slow helper runs. (Measured: the parent's own cost reaches the host's tally only
/// when its turn ends, which is after the helpers; so this test uses a level the helper tally alone passes.)
#[test]
fn a_running_helper_is_stopped_when_the_others_take_the_chat_over_the_limit() {
    let Some(mut w) = world("running", Opts { priced: true, caps: Some(UsageCaps { warn_cents: None, stop_cents: Some(100), stop_requests: None }), ..Opts::default() }) else { return };
    w.say("Please STARTHELPER:-|slow|SLOWREPLY go;;-|fast|do the work");
    w.pump(40, approve, |log| log.iter().rev().find_map(|e| if let UiEvent::Helpers { helpers } = e { Some(helpers) } else { None }).is_some_and(|h| h.len() == 2 && h.iter().all(|x| !x.can_stop)));
    let helpers = w.last_helpers();
    let slow = helpers.iter().find(|h| h.job.contains("SLOWREPLY")).expect("the slow helper");
    assert_eq!(slow.status, "stopped", "{helpers:?}");
    assert_eq!(slow.stop_reason.as_deref(), Some("The usage limit was reached"), "{helpers:?}");
    w.finish();
}

/// The same with the request limit (F4, a valuation run's limit is one in requests): what a helper asks counts while the others still run. The
/// parent's second request and the slow helper's are held back, so only the parent's first and the fast helper's one can reach the limit of 2.
#[test]
fn a_running_helper_is_stopped_when_the_requests_of_the_others_reach_the_limit() {
    let Some(mut w) = world("requests", Opts { caps: Some(UsageCaps { warn_cents: None, stop_cents: None, stop_requests: Some(2) }), ..Opts::default() }) else { return };
    let hold = w.provider.hold_replies_where(|body| lios_testkit::answers_a_tool_result(body) || (lios_testkit::is_helper_request(body) && body["messages"].to_string().contains("SLOWREPLY")));
    let h = w.handle();
    let worker = std::thread::spawn(move || h.prompt("Please STARTHELPER:-|slow|SLOWREPLY go;;-|fast|do the work", Duration::from_secs(60)));
    let stopped = |log: &[UiEvent]| log.iter().rev().find_map(|e| if let UiEvent::Helpers { helpers } = e { Some(helpers) } else { None }).is_some_and(|h| h.iter().any(|x| x.job.contains("SLOWREPLY") && x.status == "stopped" && x.stop_reason.as_deref() == Some("The usage limit was reached")));
    assert!(w.pump(50, approve, stopped), "the fast helper's request was not counted against the limit: {:?}", w.last_helpers());
    drop(hold);
    assert!(w.pump(50, approve, |log| log.iter().any(|e| matches!(e, UiEvent::PromptResult { .. }))), "the run never ended");
    worker.join().unwrap().unwrap();
    w.finish();
}

/// The limit reached by a request of the parent while a helper waits for its answer (parent 2 + fast 1 = 3): the waiting helper is stopped too.
#[test]
fn a_waiting_helper_is_stopped_when_the_parents_request_reaches_the_limit() {
    let Some(mut w) = world("waiting", Opts { caps: Some(UsageCaps { warn_cents: None, stop_cents: None, stop_requests: Some(3) }), ..Opts::default() }) else { return };
    let hold = w.provider.hold_replies_where(|body| lios_testkit::is_helper_request(body) && body["messages"].to_string().contains("SLOWREPLY"));
    w.say("Please STARTHELPER:-|slow|SLOWREPLY go;;-|fast|do the work");
    let stopped = w.pump(40, approve, |log| log.iter().rev().find_map(|e| if let UiEvent::Helpers { helpers } = e { Some(helpers) } else { None }).is_some_and(|h| h.iter().any(|x| x.job.contains("SLOWREPLY") && x.status == "stopped")));
    let sent: Vec<String> = w.posts().iter().map(|r| last_text(r).chars().take(60).collect()).collect();
    assert!(stopped, "still waiting: {:?}\nrequests: {sent:#?}", w.last_helpers());
    drop(hold);
    w.finish();
}

fn helper_requests(w: &World, marker: &str) -> Vec<lios_testkit::Recorded> {
    w.posts().into_iter().filter(|r| r.body["messages"].to_string().contains(&format!("Complete assignment thoroughly:\\n\\n{marker}"))).collect()
}


fn live(log: &[UiEvent]) -> bool {
    log.iter().rev().find_map(|e| if let UiEvent::Helpers { helpers } = e { Some(helpers) } else { None }).is_some_and(|h| h.iter().any(|x| x.can_stop))
}

/// Pause AI while a helper runs: the helper is cancelled through the engine's own `cancel_subagent`, its card says "stopped" with the reason
/// "AI is paused", and a new helper is refused with a plain sentence.
#[test]
fn pause_ai_stops_a_running_helper_and_refuses_new_ones() {
    let Some(mut w) = world("pause", Opts::default()) else { return };
    let h = w.handle();
    let worker = std::thread::spawn(move || h.prompt("Please STARTHELPER:-|slow|SLOWREPLY go", Duration::from_secs(60)));
    assert!(w.pump(30, approve, live), "the helper never showed as running");
    let mut gov = w.permissions.governance();
    gov.read_only = true;
    w.permissions.set_governance(gov);
    w.handle().stop_everything(lios_engine::REASON_PAUSED).unwrap();
    assert!(w.pump(20, approve, |log| !live(log) && log.iter().any(|e| matches!(e, UiEvent::Helpers { .. }))), "the helper kept running");
    let _ = worker.join();
    let helpers = w.last_helpers();
    assert_eq!(helpers.len(), 1, "{helpers:?}");
    assert_eq!(helpers[0].status, "stopped", "{helpers:?}");
    assert_eq!(helpers[0].stop_reason.as_deref(), Some("AI is paused"), "{helpers:?}");
    w.pump(10, approve, |log| log.iter().any(|e| matches!(e, UiEvent::PromptResult { .. })));
    w.say("Please STARTHELPER:-|again|do the work");
    assert!(w.log.iter().any(|e| matches!(e, UiEvent::Notice { message } if message.contains("paused"))), "no plain refusal for a new helper");
    assert_eq!(w.last_helpers().len(), 1, "a second helper started while paused");
    w.finish();
}

/// An ended licence stops a running helper by itself (no Pause AI click): the host checks at every helper frame.
#[test]
fn a_licence_that_ends_stops_a_running_helper() {
    let Some(mut w) = world("lapse", Opts::default()) else { return };
    let h = w.handle();
    let worker = std::thread::spawn(move || h.prompt("Please STARTHELPER:-|slow|SLOWREPLY go", Duration::from_secs(60)));
    assert!(w.pump(30, approve, live));
    let mut gov = w.permissions.governance();
    gov.product_lapsed = true;
    w.permissions.set_governance(gov);
    assert!(w.pump(20, approve, |log| !live(log) && log.iter().any(|e| matches!(e, UiEvent::Helpers { .. }))), "the helper kept running after the licence ended");
    let _ = worker.join();
    let helpers = w.last_helpers();
    assert_eq!(helpers[0].status, "stopped", "{helpers:?}");
    assert_eq!(helpers[0].stop_reason.as_deref(), Some("The licence has ended"), "{helpers:?}");
    w.finish();
}

/// Masking: what a helper is told, thinks, does and returns reaches the screen through the chat's masker. The scripted helper echoes its job
/// back as its result, so a planted key and the workspace's real folder path in the job must not appear anywhere in any card field.
#[test]
fn a_helpers_words_are_masked_before_they_leave_the_host() {
    let Some(mut w) = world("mask", Opts::default()) else { return };
    let key = "sk-proj-abcdefghijklmnopqrstuvwxyz012345";
    let folder = w.project.to_string_lossy().into_owned();
    w.say(&format!("Please STARTHELPER:-|m|note that {key} is stored in {folder}/secret.txt"));
    w.pump(25, approve, all_done);
    let helpers = w.last_helpers();
    assert_eq!(helpers.len(), 1);
    let shown = serde_json::to_string(&helpers).unwrap();
    assert!(shown.contains("stored"), "the helper's result should still show: {shown}");
    assert!(!shown.contains(key) && !shown.contains("abcdefghijklmnopqrstuvwxyz"), "a planted key reached the host stream: {shown}");
    assert!(!shown.contains(&folder), "the workspace's real path reached the host stream: {shown}");
    w.finish();
}

/// The footer rule: a helper's finished result that holds a new figure about money carries the same line a chat answer does, since no Finance
/// Suite worked it out.
#[test]
fn a_helpers_financial_looking_result_says_it_was_not_worked_out_by_finance() {
    let Some(mut w) = world("footer", Opts::default()) else { return };
    w.say("Please STARTHELPER:-|f|the bond valuation came to 1,250,000 at a yield of 4.5%");
    w.pump(25, approve, all_done);
    let helpers = w.last_helpers();
    let result = helpers[0].result.clone().unwrap_or_default();
    assert!(result.contains(lios_engine::answer_source::NOT_BY_FINANCE), "{result}");
    w.finish();
}

/// Route: in a read-only (plan) chat no helper starts at all, so no route to a change exists.
#[test]
fn a_read_only_chat_starts_no_helper() {
    let Some(mut w) = world("plan", Opts { ask_for_everything: true, ..Opts::default() }) else { return };
    w.permissions.set(lios_engine::PermissionMode::Plan);
    w.say("Please STARTHELPER:-|r|TOOLCALL:write:plan.txt");
    w.pump(5, approve, |_| false);
    assert!(w.last_helpers().is_empty());
    assert!(!w.project.join("plan.txt").exists());
    assert!(w.log.iter().any(|e| matches!(e, UiEvent::Notice { message } if message.contains("read-only"))));
    w.finish();
}

/// The Stop buttons: one helper stopped by the person says so on its card (the engine's `cancel_subagent` does the stopping).
#[test]
fn the_person_can_stop_one_helper() {
    let Some(mut w) = world("stop", Opts::default()) else { return };
    let h = w.handle();
    let worker = std::thread::spawn(move || h.prompt("Please STARTHELPER:-|slow|SLOWREPLY go", Duration::from_secs(60)));
    assert!(w.pump(30, approve, live));
    let id = w.last_helpers().iter().find(|x| x.can_stop).map(|x| x.id.clone()).unwrap();
    w.handle().stop_helper(&id).unwrap();
    assert!(w.pump(20, approve, |log| !live(log)));
    let _ = worker.join();
    let helpers = w.last_helpers();
    assert_eq!((helpers[0].status.as_str(), helpers[0].stop_reason.as_deref()), ("stopped", Some("You stopped it")), "{helpers:?}");
    w.finish();
}

/// R17: a helper in the middle of a long command (the card's Stop must end it, not leave it to run to Done). The helper's own words say "run this
/// command"; the command would take a minute.
#[test]
fn stopping_a_helper_that_is_running_a_long_command_ends_it_long_before_the_command_would() {
    let Some(mut w) = world("stop-long", Opts { shell: true, ..Opts::default() }) else { return };
    // A length only this run uses: any other program's `sleep` is not this helper's.
    let command = format!("sleep 60.{}", std::process::id());
    let asks = format!("TOOLCALL:bash:{command}");
    let h = w.handle();
    let worker = std::thread::spawn({ let asks = asks.clone(); move || h.prompt(&format!("Please STARTHELPER:-|longcmd|{asks}"), Duration::from_secs(120)) });
    assert!(w.pump(30, approve, live), "the helper never showed as running");
    // Let the helper reach its command.
    assert!(w.pump(30, approve, |log| log.iter().any(|e| matches!(e, UiEvent::Helpers { helpers } if helpers.iter().any(|x| x.steps.iter().any(|s| s.text.contains("sleep"))))) ), "the helper never reached its command: {:?}", w.last_helpers());
    let id = w.last_helpers().iter().find(|x| x.can_stop).map(|x| x.id.clone()).unwrap();
    let asked = Instant::now();
    w.handle().stop_helper(&id).unwrap();
    let ended = w.pump(20, approve, |log| !live(log));
    eprintln!("the helper ended after the stop: {ended} in {:?}; cards: {:?}", asked.elapsed(), w.last_helpers());
    assert!(ended, "the helper kept running 20 s after Stop: {:?}", w.last_helpers());
    let helpers = w.last_helpers();
    assert_eq!(helpers[0].status, "stopped", "{helpers:?}");
    // The card says stopped; the work must be stopped too: the command is not left running, and the helper makes no further requests.
    let requests = helper_requests(&w, &asks).len();
    std::thread::sleep(Duration::from_secs(3));
    let left = std::process::Command::new("pgrep").args(["-f", &command]).output().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_owned()).unwrap_or_default();
    eprintln!("commands left running after Stop: {left:?}; helper requests {requests} -> {}", helper_requests(&w, &asks).len());
    assert!(left.is_empty(), "the helper's command is still running: {left}");
    assert_eq!(helper_requests(&w, &asks).len(), requests, "the helper went on talking to the model after Stop");
    w.pump(5, approve, |log| log.iter().any(|e| matches!(e, UiEvent::PromptResult { .. })));
    let after = w.last_helpers();
    assert_eq!(after[0].status, "stopped", "the card came back to life: {after:?}");
    let _ = worker.join();
    w.finish();
}

/// A Stop the engine cannot carry out is an error the card shows, not a click that seems to have worked.
#[test]
fn stopping_a_helper_the_engine_does_not_have_says_so() {
    let Some(w) = world("stop-unknown", Opts::default()) else { return };
    let refused = w.handle().stop_helper("no-such-helper");
    assert!(matches!(refused, Err(lios_engine::EngineError::Refused(_))), "{refused:?}");
    w.finish();
}

fn helper_saw(w: &World, marker: &str, text: &str) -> bool {
    helper_requests(w, marker).iter().any(|r| r.body["messages"].to_string().contains(text))
}


/// Parity: a helper started through `task` is the engine's own bundled agent with the bundled agent's own tool list. It can write a file in the
/// workspace with no card, and it is offered the tools the engine gives that agent (not a short list of ours).
#[test]
fn a_helper_is_the_bundled_task_agent_with_its_own_tools_and_can_write_a_file() {
    let Some(mut w) = world("bundled-task", Opts::default()) else { return };
    w.say("Please STARTHELPER:-|w|TOOLCALL:write:helper-wrote.txt");
    w.pump(30, |d| panic!("a helper's step asked the person: {d:?}"), all_done);
    assert!(w.project.join("helper-wrote.txt").exists(), "the bundled task agent writes in the workspace");
    let seen: Vec<Vec<String>> = helper_requests(&w, "TOOLCALL:write:helper-wrote.txt").iter().filter_map(tools_of).collect();
    assert!(!seen.is_empty(), "the helper made no model request");
    for tools in seen {
        for name in ["read", "write", "edit", "grep", "bash"] {
            assert!(tools.iter().any(|t| t == name), "{name} is in the bundled agent's own tool list: {tools:?}");
        }
    }
    let helpers = w.last_helpers();
    assert_eq!(helpers.len(), 1, "the Helpers card still shows it: {helpers:?}");
    w.finish();
}

/// LIVE: a helper's card is shown while the helper is still working, not only once it is done. The helper's model answer is held back, so
/// anything the window knows about the helper at that moment came from the engine's live lifecycle and progress frames (subscription level
/// `progress`): the first card ever shown says "working", can be stopped, names the agent and the job, and the file does not exist yet. When the
/// answer is let go the same card settles to "done" and the file is there. A host that only learned of helpers at the end, or never (the
/// subscription not made, a frame not recognised), fails the wait for the first card. (The job's own words reach the card with the helper's
/// first progress frame, so the card names the job once the helper has done something; the live card before that carries the agent's name.)
///
/// What the real run of 20 Dec showed with this: a helper card needs a helper. The real model answered "Use a helper to create a file" by
/// writing the file itself, because the engine's own prompt says never to delegate one slice; asked for two slices it started two helpers and
/// both cards showed (the Helpers tab and the "2 helpers working" line).
#[test]
fn a_helper_card_shows_while_the_helper_is_still_working_and_settles_when_it_ends() {
    let Some(mut w) = world("live-card", Opts::default()) else { return };
    let hold = w.provider.hold_replies_where(lios_testkit::is_helper_request);
    let h = w.handle();
    let worker = std::thread::spawn(move || h.prompt("Please STARTHELPER:-|w|TOOLCALL:write:live-note.txt", Duration::from_secs(60)));
    assert!(hold.wait_for_a_request(Duration::from_secs(40)), "the helper never asked its model for an answer");
    assert!(w.pump(20, approve, live), "no card showed a helper at work while it was working: {:?}", w.snapshots());
    let working = w.last_helpers();
    assert_eq!(working.len(), 1, "{working:?}");
    assert_eq!((working[0].status.as_str(), working[0].can_stop, working[0].agent.as_str()), ("working", true, "task"), "{working:?}");
    assert!(!w.project.join("live-note.txt").exists(), "the helper has not answered yet");
    assert_eq!(w.snapshots().first().map(|s| s[0].status.as_str()), Some("working"), "the first card ever shown was already the live one");
    drop(hold);
    assert!(w.pump(40, approve, all_done), "the card never settled: {:?}", w.last_helpers());
    let done = w.last_helpers();
    assert_eq!((done[0].status.as_str(), done[0].can_stop), ("done", false), "{done:?}");
    assert!(done[0].job.contains("live-note.txt"), "the settled card names the job: {done:?}");
    assert!(w.project.join("live-note.txt").exists(), "the helper wrote its file");
    let _ = worker.join();
    w.finish();
}

/// Parity: the engine's other bundled agents (scout, reviewer, security-reviewer, sonic) are available and run with their own tool lists.
#[test]
fn the_bundled_scout_agent_is_available_and_has_its_own_tool_list() {
    let Some(mut w) = world("bundled-scout", Opts::default()) else { return };
    w.say("Please STARTHELPER:scout|s|just look around");
    w.pump(30, approve, all_done);
    let helpers = w.last_helpers();
    assert_eq!(helpers.len(), 1, "a scout helper started: {helpers:?}");
    let seen: Vec<Vec<String>> = helper_requests(&w, "just look around").iter().filter_map(tools_of).collect();
    assert!(!seen.is_empty(), "the scout made no model request");
    assert!(seen[0].iter().any(|t| t == "read"), "{:?}", seen[0]);
    w.finish();
}
