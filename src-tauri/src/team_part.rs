//! The team part: one helper program for all teams of the person, started, watched and ended by this app (`team/host` speaks to it).
//!
//! A person without a team never gets past [`TeamPart::at_start`]'s one look into the data folder: no thread, no program, no file, no key, no port.
//! Nothing here knows the engine of the AI, and the helper has no word for it (`team/host/pipe.json`): see docs/TEAM-PART.md before that is changed.

use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError, mpsc},
    thread,
    time::{Duration, Instant},
};

use lios_team_host::{FileVault, Files, Helper, Keychain, Options, Program, Proof, StartError, Told, pause};
use serde_json::{Value, json};
use tauri::{AppHandle, Manager, State, ipc::Channel};

/// After the last letter, before what waits is written down.
const PAUSE: Duration = Duration::from_secs(1);
/// So long the end of the app waits for a helper that is still starting. It takes less than a second on a healthy computer.
const BEGINS: Duration = Duration::from_secs(3);
/// The helper gives itself 8.5 seconds to save and end.
const SOFT_END: Duration = Duration::from_secs(10);
/// How long a computer that is going to sleep waits for the teams to be saved. A sleep or wake that is never told costs a later reconnect and no word:
/// every word is on the disk before it counts as said, and the helper looks at its own clock too.
#[cfg(target_os = "macos")]
const BEFORE_SLEEP: Duration = Duration::from_secs(3);
/// What the window may ask. Everything else of the pipe is this side's own.
const WINDOW_MAY: [&str; 15] = ["create", "join", "comeBack", "backIn", "newAnswer", "stopJoin", "do", "look", "online", "repair", "rescue", "rescueDone", "newRescue", "nextOwner", "handOver"];

/// So often in a row it may end or fail to start. Then the person is told and asked, instead of a try every minute for ever.
const MOST_FAILURES: u32 = 5;
const KEEPS_STOPPING: &str = "The team part of LiOS keeps stopping, so LiOS no longer starts it by itself. What is written is safe on this computer. Press Try again. If that does not help, restart LiOS.";
/// A LiOS that was killed a moment ago can still be saving (8.5 seconds at most), and holds the teams until it is done.
const STILL_CLOSING: Duration = Duration::from_secs(20);
/// The helper's own words for that (`team/src/app/place.ts`).
const OPEN_ELSEWHERE: &str = "Another LiOS on this computer has this team open.";
/// Words that were typed and never reached the helper, kept over the end of the app.
const TYPED: &str = "team-typed.json";

const BEING_MADE: &str = "Your team is being made. Wait a moment.";
const ON_THIS_COMPUTER: &str = "Saved, but on this computer. If this computer is lost, the rescue key is lost with it. Keep a copy on a USB stick or on paper as well.";
const NOT_HERE: &str = "Teams are not part of this version of LiOS-Surf yet.";
const NO_RESCUE: &str = "This team's rescue key is not here any more.";
const CLOSING: &str = "LiOS-Surf is closing.";
const NOT_RUNNING: &str = "The team part of LiOS is not running right now. Your words are still here. Try again in a moment.";
/// Said while the password store gives no answer. It never means that the keys are lost.
#[cfg(target_os = "macos")]
const KEYS_WAIT: &str = "Your team is waiting for its keys. They are in this Mac's Keychain, and it did not hand them over. After an update your Mac asks once more, because LiOS-Surf is new to it. Press Try again, type your Mac password if it asks, and choose Always Allow. Nothing is lost.";
#[cfg(not(target_os = "macos"))]
const KEYS_WAIT: &str = "Your team is waiting for its keys. They are in this computer's password store, and it did not hand them over. Unlock it, then press Try again. Nothing is lost.";

/// How far the helper is, as the window reads it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum At {
    #[default]
    Off,
    Starting,
    /// The password store gives no answer. Nothing is started and nothing is asked again before the person says so: each time is a question of the system.
    Keys,
    Running,
    /// It ended or did not start; it is started again after a pause.
    Again,
    /// Not started again by itself: a file is not the right one, or it has failed too often. `says` tells which.
    Broken,
}
impl At {
    fn word(self) -> &'static str {
        match self {
            Self::Off => "off",
            Self::Starting => "starting",
            Self::Keys => "keys",
            Self::Running => "running",
            Self::Again => "again",
            Self::Broken => "broken",
        }
    }
}

type Asker = Arc<dyn Fn(&Value, &std::sync::atomic::AtomicBool) -> Result<Value, String> + Send + Sync>;

/// The person's engine with nothing of theirs (`shared_ai.rs`), and only while they may use it: not paused, the licence good, their usage limit on it.
fn asker(app: AppHandle) -> Asker {
    Arc::new(move |what, stop| {
        let permissions = &app.state::<crate::state::AppState>().permissions;
        let may = || match permissions.governance() {
            g if g.read_only => Err(lios_engine::suite_call::PAUSED.to_owned()),
            g if g.product_lapsed => Err(lios_engine::govern::PRODUCT_LAPSED_TO_AI.to_owned()),
            _ => Ok(()),
        };
        may()?;
        let answer = lios_engine::shared_ai::ask(&crate::ipc::config_store(&app)?, &permissions.usage_caps().args(), what, stop).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
        // Paused while it worked: nothing is posted.
        may()?;
        Ok(answer)
    })
}

/// What one start of the helper needs. Made only when there is a team or the person wants one.
pub struct Setup {
    /// The person's own AI, for a question asked in a shared document.
    ai: Option<Asker>,
    /// The app's data folder; the team part keeps to `team/` in it.
    folder: PathBuf,
    /// Read and checked at each start, on the watching thread.
    files: Box<dyn Fn() -> Result<Files, String> + Send + Sync>,
    keychain: Arc<dyn Keychain>,
    /// Tests: more words for the helper.
    extra: Vec<String>,
    log: Box<dyn Fn(&str) + Send + Sync>,
}

