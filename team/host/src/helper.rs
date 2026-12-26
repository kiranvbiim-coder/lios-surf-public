//! The helper as a running program: started from checked files, given its keys, listened to, ended.

use std::{
    collections::HashMap,
    ffi::OsString,
    fmt,
    fs::{self, File, Metadata},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    process::ChildStdin,
    sync::{
        Arc, Mutex, MutexGuard, PoisonError,
        atomic::{AtomicU64, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};

use serde_json::{Value, json, value::RawValue};
use sha2::{Digest, Sha256};
use zeroize::{Zeroize, Zeroizing};

use crate::{
    child::{ChildGuard, StderrTail, new_command},
    disk::machine,
    keys::{Keychain, KeychainError, Keys},
    pipe::{PIPE, misfit, misfit_raw},
};

/// The helper gives itself 8.5 seconds to end; then it is ended.
const SOFT_END: Duration = Duration::from_secs(10);

#[derive(Clone)]
pub enum Proof {
    Sha256([u8; 32]),
    /// LiOS-Surf's own check of this file (its engine, pin.rs, which need not read 300 MB twice). Asked at the right moment: after the first look, before the start.
    By(Arc<dyn Fn(&Path) -> bool + Send + Sync>),
    /// Development and tests. Whoever changes such a file before the start is not noticed, and the helper starts its worker and link as they are.
    CheckedByCaller,
}
pub struct Program {
    pub path: PathBuf,
    pub proof: Proof,
}
/// `worker` lies beside `helper` as `worker.js`.
pub struct Files {
    pub engine: Program,
    pub helper: Program,
    pub worker: Program,
    pub link: Program,
}
pub struct Options {
    pub files: Files,
    /// LiOS-Surf's data folder. The team part keeps to `team/` in it.
    pub folder: PathBuf,
    pub keychain: Arc<dyn Keychain>,
    /// Told on a thread of its own, in order. While it works, nothing more is read: it hands on what it hears, and never asks from in there.
    pub hear: Arc<dyn Fn(Told) + Send + Sync>,
    /// Tests only: more words for the helper.
    pub extra: Vec<String>,
}

#[derive(Debug)]
pub enum Told {
    /// The number of the program that was just started, before it has said a word. It leads its own process group. If LiOS-Surf ends before `start` returns and it
    /// hangs, this is the only way to end it. The first thing told, from the thread that called `start`.
    Began(u32),
    /// `news`, `trouble` or `notify`, for the window. Never keys.
    Line(Value),
    /// The helper said something that pipe.json does not have: what is wrong with it, without its words. For a report; both sides come in one update, so it is our mistake.
    Odd(String),
    /// It ended without being asked to. `said`: the last of its stderr, for a report. Then: start again after a pause.
    Ended { code: Option<i32>, said: String },
}

#[derive(Debug)]
pub enum StartError {
    /// The Keychain is locked or gives no answer. Nothing was started. Ask again after a pause; the person reads this sentence meanwhile.
    Wait(KeychainError),
    /// This file is not the one that belongs to this LiOS.
    WrongFile(PathBuf),
    Io(io::Error),
    /// The helper's own sentence, or that it ended.
    Helper(String),
}
impl fmt::Display for StartError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Wait(e) => e.fmt(f),
            Self::WrongFile(_) => f.write_str("A part of LiOS is damaged or was changed. Install LiOS again."),
            Self::Io(_) => f.write_str("The team part of LiOS could not be started."),
            Self::Helper(why) => f.write_str(why),
        }
    }
}
impl std::error::Error for StartError {}
impl From<io::Error> for StartError {
    fn from(e: io::Error) -> Self {
        Self::Io(e)
    }
}

type Answer = Result<Value, String>;
struct Shared {
    stdin: Mutex<Option<ChildStdin>>,
    open: Mutex<Option<HashMap<u64, mpsc::Sender<Answer>>>>,
    next: AtomicU64,
}
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

pub struct Helper {
    child: Arc<Mutex<ChildGuard>>,
    shared: Arc<Shared>,
    stopping: Arc<Mutex<bool>>,
    teams: Value,
}

