//! One throwaway home folder per test process. The engine keeps its caches, logs, sqlite files and its per-user helper daemon in
//! `~/.lios-surf` (a folder NAME under the person's home), so a test that starts the real engine would otherwise write into the real
//! one. The first call makes a short-named home, points `HOME` (and `USERPROFILE`) at it for this process and every engine it starts,
//! and removes it when the process ends, stopping the helper daemon the engine left running there first. Share one per process: a
//! home of its own per engine made each engine cold-start its own daemon and take 15 s to stop.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

static HOME: OnceLock<PathBuf> = OnceLock::new();

/// The throwaway home of this process, created on first use. Safe to call from every test.
pub fn isolate_home() -> &'static Path {
    HOME.get_or_init(|| {
        // Short and under /tmp: the daemon's socket lives below it and a unix socket path may not pass about 100 bytes.
        let base = if cfg!(unix) { PathBuf::from("/tmp") } else { std::env::temp_dir() };
        let home = base.join(format!("lh-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(&home).expect("a throwaway home");
        seed_embedding_cache(&home);
        seed_browser(&home);
        // SAFETY: runs once, before the first engine of this process is started; the tests run on one thread (RUST_TEST_THREADS=1).
        unsafe {
            std::env::set_var("HOME", &home);
            std::env::set_var("USERPROFILE", &home);
        }
        #[cfg(unix)]
        unsafe {
            libc::atexit(clean_up);
        }
        home
    })
}

/// The engine's memory feature downloads and installs a local embedding model and runtime (about 440 MB) into `~/.lios-surf/cache` the first time it
/// runs; in a cold home the first engine then needs over 30 s to stop. The real home's copy is cloned in (read only on the real side; a clone on a
/// filesystem that supports it, so no disk and no time), so every test engine behaves as on a machine that has run before. Nothing is written back.
fn seed_embedding_cache(home: &Path) {
    let Some(real) = std::env::var_os("HOME").map(PathBuf::from) else { return };
    let from = real.join(".lios-surf/cache");
    let to = home.join(".lios-surf/cache");
    if !from.is_dir() || std::fs::create_dir_all(&to).is_err() {
        return;
    }
    for name in ["fastembed", "fastembed-runtime"] {
        let src = from.join(name);
        if src.is_dir() {
            let flag = if cfg!(target_os = "macos") { "-cR" } else { "-R" };
            let _ = std::process::Command::new("cp").arg(flag).arg(&src).arg(&to).status();
        }
    }
}

/// The engine's own browser (454 MB) is fetched into `~/.o2/lib` at its first use: over a minute on an ordinary connection, for every test process.
/// This home links to the real home's copy. A link, not a clone: macOS checks a new copy of an app at its first start, which took over 30 s here. The
/// engine only runs what is behind the link; a newer version would be put beside it in this home.
#[cfg(unix)]
fn seed_browser(home: &Path) {
    let Some(newest) = std::env::var_os("HOME").and_then(|h| Path::new(&h).join(".o2/lib/abkit").canonicalize().ok()) else { return };
    if std::fs::create_dir_all(home.join(".o2/lib/abkit-versions")).is_ok() {
        let _ = std::os::unix::fs::symlink(newest, home.join(".o2/lib/abkit"));
    }
}

#[cfg(not(unix))]
fn seed_browser(_home: &Path) {}

/// The pid of the engine's helper daemon serving the throwaway home: the process holding its lock file open (the `launch.claim` file only names the
/// engine that last started a daemon, which is usually gone).
pub fn daemon_pid(home: &Path) -> Option<u32> {
    // lsof matches the real path, not a symlinked one (/tmp is /private/tmp).
    let lock = home.join(".lios-surf/run/daemon/daemon.lock").canonicalize().ok()?;
    let out = std::process::Command::new("lsof").arg("-t").arg(lock).output().ok()?;
    String::from_utf8_lossy(&out.stdout).lines().filter_map(|l| l.trim().parse::<u32>().ok()).find(|pid| *pid > 1)
}

#[cfg(unix)]
extern "C" fn clean_up() {
    let Some(home) = HOME.get() else { return };
    // Only a path this module made: never anything else.
    if !home.starts_with("/tmp") || !home.file_name().is_some_and(|n| n.to_string_lossy().starts_with("lh-")) {
        return;
    }
    if let Some(pid) = daemon_pid(home) {
        let pid = pid as libc::pid_t;
        // Stop it as the engine itself would (it exits when asked), then insist if it is still there after a few seconds.
        unsafe { libc::kill(pid, libc::SIGTERM) };
        for _ in 0..50 {
            if unsafe { libc::kill(pid, 0) } != 0 {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        if unsafe { libc::kill(pid, 0) } == 0 {
            unsafe { libc::kill(pid, libc::SIGKILL) };
        }
    }
    let _ = std::fs::remove_dir_all(home);
}
