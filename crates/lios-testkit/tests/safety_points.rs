//! Three places where a person's safety or money depends on the host and the engine agreeing: what "for this session" covers after the person takes it back,
//! what may be changed in a folder added to a chat, and an advisor's cost under the spending limit.

mod common;

use std::time::Duration;

use common::*;
use serde_json::json;
use lios_engine::{DialogAnswer, ModelRef, UiEvent, govern::Governance, usage_caps::UsageCaps};

fn model() -> ModelRef {
    ModelRef { provider: "fixture".into(), id: "lios-fixture".into() }
}

/// A command the engine answers by itself: it ends with its printed answer, not with a turn. Returns that answer.
fn command(w: &World, line: &str) -> String {
    let _ = w.process.handle().prompt(line, Duration::from_secs(20));
    let mut said = String::new();
    while let Ok(event) = w.events.recv_timeout(Duration::from_secs(1)) {
        if let UiEvent::CommandOutput { text } = event { said.push_str(&text); }
    }
    said
}

#[test]
fn forget_approvals_takes_back_what_was_approved_for_this_session() {
    let Some(w) = world("forget-approvals", true, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(false);
    let for_session = |_: &lios_engine::Dialog| DialogAnswer::Value { value: "Approve bash for this session".into() };
    assert_eq!(w.run("Please TOOLCALL:bash:echo a > a.txt", for_session).dialogs.len(), 1);
    assert_eq!(w.run("Please TOOLCALL:bash:echo b > b.txt", approve).dialogs.len(), 0, "covered by the first yes");
    assert_eq!(w.run("Please TOOLCALL:write:other.txt", approve).dialogs.len(), 1, "another tool still asks");
    assert!(command(&w, "/forget-approvals").contains("forgotten"));
    assert_eq!(w.run("Please TOOLCALL:bash:echo c > c.txt", deny).dialogs.len(), 1, "after /forget-approvals the command asks again");
    assert!(!w.project.join("c.txt").exists());
    // The same for a change to a file, and when it is typed while a turn runs.
    let write = |_: &lios_engine::Dialog| DialogAnswer::Value { value: "Approve write for this session".into() };
    assert_eq!(w.run("Please TOOLCALL:write:one.txt", write).dialogs.len(), 1);
    assert_eq!(w.run("Please TOOLCALL:write:two.txt", approve).dialogs.len(), 0);
    command(&w, "/forget-approvals");
    assert_eq!(w.run("Please TOOLCALL:write:three.txt", deny).dialogs.len(), 1, "a file change asks again");
    assert_eq!(w.run("Please TOOLCALL:bash:echo x", for_session).dialogs.len(), 1);
    let handle = w.process.handle();
    let typed = std::cell::Cell::new(false);
    let during = w.run_with("Please TOOLCALL:write:four.txt", approve, |_| {
        // The engine may answer only once this card is answered, as the window (which never waits for it) sees too.
        let handle = handle.clone();
        std::thread::spawn(move || handle.steer("/forget-approvals", &[]));
        std::thread::sleep(Duration::from_millis(300));
        typed.set(true);
    });
    assert!(typed.get() && during.dialogs.len() == 1);
    assert_eq!(w.run("Please TOOLCALL:bash:echo y > y.txt", deny).dialogs.len(), 1, "typed while a turn ran, it holds from then on");
    // And a new chat begins with no yes at all.
    assert_eq!(w.run("Please TOOLCALL:bash:echo d > d.txt", for_session).dialogs.len(), 1);
    w.process.handle().open_session(&w.profile.sessions_dir(), Some(&model()), None).unwrap();
    assert_eq!(w.run("Please TOOLCALL:bash:echo e > e.txt", deny).dialogs.len(), 1, "a new chat asks again");
    w.finish();
}

/// The engine's own commands open another chat without the host's `open_session`: a yes for the session ends there too, and the new chat counts for itself.
#[test]
fn a_yes_for_this_session_ends_whenever_another_chat_is_opened() {
    let Some(w) = world("yes-ends", true, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(false);
    let handle = w.process.handle();
    let for_session = |_: &lios_engine::Dialog| DialogAnswer::Value { value: "Approve bash for this session".into() };
    w.run("Please say hello", approve);
    let first = handle.command("get_state", json!({})).unwrap()["sessionFile"].as_str().expect("the first chat has a file").to_owned();
    let mine = handle.command("get_branch_messages", json!({})).unwrap();
    let entry = mine.pointer("/messages/0/entryId").or(mine.pointer("/0/entryId")).and_then(|id| id.as_str()).unwrap_or_else(|| panic!("a message to go back to: {mine}")).to_owned();
    for (way, params) in [("branch", json!({ "entryId": entry })), ("fork", json!({})), ("new_session", json!({})), ("switch_session", json!({ "sessionPath": first }))] {
        assert_eq!(w.run(&format!("Please TOOLCALL:bash:echo {way} > {way}-1.txt"), for_session).dialogs.len(), 1, "{way}");
        assert_eq!(w.run(&format!("Please TOOLCALL:bash:echo {way} > {way}-2.txt"), approve).dialogs.len(), 0, "{way}: covered by the yes");
        let answer = handle.command(way, params).unwrap();
        assert_ne!(answer["cancelled"], true, "{way} did not open another chat: {answer}");
        assert_eq!(w.run(&format!("Please TOOLCALL:bash:echo {way} > {way}-3.txt"), deny).dialogs.len(), 1, "after {way} the command asks again");
        assert!(!w.project.join(format!("{way}-3.txt")).exists());
    }
    w.finish();
}

/// A limit of requests is one chat's: a new chat opened by the engine's own command begins at nothing, and going back finds the old count.
#[test]
fn a_chat_opened_by_the_engines_command_counts_its_own_requests() {
    let Some(w) = world("own-count", false, |_, _, _| {}) else { return };
    let handle = w.process.handle();
    handle.set_usage_caps(UsageCaps { stop_requests: Some(2), ..UsageCaps::default() });
    let status = |text: &str| w.run(text, approve).events.iter().find_map(|e| match e { UiEvent::PromptResult { status, .. } => Some(status.clone()), _ => None });
    let limit = Some("limit_requests".to_owned());
    status("Please say one");
    status("Please say two");
    assert_eq!(status("Please say three"), limit, "the first chat is full, or this test proves nothing");
    let first = handle.command("get_state", json!({})).unwrap()["sessionFile"].as_str().unwrap().to_owned();
    handle.command("new_session", json!({})).unwrap();
    assert_ne!(status("Please say hello"), limit, "a new chat has its whole limit");
    handle.command("switch_session", json!({ "sessionPath": first })).unwrap();
    assert_eq!(status("Please say four"), limit, "the full chat is still full");
    w.finish();
}

/// What the window's Stop does: the waiting messages come back, with the picture, and are neither sent nor run; then the turn ends. Also while a helper works.
#[test]
fn stop_gives_back_what_waited_and_runs_none_of_it() {
    let Some(w) = world("stop-gives-back", false, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let handle = w.process.handle();
    let dot = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";
    for (case, asked) in [("alone", "SLOWREPLY please"), ("helper", "Please STARTHELPER:-|one|SLOWREPLY do the work")] {
        while w.events.try_recv().is_some() {}
        let turn = std::thread::spawn({ let handle = handle.clone(); move || handle.prompt(asked, Duration::from_secs(60)) });
        // "helper": the helper works, and the main AI waits for its next reply, which is kept back. Without that the engine hands the first waiting
        // message to the AI the moment the starting step is done, which on a busy machine is before Stop, and rightly so.
        let hold = (case == "helper").then(|| w.provider.hold_replies_where(lios_testkit::answers_a_tool_result));
        let begun = |event: &UiEvent| if case == "alone" { matches!(event, UiEvent::AssistantDelta { .. }) } else { matches!(event, UiEvent::ToolStart { .. }) };
        while !begun(&w.events.recv_timeout(Duration::from_secs(30)).expect(case)) {}
        assert!(hold.as_ref().is_none_or(|hold| hold.wait_for_a_request(Duration::from_secs(30))), "{case}: the main AI goes on after starting the helper");
        let (one, two) = (format!("waiting one {case}"), format!("waiting two {case}"));
        handle.steer(&one, &[]).unwrap();
        handle.follow_up(&two, &[lios_engine::Attachment { mime_type: "image/png".into(), data: dot.into() }]).unwrap();
        let back = handle.command_for_window("abort_and_restore_queue", json!({})).unwrap();
        handle.abort().unwrap();
        assert_eq!((back["steering"][0]["text"].as_str(), back["followUp"][0]["text"].as_str()), (Some(one.as_str()), Some(two.as_str())), "{case}: {back}");
        // The engine keeps pictures in a form of its own (WebP): the window takes any.
        let picture = &back["followUp"][0]["images"][0];
        assert!(picture["mimeType"].as_str().is_some_and(|kind| kind.starts_with("image/")) && picture["data"].as_str().is_some_and(|data| !data.is_empty()), "{case}: {picture}");
        assert_eq!((back["steering"].as_array().map(Vec::len), back["followUp"].as_array().map(Vec::len)), (Some(1), Some(1)), "{case}: each once");
        assert_eq!(turn.join().unwrap().unwrap().status.as_deref(), Some("aborted"), "{case}");
        drop(hold);
        std::thread::sleep(Duration::from_secs(3));
        let sent = w.provider.requests().iter().map(|r| r.body.to_string()).collect::<String>();
        assert!(!sent.contains(&one) && !sent.contains(&two), "{case}: a message that came back was sent all the same");
        while w.events.try_recv().is_some() {} // the stopped turn's own end
        assert_eq!(w.run("Please say hello", approve).events.iter().find_map(|e| match e { UiEvent::PromptResult { status, .. } => Some(status.clone()), _ => None }).as_deref(), Some("completed"), "{case}: the chat goes on");
    }
    w.finish();
}

/// A helper's own calls never ask, by the engine's rule (tests/helpers.rs): what asks is starting one. A yes to that for the session is taken back as well.
#[test]
fn forget_approvals_also_holds_for_starting_a_helper() {
    let Some(w) = world("forget-helper", false, |_, _, _| {}) else { return };
    let for_session = |_: &lios_engine::Dialog| DialogAnswer::Value { value: "Approve task for this session".into() };
    let settle = || while w.events.recv_timeout(Duration::from_secs(3)).is_ok() {};
    assert_eq!(w.run("Please STARTHELPER:-|one|do the work", for_session).dialogs.len(), 1);
    settle();
    assert_eq!(w.run("Please STARTHELPER:-|two|do the work", approve).dialogs.len(), 0, "covered by the first yes");
    settle();
    command(&w, "/forget-approvals");
    assert_eq!(w.run("Please STARTHELPER:-|three|do the work", deny).dialogs.len(), 1, "after /forget-approvals starting a helper asks again");
    w.finish();
}

/// F5 while the AI works: the running turn ends and the message is sent in its place.
#[test]
fn a_message_can_take_the_place_of_the_running_turn() {
    let Some(w) = world("instead", true, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let handle = w.process.handle();
    let first = std::thread::spawn({ let handle = handle.clone(); move || handle.prompt("Please TOOLCALL:bash:sleep 30", Duration::from_secs(60)) });
    let started = |event: &UiEvent| matches!(event, UiEvent::ToolStart { .. });
    while !started(&w.events.recv_timeout(Duration::from_secs(30)).unwrap()) {}
    handle.instead("Please TOOLCALL:write:instead.txt").unwrap();
    assert_eq!(first.join().unwrap().unwrap().status.as_deref(), Some("aborted"));
    let end = std::time::Instant::now() + Duration::from_secs(20);
    while !w.project.join("instead.txt").exists() && std::time::Instant::now() < end { std::thread::sleep(Duration::from_millis(100)); }
    assert!(w.project.join("instead.txt").exists(), "the new message ran");
    w.finish();
}

#[test]
fn a_folder_added_to_the_chat_is_changed_only_as_the_project_itself_is() {
    let Some(w) = world("add-dir", true, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(false);
    let target = |name: &str| w.outside.join(name);
    let listed = command(&w, &format!("/add-dir {}", w.outside.display()));
    assert!(listed.contains("outside"), "the folder was added, or this test proves nothing: {listed}");

    let refused = w.run(&format!("Please TOOLCALL:write:{}", target("no.txt").display()), deny);
    assert_eq!(refused.dialogs.len(), 1, "writing there asks");
    assert!(!target("no.txt").exists());
    let written = w.run(&format!("Please TOOLCALL:write:{}", target("yes.txt").display()), approve);
    assert_eq!(written.dialogs.len(), 1);
    assert!(target("yes.txt").exists());
    let call = written.events.iter().find_map(|e| match e { UiEvent::ToolStart { id, .. } => Some(id.clone()), _ => None }).unwrap();
    assert!(w.profile.can_undo_file_change(&call), "and can be taken back");
    assert_eq!(w.run(&format!("Please TOOLCALL:bash:echo x > {}", target("cmd.txt").display()), deny).dialogs.len(), 1, "a command there asks too");
    assert!(!target("cmd.txt").exists());

    // Pause AI holds there as well, also when the AI acts on its own.
    w.permissions.act_on_its_own(true);
    let base = w.permissions.governance();
    w.permissions.set_governance(Governance { read_only: true, ..base });
    w.run(&format!("Please TOOLCALL:write:{}", target("paused.txt").display()), approve);
    w.run(&format!("Please TOOLCALL:bash:echo x > {}", target("paused2.txt").display()), approve);
    assert!(!target("paused.txt").exists() && !target("paused2.txt").exists(), "nothing is changed while the AI is paused");
    w.finish();
}

/// The scripted model costs $1.20 a call. One answer and its advisor's review cost $2.40 together, so under a limit of $2 the next message must not be sent.
#[test]
fn an_advisors_review_counts_towards_the_spending_limit() {
    let Some(w) = world("advisor-cost", false, |profile, _, _| {
        std::fs::write(profile.root().join("config/agent/config.yml"), "modelRoles:\n  advisor: fixture/lios-fixture\nadvisor:\n  enabled: true\n  syncBacklog: strict\n").unwrap();
        let models = profile.root().join("config/agent/models.yml");
        let text = std::fs::read_to_string(&models).unwrap();
        std::fs::write(&models, format!("{}\n        cost:\n          input: 1000\n          output: 0\n          cacheRead: 0\n          cacheWrite: 0\n", text.trim_end())).unwrap();
    }) else { return };
    let handle = w.process.handle();
    handle.set_usage_caps(UsageCaps { stop_cents: Some(200), ..UsageCaps::default() });
    let posts = || w.provider.requests().iter().filter(|r| r.method == "POST").count();
    w.run("Please say hello", approve);
    std::thread::sleep(Duration::from_secs(4)); // the review runs behind the answer
    let sent = posts();
    assert!(sent >= 2, "the advisor made a call of its own ({sent}), or this test proves nothing");
    let next = w.run("And once more", approve);
    let status = next.events.iter().find_map(|e| match e { UiEvent::PromptResult { status, .. } => Some(status.clone()), _ => None });
    assert_eq!((posts(), status.as_deref()), (sent, Some("limit")), "answer plus review passed the limit, so nothing more is sent");
    w.finish();
}
