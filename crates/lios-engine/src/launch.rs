//! Process ownership: spawning the engine, answering dialogs that arrive before `ready`, draining stderr, and
//! guaranteeing a child never outlives an owner that dropped it.
//!
//! This is process hygiene, not containment. Detached jobs and resource isolation are separate, later work.

use std::{
    io::{self, Read, Write},
    process::{Child, ChildStdin, ChildStdout, Command, ExitStatus, Stdio},
    sync::{Arc, Mutex, MutexGuard, OnceLock, atomic::{AtomicBool, Ordering}},
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

use serde_json::{Value, json};

const STDERR_TAIL_BYTES: usize = 64 * 1024;
/// A line longer than this before `ready` is no longer scanned. The transport rejects such a frame anyway.
const PRE_READY_SCAN_LIMIT: usize = 4 * 1024 * 1024;

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// The engine's stdin, shareable so a host-side responder and the SDK writer can both reach it, and closable on demand.
#[derive(Clone)]
pub(crate) struct SharedStdin(Arc<Mutex<Option<ChildStdin>>>, Arc<OnceLock<Broken>>);

/// Called when the engine takes no more input although nobody here has closed it.
type Broken = Box<dyn Fn(&io::Error) + Send + Sync>;

impl SharedStdin {
    fn new(stdin: ChildStdin) -> Self {
        Self(Arc::new(Mutex::new(Some(stdin))), Arc::default())
    }

    /// The first one stays.
    pub(crate) fn when_broken(&self, tell: impl Fn(&io::Error) + Send + Sync + 'static) {
        let _ = self.1.set(Box::new(tell)); // ignored: as promised above
    }

    fn heed<T>(&self, done: io::Result<T>) -> io::Result<T> {
        if let (Err(e), Some(tell)) = (&done, self.1.get())
            && e.kind() != io::ErrorKind::Interrupted
        {
            tell(e);
        }
        done
    }

    /// Closes the pipe. The engine observes EOF once every clone is closed or dropped.
    pub(crate) fn close(&self) {
        lock(&self.0).take();
    }

    /// [`Self::close`] unless somebody is still writing after `time`: an engine that reads no more keeps the writer, and with it the lock, for ever.
    pub(crate) fn close_within(&self, time: Duration) -> bool {
        let began = Instant::now();
        loop {
            match self.0.try_lock() {
                Ok(mut pipe) => {
                    pipe.take();
                    return true;
                }
                Err(std::sync::TryLockError::Poisoned(pipe)) => {
                    pipe.into_inner().take();
                    return true;
                }
                Err(std::sync::TryLockError::WouldBlock) if began.elapsed() < time => thread::sleep(Duration::from_millis(10)),
                Err(std::sync::TryLockError::WouldBlock) => return false,
            }
        }
    }
}

impl Write for SharedStdin {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        let Some(done) = lock(&self.0).as_mut().map(|stdin| stdin.write(buf)) else { return Err(io::ErrorKind::BrokenPipe.into()) };
        self.heed(done)
    }

    fn flush(&mut self) -> io::Result<()> {
        let done = lock(&self.0).as_mut().map_or(Ok(()), |stdin| stdin.flush());
        self.heed(done)
    }
}

/// A dialog the engine opened before it was ready, which the host cancelled because nobody can answer it yet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RefusedDialog {
    pub method: String,
    pub id: String,
}

const BLOCKING_METHODS: [&str; 6] = ["select", "confirm", "input", "editor", "ask", "form"];

/// True when the request waits for a reply, so ignoring it can hang the engine.
pub(crate) fn blocking_method(method: &str) -> bool {
    BLOCKING_METHODS.contains(&method)
}

pub(crate) fn cancel_frame(id: &str) -> String {
    let mut line =
        json!({"type": "extension_ui_response", "id": id, "cancelled": true}).to_string();
    line.push('\n');
    line
}

/// Wraps the engine's stdout. Until `ready` appears the SDK cannot answer anything, so a blocking dialog in that
/// window would stall startup until the ready timeout. The tee cancels it directly and stops watching at `ready`.
pub(crate) struct StartupTee {
    inner: ChildStdout,
    stdin: Option<SharedStdin>,
    partial: Vec<u8>,
    refused: Arc<Mutex<Vec<RefusedDialog>>>,
}

