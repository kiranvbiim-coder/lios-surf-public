//! A saved history of what the assistant changed in a project folder, so the person can go back.
//!
//! Every folder gets a hidden history of its own, kept in `<folder>/.lios-history` with git as the storage. It is created with its own git
//! folder name and an explicit work tree, so a repository the person already has (`<folder>/.git`) is never read for settings, written to or
//! rewritten. One step is saved after each assistant turn that changed files; the step carries a short plain label made from the person's
//! message (hidden through [`crate::redact`]). `go_back` saves the files as they are now as a step of their own first, so going back can itself
//! be undone. Nothing here shows git words: every refusal and failure is a plain sentence.
//!
//! Not saved: key and password files (`.env*`, `*.pem`, `*.key`, `id_rsa*`, `*.p12`), `node_modules`, `.git`, nested repositories, and any file over
//! [`MAX_FILE_BYTES`]. No history is started for the home folder, Desktop, Documents, Downloads, the disk's root, or a folder over [`MAX_FILES`] files
//! or [`MAX_BYTES`] bytes.

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{LazyLock, Mutex, OnceLock},
};

use serde::Serialize;

use crate::ui_event::UiEvent;

/// A folder with more files than this is too much to keep a history of.
pub const MAX_FILES: usize = 20_000;
/// A folder holding more than this (1 GiB) is too much to keep a history of.
pub const MAX_BYTES: u64 = 1 << 30;
/// A single file over this size (20 MiB) is left out of the history.
pub const MAX_FILE_BYTES: u64 = 20 << 20;
/// The most steps listed at once.
pub const LISTED_STEPS: usize = 200;
/// The most files named under one step; the rest are counted.
pub const FILES_PER_STEP: usize = 30;

/// The hidden folder inside the project that holds the history. Its name is ours, so the person's own `.git` is never involved.
pub const HISTORY_DIR: &str = ".lios-history";

const LABEL_CHARS: usize = 70;
const KIND_TRAILER: &str = "lios-kind: ";
const PLAIN_START: &str = "The folder as it was when the history began";
const PLAIN_YOURS: &str = "Your own changes, saved before the assistant started";
const PLAIN_YOURS_BEFORE_BACK: &str = "Your files just before going back";
const PLAIN_UNNAMED: &str = "Changes by the assistant";

/// Tools that only look. A turn that used nothing else cannot have changed a file, so no check is made.
const LOOKING_TOOLS: [&str; 10] = ["read", "grep", "find", "glob", "ls", "web_search", "fetch", "lsp", "ask", "todo_write"];

/// Names of files that hold keys or passwords. The same rule is written to the history's ignore list and used when counting.
fn is_secret_name(name: &str) -> bool {
    name.starts_with(".env") || name.starts_with("id_rsa") || [".pem", ".key", ".p12"].iter().any(|ext| name.ends_with(ext))
}

const IGNORE_LIST: &str = "# LiOS-Surf history: never saved\n.env*\n*.pem\n*.key\nid_rsa*\n*.p12\n.lios-history\nnode_modules\n.git\n";

// ---------------------------------------------------------------------------------------------------- the tool

/// The git program history uses, or `None` when this computer has none that can be used.
///
/// A copy shipped inside the app comes first (`Resources/git/bin/git`, built by `scripts/stage-git.mjs`); only a build without one
/// falls back to the computer's own: on a Mac `/usr/bin/git` is only a stub that opens an installer window when the developer tools
/// are missing, so it is used only when they are there. See `docs/design/HISTORY.md`.
pub fn git_path() -> Option<PathBuf> {
    static FOUND: OnceLock<PathBuf> = OnceLock::new();
    if let Some(found) = FOUND.get() {
        return Some(found.clone());
    }
    let name = if cfg!(windows) { "git.exe" } else { "git" };
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe()
        && let Some(dir) = exe.parent()
    {
        candidates.push(dir.join("../Resources/git/bin").join(name)); // macOS: inside the app bundle
        candidates.push(dir.join("git/bin").join(name)); // Windows: next to the program
    }
    let found = pick_git(&candidates, system_git)?;
    let _ = FOUND.set(found.clone()); // ignored: another thread found the same one first
    Some(found)
}

