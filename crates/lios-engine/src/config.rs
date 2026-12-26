//! Every setting the engine has, and reading and writing them in the private profile through the engine's own
//! `config` command. The list of settings is generated from the pinned engine (scripts/gen-settings-catalog.mjs) and
//! checked against the live engine by a test, so nothing is invented and nothing is missed.

use std::{
    sync::atomic::{AtomicBool, Ordering},
    collections::BTreeMap,
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::OnceLock,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{error::EngineError, profile::Profile};

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct SettingDef {
    #[serde(rename = "type")]
    pub kind: String,
    pub default: Value,
    pub description: String,
    #[serde(default)]
    pub options: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
pub struct Catalog {
    pub engine: String,
    pub count: usize,
    pub settings: BTreeMap<String, SettingDef>,
}

static CATALOG: OnceLock<Catalog> = OnceLock::new();

/// All settings of the pinned engine.
/// What earlier versions stored in every profile; put back to the engine's default.
const OLD_RESTRICTIONS: [&str; 6] = ["skills.enableAgentsUser", "skills.enableClaudeUser", "skills.enableCodexUser", "commands.enableClaudeUser", "commands.enableOpencodeUser", "mcp.enableProjectConfig"];

/// What this app starts a profile with where the engine's own default is another (catalog of the pinned engine): its tools that are off until a setting
/// says otherwise, and one thing that is on and must not be.
fn engine_tools_on() -> Vec<(&'static str, Value)> {
    use serde_json::json;
    vec![
        ("memory.backend", json!("mnemopi")),
        // The engine would copy every chat's raw words into memory by itself, past the guard that keeps keys and private numbers out of it (before-tool.js).
        // Without this it remembers only what the AI writes with a memory tool, and that passes the guard.
        ("mnemopi.autoRetain", json!(false)),
        ("memories.enabled", json!(true)),
        ("autolearn.enabled", json!(true)),
        ("astGrep.enabled", json!(true)),
        ("find.enabled", json!("on")),
        ("checkpoint.enabled", json!(true)),
        ("github.enabled", json!(true)),
        ("gitlab.enabled", json!(true)),
        ("security.enabled", json!(true)),
        ("lsp.enabled", json!(true)),
        ("browser.enabled", json!(true)),
        ("fetch.enabled", json!(true)),
        // A name in words only: the terminal's icon and code before it are drawn with its fonts, and cost a request of their own.
        ("title.icons", json!("boring")),
    ]
}

pub fn catalog() -> &'static Catalog {
    CATALOG.get_or_init(|| {
        serde_json::from_str(include_str!("../../../engineering/settings-catalog.json"))
            .expect("engineering/settings-catalog.json is generated and valid")
    })
}

/// Whether a setting holds a key by its name (as `isSecret` in the window's settingGroups.ts): `images.urls.credentials` is one, and the engine
/// prints it with every key in it when it is asked for by name.
fn holds_a_key(name: &str) -> bool {
    let last = name.rsplit('.').next().unwrap_or(name).to_ascii_lowercase();
    ["key", "token", "password", "secret", "credentials"].iter().any(|end| last.ends_with(end))
}

/// What the window learns of a key: that one is saved, and for a list of services which ones. An empty value is no key and stays what it is.
/// `value` is what the engine answered for it; `None`, it did not.
fn kept_quiet(value: Option<&Value>) -> Value {
    match value {
        Some(empty) if empty.is_null() || empty == "" || empty.as_object().is_some_and(serde_json::Map::is_empty) => empty.clone(),
        Some(Value::Object(services)) => serde_json::json!({"saved": true, "names": services.keys().collect::<Vec<_>>()}),
        _ => serde_json::json!({"saved": true}),
    }
}

/// A setting is read by starting the engine's own program, which can take long on a small, busy computer.
const COMMAND_TIMEOUT: Duration = Duration::from_secs(90);
/// In the same words as the window (`noSafePlace` in uxText.ts).
pub const NO_SAFE_PLACE: &str = "LiOS-Surf can't keep this key safely yet, so it can't be entered here.";
pub(crate) const NO_ANSWER: &str = "the engine did not answer in time";

/// Reads and writes settings in one profile, using the pinned engine's own `config` command.
pub struct ConfigStore {
    binary: PathBuf,
    profile: Profile,
}

/// See [`ConfigStore::empty_room`].
pub(crate) struct EmptyRoom(std::path::PathBuf);

impl EmptyRoom {
    pub(crate) fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for EmptyRoom {
    fn drop(&mut self) {
        crate::unwaited::clear_scratch(&self.0);
    }
}

impl ConfigStore {
    pub fn new(binary: PathBuf, profile: Profile) -> Self {
        Self { binary, profile }
    }

    fn run(&self, args: &[&str]) -> Result<String, EngineError> {
        self.omp(&[&["config"], args].concat())
    }

    pub(crate) fn engine(&self) -> (&Path, &Profile) {
        (&self.binary, &self.profile)
    }

    /// Runs one of the engine's own commands (for example `skill list --json`) in this profile and returns what it printed.
    pub fn omp(&self, args: &[&str]) -> Result<String, EngineError> {
        self.omp_within(args, COMMAND_TIMEOUT)
    }

    /// [`Self::omp`] for a command that asks the providers and takes longer.
    pub(crate) fn omp_within(&self, args: &[&str], limit: Duration) -> Result<String, EngineError> {
        self.omp_until(args, &self.profile.project_dir(), limit, &AtomicBool::new(false))
    }

    /// What a run without a saved chat used, into the sums of the Usage page.
    pub(crate) fn count_run(&self, name: &str, answers: &[Value]) {
        crate::unwaited::or_log("count what a run without a chat used", crate::usage_days::add_run(&self.profile, name, answers));
    }

    /// A new empty folder, gone again when dropped: where a run is started that must find nothing around it. Outside the home folder, whose path carries the person's name.
    pub(crate) fn empty_room(&self) -> Result<EmptyRoom, EngineError> {
        use rand_core::RngCore as _;
        let room = std::env::temp_dir().join(format!("lios-room-{:016x}", rand_core::OsRng.next_u64()));
        std::fs::create_dir_all(&room).map_err(|e| EngineError::Setting(e.to_string()))?;
        Ok(EmptyRoom(room))
    }

    /// [`Self::omp_within`] in a folder of the caller's choice, ended at once when `cancelled` is set.
    pub(crate) fn omp_until(&self, args: &[&str], folder: &Path, limit: Duration, cancelled: &AtomicBool) -> Result<String, EngineError> {
        let mut child = Command::new(&self.binary)
            .args(args)
            .env_clear()
            .envs(self.profile.environment())
            .current_dir(folder)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(EngineError::Spawn)?;
        // Output can be larger than a pipe holds, so both pipes are drained while the command runs.
        let drain = |pipe: Option<Box<dyn Read + Send>>| {
            std::thread::spawn(move || {
                let mut text = String::new();
                if let Some(mut pipe) = pipe {
                    let _ = pipe.read_to_string(&mut text); // ignored: what was read until then is used, and how the program ended is asked below
                }
                text
            })
        };
        let out = drain(
            child
                .stdout
                .take()
                .map(|p| Box::new(p) as Box<dyn Read + Send>),
        );
        let err = drain(
            child
                .stderr
                .take()
                .map(|p| Box::new(p) as Box<dyn Read + Send>),
        );
        let start = Instant::now();
        let status = loop {
            if let Some(status) = child.try_wait().map_err(EngineError::Spawn)? {
                break status;
            }
            if cancelled.load(Ordering::SeqCst) {
                crate::unwaited::end_child(&mut child);
                return Err(EngineError::Setting("Stopped.".into()));
            }
            if start.elapsed() > limit {
                crate::unwaited::end_child(&mut child);
                return Err(EngineError::Setting(NO_ANSWER.into()));
            }
            std::thread::sleep(Duration::from_millis(15));
        };
        let stdout = out.join().unwrap_or_default();
        let stderr = err.join().unwrap_or_default();
        if status.success() {
            Ok(stdout)
        } else {
            let message = format!("{stderr}{stdout}");
            Err(EngineError::Setting(
                message.trim().trim_start_matches("Error: ").to_owned(),
            ))
        }
    }

    /// The settings the person has changed, as stored (the rest use the engine's defaults). Of a key or password the engine says only that it is stored
    /// (`"redacted": true`, without a value), and so does this: `{"saved": true}`, nothing of the key and not how long it is.
    pub fn overrides(&self) -> Result<BTreeMap<String, Value>, EngineError> {
        let text = self.run(&["list", "--scope", "global", "--json"])?;
        let parsed: Value = serde_json::from_str(&text)
            .map_err(|e| EngineError::Setting(format!("unreadable settings: {e}")))?;
        Ok(parsed
            .as_object()
            .map(|all| {
                all.iter()
                    .filter_map(|(key, entry)| {
                        let value = if holds_a_key(key) || entry.get("redacted") == Some(&Value::Bool(true)) { kept_quiet(self.stored(key).as_ref()) } else { entry.get("value")?.clone() };
                        Some((key.clone(), value))
                    })
                    .collect()
            })
            .unwrap_or_default())
    }

    /// The value of one setting as the engine has it, a key in clear: it stays in here.
    fn stored(&self, key: &str) -> Option<Value> {
        let answer: Value = serde_json::from_str(&self.run(&["get", key, "--json"]).ok()?).ok()?;
        answer.get("value").cloned()
    }

    /// Changes one setting. The value must suit the setting's type; the engine has the last word. A key is never written: the engine would get it as an argument,
    /// which every program can read, and keep it as plain text in its settings. One that is there can be taken away ([`Self::reset`]).
    pub fn set(&self, key: &str, value: &Value) -> Result<(), EngineError> {
        if holds_a_key(key) {
            return Err(EngineError::Setting(NO_SAFE_PLACE.into()));
        }
        let def = catalog().settings.get(key).ok_or_else(|| {
            EngineError::Setting(format!("{key} is not a setting of this engine"))
        })?;
        let text = match (def.kind.as_str(), value) {
            ("boolean", Value::Bool(b)) => b.to_string(),
            ("number", Value::Number(n)) => n.to_string(),
            ("enum", Value::String(s)) => {
                if def.options.as_ref().is_some_and(|o| !o.contains(s)) {
                    return Err(EngineError::Setting(format!(
                        "{s} is not one of the allowed values"
                    )));
                }
                s.clone()
            }
            ("string", Value::String(s)) => s.clone(),
            ("array", Value::Array(_)) | ("record", Value::Object(_)) => value.to_string(),
            (kind, other) => {
                return Err(EngineError::Setting(format!(
                    "{key} needs a {kind}, not {other}"
                )));
            }
        };
        self.run(&["set", key, &text]).map(|_| ())
    }

    /// Lifts what earlier versions of this app stored (the settings that kept other tools' skills, commands and project servers out, once)
    /// and switches the engine's own tools on (memory, search by meaning, code search, checkpoints, GitHub and GitLab, security scans,
    /// language servers). The keys already handled are listed in `.engine-defaults` in the profile, so a later version of this list switches
    /// on only keys that are new to the profile: a setting the person has turned off or put back is never switched on again. Returns
    /// whether it changed anything.
    pub fn apply_engine_defaults(&self) -> Result<bool, EngineError> {
        // Also before every chat: what an older build stored is checked once for passwords and keys (memories.rs).
        crate::memories::check_stored(self);
        let marker = self.profile.root().join(".engine-defaults");
        let done_before = marker.exists();
        let mut done: Vec<String> = std::fs::read_to_string(&marker).unwrap_or_default().lines().map(str::to_owned).collect();
        let fresh: Vec<(&'static str, Value)> = engine_tools_on().into_iter().filter(|(k, _)| !done.iter().any(|d| d == k)).collect();
        if done_before && fresh.is_empty() {
            return Ok(false);
        }
        let chosen = self.overrides()?;
        if !done_before {
            for key in OLD_RESTRICTIONS {
                if chosen.get(key) == Some(&Value::Bool(false)) && catalog().settings.contains_key(key) {
                    self.reset(key)?;
                }
            }
            crate::unwaited::clear_scratch(&self.profile.root().join(".isolation-v1"));
        }
        for (key, value) in fresh {
            if catalog().settings.contains_key(key) && !chosen.contains_key(key) {
                self.set(key, &value)?;
            }
            done.push(key.to_owned());
        }
        std::fs::write(&marker, done.join("\n") + "\n").map_err(|e| EngineError::Setting(e.to_string()))?;
        Ok(true)
    }

    /// Puts a setting back to the engine's default.
    pub fn reset(&self, key: &str) -> Result<(), EngineError> {
        if !catalog().settings.contains_key(key) {
            return Err(EngineError::Setting(format!(
                "{key} is not a setting of this engine"
            )));
        }
        self.run(&["reset", key]).map(|_| ())
    }

    /// Every key the live engine reports, for comparing with the catalog.
    pub fn live_keys(&self) -> Result<Vec<String>, EngineError> {
        let text = self.run(&["list", "--json"])?;
        let parsed: Value = serde_json::from_str(&text)
            .map_err(|e| EngineError::Setting(format!("unreadable settings: {e}")))?;
        Ok(parsed
            .as_object()
            .map(|o| o.keys().cloned().collect())
            .unwrap_or_default())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A key given as a setting reaches no program and no file, whoever asks; one that is there can be taken away.
    #[cfg(unix)]
    #[test]
    fn a_key_is_never_written_into_the_settings_only_taken_away() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("lios-no-key-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (engine, asked) = (dir.join("engine.sh"), dir.join("asked.txt"));
        std::fs::write(&engine, format!("#!/bin/sh\necho \"$@\" >> '{}'\n", asked.display())).unwrap();
        std::fs::set_permissions(&engine, std::fs::Permissions::from_mode(0o755)).unwrap();
        let store = ConfigStore::new(engine, Profile::create(&dir.join("profile")).unwrap());
        let keys: Vec<&String> = catalog().settings.keys().filter(|k| holds_a_key(k)).collect();
        assert!(keys.len() >= 9, "{keys:?}");
        for key in keys {
            for value in [Value::from("made-up-key-4711"), serde_json::json!({"imgur": "made-up-key-4711"})] {
                assert!(store.set(key, &value).unwrap_err().to_string().contains(NO_SAFE_PLACE), "{key}");
            }
        }
        assert!(!asked.exists(), "a program was started: {:?}", std::fs::read_to_string(&asked));
        store.set("retry.enabled", &Value::Bool(true)).unwrap();
        store.reset("live.apiKey").unwrap();
        let asked = std::fs::read_to_string(&asked).unwrap();
        assert!(asked.contains("set retry.enabled true") && asked.contains("reset live.apiKey"), "{asked}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_catalog_is_complete_and_enums_carry_their_options() {
        let c = catalog();
        assert_eq!(c.count, c.settings.len());
        assert!(
            c.count > 600,
            "the engine has hundreds of settings, found {}",
            c.count
        );
        for (key, def) in &c.settings {
            assert!(
                ["boolean", "number", "enum", "string", "array", "record"]
                    .contains(&def.kind.as_str()),
                "{key}: unknown type {}",
                def.kind
            );
            if def.kind == "enum" {
                assert!(
                    def.options.as_ref().is_some_and(|o| !o.is_empty()),
                    "{key} has no options"
                );
            }
        }
    }
}

#[cfg(test)]
mod coverage {
    use std::collections::BTreeSet;

    const MANIFEST: &str = include_str!("../../../engineering/coverage.json");
    const WIRE: &str = include_str!("../../../vendor/omp-rpc/src/wire.rs");

    /// Every command of the engine's protocol is accounted for in engineering/coverage.json, with where it is surfaced.
    #[test]
    fn every_protocol_command_is_accounted_for() {
        let wire: BTreeSet<String> = WIRE
            .lines()
            .filter_map(|l| l.trim().strip_prefix("const NAME: &'static str = \""))
            .map(|l| l.trim_end_matches("\";").to_owned())
            .collect();
        let manifest: serde_json::Value = serde_json::from_str(MANIFEST).unwrap();
        let listed: BTreeSet<String> = manifest["protocol"]
            .as_object()
            .unwrap()
            .keys()
            .cloned()
            .collect();
        assert!(wire.len() > 60, "found {} protocol commands", wire.len());
        assert_eq!(
            wire, listed,
            "protocol commands and engineering/coverage.json differ: classify the new ones"
        );
        // Every command the app can run by name is on the list the Console offers.
        for (name, entry) in manifest["protocol"].as_object().unwrap() {
            let by_name = entry["status"] == "console";
            if by_name {
                assert!(
                    crate::raw::NAMES.contains(&name.as_str()),
                    "{name} is marked as reachable but cannot be run by name"
                );
            }
        }
        for (name, entry) in manifest["protocol"]
            .as_object()
            .unwrap()
            .iter()
            .chain(manifest["terminalOnlySlash"].as_object().unwrap())
        {
            assert!(
                ["ui", "slash", "internal", "console", "terminal", "refused"]
                    .contains(&entry["status"].as_str().unwrap()),
                "{name}"
            );
            // "refused" is a claim about the app, not a word for the list: the typed command is one the app does not run.
            assert!(entry["status"] != "refused" || crate::typed_command::held(name), "{name} is listed as refused and the app runs it");
            assert!(
                !entry["where"].as_str().unwrap().is_empty(),
                "{name} needs a note"
            );
        }
    }
}