impl Setup {
    fn of(folder: PathBuf) -> Self {
        let log_dir = folder.clone();
        Self { ai: None, folder, files: Box::new(shipped), keychain: keychain(), extra: vec![], log: Box::new(move |line| lios_engine::support::note(&log_dir, line)) }
    }
}

fn keychain() -> Arc<dyn Keychain> {
    // As with the endpoint's key: development never has to touch a real password store.
    #[cfg(debug_assertions)]
    if std::env::var_os("LIOS_DEV_SECRET_STORE").is_some_and(|v| v == "memory") {
        return Arc::new(InMemory::default());
    }
    Arc::new(lios_team_host::OsKeychain::default())
}

#[cfg(debug_assertions)]
#[derive(Default)]
struct InMemory(Mutex<BTreeMap<String, String>>);
#[cfg(debug_assertions)]
impl Keychain for InMemory {
    fn get(&self, team: &str) -> Result<Option<lios_team_host::Keys>, lios_team_host::KeychainError> {
        Ok(lock(&self.0).get(team).cloned().map(lios_team_host::Keys::new))
    }
    fn set(&self, team: &str, keys: &lios_team_host::Keys) -> Result<(), lios_team_host::KeychainError> {
        lock(&self.0).insert(team.into(), keys.text().into());
        Ok(())
    }
    fn delete(&self, team: &str) -> Result<(), lios_team_host::KeychainError> {
        lock(&self.0).remove(team);
        Ok(())
    }
}

/// The three checksums built in by the packaging (`LIOS_TEAM_SHA256`: helper, worker, link). Without them this build has no team part; with odd ones there is
/// no build.
const SUMS: Option<[[u8; 32]; 3]> = match option_env!("LIOS_TEAM_SHA256") {
    None => None,
    Some(text) => match checksums(text) {
        None => panic!("LIOS_TEAM_SHA256 has to be three SHA-256 sums in hex, with commas between: helper.js,worker.js,lios-link"),
        sums => sums,
    },
};

const fn checksums(text: &str) -> Option<[[u8; 32]; 3]> {
    let (text, mut sums, mut n) = (text.as_bytes(), [[0; 32]; 3], 0);
    if text.len() != 3 * 64 + 2 {
        return None;
    }
    while n < text.len() {
        let (which, at) = (n / 65, n % 65);
        if at == 64 {
            if text[n] != b',' {
                return None;
            }
        } else {
            let half = match text[n] {
                c @ b'0'..=b'9' => c - b'0',
                c @ b'a'..=b'f' => c - b'a' + 10,
                c @ b'A'..=b'F' => c - b'A' + 10,
                _ => return None,
            };
            sums[which][at / 2] = sums[which][at / 2] << 4 | half;
        }
        n += 1;
    }
    Some(sums)
}

/// Where the team program lies: beside the engine in the installed app. `None`: this build has no team part.
fn places() -> Option<(PathBuf, Option<[[u8; 32]; 3]>)> {
    #[cfg(debug_assertions)]
    if let Some(dir) = std::env::var_os("LIOS_TEAM_PART") {
        return Some((dir.into(), None)); // built a moment ago by whoever develops it: there is nothing to compare it with
    }
    SUMS?;
    Some((crate::state::engine_binary().ok()?.parent()?.parent()?.join("team"), SUMS))
}

/// Nothing else may lie beside them in an installed app. The helper would not run it (team/host, `Files::command`); that it is there says enough.
fn only_ours(dir: &Path, ours: &[&str]) -> bool {
    fs::read_dir(dir).is_ok_and(|all| all.flatten().all(|e| e.file_name() == ".DS_Store" || ours.iter().any(|name| e.file_name() == *name)))
}

/// The engine is the pinned one and nothing else; as a child of the team part it is a plain Bun (`BUN_BE_BUN`) with an empty environment.
fn shipped() -> Result<Files, String> {
    let (dir, sums) = places().ok_or(NOT_HERE)?;
    let engine = crate::state::engine_binary()?;
    let pin = lios_engine::EnginePin::for_host().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let link = if cfg!(windows) { "lios-link.exe" } else { "lios-link" };
    if sums.is_some() && !only_ours(&dir, &["helper.js", "worker.js", link]) {
        return Err(StartError::WrongFile(dir).to_string());
    }
    let part = |name: &str, n: usize| Program { path: dir.join(name), proof: sums.map_or(Proof::CheckedByCaller, |s| Proof::Sha256(s[n])) };
    Ok(Files {
        engine: Program { path: engine, proof: Proof::By(Arc::new(move |path| pin.verify(path).is_ok())) }, // asked by team/host, between its first look and the start
        helper: part("helper.js", 0),
        worker: part("worker.js", 1),
        link: part(link, 2),
    })
}

/// A folder of a team, or what is left of one that still has to be cleared. The one look a person without a team pays for.
fn a_team_is_here(folder: &Path) -> bool {
    fs::read_dir(folder.join("team")).into_iter().flatten().flatten().any(|e| e.file_type().is_ok_and(|t| t.is_dir()))
}
/// A team that is really on the disk, not one that is just being made or asked for.
fn in_a_team(folder: &Path) -> bool {
    fs::read_dir(folder.join("team")).into_iter().flatten().flatten().any(|e| ["team.json", "deleting"].iter().any(|mark| e.path().join(mark).exists()))
}