/// The first bundled copy that exists, else the computer's own (asked for only when no bundled copy exists, so a bundled build never
/// runs `xcode-select` or looks at `/usr/bin/git`).
fn pick_git(bundled: &[PathBuf], system: impl FnOnce() -> Option<PathBuf>) -> Option<PathBuf> {
    bundled.iter().find(|c| c.is_file()).cloned().or_else(system)
}

#[cfg(target_os = "macos")]
fn system_git() -> Option<PathBuf> {
    let tools_installed = Command::new("/usr/bin/xcode-select").arg("-p").stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success());
    let stub = PathBuf::from("/usr/bin/git");
    if tools_installed && stub.is_file() {
        return Some(stub);
    }
    ["/opt/homebrew/bin/git", "/usr/local/bin/git"].iter().map(PathBuf::from).find(|p| p.is_file())
}

#[cfg(all(unix, not(target_os = "macos")))]
fn system_git() -> Option<PathBuf> {
    ["/usr/bin/git", "/usr/local/bin/git"].iter().map(PathBuf::from).find(|p| p.is_file())
}

#[cfg(windows)]
fn system_git() -> Option<PathBuf> {
    [r"C:\Program Files\Git\cmd\git.exe", r"C:\Program Files (x86)\Git\cmd\git.exe"].iter().map(PathBuf::from).find(|p| p.is_file())
}

const NO_GIT: &str = "Saving a history needs a small helper program that is not on this computer yet, so no history is kept for now.";

// ---------------------------------------------------------------------------------------------------- when not to start

/// Why no history is kept for this folder, in plain words; `None` when it may have one. Judged by where the folder is, never by reading it.
pub fn skip_reason(folder: &Path) -> Option<String> {
    skip_reason_with(folder, crate::daemon::home_dir().as_deref())
}

/// [`skip_reason`] with the home folder given.
pub fn skip_reason_with(folder: &Path, home: Option<&Path>) -> Option<String> {
    let real = folder.canonicalize().unwrap_or_else(|_| folder.to_path_buf());
    let canon = |p: PathBuf| p.canonicalize().unwrap_or(p);
    let mut broad: Vec<PathBuf> = vec![PathBuf::from("/")];
    if let Some(home) = home {
        let home = canon(home.to_path_buf());
        broad.extend(["Desktop", "Documents", "Downloads"].map(|n| home.join(n)));
        if let Some(above) = home.parent() {
            broad.push(above.to_path_buf());
        }
        broad.push(home);
    }
    (real.parent().is_none() || broad.iter().any(|b| *b == real)).then(|| {
        "This folder holds too much of your computer to keep a history of everything in it. Open a project folder inside it and the history starts there.".to_owned()
    })
}

fn too_many_files() -> String {
    format!("This folder has more than {} files, so a history is not kept for it. A smaller project folder gets one.", group(MAX_FILES as u64))
}

fn too_big() -> String {
    format!("This folder holds more than {} GB, so a history is not kept for it. A smaller project folder gets one.", MAX_BYTES >> 30)
}

fn group(n: u64) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    out
}

/// What a walk over the folder found.
#[derive(Debug, Default)]
struct Scan {
    big: Vec<String>,
    nested: Vec<String>,
}

/// Counts the folder's files against the limits and notes what the history must leave out (files over [`MAX_FILE_BYTES`], nested
/// repositories). Stops as soon as a limit is passed. Links are never followed.
fn scan(folder: &Path) -> Result<Scan, String> {
    let (mut files, mut bytes) = (0usize, 0u64);
    let mut out = Scan::default();
    let mut stack = vec![(folder.to_path_buf(), String::new())];
    while let Some((dir, rel)) = stack.pop() {
        let Ok(read) = std::fs::read_dir(&dir) else { continue };
        for entry in read.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let here = if rel.is_empty() { name.clone() } else { format!("{rel}/{name}") };
            let Ok(kind) = entry.file_type() else { continue };
            if kind.is_dir() {
                if matches!(name.as_str(), HISTORY_DIR | ".git" | "node_modules") {
                    continue;
                }
                if entry.path().join(".git").exists() {
                    out.nested.push(here);
                    continue;
                }
                stack.push((entry.path(), here));
            } else {
                if name == ".git" || is_secret_name(&name) {
                    continue;
                }
                let size = if kind.is_file() { entry.metadata().map_or(0, |m| m.len()) } else { 0 };
                if size > MAX_FILE_BYTES {
                    out.big.push(here);
                    continue;
                }
                files += 1;
                bytes += size;
                if files > MAX_FILES {
                    return Err(too_many_files());
                }
                if bytes > MAX_BYTES {
                    return Err(too_big());
                }
            }
        }
    }
    Ok(out)
}

