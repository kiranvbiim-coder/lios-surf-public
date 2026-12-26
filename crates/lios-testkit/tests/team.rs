//! Team mode on the REAL pinned engine with the scripted model: helper depth, the plan card that holds every start, the person's lower
//! limit, and the product's stops at both depths.

mod common;

use std::time::{Duration, Instant};

use common::World;
use lios_engine::{Dialog, DialogAnswer, EndpointConfig, EngineProcess, HelperView, LaunchConfig, ModelRef, Permissions, Profile, Secret, TeamMode, UiEvent, usage_caps::UsageCaps};
use lios_testkit::{Provider, Recorded};

const NESTED: &str = "Please STARTHELPER:-|Lead|STARTHELPER:-|Under|SLOWREPLY go";

#[derive(Default)]
struct Opts {
    team: Option<TeamMode>,
}

fn on() -> Opts {
    Opts { team: Some(TeamMode::default()), ..Opts::default() }
}

fn world(name: &str, opts: Opts) -> Option<World> {
    let binary = common::engine()?;
    let root = std::env::temp_dir().join(format!("lios-team-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let (project, outside) = (root.join("project"), root.join("outside"));
    std::fs::create_dir_all(&project).unwrap();
    std::fs::create_dir_all(&outside).unwrap();
    let project = project.canonicalize().unwrap();
    let provider = Provider::start().unwrap();
    let profile = Profile::create(&root.join("profile")).unwrap();
    let endpoint = EndpointConfig { provider: "fixture".into(), model_id: "lios-fixture".into(), model_name: "fixture".into(), base_url: provider.base_url(), context_window: 200_000_000, max_tokens: 1_000 };
    profile.write_endpoint(&endpoint).unwrap();
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let permissions = Permissions::default();
    permissions.set_governance(profile.governance());
    let permissions = permissions.with_team_mode(opts.team);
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
    Some(World { permissions, root, project, outside, profile, provider, process, events, log: Default::default() })
}

/// Reads events until `done` or the time runs out; plan cards are answered with `plan`, anything else approved.
fn pump(w: &World, seconds: u64, plan: Option<&str>, done: impl Fn(&[UiEvent]) -> bool) -> bool {
    let end = Instant::now() + Duration::from_secs(seconds);
    let handle = w.process.handle();
    while Instant::now() < end {
        if done(&w.log.borrow()) {
            return true;
        }
        let Ok(event) = w.events.recv_timeout(Duration::from_millis(100)) else { continue };
        if let UiEvent::Dialog { id, dialog } = &event {
            let answer = match (dialog, plan) {
                (Dialog::Team { .. }, Some("cancel")) => Some(DialogAnswer::Cancel),
                (Dialog::Team { .. }, Some(value)) => Some(DialogAnswer::Value { value: value.to_owned() }),
                (Dialog::Team { .. }, None) => None,
                _ => Some(DialogAnswer::Value { value: "Approve".into() }),
            };
            if let Some(answer) = answer {
                handle.answer_dialog(id, answer).unwrap();
            }
        }
        w.log.borrow_mut().push(event);
    }
    done(&w.log.borrow())
}

/// Sends a prompt on its own thread and returns at once; events are read by `pump`.
fn send(w: &World, text: &str) -> std::thread::JoinHandle<()> {
    let handle = w.process.handle();
    let text = text.to_owned();
    std::thread::spawn(move || {
        let _ = handle.prompt(&text, Duration::from_secs(90));
    })
}

fn results(log: &[UiEvent]) -> usize {
    log.iter().filter(|e| matches!(e, UiEvent::PromptResult { .. })).count()
}

fn helpers(log: &[UiEvent]) -> Vec<HelperView> {
    log.iter().rev().find_map(|e| if let UiEvent::Helpers { helpers } = e { Some(helpers.clone()) } else { None }).unwrap_or_default()
}

fn cards(log: &[UiEvent]) -> Vec<Dialog> {
    log.iter().filter_map(|e| if let UiEvent::Dialog { dialog: d @ Dialog::Team { .. }, .. } = e { Some(d.clone()) } else { None }).collect()
}

fn posts(w: &World) -> Vec<Recorded> {
    w.provider.requests().into_iter().filter(|r| r.method == "POST").collect()
}

/// The model requests helpers made whose job starts with `marker`: the request's first user message is that assignment (a parent's first is the person's prompt).
fn of_helper(w: &World, marker: &str) -> Vec<Recorded> {
    let start = format!("Complete assignment thoroughly:\n\n{marker}");
    let assigned = |m: &serde_json::Value| m["role"] == "user" && match &m["content"] {
        serde_json::Value::String(text) => text.contains(&start),
        serde_json::Value::Array(parts) => parts.iter().any(|p| p["text"].as_str().is_some_and(|t| t.contains(&start))),
        _ => false,
    };
    posts(w).into_iter().filter(|r| r.body["messages"].as_array().is_some_and(|m| m.iter().find(|m| m["role"] == "user").is_some_and(assigned))).collect()
}

fn helper_requests(w: &World) -> usize {
    of_helper(w, "").len()
}

fn has_task_tool(r: &Recorded) -> bool {
    r.body["tools"].as_array().is_some_and(|t| t.iter().any(|t| t["function"]["name"] == "task"))
}

fn model_saw(w: &World, text: &str) -> bool {
    posts(w).iter().any(|r| r.body["messages"].to_string().contains(text))
}

fn finish(w: World) {
    let report = w.process.shutdown(Duration::from_secs(15));
    assert!(lios_testkit::shut_down_cleanly_report!(report), "engine did not shut down cleanly: {report:?}\n{}", lios_testkit::engine_logs(&w.root));
    let _ = std::fs::remove_dir_all(w.root);
}

#[test]
fn off_is_as_before_depth_one_no_card_no_rule_no_hook() {
    let Some(w) = world("off", Opts::default()) else { return };
    let worker = send(&w, "Please STARTHELPER:-|Lead|STARTHELPER:-|Under|note it");
    assert!(pump(&w, 60, None, |log| { let h = helpers(log); !h.is_empty() && h.iter().all(|h| !h.can_stop) && results(log) > 0 }), "{:?}", w.log.borrow());
    pump(&w, 3, None, |_| false);
    let _ = worker.join();
    assert!(cards(&w.log.borrow()).is_empty());
    assert!(!model_saw(&w, "Team mode is on") && !w.profile.root().join("config/team").exists());
    let overlay = std::fs::read_to_string(w.profile.root().join("config/launch-tools.yml")).unwrap();
    assert!(!overlay.contains("task:"), "{overlay}");
    assert!(helpers(&w.log.borrow()).iter().all(|h| h.name == "Lead"), "named by the engine with Team mode off too");
    assert_eq!(helpers(&w.log.borrow()).len(), 1, "a helper cannot start a helper: {:?}", helpers(&w.log.borrow()));
    let lead = of_helper(&w, "STARTHELPER:-|Under|note it");
    assert!(!lead.is_empty() && lead.iter().all(|r| !has_task_tool(r)), "a helper is not even offered the task tool");
    assert!(of_helper(&w, "note it").is_empty());
    finish(w);
}

#[test]
fn nothing_starts_before_start_and_then_a_lead_starts_its_own_helper() {
    let Some(w) = world("on", on()) else { return };
    let worker = send(&w, "Please STARTHELPER:-|Lead|STARTHELPER:-|Under|note it Files: notes.md");
    assert!(pump(&w, 60, None, |log| !cards(log).is_empty()), "no plan card: {:?}", w.log.borrow());
    pump(&w, 4, None, |_| false);
    assert_eq!(helper_requests(&w), 0, "a helper asked its model before Start");
    assert!(helpers(&w.log.borrow()).is_empty());
    let Some(Dialog::Team { helpers: planned, most }) = cards(&w.log.borrow()).pop() else { panic!() };
    assert_eq!((planned.len(), most, planned[0].name.as_str(), planned[0].files.as_deref()), (1, 8, "Lead", Some("notes.md")), "{planned:?}");
    let id = w.log.borrow().iter().find_map(|e| if let UiEvent::Dialog { id, .. } = e { Some(id.clone()) } else { None }).unwrap();
    w.process.handle().answer_dialog(&id, DialogAnswer::Value { value: "start".into() }).unwrap();
    assert!(pump(&w, 90, None, |log| { let h = helpers(log); h.len() == 2 && h.iter().all(|h| !h.can_stop) }), "lead and its helper: {:?}", helpers(&w.log.borrow()));
    let names: Vec<_> = helpers(&w.log.borrow()).into_iter().map(|h| h.name).collect();
    assert!(names.contains(&"Lead".to_owned()) && names.contains(&"Lead.Under".to_owned()), "{names:?}");
    assert!(of_helper(&w, "STARTHELPER:-|Under|note it").iter().any(has_task_tool), "the lead is offered the task tool");
    assert!(!of_helper(&w, "note it").is_empty(), "the lead's helper ran");
    let _ = worker.join();
    finish(w);
}

#[test]
fn cancel_starts_nothing() {
    let Some(w) = world("cancel", on()) else { return };
    let worker = send(&w, "Please STARTHELPER:-|a|do the work;;-|b|do more work");
    assert!(pump(&w, 60, Some("cancel"), |log| !cards(log).is_empty() && results(log) > 0), "{:?}", w.log.borrow());
    pump(&w, 4, Some("cancel"), |_| false);
    let _ = worker.join();
    assert_eq!(helper_requests(&w), 0);
    assert!(helpers(&w.log.borrow()).is_empty(), "{:?}", helpers(&w.log.borrow()));
    assert_eq!(cards(&w.log.borrow()).len(), 1);
    finish(w);
}

#[test]
fn a_change_sends_the_words_back_and_starts_nothing() {
    let Some(w) = world("change", on()) else { return };
    let worker = send(&w, "Please STARTHELPER:-|a|do the work");
    assert!(pump(&w, 60, Some("change:only read, write nothing"), |log| !cards(log).is_empty() && results(log) > 0), "{:?}", w.log.borrow());
    pump(&w, 4, None, |_| false);
    let _ = worker.join();
    assert_eq!(helper_requests(&w), 0);
    assert!(model_saw(&w, "only read, write nothing"), "the words reached the model");
    finish(w);
}

#[test]
fn a_lowered_limit_is_held_at_both_depths() {
    let Some(w) = world("lower", on()) else { return };
    let worker = send(&w, "Please STARTHELPER:-|a|do the work;;-|b|do more work");
    assert!(pump(&w, 60, Some("start:1"), |log| !cards(log).is_empty() && results(log) > 0), "{:?}", w.log.borrow());
    let _ = worker.join();
    assert_eq!(helper_requests(&w), 0, "two were planned, one allowed: nothing starts");
    assert!(model_saw(&w, "at most 1 helpers"));
    let worker = send(&w, "Again STARTHELPER:-|c|do the work;;-|d|do more work");
    assert!(pump(&w, 60, None, |log| results(log) > 1), "{:?}", w.log.borrow());
    let _ = worker.join();
    assert_eq!((cards(&w.log.borrow()).len(), helper_requests(&w)), (1, 0), "over the limit never reaches a card");
    // One lead is allowed; its own helper would be the second.
    let worker = send(&w, "Now STARTHELPER:-|Lead|STARTHELPER:-|Under|note it");
    assert!(pump(&w, 90, Some("start"), |log| { let h = helpers(log); !h.is_empty() && h.iter().all(|h| !h.can_stop) && results(log) > 2 }), "{:?}", w.log.borrow());
    pump(&w, 4, None, |_| false);
    let _ = worker.join();
    assert!(matches!(cards(&w.log.borrow()).last(), Some(Dialog::Team { most: 1, .. })));
    assert!(of_helper(&w, "note it").is_empty(), "the second helper must not run");
    assert!(model_saw(&w, "allows at most 1 helpers for this job"), "the lead was told why");
    finish(w);
}

fn pause_or_lapse(name: &str, reason: &str, lapse: bool) {
    let Some(w) = world(name, on()) else { return };
    let worker = send(&w, NESTED);
    assert!(pump(&w, 90, Some("start"), |log| helpers(log).iter().filter(|h| h.can_stop).count() == 2), "lead and sub-helper at work: {:?}", helpers(&w.log.borrow()));
    let start = Instant::now();
    while of_helper(&w, "SLOWREPLY go").is_empty() && start.elapsed() < Duration::from_secs(30) {
        pump(&w, 1, None, |_| false);
    }
    assert!(!of_helper(&w, "SLOWREPLY go").is_empty(), "the sub-helper never asked its model");
    let mut gov = w.permissions.governance();
    if lapse {
        // No click: the host's own watch finds it.
        gov.product_lapsed = true;
        w.permissions.set_governance(gov);
    } else {
        gov.read_only = true;
        w.permissions.set_governance(gov);
        w.process.handle().stop_everything(reason).unwrap();
    }
    assert!(pump(&w, 30, None, |log| helpers(log).iter().all(|h| !h.can_stop)), "{:?}", helpers(&w.log.borrow()));
    let after = helpers(&w.log.borrow());
    assert_eq!(after.len(), 2, "{after:?}");
    assert!(after.iter().all(|h| h.status == "stopped" && h.stop_reason.as_deref() == Some(reason)), "{after:?}");
    pump(&w, 3, None, |_| false);
    let requests = helper_requests(&w);
    pump(&w, 5, None, |_| false);
    assert_eq!(helper_requests(&w), requests, "a stopped helper went on talking to the model");
    let _ = worker.join();
    finish(w);
}

#[test]
fn pause_ai_stops_helpers_at_both_depths() {
    pause_or_lapse("pause", lios_engine::REASON_PAUSED, false);
}

#[test]
fn an_ended_licence_stops_helpers_at_both_depths() {
    pause_or_lapse("lapse", lios_engine::REASON_LICENCE, true);
}

#[test]
fn every_helper_at_both_depths_is_counted_once_against_the_limit() {
    let Some(w) = world("count", on()) else { return };
    let worker = send(&w, "Please STARTHELPER:-|Lead|STARTHELPER:-|Under|note it");
    assert!(pump(&w, 90, Some("start"), |log| { let h = helpers(log); h.len() == 2 && h.iter().all(|h| !h.can_stop) }));
    pump(&w, 8, None, |_| false);
    let _ = worker.join();
    // Every request of the chat and of both helpers (the engine's side requests, such as a chat title, carry no tools).
    let made = posts(&w).iter().filter(|r| r.body["tools"].as_array().is_some_and(|t| !t.is_empty())).count() as u32;
    assert!(!of_helper(&w, "note it").is_empty());
    let handle = w.process.handle();
    let limit = |stop| handle.set_usage_caps(UsageCaps { warn_cents: None, stop_cents: None, stop_requests: Some(stop) });
    limit(made + 1);
    assert_eq!(handle.prompt("one more", Duration::from_secs(30)).unwrap().status.as_deref(), Some("completed"), "nothing is counted twice ({made} made)");
    assert_eq!(handle.prompt("and another", Duration::from_secs(30)).unwrap().status.as_deref(), Some("limit_requests"), "every one of the {made} requests is counted");
    finish(w);
}

#[test]
fn a_quiet_helper_is_asked_once_and_then_the_person_is_asked() {
    let Some(w) = world("stuck", Opts { team: Some(TeamMode { stuck_after: Duration::from_secs(3), ..TeamMode::default() }), ..Opts::default() }) else { return };
    let hold = w.provider.hold_replies_where(lios_testkit::is_helper_request);
    let worker = send(&w, "Please STARTHELPER:-|slow|do the work");
    assert!(pump(&w, 60, Some("start"), |log| helpers(log).iter().any(|h| h.status == "stuck")), "{:?}", helpers(&w.log.borrow()));
    assert!(w.log.borrow().iter().any(|e| matches!(e, UiEvent::Notice { message } if message.contains("slow has not moved"))), "the person is asked");
    assert!(helpers(&w.log.borrow())[0].can_stop);
    drop(hold);
    assert!(pump(&w, 60, None, |log| helpers(log).iter().all(|h| h.status == "done")), "{:?}", helpers(&w.log.borrow()));
    assert!(model_saw(&w, "You have not moved for a while"), "it was asked once to carry on");
    let _ = worker.join();
    finish(w);
}

#[test]
fn an_unanswered_card_starts_nothing_however_long_it_waits() {
    let Some(w) = world("unanswered", on()) else { return };
    let worker = send(&w, "Please STARTHELPER:-|a|do the work;;-|b|TOOLCALL:write:never.txt");
    assert!(pump(&w, 60, None, |log| !cards(log).is_empty()), "no plan card: {:?}", w.log.borrow());
    pump(&w, 75, None, |_| false);
    assert_eq!(helper_requests(&w), 0);
    assert!(helpers(&w.log.borrow()).is_empty() && !w.project.join("never.txt").exists());
    assert_eq!(results(&w.log.borrow()), 0, "the turn is still waiting for the person");
    assert!(!w.log.borrow().iter().any(|e| matches!(e, UiEvent::DialogClosed { .. })), "the card is still up");
    w.process.handle().abort().unwrap();
    pump(&w, 30, None, |log| results(log) > 0);
    let _ = worker.join();
    assert_eq!(helper_requests(&w), 0);
    finish(w);
}

/// Both levels at work, then one of the person's stops.
fn stopped_by_the_person(name: &str, stop: impl FnOnce(&lios_engine::EngineHandle, &[HelperView])) {
    let Some(w) = world(name, on()) else { return };
    let worker = send(&w, NESTED);
    assert!(pump(&w, 90, Some("start"), |log| helpers(log).iter().filter(|h| h.can_stop).count() == 2), "{:?}", helpers(&w.log.borrow()));
    let start = Instant::now();
    while of_helper(&w, "SLOWREPLY go").is_empty() && start.elapsed() < Duration::from_secs(30) {
        pump(&w, 1, None, |_| false);
    }
    assert!(!of_helper(&w, "SLOWREPLY go").is_empty());
    stop(&w.process.handle(), &helpers(&w.log.borrow()));
    assert!(pump(&w, 10, None, |log| { let h = helpers(log); h.len() == 2 && h.iter().all(|h| !h.can_stop) }), "{:?}", helpers(&w.log.borrow()));
    let after = helpers(&w.log.borrow());
    assert!(after.iter().all(|h| h.status == "stopped"), "{after:?}");
    pump(&w, 3, None, |_| false);
    let requests = helper_requests(&w);
    pump(&w, 5, None, |_| false);
    assert_eq!(helper_requests(&w), requests, "a stopped helper went on talking to the model");
    let _ = worker.join();
    finish(w);
}

#[test]
fn stop_all_ends_both_levels() {
    stopped_by_the_person("stop-all", |h, _| h.stop_all_helpers(lios_engine::REASON_PERSON).unwrap());
}

#[test]
fn stop_on_a_lead_ends_its_own_helper_too() {
    stopped_by_the_person("stop-lead", |h, cards| h.stop_helper(&cards.iter().find(|c| c.name == "Lead").unwrap().id).unwrap());
}

#[test]
fn stop_on_the_chat_ends_both_levels() {
    stopped_by_the_person("stop-chat", |h, _| h.stop_everything(lios_engine::REASON_PERSON).unwrap());
}

/// A second engine on the first one's profile and model: a second chat of the same app.
fn second_chat(w: (&Profile, &std::path::Path, &Permissions), team: Option<TeamMode>) -> (EngineProcess, lios_engine::EventReceiver) {
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let (process, events) = EngineProcess::start(LaunchConfig {
        binary: common::engine().unwrap(),
        profile: w.0.clone(),
        cwd: Some(w.1.to_owned()),
        model: Some(model.clone()),
        api_key: Some(Secret::new("synthetic-not-a-secret")),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: w.2.with_team_mode(team),
    })
    .unwrap();
    process.handle().open_session(&w.0.sessions_dir(), Some(&model), None).unwrap();
    (process, events)
}

/// Drives the second chat until its turn ends.
fn run_second(chat: &(EngineProcess, lios_engine::EventReceiver), text: &str) -> Vec<UiEvent> {
    let handle = chat.0.handle();
    let text = text.to_owned();
    let worker = std::thread::spawn(move || handle.prompt(&text, Duration::from_secs(90)));
    let mut log = Vec::new();
    let end = Instant::now() + Duration::from_secs(90);
    // The turn can end before the first word of its helper comes: no helper yet is not "all have ended".
    while Instant::now() < end && !(results(&log) > 0 && !helpers(&log).is_empty() && helpers(&log).iter().all(|h| !h.can_stop)) {
        let Ok(event) = chat.1.recv_timeout(Duration::from_millis(100)) else { continue };
        if let UiEvent::Dialog { id, dialog: Dialog::Team { .. } } = &event {
            chat.0.handle().answer_dialog(id, DialogAnswer::Value { value: "start".into() }).unwrap();
        }
        log.push(event);
    }
    let _ = worker.join();
    log
}

#[test]
fn a_start_in_one_chat_allows_nothing_in_another() {
    let Some(w) = world("two-chats", on()) else { return };
    let hold = w.provider.hold_replies_where(|body| body["messages"].as_array().is_some_and(|m| m.iter().find(|m| m["role"] == "user").is_some_and(|m| m["content"].to_string().contains("Complete assignment thoroughly:\\n\\nSTARTHELPER:-|UnderA"))));
    let worker = send(&w, "Please STARTHELPER:-|LeadA|STARTHELPER:-|UnderA|note from A");
    assert!(pump(&w, 60, Some("start:1"), |_| false) || hold.wait_for_a_request(Duration::from_secs(1)), "the lead in A never ran");
    let other = second_chat((&w.profile, &w.outside, &w.permissions), Some(TeamMode::default()));
    run_second(&other, "Please STARTHELPER:-|b|note from B");
    assert!(!of_helper(&w, "note from B").is_empty());
    drop(hold);
    pump(&w, 30, None, |log| helpers(log).iter().all(|h| !h.can_stop) && results(log) > 0);
    pump(&w, 4, None, |_| false);
    let _ = worker.join();
    assert!(of_helper(&w, "note from A").is_empty(), "A allowed one helper; B's Start must not give it a second");
    let _ = other.0.shutdown(Duration::from_secs(10));
    let folders = |w: &World| std::fs::read_dir(w.profile.root().join("config/team")).map_or(0, |d| d.count());
    assert_eq!(folders(&w), 1, "a chat's own folder goes with its engine");
    let root = w.profile.root().to_owned();
    let _ = w.process.shutdown(Duration::from_secs(15));
    assert_eq!(std::fs::read_dir(root.join("config/team")).map_or(0, |d| d.count()), 0);
    let _ = std::fs::remove_dir_all(w.root);
}

#[test]
fn a_team_chat_and_a_normal_chat_started_together_keep_their_own_depth() {
    let Some(w) = world("together", Opts::default()) else { return };
    let (team, normal) = std::thread::scope(|s| {
        let parts = (&w.profile, w.outside.as_path(), &w.permissions);
        let team = s.spawn(move || second_chat(parts, Some(TeamMode::default())));
        let normal = s.spawn(move || second_chat(parts, None));
        (team.join().unwrap(), normal.join().unwrap())
    });
    let lead = run_second(&team, "Please STARTHELPER:-|T|STARTHELPER:-|TU|team note");
    let plain = run_second(&normal, "Please STARTHELPER:-|N|STARTHELPER:-|NU|plain note");
    assert!(helpers(&lead).len() == 2 && !of_helper(&w, "team note").is_empty(), "{:?}", helpers(&lead));
    assert!(helpers(&plain).len() == 1 && of_helper(&w, "plain note").is_empty(), "{:?}", helpers(&plain));
    assert!(of_helper(&w, "STARTHELPER:-|NU").iter().all(|r| !has_task_tool(r) && !r.body["messages"].to_string().contains("Team mode is on")));
    let _ = team.0.shutdown(Duration::from_secs(10));
    let _ = normal.0.shutdown(Duration::from_secs(10));
    finish(w);
}

#[test]
fn a_hook_that_does_not_load_means_no_team_mode_and_says_so() {
    let Some(w) = world("broken", Opts { team: Some(TeamMode { broken_hook: true, ..TeamMode::default() }), ..Opts::default() }) else { return };
    assert!(!w.process.handle().team_on());
    let worker = send(&w, "Please STARTHELPER:-|Lead|STARTHELPER:-|Under|note it");
    assert!(pump(&w, 60, None, |log| results(log) > 0 && !helpers(log).is_empty() && helpers(log).iter().all(|h| !h.can_stop)), "{:?}", w.log.borrow());
    pump(&w, 3, None, |_| false);
    let _ = worker.join();
    assert!(of_helper(&w, "note it").is_empty(), "no second level without the hook");
    assert!(cards(&w.log.borrow()).is_empty() && !model_saw(&w, "Team mode is on"));
    assert!(w.log.borrow().iter().any(|e| matches!(e, UiEvent::Notice { message } if message.contains("Helpers could not be switched on"))), "{:?}", w.log.borrow());
    finish(w);
}

#[test]
fn a_depth_the_person_set_themselves_is_kept_in_team_mode() {
    let Some(w) = world("own-depth", Opts::default()) else { return };
    let store = lios_engine::ConfigStore::new(common::engine().unwrap(), w.profile.clone());
    store.set("task.maxRecursionDepth", &serde_json::json!(1)).unwrap();
    let chat = second_chat((&w.profile, &w.outside, &w.permissions), Some(TeamMode::default()));
    let log = run_second(&chat, "Please STARTHELPER:-|Lead|STARTHELPER:-|Under|note it");
    assert!(helpers(&log).len() == 1 && of_helper(&w, "note it").is_empty(), "{:?}", helpers(&log));
    let other = chat.0.shutdown(Duration::from_secs(10));
    assert!(lios_testkit::shut_down_cleanly_report!(other), "the chat that worked did not end in time: {other:?}\n{}", lios_testkit::engine_logs(&w.root));
    finish(w);
}

/// Two `task` calls in one message from the main chat, both cards answered with Start while no helper has finished.
fn two_plans_at_once(name: &str, limit: u32) -> (World, usize) {
    let w = world(name, on()).unwrap();
    let hold = w.provider.hold_replies_where(lios_testkit::is_helper_request);
    let call = |a: &str, b: &str| serde_json::json!({"context": "c", "tasks": [
        {"task": format!("job {a}"), "solutionSpace": "s", "name": a}, {"task": format!("job {b}"), "solutionSpace": "s", "name": b}]});
    let worker = send(&w, &format!("Please TWOCALLS:task {};;{}", call("a1", "a2"), call("b1", "b2")));
    let answer = format!("start:{limit}");
    assert!(pump(&w, 60, Some(&answer), |log| cards(log).len() == 2), "two cards: {:?}", w.log.borrow());
    pump(&w, 8, Some(&answer), |_| false);
    drop(hold);
    pump(&w, 60, Some(&answer), |log| results(log) > 0 && !helpers(log).is_empty() && helpers(log).iter().all(|h| !h.can_stop));
    pump(&w, 5, Some(&answer), |_| false);
    let _ = worker.join();
    let ran = ["a1", "a2", "b1", "b2"].iter().filter(|n| !of_helper(&w, &format!("job {n}")).is_empty()).count();
    (w, ran)
}

#[test]
fn two_plans_at_once_share_the_persons_limit() {
    let (w, ran) = two_plans_at_once("twice-4", 4);
    assert_eq!(ran, 4, "both plans fit");
    finish(w);
}

#[test]
fn a_second_plan_that_would_pass_the_limit_is_refused_and_the_first_starts_whole() {
    let (w, ran) = two_plans_at_once("twice-3", 3);
    assert_eq!(ran, 2, "{:?}", helpers(&w.log.borrow()));
    assert!(!of_helper(&w, "job a1").is_empty() && !of_helper(&w, "job a2").is_empty(), "the first plan's two");
    assert!(model_saw(&w, "at most 3 helpers"));
    finish(w);
}

#[test]
fn a_start_pressed_twice_or_after_stop_allows_nothing_more() {
    let Some(w) = world("late", on()) else { return };
    let gate = || std::fs::read_dir(w.profile.root().join("config/team")).unwrap().flatten().any(|d| d.path().join("gate.json").exists());
    let id_of = |log: &[UiEvent]| log.iter().rev().find_map(|e| if let UiEvent::Dialog { id, dialog: Dialog::Team { .. } } = e { Some(id.clone()) } else { None }).unwrap();
    let start = || DialogAnswer::Value { value: "start".into() };
    let worker = send(&w, "Please STARTHELPER:-|a|do the work");
    assert!(pump(&w, 60, None, |log| !cards(log).is_empty()));
    let id = id_of(&w.log.borrow());
    w.process.handle().abort().unwrap();
    pump(&w, 30, None, |log| results(log) > 0);
    let _ = worker.join();
    let late = w.process.handle().answer_dialog(&id, start());
    assert!(late.is_err(), "a card of a stopped turn cannot be answered");
    pump(&w, 4, None, |_| false);
    assert!(!gate() && helper_requests(&w) == 0);
    // A second press of the same card.
    let worker = send(&w, "Again STARTHELPER:-|b|do the other work");
    assert!(pump(&w, 60, None, |log| cards(log).len() == 2));
    let id = id_of(&w.log.borrow());
    w.process.handle().answer_dialog(&id, start()).unwrap();
    assert!(w.process.handle().answer_dialog(&id, start()).is_err(), "the second press does nothing");
    pump(&w, 30, None, |log| results(log) > 1 && helpers(log).iter().all(|h| !h.can_stop));
    let _ = worker.join();
    finish(w);
}