/// The file's true place, which may not be in this app's own data: a key kept there is lost together with the computer.
fn outside(data: &Path, path: &Path) -> Result<PathBuf, String> {
    let odd = || "Choose a place for the rescue key.".to_owned();
    let (dir, name) = (path.parent().filter(|_| path.is_absolute()).ok_or_else(odd)?, path.file_name().ok_or_else(odd)?);
    let dir = dir.canonicalize().map_err(|_| "That folder is not there any more. Choose another place.")?;
    let data = data.canonicalize().map_err(|_| NOT_RUNNING)?;
    if dir.starts_with(&data) {
        return Err("Choose a place outside LiOS-Surf's own folder, best a USB stick: what lies in there is lost together with this computer.".into());
    }
    Ok(dir.join(name))
}

/// The key is for the day on which this computer is lost.
fn same_disk(data: &Path, path: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        matches!((fs::metadata(data), fs::metadata(path)), (Ok(a), Ok(b)) if a.dev() == b.dev())
    }
    #[cfg(not(unix))]
    {
        matches!((data.canonicalize(), path.canonicalize()), (Ok(a), Ok(b)) if a.components().next() == b.components().next())
    }
}

/// Whole or not at all, and readable by this person alone, also when it takes the place of a file that others could read or of a link.
fn only_for_me(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut name = std::ffi::OsString::from(".");
    name.push(path.file_name().unwrap_or_default());
    name.push(format!(".{}", std::process::id()));
    let half = path.with_file_name(name);
    let mut how = fs::OpenOptions::new();
    how.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut how, 0o600);
    let written = how.open(&half).and_then(|mut file| {
        std::io::Write::write_all(&mut file, bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&half, path)
    });
    if written.is_err() {
        let _ = fs::remove_file(&half); // ignored: it may never have been made
    }
    written
}

