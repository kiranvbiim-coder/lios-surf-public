//! What the team part has to know about this machine. Is this Mac's disk locked when the Mac is off or locked? The team's words lie on it as they are; only the keys are in the Keychain.

use std::{path::Path, process::Stdio};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FileVault {
    On,
    Off,
    /// Not a Mac, or it gave no answer that is known. Nothing is said to the person then.
    Unknown,
}

/// Shown where the person makes or joins a team, and in Settings, while it is `Off`.
pub const FILEVAULT_OFF: &str = "FileVault is off on this Mac. Whoever takes the Mac can read your team's messages. Turn FileVault on in System Settings, under Privacy & Security.";
/// Beside it, also when FileVault is on.
pub const WHILE_UNLOCKED: &str = "While this Mac is unlocked, whoever sits at it can read your team's messages. Lock it when you leave.";

/// Asks macOS (`fdesetup status`: needs no rights and shows nothing). Takes a moment, so not on the window's thread.
pub fn filevault() -> FileVault {
    if !cfg!(target_os = "macos") {
        return FileVault::Unknown;
    }
    let mut ask = crate::child::new_command(Path::new("/usr/bin/fdesetup"), &["status".into()], Path::new("/"), vec![]);
    ask.stdin(Stdio::null()).output().map_or(FileVault::Unknown, |o| read(&String::from_utf8_lossy(&o.stdout)))
}
/// While it is still being encrypted, part of the disk can be read: that is `Off`. While it is being decrypted, too.
fn read(said: &str) -> FileVault {
    let has = |what: &str| said.contains(what);
    if has("Encryption in progress") || has("Decryption in progress") || has("FileVault is Off") {
        FileVault::Off
    } else if has("FileVault is On") {
        FileVault::On
    } else {
        FileVault::Unknown
    }
}

/// The hardware number of this Mac: the same for ever, and another one where its disk was copied to. The team program keeps a salted hash of it and sends
/// it to nobody. None: not a Mac, or no answer; then a copied computer is not noticed.
pub fn machine() -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        let (mut id, soon) = ([0u8; 16], libc::timespec { tv_sec: 5, tv_nsec: 0 });
        // SAFETY: macOS writes 16 bytes into `id` and reads `soon`; both live until it returns.
        let done = unsafe { libc::gethostuuid(id.as_mut_ptr(), &soon) } == 0;
        (done && id != [0; 16]).then(|| id.iter().map(|b| format!("{b:02x}")).collect())
    }
    #[cfg(not(target_os = "macos"))]
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[cfg(target_os = "macos")]
    fn this_machine_has_a_number_and_it_stays() {
        let one = machine().unwrap();
        assert_eq!((one.len(), Some(one)), (32, machine()));
    }

    #[test]
    fn what_macos_says_is_understood_and_anything_else_is_unknown() {
        for (said, is) in [
            ("FileVault is On.\n", FileVault::On),
            ("FileVault is Off.\n", FileVault::Off),
            ("FileVault is Off, but will be enabled after the next restart.\n", FileVault::Off),
            ("FileVault is On.\nEncryption in progress: Percent completed = 41\n", FileVault::Off),
            ("FileVault is Off.\nDecryption in progress: Percent completed = 7\n", FileVault::Off),
            ("", FileVault::Unknown),
            ("Error: something\n", FileVault::Unknown),
        ] {
            assert_eq!(read(said), is, "{said}");
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn this_mac_gives_an_answer() {
        println!("this Mac: {:?}", filevault());
        assert_ne!(filevault(), FileVault::Unknown);
    }
}