impl Helper {
    /// What LiOS-Surf calls when it starts itself. `None`: there is no team on this computer, and nothing has happened: no program, no file, no look into the
    /// Keychain. [`Helper::start`] is for the moment when the person makes or joins a team.
    pub fn at_start(o: Options) -> Result<Option<Self>, StartError> {
        let team = fs::read_dir(o.folder.join("team")).into_iter().flatten().flatten().map(|e| e.path()).any(|d| {
            d.join("team.json").exists() || d.join("deleting").exists() || (fs::read_dir(&d).is_ok_and(|mut l| l.next().is_none()) && { clear_up(&d, &*o.keychain); false })
        });
        if team { Self::start(o).map(Some) } else { Ok(None) }
    }
    /// Reads the keys, then starts the helper and hands them over. May wait for the person, if macOS asks them to unlock the Keychain.
    pub fn start(o: Options) -> Result<Self, StartError> {
        let (keys, broken) = keys_of(&o.folder, &*o.keychain).map_err(StartError::Wait)?;
        // A file changed while it was being started may not be what was read. So it is started, asked something small, and when it answers, which is when it has
        // read its files, everything has to look as it did just before the sums were taken. Only then it gets the keys. An update nearby can touch a folder
        // above ours; that is tried again.
        let mut helper = None;
        for _ in 0..TRIES {
            let (files, looks, script) = o.files.check()?;
            let one = Self::spawn(&o, &files, script.len())?;
            let (id, waits) = one.question();
            // The program itself goes first, then what is so anyway. On a thread: an engine that takes nothing would hold us here for ever.
            let first = [script, format!("{}\n", json!({ "t": "settings", "id": id, "find_address": true })).into_bytes()].concat();
            let shared = Arc::clone(&one.shared);
            thread::spawn(move || shared.write(&first));
            let there = waits.recv_timeout(ANSWERS).unwrap_or_else(|_| Err(NOT_STARTED.into()));
            if let Some(changed) = looks.iter().take(FILES).find(|l| !l.same()) {
                return Err(StartError::WrongFile(changed.path.clone()));
            }
            there.map_err(StartError::Helper)?;
            if looks.iter().all(Look::same) {
                helper = Some(one);
                break;
            }
        }
        let mut helper = helper.ok_or_else(|| StartError::Helper(NO_REST.into()))?;
        let (id, waits) = helper.question();
        let (line, shared) = (start_line(id, &o.folder, &keys, machine().as_deref(), &o.files)?, Arc::clone(&helper.shared));
        drop(keys);
        thread::spawn(move || shared.write(line.as_bytes())); // as above
        let started = waits.recv_timeout(ANSWERS).unwrap_or_else(|_| Err(NOT_STARTED.into()));
        let answer = started.map_err(StartError::Helper)?;
        helper.teams = answer["teams"].clone();
        for team in helper.teams.as_array_mut().into_iter().flatten().filter(|t| t["team"].as_str().is_some_and(|t| broken.iter().any(|b| b == t))) {
            *team = json!({ "team": team["team"], "error": KEYS_BROKEN });
        }
        Ok(helper)
    }
    /// The program and who listens to it. It has nothing yet.
    fn spawn(o: &Options, files: &Files, script: usize) -> Result<Self, StartError> {
        let (guard, stdin, stdout, stderr) = ChildGuard::spawn(files.command(script, &o.extra))?;
        (o.hear)(Told::Began(guard.pid()));
        let tail = StderrTail::drain(stderr);
        let shared = Arc::new(Shared { stdin: Mutex::new(Some(stdin)), open: Mutex::new(Some(HashMap::new())), next: AtomicU64::new(1) });
        let (child, stopping) = (Arc::new(Mutex::new(guard)), Arc::new(Mutex::new(false)));
        let to_keychain = keychain_thread(Arc::clone(&o.keychain), o.folder.clone(), Arc::clone(&shared));
        {
            let (child, shared, stopping, hear) = (Arc::clone(&child), Arc::clone(&shared), Arc::clone(&stopping), Arc::clone(&o.hear));
            thread::spawn(move || {
                listen(stdout, &shared, &to_keychain, &*hear);
                lock(&shared.stdin).take();
                for (_, waits) in lock(&shared.open).take().into_iter().flatten() {
                    let _ = waits.send(Err(STOPPED.into()));
                }
                let code = lock(&child).terminate().and_then(|s| s.code()); // its stdout is gone, so it is of no use any more
                if !*lock(&stopping) {
                    hear(Told::Ended { code, said: tail.text() });
                }
            });
        }
        Ok(Self { child, shared, stopping, teams: Value::Null })
    }

