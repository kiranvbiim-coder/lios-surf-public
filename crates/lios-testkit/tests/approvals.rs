//! The approval policy against the real engine: a scripted model asks for real tool calls, the real engine gates them,
//! and the files they would create tell us what actually happened.

use std::{
    path::{Path, PathBuf},
    time::Duration,
};

use lios_engine::{
    Dialog, DialogAnswer, EndpointConfig, EngineProcess, LaunchConfig, ModelRef, Profile, Secret,
    UiEvent, host_target,
};
use lios_testkit::Provider;

fn engine() -> Option<PathBuf> {
    let name = if cfg!(windows) { "omp.exe" } else { "omp" };
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../.engine")
        .join(host_target())
        .join(name);
    if path.exists() {
        return Some(path);
    }
    assert!(
        std::env::var_os("LIOS_SKIP_REAL_ENGINE").is_some(),
        "no staged engine at {}",
        path.display()
    );
    None
}

struct World {
    permissions: lios_engine::Permissions,
    root: PathBuf,
    project: PathBuf,
    outside: PathBuf,
    provider: Provider,
    process: EngineProcess,
    events: lios_engine::EventReceiver,
    /// Every event the view received, in order.
    log: std::cell::RefCell<Vec<UiEvent>>,
}

fn world(name: &str) -> Option<World> {
    world_with(name, false)
}

