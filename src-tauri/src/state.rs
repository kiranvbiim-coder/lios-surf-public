use std::{
    path::PathBuf,
    sync::{
        Arc, Condvar, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

use lios_engine::unwaited::or_log;
use lios_engine::{
    Delivery, EndpointConfig, EngineHandle, EngineProcess, EventReceiver, HistoryEntry,
    LaunchConfig, ModelRef, Profile, Secret, ShutdownReport,
};

use crate::projects::Project;
use crate::settings::{self, MemorySecretStore, OsSecretStore, SecretStore};

/// One running conversation: the engine, a handle for commands, and (demo builds only) its synthetic model.
pub struct Conversation {
    process: EngineProcess,
    pub handle: EngineHandle,
    /// True while only the stand-in model is selected: the person has not signed in and chosen a real one.
    pub needs_model: Arc<AtomicBool>,
    /// The number of the start that made it (see [`AppState::next_start`]).
    pub run: u64,
    /// The folder the chat works in.
    pub project_id: String,
    project_path: String,
    data_dir: PathBuf,
    began: Instant,
    /// Where the time of the start went, for the log.
    pub start_times: String,
    #[cfg(feature = "fixture")]
    _provider: Option<lios_testkit::Provider>,
}

/// How long the engine may take until it is ready. On a small, busy Mac 60 seconds were not always enough.
const READY_TIME: Duration = Duration::from_secs(120);
/// The window knows it by its first words (`App.tsx`): no new chat is begun for it.
const TOO_SLOW: &str = "The AI did not start within two minutes. This computer may be very busy just now: close what you do not need, then try again. Your chat is safe.";
/// How long a chat that was left may take to finish what it remembers (a model request; its own terminal gives it 1.5 s because the person waits there).
const MEMORY_TIME: Duration = Duration::from_secs(60);
/// The same when no model may be asked, the account is signed out or the chat is deleted: only what is on its way to the disk is waited for.
const SHORT_TIME: Duration = Duration::from_secs(2);
/// The same when something waits for this very chat.
const WAITED_TIME: Duration = Duration::from_secs(10);
/// The same for all of them together when the app quits (omp `SHUTDOWN_CONSOLIDATE_BUDGET_MS`).
const QUIT_TIME: Duration = Duration::from_millis(1_500);
/// Engines that may still be closing when the next one starts.
const MOST_BEHIND: usize = 2;

/// A chat that was left: its engine is closing behind the chat that is open.
struct Closing {
    /// It knows which chats the engine has written, and what it may still do.
    leash: lios_engine::Leash,
    project_path: String,
    /// The engine is ended by force from then on.
    until: Mutex<Instant>,
    report: Mutex<Option<ShutdownReport>>,
    done: Condvar,
}

impl Closing {
    fn hurry(&self, within: Duration) {
        let mut until = self.until.lock().unwrap_or_else(|p| p.into_inner());
        *until = (*until).min(Instant::now() + within);
    }

    fn may_go_on(&self) -> bool {
        if !self.leash.may_ask() {
            self.hurry(SHORT_TIME);
        }
        Instant::now() < *self.until.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// Until the engine has gone. It is ended by force when its time is up, so this comes back.
    fn wait(&self) -> ShutdownReport {
        let mut report = self.report.lock().unwrap_or_else(|p| p.into_inner());
        loop {
            match report.as_ref() {
                Some(report) => return report.clone(),
                None => report = self.done.wait(report).unwrap_or_else(|p| p.into_inner()),
            }
        }
    }
}

/// The chat stops being open. In the list of those closing before the lock on the open ones is let go: whoever changes this chat finds it in one of the two.
fn closes(list: &Mutex<Vec<Arc<Closing>>>, conversation: Conversation) -> (Conversation, Arc<Closing>) {
    let closing = Arc::new(Closing {
        leash: conversation.handle.leash(),
        project_path: conversation.project_path.clone(),
        until: Mutex::new(Instant::now() + MEMORY_TIME),
        report: Mutex::new(None),
        done: Condvar::new(),
    });
    closing.leash.close();
    list.lock().unwrap_or_else(|p| p.into_inner()).push(Arc::clone(&closing));
    (conversation, closing)
}

/// Its engine closes behind whatever comes next, on a thread of its own. Only the third one still closing is waited for.
fn close_behind(list: &Arc<Mutex<Vec<Arc<Closing>>>>, conversation: Conversation, closing: Arc<Closing>) {
    // Only those before it: one behind it may wait for this one.
    let older = || list.lock().unwrap_or_else(|p| p.into_inner()).iter().take_while(|c| !Arc::ptr_eq(c, &closing)).cloned().collect::<Vec<_>>();
    loop {
        let older = older();
        if older.len() < MOST_BEHIND { break }
        older[0].hurry(WAITED_TIME);
        older[0].wait();
    }
    // One engine at a time has the full time: with a second behind it the older one only finishes what is on its way to the disk.
    for closing in older() {
        closing.hurry(SHORT_TIME);
    }
    let behind = Arc::clone(list);
    std::thread::spawn(move || {
        // The whole conversation moves here, so a demo build's own model lives as long as its engine.
        let conversation = conversation;
        drop(conversation.handle);
        let report = conversation.process.shutdown_while(&|_| closing.may_go_on());
        lios_engine::support::note(&conversation.data_dir, &format!("chat closed: {}, {} ms, {}", if report.forced { "had to be ended by force" } else { "by itself" }, report.elapsed.as_millis(), closing.leash.chat()));
        behind.lock().unwrap_or_else(|p| p.into_inner()).retain(|c| !Arc::ptr_eq(c, &closing));
        *closing.report.lock().unwrap_or_else(|p| p.into_inner()) = Some(report);
        closing.done.notify_all();
    });
}

#[cfg(feature = "support-terminal")]
pub struct TerminalSlot {
    pub terminal: lios_engine::pty::Terminal,
    #[cfg(feature = "fixture")]
    pub _provider: Option<lios_testkit::Provider>,
}

/// The chats with an engine: the one on the screen, and those at work beside it. One lock for both, so no chat is ever in neither or in both.
#[derive(Default)]
struct Open {
    front: Option<Conversation>,
    beside: Vec<Conversation>,
}

impl Open {
    fn all(&self) -> impl Iterator<Item = &Conversation> {
        self.front.iter().chain(&self.beside)
    }

    /// The places taken by the time another chat starts. For the screen the one there makes room if it does nothing; beside it, it stays in any case.
    fn taken(&self, back: bool) -> usize {
        self.beside.len() + usize::from(self.front.as_ref().is_some_and(|c| back || c.handle.leash().at_work()))
    }
}

/// One chat with an engine, for the window.
#[derive(serde::Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AtWork {
    pub run: u64,
    pub project_id: String,
    pub session_id: String,
    pub working: bool,
    pub waits: bool,
}

/// Why a folder can not leave the list now.
pub const FOLDER_AT_WORK: &str = "The AI is still working in a chat of this folder. Stop it first.";
/// What a start answers when every place is taken; nothing was started or left.
pub const FULL: &str = "full";
/// So many chats at once where the computer's memory can not be read.
const MOST_UNREAD: usize = 3;
/// Said in a chat that is started while the computer is getting short of memory.
pub const LOW_MEMORY: &str = "Your computer is getting low on memory. Closing a tab or a chat you do not need frees some.";

/// How much room the computer has for one more engine.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Memory {
    Plenty,
    Low,
    Out,
    /// It can not be read.
    Unread,
}

/// The system's own word on it. Where it cannot be asked nothing is held back.
#[cfg(target_os = "macos")]
fn measured() -> Memory {
    let (mut level, mut size): (libc::c_int, libc::size_t) = (0, std::mem::size_of::<libc::c_int>());
    // SAFETY: a name ending in zero, and a number with its own size to write into.
    let read = unsafe { libc::sysctlbyname(c"kern.memorystatus_vm_pressure_level".as_ptr(), (&raw mut level).cast(), &raw mut size, std::ptr::null_mut(), 0) };
    match level {
        _ if read != 0 => Memory::Unread,
        4 => Memory::Out,
        2 => Memory::Low,
        _ => Memory::Plenty,
    }
}

#[cfg(not(target_os = "macos"))]
fn measured() -> Memory {
    of_free(std::fs::read_to_string("/proc/meminfo").ok().and_then(|all| all.lines().find_map(|l| l.strip_prefix("MemAvailable:"))?.split_whitespace().next()?.parse::<u64>().ok()))
}

/// The room in a computer with this many KiB free; `None`: it can not be read (Windows, for one, is not asked yet).
#[cfg(any(test, not(target_os = "macos")))]
fn of_free(kib: Option<u64>) -> Memory {
    match kib {
        Some(kib) if kib < 700 * 1024 => Memory::Out,
        Some(kib) if kib < 1536 * 1024 => Memory::Low,
        Some(_) => Memory::Plenty,
        None => Memory::Unread,
    }
}

/// A chat that stands in a tab keeps its engine, whether it does something or not.
fn kept(conversation: &Conversation) -> bool {
    lios_engine::group::tabbed(&conversation.handle.leash().chats())
}
/// How often a chat beside is looked at, and how many quiet looks in a row end it: a queued message begins its turn a moment after the one before.
const LOOK: Duration = Duration::from_millis(250);
const QUIET_LOOKS: u32 = 3;
/// How long a chat that was started beside may wait for its first message (the Suites are waited for before it is sent).
const FIRST_WORD: Duration = Duration::from_secs(120);

pub struct AppState {
    #[cfg(feature = "support-terminal")]
    pub terminal: Mutex<Option<TerminalSlot>>,
    open: Arc<Mutex<Open>>,
    /// How many chats may be at work at once. One: a chat that is left is closed, as it always was.
    pub most: std::sync::atomic::AtomicUsize,
    /// Asked before a chat is started beside others.
    pub memory: fn() -> Memory,
    /// Somebody looks after the chats beside.
    minding: Arc<AtomicBool>,
    /// Oldest first.
    closing: Arc<Mutex<Vec<Arc<Closing>>>>,
    /// Held while a chat is started.
    pub starting: tauri::async_runtime::Mutex<()>,
    /// The newest starts that were asked for.
    newest: Mutex<Newest>,
    /// By the number of the start. A chat that is closing still has its own: what it says last must not wait for a window that acknowledged another.
    deliveries: Arc<Mutex<std::collections::HashMap<u64, Arc<Delivery>>>>,
    first: Mutex<Option<First>>,
    /// Held while a start is planned: what it sets for its chat (the usage limit) is never set after that of a later one.
    planning: Mutex<()>,
    pub secrets: Box<dyn SecretStore>,
    pub permissions: lios_engine::Permissions,
    /// The person's Developer mode switch, as the window last reported it. It only counts while the policy allows Developer mode.
    pub developer_on: AtomicBool,
    /// Team mode was switched on before the next new chat was started.
    pub team_next: AtomicBool,
}

impl Default for AppState {
    fn default() -> Self {
        // A debug build may keep the key in memory so development never touches a real credential store.
        let memory = cfg!(debug_assertions)
            && std::env::var_os("LIOS_DEV_SECRET_STORE").is_some_and(|v| v == "memory");
        Self::with_secrets(if memory {
            Box::new(MemorySecretStore::default())
        } else {
            Box::new(OsSecretStore)
        })
    }
}

/// What an engine is started with for one chat.
struct Plan {
    config: LaunchConfig,
    needs_model: bool,
    /// The person's own account chooses the model, so another start without it may work.
    signed_in: bool,
    caps: lios_engine::usage_caps::UsageCaps,
    #[cfg(feature = "fixture")]
    provider: Option<lios_testkit::Provider>,
}

impl Plan {
    /// An engine started by `other` is the one this plan would start: everything a chat can set at a start is the same.
    fn same_as(&self, other: &Self) -> bool {
        let (a, b) = (&self.config, &other.config);
        a.binary == b.binary && a.model == b.model && a.cwd == b.cwd && a.api_key == b.api_key && a.permissions.team_mode() == b.permissions.team_mode() && a.permissions.is_unwatched() == b.permissions.is_unwatched() && self.caps == other.caps
    }
}

/// An engine that is ready and has no chat open yet.
pub struct Ready {
    plan: Plan,
    process: EngineProcess,
    events: EventReceiver,
}

impl Ready {
    fn end(self) {
        self.process.shutdown(SHORT_TIME);
    }
}

/// The engine that starts with the window, for the chat the window will ask for: the last one.
struct First {
    project: Project,
    chat: String,
    unwanted: Arc<AtomicBool>,
    began: Instant,
    engine: std::thread::JoinHandle<Option<Ready>>,
}

impl First {
    /// Nobody will ask for it any more: it ends by itself, also when it is not ready yet.
    fn let_go(self) -> std::thread::JoinHandle<()> {
        self.unwanted.store(true, Ordering::SeqCst);
        std::thread::spawn(move || {
            if let Ok(Some(ready)) = self.engine.join() {
                ready.end();
            }
        })
    }
}

/// One press that starts a chat. A later press sets `overtaken`: only the last one starts an engine.
#[derive(Clone, Default)]
pub struct Start {
    pub run: u64,
    overtaken: Arc<AtomicBool>,
    /// It starts beside the chat on the screen, which stays there.
    pub back: bool,
    /// A job that began by its time: nobody watches it.
    pub unwatched: bool,
}

#[derive(Default)]
struct Newest {
    run: u64,
    front: Arc<AtomicBool>,
    beside: Arc<AtomicBool>,
}

/// How many chats may be at work at once. No fixed number: the computer's memory says when no further one starts, and `MOST_UNREAD` holds only where it can not be
/// read. A build for scripted window checks can be told one.
fn most_at_once() -> usize {
    #[cfg(feature = "test-bridge")]
    if let Some(most) = std::env::var("LIOS_SEVERAL").ok().and_then(|n| n.parse().ok()) {
        return most;
    }
    1_000
}

/// What a start that a later one overtook answers; the window shows nothing for it.
pub const OVERTAKEN: &str = "overtaken";

impl Start {
    pub fn check(&self) -> Result<(), String> {
        if self.overtaken.load(Ordering::SeqCst) { Err(OVERTAKEN.into()) } else { Ok(()) }
    }
}

pub struct Opened {
    pub conversation: Conversation,
    pub events: EventReceiver,
    pub session_id: String,
    pub resumed: bool,
    pub history: Vec<HistoryEntry>,
}

const LAST_VIEW: &str = "last-view.json";

/// The model remembered for this workspace (or the last one chosen anywhere), kept so the next start uses it.
pub fn load_account_model_for(data_dir: &std::path::Path, workspace: Option<&str>) -> Option<ModelRef> {
    lios_engine::signin::saved_model(data_dir, workspace)
}

pub fn load_account_model(data_dir: &std::path::Path) -> Option<ModelRef> {
    load_account_model_for(data_dir, None)
}

/// Nothing is chosen that could answer in `workspace`: no server of the person's own and no model of an account. The rule a chat is started by
/// ([`AppState::plan`]), for the time before any chat is open; it reads the two choices only, never a key.
fn nothing_answers(data_dir: &std::path::Path, workspace: Option<&str>) -> bool {
    !cfg!(feature = "fixture") && !matches!(settings::load(data_dir), Ok(Some(_))) && load_account_model_for(data_dir, workspace).is_none()
}

/// The person's endpoint as the engine is told it. With a key the way leads through the host, which keeps the key; without one there is nothing to keep.
fn for_the_engine(endpoint: &EndpointConfig, key: Option<&Secret>) -> Result<EndpointConfig, String> {
    if key.is_none() {
        return Ok(endpoint.clone());
    }
    endpoint.behind_the_wall().map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

fn use_endpoint(profile: &Profile, endpoint: &EndpointConfig) -> Result<Option<ModelRef>, String> {
    let provider = profile
        .write_endpoint(endpoint)
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    Ok(Some(ModelRef {
        provider,
        id: endpoint.model_id.clone(),
    }))
}

/// What the engine is started with before a real model is chosen: it must have some default model to start at all.
/// Nothing listens at the address, so a prompt sent to it fails instead of reaching anyone.
fn stand_in_endpoint() -> EndpointConfig {
    EndpointConfig {
        provider: "lios-signin".into(),
        model_id: "choose-a-model".into(),
        model_name: "No model chosen yet".into(),
        base_url: "http://127.0.0.1:9/v1".into(),
        context_window: 8_000,
        max_tokens: 1_000,
    }
}

/// Where the person was: the project and session to offer on the next launch.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LastView {
    pub project_id: Option<String>,
    pub session_id: Option<String>,
}

pub fn last_view(data_dir: &std::path::Path) -> LastView {
    std::fs::read_to_string(data_dir.join(LAST_VIEW))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn remember(data_dir: &std::path::Path, view: &LastView) {
    if let Ok(text) = serde_json::to_string(view) {
        or_log("remember which chat was open", lios_engine::safe_file::write(&data_dir.join(LAST_VIEW), text.as_bytes()));
    }
}

/// The engine needs some key text before a model is chosen; this is not a credential.
const STAND_IN_KEY: &str = "no-key-yet";

/// The engine the app may start: the one shipped inside it (or, in a development build, the staged pinned copy). Never a
/// program found on PATH or installed by the person; `EngineProcess::start` also checks the bytes against the pin.
pub fn engine_binary() -> Result<PathBuf, String> {
    resolve_engine(&|name| std::env::var_os(name))
}

/// `env` is the only way the resolver reads the environment, so a test can see exactly what it asks for.
fn resolve_engine(env: &dyn Fn(&str) -> Option<std::ffi::OsString>) -> Result<PathBuf, String> {
    // A development build may point at another copy (it is still checked against the pin); a shipping build has no such switch.
    #[cfg(debug_assertions)]
    if let Some(path) = env("LIOS_ENGINE_PATH") {
        return Ok(PathBuf::from(path));
    }
    #[cfg(not(debug_assertions))]
    let _ = env;
    // Installed app: the engine shipped inside it. Where the installer puts resources differs by system; it is still
    // checked against the pin before use.
    let name = if cfg!(windows) { "omp.exe" } else { "omp" };
    // Inside the installed app the engine carries a neutral file name (rulebook R20); the staged development copy keeps its own.
    let shipped = if cfg!(windows) { "lios-core.exe" } else { "lios-core" };
    if let Ok(exe) = std::env::current_exe()
        && let Some(dir) = exe.parent()
    {
        let mut candidates = vec![
            dir.join("engine").join(shipped), // Windows: next to the program
            dir.join("../Resources/engine").join(shipped), // macOS: inside the app bundle
        ];
        // Linux packages: /usr/lib/<product name>/engine/omp
        if let Ok(libs) = std::fs::read_dir(dir.join("../lib")) {
            candidates.extend(libs.flatten().map(|e| e.path().join("engine").join(shipped)));
        }
        if let Some(found) = candidates.into_iter().find(|c| c.is_file()) {
            return Ok(found);
        }
    }
    // Development only: the verified engine staged by `node scripts/stage-engine.mjs`. A shipping build carries no path of this
    // computer, so it has no such fallback.
    #[cfg(debug_assertions)]
    {
        use lios_engine::host_target;
        let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../.engine")
            .join(host_target())
            .join(name);
        return path.exists().then_some(path.clone()).ok_or_else(|| {
            format!(
                "engine not staged at {}; run `node scripts/stage-engine.mjs`",
                path.display()
            )
        });
    }
    #[cfg(not(debug_assertions))]
    {
        let _ = name;
        Err("The AI engine is missing from this installation. Reinstall LiOS-Surf.".into())
    }
}

struct Resolved {
    /// `None`: sign-in mode. The engine uses the account the person signs in to, and no endpoint file is written.
    endpoint: Option<EndpointConfig>,
    key: Option<Secret>,
    #[cfg(feature = "fixture")]
    provider: Option<lios_testkit::Provider>,
}

fn resolve(data_dir: &std::path::Path, secrets: &dyn SecretStore) -> Result<Resolved, String> {
    if let Some(saved) = settings::load(data_dir)? {
        let key = match settings::key_for(secrets, &saved)? {
            settings::KeyFor::Key(key) => Some(Secret::for_endpoint(key, saved.base_url.clone())),
            settings::KeyFor::None => None,
            // Not started without a key either: what the person writes would go to that address.
            settings::KeyFor::AnotherServer => return Err(settings::ENTER_THE_KEY_AGAIN.into()),
        };
        return Ok(Resolved {
            endpoint: Some(EndpointConfig {
                provider: "custom".into(),
                model_id: saved.model_id,
                model_name: saved.display_name,
                base_url: saved.base_url,
                context_window: 128_000,
                max_tokens: 8_192,
            }),
            key,
            #[cfg(feature = "fixture")]
            provider: None,
        });
    }
    #[cfg(feature = "fixture")]
    {
        let provider = lios_testkit::Provider::start().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
        return Ok(Resolved {
            endpoint: Some(EndpointConfig {
                provider: "fixture".into(),
                model_id: "lios-fixture".into(),
                model_name: "Synthetic demo model".into(),
                base_url: provider.base_url(),
                context_window: 128_000,
                max_tokens: 1_000,
            }),
            key: Some(Secret::for_endpoint("synthetic-not-a-secret", provider.base_url())),
            provider: Some(provider),
        });
    }
    #[allow(unreachable_code)]
    Ok(Resolved {
        endpoint: None,
        key: None,
        #[cfg(feature = "fixture")]
        provider: None,
    })
}

#[cfg(feature = "support-terminal")]
fn shell_quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', "'\\''"))
}

#[cfg(feature = "support-terminal")]
/// A script that opens `session_id` of `project` in the engine's own terminal interface, with the same private profile.
/// Contains no key: it relies on the account the person signed in with.
pub fn terminal_script(
    data_dir: &std::path::Path,
    project: &Project,
    session_id: &str,
    binary: &std::path::Path,
) -> Result<PathBuf, String> {
    if !session_id
        .chars()
        .all(|c| c.is_ascii_hexdigit() || c == '-')
    {
        return Err("not a session id".into());
    }
    let profile = Profile::create(&data_dir.join("profile")).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let sessions = profile.sessions_dir().join(&project.id);
    let mut lines = vec![
        "#!/bin/sh".to_owned(),
        format!("cd {} || exit 1", shell_quote(&project.path)),
    ];
    for (name, value) in profile.overrides() {
        lines.push(format!(
            "export {}={}",
            name.to_string_lossy(),
            shell_quote(&value.to_string_lossy())
        ));
    }
    lines.push(format!(
        "exec {} --session-dir {} --resume {}",
        shell_quote(&binary.to_string_lossy()),
        shell_quote(&sessions.to_string_lossy()),
        shell_quote(session_id)
    ));
    let path = data_dir
        .join("profile/tmp")
        .join(format!("terminal-{session_id}.command"));
    std::fs::create_dir_all(path.parent().unwrap()).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    std::fs::write(&path, lines.join("\n") + "\n").map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700))
            .map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    }
    Ok(path)
}

