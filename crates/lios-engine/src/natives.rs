//! The engine's native add-on, shipped inside the app.
//!
//! The engine unpacks a native add-on (a `.node` file) on first start and loads it. Unpacked into a person's folder, macOS
//! shows "Apple could not verify it is free of malware" for it, because nothing we signed covers that file. So the build
//! puts the add-on inside the app bundle (covered by the app's signature) and the host points the engine at it with
//! `PI_NATIVES_DIR`; the engine then finds it ready and unpacks nothing. See `engineering/natives.lock.json`.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use serde::Deserialize;
use sha2::{Digest, Sha256};

use crate::{EngineError, Profile, pin::host_target};

const LOCK_JSON: &str = include_str!("../../../engineering/natives.lock.json");

#[derive(Deserialize)]
struct Lock {
    targets: std::collections::BTreeMap<String, NativesPin>,
}

/// Where the add-on sits under the natives folder, from `engineering/natives.lock.json`.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NativesPin {
    pub version: String,
    pub hash_dir: String,
    pub file: String,
    extracted_sha256: String,
}

impl NativesPin {
    /// `None` for a platform whose engine has not been run to pin its add-on.
    pub fn for_host() -> Option<Self> {
        let lock: Lock = serde_json::from_str(LOCK_JSON).ok()?;
        lock.targets.get(host_target()).cloned()
    }

    /// The add-on file inside a natives folder.
    pub fn file_in(&self, natives: &Path) -> PathBuf {
        natives.join(&self.version).join(&self.hash_dir).join(&self.file)
    }
}

static REGISTERED: OnceLock<PathBuf> = OnceLock::new();

/// Tells this process where the shipped natives folder is. The host finds it by itself next to the program; tests register a copy.
pub fn register(dir: PathBuf) {
    let _ = REGISTERED.set(dir); // ignored: the first one stays
}

/// A shipping macOS build must find its add-on inside the app; anything else would make the engine unpack one into
/// the person's folder and macOS would warn about it.
pub fn bundled_is_required() -> bool {
    cfg!(all(target_os = "macos", not(debug_assertions)))
}

fn holding_pin(candidates: Vec<PathBuf>) -> Option<PathBuf> {
    let pin = NativesPin::for_host()?;
    candidates.into_iter().find(|c| pin.file_in(c).is_file())
}

/// The natives folder that ships with this program, when it holds the pinned add-on.
pub fn bundled_dir() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = REGISTERED.get().cloned().into_iter().collect();
    if let Ok(exe) = std::env::current_exe()
        && let Some(dir) = exe.parent()
    {
        candidates.push(dir.join("../Resources/natives")); // macOS: inside the app bundle
        candidates.push(dir.join("natives")); // Windows: next to the program
        if let Ok(libs) = std::fs::read_dir(dir.join("../lib")) {
            candidates.extend(libs.flatten().map(|e| e.path().join("natives"))); // Linux packages
        }
    }
    holding_pin(candidates)
}

/// Development and tests only: the folder `node scripts/stage-engine.mjs` staged next to the engine. A shipping build carries no path of this computer.
pub fn staged_dir() -> Option<PathBuf> {
    #[cfg(debug_assertions)]
    {
        holding_pin(vec![
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("../../.engine")
                .join(host_target())
                .join("natives"),
        ])
    }
    #[cfg(not(debug_assertions))]
    {
        None
    }
}

/// Nothing may take this version's add-on away. Another OMP that was started with our settings (by a browser we opened, say) keeps its own version in the same
/// folder and clears out the others; this happened to an installed app. The outer folder stays open, so that program goes on working.
#[cfg(unix)]
pub fn protect(natives: &Path) {
    if let Some(pin) = NativesPin::for_host() {
        change_mode(natives, &pin, |mode| mode & 0o555);
    }
}

#[cfg(unix)]
fn open_up(natives: &Path, pin: &NativesPin) {
    change_mode(natives, pin, |mode| mode | 0o200);
}

#[cfg(unix)]
fn change_mode(natives: &Path, pin: &NativesPin, to: impl Fn(u32) -> u32) {
    use std::os::unix::fs::PermissionsExt;
    let version = natives.join(&pin.version);
    for path in [version.join(&pin.hash_dir).join(&pin.file), version.join(&pin.hash_dir), version] {
        if let Ok(meta) = std::fs::metadata(&path) {
            crate::unwaited::or_log("change who may write to the AI engine's add-on", std::fs::set_permissions(&path, std::fs::Permissions::from_mode(to(meta.permissions().mode()))));
        }
    }
}

#[cfg(not(unix))]
fn open_up(_natives: &Path, _pin: &NativesPin) {}
#[cfg(not(unix))]
pub fn protect(_natives: &Path) {}