/// `shell`: Developer mode was on when this conversation began, so the engine has its command tool.
fn world_with(name: &str, shell: bool) -> Option<World> {
    let binary = engine()?;
    let root = std::env::temp_dir().join(format!("lios-appr-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let project = root.join("project");
    let outside = root.join("outside");
    std::fs::create_dir_all(&project).unwrap();
    std::fs::create_dir_all(&outside).unwrap();
    let project = project.canonicalize().unwrap();
    let outside = outside.canonicalize().unwrap();
    let provider = Provider::start().unwrap();
    let profile = Profile::create(&root.join("profile")).unwrap();
    profile
        .write_endpoint(&EndpointConfig {
            provider: "fixture".into(),
            model_id: "lios-fixture".into(),
            model_name: "fixture".into(),
            base_url: provider.base_url(),
            context_window: 200_000_000,
            max_tokens: 1_000,
        })
        .unwrap();
    let sessions = profile.sessions_dir();
    let model = ModelRef {
        provider: "fixture".into(),
        id: "lios-fixture".into(),
    };
    let permissions = lios_engine::Permissions::default();
    permissions.set(lios_engine::PermissionMode::Project); // these tests are about the careful modes
    permissions.set_shell_for_new_chats(shell);
    // As the app does at start: the host knows the profile, which is where the copies that make a file change undoable are kept.
    permissions.set_governance(profile.governance());
    permissions.act_on_its_own(false);
    let (process, events) = EngineProcess::start(LaunchConfig {
        binary,
        profile,
        cwd: Some(project.clone()),
        model: Some(model.clone()),
        api_key: Some(Secret::new("synthetic-not-a-secret")),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: permissions.clone(),
    })
    .unwrap();
    process
        .handle()
        .open_session(&sessions, Some(&model), None)
        .unwrap();
    Some(World {
        permissions,
        root,
        project,
        outside,
        provider,
        process,
        events,
        log: Default::default(),
    })
}

impl World {
    /// Runs one prompt. `answer` is asked about every dialog that reaches the view and returns the reply.
    fn run(
        &self,
        prompt: &str,
        mut answer: impl FnMut(&Dialog) -> DialogAnswer,
    ) -> (Vec<Dialog>, Option<String>) {
        let handle = self.process.handle();
        let worker = std::thread::spawn({
            let (handle, prompt) = (handle.clone(), prompt.to_owned());
            move || handle.prompt(&prompt, Duration::from_secs(60))
        });
        let mut shown = Vec::new();
        loop {
            let event = self
                .events
                .recv_timeout(Duration::from_secs(30))
                .expect("the turn stalled");
            self.log.borrow_mut().push(event.clone());
            match event {
                UiEvent::Dialog { id, dialog } => {
                    let reply = answer(&dialog);
                    shown.push(dialog);
                    handle.answer_dialog(&id, reply).unwrap();
                }
                UiEvent::PromptResult { status, .. } => {
                    let outcome = worker.join().unwrap().unwrap();
                    assert_eq!(outcome.status.as_deref(), Some(status.as_str()));
                    return (shown, outcome.assistant_text);
                }
                _ => {}
            }
        }
    }

    fn finish(self) {
        let report = self.process.shutdown(Duration::from_secs(15));
        assert!(
            lios_testkit::shut_down_cleanly_report!(report),
            "engine did not shut down cleanly: {report:?}"
        );
        let _ = std::fs::remove_dir_all(self.root);
    }

    fn model_calls(&self) -> usize {
        self.provider
            .requests()
            .iter()
            .filter(|r| r.method == "POST")
            .count()
    }
}

fn deny(_: &Dialog) -> DialogAnswer {
    DialogAnswer::Value {
        value: "Deny".into(),
    }
}

fn approve(_: &Dialog) -> DialogAnswer {
    DialogAnswer::Value {
        value: "Approve".into(),
    }
}

fn exists(path: &Path) -> bool {
    path.exists()
}

#[test]
fn a_write_is_done_without_asking_when_acting_on_its_own() {
    let Some(w) = world("inside") else { return };
    w.permissions.act_on_its_own(true);
    let (shown, _) = w.run("Please TOOLCALL:write:notes/today.txt", |_| {
        panic!("the person must not be asked")
    });
    assert!(shown.is_empty());
    let written = std::fs::read_to_string(w.project.join("notes/today.txt"))
        .expect("the file was created in the project");
    assert_eq!(written, "written by the scripted model\n");
    assert_eq!(
        w.model_calls(),
        2,
        "one call to ask for the tool, one to report its result"
    );
    w.finish();
}

#[test]
fn a_command_always_asks_and_runs_only_when_approved() {
    let Some(w) = world_with("command", true) else { return };
    let (shown, _) = w.run("Please TOOLCALL:bash:echo hello > denied.txt", deny);
    assert!(
        matches!(shown.as_slice(), [Dialog::Approval { tool, .. }] if tool == "bash"),
        "{shown:?}"
    );
    assert!(
        !exists(&w.project.join("denied.txt")),
        "a denied command must not run"
    );
    let (shown, _) = w.run("Please TOOLCALL:bash:echo hello > made.txt", approve);
    assert_eq!(shown.len(), 1);
    assert_eq!(
        std::fs::read_to_string(w.project.join("made.txt"))
            .unwrap()
            .trim(),
        "hello"
    );
    w.finish();
}

#[test]
fn a_running_commands_result_is_shown_masked_with_the_masked_command() {
    let Some(w) = world_with("live", true) else { return };
    let (shown, _) = w.run(
        "Please TOOLCALL:bash:for i in 1 2 3; do echo line$i; sleep 1; done",
        approve,
    );
    assert_eq!(shown.len(), 1);
    let log = w.log.borrow();
    let output = log.iter().find_map(|e| match e {
        UiEvent::ToolEnd { view, .. } => Some(lios_testkit::step_text(view)),
        _ => None,
    });
    let output = output.expect("the step ended");
    assert!(output.contains("line3"), "{output}");
    let args = log.iter().find_map(|e| match e {
        UiEvent::ToolStart { view, .. } => lios_testkit::step_args(view),
        _ => None,
    });
    assert_eq!(args.unwrap()["command"], "for i in 1 2 3; do echo line$i; sleep 1; done", "the command is shown as it runs");
    drop(log);
    w.finish();
}

#[test]
fn an_edit_shows_its_diff_and_needs_no_approval_when_acting_on_its_own() {
    let Some(w) = world("edit") else { return };
    w.permissions.act_on_its_own(true);
    w.run("Please TOOLCALL:write:doc.txt", |_| {
        panic!("no prompt for a write inside the project")
    });
    let (shown, _) = w.run("Please TOOLCALL:edit:doc.txt", |d| {
        panic!("no prompt for an edit inside the project: {d:?}")
    });
    assert!(shown.is_empty());
    assert_eq!(
        std::fs::read_to_string(w.project.join("doc.txt"))
            .unwrap()
            .trim(),
        "changed by the scripted model",
        "the edit must have been applied"
    );
    let log = w.log.borrow();
    let diff = log.iter().rev().find_map(|e| match e {
        UiEvent::ToolEnd { name, view, .. } if name == "edit" => lios_testkit::step_diff(view),
        _ => None,
    });
    let diff = diff.unwrap_or_else(|| panic!("an edit must come with a diff: {log:?}"));
    assert!(
        diff.contains("changed by the scripted model")
            && diff.contains("written by the scripted model"),
        "{diff}"
    );
    drop(log);
    w.finish();
}

#[test]
fn ask_everything_mode_asks_even_inside_the_project_and_plan_mode_refuses_all_changes() {
    let Some(w) = world_with("modes", true) else { return };
    w.permissions.set(lios_engine::PermissionMode::AskAll);
    let (shown, _) = w.run("Please TOOLCALL:write:asked.txt", deny);
    assert_eq!(
        shown.len(),
        1,
        "ask-everything must ask for a write inside the project: {shown:?}"
    );
    assert!(!exists(&w.project.join("asked.txt")));
    w.permissions.set(lios_engine::PermissionMode::Plan);
    let (shown, _) = w.run("Please TOOLCALL:write:planned.txt", |_| {
        panic!("plan mode must not even ask")
    });
    assert!(shown.is_empty());
    assert!(
        !exists(&w.project.join("planned.txt")),
        "plan mode must refuse the write"
    );
    let (shown, _) = w.run("Please TOOLCALL:bash:echo hi > planned-cmd.txt", |_| {
        panic!("plan mode must not even ask")
    });
    assert!(shown.is_empty());
    assert!(
        !exists(&w.project.join("planned-cmd.txt")),
        "plan mode must refuse the command"
    );
    w.permissions.act_on_its_own(true);
    w.run("Please TOOLCALL:write:back.txt", |_| {
        panic!("back to acting on its own")
    });
    assert!(
        exists(&w.project.join("back.txt")),
        "switching back takes effect at once, in the same conversation"
    );
    w.finish();
}

#[test]
fn automatic_mode_runs_a_command_without_a_card_as_the_engine_does() {
    let Some(w) = world_with("auto", true) else { return };
    w.permissions.act_on_its_own(true);
    let (shown, _) = w.run("Please TOOLCALL:bash:echo ran > auto-cmd.txt", |_| panic!("no card in automatic mode"));
    assert!(shown.is_empty(), "{shown:?}");
    assert!(exists(&w.project.join("auto-cmd.txt")), "the command ran");
    // Changes inside the project still run on their own in automatic mode.
    let (shown, _) = w.run("Please TOOLCALL:write:auto-note.txt", |_| panic!("no card for a write inside the project"));
    assert!(shown.is_empty());
    assert!(exists(&w.project.join("auto-note.txt")));
    w.finish();
}
