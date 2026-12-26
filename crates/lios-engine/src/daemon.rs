//! The engine's per-user helper process (`__omp_worker_daemon`), which lives in the home folder's `.lios-surf` and outlives the engines that start it. It
//! keeps the claims on chat ids ("session leases"). An engine that is killed while a model request is in flight can leave its claim behind in the
//! daemon, and then the same chat refuses to open ("Session id ... is already in use") until the daemon is gone. It serves every chat, and a server the AI was
//! asked to keep running lives under it: it is ended only when nothing of another chat hangs on it ([`to_end`]). The next engine starts a new one.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// Where the daemon records its pid, inside the home folder it serves.
pub fn claim_file(home: &Path) -> PathBuf {
    home.join(crate::profile::BASE_DIR_NAME).join("run/daemon/launch.claim")
}

/// The file the running daemon keeps open (and locked) for as long as it lives.
pub fn lock_file(home: &Path) -> PathBuf {
    home.join(crate::profile::BASE_DIR_NAME).join("run/daemon/daemon.lock")
}

/// Pids in the output of `lsof -t`: one number per line, nothing else counts.
pub fn pids_of(lsof_output: &str) -> Vec<u32> {
    lsof_output.lines().filter_map(|l| l.trim().parse::<u32>().ok()).filter(|pid| *pid > 1).collect()
}

/// The daemon serving this home: the process that holds its lock file open. (The claim file only names the engine that last started one, which may be
/// long gone, so it is not used.)
#[cfg(unix)]
pub fn running_pid(home: &Path) -> Option<u32> {
    // lsof matches the real path, not a symlinked one (/tmp, /var).
    let lock = lock_file(home).canonicalize().ok()?;
    let out = std::process::Command::new("lsof").arg("-t").arg(&lock).output().ok()?;
    pids_of(&String::from_utf8_lossy(&out.stdout)).into_iter().find(|pid| command_of(*pid).is_some_and(|c| is_daemon_command(&c)))
}

/// Whether a process command line is the engine's helper daemon.
pub fn is_daemon_command(command: &str) -> bool {
    command.split_whitespace().any(|word| word == "__omp_worker_daemon")
}

#[cfg(unix)]
fn command_of(pid: u32) -> Option<String> {
    let out = std::process::Command::new("ps").args(["-p", &pid.to_string(), "-o", "command="]).output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_owned()).filter(|c| !c.is_empty())
}

/// Ends the helper daemon of `home` so that a chat it keeps for a dead engine is free again (TERM, then KILL after a few seconds). Not while something of another
/// chat hangs on it; `opener` is the engine that is opening the chat. Returns whether one was ended.
#[cfg(unix)]
pub fn end_stale_daemon(home: &Path, opener: u32) -> bool {
    let Some(pid) = let_go(home, Some(opener)) else { return false };
    let alive = || unsafe { libc::kill(pid as libc::pid_t, 0) == 0 };
    let until = Instant::now() + Duration::from_secs(3);
    while alive() && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(50));
    }
    if alive() {
        unsafe { libc::kill(pid as libc::pid_t, libc::SIGKILL) };
        std::thread::sleep(Duration::from_millis(200));
    }
    true
}

#[cfg(not(unix))]
pub fn end_stale_daemon(_home: &Path, _opener: u32) -> bool {
    false
}

/// The programs to end with the daemon, or none when it has to stay: something the AI was asked to keep running (a server) lives under it, or an engine of this app
/// other than `opener` runs. `rows`: pid, parent, command of every program.
fn to_end(rows: &[(u32, u32, String)], daemon: u32, opener: Option<u32>) -> Option<Vec<u32>> {
    let program = |command: &str| command.split(" __omp_worker_").next().and_then(|c| c.split(" --mode ").next()).map(|p| Path::new(p).file_name().map(|n| n.to_owned()));
    let own = program(&rows.iter().find(|r| r.0 == daemon)?.2);
    let (mut family, mut next) = (vec![daemon], 0);
    while next < family.len() {
        let parent = family[next];
        for (pid, _, command) in rows.iter().filter(|r| r.1 == parent && r.0 != r.1) {
            if !command.split_whitespace().any(|word| word == "__omp_worker_mnemopi_embed") {
                return None;
            }
            family.push(*pid);
        }
        next += 1;
    }
    let another = rows.iter().any(|(pid, _, command)| !family.contains(pid) && opener != Some(*pid) && command.contains(" --mode ") && program(command) == own);
    (!another).then_some(family)
}

/// The app is closing and its engines have gone: the helper daemon goes too, it would stay for many minutes. It is asked, not waited for.
#[cfg(unix)]
pub fn let_daemon_go(home: &Path) -> bool {
    let_go(home, None).is_some()
}