/// Where this app keeps its add-on, whether or not it is there now.
fn own_place() -> Option<PathBuf> {
    REGISTERED.get().cloned().or_else(|| {
        let resources = std::env::current_exe().ok()?.parent()?.join("../Resources");
        (cfg!(target_os = "macos") && resources.is_dir()).then(|| resources.join("natives"))
    })
}

fn sha256(file: &Path) -> std::io::Result<String> {
    let mut hash = Sha256::new();
    std::io::copy(&mut std::fs::File::open(file)?, &mut hash)?;
    Ok(hash.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

/// The add-on this build shipped (a signed build changes the file and says so), or the one the engine carries inside.
fn is_ours(file: &Path, pin: &NativesPin) -> bool {
    sha256(file).is_ok_and(|found| found == pin.extracted_sha256 || option_env!("LIOS_NATIVES_SHA256") == Some(found.as_str()))
}

fn locked(file: &Path) -> bool {
    let writable = |p: &Path| std::fs::metadata(p).is_ok_and(|m| !m.permissions().readonly());
    file.is_file() && !writable(file) && !file.parent().is_some_and(writable)
}

/// The engine carries its add-on inside and unpacks it: into a folder beside the old place, looked at, then moved there.
fn put_back(engine: &Path, place: &Path, pin: &NativesPin) -> Result<(), String> {
    let text = |e: std::io::Error| e.to_string();
    let scratch = place.join(format!(".new-{}", std::process::id()));
    crate::unwaited::clear_scratch(&scratch);
    let (out, home) = (scratch.join("natives"), scratch.join("home"));
    let done = (|| {
        std::fs::create_dir_all(&out).map_err(text)?;
        std::fs::create_dir_all(&home).map_err(text)?;
        // With no model chosen the engine ends right after it has unpacked and loaded its add-on.
        let mut child = std::process::Command::new(engine)
            .args(["--mode", "rpc-ui", "--no-extensions", "--no-spotlight", "--no-lsp"])
            .env_clear()
            .env("HOME", &home)
            .env("PI_CONFIG_DIR", ".lios-back")
            .env("PI_CODING_AGENT_DIR", home.join("agent"))
            .env("PI_NATIVES_DIR", &out)
            .env("OTEL_SDK_DISABLED", "true")
            .current_dir(&home)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .map_err(text)?;
        let until = std::time::Instant::now() + std::time::Duration::from_secs(60);
        while child.try_wait().map_err(text)?.is_none() {
            if std::time::Instant::now() > until {
                crate::unwaited::end_child(&mut child);
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        let made = pin.file_in(&out);
        if !is_ours(&made, pin) {
            return Err("the AI engine did not give it out".to_owned());
        }
        let target = pin.file_in(place);
        open_up(place, pin);
        std::fs::create_dir_all(target.parent().unwrap_or(place)).map_err(text)?;
        std::fs::rename(&made, &target).map_err(text)
    })();
    crate::unwaited::clear_scratch(&scratch);
    done
}

/// Said in the chat when it happened.
pub const PUT_BACK: &str = "Another program changed a part of LiOS-Surf. It has been put back.";

/// Called before the engine starts. The add-on this app shipped must be there and be ours; when another program took it away or changed it, it is put
/// back (`true`). A shipping macOS build never starts the engine with one from anywhere else.
pub(crate) fn check_for_launch(profile: &Profile, engine: &Path) -> Result<bool, EngineError> {
    let mut back = false;
    if let (Some(place), Some(pin)) = (own_place(), NativesPin::for_host()) {
        let file = pin.file_in(&place);
        if !locked(&file) {
            if !is_ours(&file, &pin) {
                put_back(engine, &place, &pin).map_err(|why| EngineError::Pin(format!("A part of LiOS-Surf, the AI engine's add-on, is missing or was changed by another program, and could not be put back ({why}). Install LiOS-Surf again; your chats stay.")))?;
                back = true;
            }
            protect(&place);
        }
    }
    if bundled_is_required() && profile.natives_dir() == profile.default_natives_dir() {
        return Err(EngineError::Pin("The AI engine's add-on is missing from this installation. Install LiOS-Surf again; your chats stay.".into()));
    }
    Ok(back)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_host_pin_names_the_file_the_engine_looks_for() {
        if let Some(pin) = NativesPin::for_host() {
            let file = pin.file_in(Path::new("/n"));
            assert!(file.ends_with(format!("{}/{}/{}", pin.version, pin.hash_dir, pin.file)));
            assert!(pin.hash_dir.starts_with("embedded-"));
            assert!(pin.file.starts_with("pi_natives.") && pin.file.ends_with(".node"));
        }
    }
}