/// A line of an ignore list that matches exactly one path from the folder's top.
fn exact_pattern(path: &str, dir: bool) -> String {
    let mut out = String::from("/");
    for (i, c) in path.chars().enumerate() {
        if matches!(c, '*' | '?' | '[' | ']' | '\\') || (c == ' ' && i + 1 == path.chars().count()) {
            out.push('\\');
        }
        out.push(c);
    }
    if dir {
        out.push('/');
    }
    out
}

// ---------------------------------------------------------------------------------------------------- running git

struct Repo {
    folder: PathBuf,
    git: PathBuf,
}

struct Ran {
    ok: bool,
    code: Option<i32>,
    out: Vec<u8>,
    err: String,
}

impl Repo {
    fn at(folder: &Path) -> Result<Self, String> {
        if !folder.is_dir() {
            return Err("That folder is not there any more.".into());
        }
        let folder = crate::project_path::ordinary(folder.canonicalize().map_err(|_| "That folder could not be opened.".to_owned())?);
        let git = git_path().ok_or_else(|| NO_GIT.to_owned())?;
        Ok(Self { folder, git })
    }

    fn dir(&self) -> PathBuf {
        self.folder.join(HISTORY_DIR)
    }

    fn started(&self) -> bool {
        self.dir().join("HEAD").is_file()
    }

    fn run(&self, args: &[&str]) -> Ran {
        let mut cmd = Command::new(&self.git);
        // Our own git folder and an explicit work tree; the person's `.git`, global settings and hooks are never consulted.
        cmd.arg("--literal-pathspecs")
            .arg("--git-dir")
            .arg(self.dir())
            .arg("--work-tree")
            .arg(&self.folder)
            .args(["-c", "core.quotepath=false", "-c", "core.autocrlf=false", "-c", "core.safecrlf=false", "-c", "core.fsmonitor=false"])
            .args(["-c", "core.untrackedCache=false", "-c", "gc.auto=0", "-c", "maintenance.auto=false", "-c", "commit.gpgsign=false"])
            .args(["-c", "init.defaultBranch=main", "-c", "user.name=LiOS-Surf", "-c", "user.email=history@lios.invalid", "-c", "core.hooksPath=/dev/null"])
            .args(args)
            .current_dir(&self.folder)
            .stdin(Stdio::null())
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", if cfg!(windows) { "NUL" } else { "/dev/null" })
            .env("LC_ALL", "C")
            .env_remove("GIT_DIR")
            .env_remove("GIT_WORK_TREE")
            .env_remove("GIT_INDEX_FILE")
            .env_remove("GIT_OBJECT_DIRECTORY")
            .env_remove("GIT_ALTERNATE_OBJECT_DIRECTORIES");
        match cmd.output() {
            Ok(o) => Ran { ok: o.status.success(), code: o.status.code(), out: o.stdout, err: String::from_utf8_lossy(&o.stderr).trim().to_owned() },
            Err(e) => Ran { ok: false, code: None, out: vec![], err: e.to_string() },
        }
    }

    fn must(&self, args: &[&str]) -> Result<Vec<u8>, String> {
        let ran = self.run(args);
        if ran.ok { Ok(ran.out) } else { Err(failed(&ran.err)) }
    }

    fn text(&self, args: &[&str]) -> Result<String, String> {
        self.must(args).map(|b| String::from_utf8_lossy(&b).trim().to_owned())
    }
}

