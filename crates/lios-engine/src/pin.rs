//! The pinned engine record and byte-level verification of the executable.

use std::{fs::{File, Metadata}, io::Read, path::Path, sync::Mutex};

use serde::Deserialize;
use sha2::{Digest, Sha256};

use crate::error::EngineError;

const LOCK_JSON: &str = include_str!("../../../engineering/engine.lock.json");

#[derive(Deserialize)]
struct Lock {
    engine: LockEngine,
    targets: std::collections::BTreeMap<String, LockTarget>,
}

#[derive(Deserialize)]
struct LockEngine {
    tag: String,
    commit: String,
}

#[derive(Deserialize)]
struct LockTarget {
    asset: String,
    sha256: String,
    size: u64,
}

/// What the approved engine executable must be, byte for byte.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EnginePin {
    pub tag: String,
    pub commit: String,
    pub target: String,
    pub asset: String,
    pub sha256: String,
    pub size: u64,
}

/// The lock key for the platform this binary was compiled for.
pub const fn host_target() -> &'static str {
    if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        "darwin-arm64"
    } else if cfg!(all(target_os = "macos", target_arch = "x86_64")) {
        "darwin-x64"
    } else if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
        "linux-x64"
    } else if cfg!(all(target_os = "linux", target_arch = "aarch64")) {
        "linux-arm64"
    } else if cfg!(all(target_os = "windows", target_arch = "x86_64")) {
        "windows-x64"
    } else if cfg!(all(target_os = "windows", target_arch = "aarch64")) {
        "windows-arm64"
    } else {
        "unsupported"
    }
}

/// A file that was read in full and matched `sha256`, as it was then. Any write, swap or changed date gives other values: `ctime` moves with each of them and an
/// ordinary program cannot set it.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Checked {
    sha256: String,
    device: u64,
    inode: u64,
    size: u64,
    modified: (i64, i64),
    changed: (i64, i64),
}

impl Checked {
    #[cfg(unix)]
    fn of(sha256: &str, file: &Metadata) -> Option<Self> {
        use std::os::unix::fs::MetadataExt;
        Some(Self {
            sha256: sha256.to_owned(),
            device: file.dev(),
            inode: file.ino(),
            size: file.size(),
            modified: (file.mtime(), file.mtime_nsec()),
            changed: (file.ctime(), file.ctime_nsec()),
        })
    }

    /// Nothing here says as much as `ctime`, so the file is read each time.
    #[cfg(not(unix))]
    fn of(_: &str, _: &Metadata) -> Option<Self> {
        None
    }
}

/// The engine file as this run of the app last read it in full. Held while a check runs, so two starts at once read it once.
static CHECKED: Mutex<Option<Checked>> = Mutex::new(None);

impl EnginePin {
    /// The pin for the host platform, from `engineering/engine.lock.json`.
    pub fn for_host() -> Result<Self, EngineError> {
        Self::for_target(host_target())
    }

    pub fn for_target(target: &str) -> Result<Self, EngineError> {
        let lock: Lock =
            serde_json::from_str(LOCK_JSON).map_err(|error| EngineError::Pin(error.to_string()))?;
        let entry = lock
            .targets
            .get(target)
            .ok_or_else(|| EngineError::Pin(format!("no pinned engine for target {target}")))?;
        Ok(Self {
            tag: lock.engine.tag,
            commit: lock.engine.commit,
            target: target.to_owned(),
            asset: entry.asset.clone(),
            sha256: entry.sha256.clone(),
            size: entry.size,
        })
    }

    /// Checks size and SHA-256 of the file against this pin. The first check of a run reads the whole file; a later one reads it again when anything about the
    /// file has changed since.
    pub fn verify(&self, path: &Path) -> Result<(), EngineError> {
        self.verify_after(path, &mut CHECKED.lock().unwrap_or_else(|p| p.into_inner())).map(|_| ())
    }

