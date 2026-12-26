//! Shared set-up for the tests that drive the REAL pinned engine with a scripted model (never a real model, never a window).
#![allow(dead_code)]

use std::{path::{Path, PathBuf}, time::Duration};

use lios_engine::{
    Dialog, DialogAnswer, EndpointConfig, EngineProcess, LaunchConfig, ModelRef, Permissions, Profile, Secret, UiEvent, host_target,
};
use lios_testkit::Provider;

pub fn engine() -> Option<PathBuf> {
    lios_testkit::isolate_home();
    let name = if cfg!(windows) { "omp.exe" } else { "omp" };
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.engine").join(host_target()).join(name);
    if path.exists() {
        return Some(path);
    }
    assert!(std::env::var_os("LIOS_SKIP_REAL_ENGINE").is_some(), "no staged engine at {}", path.display());
    None
}

pub struct World {
    pub permissions: Permissions,
    pub root: PathBuf,
    pub project: PathBuf,
    pub outside: PathBuf,
    pub profile: Profile,
    pub provider: Provider,
    pub process: EngineProcess,
    pub events: lios_engine::EventReceiver,
    pub log: std::cell::RefCell<Vec<UiEvent>>,
}

pub struct Turn {
    pub dialogs: Vec<Dialog>,
    pub events: Vec<UiEvent>,
}

/// `prepare` runs after the folders and the profile exist and before the engine starts.
pub fn world(name: &str, shell: bool, prepare: impl FnOnce(&Profile, &Path, &Path)) -> Option<World> {
    world_with(name, shell, 200_000_000u32, prepare)
}

/// The person agreed to what this folder brings (to be called once its files are there).
/// A program that leaves `mark` when it is started and then waits for its input to end, as the command and arguments that start it. A script of this system.
pub fn leaves_a_mark(dir: &Path, mark: &Path) -> (String, Vec<String>) {
    if cfg!(windows) {
        let script = dir.join("server.cmd");
        std::fs::write(&script, windows_script(mark)).unwrap();
        ("cmd.exe".into(), vec!["/d".into(), "/c".into(), script.display().to_string()])
    } else {
        let script = dir.join("server.sh");
        std::fs::write(&script, format!("touch '{}'\ncat >/dev/null\n", mark.display())).unwrap();
        ("/bin/sh".into(), vec![script.display().to_string()])
    }
}

/// What such a script says on Windows; `findstr` reads its input to the end.
pub fn windows_script(mark: &Path) -> String {
    format!("@echo off\r\necho 1> \"{}\"\r\nfindstr /r \"^never$\" > nul\r\n", mark.display())
}

pub fn trust_folder(profile: &Profile, project: &Path) {
    let shown = lios_engine::folder_trust::view(profile.root(), project);
    lios_engine::folder_trust::choose(profile.root(), project, lios_engine::folder_trust::Choice::Trust, &shown.fingerprint).unwrap();
}