    /// What `start` answered: `[{team, error?, damaged?}]`. With `error` the team is on this computer but could not be opened; the sentence is for the person.
    /// With `damaged` there is a way on: `{"t": "repair", "team"}`, after the person said yes.
    pub fn teams(&self) -> &Value {
        &self.teams
    }
    pub fn pid(&self) -> u32 {
        lock(&self.child).pid()
    }

    /// One question of section 2 (`{"t": "do", ...}`) and its answer, or a sentence for the person. Waits as long as the helper lives.
    /// What there is to ask: `to_helper` in pipe.json.
    /// A line that waits for no answer: what the helper asked for, such as `ai_answer`.
    pub fn say(&self, line: &Value) {
        self.shared.line(line);
    }

    pub fn ask(&self, mut question: Value) -> Answer {
        let (id, waits) = self.question();
        question["id"] = json!(id);
        if let Err(why) = misfit(&PIPE.to_helper, &question) {
            return Err(format!("LiOS asked its team part something it doesn't know ({why})."));
        }
        self.shared.line(&question);
        waits.recv().unwrap_or_else(|_| Err(STOPPED.into()))
    }
    fn question(&self) -> (u64, mpsc::Receiver<Answer>) {
        let (id, (answer, waits)) = (self.shared.next.fetch_add(1, Ordering::Relaxed), mpsc::channel());
        if let Some(open) = &mut *lock(&self.shared.open) {
            open.insert(id, answer);
        } // else the sender is dropped here, and whoever waits hears it
        (id, waits)
    }

    /// Everything is saved, then it ends. If it does not in ten seconds, it is ended.
    pub fn stop(&self) -> Option<i32> {
        *lock(&self.stopping) = true;
        self.shared.line(&json!({ "t": "stop" }));
        let end = Instant::now() + SOFT_END;
        loop {
            let mut child = lock(&self.child);
            if let Some(status) = child.exited() {
                return status.code();
            }
            if Instant::now() >= end {
                return child.terminate().and_then(|s| s.code());
            }
            drop(child);
            thread::sleep(Duration::from_millis(10));
        }
    }
}
/// Without `stop`: its pipe closes, which tells it to end; it gets no time beyond that.
impl Drop for Helper {
    fn drop(&mut self) {
        *lock(&self.stopping) = true;
        lock(&self.child).terminate();
    }
}
/// Letter for letter `loader` in src/app/helper-command.ts.
const LOADER: &str = r#"process.argv=[process.argv[0],"helper.js",...ARGS];const{readSync:r}=require("node:fs"),b=new Uint8Array(BYTES);for(let n=0,g;n<b.length;n+=g)if(!(g=r(0,b,n,b.length-n)))process.exit(71);await import(URL.createObjectURL(new Blob([b],{type:"text/javascript"})))"#;
/// How long it may take to answer, opening all teams included.
const ANSWERS: Duration = Duration::from_secs(60);
/// So often it is started anew when a folder above its files changed meanwhile.
const TRIES: usize = 4;
const NO_REST: &str = "The folder of LiOS on this computer kept changing, so its team part was not started. If you are installing something, wait until it is done.";
const NOT_STARTED: &str = "The team part of LiOS did not start.";
const KEYS_BROKEN: &str = "The keys of this team can't be read in this computer's password store. Nothing was changed there, and your other teams are not touched.";
const STOPPED: &str = "The team part of LiOS has stopped. It starts again by itself.";

impl Shared {
    fn line(&self, m: &Value) {
        debug_assert_eq!(misfit(&PIPE.to_helper, m), Ok(()));
        self.write(format!("{m}\n").as_bytes());
    }
    /// If it can't be written, the helper is gone, and the listening thread says so.
    fn write(&self, bytes: &[u8]) {
        if let Some(stdin) = &mut *lock(&self.stdin) {
            let _ = stdin.write_all(bytes).and_then(|()| stdin.flush());
        }
    }
}