/// A failure of the storage, in words that name no tool and no path.
fn failed(detail: &str) -> String {
    let first = detail.lines().next().unwrap_or("").trim();
    let shown = crate::redact::redact(first);
    if shown.is_empty() { "The saved history could not be updated.".into() } else { format!("The saved history could not be updated ({shown}).") }
}

static LOCK: Mutex<()> = Mutex::new(());
/// The wording of the person's latest message for each folder, kept until the turn ends and its step is saved.
static PENDING: LazyLock<Mutex<HashMap<PathBuf, String>>> = LazyLock::new(Default::default);

fn key(folder: &Path) -> PathBuf {
    folder.canonicalize().unwrap_or_else(|_| folder.to_path_buf())
}

// ---------------------------------------------------------------------------------------------------- saving steps

/// Starts the history of a folder when it has none: the hidden folder, the ignore list and a first step holding the folder as it is.
fn begin_locked(repo: &Repo) -> Result<(), String> {
    if repo.started() {
        return Ok(());
    }
    if let Some(reason) = skip_reason(&repo.folder) {
        return Err(reason);
    }
    scan(&repo.folder)?;
    std::fs::create_dir_all(repo.dir()).map_err(|_| "A hidden folder for the history could not be made here.".to_owned())?;
    repo.must(&["init", "-q", "--template="])?;
    // A repository of the person's own never lists this folder as new files: it ignores everything inside itself.
    std::fs::write(repo.dir().join(".gitignore"), "*\n").map_err(|_| "The history's own folder could not be written.".to_owned())?;
    commit_all(repo, PLAIN_START, "start", true)?;
    Ok(())
}

/// Saves the folder as it is now as one step. Returns whether a step was made (nothing is saved when nothing changed, unless `allow_empty`).
fn commit_all(repo: &Repo, label: &str, kind: &str, allow_empty: bool) -> Result<bool, String> {
    let found = scan(&repo.folder)?;
    let mut ignore = String::from(IGNORE_LIST);
    for big in &found.big {
        ignore.push_str(&exact_pattern(big, false));
        ignore.push('\n');
    }
    for nested in &found.nested {
        ignore.push_str(&exact_pattern(nested, true));
        ignore.push('\n');
    }
    std::fs::create_dir_all(repo.dir().join("info")).map_err(|_| "The history's own folder could not be written.".to_owned())?;
    std::fs::write(repo.dir().join("info/exclude"), ignore).map_err(|_| "The history's own folder could not be written.".to_owned())?;
    // Anything saved earlier that the list now leaves out (a file that grew large, a nested repository) is dropped from what is saved from here on.
    let ignored = repo.must(&["ls-files", "-ci", "--exclude-standard", "-z"])?;
    let ignored: Vec<String> = ignored.split(|b| *b == 0).filter(|p| !p.is_empty()).map(|p| String::from_utf8_lossy(p).into_owned()).collect();
    for chunk in ignored.chunks(100) {
        let mut args = vec!["rm", "-q", "-r", "--cached", "--ignore-unmatch", "--"];
        args.extend(chunk.iter().map(String::as_str));
        repo.must(&args)?;
    }
    repo.must(&["add", "-A"])?;
    if !allow_empty && repo.run(&["diff", "--cached", "--quiet"]).code == Some(0) {
        return Ok(false);
    }
    let trailer = format!("{KIND_TRAILER}{kind}");
    repo.must(&["commit", "-q", "--no-verify", "--allow-empty", "-m", label, "-m", &trailer])?;
    Ok(true)
}

/// The words for a step, made from what the person asked: the first line, one space between words, secrets hidden, kept short.
pub fn label_from(message: &str) -> String {
    let hidden = crate::redact::redact(message);
    let line = hidden.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
    let words: Vec<&str> = line.split_whitespace().collect();
    let joined: String = words.join(" ").chars().filter(|c| !c.is_control()).collect();
    if joined.is_empty() {
        return PLAIN_UNNAMED.to_owned();
    }
    if joined.chars().count() <= LABEL_CHARS {
        return joined;
    }
    let cut: String = joined.chars().take(LABEL_CHARS).collect();
    // Back to the last whole word.
    let whole = cut.rsplit_once(' ').map_or(cut.as_str(), |(head, _)| head);
    format!("{}…", whole.trim_end_matches([',', ';', ':', '.']))
}