/// Like [`world`] with the model's context window set (a small one makes the engine compact the chat on its own).
pub fn world_with(name: &str, shell: bool, context_window: u32, prepare: impl FnOnce(&Profile, &Path, &Path)) -> Option<World> {
    let binary = engine()?;
    // Two tests of one file run side by side: one name used twice must not become one folder, or each counts what the other did.
    static USED: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());
    let times = {
        let mut used = USED.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        used.push(name.to_owned());
        used.iter().filter(|n| *n == name).count()
    };
    let again = if times > 1 { format!("-{times}") } else { String::new() };
    let root = std::env::temp_dir().join(format!("lios-safe-{name}{again}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let project = root.join("project");
    let outside = root.join("outside");
    std::fs::create_dir_all(&project).unwrap();
    std::fs::create_dir_all(&outside).unwrap();
    // As the app keeps a folder (projects.rs `add`): the long form of Windows means nothing to `cmd.exe` and `git`.
    let real = |dir: std::path::PathBuf| lios_engine::project_path::ordinary(dir.canonicalize().unwrap());
    let (project, outside) = (real(project), real(outside));
    let provider = Provider::start().unwrap();
    let profile = Profile::create(&root.join("profile")).unwrap();
    let endpoint = EndpointConfig { provider: "fixture".into(), model_id: "lios-fixture".into(), model_name: "fixture".into(), base_url: provider.base_url(), context_window, max_tokens: 1_000 };
    profile.write_endpoint(&endpoint.behind_the_wall().unwrap()).unwrap();
    prepare(&profile, &project, &outside);
    let sessions = profile.sessions_dir();
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let permissions = Permissions::default();
    permissions.set(lios_engine::PermissionMode::Project);
    permissions.set_shell_for_new_chats(shell);
    permissions.set_governance(profile.governance());
    permissions.act_on_its_own(false); // the card tests built on this world are about the person choosing to be asked
    let (process, events) = EngineProcess::start(LaunchConfig {
        binary,
        profile: profile.clone(),
        cwd: Some(project.clone()),
        model: Some(model.clone()),
        api_key: Some(Secret::for_endpoint("synthetic-not-a-secret", provider.base_url())),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: permissions.clone(),
    })
    .unwrap();
    process.handle().open_session(&sessions, Some(&model), None).unwrap();
    Some(World { permissions, root, project, outside, profile, provider, process, events, log: Default::default() })
}

impl World {
    /// The key of this world's endpoint, for another engine on the same profile.
    pub fn key(&self) -> Secret {
        Secret::for_endpoint("synthetic-not-a-secret", self.provider.base_url())
    }

    /// Runs one prompt; `answer` is asked about every dialog that reaches the view.
    pub fn run(&self, prompt: &str, answer: impl FnMut(&Dialog) -> DialogAnswer) -> Turn {
        self.run_with(prompt, answer, |_| {})
    }

    /// Like [`Self::run`]; `on_dialog` runs when a dialog arrives, before it is answered (a hook that can touch the disk).
    pub fn run_with(&self, prompt: &str, mut answer: impl FnMut(&Dialog) -> DialogAnswer, mut on_dialog: impl FnMut(&Dialog)) -> Turn {
        self.run_answering(prompt, |engine, id, dialog| {
            on_dialog(dialog);
            engine.answer_dialog(id, answer(dialog)).unwrap();
        })
    }

    /// Like [`Self::run`]; `answer` gives the answer itself.
    ///
    /// The turn holds its own events only. A prompt sent straight through the handle leaves its events, its result too, in the queue: taken for this turn's,
    /// `run` ended at once, nobody listened, and a question that did come was reported as none. What is left from before goes to the log only, and a result
    /// that arrives while this prompt is still at work is an old one.
    pub fn run_answering(&self, prompt: &str, mut answer: impl FnMut(&lios_engine::EngineHandle, &str, &Dialog)) -> Turn {
        while let Some(event) = self.events.try_recv() {
            if matches!(event, UiEvent::PromptResult { .. }) {
                eprintln!("run: an old result was left in the queue");
            }
            self.log.borrow_mut().push(event);
        }
        let handle = self.process.handle();
        handle.send_with_its_key(prompt); // the person means it as it is, also with a key in it; `key_in_message.rs` is about the question
        let worker = std::thread::spawn({
            let (handle, prompt) = (handle.clone(), prompt.to_owned());
            move || handle.prompt(&prompt, Duration::from_secs(60))
        });
        let mut turn = Turn { dialogs: vec![], events: vec![] };
        loop {
            let event = match self.events.recv_timeout(Duration::from_secs(30)) {
                Ok(e) => e,
                Err(err) => {
                    // So the next stall explains itself: how loaded the machine was and what the engine said last.
                    let load = std::process::Command::new("uptime").output().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_owned()).unwrap_or_default();
                    let last: Vec<String> = turn.events.iter().rev().take(5).map(|e| serde_json::to_string(e).unwrap_or_default().chars().take(160).collect()).collect();
                    panic!("the turn stalled: {err:?} after {} events; {load}; last events (newest first): {last:#?}", turn.events.len());
                }
            };
            self.log.borrow_mut().push(event.clone());
            turn.events.push(event.clone());
            match event {
                UiEvent::Dialog { id, dialog } => {
                    answer(&handle, &id, &dialog);
                    turn.dialogs.push(dialog);
                }
                UiEvent::PromptResult { .. } => {
                    let shown = std::time::Instant::now();
                    while !worker.is_finished() && shown.elapsed() < Duration::from_secs(5) {
                        std::thread::sleep(Duration::from_millis(10));
                    }
                    if !worker.is_finished() {
                        eprintln!("run: an old result came late");
                        turn.events.clear();
                        continue;
                    }
                    let _ = worker.join().unwrap();
                    return turn;
                }
                _ => {}
            }
        }
    }

    /// The tool names in the newest request the engine sent to the model.
    pub fn offered_tools(&self) -> Vec<String> {
        let requests: Vec<_> = self.provider.requests().into_iter().filter(|r| r.method == "POST").collect();
        let body = &requests.last().expect("the model was never asked").body;
        body["tools"]
            .as_array()
            .map(|t| t.iter().filter_map(|t| t["function"]["name"].as_str().or_else(|| t["name"].as_str()).map(str::to_owned)).collect())
            .unwrap_or_default()
    }

    /// Forced after 15 s now and then where the network is slow: the engine loads the language model of its memory in the background and, asked to end
    /// meanwhile, does not. Measured 23 Dec on the server: download made to hang, 4 of 5 forced; download refused, 0 of 5. Not our hook, not the folder.
    pub fn finish(self) {
        let report = self.process.shutdown(Duration::from_secs(15));
        assert!(lios_testkit::shut_down_cleanly_report!(report), "engine did not shut down cleanly: {report:?}");
        let _ = std::fs::remove_dir_all(self.root);
    }
}

pub fn deny(_: &Dialog) -> DialogAnswer {
    DialogAnswer::Value { value: "Deny".into() }
}

pub fn approve(_: &Dialog) -> DialogAnswer {
    DialogAnswer::Value { value: "Approve".into() }
}

/// The result text of every tool step in a turn.
pub fn tool_results(turn: &Turn) -> Vec<(String, bool, String)> {
    turn.events
        .iter()
        .filter_map(|e| match e {
            UiEvent::ToolEnd { name, is_error, view, .. } => Some((name.clone(), *is_error, lios_testkit::step_text(view))),
            _ => None,
        })
        .collect()
}
