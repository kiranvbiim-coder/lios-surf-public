//! What happens when a stop or an answer does not reach the engine: the person is told and the engine is ended as a program. It never goes on in silence.
//! An engine that has gone by itself needs neither; the window says that the AI stopped.

use std::{
    fmt::Display,
    sync::{Arc, Mutex, MutexGuard, PoisonError, atomic::{AtomicUsize, Ordering}},
    thread,
    time::{Duration, Instant},
};

use omp_rpc::{Client, Command};

use crate::{
    launch::{Signal, has_ended, signal_group},
    queue::EventSender,
    ui_event::UiEvent,
};

/// The pipe of an engine that is just ending breaks a moment before the program has gone.
const LEAVING: Duration = Duration::from_secs(1);
/// How long an engine that was told to end as a program may take before it is ended by force.
pub(crate) const TAKES_THE_HINT: Duration = Duration::from_secs(2);

/// How long the engine may take to say that it has stopped. An honest stop waits for the running step to end; on the real engine a running command is stopped
/// well within these ten seconds (`tests/stop_running_tool.rs` holds it to that). Thirty, as every other command has, is money and changes meanwhile.
const TAKES_THE_STOP: Duration = Duration::from_secs(10);
/// The same while a command of the person's own is at work that the engine finishes before it reads on (`/compact`): that is no deaf engine.
const TAKES_THE_STOP_AFTER_A_LONG_COMMAND: Duration = Duration::from_secs(30);

pub const ENDED_AT_LIMIT: &str = "The limit you set was reached; the step was ended. The AI did not take the stop, so its program was ended with it. What was said is kept.";
/// Our own fault, not the engine's.
pub const LOST_TRACK: &str = "This app could no longer follow what the AI was doing, so its program was ended. What was said is kept.";
pub const ENDED: &str = "The AI did not take a stop or an answer from this app, so its program was ended. What was said is kept.";

#[derive(Default)]
struct Program {
    /// None: whoever owns the process ends it now, or there is none.
    pid: Option<u32>,
    ended: bool,
}

#[derive(Default)]
pub(crate) struct LastResort {
    program: Mutex<Program>,
    window: Option<EventSender>,
    watcher: Option<Arc<crate::watcher::Watcher>>,
    /// The stops on their way that are for the person's limit.
    at_limit: AtomicUsize,
    long_commands: AtomicUsize,
    /// Nobody hears the engine any more, or it is being ended by force.
    over: std::sync::atomic::AtomicBool,
}

/// As long as it lives the engine works on one long command.
pub(crate) struct LongCommand(Arc<LastResort>);

/// As long as it lives a stop for the person's limit is on its way: should the engine have to be ended, the person hears that it was the limit.
pub(crate) struct AtLimit(Arc<LastResort>);

impl Drop for AtLimit {
    fn drop(&mut self) {
        self.0.at_limit.fetch_sub(1, Ordering::SeqCst);
    }
}

impl Drop for LongCommand {
    fn drop(&mut self) {
        self.0.long_commands.fetch_sub(1, Ordering::SeqCst);
    }
}

impl LastResort {
    pub(crate) fn new(pid: u32, window: EventSender, watcher: Arc<crate::watcher::Watcher>) -> Arc<Self> {
        Arc::new(Self { program: Mutex::new(Program { pid: Some(pid), ended: false }), window: Some(window), watcher: Some(watcher), ..Self::default() })
    }

    fn lock(&self) -> MutexGuard<'_, Program> {
        self.program.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The owner of the process ends it from here on (and may then reap it, after which its number can be another program's). True when it was ended here before.
    pub(crate) fn stand_down(&self) -> bool {
        let mut program = self.lock();
        program.pid = None;
        // Said once: whoever asks again owns a number that may be another program's by now.
        std::mem::take(&mut program.ended)
    }

    pub(crate) fn long_command(self: &Arc<Self>) -> LongCommand {
        self.long_commands.fetch_add(1, Ordering::SeqCst);
        LongCommand(Arc::clone(self))
    }

    pub(crate) fn time_for_a_stop(&self) -> Duration {
        if self.long_commands.load(Ordering::SeqCst) > 0 { TAKES_THE_STOP_AFTER_A_LONG_COMMAND } else { TAKES_THE_STOP }
    }

    /// Asks a stop, or something a stop needs, with the time a stop may take.
    pub(crate) fn ask<C: Command>(&self, client: &Client, command: &C) -> Result<C::Output, omp_rpc::Error> {
        client.call_within(command, self.time_for_a_stop())
    }

    /// Said before the stop goes out, so that the person hears that it was their limit should it not arrive.
    pub(crate) fn for_the_limit(self: &Arc<Self>) -> AtLimit {
        self.at_limit.fetch_add(1, Ordering::SeqCst);
        AtLimit(Arc::clone(self))
    }

    /// A stop has to be taken: whatever went wrong with it, the engine must not go on.
    pub(crate) fn stopped<T>(self: &Arc<Self>, what: &str, told: &Result<T, omp_rpc::Error>) {
        if let Err(e) = told {
            self.end(what, e, false);
        }
    }

    /// It has to arrive; what the engine then says to it is its own matter, and only goes to the log.
    pub(crate) fn arrived<T>(self: &Arc<Self>, what: &str, told: &Result<T, omp_rpc::Error>) {
        match told {
            Ok(_) => {}
            Err(e @ omp_rpc::Error::Command { .. }) => crate::dialog_audit::write(format!("the engine did not {what}: {e}")),
            Err(e) => self.end(what, e, false),
        }
    }

    /// Whether this engine is past: what it was doing when it went is not being done any more.
    pub(crate) fn over(&self) -> bool {
        self.over.load(Ordering::SeqCst)
    }

    /// `said`: the person knows already that the connection has failed.
    pub(crate) fn end(self: &Arc<Self>, what: &str, why: &dyn Display, said: bool) {
        self.over.store(true, Ordering::SeqCst);
        let began = Instant::now();
        let mut program = loop {
            let program = self.lock();
            match program.pid {
                // Gone by itself: nothing to say, but what it started may still run and nobody can stop that any more.
                Some(pid) if !program.ended && has_ended(pid) => return signal_group(pid, Signal::Kill),
                Some(_) if !program.ended => {
                    if began.elapsed() >= LEAVING {
                        break program;
                    }
                }
                _ => return,
            }
            drop(program);
            thread::sleep(Duration::from_millis(20));
        };
        let Some(pid) = program.pid else { return };
        program.ended = true;
        // Told first: the end of the program closes the way to the window.
        if let Some(window) = self.window.as_ref().filter(|_| !said) {
            window.send(UiEvent::Notice { message: if self.at_limit.load(Ordering::SeqCst) > 0 { ENDED_AT_LIMIT } else { ENDED }.to_owned() });
        }
        if let Some(watcher) = &self.watcher {
            watcher.end_what_runs();
        }
        signal_group(pid, Signal::End);
        drop(program);
        crate::dialog_audit::write(format!("could not {what} ({why}); the engine's program was ended"));
        let me = Arc::clone(self);
        thread::spawn(move || {
            thread::sleep(TAKES_THE_HINT);
            // Also when the engine itself has gone: what it started may not have. Until its owner takes over, its number is not given away.
            if let Some(pid) = me.lock().pid {
                signal_group(pid, Signal::Kill);
            }
        });
    }
}