// ---- the files ----
type Stamp = (u64, std::time::SystemTime, [i64; 4]);
fn stamp(m: &Metadata) -> Stamp {
    #[cfg(unix)]
    let more = { use std::os::unix::fs::MetadataExt; [m.ino() as i64, m.dev() as i64, m.ctime(), m.ctime_nsec()] };
    #[cfg(not(unix))]
    let more = [0; 4];
    (m.len(), m.modified().unwrap_or(std::time::UNIX_EPOCH), more)
}
/// How a file, or a folder above it, looked. The time of the last change is the system's own: whoever writes or renames, also if he undoes it, sets it to now, and
/// nobody but the administrator can set it back. src/link/proven.ts does the same for lios-link, and its tests play the tricks on the disk itself.
struct Look {
    path: PathBuf,
    was: Stamp,
}
impl Look {
    fn at(path: &Path) -> io::Result<Self> {
        Ok(Self { path: path.into(), was: stamp(&fs::symlink_metadata(path)?) })
    }
    fn same(&self) -> bool {
        fs::symlink_metadata(&self.path).is_ok_and(|m| stamp(&m) == self.was)
    }
    /// Two changes within one tick of the disk's clock carry the same time, so what changed a moment ago is looked at again after it.
    fn rests_in(&self) -> Duration {
        #[cfg(unix)]
        let changed = std::time::UNIX_EPOCH + Duration::new(self.was.2[2].max(0) as u64, self.was.2[3] as u32);
        #[cfg(not(unix))]
        let changed = self.was.1;
        changed.elapsed().map_or(Duration::ZERO, |age| YOUNG.saturating_sub(age)) // a time to come is a clock that was set, not a change
    }
}
const YOUNG: Duration = Duration::from_millis(1100);
/// Engine, helper, worker and link: the first ones of the looks.
const FILES: usize = 4;

/// The folders above `file` that this person could rename, and put others in their place. Whoever may write in a folder may rename what lies in it, and its owner
/// can give himself that right. `access` asks the system, so lists of further rights count too.
#[cfg(unix)]
fn above(file: &Path) -> impl Iterator<Item = &Path> {
    use std::os::unix::{ffi::OsStrExt, fs::MetadataExt};
    file.ancestors().skip(1).filter(|dir| {
        dir.parent().is_some_and(|over| {
            // SAFETY: plain calls, with a text that ends in a zero and outlives them.
            fs::metadata(over).is_ok_and(|m| m.uid() == unsafe { libc::geteuid() })
                || std::ffi::CString::new(over.as_os_str().as_bytes()).is_ok_and(|over| unsafe { libc::access(over.as_ptr(), libc::W_OK) } == 0)
        })
    })
}
/// Never tried there.
#[cfg(not(unix))]
fn above(file: &Path) -> impl Iterator<Item = &Path> {
    file.parent().into_iter()
}
impl Files {
    /// Reads every file whole and compares. Returns their true places, how everything looked before that, to be compared again once they run, and the helper
    /// itself as it was read here. For that one a second look proves nothing: a script can be changed through memory (mmap) while the engine reads it, and on a
    /// Mac the time of the last change does not move. Of a program changed like that the system runs nothing.
    fn check(&self) -> Result<(Files, Vec<Look>, Vec<u8>), StartError> {
        if self.worker.path != self.helper.path.with_file_name("worker.js") {
            return Err(StartError::WrongFile(self.worker.path.clone()));
        }
        let real = |p: &Program| Ok::<_, StartError>(Program { path: p.path.canonicalize().map_err(|_| StartError::WrongFile(p.path.clone()))?, proof: p.proof.clone() });
        let files = Files { engine: real(&self.engine)?, helper: real(&self.helper)?, worker: real(&self.worker)?, link: real(&self.link)? };
        let all: [&Program; FILES] = [&files.engine, &files.helper, &files.worker, &files.link];
        let mut paths: Vec<&Path> = all.iter().map(|p| p.path.as_path()).collect();
        for p in all {
            for dir in above(&p.path) {
                if !paths.contains(&dir) {
                    paths.push(dir);
                }
            }
        }
        let look = || paths.iter().map(|p| Look::at(p).map_err(|_| StartError::WrongFile(p.to_path_buf()))).collect::<Result<Vec<_>, _>>();
        let mut looks = look()?;
        let mut tries = 0;
        loop {
            let wait = looks.iter().map(Look::rests_in).max().unwrap_or_default();
            if wait.is_zero() {
                break;
            }
            if tries == TRIES {
                return Err(StartError::Helper(NO_REST.into())); // somebody never rests: a swap could hide in the same tick
            }
            tries += 1;
            thread::sleep(wait);
            looks = look()?;
        }
        let script = fs::read(&files.helper.path).map_err(|_| StartError::WrongFile(files.helper.path.clone()))?;
        for p in all {
            let right = match &p.proof {
                Proof::Sha256(want) if std::ptr::eq(p, &raw const files.helper) => Sha256::digest(&script)[..] == want[..],
                Proof::Sha256(want) => {
                    let mut hash = Sha256::new();
                    File::open(&p.path).and_then(|mut f| io::copy(&mut f, &mut hash)).is_ok() && hash.finalize()[..] == want[..]
                }
                Proof::By(ask) => ask(&p.path),
                Proof::CheckedByCaller => true,
            };
            if !right {
                return Err(StartError::WrongFile(p.path.clone()));
            }
        }
        Ok((files, looks, script))
    }
    /// The one place for the command. The same as src/app/helper-command.ts: LiOS-Surf's engine is a Bun when BUN_BE_BUN=1, for this child alone; nothing else
    /// of the environment goes along, so it knows no home. A Bun reads `bunfig.toml`, `.env`, `tsconfig.json` and `package.json` where it is started, and
    /// what stands in them can put other code before or in place of ours, past every checksum. So it is started where only the system may write, with the
    /// script by its full path, and is told to read no such file. (tests/real.rs, nothing_that_lies_beside_or_above_...)
    /// `script`: how long the helper is, which it gets through its stdin and runs from memory.
    fn command(&self, script: usize, extra: &[String]) -> std::process::Command {
        let mut words = vec![format!("--link={}", self.link.path.display()), format!("--worker={}", self.worker.path.display())];
        words.extend_from_slice(extra);
        let loader = LOADER.replace("BYTES", &script.to_string()).replacen("ARGS", &json!(words).to_string(), 1);
        let args: Vec<OsString> = ["--no-env-file", if cfg!(windows) { "--config=NUL" } else { "--config=/dev/null" }, "-e", &loader].map(OsString::from).into();
        let mut env = vec![("BUN_BE_BUN".into(), "1".into())];
        let mut at = PathBuf::from("/");
        if let Some(root) = std::env::var_os("SystemRoot") {
            at = root.clone().into(); // C:\ itself takes new folders of everybody
            env.push(("SystemRoot".into(), root)); // Windows needs it for its network
        }
        new_command(&self.engine.path, &args, &at, env)
    }
}