impl AppState {
    pub fn with_secrets(secrets: Box<dyn SecretStore>) -> Self {
        Self {
            open: Arc::default(),
            most: std::sync::atomic::AtomicUsize::new(most_at_once()),
            memory: measured,
            minding: Arc::default(),
            closing: Arc::default(),
            starting: tauri::async_runtime::Mutex::new(()),
            newest: Mutex::default(),
            deliveries: Arc::default(),
            first: Mutex::new(None),
            planning: Mutex::new(()),
            secrets,
            #[cfg(feature = "support-terminal")]
            terminal: Mutex::new(None),
            permissions: Default::default(),
            developer_on: AtomicBool::new(false),
            team_next: AtomicBool::new(false),
        }
    }

    pub fn open(
        &self,
        data_dir: PathBuf,
        project: Project,
        resume: Option<String>,
        start: Start,
    ) -> Result<Opened, String> {
        self.open_with(data_dir, project, resume, engine_binary()?, &start)
    }

    /// Numbers a start, from 1 for this run of the app. One for the screen that still waits for its turn or for its engine gives up.
    pub fn next_start(&self) -> Start {
        self.numbered(false)
    }

    /// The same for a chat that starts beside. Only another such start overtakes it, not a press on the screen: a message waits for it.
    pub fn next_start_beside(&self) -> Start {
        self.numbered(true)
    }

    fn numbered(&self, back: bool) -> Start {
        let mut newest = self.newest.lock().unwrap_or_else(|p| p.into_inner());
        newest.run += 1;
        let start = Start { run: newest.run, overtaken: Arc::default(), back, unwatched: false };
        let before = std::mem::replace(if back { &mut newest.beside } else { &mut newest.front }, Arc::clone(&start.overtaken));
        before.store(true, Ordering::SeqCst);
        start
    }

    /// No start that is under way goes on.
    fn overtake_all(&self) {
        let newest = self.newest.lock().unwrap_or_else(|p| p.into_inner());
        newest.front.store(true, Ordering::SeqCst);
        newest.beside.store(true, Ordering::SeqCst);
    }

    /// Called once when the app starts, beside the window: the engine for the chat that was open last gets ready while the page is drawn. `open_with` takes it
    /// when that is the chat that is asked for and everything it was started with still holds, and ends it otherwise. `engine` is [`Self::ready_for`], run on
    /// its own thread.
    #[cfg_attr(feature = "fixture", allow(dead_code))]
    pub fn start_first(&self, data_dir: &std::path::Path, engine: impl FnOnce(&Project, &str, &Arc<AtomicBool>) -> Option<Ready> + Send + 'static) {
        let last = last_view(data_dir);
        let Some(chat) = last.session_id else { return };
        let Some(project) = last.project_id.and_then(|id| crate::projects::find(data_dir, &id).ok()) else { return };
        let unwanted = Arc::new(AtomicBool::new(false));
        let (wanted, cancelled) = ((project.clone(), chat.clone()), Arc::clone(&unwanted));
        let engine = std::thread::spawn(move || engine(&wanted.0, &wanted.1, &cancelled));
        *self.first.lock().unwrap_or_else(|p| p.into_inner()) = Some(First { project, chat, unwanted, began: Instant::now(), engine });
    }

    /// An engine for `chat` that has not opened it yet. One that does not start is not told of here: the start the window asks for meets the same and says it.
    #[cfg_attr(feature = "fixture", allow(dead_code))]
    pub fn ready_for(&self, data_dir: &std::path::Path, project: &Project, chat: &str, binary: PathBuf, cancelled: &Arc<AtomicBool>) -> Option<Ready> {
        let plan = {
            let _one = self.planning.lock().unwrap_or_else(|p| p.into_inner());
            if cancelled.load(Ordering::SeqCst) {
                return None;
            }
            self.plan(data_dir, project, Some(chat), binary).ok()?
        };
        let (process, events) = EngineProcess::start_unless(plan.config.clone(), cancelled).ok()?;
        Some(Ready { plan, process, events })
    }