/// The rows of its picture for a camera, `1` is black. Without the empty edge around it.
fn picture(text: &str) -> Result<Vec<String>, String> {
    let code = qrcodegen::QrCode::encode_text(text, qrcodegen::QrCodeEcc::Medium).map_err(|_| "The picture of the key could not be made.")?;
    Ok((0..code.size()).map(|y| (0..code.size()).map(|x| if code.get_module(x, y) { '1' } else { '0' }).collect()).collect())
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Says whether the window still listens.
type Window = Box<dyn Fn(Value) -> bool + Send>;

#[derive(Default)]
struct Now {
    setup: Option<Arc<Setup>>,
    at: At,
    /// For the person, beside `at`.
    says: Option<String>,
    helper: Option<Arc<Helper>>,
    /// It was told to end and saves what it has.
    ending: bool,
    /// The number of a helper that has not said yet that it is ready.
    beginning: Option<u32>,
    /// "Start a team" or "I have an invitation" has no answer yet. One at a time: of two teams made at once the person would see one, and perhaps its key would be the other's.
    entering: bool,
    /// Which start of the helper this is; what an older one still says is not heard.
    run: u64,
    /// The present helper has ended: for the log.
    ended: Option<(Option<i32>, String)>,
    /// The watching thread runs.
    watched: bool,
    /// There is to be a helper.
    wanted: bool,
    /// The person asked for a team; until one is on the disk the helper runs for that.
    pressed: bool,
    /// The person said "Try again".
    again: bool,
    quitting: bool,
    /// What `start` answered: `[{team, error?, damaged?}]`.
    teams: Vec<Value>,
    /// The newest of every part of every team, for a window that opens later. Memory only.
    news: BTreeMap<String, BTreeMap<String, Value>>,
    window: Option<Window>,
    /// The page of the teams is open, or the person has just pressed something in it.
    page: bool,
    /// What the person has typed and not sent, by team and box. The newest of each, for as long as the app runs: only this window writes these.
    typed: BTreeMap<(String, String), Typed>,
    /// What stands in [`TYPED`]; `None`: there is no such file. It holds only what still waits: anything else in it would bring back what was sent or changed since.
    kept: Option<String>,
    typed_at: Option<Instant>,
    /// A thread waits for the person to stop typing.
    keeping: bool,
    /// A thread hands them to the helper, one after the other, so no older one comes last.
    handing: bool,
    /// Whoever would not take them may do so now.
    once_more: bool,
    /// This computer's disk is not locked by FileVault. Asked when the window opens the teams; not known counts as fine.
    filevault_off: bool,
}

struct Typed {
    text: String,
    /// The helper has it.
    there: bool,
}

impl Now {
    fn tell(&mut self, what: Value) {
        if self.window.as_ref().is_some_and(|window| !window(what)) {
            self.window = None;
        }
    }
    fn state(&self) -> Value {
        let mut state = json!({ "t": "state", "at": self.at.word(), "says": self.says, "teams": self.teams });
        if self.filevault_off {
            state["filevault"] = json!(false);
        }
        if self.entering {
            state["entering"] = json!(true);
        }
        state
    }
    fn is(&mut self, at: At, says: Option<String>) {
        (self.at, self.says) = (at, says);
        let state = self.state();
        self.tell(state);
    }
    fn hear(&mut self, mut told: Value) {
        if told["t"] == "news" {
            let (team, part) = (told["team"].as_str().unwrap_or_default().to_owned(), told["part"].as_str().unwrap_or_default().to_owned());
            let (team, part) = (team.as_str(), part.as_str());
            if part == "gone" {
                self.news.remove(team);
                self.teams.retain(|t| t["team"] != team);
                self.typed.retain(|(of, _), _| of != team);
                keep_what_waits(self); // its words go from the file too
                self.rest_if_nobody_needs_it(true); // the last one: this computer is a person's alone again
            } else {
                if part == "notes" {
                    self.with_what_was_typed(team, &mut told["value"]);
                }
                let parts = self.news.entry(team.to_owned()).or_default();
                if part.starts_with("room:") {
                    parts.retain(|known, _| !known.starts_with("room:")); // only the open one is sent on
                }
                if part.starts_with("doc:") && told["value"].is_null() {
                    parts.remove(part); // closed
                } else {
                    parts.insert(part.to_owned(), told["value"].clone());
                }
            }
        }
        let start = told["part"] == "start";
        self.tell(told);
        if start {
            self.rest_if_nobody_needs_it(false); // a way in that failed after the page was closed
        }
    }
    /// The helper says its notes once, when it opens a team. What was typed here since it last had them is the newer one, for the window and for the helper.
    fn with_what_was_typed(&mut self, team: &str, notes: &mut Value) {
        let Some(notes) = notes.as_object_mut() else { return };
        for ((_, key), typed) in self.typed.iter_mut().filter(|((of, _), _)| of == team) {
            typed.there = notes.get(key).and_then(Value::as_str).unwrap_or_default() == typed.text;
            notes.insert(key.clone(), json!(typed.text));
        }
        keep_what_waits(self);
    }
    /// In no team, nobody on the way into one, and nobody looking (or `also_with_the_page`): then there is nothing for the helper to do.
    fn rest_if_nobody_needs_it(&mut self, also_with_the_page: bool) {
        if (also_with_the_page || !self.page) && self.setup.as_ref().is_some_and(|s| !in_a_team(&s.folder)) && !self.on_the_way_in() {
            (self.wanted, self.pressed) = (false, false);
        }
    }
    /// A team is being made, somebody is being asked, or has the numbers: that goes on also when the page is closed, and nothing starts the helper anew meanwhile.
    fn on_the_way_in(&self) -> bool {
        self.entering || self.news.values().any(|parts| parts.get("start").is_some_and(|start| start["step"].as_str().is_some_and(|step| !["choose", "failed"].contains(&step))))
    }
}

#[derive(Default)]
struct Shared {
    now: Mutex<Now>,
    moved: Condvar,
}

#[derive(Default)]
pub struct TeamPart(Arc<Shared>);

impl TeamPart {
    /// When the app starts. Without a team nothing else happens: `setup` is not even made.
    fn at_start(&self, folder: &Path, setup: impl FnOnce() -> Setup) {
        if a_team_is_here(folder) {
            self.begin(setup, false);
        } else {
            let _ = fs::remove_file(folder.join(TYPED)); // ignored: there is hardly ever one. LiOS was killed just when the last team was deleted
        }
    }

    fn begin(&self, setup: impl FnOnce() -> Setup, pressed: bool) {
        let mut now = lock(&self.0.now);
        if now.quitting {
            return;
        }
        now.wanted = true;
        now.pressed |= pressed;
        now.page |= pressed;
        if now.watched {
            return;
        }
        now.watched = true;
        if now.setup.is_none() {
            let setup = setup();
            (now.typed, now.kept) = typed_before(&setup.folder);
            now.setup = Some(Arc::new(setup));
            keep_what_waits(&mut now); // words of a team that is not here any more go
        }
        let setup = Arc::clone(now.setup.as_ref().expect("set above"));
        let shared = Arc::clone(&self.0);
        thread::spawn(move || watch(&shared, &setup));
    }

    /// The window opens or was loaded anew: everything it has missed, then what comes. `disk` starts a program of the system, so it is asked beside this.
    fn open(&self, window: Window, disk: impl FnOnce() -> FileVault + Send + 'static) {
        let mut now = lock(&self.0.now);
        (now.window, now.page) = (Some(window), true);
        let state = now.state();
        now.tell(state);
        let all: Vec<Value> = now.news.iter().flat_map(|(team, parts)| parts.iter().map(move |(part, value)| json!({ "t": "news", "team": team, "part": part, "value": value }))).collect();
        all.into_iter().for_each(|news| now.tell(news));
        drop(now);
        let shared = Arc::clone(&self.0);
        thread::spawn(move || {
            let off = disk() == FileVault::Off;
            let mut now = lock(&shared.now);
            if now.filevault_off != off {
                now.filevault_off = off;
                let state = now.state();
                now.tell(state);
            }
        });
    }

    /// With the window closed too: this computer is in a team, or on its way into one (background.rs).
    pub fn goes_on(&self) -> bool {
        let now = lock(&self.0.now);
        !now.quitting && (now.on_the_way_in() || now.setup.as_ref().is_some_and(|s| in_a_team(&s.folder)))
    }

    /// The page is closed. Whoever only looked and is in no team pays nothing again.
    fn close(&self) {
        let mut now = lock(&self.0.now);
        (now.window, now.page) = (None, false);
        now.rest_if_nobody_needs_it(false);
        self.0.moved.notify_all();
    }

    fn try_again(&self) {
        lock(&self.0.now).again = true;
        self.0.moved.notify_all();
    }

    /// Until the helper runs, or the sentence why it does not.
    fn running(&self) -> Result<Arc<Helper>, String> {
        let mut now = lock(&self.0.now);
        loop {
            match (&now.helper, now.at) {
                _ if now.quitting => return Err(CLOSING.into()),
                (Some(helper), At::Running) => return Ok(Arc::clone(helper)),
                (_, At::Keys | At::Again | At::Broken) => return Err(now.says.clone().unwrap_or_else(|| NOT_RUNNING.into())),
                _ if !now.watched => return Err(NOT_RUNNING.into()),
                _ => now = self.0.moved.wait(now).unwrap_or_else(PoisonError::into_inner),
            }
        }
    }

    /// One question of the window. It takes as long as the helper needs, so never on the window's thread.
    fn ask(&self, question: Value, setup: impl FnOnce() -> Setup) -> Result<Value, String> {
        let t = question["t"].as_str().unwrap_or_default().to_owned();
        if !WINDOW_MAY.contains(&t.as_str()) {
            return Err("The window asked the team part something it may not.".into());
        }
        if t == "create" || t == "join" || t == "comeBack" {
            {
                let mut now = lock(&self.0.now);
                if now.entering {
                    return Err(BEING_MADE.into());
                }
                now.entering = true;
                let state = now.state();
                now.tell(state); // for a page that is opened meanwhile
            }
            self.begin(setup, true);
            let answer = self.running().and_then(|helper| helper.ask(question));
            let mut now = lock(&self.0.now);
            now.entering = false;
            if answer.is_err() {
                now.rest_if_nobody_needs_it(false); // the page may be closed by now
            }
            let state = now.state();
            now.tell(state);
            self.0.moved.notify_all();
            return answer;
        }
        let helper = {
            let (helper, says) = {
                let now = lock(&self.0.now);
                (now.helper.clone(), now.says.clone())
            };
            helper.ok_or_else(|| says.unwrap_or_else(|| NOT_RUNNING.into()))?
        };
        if question["call"] == "note" {
            return Err("The window asked the team part something it may not.".into()); // `typed` is the way: it keeps the order and what can't be handed over now
        }
        let team = question["team"].as_str().unwrap_or_default().to_owned();
        let answer = helper.ask(question)?;
        let mut now = lock(&self.0.now);
        if t == "repair" {
            if let Some(entry) = now.teams.iter_mut().find(|e| e["team"] == team.as_str()) {
                *entry = json!({ "team": team });
            }
            let state = now.state();
            now.tell(state);
        }
        Ok(answer)
    }

    /// The rescue key of a team whose person has not kept it yet. It lies among the team's keys in the password store until `rescueDone`; here it is only
    /// passed on, never held, told or logged.
    fn rescue(&self, team: &str) -> Result<String, String> {
        let answer = self.ask(json!({ "t": "rescue", "team": team }), || unreachable!("only create and join start anything"))?;
        answer["key"].as_str().map(str::to_owned).ok_or_else(|| NO_RESCUE.into())
    }

    /// Into the file the person chose. The key still waits here until they have shown that they have it.
    /// `Some`: it is saved, and this is what the person has to know about the place.
    fn save_rescue(&self, team: &str, path: &Path) -> Result<Option<String>, String> {
        let (folder, name) = {
            let now = lock(&self.0.now);
            let name = now.news.get(team).and_then(|parts| parts.get("team")).and_then(|t| t["name"].as_str()).unwrap_or("your team").to_owned();
            (now.setup.as_ref().ok_or(NOT_RUNNING)?.folder.clone(), name)
        };
        let path = outside(&folder, path)?;
        let text = format!("Rescue key of {}\nWhoever has this key can act as the owner of the team. Show it to nobody.\n\n{}\n", name.replace(char::is_control, " "), self.rescue(team)?);
        only_for_me(&path, text.as_bytes()).map_err(|_| "The rescue key could not be saved there. Choose another place.")?;
        Ok(same_disk(&folder, &path).then(|| ON_THIS_COMPUTER.to_owned()))
    }

    /// A letter in a box. Held here until the helper has it, also while there is none.
    fn typed(&self, team: String, key: String, text: String) {
        let mut now = lock(&self.0.now);
        if !now.setup.as_ref().is_some_and(|s| is_here(&s.folder, &team)) {
            return; // deleted from this computer a moment ago: its words go with it
        }
        if let Some(Value::Object(notes)) = now.news.get_mut(&team).and_then(|parts| parts.get_mut("notes")) {
            notes.insert(key.clone(), json!(text)); // for a window that opens later
        }
        now.typed.insert((team, key), Typed { text, there: false });
        now.typed_at = Some(Instant::now());
        hand_over(&self.0, &mut now);
        if now.quitting {
            keep_typed(&mut now); // there is no later
        } else if !now.keeping {
            now.keeping = true;
            let me = Arc::clone(&self.0);
            thread::spawn(move || keep_after_a_pause(&me));
        }
    }

    /// Something of the computer itself (`sleep`, `wake`) that a running helper has to know; at most `time` is waited for it.
    fn pass_on(&self, what: &'static str, time: Duration) {
        let Some(helper) = lock(&self.0.now).helper.clone() else { return };
        let (done, waits) = mpsc::channel();
        thread::spawn(move || {
            let _ = helper.ask(json!({ "t": what })); // ignored: a helper that is gone is started again, and knows it then
            let _ = done.send(()); // ignored: nobody waits any more
        });
        let _ = waits.recv_timeout(time); // ignored: the computer sleeps all the same
    }

    /// The window is gone: everything is saved while the rest of the app closes. [`Self::quit`] waits for it.
    pub fn let_go(&self) {
        let mut now = lock(&self.0.now);
        if !now.quitting {
            keep_typed(&mut now);
        }
        (now.wanted, now.quitting) = (false, true);
        self.0.moved.notify_all();
    }

    /// The app ends. Nothing of the team part may outlive it. While the password store is asked there is no program yet, so nobody waits for that.
    pub fn quit(&self) {
        self.let_go();
        let (end, ready) = (Instant::now() + SOFT_END + Duration::from_secs(2), Instant::now() + BEGINS);
        let mut now = lock(&self.0.now);
        while now.watched && (now.helper.is_some() || now.ending || now.beginning.is_some()) {
            // One that is about to be ready ends the soft way a moment later. One that hangs has nothing to save.
            if let Some(pid) = now.beginning.filter(|_| Instant::now() >= ready) {
                now.beginning = None;
                kill_group(pid);
                return;
            }
            let until = if now.beginning.is_some() { ready } else { end };
            let Some(left) = until.checked_duration_since(Instant::now()) else { return };
            now = self.0.moved.wait_timeout(now, left).unwrap_or_else(PoisonError::into_inner).0;
        }
    }
}

/// One thread at a time, and only while there is something to hand over and somebody to take it.
fn hand_over(me: &Arc<Shared>, now: &mut Now) {
    now.once_more = true;
    if now.handing || now.helper.is_none() || now.typed.values().all(|t| t.there) {
        return;
    }
    now.handing = true;
    let me = Arc::clone(me);
    thread::spawn(move || {
        let mut refused = Vec::new(); // a team that is not open: again when the helper has started again
        let mut now = lock(&me.now);
        while let Some(helper) = now.helper.clone() {
            if std::mem::take(&mut now.once_more) {
                refused.clear();
            }
            let Some(((team, key), text)) = now.typed.iter().find(|(k, t)| !t.there && !refused.contains(*k)).map(|(k, t)| (k.clone(), t.text.clone())) else { break };
            drop(now);
            let took = helper.ask(json!({ "t": "do", "team": team, "call": "note", "with": [key, text] })).is_ok();
            now = lock(&me.now);
            let id = (team, key);
            match now.typed.get_mut(&id) {
                Some(typed) if took => typed.there = typed.text == text, // else more was typed meanwhile
                Some(_) => refused.push(id),
                None => {}
            }
            keep_what_waits(&mut now); // at once: an app that is killed now may not bring back what was sent
        }
        now.handing = false;
    });
}

/// A second after the last letter, what the helper has not taken is written down: a computer without power, or an app that is killed, loses no more than that.
/// With a helper it has it long before, and nothing is written.
fn keep_after_a_pause(me: &Arc<Shared>) {
    let mut now = lock(&me.now);
    while let Some(left) = now.typed_at.and_then(|at| PAUSE.checked_sub(at.elapsed())).filter(|left| !left.is_zero()) {
        drop(now);
        thread::sleep(left);
        now = lock(&me.now);
    }
    now.keeping = false;
    keep_typed(&mut now);
}

/// What the helper does not have yet is written down, so that nobody has to be asked when the app ends. It takes it at the next start.
fn keep_typed(now: &mut Now) {
    let Some(setup) = now.setup.clone() else { return };
    let file = setup.folder.join(TYPED);
    let left: Vec<[&str; 3]> = now.typed.iter().filter(|(_, t)| !t.there).map(|((team, key), t)| [team.as_str(), key.as_str(), t.text.as_str()]).collect();
    let text = (!left.is_empty()).then(|| json!(left).to_string());
    if text == now.kept {
        return;
    }
    let done = match &text {
        Some(text) => lios_engine::safe_file::write(&file, text.as_bytes()).is_ok(),
        None => fs::remove_file(&file).map_or_else(|e| e.kind() == std::io::ErrorKind::NotFound, |()| true),
    };
    if done {
        now.kept = text;
    } else {
        (setup.log)("what was typed in a team could not be kept");
    }
}
/// The file is there already: it is brought up to date at once. If not, a letter that the helper takes in a moment is no reason to make one.
fn keep_what_waits(now: &mut Now) {
    if now.kept.is_some() {
        keep_typed(now);
    }
}
/// The words of the teams that are here, and what stands in the file, whatever it is.
fn typed_before(folder: &Path) -> (BTreeMap<(String, String), Typed>, Option<String>) {
    let file = folder.join(TYPED);
    if !file.exists() {
        return Default::default();
    }
    let all: Vec<[String; 3]> = lios_engine::safe_file::read(&file).unwrap_or_default();
    let here = all.into_iter().filter(|[team, ..]| is_here(folder, team)).map(|[team, key, text]| ((team, key), Typed { text, there: false })).collect();
    (here, Some(String::new())) // not compared, so that it is written anew
}
/// This team is on this computer and is not being deleted. The name comes from the window or a file, so it may not lead anywhere else.
fn is_here(folder: &Path, team: &str) -> bool {
    let of = folder.join("team").join(team);
    !team.is_empty() && team.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') && of.is_dir() && !of.join("deleting").exists()
}

/// The one thread of the team part: starts the helper, waits until it ends or is not wanted, and starts it again.
fn watch(me: &Arc<Shared>, setup: &Setup) {
    power::listen(me);
    let (mut failed, mut failures, mut closing_since) = (0, 0, None);
    loop {
        let (run, pressed) = {
            let mut now = lock(&me.now);
            (now.helper, now.beginning, now.ending) = (None, None, false);
            now.news.clear();
            if now.run > 0 {
                now.rest_if_nobody_needs_it(false); // whoever was on the way in has to begin again, and has gone
            }
            if !now.wanted {
                now.watched = false;
                now.teams.clear();
                now.is(At::Off, None);
                me.moved.notify_all();
                return;
            }
            (now.ended, now.again) = (None, false);
            now.run += 1;
            now.is(At::Starting, None);
            (now.run, now.pressed)
        };
        let began = Instant::now();
        let (at, says, wait) = match start(me, setup, run, pressed) {
            Ok(None) => {
                lock(&me.now).wanted = false; // only the rest of a team was there, and it is cleared
                continue;
            }
            Ok(Some(helper)) => {
                (setup.log)(&format!("team part started in {} ms", began.elapsed().as_millis()));
                let elsewhere = helper.teams().as_array().is_some_and(|all| all.iter().any(|t| t["error"] == OPEN_ELSEWHERE));
                let since = *closing_since.get_or_insert(began);
                let look_again = (elsewhere && since.elapsed() < STILL_CLOSING).then_some(Duration::from_secs(2));
                if !elsewhere {
                    closing_since = None;
                }
                match hold(me, setup, helper, look_again) {
                    End::NotWanted => continue,
                    End::Pressed => {
                        (failed, failures, closing_since) = (0, 0, None);
                        continue;
                    }
                    End::LookAgain => continue,
                    End::ByItself => {}
                }
                if began.elapsed() >= Duration::from_secs(300) {
                    failures = 0;
                }
                failures += 1;
                (At::Again, None, Some(pause(&mut failed, began.elapsed())))
            }
            Err(Fault::Keys) => (At::Keys, Some(KEYS_WAIT.to_owned()), None),
            Err(Fault::Broken(why)) => (At::Broken, Some(why), None),
            Err(Fault::Later(why)) => {
                failures += 1;
                (At::Again, Some(why), Some(pause(&mut failed, began.elapsed())))
            }
        };
        let (at, says, wait) = if failures >= MOST_FAILURES { (At::Broken, Some(KEEPS_STOPPING.to_owned()), None) } else { (at, says, wait) };
        (setup.log)(&format!("team part {}{}", at.word(), wait.map_or(String::new(), |w| format!(", next start in {} s", w.as_secs()))));
        let mut now = lock(&me.now);
        (now.helper, now.beginning) = (None, None);
        now.is(at, says);
        me.moved.notify_all();
        let until = wait.map(|w| Instant::now() + w);
        while now.wanted && !now.again {
            now = match until.map(|u| u.checked_duration_since(Instant::now())) {
                None => me.moved.wait(now).unwrap_or_else(PoisonError::into_inner),
                Some(Some(left)) => me.moved.wait_timeout(now, left).unwrap_or_else(PoisonError::into_inner).0,
                Some(None) => break,
            };
        }
        if now.again {
            (failed, failures) = (0, 0);
        }
    }
}

enum Fault {
    Keys,
    /// Trying again changes nothing.
    Broken(String),
    Later(String),
}

fn start(me: &Arc<Shared>, setup: &Setup, run: u64, pressed: bool) -> Result<Option<Helper>, Fault> {
    let files = (setup.files)().map_err(Fault::Broken)?;
    let (listener, folder) = (Arc::downgrade(me), setup.folder.clone());
    let (ai, asked) = (setup.ai.clone(), Mutex::new(std::collections::HashMap::<u64, Arc<std::sync::atomic::AtomicBool>>::new()));
    let hear = move |told: Told| {
        let Some(me) = listener.upgrade() else { return };
        let mut now = lock(&me.now);
        if now.run != run {
            return;
        }
        match told {
            Told::Began(pid) if now.quitting => kill_group(pid), // it came too late and has nothing to save
            Told::Began(pid) => now.beginning = Some(pid),
            Told::Line(line) if line["t"] == "ai_stop" => {
                if let Some(stop) = line["n"].as_u64().and_then(|n| lock(&asked).remove(&n)) {
                    stop.store(true, std::sync::atomic::Ordering::SeqCst);
                }
            }
            Told::Line(line) if line["t"] == "ask_ai" => {
                let (Some(n), Some(ai), Some(helper)) = (line["n"].as_u64(), ai.clone(), now.helper.clone()) else { return };
                let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
                lock(&asked).insert(n, stop.clone());
                std::thread::spawn(move || {
                    let mut answer = match ai(&line["what"], &stop) {
                        Ok(answer) => answer,
                        Err(why) => json!({ "error": why }),
                    };
                    (answer["t"], answer["n"]) = (json!("ai_answer"), json!(n));
                    helper.say(&answer);
                });
            }
            Told::Line(line) => {
                let notes = line["part"] == "notes";
                now.hear(line);
                if notes {
                    hand_over(&me, &mut now); // the team is open now, also one that was just repaired
                }
            }
            Told::Odd(why) => lios_engine::support::note(&folder, &format!("team part said something this app does not know: {why}")),
            Told::Ended { code, said } => now.ended = Some((code, said)),
        }
        me.moved.notify_all();
    };
    let options = Options { files, folder: setup.folder.clone(), keychain: Arc::clone(&setup.keychain), hear: Arc::new(hear), extra: setup.extra.clone() };
    let started = if pressed { Helper::start(options).map(Some) } else { Helper::at_start(options) };
    started.map_err(|e| match e {
        StartError::Wait(_) => Fault::Keys,
        StartError::WrongFile(_) => Fault::Broken(e.to_string()),
        StartError::Io(_) | StartError::Helper(_) => Fault::Later(e.to_string()),
    })
}

enum End {
    ByItself,
    /// Asked to, and gone; everything is saved.
    NotWanted,
    /// The person said "Try again": from the start.
    Pressed,
    /// Its time is up: a team that another LiOS still had open may be free now.
    LookAgain,
}

/// As long as the helper runs, at most `time`.
fn hold(me: &Arc<Shared>, setup: &Setup, helper: Helper, time: Option<Duration>) -> End {
    let helper = Arc::new(helper);
    let until = time.map(|t| Instant::now() + t);
    let mut now = lock(&me.now);
    now.teams = helper.teams().as_array().cloned().unwrap_or_default();
    (now.helper, now.beginning) = (Some(Arc::clone(&helper)), None); // in one step, so that the end of the app never sees neither
    now.is(At::Running, None);
    hand_over(me, &mut now);
    me.moved.notify_all();
    let mut late = false;
    while now.wanted && now.ended.is_none() && !now.again && !late {
        now = match until.map(|u| u.checked_duration_since(Instant::now())) {
            None => me.moved.wait(now).unwrap_or_else(PoisonError::into_inner),
            Some(Some(left)) => me.moved.wait_timeout(now, left).unwrap_or_else(PoisonError::into_inner).0,
            Some(None) if now.on_the_way_in() => me.moved.wait(now).unwrap_or_else(PoisonError::into_inner), // they are not cut off for it
            Some(None) => {
                late = true;
                now
            }
        };
    }
    let end = if !now.wanted { End::NotWanted } else if now.again { End::Pressed } else { End::LookAgain };
    if let Some((code, said)) = now.ended.take() {
        drop(now);
        (setup.log)(&format!("team part ended by itself ({code:?}): {}", lios_engine::redact::redact(&said)));
        return End::ByItself;
    }
    (now.helper, now.ending) = (None, true); // whoever wants a team in this moment waits for the next helper
    now.is(if matches!(end, End::NotWanted) { At::Off } else { At::Starting }, None);
    drop(now);
    let (pid, asks) = (helper.pid(), Arc::clone(&helper));
    thread::spawn(move || asks.ask(json!({ "t": "stop" }))); // a thread of its own: a helper that reads no more would hold it for ever
    let gone = |time: Duration| {
        let end = Instant::now() + time;
        let mut now = lock(&me.now);
        while now.ended.is_none() {
            let Some(left) = end.checked_duration_since(Instant::now()) else { return false };
            now = me.moved.wait_timeout(now, left).unwrap_or_else(PoisonError::into_inner).0;
        }
        true
    };
    if gone(SOFT_END) {
        (setup.log)("team part ended");
    } else {
        kill_group(pid);
        gone(Duration::from_secs(2));
        (setup.log)("team part had to be ended by force");
    }
    end
}

/// The helper leads its own group, and the link program is in it.
#[cfg(unix)]
fn kill_group(pid: u32) {
    // SAFETY: a plain call. Its end has not been told, so nobody has reaped it and the number is still its own.
    unsafe { libc::kill(-(pid as i32), libc::SIGKILL) };
}
#[cfg(not(unix))]
fn kill_group(pid: u32) {
    // ignored: it only fails when the program has already gone
    let _ = std::process::Command::new("taskkill").args(["/F", "/T", "/PID", &pid.to_string()]).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status();
}

/// macOS says when it goes to sleep and when it is back. Elsewhere the helper finds out by its own clock that it slept.
mod power {
    use super::*;

    #[cfg(target_os = "macos")]
    pub(super) fn listen(me: &Arc<Shared>) {
        use block2::RcBlock;
        use objc2::{class, msg_send, rc::Retained, runtime::AnyObject};
        use objc2_foundation::NSString;
        static ONCE: std::sync::Once = std::sync::Once::new();
        ONCE.call_once(|| {
            for (name, what, time) in [("NSWorkspaceWillSleepNotification", "sleep", BEFORE_SLEEP), ("NSWorkspaceDidWakeNotification", "wake", Duration::ZERO)] {
                let me = Arc::downgrade(me);
                let heard = RcBlock::new(move |_: *mut AnyObject| {
                    if let Some(me) = me.upgrade() {
                        TeamPart(me).pass_on(what, time);
                    }
                });
                let name = NSString::from_str(name);
                // SAFETY: plain messages to AppKit's shared workspace and its own notification centre, both there for the life of the app; the centre copies
                // the block. What it returns is only needed to stop listening, which never happens.
                unsafe {
                    let workspace: *mut AnyObject = msg_send![class!(NSWorkspace), sharedWorkspace];
                    let centre: *mut AnyObject = msg_send![&*workspace, notificationCenter];
                    let none: *mut AnyObject = std::ptr::null_mut();
                    let token: Option<Retained<AnyObject>> = msg_send![&*centre, addObserverForName: &*name, object: none, queue: none, usingBlock: &*heard];
                    std::mem::forget(token);
                }
            }
        });
    }
    #[cfg(not(target_os = "macos"))]
    pub(super) fn listen(_: &Arc<Shared>) {}
}

// ---- the window ----
fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

/// Called once when the app starts.
pub fn at_start(app: &AppHandle) {
    if let Ok(dir) = data_dir(app) {
        app.state::<TeamPart>().at_start(&dir, || Setup { ai: Some(asker(app.clone())), ..Setup::of(dir.clone()) });
    }
}

/// `no`: this build has no team part, so nothing of it is offered. `off`: no team here. `on`: there is one.
#[tauri::command]
pub fn team_part_here(app: AppHandle) -> Result<&'static str, String> {
    Ok(if places().is_none() { "no" } else if a_team_is_here(&data_dir(&app)?) { "on" } else { "off" })
}