    /// Whether the file had to be read.
    fn verify_after(&self, path: &Path, checked: &mut Option<Checked>) -> Result<bool, EngineError> {
        let mut file = File::open(path).map_err(|source| EngineError::Verification {
            path: path.to_owned(),
            detail: format!("cannot open: {source}"),
        })?;
        let stat = |file: &File| file.metadata().map_err(|source| EngineError::Verification {
            path: path.to_owned(),
            detail: format!("cannot stat: {source}"),
        });
        let before = stat(&file)?;
        let size = before.len();
        if size != self.size {
            return Err(EngineError::Verification {
                path: path.to_owned(),
                detail: format!("size {size}, expected {}", self.size),
            });
        }
        let before = Checked::of(&self.sha256, &before);
        if before.is_some() && *checked == before {
            return Ok(false);
        }
        *checked = None;
        let mut hasher = Sha256::new();
        let mut buffer = vec![0u8; 1 << 20];
        loop {
            let read = file
                .read(&mut buffer)
                .map_err(|source| EngineError::Verification {
                    path: path.to_owned(),
                    detail: format!("read failed: {source}"),
                })?;
            if read == 0 {
                break;
            }
            hasher.update(&buffer[..read]);
        }
        let digest = hasher
            .finalize()
            .iter()
            .fold(String::with_capacity(64), |mut text, byte| {
                use std::fmt::Write as _;
                let _ = write!(text, "{byte:02x}"); // ignored: writing to a String cannot fail
                text
            });
        if digest != self.sha256 {
            return Err(EngineError::Verification {
                path: path.to_owned(),
                detail: format!("sha256 {digest}, expected {}", self.sha256),
            });
        }
        // Not remembered when it changed while it was read.
        let after = Checked::of(&self.sha256, &stat(&file)?);
        *checked = if after == before { after } else { None };
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_target_in_the_lock_resolves() {
        for target in [
            "darwin-arm64",
            "darwin-x64",
            "linux-x64",
            "linux-arm64",
            "windows-x64",
            "windows-arm64",
        ] {
            let pin = EnginePin::for_target(target).unwrap();
            assert_eq!(pin.tag, "v19.8.14");
            assert_eq!(pin.sha256.len(), 64);
            assert!(pin.size > 100_000_000);
        }
        assert!(EnginePin::for_target("plan9-mips").is_err());
    }

    #[test]
    fn a_file_of_the_wrong_size_is_rejected() {
        let dir = std::env::temp_dir().join(format!("lios-pin-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("omp");
        std::fs::write(&file, b"not an engine").unwrap();
        let error = EnginePin::for_target("linux-x64")
            .unwrap()
            .verify(&file)
            .unwrap_err();
        assert!(matches!(error, EngineError::Verification { .. }), "{error}");
        std::fs::remove_dir_all(dir).unwrap();
    }

    /// A file in place of the engine, and the pin it matches.
    #[cfg(unix)]
    fn stand_in(name: &str) -> (std::path::PathBuf, EnginePin) {
        let dir = std::env::temp_dir().join(format!("lios-pin-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("omp");
        std::fs::write(&file, b"engine one").unwrap();
        let sha256 = Sha256::digest(b"engine one").iter().map(|b| format!("{b:02x}")).collect();
        (file, EnginePin { sha256, size: 10, ..EnginePin::for_target("linux-x64").unwrap() })
    }

    #[cfg(unix)]
    #[test]
    fn an_unchanged_file_is_read_once_and_a_changed_one_is_caught() {
        let (file, pin) = stand_in("once");
        let mut checked = None;
        assert!(pin.verify_after(&file, &mut checked).unwrap(), "the first check reads it");
        assert!(!pin.verify_after(&file, &mut checked).unwrap());
        // Another pin does not take this file's word.
        let other = EnginePin { sha256: "0".repeat(64), ..pin.clone() };
        assert!(other.verify_after(&file, &mut checked.clone()).is_err());

        // Edited in place, the same length, and its date set back.
        let date = std::fs::metadata(&file).unwrap().modified().unwrap();
        let mut good = checked.clone();
        std::fs::write(&file, b"engine two").unwrap();
        assert!(pin.verify_after(&file, &mut checked).is_err());
        assert_eq!(checked, None, "a bad file is forgotten");
        File::options().write(true).open(&file).unwrap().set_modified(date).unwrap();
        assert_eq!(std::fs::metadata(&file).unwrap().modified().unwrap(), date);
        assert!(pin.verify_after(&file, &mut good).is_err(), "the date alone does not hide it");

        // Swapped for another file of the same length and date.
        let (file, pin) = stand_in("swap");
        let mut checked = None;
        pin.verify_after(&file, &mut checked).unwrap();
        let date = std::fs::metadata(&file).unwrap().modified().unwrap();
        let bad = file.with_extension("new");
        std::fs::write(&bad, b"engine bad").unwrap();
        File::options().write(true).open(&bad).unwrap().set_modified(date).unwrap();
        std::fs::rename(&bad, &file).unwrap();
        assert!(pin.verify_after(&file, &mut checked).is_err());

        // The right bytes in a new file: read again, then remembered.
        std::fs::write(&file, b"engine one").unwrap();
        assert!(pin.verify_after(&file, &mut checked).unwrap());
        assert!(!pin.verify_after(&file, &mut checked).unwrap());
        for name in ["once", "swap"] {
            let _ = std::fs::remove_dir_all(std::env::temp_dir().join(format!("lios-pin-{name}-{}", std::process::id())));
        }
    }
}
