//! A program as a child of its own process group. From LiOS-Surf, crates/lios-engine/src/launch.rs (`new_command`, `ChildGuard`, `StderrTail`): there its own
//! ones are used and this file goes.

use std::{
    ffi::OsString,
    io::{self, Read},
    path::Path,
    process::{Child, ChildStderr, ChildStdin, ChildStdout, Command, ExitStatus, Stdio},
    sync::{Arc, Mutex, PoisonError},
    thread,
    time::{Duration, Instant},
};

const STDERR_TAIL_BYTES: usize = 64 * 1024;

pub fn new_command(binary: &Path, args: &[OsString], cwd: &Path, env: Vec<(OsString, OsString)>) -> Command {
    let mut command = Command::new(binary);
    command.args(args).env_clear().envs(env).current_dir(cwd);
    command
}

/// Dropping it while the program still runs kills its whole group.
pub struct ChildGuard {
    child: Child,
}

impl ChildGuard {
    pub fn spawn(mut command: Command) -> io::Result<(Self, ChildStdin, ChildStdout, ChildStderr)> {
        command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        #[cfg(unix)]
        std::os::unix::process::CommandExt::process_group(&mut command, 0);
        let mut child = command.spawn()?;
        let (Some(stdin), Some(stdout), Some(stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else {
            let _ = child.kill();
            let _ = child.wait();
            return Err(io::Error::other("the pipes were not created"));
        };
        Ok((Self { child }, stdin, stdout, stderr))
    }

    pub fn pid(&self) -> u32 {
        self.child.id()
    }

    pub fn exited(&mut self) -> Option<ExitStatus> {
        self.child.try_wait().ok().flatten()
    }

    /// Its status, if it ends by itself in this time.
    pub fn wait_for_exit(&mut self, grace: Duration) -> Option<ExitStatus> {
        let end = Instant::now() + grace;
        loop {
            match self.exited() {
                Some(status) => return Some(status),
                None if Instant::now() < end => thread::sleep(Duration::from_millis(10)),
                None => return None,
            }
        }
    }

    /// Asks the whole group to end, gives it a moment, then ends it.
    pub fn terminate(&mut self) -> Option<ExitStatus> {
        if let Some(status) = self.exited() {
            return Some(status);
        }
        self.signal_group(false);
        if let Some(status) = self.wait_for_exit(Duration::from_secs(2)) {
            return Some(status);
        }
        self.signal_group(true);
        let _ = self.child.kill();
        self.wait_for_exit(Duration::from_secs(5))
    }

    fn signal_group(&mut self, kill: bool) {
        #[cfg(unix)]
        // SAFETY: the child leads its own group and has not been waited for, so the number is still its own.
        unsafe {
            libc::kill(-(self.child.id() as i32), if kill { libc::SIGKILL } else { libc::SIGTERM });
        }
        #[cfg(not(unix))]
        {
            let _ = kill;
            let _ = self.child.kill();
        }
    }
}

impl Drop for ChildGuard {
    fn drop(&mut self) {
        if matches!(self.child.try_wait(), Ok(None)) {
            self.signal_group(true);
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}

/// The last of what it wrote to stderr, for a report. The pipe is always emptied.
#[derive(Clone, Default)]
pub struct StderrTail(Arc<Mutex<Vec<u8>>>);

impl StderrTail {
    pub fn drain(mut stderr: impl Read + Send + 'static) -> Self {
        let tail = Self::default();
        let sink = tail.clone();
        thread::spawn(move || {
            let mut chunk = [0u8; 8192];
            while let Ok(read @ 1..) = stderr.read(&mut chunk) {
                let mut all = sink.0.lock().unwrap_or_else(PoisonError::into_inner);
                all.extend_from_slice(&chunk[..read]);
                let excess = all.len().saturating_sub(STDERR_TAIL_BYTES);
                all.drain(..excess);
            }
        });
        tail
    }

    pub fn text(&self) -> String {
        without_keys(&String::from_utf8_lossy(&self.0.lock().unwrap_or_else(PoisonError::into_inner)))
    }
}

/// The helper writes no key there. If it ever did: anything that looks like one goes (in LiOS-Surf, `redact` does this too).
fn without_keys(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for piece in text.split_inclusive(|c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '_')) {
        let end = piece.trim_end_matches(|c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '_')).len();
        out.push_str(if end >= 40 { "…" } else { &piece[..end] });
        out.push_str(&piece[end..]);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_looks_like_a_key_is_not_in_a_report() {
        let key = "aB3-_".repeat(9);
        assert_eq!(without_keys(&format!("helper crashed: RangeError\n at f (/x/helper.js:1:2) \"{key}\" ü")), "helper crashed: RangeError\n at f (/x/helper.js:1:2) \"…\" ü");
        assert_eq!(without_keys(&key), "…");
    }
}