impl StartupTee {
    pub(crate) fn new(
        inner: ChildStdout,
        stdin: SharedStdin,
        refused: Arc<Mutex<Vec<RefusedDialog>>>,
    ) -> Self {
        Self {
            inner,
            stdin: Some(stdin),
            partial: Vec::new(),
            refused,
        }
    }

    fn scan(&mut self, bytes: &[u8]) {
        self.partial.extend_from_slice(bytes);
        while let Some(end) = self.partial.iter().position(|&byte| byte == b'\n') {
            let line: Vec<u8> = self.partial.drain(..=end).collect();
            self.inspect(&line);
            if self.stdin.is_none() {
                self.partial = Vec::new();
                return;
            }
        }
        if self.partial.len() > PRE_READY_SCAN_LIMIT {
            self.stdin = None;
            self.partial = Vec::new();
        }
    }

    fn inspect(&mut self, line: &[u8]) {
        let Ok(frame) = serde_json::from_slice::<Value>(line) else {
            return;
        };
        match frame.get("type").and_then(Value::as_str) {
            Some("ready") => self.stdin = None,
            Some("extension_ui_request") => {
                let (Some(method), Some(id)) = (
                    frame.get("method").and_then(Value::as_str),
                    frame.get("id").and_then(Value::as_str),
                ) else {
                    return;
                };
                if !blocking_method(method) {
                    return;
                }
                if let Some(stdin) = self.stdin.as_mut() {
                    // ignored: an engine that takes no more input has ended, and the start reports that
                    let _ = stdin
                        .write_all(cancel_frame(id).as_bytes())
                        .and_then(|()| stdin.flush());
                }
                lock(&self.refused).push(RefusedDialog {
                    method: method.to_owned(),
                    id: id.to_owned(),
                });
            }
            _ => {}
        }
    }
}

impl Read for StartupTee {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let read = self.inner.read(buf)?;
        if read > 0 && self.stdin.is_some() {
            self.scan(&buf[..read]);
        }
        Ok(read)
    }
}

/// Keeps the last bytes of stderr for diagnostics while always draining the pipe.
pub(crate) struct StderrTail {
    bytes: Arc<Mutex<Vec<u8>>>,
    thread: Option<JoinHandle<()>>,
}

impl StderrTail {
    pub(crate) fn drain(mut stderr: impl Read + Send + 'static) -> Self {
        let bytes = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&bytes);
        let thread = thread::spawn(move || {
            let mut chunk = [0u8; 8192];
            loop {
                match stderr.read(&mut chunk) {
                    Ok(0) | Err(_) => break,
                    Ok(read) => {
                        let mut tail = lock(&sink);
                        tail.extend_from_slice(&chunk[..read]);
                        if tail.len() > STDERR_TAIL_BYTES {
                            let excess = tail.len() - STDERR_TAIL_BYTES;
                            tail.drain(..excess);
                        }
                    }
                }
            }
        });
        Self {
            bytes,
            thread: Some(thread),
        }
    }

    pub(crate) fn text(&self) -> String {
        crate::redact::redact(&String::from_utf8_lossy(&lock(&self.bytes)))
    }

    /// Waits for the end of what the engine wrote, until `deadline` (see [`finish_by`]).
    pub(crate) fn join(&mut self, deadline: Instant) {
        finish_by(&mut self.thread, deadline);
    }
}

/// How long the last output of an engine that has exited may take to be read.
pub(crate) const LAST_OUTPUT: Duration = Duration::from_secs(1);

/// Waits for a thread that reads the engine's output, until `deadline`. A program the engine started can keep the pipe open long after the engine
/// is gone; the thread is then left to end with it. False when it was left.
pub(crate) fn finish_by(thread: &mut Option<JoinHandle<()>>, deadline: Instant) -> bool {
    let Some(thread) = thread.take() else { return true };
    while !thread.is_finished() {
        if Instant::now() >= deadline {
            return false;
        }
        thread::sleep(Duration::from_millis(5));
    }
    let _ = thread.join(); // ignored: it has ended, and a panic has written its own words
    true
}