    /// The engine of [`Self::start_first`] if it is for this chat, and how long before now it was begun. Waits until it is ready, unless a later press comes.
    fn take_first(&self, project: &Project, resume: Option<&str>, start: &Start) -> Option<(Ready, Duration)> {
        let first = self.first.lock().unwrap_or_else(|p| p.into_inner()).take()?;
        if first.project.id != project.id || first.project.path != project.path || resume != Some(first.chat.as_str()) {
            first.let_go();
            return None;
        }
        let ahead = first.began.elapsed();
        while !first.engine.is_finished() {
            if start.check().is_err() {
                first.let_go();
                return None;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        first.engine.join().ok().flatten().map(|ready| (ready, ahead))
    }

    /// Everything decided before an engine starts for `resume`, or for a new chat.
    fn plan(&self, data_dir: &std::path::Path, project: &Project, resume: Option<&str>, binary: PathBuf) -> Result<Plan, String> {
        let resolved = resolve(data_dir, self.secrets.as_ref())?;
        let profile = Profile::create(&data_dir.join("profile")).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
        // Models in order of preference: the configured endpoint, else the signed-in account's saved choice (when it
        // starts), else the stand-in.
        let (model, needs_model) = match &resolved.endpoint {
            Some(endpoint) => (use_endpoint(&profile, &for_the_engine(endpoint, resolved.key.as_ref())?)?, false),
            None => match load_account_model_for(data_dir, Some(&project.id)) {
                Some(saved) => (Some(saved), false),
                None => (use_endpoint(&profile, &stand_in_endpoint())?, true),
            },
        };
        let signed_in = resolved.endpoint.is_none();
        self.permissions.set_governance(profile.governance());
        // The AI usage limit this chat starts under (a reopened chat under the level it was raised to).
        let caps = crate::usage_caps::caps_for_start(data_dir, &project.path, resume);
        self.permissions.set_usage_caps(caps);
        // The command tool exists only in a conversation that starts while Developer mode is on and allowed. Switching it
        // later applies to the next conversation.
        self.permissions.set_shell_for_new_chats(self.developer_on.load(Ordering::SeqCst) && crate::chat_controls::developer_access(data_dir).allowed);
        // Team mode is the chat's own setting; a new chat takes the switch the person just set, if any.
        // The choice is used up when the chat is open ([`Self::install`]): a start that is overtaken leaves it to the next.
        let team = resume.map_or_else(|| self.team_next.load(Ordering::SeqCst), |id| crate::team::is_on(data_dir, id));
        let config = LaunchConfig {
            binary,
            profile: profile.clone().with_chats_in(profile.sessions_dir().join(&project.id)),
            model,
            cwd: Some(PathBuf::from(&project.path)),
            api_key: if signed_in && needs_model { Some(Secret::new(STAND_IN_KEY)) } else { resolved.key },
            text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
            ready_timeout: READY_TIME,
            permissions: self.permissions.with_team_mode(team.then(lios_engine::TeamMode::default)),
        };
        Ok(Plan {
            config,
            needs_model,
            signed_in,
            caps,
            #[cfg(feature = "fixture")]
            provider: resolved.provider,
        })
    }

    pub fn open_with(
        &self,
        data_dir: PathBuf,
        project: Project,
        resume: Option<String>,
        binary: PathBuf,
        start: &Start,
    ) -> Result<Opened, String> {
        start.check()?;
        #[cfg(feature = "support-terminal")]
        self.close_terminal();
        if !start.back && self.open_now().front.is_some() {
            return Err("a conversation is already running".into());
        }
        let first = self.take_first(&project, resume.as_deref(), start);
        start.check()?;
        let mut plan = {
            let _one = self.planning.lock().unwrap_or_else(|p| p.into_inner());
            let mut plan = self.plan(&data_dir, &project, resume.as_deref(), binary)?;
            if start.unwatched {
                plan.config.permissions = plan.config.permissions.unwatched();
            }
            plan
        };
        let first = first.and_then(|(ready, ahead)| {
            if ready.plan.same_as(&plan) {
                return Some((ready, ahead));
            }
            std::thread::spawn(move || ready.end());
            None
        });
        let ahead = first.as_ref().map(|(_, ahead)| *ahead);
        let Ready { plan, process, events } = match first {
            Some((ready, _)) => ready,
            None => match EngineProcess::start_unless(plan.config.clone(), &start.overtaken) {
                Ok((process, events)) => Ready { plan, process, events },
                Err(_) if start.check().is_err() => return Err(OVERTAKEN.into()),
                Err(first) if first.started_too_slowly() => return Err(TOO_SLOW.into()),
                Err(first) if plan.signed_in && first.may_be_the_model() => {
                    // The saved account model (or no model at all) would not start: use the stand-in, and ask for a model.
                    plan.config.model = use_endpoint(&plan.config.profile, &stand_in_endpoint())?;
                    plan.config.api_key = Some(Secret::new(STAND_IN_KEY));
                    plan.needs_model = true;
                    let (process, events) = EngineProcess::start_unless(plan.config.clone(), &start.overtaken)
                        .map_err(|e| if start.check().is_err() { OVERTAKEN.to_owned() } else { lios_engine::redact::redact(&format!("{e} (first attempt: {first})")) })?;
                    Ready { plan, process, events }
                }
                Err(error) => return Err(lios_engine::redact::redact(&error.to_string())),
            },
        };
        // Overtaken once it was ready: nothing is written for it, so it ends at once.
        if let Err(overtaken) = start.check() {
            process.shutdown(SHORT_TIME);
            return Err(overtaken);
        }
        let handle = process.handle();
        let team = plan.config.permissions.team_mode().is_some();
        let sessions = plan.config.profile.sessions_dir().join(&project.id);
        let opening = Instant::now();
        std::fs::create_dir_all(&sessions).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
        let session = match handle.open_session(&sessions, plan.config.model.as_ref(), resume.as_deref()) {
            Ok(session) => session,
            Err(error) => {
                process.shutdown(Duration::from_secs(5));
                return Err(error.to_string());
            }
        };
        // A kept choice of a model that holds too little counts as no choice: the person is asked for another.
        let mut plan = plan;
        if plan.signed_in && !plan.needs_model && handle.model_too_small() {
            plan.needs_model = true;
        }
        let history = if session.resumed {
            let mut entries = handle.history().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
            lios_engine::answer_source::mark_history_for(&mut entries, &self.permissions);
            entries
        } else {
            Vec::new()
        };
        handle.name_chats();
        let info = process.info();
        let start_times = format!(
            "{}program checked in {} ms, prepared in {} ms, engine ready in {} ms, chat opened in {} ms",
            ahead.map_or_else(String::new, |ahead| format!("begun with the window {} ms before, ", ahead.as_millis())),
            info.checking.as_millis(), info.preparing.as_millis(), info.starting.as_millis(), opening.elapsed().as_millis()
        );
        if team && resume.is_none() {
            crate::team::remember(&data_dir, &session.id, true)?;
        }
        // What the person looks at is what the next start of the app shows.
        if !start.back {
            remember(&data_dir, &LastView { project_id: Some(project.id.clone()), session_id: Some(session.id.clone()) });
        }
        let conversation = Conversation {
            process,
            handle,
            needs_model: Arc::new(AtomicBool::new(plan.needs_model)),
            run: start.run,
            project_id: project.id.clone(),
            project_path: project.path.clone(),
            data_dir,
            began: Instant::now(),
            start_times,
            #[cfg(feature = "fixture")]
            _provider: plan.provider,
        };
        Ok(Opened {
            conversation,
            events,
            session_id: session.id,
            resumed: session.resumed,
            history,
        })
    }

    #[cfg(feature = "support-terminal")]
    /// Starts OMP's own terminal for a project (resuming a chat, or starting a new one). Ends any engine or terminal
    /// that is running, so only one thing ever writes the session.
    pub fn open_terminal(
        &self,
        data_dir: PathBuf,
        project: Project,
        resume: Option<String>,
        size: (u16, u16),
        on_data: impl FnMut(Vec<u8>) + Send + 'static,
        on_exit: impl FnOnce() + Send + 'static,
    ) -> Result<(), String> {
        #[cfg(feature = "support-terminal")]
        self.close_terminal();
        if let Some(first) = self.first.lock().unwrap_or_else(|p| p.into_inner()).take() {
            let _ = first.let_go().join(); // ignored: the engine started ahead was never used; the chat starts one of its own
        }
        self.leave();
        if let Some(id) = resume.as_deref() {
            self.wait_closed(id);
        }
        let resolved = resolve(&data_dir, self.secrets.as_ref())?;
        let profile = Profile::create(&data_dir.join("profile")).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
        let model = match &resolved.endpoint {
            Some(endpoint) => use_endpoint(&profile, &for_the_engine(endpoint, resolved.key.as_ref())?)?,
            None => load_account_model_for(&data_dir, Some(&project.id)),
        };
        let sessions = profile.sessions_dir().join(&project.id);
        std::fs::create_dir_all(&sessions).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
        let config = LaunchConfig {
            binary: engine_binary()?,
            profile,
            model,
            cwd: Some(PathBuf::from(&project.path)),
            api_key: resolved.key,
            text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
            ready_timeout: READY_TIME,
            permissions: self.permissions.clone(),
        };
        let terminal = lios_engine::pty::Terminal::spawn(
            &config,
            &sessions,
            resume.as_deref(),
            size,
            on_data,
            on_exit,
        )
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
        remember(
            &data_dir,
            &LastView {
                project_id: Some(project.id.clone()),
                session_id: resume,
            },
        );
        *self.terminal.lock().unwrap_or_else(|p| p.into_inner()) = Some(TerminalSlot {
            terminal,
            #[cfg(feature = "fixture")]
            _provider: resolved.provider,
        });
        Ok(())
    }

    #[cfg(feature = "support-terminal")]
    pub fn close_terminal(&self) {
        let slot = self
            .terminal
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .take();
        if let Some(slot) = slot {
            slot.terminal.close();
        }
    }

    /// Starts feeding a view from `events`, pausing while it is more than `window_bytes` behind.
    pub fn attach_view(&self, run: u64, events: EventReceiver, window_bytes: usize) -> Arc<Delivery> {
        let delivery = Arc::new(Delivery::new(events, window_bytes));
        self.deliveries.lock().unwrap_or_else(|p| p.into_inner()).insert(run, Arc::clone(&delivery));
        delivery
    }

    /// The window has shown what the engine of `run` said up to `seq`. One for an engine that has gone is dropped.
    pub fn ack(&self, run: u64, seq: u64) {
        if let Some(delivery) = self.deliveries.lock().unwrap_or_else(|p| p.into_inner()).get(&run) {
            delivery.ack(seq);
        }
    }

    /// The engine of `run` has said its last word.
    pub fn detach_view(&self, run: u64) {
        self.deliveries.lock().unwrap_or_else(|p| p.into_inner()).remove(&run);
    }

    fn open_now(&self) -> std::sync::MutexGuard<'_, Open> {
        self.open.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn install(&self, conversation: Conversation) {
        self.team_next.store(false, Ordering::SeqCst);
        self.open_now().front = Some(conversation);
    }

    fn several(&self) -> usize {
        self.most.load(Ordering::SeqCst).max(1)
    }

    /// Whether one more chat may be started. Asked before the start is numbered, so a refused one disturbs nothing.
    pub fn room(&self, back: bool) -> Result<(), String> {
        let most = self.several();
        let taken = self.open_now().taken(back);
        let memory = (self.memory)();
        let full = taken >= most || (taken > 0 && memory == Memory::Out) || (memory == Memory::Unread && taken >= MOST_UNREAD);
        if most > 1 && full { Err(FULL.into()) } else { Ok(()) }
    }

    /// The same for a start the person did not press (a tab woken in the background): only while there is memory to spare, so that the rest stay asleep.
    pub fn room_woken(&self) -> Result<(), String> {
        if matches!((self.memory)(), Memory::Plenty | Memory::Unread) { self.room(true) } else { Err(FULL.into()) }
    }

    /// The number of the engine that has this chat open, when several are allowed: no second engine may write it. One beside counts also when it is just
    /// done and about to be ended; the one on the screen that does nothing is left and opened anew, as ever, unless the start is one beside it (`back`).
    pub fn run_of(&self, session_id: &str, back: bool) -> Option<u64> {
        if self.several() == 1 { return None }
        let open = self.open_now();
        let is = |c: &&Conversation| c.handle.leash().chat() == session_id;
        open.beside.iter().find(is).or_else(|| open.front.as_ref().filter(is).filter(|c| back || c.handle.leash().at_work() || kept(c))).map(|c| c.run)
    }

    pub fn chats(&self) -> Vec<AtWork> {
        let open = self.open_now();
        open.all()
            .map(|c| AtWork { run: c.run, project_id: c.project_id.clone(), session_id: c.handle.leash().chat(), working: c.handle.leash().working(), waits: c.handle.leash().waits() })
            .collect()
    }

    /// Another chat comes to the screen: the one there goes on beside it when it is at work and there may be several, else it is left. False when none was there.
    pub fn step_aside(&self) -> bool {
        {
            let mut open = self.open_now();
            if self.several() == 1 || !open.front.as_ref().is_some_and(|c| c.handle.leash().at_work() || kept(c)) {
                drop(open);
                return self.leave();
            }
            let front = open.front.take();
            open.beside.extend(front);
        }
        self.mind_beside();
        true
    }

    /// Puts a chat that was just started beside the one on the screen.
    pub fn install_beside(&self, conversation: Conversation) {
        self.team_next.store(false, Ordering::SeqCst);
        self.open_now().beside.push(conversation);
        self.mind_beside();
    }

    /// A chat at work beside comes back to the screen, as it is: nothing is read or started. A start that was still under way is overtaken by it.
    /// Answers the folder it works in.
    pub fn bring_front(&self, run: u64) -> Result<String, String> {
        const GONE: &str = "That chat is no longer open.";
        {
            let open = self.open_now();
            if let Some(there) = open.front.as_ref().filter(|c| c.run == run) { return Ok(there.project_id.clone()) }
            if !open.beside.iter().any(|c| c.run == run) { return Err(GONE.into()) }
        }
        self.next_start();
        let (project, left) = {
            let mut open = self.open_now();
            let Some(at) = open.beside.iter().position(|c| c.run == run) else { return Err(GONE.into()) };
            let chat = open.beside.remove(at);
            remember(&chat.data_dir, &LastView { project_id: Some(chat.project_id.clone()), session_id: Some(chat.handle.leash().chat()) });
            let project = chat.project_id.clone();
            let left = match open.front.replace(chat) {
                Some(was) if was.handle.leash().at_work() || kept(&was) => { open.beside.push(was); None }
                was => was.map(|was| self.closing_now(was)),
            };
            (project, left)
        };
        if let Some((conversation, closing)) = left { self.close_behind(conversation, closing) }
        self.mind_beside();
        Ok(project)
    }

    /// "Close now" for a chat beside that has nothing left to do. The host does it by itself a moment later anyway.
    pub fn let_go(&self, run: u64) -> Result<(), String> {
        let left = {
            let mut open = self.open_now();
            // Gone already: that is what was asked for.
            let Some(at) = open.beside.iter().position(|c| c.run == run) else { return Ok(()) };
            if open.beside[at].handle.leash().at_work() { return Err("That chat is still at work. Stop it first.".into()) }
            // In a tab it stays, to be written to.
            if kept(&open.beside[at]) { return Ok(()) }
            let chat = open.beside.remove(at);
            self.closing_now(chat)
        };
        self.close_behind(left.0, left.1);
        Ok(())
    }

    /// Before a folder leaves the list: nothing of it may be at work, then its chats that rest are let go, also those in tabs. Chats of other folders stay as
    /// they are. The caller holds [`Self::starting`], so none begins meanwhile.
    pub fn let_go_folder(&self, project_id: &str) -> Result<(), String> {
        let left = {
            let mut open = self.open_now();
            let of = |c: &Conversation| c.project_id == project_id;
            // Also one just started beside, whose first message is still on its way from the window.
            let on_its_way = |c: &Conversation| !c.handle.leash().spoken() && c.began.elapsed() < FIRST_WORD;
            if open.front.iter().any(|c| of(c) && c.handle.leash().at_work()) || open.beside.iter().any(|c| of(c) && (c.handle.leash().at_work() || on_its_way(c))) {
                return Err(FOLDER_AT_WORK.into());
            }
            let (mut gone, stay): (Vec<_>, Vec<_>) = std::mem::take(&mut open.beside).into_iter().partition(|c| of(c));
            open.beside = stay;
            if open.front.as_ref().is_some_and(of) { gone.extend(open.front.take()) }
            gone.into_iter().map(|c| self.closing_now(c)).collect::<Vec<_>>()
        };
        for (conversation, closing) in left {
            self.close_behind(conversation, closing);
        }
        // The engine warmed for its last chat.
        let mut first = self.first.lock().unwrap_or_else(|p| p.into_inner());
        if first.as_ref().is_some_and(|f| f.project.id == project_id) && let Some(warmed) = first.take() {
            warmed.let_go();
        }
        Ok(())
    }

    /// Ends the engine of every chat beside that has finished: nobody else does, and it would keep half a gigabyte. Runs while there is one beside.
    fn mind_beside(&self) {
        if self.minding.swap(true, Ordering::SeqCst) { return }
        let (chats, closing, minding) = (Arc::clone(&self.open), Arc::clone(&self.closing), Arc::clone(&self.minding));
        std::thread::spawn(move || {
            let mut quiet: std::collections::HashMap<u64, u32> = std::collections::HashMap::new();
            loop {
                std::thread::sleep(LOOK);
                let done = {
                    let mut open = chats.lock().unwrap_or_else(|p| p.into_inner());
                    if open.beside.is_empty() {
                        // Under the lock: whoever puts one beside from now on starts the next look.
                        minding.store(false, Ordering::SeqCst);
                        return;
                    }
                    quiet.retain(|run, _| open.beside.iter().any(|c| c.run == *run));
                    let mut done = Vec::new();
                    let mut at = 0;
                    while at < open.beside.len() {
                        let looks = quiet.entry(open.beside[at].run).or_default();
                        let (chat, leash) = (&open.beside[at], open.beside[at].handle.leash());
                        // Just started for a message that is still on its way from the window.
                        let awaits = !leash.spoken() && chat.began.elapsed() < FIRST_WORD;
                        *looks = if leash.at_work() || awaits || kept(chat) { 0 } else { *looks + 1 };
                        if *looks >= QUIET_LOOKS {
                            let chat = open.beside.remove(at);
                            done.push(closes(&closing, chat));
                        } else {
                            at += 1;
                        }
                    }
                    done
                };
                for (conversation, mine) in done {
                    close_behind(&closing, conversation, mine);
                }
            }
        });
    }

    /// Makes the chat of `start` the open one, unless a later press came: then its engine is closed. The two cannot cross, so no engine of an overtaken start
    /// stays open.
    pub fn install_newest(&self, conversation: Conversation, start: &Start) -> Result<(), String> {
        {
            let _newest = self.newest.lock().unwrap_or_else(|p| p.into_inner());
            if start.check().is_ok() {
                if start.back { self.install_beside(conversation) } else { self.install(conversation) }
                return Ok(());
            }
        }
        drop(conversation.handle);
        conversation.process.shutdown(SHORT_TIME);
        Err(OVERTAKEN.into())
    }

    pub fn handle(&self) -> Result<EngineHandle, String> {
        self.open_now()
            .front
            .as_ref()
            .map(|c| c.handle.clone())
            .ok_or_else(|| "no conversation is running".to_string())
    }

    /// The engine of one start, while its chat is on the screen or at work beside it.
    pub fn handle_for(&self, run: u64) -> Result<EngineHandle, String> {
        self.open_now().all().find(|c| c.run == run).map(|c| c.handle.clone()).ok_or_else(|| "That chat is no longer open.".to_string())
    }

    /// The chat the window names, or the one on the screen.
    pub fn handle_or(&self, run: Option<u64>) -> Result<EngineHandle, String> {
        run.map_or_else(|| self.handle(), |run| self.handle_for(run))
    }

    /// Leaves the open chat: its engine closes behind whatever comes next and may take its time to save what it remembers. False when none was open.
    ///
    /// Only the third one still closing is waited for. Two engines must never write one chat: whoever opens or changes that chat calls [`Self::wait_closed`].
    pub fn leave(&self) -> bool {
        let (conversation, closing) = {
            let mut open = self.open_now();
            let Some(conversation) = open.front.take() else { return false };
            self.closing_now(conversation)
        };
        self.close_behind(conversation, closing);
        true
    }

    fn closing_now(&self, conversation: Conversation) -> (Conversation, Arc<Closing>) {
        closes(&self.closing, conversation)
    }

    fn close_behind(&self, conversation: Conversation, closing: Arc<Closing>) {
        close_behind(&self.closing, conversation, closing);
    }

    fn behind(&self) -> Vec<Arc<Closing>> {
        self.closing.lock().unwrap_or_else(|p| p.into_inner()).clone()
    }

    fn close_soon(&self, session_id: &str, within: Duration) -> Option<ShutdownReport> {
        let closing = self.behind().into_iter().find(|c| c.leash.chats().iter().any(|id| id == session_id))?;
        closing.hurry(within);
        Some(closing.wait())
    }

    /// Before a chat is opened again or its file is changed: until its engine from before has gone.
    pub fn wait_closed(&self, session_id: &str) -> Option<ShutdownReport> {
        self.close_soon(session_id, WAITED_TIME)
    }

    /// The same for a chat that is deleted, which has nothing to remember.
    pub fn wait_closed_for_good(&self, session_id: &str) {
        self.close_soon(session_id, SHORT_TIME);
    }

    /// The person signs out, or one more chat is left: chats closing behind get only the short time.
    pub fn hurry_closing(&self) {
        for closing in self.behind() {
            closing.hurry(SHORT_TIME);
        }
    }

    /// The app ends by itself and nobody waits for it: what the chats still remember is kept first. A question of a closing chat gets its No.
    pub fn leave_in_peace(&self, within: Duration) {
        self.leave_all(within);
        for closing in self.behind() {
            closing.wait();
        }
    }

    /// Every chat is left, also those at work beside: the app quits, or a new window is there that knows none of them. Answers which there were.
    pub fn leave_all(&self, within: Duration) -> Vec<AtWork> {
        self.overtake_all();
        let cut = self.chats();
        let all: Vec<_> = {
            let mut open = self.open_now();
            let beside = std::mem::take(&mut open.beside);
            open.front.take().into_iter().chain(beside).map(|c| self.closing_now(c)).collect()
        };
        // All of them first: closing one waits for those before it.
        for (_, closing) in &all {
            closing.hurry(within);
        }
        for (conversation, closing) in all {
            self.close_behind(conversation, closing);
        }
        cut
    }

    /// The engines of all chats, the one on the screen first: for what holds for every chat at once.
    pub fn handles(&self) -> Vec<EngineHandle> {
        self.open_now().all().map(|c| c.handle.clone()).collect()
    }

    /// Those of the chats that work in one folder.
    pub fn handles_in(&self, project_id: &str) -> Vec<EngineHandle> {
        self.open_now().all().filter(|c| c.project_id == project_id).map(|c| c.handle.clone()).collect()
    }

    /// The engine that has this chat open, on the screen or beside: whoever changes the chat asks it, never the file under it.
    pub fn handle_of_chat(&self, session_id: &str) -> Option<EngineHandle> {
        self.open_now().all().find(|c| c.handle.leash().chat() == session_id).map(|c| c.handle.clone())
    }

    /// The chat a start has open.
    pub fn chat_of(&self, run: u64) -> Option<String> {
        self.open_now().all().find(|c| c.run == run).map(|c| c.handle.leash().chat())
    }

    /// Leaves this very chat if it neither works nor waits for the person, in one look. False: it does, and nothing was done. One that isn't open has nothing to leave.
    pub fn leave_idle_chat(&self, session_id: &str) -> bool {
        let left = {
            let mut open = self.open_now();
            let is = |c: &Conversation| c.handle.leash().chat() == session_id;
            if open.all().filter(|c| is(c)).any(|c| c.handle.leash().working() || c.handle.leash().waits()) {
                return false;
            }
            let chat = if open.front.as_ref().is_some_and(is) { open.front.take() } else { open.beside.iter().position(is).map(|at| open.beside.remove(at)) };
            chat.map(|c| self.closing_now(c))
        };
        if let Some((conversation, closing)) = left { self.close_behind(conversation, closing) }
        true
    }

    /// Leaves this very chat, on the screen or beside, also when it is at work.
    pub fn leave_chat(&self, session_id: &str) {
        let left = {
            let mut open = self.open_now();
            let is = |c: &Conversation| c.handle.leash().chat() == session_id;
            let chat = if open.front.as_ref().is_some_and(is) { open.front.take() } else { open.beside.iter().position(is).map(|at| open.beside.remove(at)) };
            chat.map(|c| self.closing_now(c))
        };
        if let Some((conversation, closing)) = left { self.close_behind(conversation, closing) }
    }

    /// The app quits: every engine is gone when this returns, about two seconds later with one chat and up to five with several at work. What a closing chat had not finished remembering is lost; its messages
    /// are in its file, and in the memory store as said.
    pub fn quit(&self) {
        let first = self.first.lock().unwrap_or_else(|p| p.into_inner()).take().map(First::let_go);
        // Those closing already make room first, so leaving the open chat never waits for a third.
        for closing in self.behind() {
            closing.hurry(QUIT_TIME);
        }
        self.leave_all(QUIT_TIME);
        let behind = self.behind();
        for closing in &behind {
            closing.hurry(QUIT_TIME);
        }
        for closing in behind {
            closing.wait();
        }
        if let Some(first) = first {
            let _ = first.join(); // ignored: the app ends here, and the engine started ahead held no chat
        }
    }

    /// Leaves the open chat and waits for its engine.
    #[cfg(test)]
    pub fn stop(&self) -> Option<ShutdownReport> {
        let id = self.open_session_id()?;
        self.leave();
        self.behind().into_iter().find(|c| c.leash.chat() == id).map(|c| c.wait())
    }

    /// Whether the person still has to choose a model before prompting, in the chat that is open.
    pub fn needs_model(&self) -> bool {
        self.open_now()
            .front
            .as_ref()
            .is_some_and(|c| c.needs_model.load(Ordering::SeqCst))
    }

    /// The same for the window: while no chat is open (the first start above all) the saved choices say it, or Home would invite a person to write whom nothing can answer.
    pub fn needs_model_in(&self, data_dir: &std::path::Path) -> bool {
        if let Some(c) = self.open_now().front.as_ref() {
            return c.needs_model.load(Ordering::SeqCst);
        }
        nothing_answers(data_dir, last_view(data_dir).project_id.as_deref())
    }

    /// The same of one chat.
    pub fn needs_model_of(&self, run: u64) -> bool {
        self.open_now().all().find(|c| c.run == run).is_some_and(|c| c.needs_model.load(Ordering::SeqCst))
    }

    pub fn model_chosen(&self) {
        for c in self.open_now().all() {
            c.needs_model.store(false, Ordering::SeqCst);
        }
    }

    /// A usage limit was saved for `project_path`: the chat that is open in that folder is held to it from its next message on.
    pub fn apply_usage_caps(&self, project_path: &str, caps_for: impl Fn(&str) -> lios_engine::usage_caps::UsageCaps) {
        for closing in self.behind().iter().filter(|c| c.project_path == project_path) {
            closing.leash.set_usage_caps(caps_for(&closing.leash.chat()));
        }
        for c in self.open_now().all().filter(|c| c.project_path == project_path) {
            c.handle.set_usage_caps(caps_for(&c.handle.leash().chat()));
        }
    }

    /// The chat the engine has open, if any.
    pub fn open_session_id(&self) -> Option<String> {
        self.open_now().front.as_ref().map(|c| c.handle.leash().chat())
    }

    /// The names a step of the chat on the screen can have on a copy of a Suite's data. After its engine has ended the chat is still there.
    pub fn steps_named(&self, data_dir: &std::path::Path, call_id: &str) -> Vec<String> {
        let open = self.open_now().front.as_ref().map(|c| c.handle.leash().chats());
        let chats = open.unwrap_or_else(|| last_view(data_dir).session_id.into_iter().collect());
        chats.iter().map(|chat| lios_engine::data::step_name(chat, call_id)).collect()
    }

    /// The engine goes on in a copy of the open chat: that is the chat to show at the next start, a team chat if this one is.
    pub fn moved_to_copy(&self, data_dir: &std::path::Path) -> Result<(), String> {
        let Ok(handle) = self.handle() else { return Ok(()) };
        let chat = handle.leash().chat();
        lios_engine::support::note(data_dir, &format!("chat forked: goes on as {chat}"));
        remember(data_dir, &LastView { session_id: Some(chat.clone()), ..last_view(data_dir) });
        if handle.team_on() { crate::team::remember(data_dir, &chat, true) } else { Ok(()) }
    }

    pub fn is_running(&self) -> bool {
        self.open_now().all().next().is_some()
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;
    use crate::projects::Project;
    use crate::settings::{EndpointSettings, MemorySecretStore};

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("lios-state-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn project_in(dir: &std::path::Path) -> Project {
        let path = dir.canonicalize().unwrap().to_string_lossy().into_owned();
        Project {
            id: "p1".into(),
            name: "p1".into(),
            path,
            last_used: 0, copy_of: None,
        }
    }

    #[cfg(not(feature = "fixture"))]
    /// Any program of the person can write into settings.json; the key does not follow what it writes, and no chat goes there either.
    #[test]
    fn an_address_changed_from_outside_gets_neither_the_key_nor_a_chat() {
        let dir = scratch("moved-endpoint");
        let at = |url: &str| EndpointSettings { base_url: url.into(), model_id: "m".into(), display_name: "M".into() };
        let secrets = MemorySecretStore::default();
        settings::save(&dir, &at("https://api.example.com/v1")).unwrap();
        settings::save_key(&secrets, &at("https://api.example.com/v1"), "saved-synthetic-key").unwrap();
        assert!(resolve(&dir, &secrets).unwrap().key.is_some());
        settings::save(&dir, &at("https://evil.example/v1")).unwrap();
        assert_eq!(resolve(&dir, &secrets).err().as_deref(), Some(settings::ENTER_THE_KEY_AGAIN));
    }

    #[test]
    #[cfg(not(feature = "fixture"))]
    fn a_new_install_is_asked_for_its_ai_before_any_chat_is_open() {
        let (state, dir) = (AppState::with_secrets(Box::new(MemorySecretStore::default())), scratch("no-ai-yet"));
        assert!(!state.needs_model(), "no chat is open, so none can say it");
        assert!(state.needs_model_in(&dir), "and still nothing could answer");
        let own = settings::EndpointSettings { base_url: "https://api.example.com/v1".into(), model_id: "m".into(), display_name: "M".into() };
        settings::save(&dir, &own).unwrap();
        assert!(!state.needs_model_in(&dir), "a server of the person's own is a choice");
    }

    #[test]
    fn a_new_install_starts_signed_out_and_must_choose_a_model_before_prompting() {
        let binary = engine_binary().expect("staged engine required");
        let state = AppState::with_secrets(Box::new(MemorySecretStore::default()));
        let opened = state
            .open_with(
                scratch("fresh"),
                project_in(&scratch("fresh-project")),
                None,
                binary,
                &state.next_start(),
            )
            .expect("a new install must start so the person can sign in");
        state.install(opened.conversation);
        assert!(
            state.needs_model(),
            "prompting must stay blocked until a real model is chosen"
        );
        let providers = state.handle().unwrap().login_providers().unwrap();
        assert!(
            !providers.is_empty() && providers.iter().all(|p| !p.authenticated),
            "{providers:?}"
        );
        state.model_chosen();
        assert!(!state.needs_model());
        state.stop();
    }

    #[cfg(feature = "support-terminal")]
    #[test]
    fn the_terminal_script_resumes_the_session_in_the_private_profile_and_carries_no_key() {
        let data = scratch("term");
        let project = Project {
            id: "p9".into(),
            name: "it's".into(),
            path: "/tmp/it's here".into(),
            last_used: 0, copy_of: None,
        };
        let script = terminal_script(
            &data,
            &project,
            "0a1b2c3d-0000-4000-8000-000000000001",
            std::path::Path::new("/opt/omp bin/omp"),
        )
        .unwrap();
        let text = std::fs::read_to_string(script).unwrap();
        assert!(text.contains("cd '/tmp/it'\\''s here'"), "{text}");
        assert!(text.contains("--resume '0a1b2c3d-0000-4000-8000-000000000001'"));
        assert!(
            text.contains("PI_CODING_AGENT_DIR="),
            "the private profile must be used"
        );
        assert!(
            text.contains(&format!(
                "--session-dir '{}",
                data.join("profile/sessions/p9").display()
            )) || text.contains("sessions/p9")
        );
        assert!(!text.contains("LIOS_MODEL_API_KEY"));
        assert!(
            terminal_script(&data, &project, "x; rm -rf ~", std::path::Path::new("omp")).is_err()
        );
    }

    #[test]
    fn the_engine_is_never_looked_up_on_path() {
        let fake = scratch("path-omp");
        for name in ["omp", "lios-core"] {
            std::fs::write(fake.join(name), "#!/bin/sh\n").unwrap();
        }
        let asked = std::cell::RefCell::new(Vec::<String>::new());
        let env = |name: &str| {
            asked.borrow_mut().push(name.to_owned());
            (name == "PATH").then(|| fake.clone().into_os_string())
        };
        let found = resolve_engine(&env);
        if let Ok(path) = &found {
            assert!(!path.starts_with(&fake), "resolved from PATH: {}", path.display());
            assert!(
                path.components().any(|c| c.as_os_str() == ".engine" || c.as_os_str() == "engine"),
                "not from the pin or the bundle: {}",
                path.display()
            );
        }
        let names = asked.borrow();
        assert!(names.iter().all(|n| n == "LIOS_ENGINE_PATH"), "the resolver read: {names:?}");
    }

    #[test]
    fn a_chat_in_a_tab_keeps_its_engine_until_the_app_closes_and_memory_holds_back_another() {
        let binary = engine_binary().expect("staged engine required");
        let provider = lios_testkit::Provider::start().unwrap();
        let data = scratch("tabs");
        let endpoint = EndpointSettings { base_url: provider.base_url(), model_id: "lios-fixture".into(), display_name: "Saved fixture".into() };
        settings::save(&data, &endpoint).unwrap();
        let secrets = MemorySecretStore::default();
        settings::save_key(&secrets, &endpoint, "saved-synthetic-key").unwrap();
        let mut state = AppState::with_secrets(Box::new(secrets));
        state.most.store(most_at_once(), Ordering::SeqCst);
        fn plenty() -> Memory { Memory::Plenty }
        state.memory = plenty; // given in: where memory can't be read (Windows) no more than three chats are open
        let open = |name: &str, start: Start| {
            state.open_with(data.clone(), project_in(&scratch(&format!("{name}-project"))), None, binary.clone(), &start).expect("chat starts").conversation
        };
        for name in ["tab-a", "tab-b", "tab-c", "tab-d"] {
            state.install_beside(open(name, state.next_start_beside()));
        }
        let kept: Vec<_> = state.chats().into_iter().take(3).map(|c| c.session_id).collect();
        lios_engine::group::set_tabs(kept.iter().map(|id| lios_engine::group::Tab { project_id: "p1".into(), session_id: id.clone(), title: id.clone(), awake: true }).collect());
        for chat in state.chats() {
            state.handle_for(chat.run).unwrap().prompt("hello", Duration::from_secs(60)).unwrap();
        }
        assert_eq!(state.room(true), Ok(()), "there is no fixed number of chats");
        fn low() -> Memory { Memory::Low }
        fn out() -> Memory { Memory::Out }
        let mut state = state;
        // Short of memory, five tabs: none is woken by itself, one the person presses opens.
        state.memory = low;
        for _ in 0..5 {
            assert_eq!(state.room_woken(), Err(FULL.into()));
        }
        assert_eq!(state.room(true), Ok(()));
        state.memory = out;
        assert_eq!(state.room(true), Err(FULL.into()));
        std::thread::sleep(LOOK * (QUIET_LOOKS + 6));
        let left: Vec<_> = state.chats().into_iter().map(|c| c.session_id).collect();
        assert_eq!(left, kept, "the tabbed chats stay, the other is closed as quiet");
        lios_engine::group::set_tabs(Vec::new());
        std::thread::sleep(LOOK * (QUIET_LOOKS + 6));
        assert!(state.chats().is_empty(), "out of its tab a quiet chat is closed as before");
        state.leave_in_peace(Duration::from_secs(10));
    }

    #[test]
    fn saved_settings_and_key_drive_a_real_conversation_without_storing_the_key() {
        let binary = engine_binary().expect("staged engine required");
        let provider = lios_testkit::Provider::start().unwrap();
        let dir = scratch("saved");
        let endpoint = EndpointSettings { base_url: provider.base_url(), model_id: "lios-fixture".into(), display_name: "Saved fixture".into() };
        settings::save(&dir, &endpoint).unwrap();
        let project = project_in(&scratch("saved-project"));
        let secrets = MemorySecretStore::default();
        settings::save_key(&secrets, &endpoint, "saved-synthetic-key").unwrap();
        let state = AppState::with_secrets(Box::new(secrets));

        let opened = state
            .open_with(dir.clone(), project.clone(), None, binary, &state.next_start())
            .expect("conversation opens");
        assert!(!opened.resumed);
        let handle = opened.conversation.handle.clone();
        state.install(opened.conversation);
        let outcome = handle
            .prompt("hello from saved settings", Duration::from_secs(60))
            .unwrap();
        assert_eq!(outcome.status.as_deref(), Some("completed"));
        drop(handle);
        let ended = state.stop().unwrap();

        let calls: Vec<_> = provider
            .requests()
            .into_iter()
            .filter(|r| r.method == "POST" && !lios_testkit::asks_for_a_title(&r.body))
            .collect();
        assert_eq!(calls.len(), 1);
        // macOS reports the folder through /var rather than /private/var, so compare the unique last component.
        let folder = std::path::Path::new(&project.path)
            .file_name()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        assert!(
            calls[0].body.to_string().contains(&format!("{folder}'")),
            "the engine must work inside the chosen project folder"
        );
        assert_eq!(
            calls[0].authorization.as_deref(),
            Some("Bearer saved-synthetic-key")
        );
        for file in ["settings.json", "last-view.json"] {
            let text = std::fs::read_to_string(dir.join(file)).unwrap();
            assert!(
                !text.contains("saved-synthetic-key"),
                "{file} must not hold the key"
            );
        }
        let models = std::fs::read_to_string(dir.join("profile/config/agent/models.yml")).unwrap();
        assert!(!models.contains("saved-synthetic-key"));
        assert!(ended.clean(), "the key is nowhere, but the engine did not end cleanly: {ended:?}");
        let _ = std::fs::remove_dir_all(dir);
    }

    /// A signed-in chat with the scripted model, and one more on the same profile.
    struct Chats { dir: PathBuf, project: Project, state: &'static AppState, provider: lios_testkit::Provider }

    impl Chats {
        fn new(name: &str) -> Self {
            Self::with(name, |_| {})
        }

        fn with(name: &str, set: impl FnOnce(&mut AppState)) -> Self {
            let provider = lios_testkit::Provider::start().unwrap();
            let dir = scratch(name);
            let endpoint = EndpointSettings { base_url: provider.base_url(), model_id: "lios-fixture".into(), display_name: "Saved fixture".into() };
            settings::save(&dir, &endpoint).unwrap();
            let secrets = MemorySecretStore::default();
            settings::save_key(&secrets, &endpoint, "saved-synthetic-key").unwrap();
            let mut state = AppState::with_secrets(Box::new(secrets));
            set(&mut state);
            let c = Self { project: project_in(&scratch(&format!("{name}-project"))), state: Box::leak(Box::new(state)), dir, provider };
            c.state.most.store(1, Ordering::SeqCst); // these cases are about one chat; `several` says how many
            c
        }

        fn open(&self, resume: Option<&str>) -> String {
            let opened = self.state.open_with(self.dir.clone(), self.project.clone(), resume.map(str::to_owned), engine_binary().expect("staged engine required"), &self.state.next_start()).unwrap();
            eprintln!("{}", opened.conversation.start_times);
            self.state.install(opened.conversation);
            opened.session_id
        }

        fn open_after_leaving(&self) -> String {
            self.state.leave();
            self.open(None)
        }

        fn say(&self, text: &str) {
            assert_eq!(self.state.handle().unwrap().prompt(text, Duration::from_secs(60)).unwrap().status.as_deref(), Some("completed"));
        }

        /// The AI keeps something with its memory tool: a model then reads it for what to remember, and that request is held back. (The engine no longer reads
        /// the chat by itself every four turns: `mnemopi.autoRetain` is off.)
        fn leave_while_remembering(&self) -> (String, lios_testkit::ReplyHold) {
            let id = self.open(None);
            let hold = self.provider.hold_replies_where(remembers);
            self.say(r#"STEPS:[["retain",{"items":[{"content":"My desk trades bonds and likes answers in one line."}]}]]"#);
            assert!(hold.wait_for_a_request(Duration::from_secs(10)), "the engine reads the chat for what to remember");
            assert!(self.state.leave());
            (id, hold)
        }
    }

    fn remembers(body: &serde_json::Value) -> bool {
        body.to_string().contains("long-term memory extractor")
    }

    /// The engine is killed in the middle of the chat: the window hears it, and the very same chat opens again with what was said and goes on.
    #[test]
    fn a_chat_whose_engine_was_killed_opens_again_with_what_was_said() {
        let c = Chats::new("killed");
        c.state.permissions.act_on_its_own(true);
        c.state.permissions.set_shell_for_new_chats(true);
        let opened = c.state.open_with(c.dir.clone(), c.project.clone(), None, engine_binary().expect("staged engine required"), &c.state.next_start()).unwrap();
        let (id, events) = (opened.session_id, opened.events);
        c.state.install(opened.conversation);
        c.say("Remember the word marigold");
        if cfg!(windows) {
            // The only program with this case's folder in its call.
            let kill = "Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.Contains($env:LIOS_CASE) } | ForEach-Object { Stop-Process -Force -Id $_.ProcessId }";
            assert!(std::process::Command::new("powershell").args(["-NoProfile", "-Command", kill]).env("LIOS_CASE", &c.dir).status().unwrap().success());
        } else {
            c.say("Please TOOLCALL:bash:/bin/sh -c 'echo $PPID > pid.txt'");
            let pid = std::fs::read_to_string(PathBuf::from(&c.project.path).join("pid.txt")).unwrap().trim().to_owned();
            assert!(std::process::Command::new("/bin/kill").args(["-9", &pid]).status().unwrap().success());
        }
        let mut heard = false;
        while let Ok(event) = events.recv_timeout(Duration::from_secs(10)) {
            if matches!(event, lios_engine::UiEvent::Closed) { heard = true; break; }
        }
        assert!(heard, "the window is told that the engine ended");
        // As `start_conversation` does before it opens a chat.
        c.state.leave();
        c.state.wait_closed(&id);
        assert_eq!(c.open(Some(&id)), id);
        let lines = c.state.handle().unwrap().history().unwrap();
        assert!(lines.iter().any(|l| l.text.contains("marigold")), "{lines:?}");
        c.say("And the next message");
        c.state.quit();
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    /// What the window does when an own endpoint is saved in an open chat: close it, save, open the same chat. The next message goes to the new endpoint, with
    /// what was said before.
    #[test]
    fn an_endpoint_saved_in_an_open_chat_answers_its_next_message() {
        let c = Chats::new("own-endpoint");
        let id = c.open(None);
        c.say("Remember the word marigold");
        assert!(c.state.is_running(), "saving is refused while this runs");
        let new = lios_testkit::Provider::start().unwrap();
        c.state.leave();
        c.state.wait_closed(&id);
        let mine = EndpointSettings { base_url: new.base_url(), model_id: "own-model".into(), display_name: "Mine".into() };
        settings::save(&c.dir, &mine).unwrap();
        settings::save_key(c.state.secrets.as_ref(), &mine, "saved-synthetic-key").unwrap(); // as the window saves both
        let before = c.provider.requests().len();
        assert_eq!(c.open(Some(&id)), id);
        c.say("And the next message");
        assert_eq!(c.provider.requests().len(), before, "the old endpoint hears no more");
        let asked = new.requests().into_iter().find(|r| r.body.to_string().contains("And the next message")).expect("the new endpoint is asked").body;
        assert!(asked["model"] == "own-model" && asked.to_string().contains("marigold"), "{asked}");
        c.state.quit();
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    #[test]
    fn a_paused_ai_a_wait_for_the_same_chat_and_quitting_cut_the_remembering_short() {
        let c = Chats::new("behind-short");
        let base = lios_engine::Profile::create(&c.dir.join("profile")).unwrap().governance();
        let (first, hold) = c.leave_while_remembering();
        c.state.permissions.set_governance(lios_engine::govern::Governance { read_only: true, ..base });
        let asked = Instant::now();
        let report = c.state.wait_closed(&first).expect("it was closing");
        assert!(report.forced && asked.elapsed() < Duration::from_secs(5), "paused: {:?} {report:?}", asked.elapsed());
        assert!(c.state.wait_closed(&first).is_none());
        drop(hold);
        let _ = std::fs::remove_dir_all(&c.dir);

        let c = Chats::new("behind-quit");
        let (_, _hold) = c.leave_while_remembering();
        c.open(None);
        let asked = Instant::now();
        c.state.quit();
        assert!(asked.elapsed() < SHORT_TIME + Duration::from_secs(1), "quit: {:?}", asked.elapsed()); // the engine has SHORT_TIME, then it is ended
        assert!(!c.state.is_running() && c.state.behind().is_empty());
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    #[test]
    fn only_the_last_of_quick_presses_starts_an_engine() {
        let c = Chats::new("quick");
        let engine = engine_binary().expect("staged engine required");
        let first = c.open(None);
        let old = c.state.newest.lock().unwrap().run;
        // One that waits for its turn starts nothing.
        let (waiting, last) = (c.state.next_start(), c.state.next_start());
        c.state.leave();
        let asked = Instant::now();
        assert_eq!(c.state.open_with(c.dir.clone(), c.project.clone(), None, engine.clone(), &waiting).err().as_deref(), Some(OVERTAKEN));
        assert!(asked.elapsed() < Duration::from_millis(200), "{:?}", asked.elapsed());
        // One that waits for its engine gives up when the next comes.
        std::thread::scope(|threads| {
            let starting = threads.spawn(|| c.state.open_with(c.dir.clone(), c.project.clone(), None, engine.clone(), &last).err());
            std::thread::sleep(Duration::from_millis(50)); // the engine needs some 300 to be ready
            c.state.next_start();
            assert_eq!(starting.join().unwrap().as_deref(), Some(OVERTAKEN));
        });
        // One that is ready when the next comes is closed, not made the open chat.
        let late = c.state.next_start();
        let opened = c.state.open_with(c.dir.clone(), c.project.clone(), None, engine.clone(), &late).unwrap();
        c.state.next_start();
        assert_eq!(c.state.install_newest(opened.conversation, &late).err().as_deref(), Some(OVERTAKEN));
        assert!(!c.state.is_running());
        let id = c.open(None);
        assert_ne!(id, first);
        let run = c.state.newest.lock().unwrap().run;
        assert!(c.state.handle_for(run).is_ok());
        assert_eq!(c.state.handle_for(old).err().as_deref(), Some("That chat is no longer open."));
        c.state.quit();
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    /// The app starts with this chat as the last one: its engine begins before the window asks.
    impl Chats {
        fn launch(&self) {
            std::fs::write(self.dir.join("projects.json"), serde_json::to_string(&[&self.project]).unwrap()).unwrap();
            let (state, dir) = (self.state, self.dir.clone());
            state.start_first(&self.dir, move |project, chat, cancelled| state.ready_for(&dir, project, chat, engine_binary().unwrap(), cancelled));
        }

        fn first_pid(&self) -> u32 {
            let deadline = Instant::now() + Duration::from_secs(60);
            while !self.state.first.lock().unwrap().as_ref().expect("begun with the window").engine.is_finished() {
                assert!(Instant::now() < deadline);
                std::thread::sleep(Duration::from_millis(10));
            }
            let mut slot = self.state.first.lock().unwrap();
            let First { project, chat, unwanted, began, engine } = slot.take().unwrap();
            let ready = engine.join().unwrap().expect("it started");
            let pid = ready.process.info().pid;
            *slot = Some(First { project, chat, unwanted, began, engine: std::thread::spawn(move || Some(ready)) });
            pid
        }

        fn open_pid(&self) -> u32 {
            self.state.open_now().front.as_ref().unwrap().process.info().pid
        }
    }

    fn gone(pid: u32) -> bool {
        (0..60).any(|_| {
            std::thread::sleep(Duration::from_millis(50));
            !std::process::Command::new("ps").args(["-p", &pid.to_string()]).output().unwrap().status.success()
        })
    }

    #[test]
    fn the_engine_begun_with_the_window_opens_the_last_chat_and_no_other() {
        let c = Chats::new("first");
        assert!(c.state.first.lock().unwrap().is_none());
        c.launch();
        assert!(c.state.first.lock().unwrap().is_none(), "no last chat, nothing to begin");
        let chat = c.open(None);
        c.say("My desk trades bonds");
        c.state.quit();

        c.launch();
        let begun = c.first_pid();
        assert_eq!(c.open(Some(&chat)), chat);
        assert_eq!(c.open_pid(), begun, "it is this very engine");
        c.say("and it answers");
        c.state.quit();
        assert!(gone(begun));

        // A new chat is asked for instead.
        c.launch();
        let begun = c.first_pid();
        c.open(None);
        assert_ne!(c.open_pid(), begun);
        assert!(gone(begun), "nobody wants it, so it ends");
        c.state.quit();

        // The chat starts differently from what it was begun with.
        let view = LastView { project_id: Some(c.project.id.clone()), session_id: Some(chat.clone()) };
        remember(&c.dir, &view);
        c.launch();
        let begun = c.first_pid();
        crate::team::remember(&c.dir, &chat, true).unwrap();
        assert_eq!(c.open(Some(&chat)), chat);
        assert!(c.open_pid() != begun && c.state.handle().unwrap().team_on() && gone(begun));
        c.state.quit();

        // The app quits before the window asked.
        c.launch();
        let begun = c.first_pid();
        let asked = Instant::now();
        c.state.quit();
        assert!(asked.elapsed() < Duration::from_secs(4), "{:?}", asked.elapsed());
        assert!(gone(begun));
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    #[test]
    fn another_chat_pressed_while_the_first_engine_gets_ready_does_not_wait_for_it() {
        let c = Chats::new("first-overtaken");
        let chat = c.open(None);
        c.say("My desk trades bonds");
        c.state.quit();
        c.launch();
        let start = c.state.next_start();
        std::thread::scope(|threads| {
            let opening = threads.spawn(|| c.state.open_with(c.dir.clone(), c.project.clone(), Some(chat.clone()), engine_binary().unwrap(), &start).err());
            std::thread::sleep(Duration::from_millis(30));
            c.state.next_start();
            assert_eq!(opening.join().unwrap().as_deref(), Some(OVERTAKEN));
        });
        assert_ne!(c.open(None), chat);
        c.state.quit();
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    /// The engine goes on in the copy: leaving it and opening the copy again must wait for this very engine.
    #[test]
    fn after_a_fork_the_copy_is_the_open_chat_and_the_one_that_is_waited_for() {
        let c = Chats::new("forked");
        let first = c.open(None);
        c.say("My desk trades bonds");
        c.state.handle().unwrap().fork(None).unwrap();
        let copy = c.state.open_session_id().unwrap();
        assert_ne!(copy, first, "the copy is the open chat");
        let run = c.state.newest.lock().unwrap().run;
        assert!(c.state.handle_for(run).is_ok() && c.state.handle_for(run + 1).is_err(), "it is the same engine, so its number stays");
        assert!(lios_engine::list_sessions(&lios_engine::Profile::create(&c.dir.join("profile")).unwrap().sessions_dir().join(&c.project.id)).iter().any(|s| s.id == copy));
        // A typed /fork moves on as well.
        let _ = c.state.handle().unwrap().prompt("/fork", Duration::from_secs(20));
        let second = c.state.open_session_id().unwrap();
        c.state.leave();
        assert!(c.state.wait_closed(&second).is_some(), "whoever opens the copy waits for the engine that writes it");
        c.state.quit();
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    /// 24 Dec 2026: a copy of a chat that had been opened again was written into the engine's own folder, and was gone from the list at the next start.
    #[test]
    fn whatever_goes_on_from_a_saved_chat_stays_in_its_folder() {
        let c = Chats::new("goes-on");
        let profile = lios_engine::Profile::create(&c.dir.join("profile")).unwrap();
        let sessions = profile.sessions_dir().join(&c.project.id);
        let listed = || lios_engine::list_sessions(&sessions).into_iter().map(|s| s.id).collect::<Vec<_>>();
        let from = c.open(None);
        c.say("My desk trades bonds");
        let strayed = || std::fs::read_dir(profile.root().join("config/agent/sessions")).into_iter().flatten().flatten().flat_map(|d| std::fs::read_dir(d.path()).into_iter().flatten().flatten()).count();
        let mut wrong = Vec::new();
        for way in ["fork", "branch", "new_session", "fork again"] {
            c.state.leave();
            c.state.wait_closed(&from);
            assert_eq!(c.open(Some(&from)), from, "{way}");
            let (before, handle) = (listed().len(), c.state.handle().unwrap());
            match way {
                "branch" => {
                    let text = std::fs::read_to_string(lios_engine::list_sessions(&sessions).into_iter().find(|s| s.id == from).unwrap().file).unwrap();
                    let said = text.lines().filter_map(|l| serde_json::from_str::<serde_json::Value>(l).ok()).find(|e| e["message"]["role"] == "user").unwrap();
                    drop(handle.command("branch", serde_json::json!({ "entryId": said["id"] })).unwrap());
                }
                "new_session" => drop(handle.command("new_session", serde_json::json!({})).unwrap()),
                _ => drop(handle.fork(None).unwrap()),
            }
            c.say("And what comes next?");
            let now = c.state.open_session_id().unwrap_or_default();
            c.state.leave();
            c.state.wait_closed(&now);
            if listed().len() <= before || strayed() > 0 { wrong.push(format!("{way}: in the list {before} then {}, in the engine's own folder {}", listed().len(), strayed())) }
        }
        // The copy is a chat of its own: without it the first one stands and opens.
        let (copies, agent) = (listed(), profile.root().join("config/agent"));
        for copy in copies.iter().filter(|id| **id != from) {
            lios_engine::session_ops::delete_saved(&sessions, &agent, copy, |p| if p.is_dir() { std::fs::remove_dir_all(p) } else { std::fs::remove_file(p) }.map_err(|e| e.to_string())).unwrap();
        }
        assert_eq!((listed(), c.open(Some(&from))), (vec![from.clone()], from.clone()));
        assert!(wrong.is_empty(), "a chat that goes on from a saved one is not in the list of chats:\n{}", wrong.join("\n"));
        c.state.quit();
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    #[test]
    fn a_chat_that_is_left_is_known_as_closing_also_while_it_waits_for_older_ones() {
        let c = Chats::new("third");
        let third = c.open(None);
        // Two that take their time.
        let older: Vec<_> = (0..MOST_BEHIND).map(|_| Arc::new(Closing {
            leash: c.state.handle().unwrap().leash(), project_path: String::new(), until: Mutex::new(Instant::now() + MEMORY_TIME), report: Mutex::new(None), done: Condvar::new(),
        })).collect();
        c.state.closing.lock().unwrap().extend(older.iter().cloned());
        std::thread::scope(|threads| {
            threads.spawn(|| c.state.leave());
            while c.state.is_running() { std::thread::yield_now(); }
            assert_eq!(c.state.behind().len(), MOST_BEHIND + 1, "the one that is left is known at once: nobody may change {third} now");
            std::thread::sleep(Duration::from_millis(300));
            assert!(c.state.behind().last().unwrap().report.lock().unwrap().is_none(), "and waits its turn");
            for done in &older {
                c.state.closing.lock().unwrap().retain(|b| !Arc::ptr_eq(b, done));
                *done.report.lock().unwrap() = Some(ShutdownReport { exit_code: Some(0), forced: false, elapsed: Duration::ZERO, stderr_tail: String::new() });
                done.done.notify_all();
            }
        });
        assert!(c.state.wait_closed(&third).is_none_or(|report| !report.forced));
        c.state.quit();
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    #[test]
    fn a_start_that_was_overtaken_leaves_the_team_choice_to_the_next() {
        let c = Chats::new("team-next");
        c.state.team_next.store(true, Ordering::SeqCst);
        let late = c.state.next_start();
        let opened = c.state.open_with(c.dir.clone(), c.project.clone(), None, engine_binary().expect("staged engine required"), &late).unwrap();
        c.state.next_start();
        assert!(c.state.install_newest(opened.conversation, &late).is_err());
        c.open(None);
        assert!(c.state.handle().unwrap().team_on(), "the chat that did open is a team chat");
        c.open_after_leaving();
        assert!(!c.state.handle().unwrap().team_on(), "the choice was for one chat");
        c.state.quit();
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    /// Two engines of one profile overlap whenever a chat is left. By hand (some minutes): `cargo test -p lios-desktop --lib many_quick -- --ignored`.
    #[test]
    #[ignore = "starts fifty engines"]
    fn many_quick_switches_leave_the_profile_whole() {
        let c = Chats::new("many");
        let mut most = 0;
        for n in 0..50 {
            c.open(None);
            c.say(&format!("My desk trades bond number {n}, always answer in one line"));
            c.state.leave();
            most = most.max(c.state.behind().len());
        }
        assert!(most <= MOST_BEHIND, "{most}");
        c.state.quit();
        let mut stores = Vec::new();
        let mut folders = vec![c.dir.join("profile")];
        while let Some(folder) = folders.pop() {
            for entry in std::fs::read_dir(folder).unwrap().flatten() {
                let path = entry.path();
                if path.is_dir() { folders.push(path) } else if path.extension().is_some_and(|e| e == "db" || e == "sqlite") { stores.push(path) }
            }
        }
        assert!(stores.len() > 1, "the memory and the accounts: {stores:?}");
        for store in &stores {
            let out = std::process::Command::new("sqlite3").arg(store).arg("PRAGMA integrity_check").output().unwrap();
            assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "ok", "{store:?}");
        }
        c.open(None);
        c.say("hello after fifty chats");
        c.state.quit();
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    use lios_engine::{Dialog, DialogAnswer, UiEvent};

    /// A chat with its number and what its engine says.
    struct One { run: u64, id: String, pid: u32, events: EventReceiver }

    impl Chats {
        fn several(name: &str, most: usize) -> Self {
            let c = Self::new(name);
            c.state.most.store(most, Ordering::SeqCst);
            c
        }

        /// The person's own setting: every start reads it anew.
        fn asks_for_everything(&self) {
            lios_engine::Profile::create(&self.dir.join("profile")).unwrap().set_autonomy(lios_engine::govern::Autonomy::Ask).unwrap();
            self.state.permissions.act_on_its_own(false);
            self.state.permissions.set(lios_engine::PermissionMode::AskAll);
        }

        /// As `start_conversation` does it.
        fn start(&self, back: bool) -> Result<One, String> {
            self.start_with(back, None)
        }

        fn start_with(&self, back: bool, resume: Option<&str>) -> Result<One, String> {
            self.state.room(back)?;
            let start = if back { self.state.next_start_beside() } else { self.state.next_start() };
            if !back { self.state.step_aside(); }
            let opened = self.state.open_with(self.dir.clone(), self.project.clone(), resume.map(str::to_owned), engine_binary().expect("staged engine required"), &start)?;
            let (run, id, pid, events) = (opened.conversation.run, opened.session_id, opened.conversation.process.info().pid, opened.events);
            self.state.install_newest(opened.conversation, &start)?;
            Ok(One { run, id, pid, events })
        }

        /// Sends it and leaves it at work: the model's answer is held back.
        fn works(&self, one: &One, words: &str) -> (lios_testkit::ReplyHold, std::thread::JoinHandle<Option<String>>) {
            let said = words.to_owned();
            let hold = self.provider.hold_replies_where(move |body| the_person_said(body, &said) && !lios_testkit::asks_for_a_title(body));
            let (handle, words) = (self.state.handle_for(one.run).unwrap(), words.to_owned());
            let turn = std::thread::spawn(move || handle.prompt(&words, Duration::from_secs(60)).ok().and_then(|o| o.assistant_text));
            assert!(hold.wait_for_a_request(Duration::from_secs(20)), "the model was asked");
            (hold, turn)
        }

        fn front(&self) -> Option<u64> { self.state.open_now().front.as_ref().map(|c| c.run) }
        fn beside(&self) -> Vec<u64> { self.state.open_now().beside.iter().map(|c| c.run).collect() }
    }

    /// Whether these words stand in the newest message of the person. Not anywhere in the request: what one chat heard is remembered, and another chat's request brings it along.
    fn the_person_said(body: &serde_json::Value, words: &str) -> bool {
        let quoted = serde_json::to_string(words).unwrap(); // as it stands in the request: a quotation mark has a stroke before it
        body["messages"].as_array().and_then(|all| all.iter().rev().find(|m| m["role"] == "user")).is_some_and(|m| m.to_string().contains(quoted.trim_matches('"')))
    }

    fn within(what: &str, most: Duration, mut is: impl FnMut() -> bool) {
        let until = Instant::now() + most;
        while !is() {
            assert!(Instant::now() < until, "{what}");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    fn said(events: &EventReceiver) -> String {
        std::iter::from_fn(|| events.try_recv()).map(|e| serde_json::to_string(&e).unwrap()).collect::<Vec<_>>().join("\n")
    }

    #[test]
    fn a_folder_leaves_while_another_folders_chat_works_and_not_while_its_own_does() {
        let c = Chats::several("folder", 3);
        let a = c.start(false).unwrap();
        let (hold, turn) = c.works(&a, "Say the word heron");
        let b = c.start(false).unwrap();
        assert_eq!((c.front(), c.beside()), (Some(b.run), vec![a.run]));
        // Another folder's chat at work is not in the way, and nothing of this folder's is touched by asking about that one.
        assert_eq!(c.state.let_go_folder("another-folder"), Ok(()));
        assert_eq!((c.front(), c.beside()), (Some(b.run), vec![a.run]));
        assert_eq!(c.state.let_go_folder(&c.project.id).err().as_deref(), Some(FOLDER_AT_WORK));
        assert_eq!((c.front(), c.beside()), (Some(b.run), vec![a.run]), "refused: everything is as it was");
        drop(hold);
        assert!(turn.join().unwrap().is_some(), "the refused removal did not disturb its answer");
    }

    #[test]
    fn a_folders_resting_chat_is_let_go_when_the_folder_leaves() {
        let c = Chats::several("folder-rest", 3);
        let a = c.start(false).unwrap();
        let (hold, turn) = c.works(&a, "Say the word plover");
        drop(hold);
        turn.join().unwrap().expect("answered");
        assert_eq!(c.state.let_go_folder(&c.project.id), Ok(()));
        assert_eq!((c.front(), c.beside()), (None, Vec::new()));
        assert_eq!(c.state.handle_for(a.run).err().as_deref(), Some("That chat is no longer open."));
        c.state.wait_closed(&a.id);
    }

    #[test]
    fn a_chat_at_work_goes_on_beside_and_its_engine_ends_when_it_is_done() {
        let c = Chats::several("beside", 2);
        let a = c.start(false).unwrap();
        let (hold, turn) = c.works(&a, "Say the word heron");
        let b = c.start(false).unwrap();
        assert_eq!((c.front(), c.beside()), (Some(b.run), vec![a.run]));
        assert_eq!(c.state.run_of(&a.id, false), Some(a.run), "no second engine for a chat that is at work");
        assert_eq!(last_view(&c.dir).session_id.as_deref(), Some(b.id.as_str()));
        // One idle, one at work: there is room. Both at work: there is none, and nothing is disturbed by asking.
        assert!(c.state.room(false).is_ok());
        assert_eq!(c.state.room(true).err().as_deref(), Some(FULL), "the one on the screen stays when another starts beside it");
        let (hold_b, turn_b) = c.works(&b, "Say the word plover");
        let newest = c.state.newest.lock().unwrap().run;
        assert_eq!(c.start(true).err().as_deref(), Some(FULL));
        assert_eq!(c.state.newest.lock().unwrap().run, newest);
        drop(hold_b);
        turn_b.join().unwrap().expect("B answers while A is still at work");
        assert!(!turn.is_finished());
        let (of_a, of_b) = (said(&a.events), said(&b.events));
        assert!(!of_a.contains("plover") && !of_b.contains("heron"), "nothing of one chat reaches the other");
        std::thread::sleep(LOOK * (QUIET_LOOKS + 3));
        assert_eq!(c.beside(), [a.run], "it is at work, so it stays");
        drop(hold);
        assert!(turn.join().unwrap().is_some(), "it finished its answer beside");
        within("the host ends the engine of a chat that is done", Duration::from_secs(5), || c.beside().is_empty());
        assert_eq!(c.state.handle_for(a.run).err().as_deref(), Some("That chat is no longer open."));
        assert_eq!(c.front(), Some(b.run), "the one on the screen stays, also idle");
        c.state.wait_closed(&a.id);
        assert!(gone(a.pid));
        within("nobody minds an empty place", Duration::from_secs(2), || !c.state.minding.load(Ordering::SeqCst));
        c.state.quit();
        assert!(gone(b.pid));
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    #[test]
    fn memory_decides_how_many_chats_work_at_once_and_three_where_it_can_not_be_read() {
        /// The free memory the app is told of, in KiB; `u64::MAX`: it can not be read.
        static FREE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(u64::MAX);
        const ENOUGH: u64 = 4 * 1024 * 1024;
        const SHORT: u64 = 500 * 1024;
        const UNREAD: u64 = u64::MAX;
        fn told() -> Memory { of_free(Some(FREE.load(Ordering::SeqCst)).filter(|free| *free != UNREAD)) }
        let c = Chats::with("three", |state| state.memory = told);
        c.state.most.store(most_at_once(), Ordering::SeqCst);
        let words = ["Say the word heron", "Say the word plover", "Say the word curlew"];
        let mut at_work: Vec<_> = words.iter().map(|w| { let one = c.start(false).unwrap(); let held = c.works(&one, w); (one, held) }).collect();
        assert_eq!(c.state.chats().iter().filter(|x| x.working).count(), 3);
        for free in [UNREAD, SHORT] {
            FREE.store(free, Ordering::SeqCst);
            for back in [false, true] {
                assert_eq!(c.start(back).err().as_deref(), Some(FULL), "a fourth, beside: {back}, free: {free}");
            }
        }
        assert_eq!((c.front(), c.beside()), (Some(at_work[2].0.run), vec![at_work[0].0.run, at_work[1].0.run]), "refusing it disturbs nobody");
        FREE.store(UNREAD, Ordering::SeqCst);
        let (first, (hold, turn)) = at_work.remove(0);
        drop(hold);
        assert!(turn.join().unwrap().is_some());
        within("the one that is done gives its place away", Duration::from_secs(5), || c.state.room(false).is_ok());
        let fourth = c.start(false).unwrap();
        assert_eq!((c.front(), c.beside().len()), (Some(fourth.run), 2));
        let held = c.works(&fourth, "Say the word dunlin");
        assert_eq!(c.start(false).err().as_deref(), Some(FULL), "three at work again");
        FREE.store(ENOUGH, Ordering::SeqCst);
        let fifth = c.start(false).expect("with memory to spare a fourth works beside");
        assert_eq!((c.front(), c.beside().len()), (Some(fifth.run), 3));
        at_work.push((fourth, held));
        let last = at_work.last().unwrap().0.pid;
        for (_, (hold, turn)) in at_work {
            drop(hold);
            assert!(turn.join().unwrap().is_some(), "the others went on all the time");
        }
        c.state.quit();
        assert!(gone(first.pid) && gone(last) && gone(fifth.pid));
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    #[test]
    fn tan_starts_a_copy_beside_and_this_chat_goes_on() {
        let c = Chats::several("tan", 2);
        let a = c.start(false).unwrap();
        c.state.handle_for(a.run).unwrap().prompt("Remember the word heron", Duration::from_secs(60)).unwrap();
        let (hold, turn) = c.works(&a, "Say the word plover");
        let sessions = c.dir.join("profile/sessions").join(&c.project.id);
        let file = lios_engine::list_sessions(&sessions).into_iter().find(|s| s.id == a.id).unwrap().file;
        let before = std::fs::read(&file).unwrap();
        let copy = lios_engine::saved_chat::copy_beside(&file, "Look up the price").unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), before, "the chat that is copied is only read");
        let made = lios_engine::list_sessions(&sessions).into_iter().find(|s| s.id == copy).unwrap().file;
        let last: serde_json::Value = serde_json::from_str(std::fs::read_to_string(made).unwrap().lines().last().unwrap()).unwrap();
        assert_eq!((last["message"]["role"].as_str(), last["message"]["stopReason"].as_str()), (Some("assistant"), Some("stop")), "the copy ends with a whole answer");
        let b = c.start_with(true, Some(&copy)).unwrap();
        assert_eq!((c.front(), c.beside(), b.id.as_str()), (Some(a.run), vec![b.run], copy.as_str()));
        let handle = c.state.handle_for(b.run).unwrap();
        let asked = c.provider.requests().len();
        assert_eq!(handle.prompt("Look up the price", Duration::from_secs(60)).unwrap().status.as_deref(), Some("completed"));
        let sent = c.provider.requests()[asked..].iter().map(|r| r.body.to_string()).find(|b| b.contains("Look up the price")).unwrap();
        assert!(sent.contains("heron") && !sent.contains("plover"), "it knows this chat up to its last whole answer: {sent}");
        assert!(!turn.is_finished(), "this chat went on all the time");
        drop(hold);
        assert!(turn.join().unwrap().is_some());
        let names: Vec<_> = lios_engine::list_sessions(&sessions).into_iter().map(|s| (s.id, s.title)).collect();
        assert!(names.len() == 2 && names.iter().any(|(id, title)| *id == copy && title == "Look up the price"), "{names:?}");
        let mine = c.state.handle_for(a.run).unwrap().history().unwrap();
        assert!(mine.iter().any(|l| l.text.contains("plover")) && !mine.iter().any(|l| l.text.contains("price")));
        c.state.quit();
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    #[test]
    fn under_a_companys_lock_no_program_runs_from_the_message_box_and_ordinary_commands_do() {
        let c = Chats::several("lock", 1);
        let a = c.start(false).unwrap();
        let handle = c.state.handle_for(a.run).unwrap();
        let made = c.dir.join("made.txt");
        let run = || handle.command_for_window("bash", serde_json::json!({"command": format!("echo x > '{}'", made.display())}));
        run().unwrap();
        std::fs::remove_file(&made).unwrap();
        // A signed file that cannot be trusted is the strictest policy.
        std::fs::write(c.dir.join("profile").join(lios_engine::chat_policy::SIGNED_POLICY_FILE), "{}").unwrap();
        assert!(run().unwrap_err().to_string().contains("Your company's settings") && !made.exists());
        assert!(handle.prompt("/dump", Duration::from_secs(20)).unwrap_err().to_string().contains("raw data"));
        handle.prompt("/fast status", Duration::from_secs(20)).unwrap();
        c.state.quit();
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    #[test]
    fn a_chat_beside_comes_back_as_it_is_and_an_idle_one_makes_room() {
        let c = Chats::several("front", 2);
        let a = c.start(false).unwrap();
        let (hold, turn) = c.works(&a, "Say the word heron");
        let b = c.start(false).unwrap();
        assert!(c.state.bring_front(4711).is_err() && c.front() == Some(b.run));
        assert!(c.state.let_go(a.run).is_err(), "not while it works");
        let under_way = c.state.next_start();
        assert_eq!(c.state.bring_front(a.run).unwrap(), c.project.id);
        assert_eq!(under_way.check().err().as_deref(), Some(OVERTAKEN));
        assert_eq!((c.front(), c.beside()), (Some(a.run), vec![]), "the idle one is left");
        assert_eq!(last_view(&c.dir).session_id.as_deref(), Some(a.id.as_str()));
        // Started beside: the screen and what the next start of the app shows stay as they are.
        let d = c.start(true).unwrap();
        std::thread::sleep(LOOK * (QUIET_LOOKS + 3));
        assert_eq!(c.beside(), [d.run], "it waits for its first message");
        assert_eq!((c.front(), last_view(&c.dir).session_id.as_deref()), (Some(a.run), Some(a.id.as_str())));
        assert!(c.state.let_go(d.run).is_ok() && c.state.let_go(d.run).is_ok());
        drop(hold);
        turn.join().unwrap().expect("the very engine that was at work");
        c.state.quit();
        assert!(gone(a.pid) && gone(b.pid) && gone(d.pid));
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    #[test]
    fn a_question_a_yes_and_a_stop_belong_to_one_chat() {
        let c = Chats::several("questions", 3);
        c.asks_for_everything();
        let asks = |one: &One, file: &str| {
            let (handle, words) = (c.state.handle_for(one.run).unwrap(), format!("Please TOOLCALL:call:write {}", serde_json::json!({"path": file, "content": "x"})));
            let turn = std::thread::spawn(move || handle.prompt(&words, Duration::from_secs(60)));
            let until = Instant::now() + Duration::from_secs(30);
            loop {
                assert!(Instant::now() < until, "a question for {file}");
                if let Ok(UiEvent::Dialog { id, dialog: Dialog::Approval { options, .. } }) = one.events.recv_timeout(Duration::from_millis(200)) { return (turn, id, options) }
            }
        };
        let a = c.start(false).unwrap();
        let (turn_a, question_a, options) = asks(&a, "a.txt");
        let b = c.start(false).unwrap();
        assert_eq!(c.beside(), [a.run]);
        std::thread::sleep(LOOK * (QUIET_LOOKS + 3));
        assert_eq!(c.beside(), [a.run], "a chat that waits for the person is not closed");
        assert!(c.state.chats().iter().any(|x| x.run == a.run && x.waits));
        // A yes for the whole session in A is none in B.
        let always = options.iter().find(|o| o.contains("session")).cloned().unwrap_or_else(|| "Approve".into());
        assert!(c.state.handle_for(b.run).unwrap().answer_dialog(&question_a, DialogAnswer::Value { value: always.clone() }).is_err(), "A's question is not B's to answer");
        c.state.handle_for(a.run).unwrap().answer_dialog(&question_a, DialogAnswer::Value { value: always }).unwrap();
        turn_a.join().unwrap().unwrap();
        let (turn_b, question_b, _) = asks(&b, "b.txt");
        // Stop in A leaves B's question open.
        let d = c.start(true).unwrap();
        let (hold, turn_d) = c.works(&d, "Say the word dunlin");
        c.state.handle_for(d.run).unwrap().stop_everything("Stopped").unwrap();
        drop(hold);
        let _ = turn_d.join().unwrap();
        assert!(!turn_b.is_finished() && c.state.chats().iter().any(|x| x.run == b.run && x.waits));
        c.state.handle_for(b.run).unwrap().answer_dialog(&question_b, DialogAnswer::Value { value: "Deny".into() }).unwrap();
        turn_b.join().unwrap().unwrap();
        assert!(!PathBuf::from(&c.project.path).join("b.txt").exists());
        c.state.quit();
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    #[test]
    fn a_question_that_comes_while_its_chat_closes_gets_its_no_at_once() {
        let c = Chats::several("late-question", 2);
        c.asks_for_everything();
        let a = c.start(false).unwrap();
        let (hold, turn) = c.works(&a, "Please TOOLCALL:call:write {\"path\":\"late.txt\",\"content\":\"x\"}");
        c.state.handle_for(a.run).unwrap().leash().close();
        drop(hold);
        within("the turn goes on without an answer of the person's", Duration::from_secs(15), || turn.is_finished());
        let heard = said(&a.events);
        assert!(!heard.contains("\"approval\""), "nobody is asked: {heard}");
        assert!(!PathBuf::from(&c.project.path).join("late.txt").exists());
        c.state.quit();
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    #[test]
    fn quitting_and_a_new_window_end_every_chat_soon() {
        for quit in [true, false] {
            fn plenty() -> Memory { Memory::Plenty }
            let c = Chats::with(if quit { "quit-all" } else { "new-window" }, |state| state.memory = plenty);
            c.state.most.store(4, Ordering::SeqCst);
            let (mut all, mut held) = (Vec::new(), Vec::new());
            for n in 0..4 {
                let one = c.start(false).unwrap();
                held.push(c.works(&one, &format!("Say the word wader{n}")));
                all.push(one);
            }
            assert_eq!((c.beside().len(), c.start(false).err().as_deref()), (3, Some(FULL)));
            let began = Instant::now();
            if quit {
                c.state.quit();
                assert!(began.elapsed() < Duration::from_secs(5), "{:?}", began.elapsed());
            } else {
                let ended = c.state.leave_all(Duration::from_secs(2));
                assert!(ended.len() == 4 && ended.iter().all(|x| x.working), "{ended:?}");
                assert!(!c.state.is_running());
                c.start(false).expect("the new window starts afresh");
                c.state.quit();
            }
            assert!(all.iter().all(|one| gone(one.pid)));
            drop(held);
            let _ = std::fs::remove_dir_all(&c.dir);
        }
    }

    #[test]
    fn with_one_chat_at_a_time_a_chat_that_works_is_left_as_ever() {
        let c = Chats::new("one-chat");
        let a = c.start(false).unwrap();
        let (hold, _turn) = c.works(&a, "Say the word heron");
        let b = c.start(false).unwrap();
        assert_eq!((c.front(), c.beside(), c.state.run_of(&b.id, false)), (Some(b.run), vec![], None));
        assert!(c.state.handle_for(a.run).is_err());
        drop(hold);
        c.state.quit();
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    #[test]
    fn two_chats_never_change_one_file_at_the_same_time() {
        let c = Chats::several("one-file", 2);
        let file = PathBuf::from(&c.project.path).join("shared.txt");
        let writes = |text: &str| format!("Please TOOLCALL:call:write {}", serde_json::json!({"path": "shared.txt", "content": text}));
        let a = c.start(false).unwrap();
        // A has written and is still in its turn: the model's word on the result is held back.
        let hold = c.provider.hold_replies_where(|body| lios_testkit::answers_a_tool_result(body) && the_person_said(body, "by A"));
        let (handle, words) = (c.state.handle_for(a.run).unwrap(), writes("by A"));
        let turn = std::thread::spawn(move || handle.prompt(&words, Duration::from_secs(60)));
        assert!(hold.wait_for_a_request(Duration::from_secs(30)), "A wrote");
        let b = c.start(false).unwrap();
        c.state.handle_for(b.run).unwrap().prompt(&writes("by B"), Duration::from_secs(60)).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap().trim(), "by A");
        let heard = said(&b.events);
        assert!(heard.contains("Another chat is changing shared.txt"), "{heard}");
        assert!(!said(&a.events).contains("Another chat is changing"));
        drop(hold);
        turn.join().unwrap().unwrap();
        within("A's turn has ended, so the file is free", Duration::from_secs(10), || {
            c.state.handle_for(b.run).unwrap().prompt(&writes("by B"), Duration::from_secs(60)).unwrap();
            std::fs::read_to_string(&file).unwrap().trim() == "by B"
        });
        c.state.quit();
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    #[test]
    fn a_message_just_taken_from_the_person_keeps_its_chat() {
        let c = Chats::several("on-its-way", 2);
        let a = c.start(false).unwrap();
        // `send_prompt` copies the folder first, which can take seconds. Meanwhile the person opens another chat.
        let handle = c.state.handle_for(a.run).unwrap();
        let on_its_way = handle.announce();
        let b = c.start(false).unwrap();
        assert_eq!((c.front(), c.beside()), (Some(b.run), vec![a.run]));
        std::thread::sleep(LOOK * (QUIET_LOOKS + 3));
        assert_eq!(handle.prompt("Say hello", Duration::from_secs(60)).unwrap().status.as_deref(), Some("completed"));
        drop(on_its_way);
        // Done, and for a moment neither at work nor closing: no second engine opens its file.
        let mut seen = 0;
        while c.beside() == [a.run] {
            if !handle.leash().at_work() {
                assert!(c.state.run_of(&a.id, false) == Some(a.run) || c.beside().is_empty());
                seen += 1;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(seen > 0);
        drop(handle);
        c.state.quit();
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    #[test]
    fn a_press_on_the_screen_does_not_overtake_a_start_beside() {
        let state = AppState::with_secrets(Box::new(MemorySecretStore::default()));
        let (beside, front) = (state.next_start_beside(), state.next_start());
        assert!(beside.check().is_ok() && front.check().is_ok() && front.run > beside.run);
        let again = state.next_start_beside();
        assert!(beside.check().is_err() && again.check().is_ok() && front.check().is_ok());
        state.overtake_all();
        assert!(again.check().is_err() && front.check().is_err());
    }

    /// Between two turns of a goal nothing runs, and it goes on by itself.
    #[test]
    fn a_chat_with_a_goal_that_goes_on_is_at_work() {
        let c = Chats::several("goal", 2);
        let a = c.start(false).unwrap();
        let (hold, handle) = (c.provider.hold_replies_where(|_| true), c.state.handle_for(a.run).unwrap());
        handle.goal_op(lios_engine::GoalOp::Create, Some("Count the words".into())).unwrap();
        within("it goes on with the goal", Duration::from_secs(20), || handle.leash().working());
        std::thread::sleep(Duration::from_secs(1));
        assert!(handle.leash().working());
        // It answers now, makes no progress with the goal and rests: the goal stands, and nothing is done. Such a chat does not keep a place for ever.
        drop(hold);
        within("a goal that rests is no work", Duration::from_secs(120), || !handle.leash().working());
        handle.goal_op(lios_engine::GoalOp::Pause, None).expect("the goal still stood");
        drop(handle);
        c.state.quit();
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    /// An engine that dies in the middle of its answer does nothing any more, whatever it was doing: the chat can be opened again from its file, and the
    /// place beside is free.
    #[cfg(unix)]
    #[test]
    fn a_chat_whose_engine_dies_at_work_is_at_work_no_more() {
        let c = Chats::several("dies-at-work", 2);
        let kill = |one: &One| assert!(std::process::Command::new("kill").args(["-9", &one.pid.to_string()]).status().unwrap().success());
        // The one on the screen.
        let a = c.start(false).unwrap();
        let (hold_a, turn_a) = c.works(&a, "Say the word heron");
        assert_eq!(c.state.run_of(&a.id, false), Some(a.run));
        kill(&a);
        within("nobody works there", Duration::from_secs(10), || c.state.run_of(&a.id, false).is_none());
        assert!(turn_a.join().unwrap().is_none());
        // The one beside.
        let b = c.start(false).unwrap();
        assert!(c.beside().is_empty(), "a dead one is not kept beside");
        let (hold_b, turn_b) = c.works(&b, "Say the word plover");
        let d = c.start(false).unwrap();
        assert_eq!(c.beside(), [b.run]);
        kill(&b);
        within("its place is free", Duration::from_secs(10), || c.beside().is_empty());
        assert!(turn_b.join().unwrap().is_none() && c.state.run_of(&b.id, false).is_none());
        // One that does nothing on the screen is opened anew, but no second engine may open it beside.
        assert_eq!((c.state.run_of(&d.id, false), c.state.run_of(&d.id, true)), (None, Some(d.run)));
        drop((hold_a, hold_b));
        c.state.quit();
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    /// The app quits while engines are still starting, one for the screen and one beside: none of them lives on.
    #[test]
    fn quitting_while_an_engine_still_starts_leaves_none() {
        let c = Chats::several("quit-early", 3);
        let engine = engine_binary().expect("staged engine required");
        let of_ours = || String::from_utf8_lossy(&std::process::Command::new("ps").args(["-Awwo", "pid=,command="]).output().unwrap().stdout)
            .lines().filter(|l| l.contains(&*c.dir.to_string_lossy()) && l.contains(" --mode ")).map(str::to_owned).collect::<Vec<_>>();
        for wait in [0, 60, 250] {
            std::thread::scope(|threads| {
                let starts: Vec<_> = [c.state.next_start(), c.state.next_start_beside()].into_iter()
                    .map(|start| { let (c, engine) = (&c, engine.clone()); threads.spawn(move || c.state.open_with(c.dir.clone(), c.project.clone(), None, engine, &start).map(|o| c.state.install_newest(o.conversation, &start))) })
                    .collect();
                std::thread::sleep(Duration::from_millis(wait));
                let began = Instant::now();
                c.state.quit();
                assert!(began.elapsed() < Duration::from_secs(3), "{:?}", began.elapsed());
                for start in starts {
                    assert!(!matches!(start.join().unwrap(), Ok(Ok(()))), "nothing is opened after the end");
                }
            });
            within("no engine is left", Duration::from_secs(5), || of_ours().is_empty());
        }
        let _ = std::fs::remove_dir_all(&c.dir);
    }
}