#[tauri::command]
pub async fn team_part_open(part: State<'_, TeamPart>, on_news: Channel<Value>) -> Result<(), String> {
    part.open(Box::new(move |what| on_news.send(what).is_ok()), lios_team_host::filevault);
    Ok(())
}

#[tauri::command]
pub async fn team_part_ask(app: AppHandle, question: Value) -> Result<Value, String> {
    let dir = data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || app.state::<TeamPart>().ask(question, || Setup { ai: Some(asker(app.clone())), ..Setup::of(dir) })).await.map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// What stands in a box and is not sent. Not `async`: the window's thread keeps the order in which it was typed, and nothing here waits.
#[tauri::command]
pub fn team_part_typed(part: State<'_, TeamPart>, team: String, key: String, text: String) {
    part.typed(team, key, text);
}

#[tauri::command]
pub fn team_part_again(part: State<'_, TeamPart>) {
    part.try_again();
}

/// `path` comes from the system's own save dialog.
#[tauri::command]
pub async fn team_part_rescue_save(app: AppHandle, team: String, path: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<TeamPart>().save_rescue(&team, Path::new(&path))).await.map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[tauri::command]
pub async fn team_part_rescue_qr(app: AppHandle, team: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || picture(&app.state::<TeamPart>().rescue(&team)?)).await.map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// The system's print dialog for what the window shows.
#[tauri::command]
pub fn team_part_print(window: tauri::WebviewWindow) -> Result<(), String> {
    window.print().map_err(|_| "This computer could not open its print dialog.".into())
}

#[tauri::command]
pub fn team_part_close(part: State<'_, TeamPart>) {
    part.close();
}

#[cfg(test)]
mod tests;