/// Ends an engine that is still starting when nobody wants it any more. Dropping this (the engine is ready, or failed) ends the watch, before the child is reaped.
pub(crate) struct StartWatch {
    over: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl StartWatch {
    pub(crate) fn new(pid: u32, cancelled: Arc<AtomicBool>) -> Self {
        let over = Arc::new(AtomicBool::new(false));
        let ended = Arc::clone(&over);
        let thread = thread::spawn(move || {
            while !ended.load(Ordering::SeqCst) {
                if cancelled.load(Ordering::SeqCst) {
                    signal_group(pid, Signal::Kill);
                    return;
                }
                thread::sleep(Duration::from_millis(10));
            }
        });
        Self { over, thread: Some(thread) }
    }
}

impl Drop for StartWatch {
    fn drop(&mut self) {
        self.over.store(true, Ordering::SeqCst);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join(); // ignored: it has ended, and a panic has written its own words
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Signal {
    /// It may still tidy up.
    End,
    Kill,
}

/// The child leads its own group, so a negative pid reaches the whole group.
#[cfg(unix)]
pub(crate) fn signal_group(pid: u32, signal: Signal) {
    unsafe { libc::kill(-(pid as i32), if signal == Signal::Kill { libc::SIGKILL } else { libc::SIGTERM }) };
}

/// Windows has no gentle way for a program without a window.
#[cfg(not(unix))]
pub(crate) fn signal_group(pid: u32, _: Signal) {
    // ignored: it only fails when the program has already gone
    let _ = Command::new("taskkill").args(["/F", "/T", "/PID", &pid.to_string()]).stdout(Stdio::null()).stderr(Stdio::null()).status();
}

/// Whether our child has ended, also while nobody has reaped it (its owner still wants its exit status, so that is left alone).
#[cfg(unix)]
pub(crate) fn has_ended(pid: u32) -> bool {
    let mut info: libc::siginfo_t = unsafe { std::mem::zeroed() };
    let asked = unsafe { libc::waitid(libc::P_PID, pid as libc::id_t, &mut info, libc::WEXITED | libc::WNOHANG | libc::WNOWAIT) };
    asked != 0 || unsafe { info.si_pid() } != 0
}

#[cfg(not(unix))]
pub(crate) fn has_ended(pid: u32) -> bool {
    Command::new("tasklist").args(["/FI", &format!("PID eq {pid}"), "/NH", "/FO", "CSV"]).output().is_ok_and(|o| !String::from_utf8_lossy(&o.stdout).contains(&format!("\"{pid}\"")))
}

/// Owns the child. Dropping it while the engine still runs kills the engine's process group.
pub(crate) struct ChildGuard {
    child: Child,
    /// What opens the way to the person's own endpoint; it ends with the engine.
    pub(crate) pass: Option<crate::key_wall::Pass>,
    pub(crate) watcher: Arc<crate::watcher::Watcher>,
}

impl ChildGuard {
    pub(crate) fn spawn(
        mut command: Command,
    ) -> io::Result<(Self, ChildStdin, ChildStdout, impl Read + Send + 'static)> {
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(unix)]
        std::os::unix::process::CommandExt::process_group(&mut command, 0);
        let mut child = command.spawn()?;
        let (Some(stdin), Some(stdout), Some(stderr)) =
            (child.stdin.take(), child.stdout.take(), child.stderr.take())
        else {
            crate::unwaited::end_child(&mut child);
            return Err(io::Error::other("engine pipes were not created"));
        };
        let watcher = crate::watcher::Watcher::beside(child.id());
        Ok((Self { child, pass: None, watcher }, stdin, stdout, stderr))
    }

    pub(crate) fn pid(&self) -> u32 {
        self.child.id()
    }

    /// Waits for the engine to exit on its own until `grace`. Returns its status, if it did.
    pub(crate) fn wait_for_exit(&mut self, grace: Duration) -> Option<ExitStatus> {
        self.wait_for_exit_while(&|waited| waited < grace)
    }

    /// Waits for the exit as long as `keep_waiting` says so; it is told how long the wait has been.
    pub(crate) fn wait_for_exit_while(&mut self, keep_waiting: &dyn Fn(Duration) -> bool) -> Option<ExitStatus> {
        let began = Instant::now();
        loop {
            // Before it is reaped: only until then its group's number is its own.
            if self.fell() {
                signal_group(self.child.id(), Signal::Kill);
            }
            match self.child.try_wait() {
                Ok(Some(status)) => return Some(status),
                Ok(None) if keep_waiting(began.elapsed()) => thread::sleep(Duration::from_millis(10)),
                Ok(None) | Err(_) => return None,
            }
        }
    }

    /// Escalates: terminate the process group, give it a moment, then kill it. Returns the final status.
    pub(crate) fn terminate(&mut self) -> Option<ExitStatus> {
        self.watcher.end_what_runs();
        signal_group(self.child.id(), Signal::End);
        self.end_group_after_the_hint();
        self.wait_for_exit(Duration::from_secs(5))
    }

    /// It ended by itself, and not in good order: what it started is an orphan then. After a clean end its background commands go on, as they always did.
    pub(crate) fn fell(&self) -> bool {
        #[cfg(unix)]
        {
            let mut info: libc::siginfo_t = unsafe { std::mem::zeroed() };
            let asked = unsafe { libc::waitid(libc::P_PID, self.child.id() as libc::id_t, &mut info, libc::WEXITED | libc::WNOHANG | libc::WNOWAIT) };
            asked == 0 && unsafe { info.si_pid() } != 0 && (info.si_code != libc::CLD_EXITED || unsafe { info.si_status() } != 0)
        }
        #[cfg(not(unix))]
        false
    }

    /// Whatever is left of the group is ended by force: a program the engine started may live on when the engine itself took the hint. The engine is not
    /// reaped before, so its number still is its own.
    pub(crate) fn end_group_after_the_hint(&mut self) {
        let began = Instant::now();
        while !has_ended(self.child.id()) && began.elapsed() < crate::last_resort::TAKES_THE_HINT {
            thread::sleep(Duration::from_millis(10));
        }
        signal_group(self.child.id(), Signal::Kill);
        let _ = self.child.kill(); // ignored: the caller waits and sees whether it has gone
    }
}

impl Drop for ChildGuard {
    fn drop(&mut self) {
        if matches!(self.child.try_wait(), Ok(None)) {
            self.watcher.end_what_runs();
            signal_group(self.child.id(), Signal::Kill);
            crate::unwaited::end_child(&mut self.child);
        }
        self.watcher.dismiss();
    }
}

pub(crate) fn exit_code(status: Option<ExitStatus>) -> Option<i32> {
    status.and_then(|status| status.code())
}

pub(crate) fn new_command(
    binary: &std::path::Path,
    args: &[String],
    cwd: &std::path::Path,
    env: Vec<(std::ffi::OsString, std::ffi::OsString)>,
) -> Command {
    let mut command = Command::new(binary);
    command.args(args).env_clear().envs(env).current_dir(cwd);
    command
}

pub(crate) fn new_refused_log() -> Arc<Mutex<Vec<RefusedDialog>>> {
    Arc::new(Mutex::new(Vec::new()))
}

pub(crate) fn shared_stdin(stdin: ChildStdin) -> SharedStdin {
    SharedStdin::new(stdin)
}

pub(crate) fn drain_refused(log: &Arc<Mutex<Vec<RefusedDialog>>>) -> Vec<RefusedDialog> {
    std::mem::take(&mut *lock(log))
}

#[cfg(test)]
mod redaction_tests {
    use super::*;

    #[test]
    fn what_the_engine_last_said_is_shown_without_its_secrets_or_the_home_folder() {
        let said = "starting\nAuthorization: Bearer lios_pi_TESTONLYnotarealtoken0123456789abcdef\nconfig at /Users/someone/.lios/x failed\n";
        let mut tail = StderrTail::drain(std::io::Cursor::new(said.as_bytes().to_vec()));
        tail.join(Instant::now() + LAST_OUTPUT);
        let shown = tail.text();
        assert!(!shown.contains("lios_pi_") && !shown.contains("Users/someone"), "{shown}");
        assert!(shown.starts_with("starting") && shown.contains("failed"), "{shown}");
    }
}