/// Starts the history for a folder if it has none. A plain reason when it cannot (see [`skip_reason`] and the limits).
pub fn begin(folder: &Path) -> Result<(), String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    begin_locked(&Repo::at(folder)?)
}

/// Called when the person sends a message and before the assistant starts: remembers the message for the step's label and saves what the
/// person changed themselves since the last step, so going back to the previous step puts those changes back too. Starts the history if needed.
pub fn before_turn(folder: &Path, message: &str) -> Result<(), String> {
    let repo = Repo::at(folder)?;
    PENDING.lock().unwrap_or_else(|e| e.into_inner()).insert(key(folder), label_from(message));
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    begin_locked(&repo)?;
    commit_all(&repo, PLAIN_YOURS, "yours", false)?;
    Ok(())
}

/// Called when an assistant turn ends, with the label [`Recorder::observe`] gave: saves one step if the folder changed. `Ok(None)` when nothing changed.
pub fn record_turn(folder: &Path, label: &str) -> Result<Option<Step>, String> {
    let repo = Repo::at(folder)?;
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    begin_locked(&repo)?;
    if !commit_all(&repo, label, "assistant", false)? {
        return Ok(None);
    }
    Ok(read_steps(&repo, 1)?.into_iter().next())
}

/// Watches the events of one chat in one folder and says when a turn that may have changed files has ended, and what to call its step.
#[derive(Debug)]
pub struct Recorder {
    folder: PathBuf,
    label: String,
    touched: bool,
}

impl Recorder {
    pub fn new(folder: &Path) -> Self {
        Self { folder: key(folder), label: PLAIN_UNNAMED.to_owned(), touched: false }
    }

    /// `Some(label)` when the turn just ended and used a tool that could change files; the caller then calls [`record_turn`] with it. The label
    /// is taken when the turn starts, so a message sent right after this turn ends cannot take it.
    pub fn observe(&mut self, event: &UiEvent) -> Option<String> {
        match event {
            UiEvent::AgentStart => {
                // A run that starts again by itself (after a pause) has no new message; it keeps the label it had.
                if let Some(label) = PENDING.lock().unwrap_or_else(|e| e.into_inner()).remove(&self.folder) {
                    self.label = label;
                }
                None
            }
            UiEvent::ToolStart { name, .. } if !LOOKING_TOOLS.contains(&name.as_str()) => {
                self.touched = true;
                None
            }
            UiEvent::Changed { .. } => {
                self.touched = true;
                None
            }
            UiEvent::AgentEnd | UiEvent::PromptResult { .. } => std::mem::take(&mut self.touched).then(|| std::mem::replace(&mut self.label, PLAIN_UNNAMED.to_owned())),
            _ => None,
        }
    }
}

// ---------------------------------------------------------------------------------------------------- reading steps

/// One file a step changed, as the screen shows it: a path inside the folder (secrets hidden) and what happened to it.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    pub path: String,
    /// `added`, `changed` or `removed`.
    pub change: String,
}

/// One saved step.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    pub id: String,
    /// Seconds since 1970.
    pub time: i64,
    pub label: String,
    /// `start` (the folder as it was), `yours` (your own changes), `assistant` or `back` (a go-back).
    pub kind: String,
    pub files: Vec<FileChange>,
    /// How many more files the step changed than are named.
    pub more_files: usize,
}

/// What the History tab shows.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HistoryView {
    /// Whether new steps are being saved for this folder.
    pub enabled: bool,
    /// Why not, in plain words.
    pub reason: Option<String>,
    /// Newest first.
    pub steps: Vec<Step>,
}

