//! A time limit for one run of the AI: from the message until it is done, a goal's further turns included. The engine's own `--max-time` counts from its start,
//! so for a program that stays open all day it is of no use; the host counts instead. Time in which the AI waits for the person does not count, nor does the
//! sleep of the computer. A command the AI left going in the background counts as work, as it does for the light at the chat. At the limit the run is stopped as by the Stop button, and the chat says why.

use std::{
    collections::HashMap,
    sync::{Mutex, PoisonError},
    time::{Duration, Instant},
};

use lios_engine::{EngineHandle, Sequenced, UiEvent};
use tauri::{AppHandle, Manager, ipc::Channel};

use crate::{ipc::Heard, state::AppState};

const LOOK: Duration = Duration::from_secs(1);
/// A queued message or the next turn of a goal begins a moment after the one before.
const QUIET_LOOKS: u32 = 3;

#[derive(Default)]
pub struct RunTime {
    /// Where the line of each open chat goes, and whether somebody counts for it now.
    chats: Mutex<HashMap<u64, (Channel<Heard>, bool)>>,
}

impl RunTime {
    fn held(&self) -> std::sync::MutexGuard<'_, HashMap<u64, (Channel<Heard>, bool)>> {
        self.chats.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn opened(&self, run: u64, to: Channel<Heard>) {
        self.held().insert(run, (to, false));
    }

    pub fn closed(&self, run: u64) {
        self.held().remove(&run);
    }
}

#[derive(Debug, PartialEq, Eq)]
enum Look {
    GoesOn,
    Done,
    Over,
}

/// What one look adds up to.
struct Counted {
    limit: Duration,
    worked: Duration,
    quiet: u32,
}

impl Counted {
    fn look(&mut self, since: Duration, working: bool, waits: bool) -> Look {
        self.quiet = if working || waits { 0 } else { self.quiet + 1 };
        if self.quiet >= QUIET_LOOKS {
            return Look::Done;
        }
        if working && !waits {
            self.worked += since;
        }
        if self.worked >= self.limit { Look::Over } else { Look::GoesOn }
    }
}

pub fn said(minutes: u32) -> String {
    let time = if minutes == 1 { "1 minute".to_owned() } else { format!("{minutes} minutes") };
    format!("The AI worked for {time}, your time limit for one run, so it was stopped. What it did until now is there. Send a message to let it go on; the limit is in Settings, under the usage limit.")
}

/// Counts for the run that begins now, if the folder has a limit and nobody counts for this chat yet.
pub fn begins(app: &AppHandle, run: u64, handle: &EngineHandle, minutes: Option<u32>) {
    let Some(minutes) = minutes else { return };
    match app.state::<RunTime>().held().get_mut(&run) {
        Some((_, counting)) if !*counting => *counting = true,
        _ => return,
    }
    let (app, handle, leash) = (app.clone(), handle.clone(), handle.leash());
    std::thread::spawn(move || {
        let mut counted = Counted { limit: Duration::from_secs(u64::from(minutes) * 60), worked: Duration::ZERO, quiet: 0 };
        let mut at = Instant::now();
        loop {
            std::thread::sleep(LOOK);
            let now = Instant::now();
            // On Windows the clock goes on while the computer sleeps.
            let look = counted.look((now - at).min(5 * LOOK), leash.working(), leash.waits());
            at = now;
            if look == Look::GoesOn && app.state::<AppState>().handle_for(run).is_ok() {
                continue;
            }
            // First the end of the counting: a message sent right after the line is counted anew.
            let to = app.state::<RunTime>().held().get_mut(&run).map(|(to, counting)| {
                *counting = false;
                to.clone()
            });
            if look == Look::Over && let Some(to) = to {
                let _ = to.send(Heard { run, event: Sequenced { seq: 0, event: UiEvent::Notice { message: said(minutes) } } }); // ignored: the window has gone
                lios_engine::unwaited::or_log("stop the AI at the time limit", handle.abort());
            }
            return;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_work_counts_and_a_pause_between_two_turns_is_not_the_end() {
        let mut c = Counted { limit: Duration::from_secs(5), worked: Duration::ZERO, quiet: 0 };
        let mut look = |working, waits| c.look(LOOK, working, waits);
        assert_eq!([look(true, false), look(true, false), look(true, false)], [Look::GoesOn, Look::GoesOn, Look::GoesOn]);
        for _ in 0..100 {
            assert_eq!(look(true, true), Look::GoesOn, "it waits for the person");
        }
        assert_eq!([look(false, false), look(false, false), look(true, false)], [Look::GoesOn, Look::GoesOn, Look::GoesOn], "the next turn of a goal");
        assert_eq!(look(true, false), Look::Over);
        let mut c = Counted { limit: Duration::from_secs(5), worked: Duration::ZERO, quiet: 0 };
        assert_eq!([c.look(LOOK, false, false), c.look(LOOK, false, false), c.look(LOOK, false, false)], [Look::GoesOn, Look::GoesOn, Look::Done]);
    }
}
