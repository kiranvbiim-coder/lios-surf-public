//! A small program beside every engine. It ends what the AI had running when the app dies (`kill -9`, a crash: nothing of the app can tidy up then), and
//! before an engine is ended by force. The engine itself goes when its input closes, but every command it started is a session of its own: no group and
//! no session reaches it, and once the engine has gone nothing says any more whose it was. So the engine is held for a moment, what is under it is noted
//! with the time each was started (a number can be given anew) and held too, until nothing new comes, and only that is ended. Servers the AI was asked to keep live under the helper daemon,
//! not under the engine, and are not touched. After a clean end of the engine its background commands go on, as they always did.
//!
//! A child whose parent has gone is still found through the group of its command. The helper daemon is in a group of its own and is never found.
//!
//! It is a shell script, so there is no second program to build, sign and find. It holds nothing of the app but the one pipe it listens to.

#[cfg(unix)]
const SCRIPT: &str = r#"
e=$1 found= pids=
at() { echo $(ps -o lstart= -p "$1"); }
born=$(at $e)
[ -n "$born" ] || exit 0
word=
read -r word
[ "$word" = bye ] && exit 0
[ "$(at $e)" = "$born" ] || exit 0
# One look at the clock of all of them, right before: only a program that still has the start time it was found with is meant.
send() {
  still=$({ echo "$2"; echo =; ps -Awwo pid=,lstart=; } | awk '
    $1 == "=" { now = 1; next }
    { p = $1; $1 = ""; $0 = $0; $1 = $1; if (!now) { if (p != "") was[p] = $0 } else if ((p in was) && was[p] == $0) printf "%s ", p }')
  [ -z "$still" ] || kill -$1 $still 2>/dev/null
}
# Everything under the engine and under what was found so far that is not known yet. A child whose parent has gone is still in its command's group.
under() { ps -Awwo pid=,ppid=,pgid=,lstart= | awk -v known="$e $pids" '
  BEGIN { k = split(known, r, " "); for (i = 1; i <= k; i++) of[r[i]] }
  { pid[++n] = $1; parent[$1] = $2; group[$1] = $3; $1 = ""; $2 = ""; $3 = ""; start[pid[n]] = $0 }
  END { do { more = 0; for (i = 1; i <= n; i++) { p = pid[i]; if (!(p in of) && ((parent[p] in of) || (group[p] in of))) { of[p]; more = 1; print p, start[p] } } } while (more) }'; }
# What is found is held, so that it starts nothing new, until a look finds no more.
hold() {
  looks=0
  while [ $looks -lt 40 ]; do
    new=$(under)
    [ -n "$new" ] || break
    send STOP "$new"
    found="$found
$new"
    pids="$pids $(echo "$new" | awk '{ print $1 }' | tr '\n' ' ')"
    looks=$((looks + 1))
  done
}
trap 'exit 1' TERM INT HUP
trap 'kill -CONT $e; send CONT "$found"' EXIT
kill -STOP $e
hold
send TERM "$found"
send CONT "$found"
kill -CONT $e
trap - EXIT
sleep 0.4
# Ended in this moment itself, it must not leave them standing still for ever.
trap 'send KILL "$found"' EXIT
send STOP "$found"
hold
send KILL "$found"
trap - EXIT
[ "$word" = end ] && exit 0
n=0
while [ $n -lt 60 ] && [ "$(at $e)" = "$born" ]; do sleep 1; n=$((n + 1)); done
[ "$(at $e)" = "$born" ] && kill -KILL -$e
exit 0
"#;

#[cfg(unix)]
pub(crate) struct Watcher {
    program: std::sync::Mutex<Option<std::process::Child>>,
    engine: u32,
}

#[cfg(unix)]
impl Watcher {
    pub(crate) fn beside(engine: u32) -> std::sync::Arc<Self> {
        use std::{os::unix::process::CommandExt, process::{Command, Stdio}};
        let begun = Command::new("/bin/sh")
            .args(["-c", SCRIPT, "lios-watcher", &engine.to_string()])
            .env_clear()
            .env("PATH", "/usr/bin:/bin")
            .env("LC_ALL", "C")
            .current_dir("/")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            // Not in the app's group: what ends the app may be meant for all of that.
            .process_group(0)
            .spawn();
        if let Err(e) = &begun {
            crate::dialog_audit::write(format!("the program that watches over the engine did not start: {e}"));
        }
        std::sync::Arc::new(Self { program: std::sync::Mutex::new(begun.ok()), engine })
    }

    /// Before the engine is ended by force: what runs under it is ended, while it can still be told whose it is.
    pub(crate) fn end_what_runs(&self) {
        self.say(b"end\n");
    }

    /// The engine has gone in good order.
    pub(crate) fn dismiss(&self) {
        self.say(b"bye\n");
    }

    fn say(&self, word: &[u8]) {
        let Some(mut child) = self.program.lock().unwrap_or_else(std::sync::PoisonError::into_inner).take() else { return };
        let told = child.stdin.take().map(|mut pipe| std::io::Write::write_all(&mut pipe, word));
        let began = std::time::Instant::now();
        while matches!(told, Some(Ok(()))) && matches!(child.try_wait(), Ok(None)) && began.elapsed() < std::time::Duration::from_secs(6) {
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        if matches!(child.try_wait(), Ok(None)) {
            crate::unwaited::end_child(&mut child);
            // It may have been holding the engine. The engine is still our own child here, so the number is its own.
            unsafe { libc::kill(self.engine as libc::pid_t, libc::SIGCONT) };
        }
    }
}

/// Windows ends a program with all that is under it (`taskkill /T`) when the app does it; for a crash of the app there is nothing yet.
#[cfg(not(unix))]
pub(crate) struct Watcher;

#[cfg(not(unix))]
impl Watcher {
    pub(crate) fn beside(_engine: u32) -> std::sync::Arc<Self> {
        std::sync::Arc::new(Self)
    }
    pub(crate) fn end_what_runs(&self) {}
    pub(crate) fn dismiss(&self) {}
}