fn read_steps(repo: &Repo, limit: usize) -> Result<Vec<Step>, String> {
    if !repo.started() || repo.run(&["rev-parse", "--verify", "-q", "HEAD"]).code != Some(0) {
        return Ok(vec![]);
    }
    let count = format!("-n{limit}");
    let raw = repo.must(&["log", &count, "--no-renames", "--name-status", "-z", "--format=%x01%H%x1f%ct%x1f%s%x1f%b"])?;
    let mut steps: Vec<Step> = Vec::new();
    let mut tokens = raw.split(|b| *b == 0).map(|t| String::from_utf8_lossy(t).into_owned());
    let mut pending_status: Option<String> = None;
    while let Some(token) = tokens.next() {
        if let Some(header) = token.strip_prefix('\u{1}') {
            let mut parts = header.splitn(4, '\u{1f}');
            let (id, time, subject, body) = (parts.next().unwrap_or(""), parts.next().unwrap_or("0"), parts.next().unwrap_or(""), parts.next().unwrap_or(""));
            let kind = body.lines().find_map(|l| l.strip_prefix(KIND_TRAILER)).unwrap_or("assistant").trim().to_owned();
            steps.push(Step { id: id.to_owned(), time: time.parse().unwrap_or(0), label: subject.to_owned(), kind, files: vec![], more_files: 0 });
            pending_status = None;
            continue;
        }
        let Some(step) = steps.last_mut() else { continue };
        match pending_status.take() {
            None => {
                let status = token.trim_start_matches('\n').trim();
                if !status.is_empty() {
                    pending_status = Some(status.to_owned());
                }
            }
            Some(status) => {
                if token == HISTORY_DIR || token.starts_with(".lios-history/") {
                    continue;
                }
                if step.files.len() >= FILES_PER_STEP {
                    step.more_files += 1;
                } else {
                    let change = match status.as_str() {
                        "A" => "added",
                        "D" => "removed",
                        _ => "changed",
                    };
                    step.files.push(FileChange { path: crate::redact::redact(&token), change: change.to_owned() });
                }
            }
        }
    }
    Ok(steps)
}

/// Whether the folder is too big, looked at no more than once in a while: the tab asks every few seconds and a walk of a big folder is not free.
fn size_problem(folder: &Path) -> Option<String> {
    static SEEN: LazyLock<Mutex<HashMap<PathBuf, (std::time::Instant, Option<String>)>>> = LazyLock::new(Default::default);
    let mut seen = SEEN.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((when, answer)) = seen.get(folder)
        && when.elapsed() < std::time::Duration::from_secs(30)
    {
        return answer.clone();
    }
    let answer = scan(folder).err();
    seen.insert(folder.to_path_buf(), (std::time::Instant::now(), answer.clone()));
    answer
}

/// The steps of a folder, newest first, and whether new ones are being saved. Writes nothing.
pub fn view(folder: &Path) -> HistoryView {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let repo = match Repo::at(folder) {
        Ok(repo) => repo,
        Err(reason) => return HistoryView { enabled: false, reason: Some(reason), steps: vec![] },
    };
    let reason = skip_reason(&repo.folder).or_else(|| size_problem(&repo.folder));
    match read_steps(&repo, LISTED_STEPS) {
        Ok(steps) => HistoryView { enabled: reason.is_none(), reason, steps },
        Err(e) => HistoryView { enabled: false, reason: Some(e), steps: vec![] },
    }
}

// ---------------------------------------------------------------------------------------------------- going back

/// The most of a comparison that is handed to the window.
const COMPARED_MOST: usize = 200_000;

/// The saved commit a step's id names, only when it is one of this folder's history.
fn step_commit(repo: &Repo, step: &str) -> Result<String, String> {
    let gone = || "That step could not be found.".to_owned();
    if step.len() < 7 || step.len() > 64 || !step.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(gone());
    }
    let commit = format!("{step}^{{commit}}");
    let found = repo.run(&["rev-parse", "--verify", "-q", &commit]);
    let found = String::from_utf8_lossy(&found.out).trim().to_owned();
    let reachable = !found.is_empty() && repo.run(&["merge-base", "--is-ancestor", &found, "HEAD"]).code == Some(0);
    reachable.then_some(found).ok_or_else(gone)
}

