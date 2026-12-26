//! The computer's own Trash: a file or folder put there can be taken back by the person.

use std::path::Path;

const REFUSED: &str = "The file could not be moved to the Trash, so it was left where it is.";

#[cfg(target_os = "macos")]
pub fn put(file: &Path) -> Result<(), String> {
    use objc2_foundation::{NSFileManager, NSString, NSURL};
    let url = NSURL::fileURLWithPath(&NSString::from_str(&file.to_string_lossy()));
    NSFileManager::defaultManager().trashItemAtURL_resultingItemURL_error(&url, None).map_err(|_| REFUSED.to_owned())
}

/// The desktop's own program puts it there; without one the file stays.
#[cfg(all(unix, not(target_os = "macos")))]
pub fn put(file: &Path) -> Result<(), String> {
    let done = std::process::Command::new("gio").arg("trash").arg("--").arg(file).status().is_ok_and(|s| s.success());
    done.then_some(()).ok_or_else(|| REFUSED.to_owned())
}

#[cfg(windows)]
pub fn put(file: &Path) -> Result<(), String> {
    // A folder has a call of its own there; the one for files refuses it.
    let call = if file.is_dir() { "DeleteDirectory" } else { "DeleteFile" };
    let script = format!("Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::{call}($env:LIOS_TRASH, 'OnlyErrorDialogs', 'SendToRecycleBin')");
    let done = std::process::Command::new("powershell").args(["-NoProfile", "-NonInteractive", "-Command", &script]).env("LIOS_TRASH", file).status().is_ok_and(|s| s.success());
    done.then_some(()).ok_or_else(|| REFUSED.to_owned())
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    #[test]
    #[ignore = "puts a small file into this computer's real Trash"]
    fn a_file_goes_to_the_trash() {
        let file = std::env::temp_dir().join("lios-trash-check.txt");
        std::fs::write(&file, "from a test of LiOS-Surf\n").unwrap();
        super::put(&file).unwrap();
        assert!(!file.exists());
    }
}
