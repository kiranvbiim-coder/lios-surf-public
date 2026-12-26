//! Results nobody waits for. `let _ = …` hides what went wrong (scripts/silent-errors.mjs refuses it without a reason); what can go wrong here is said in
//! the app's own log instead.

use std::fmt::Display;
use std::path::Path;
use std::process::Child;

/// Writes a failure to the app's own log ("could not …: why") and goes on. For work the person did not ask about and cannot repair at that moment.
pub fn or_log<T, E: Display>(what: &str, result: Result<T, E>) -> Option<T> {
    result.map_err(|e| crate::dialog_audit::write(format!("could not {what}: {e}"))).ok()
}

/// Clears away a file or folder of our own making (a half-written copy, an old backup, something in between two steps). One that is not there is what we
/// want; one that stays only takes room, and is named in the app's own log.
pub fn clear_scratch(path: &Path) {
    let gone = match path.symlink_metadata() {
        Ok(meta) if meta.is_dir() => std::fs::remove_dir_all(path),
        Ok(_) => std::fs::remove_file(path),
        Err(e) => Err(e),
    };
    if !gone.as_ref().is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound) {
        or_log(&format!("clear away {}", path.display()), gone);
    }
}

/// Ends a helper program of ours and waits until it has gone. Both calls only fail when it has ended by itself.
pub fn end_child(child: &mut Child) {
    let _ = child.kill(); // ignored: it had already ended
    let _ = child.wait(); // ignored: the same
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scratch_is_cleared_whatever_it_is_and_a_missing_one_is_no_failure() {
        let dir = std::env::temp_dir().join(format!("lios-unwaited-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("folder/in")).unwrap();
        std::fs::write(dir.join("file"), "x").unwrap();
        for name in ["folder", "file", "never there"] {
            clear_scratch(&dir.join(name));
            assert!(!dir.join(name).exists(), "{name}");
        }
        clear_scratch(&dir);
        assert!(!dir.exists());
    }

    #[test]
    fn a_result_is_passed_on_and_a_failure_is_not() {
        assert_eq!(or_log("count", Ok::<_, String>(3)), Some(3));
        assert_eq!(or_log::<(), _>("count", Err("no room")), None);
    }
}