/// How the folder differs now from how it was at a step: the changed lines, then the names of files made since and not saved yet. Secrets hidden.
/// Writes nothing; files that are never part of the history are never shown.
pub fn compare(folder: &Path, step: &str) -> Result<String, String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let repo = Repo::at(folder)?;
    if !repo.started() {
        return Err("There is no saved history for this folder yet.".into());
    }
    let target = step_commit(&repo, step)?;
    let changed = repo.must(&["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", &target, "--"])?;
    let mut text = String::from_utf8_lossy(&changed).into_owned();
    let new = repo.must(&["ls-files", "--others", "--exclude-standard", "-z"])?;
    for name in new.split(|b| *b == 0).map(String::from_utf8_lossy).filter(|n| !n.is_empty() && !n.starts_with(".lios-history/")) {
        text.push_str(&format!("+ new file: {name}\n"));
    }
    if text.len() > COMPARED_MOST {
        let mut end = COMPARED_MOST;
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        text.truncate(end);
        text.push_str("\n… more than can be shown here.");
    }
    Ok(crate::redact::redact(&text))
}

/// Puts the folder's files back as they were at a step. First saves the files as they are now as a step, so this can be undone the same way.
/// Files that are not part of the history (keys, passwords, `node_modules`) are left as they are.
pub fn go_back(folder: &Path, step: &str) -> Result<HistoryView, String> {
    {
        let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let repo = Repo::at(folder)?;
        if !repo.started() {
            return Err("There is no saved history for this folder yet.".into());
        }
        let target = step_commit(&repo, step)?;
        commit_all(&repo, PLAIN_YOURS_BEFORE_BACK, "yours", false)?;
        let head = repo.text(&["rev-parse", "HEAD"])?;
        if head == target {
            return Err("Your files are already exactly as they were at that step.".into());
        }
        let label = repo.text(&["log", "-1", "--format=%s", &target])?;
        // Files the step did not have are taken away; every file it had is put back.
        let added = repo.must(&["diff", "--name-only", "--diff-filter=A", "-z", &target, "HEAD"])?;
        // A file that is here now and could not be saved just above (grown too large, inside a repository of its own by now) has no copy to come back
        // to, so it stays as it is.
        let names = |of: &str| -> Result<Vec<String>, String> {
            let raw = repo.must(&["ls-tree", "-r", "--name-only", "-z", of])?;
            Ok(raw.split(|b| *b == 0).filter(|p| !p.is_empty()).map(|p| String::from_utf8_lossy(p).into_owned()).collect())
        };
        let saved: std::collections::HashSet<String> = names("HEAD")?.into_iter().collect();
        let (left, back): (Vec<String>, Vec<String>) = names(&target)?.into_iter().partition(|p| !saved.contains(p) && repo.folder.join(p).symlink_metadata().is_ok());
        if !back.is_empty() {
            let list = repo.dir().join("info/going-back");
            std::fs::write(&list, back.join("\0")).map_err(|_| "The history's own folder could not be written.".to_owned())?;
            let from = format!("--pathspec-from-file={}", list.display());
            let restored = repo.must(&["restore", &format!("--source={target}"), "--worktree", &from, "--pathspec-file-nul"]);
            crate::unwaited::clear_scratch(&list);
            restored?;
        }
        let mut stayed = 0;
        for path in added.split(|b| *b == 0).filter(|p| !p.is_empty()) {
            stayed += usize::from(!remove_inside(&repo.folder, &String::from_utf8_lossy(path)));
        }
        let back = match left.as_slice() {
            [] => format!("Went back to: {label}"),
            [one] => format!("Went back to: {label} (left as it is now, too large or a repository of its own: {})", crate::redact::redact(one)),
            many => format!("Went back to: {label} ({} files left as they are now: too large, or in a repository of their own)", many.len()),
        };
        let back = match stayed {
            0 => back,
            1 => format!("{back} (1 file that did not exist then could not be removed)"),
            n => format!("{back} ({n} files that did not exist then could not be removed)"),
        };
        commit_all(&repo, &back, "back", true)?;
    }
    Ok(view(folder))
}