// ---- the keys ----
/// What the helper calls a team: the name of its folder and of its entry. Anything else is not from us.
fn is_name(team: &str) -> bool {
    (1..=64).contains(&team.len()) && team.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}
/// The keys of every team on this computer. A team without keys is left out, and the helper says so to the person; that is only right because no answer
/// from the store is an error here. The second list: teams whose entry is no set of keys. It would spoil the line for all the others; it stays as it is.
type Found = (Vec<(String, Keys)>, Vec<String>);
fn keys_of(folder: &Path, keychain: &dyn Keychain) -> Result<Found, KeychainError> {
    let (mut all, mut broken) = (Vec::new(), Vec::new());
    for entry in fs::read_dir(folder.join("team")).into_iter().flatten().flatten() {
        let (dir, Ok(team)) = (entry.path(), entry.file_name().into_string()) else { continue };
        if !is_name(&team) {
            continue;
        }
        if dir.join("deleting").exists() {
            continue; // the helper finishes that first and asks to forget the keys
        }
        if dir.join("team.json").exists() {
            match keychain.get(&team)? {
                Some(keys) if whole(&keys) => all.push((team, keys)),
                Some(_) => broken.push(team),
                None => {}
            }
        } else if fs::read_dir(&dir).is_ok_and(|mut d| d.next().is_none()) {
            clear_up(&dir, keychain);
        }
    }
    Ok((all, broken))
}
/// As src/app/keys.ts writes them, looked at from outside only. A higher `form` is of a newer LiOS, and the helper says that.
fn whole(keys: &Keys) -> bool {
    #[derive(serde::Deserialize)]
    #[allow(dead_code)]
    struct Shape {
        form: u64,
        now: serde::de::IgnoredAny,
    }
    keys.text().trim_start().starts_with('{') && serde_json::from_str::<Shape>(keys.text()).is_ok()
}
/// An empty folder: the team was deleted here, or it ended before anything of it was on the disk. The folder goes last, so a locked Keychain is asked again.
fn clear_up(dir: &Path, keychain: &dyn Keychain) {
    if dir.file_name().and_then(|n| n.to_str()).is_some_and(|team| is_name(team) && keychain.delete(team).is_ok()) {
        let _ = fs::remove_dir(dir);
    }
}
fn start_line(id: u64, folder: &Path, keys: &[(String, Keys)], machine: Option<&str>, files: &Files) -> Result<Zeroizing<String>, StartError> {
    // The helper starts these two by itself, later and again, and nothing else in their place.
    let sum = |name: &str, p: &Program| match &p.proof {
        Proof::Sha256(sum) => format!(r#","{name}":"{}""#, sum.iter().map(|b| format!("{b:02x}")).collect::<String>()),
        Proof::By(_) | Proof::CheckedByCaller => String::new(),
    };
    let room = 1000 + folder.as_os_str().len() * 2 + keys.iter().map(|(t, k)| t.len() + k.text().len() + 8).sum::<usize>();
    let mut line = Zeroizing::new(String::with_capacity(room)); // whole from the start, so no half of it stays behind in memory
    line.push_str(&format!(r#"{{"t":"start","id":{id},"version":{},"folder":{}{}{}{},"keys":{{"#, PIPE.version, json!(folder), machine.map(|m| format!(r#","machine":{}"#, json!(m))).unwrap_or_default(), sum("link_sum", &files.link), sum("worker_sum", &files.worker)));
    for (n, (team, keys)) in keys.iter().enumerate() {
        line.push_str(if n > 0 { ",\"" } else { "\"" });
        line.push_str(team);
        line.push_str("\":");
        line.push_str(keys.text());
    }
    line.push_str("}}\n");
    if line.len() > PIPE.longest_line { Err(StartError::Helper("There are too many teams on this computer.".into())) } else { Ok(line) }
}

enum Job {
    Save(Keys),
    Forget,
}
/// The store can take long (it may ask the person something), and the helper's news go on meanwhile. One after the other, in the order they came.
fn keychain_thread(keychain: Arc<dyn Keychain>, folder: PathBuf, shared: Arc<Shared>) -> mpsc::Sender<(String, u64, Job)> {
    let (send, jobs) = mpsc::channel::<(String, u64, Job)>();
    thread::spawn(move || {
        for (team, n, job) in jobs {
            let done = match &job {
                _ if !is_name(&team) => Err(KeychainError::NoAnswer),
                Job::Save(keys) => save(&*keychain, &folder, &team, keys),
                Job::Forget => keychain.delete(&team),
            };
            let mut line = json!({ "t": "keys_saved", "team": team, "n": n });
            if let Err(e) = done {
                line["error"] = json!(e.to_string());
            }
            shared.line(&line);
        }
    });
    send
}
/// Said to be saved only when the store gives the same back.
fn save(keychain: &dyn Keychain, folder: &Path, team: &str, keys: &Keys) -> Result<(), KeychainError> {
    let dir = folder.join("team").join(team); // there before the entry is: then no entry is ever without a folder that names it
    let mut make = fs::DirBuilder::new();
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut make, 0o700);
    make.recursive(true).create(dir).map_err(|_| KeychainError::NoAnswer)?;
    keychain.set(team, keys)?;
    match keychain.get(team)? {
        Some(back) if back.text() == keys.text() => Ok(()),
        _ => Err(KeychainError::NoAnswer),
    }
}

// ---- what it says ----
fn listen(mut from: impl Read, shared: &Shared, to_keychain: &mpsc::Sender<(String, u64, Job)>, hear: &dyn Fn(Told)) {
    let (mut line, mut chunk) = (Vec::new(), [0u8; 16384]);
    loop {
        let read = match from.read(&mut chunk) {
            Ok(0) => return,
            Ok(n) => n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(_) => return,
        };
        let mut rest = &chunk[..read];
        while let Some(end) = rest.iter().position(|b| *b == b'\n') {
            line.extend_from_slice(&rest[..end]);
            rest = &rest[end + 1..];
            take(&line, shared, to_keychain, hear);
            line.zeroize(); // empties it too
        }
        line.extend_from_slice(rest);
        if line.len() > PIPE.longest_line {
            return; // nothing after it can be trusted
        }
        chunk[..read].zeroize();
    }
}
fn take(line: &[u8], shared: &Shared, to_keychain: &mpsc::Sender<(String, u64, Job)>, hear: &dyn Fn(Told)) {
    let Ok(head) = serde_json::from_slice::<HashMap<String, &RawValue>>(line) else { return }; // looked at from outside only: there may be keys in it
    fn text<T: serde::de::DeserializeOwned>(v: Option<&&RawValue>) -> Option<T> {
        serde_json::from_str(v?.get()).ok()
    }
    let (t, team, n) = (text::<String>(head.get("t")), text::<String>(head.get("team")), text::<u64>(head.get("n")));
    let t = t.as_deref().unwrap_or_default();
    if let Err(why) = misfit_raw(&PIPE.to_pi, &head) {
        if let ("save_keys" | "forget_keys", Some(team), Some(n)) = (t, team, n) {
            shared.line(&json!({ "t": "keys_saved", "team": team, "n": n, "error": "not understood" })); // else it would wait for ever
        }
        return hear(Told::Odd(why));
    }
    match (t, team, n) {
        ("save_keys", Some(team), Some(n)) => {
            let _ = to_keychain.send((team, n, Job::Save(Keys::new(head["keys"].get().to_owned()))));
        }
        ("forget_keys", Some(team), Some(n)) => {
            let _ = to_keychain.send((team, n, Job::Forget));
        }
        ("save_keys" | "forget_keys", ..) => hear(Told::Odd(format!("{t}: n is no whole number"))),
        ("answer", ..) => {
            let Ok(mut m) = serde_json::from_slice::<Value>(line) else { return };
            let waits = m["id"].as_u64().and_then(|id| lock(&shared.open).as_mut()?.remove(&id));
            if let Some(waits) = waits {
                let _ = waits.send(match m["error"].as_str() { Some(why) => Err(why.to_owned()), None => Ok(m["result"].take()) });
            }
        }
        _ => {
            if let Ok(m) = serde_json::from_slice(line) {
                hear(Told::Line(m));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_this_side_writes_and_listens_for_is_in_the_one_file() {
        let keys = Keys::new(r#"{"now":{},"old":[]}"#.into());
        let file = |proof| Program { path: "/x".into(), proof };
        let files = Files { engine: file(Proof::CheckedByCaller), helper: file(Proof::CheckedByCaller), worker: file(Proof::CheckedByCaller), link: file(Proof::Sha256([15; 32])) };
        let first: Value = serde_json::from_str(&start_line(7, Path::new("/a \"folder\""), &[("team-1".into(), keys)], Some("a \"b\""), &files).unwrap()).unwrap();
        assert_eq!((&first["link_sum"], &first["worker_sum"]), (&json!("0f".repeat(32)), &Value::Null));
        assert_eq!(misfit(&PIPE.to_helper, &first), Ok(()));
        assert_eq!((&first["version"], &first["machine"]), (&json!(PIPE.version), &json!("a \"b\"")));
        for t in ["answer", "save_keys", "forget_keys", "news", "trouble"] {
            assert!(PIPE.to_pi.contains_key(t), "{t} is listened for and not in pipe.json");
        }
        assert_eq!(PIPE.to_pi.len(), 5, "pipe.json has a message for LiOS-Surf that nothing here was written for");
    }
    #[test]
    fn keys_that_are_missing_in_the_line_are_answered_and_reported_without_their_words() {
        use std::sync::Mutex;
        let shared = Shared { stdin: Mutex::new(None), open: Mutex::new(Some(HashMap::new())), next: AtomicU64::new(1) };
        let (jobs, asked) = mpsc::channel();
        let odd = Mutex::new(Vec::new());
        let hear = |t: Told| { if let Told::Odd(why) = t { odd.lock().unwrap().push(why) } };
        take(br#"{"t":"save_keys","team":"a","n":1}"#, &shared, &jobs, &hear);
        take(br#"{"t":"save_keys","team":"a","n":1,"keys":"SECRET"}"#, &shared, &jobs, &hear);
        take(br#"{"t":"news","team":"a","part":"me","value":1,"more":"SECRET"}"#, &shared, &jobs, &hear);
        take(br#"{"t":"SECRET"}"#, &shared, &jobs, &hear);
        assert!(asked.try_recv().is_err());
        assert_eq!(*odd.lock().unwrap(), ["save_keys: keys is missing", "save_keys: keys is of another kind", "news: a field nobody knows", "a message nobody knows"]);
        take(br#"{"t":"save_keys","team":"a","n":1,"keys":{"now":1}}"#, &shared, &jobs, &hear);
        assert!(matches!(asked.try_recv(), Ok((team, 1, Job::Save(_))) if team == "a"));
    }
}