/// Every program: pid, parent, command.
#[cfg(unix)]
fn programs() -> Vec<(u32, u32, String)> {
    let out = std::process::Command::new("ps").args(["-Awwo", "pid=,ppid=,command="]).output().map(|o| o.stdout).unwrap_or_default();
    String::from_utf8_lossy(&out)
        .lines()
        .filter_map(|line| {
            let (pid, rest) = line.trim_start().split_once(' ')?;
            let (parent, command) = rest.trim_start().split_once(' ')?;
            Some((pid.parse().ok()?, parent.parse().ok()?, command.trim().to_owned()))
        })
        .collect()
}

/// Whether the daemon runs and something of another chat hangs on it.
#[cfg(unix)]
pub fn is_needed(home: &Path, opener: u32) -> bool {
    running_pid(home).is_some_and(|daemon| to_end(&programs(), daemon, Some(opener)).is_none())
}

#[cfg(not(unix))]
pub fn is_needed(_home: &Path, _opener: u32) -> bool {
    false
}

/// Asks the daemon and what is only its own to end, when nothing else hangs on it. Returns its number then.
#[cfg(unix)]
fn let_go(home: &Path, opener: Option<u32>) -> Option<u32> {
    let daemon = running_pid(home)?;
    let family = to_end(&programs(), daemon, opener)?;
    // The same again right before: a number may have been given anew, and a server may have been started under it.
    if to_end(&programs(), daemon, opener).as_ref() != Some(&family) {
        return None;
    }
    for pid in family {
        unsafe { libc::kill(pid as libc::pid_t, libc::SIGTERM) };
    }
    Some(daemon)
}

#[cfg(not(unix))]
pub fn let_daemon_go(_home: &Path) -> bool {
    false
}

/// The home folder the engine's `.lios-surf` is under (the engine inherits it from this process).
pub fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from).filter(|h| h.as_os_str().len() > 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_daemon_stays_for_a_server_that_was_asked_for_and_for_another_engine() {
        let rows = |more: &[(u32, u32, &str)]| -> Vec<(u32, u32, String)> {
            [(1, 0, "/sbin/launchd"), (10, 1, "/A B/lios-core __omp_worker_daemon"), (90, 1, "/x/omp --mode rpc-ui")].iter().chain(more).map(|(a, b, c)| (*a, *b, (*c).to_owned())).collect()
        };
        assert_eq!(to_end(&rows(&[]), 10, None), Some(vec![10]), "an omp of the person's own is not ours");
        assert_eq!(to_end(&rows(&[(11, 10, "/A B/lios-core __omp_worker_mnemopi_embed")]), 10, None), Some(vec![10, 11]));
        assert_eq!(to_end(&rows(&[(11, 10, "/A B/lios-core __omp_worker_shell_process --source x -- python3 -m http.server")]), 10, None), None);
        assert_eq!(to_end(&rows(&[(11, 10, "/A B/lios-core __omp_worker_mnemopi_embed"), (12, 11, "sh")]), 10, None), None);
        assert_eq!(to_end(&rows(&[(20, 2, "/A B/lios-core --mode rpc-ui")]), 10, None), None);
        let opening = [(20, 2, "/A B/lios-core --mode rpc-ui")];
        assert_eq!(to_end(&rows(&opening), 10, Some(20)), Some(vec![10]), "the engine that opens the chat is no other one");
        assert_eq!(to_end(&rows(&[opening[0], (21, 2, "/A B/lios-core --mode rpc-ui")]), 10, Some(20)), None);
        assert_eq!(to_end(&rows(&[opening[0], (11, 10, "/A B/lios-core __omp_worker_shell_process -- x")]), 10, Some(20)), None);
        assert_eq!(to_end(&rows(&[]), 77, None), None, "it has gone meanwhile");
    }

    #[test]
    fn only_the_helper_daemon_is_recognised() {
        assert!(is_daemon_command("/Applications/LiOS-Surf.app/Contents/Resources/engine/lios-core __omp_worker_daemon"));
        assert!(is_daemon_command("/x/omp __omp_worker_daemon"));
        assert!(!is_daemon_command("/x/omp --mode rpc-ui"));
        assert!(!is_daemon_command("vim __omp_worker_daemon_notes.txt"));
    }

    #[test]
    fn pids_are_read_from_lsof_output_only() {
        assert_eq!(pids_of("123\n 456 \nnot\n1\n0\n"), vec![123, 456]);
        assert!(pids_of("").is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn a_home_with_no_running_daemon_ends_nothing() {
        let home = std::env::temp_dir().join(format!("lios-daemon-none-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        assert!(!end_stale_daemon(&home, 0));
        std::fs::create_dir_all(lock_file(&home).parent().unwrap()).unwrap();
        std::fs::write(lock_file(&home), "").unwrap();
        assert!(!end_stale_daemon(&home, 0), "a lock file nobody holds is not a daemon");
        let _ = std::fs::remove_dir_all(&home);
    }
}
