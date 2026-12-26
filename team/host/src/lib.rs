//! LiOS-Surf's side of the team part: one helper program for all teams of a person, spoken to over a pipe (docs/INTO-LIOS-PI.md, 2; the other side is
//! src/app/pipe.ts; what the two may say: pipe.json). Taken into LiOS-Surf, `child.rs` goes: it is a copy of what crates/lios-engine/src/launch.rs has.
//!
//! What LiOS-Surf does with it: [`Helper::at_start`] when it starts itself: a person without a team pays nothing (tests/alone.rs). [`Helper::start`] when the person wants a team. [`StartError::Wait`] and
//! [`Told::Ended`]: start again after [`pause`]. Everything here may block (the Keychain can ask the person something), so never on the window's thread.

mod child;
mod disk;
mod helper;
mod keys;
mod pipe;

use std::time::Duration;

pub use disk::{FILEVAULT_OFF, FileVault, WHILE_UNLOCKED, filevault};
pub use helper::{Files, Helper, Options, Program, Proof, StartError, Told};
pub use keys::{Keychain, KeychainError, Keys, OsKeychain, SERVICE};

/// How long to wait before the helper is started again. `failed`: how often in a row it has ended or could not start; it starts at 0 again once the helper
/// has run for a while.
pub fn pause(failed: &mut u32, ran: Duration) -> Duration {
    if ran >= Duration::from_secs(300) {
        *failed = 0;
    }
    let seconds = [1, 2, 5, 15, 60][(*failed as usize).min(4)];
    *failed = failed.saturating_add(1);
    Duration::from_secs(seconds)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_pauses_grow_and_begin_again_after_a_good_run() {
        let (mut failed, short) = (0, Duration::from_secs(2));
        let all: Vec<u64> = (0..7).map(|_| pause(&mut failed, short).as_secs()).collect();
        assert_eq!(all, [1, 2, 5, 15, 60, 60, 60]);
        assert_eq!(pause(&mut failed, Duration::from_secs(301)).as_secs(), 1);
        assert_eq!(pause(&mut failed, short).as_secs(), 2);
    }
}