/// Removes a file the history put there, never anything outside the folder, then any folder that is left empty. False when the file is still there.
fn remove_inside(folder: &Path, relative: &str) -> bool {
    let rel = Path::new(relative);
    if rel.is_absolute() || rel.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
        return false;
    }
    let full = folder.join(rel);
    if full.symlink_metadata().is_ok() && std::fs::remove_file(&full).is_err() {
        return false;
    }
    let mut dir = full.parent().map(Path::to_path_buf);
    while let Some(d) = dir {
        if d == folder || !d.starts_with(folder) || std::fs::remove_dir(&d).is_err() {
            break;
        }
        dir = d.parent().map(Path::to_path_buf);
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_label_is_the_first_line_in_few_words_with_secrets_hidden() {
        assert_eq!(label_from("  Add a   login page\nwith a long second line"), "Add a login page");
        assert_eq!(label_from(""), PLAIN_UNNAMED);
        assert_eq!(label_from("\n\n  \n"), PLAIN_UNNAMED);
        let long = "please ".repeat(30);
        let label = label_from(&long);
        assert!(label.chars().count() <= LABEL_CHARS + 1 && label.ends_with('…'), "{label}");
        let key = "sk-abcdefghijklmnopqrstuvwxyz123456";
        assert!(!label_from(&format!("use {key} to call the api")).contains(key));
    }

    #[test]
    fn the_bundled_git_wins_over_the_computers_own() {
        let dir = std::env::temp_dir().join(format!("lios-pick-git-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let (first, second, missing) = (dir.join("first-git"), dir.join("second-git"), dir.join("not-there"));
        std::fs::write(&first, "").unwrap();
        std::fs::write(&second, "").unwrap();
        let own = || Some(PathBuf::from("/the/computers/git"));
        // With a bundled copy the computer's own is never even asked for.
        assert_eq!(pick_git(&[missing.clone(), first.clone(), second.clone()], || panic!("system git consulted")), Some(first.clone()));
        assert_eq!(pick_git(&[missing.clone(), second.clone()], || panic!("system git consulted")), Some(second));
        // Without one (a folder is not a program), the computer's own, and with neither, none.
        assert_eq!(pick_git(&[missing.clone(), dir.clone()], own), Some(PathBuf::from("/the/computers/git")));
        assert_eq!(pick_git(&[], || None), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn exact_patterns_match_one_path_only() {
        assert_eq!(exact_pattern("a/b*c.bin", false), "/a/b\\*c.bin");
        assert_eq!(exact_pattern("vendor/lib", true), "/vendor/lib/");
        assert_eq!(exact_pattern("#odd", false), "/#odd");
    }

    #[test]
    fn broad_folders_are_skipped_and_a_project_folder_inside_them_is_not() {
        let home = std::env::temp_dir().join(format!("lios-hist-home-{}", std::process::id()));
        let project = home.join("Desktop/shop");
        std::fs::create_dir_all(&project).unwrap();
        for broad in [home.clone(), home.join("Desktop"), home.parent().unwrap().to_path_buf(), PathBuf::from("/")] {
            if broad == home.join("Desktop") {
                std::fs::create_dir_all(&broad).unwrap();
            }
            assert!(skip_reason_with(&broad, Some(&home)).is_some(), "{}", broad.display());
        }
        assert!(skip_reason_with(&project, Some(&home)).is_none());
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn a_version_is_compared_with_the_files_as_they_are_now_and_key_files_never_show() {
        let folder = std::env::temp_dir().join(format!("lios-hist-compare-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("notes.txt"), "first line\n").unwrap();
        begin(&folder).unwrap();
        let start = view(&folder).steps[0].id.clone();
        assert_eq!(compare(&folder, &start).unwrap(), "");
        std::fs::write(folder.join("notes.txt"), "second line\n").unwrap();
        std::fs::write(folder.join("new.txt"), "x").unwrap();
        std::fs::write(folder.join(".env"), "TOKEN=abc\n").unwrap();
        let text = compare(&folder, &start).unwrap();
        assert!(text.contains("-first line") && text.contains("+second line") && text.contains("new.txt"), "{text}");
        assert!(!text.contains(".env") && !text.contains("TOKEN"), "{text}");
        assert!(compare(&folder, "0123456789abcdef").is_err());
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn numbers_are_grouped_in_the_reason() {
        assert_eq!(group(20_000), "20,000");
        assert_eq!(group(999), "999");
        assert_eq!(group(1_234_567), "1,234,567");
    }
}
