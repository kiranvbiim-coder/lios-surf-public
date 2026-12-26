//! The Suites screen's "Keys this Suite needs": save, remove and ask whether a key is saved.
//!
//! A key lives in the computer's password store and nowhere else (the engine's profile, our files and the AI's view never hold it).
//! The screen is told only *whether* each key is saved: no command here returns a value. The gateway reads the key when the Suite's
//! server starts and gives it to that server alone (see `lios-gateway`).

use lios_engine::unwaited::or_log;
use std::collections::BTreeSet;

use lios_engine::{
    Profile,
    modules::{Manifest, SecretDecl},
    redact::redact,
    secrets::{self, SuiteSecretStore},
};
use serde::Serialize;
use tauri::{AppHandle, Manager};

/// One key a Suite asks for, and whether it is saved. There is no field for the value.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct KeyStatus {
    pub id: String,
    pub label: String,
    pub help: String,
    pub required: bool,
    /// Words to tick before the key is taken.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agree: Option<String>,
    pub set: bool,
}

/// The store the app uses: the computer's password store, or (debug builds only, `LIOS_DEV_SECRET_STORE=memory`) memory.
pub(crate) fn store() -> &'static dyn SuiteSecretStore {
    static STORE: std::sync::OnceLock<Box<dyn SuiteSecretStore>> = std::sync::OnceLock::new();
    STORE
        .get_or_init(|| {
            if secrets::dev_store_selected() {
                Box::new(secrets::MemoryStore::default())
            } else {
                Box::new(lios_engine::secrets_os::OsStore)
            }
        })
        .as_ref()
}

pub(crate) fn profile(app: &AppHandle) -> Result<Profile, String> {
    let data = app.path().app_local_data_dir().map_err(|e| redact(&e.to_string()))?;
    Profile::create(&data.join("profile")).map_err(|e| redact(&e.to_string()))
}

fn manifest_of(profile: &Profile, suite: &str) -> Result<Manifest, String> {
    lios_engine::modules::scan(&profile.modules_dir())
        .modules
        .into_iter()
        .find(|m| m.manifest.id == suite)
        .map(|m| m.manifest)
        .ok_or_else(|| "That Suite is not installed.".to_owned())
}

fn declared<'a>(manifest: &'a Manifest, key: &str) -> Result<&'a SecretDecl, String> {
    manifest.secrets.iter().find(|s| s.id == key).ok_or_else(|| "That Suite does not ask for this key.".to_owned())
}

/// Reads which keys are saved, and makes the list the app keeps (names only) say the same. Returns the answer for the screen.
pub fn statuses(profile: &Profile, store: &dyn SuiteSecretStore, manifest: &Manifest) -> Result<Vec<KeyStatus>, String> {
    let mut saved = BTreeSet::new();
    let mut out = Vec::new();
    for decl in &manifest.secrets {
        let set = store.get(&manifest.id, &decl.id).map_err(|e| lios_engine::redact::redact(&e.to_string()))?.is_some();
        if set {
            saved.insert(decl.id.clone());
        }
        out.push(KeyStatus { id: decl.id.clone(), label: decl.label.clone(), help: decl.help.clone(), required: decl.required, agree: decl.agree.clone(), set });
    }
    let dir = profile.suite_state_dir(&manifest.id);
    if secrets::saved_names(&dir) != saved {
        secrets::remember_saved_names(&dir, &saved).map_err(|_| "Couldn't remember which keys are saved.".to_owned())?;
    }
    Ok(out)
}

/// Saves one key (the value is checked, then goes to the store and nowhere else).
pub fn save(profile: &Profile, store: &dyn SuiteSecretStore, suite: &str, key: &str, value: &str) -> Result<Vec<KeyStatus>, String> {
    let manifest = manifest_of(profile, suite)?;
    declared(&manifest, key)?;
    let value = secrets::check_value(value)?;
    store.set(suite, key, &value).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    hand_over_in_development(suite, key, Some(&value));
    statuses(profile, store, &manifest)
}

/// Removes one key from the store.
pub fn remove(profile: &Profile, store: &dyn SuiteSecretStore, suite: &str, key: &str) -> Result<Vec<KeyStatus>, String> {
    let manifest = manifest_of(profile, suite)?;
    declared(&manifest, key)?;
    store.delete(suite, key).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    hand_over_in_development(suite, key, None);
    statuses(profile, store, &manifest)
}

/// Removes every key a Suite had (when the Suite itself is removed).
pub fn remove_all(profile: &Profile, store: &dyn SuiteSecretStore, manifest: &Manifest) {
    for decl in &manifest.secrets {
        or_log(&format!("delete the saved key {} of the removed Suite {}", decl.id, manifest.id), store.delete(&manifest.id, &decl.id));
        hand_over_in_development(&manifest.id, &decl.id, None);
    }
    or_log("forget which keys a removed Suite had", secrets::remember_saved_names(&profile.suite_state_dir(&manifest.id), &BTreeSet::new()));
}

/// The installed Suite's manifest, read before it is removed (its keys are removed after it is).
pub fn installed_manifest(profile: &Profile, suite: &str) -> Option<Manifest> {
    manifest_of(profile, suite).ok()
}

/// Removes every key of a Suite that was just removed from the store.
pub fn forget_all(profile: &Profile, manifest: &Manifest) {
    remove_all(profile, store(), manifest);
}

/// [`reconcile`] against the app's own store.
pub fn reconcile_app(profile: &Profile, manifests: &[&Manifest]) -> bool {
    reconcile(profile, store(), manifests)
}

/// Makes the list of saved names agree with the store for every Suite that asks for keys. True when something changed.
pub fn reconcile(profile: &Profile, store: &dyn SuiteSecretStore, manifests: &[&Manifest]) -> bool {
    let mut changed = false;
    for manifest in manifests.iter().filter(|m| !m.secrets.is_empty()) {
        let before = secrets::saved_names(&profile.suite_state_dir(&manifest.id));
        if statuses(profile, store, manifest).is_ok() && before != secrets::saved_names(&profile.suite_state_dir(&manifest.id)) {
            changed = true;
        }
    }
    changed
}

/// Debug builds that keep keys in memory: the gateway cannot read this program's memory, so the key is also made a variable of this
/// program, which the engine (started later) passes down to the gateway. Synthetic values only; a release build never does this.
#[cfg(debug_assertions)]
fn hand_over_in_development(suite: &str, key: &str, value: Option<&str>) {
    if !secrets::dev_store_selected() {
        return;
    }
    let name = secrets::dev_variable(suite, key);
    // SAFETY: development runs only; set before the next engine starts, and nothing else here reads this variable.
    unsafe {
        match value {
            Some(v) => std::env::set_var(name, v),
            None => std::env::remove_var(name),
        }
    }
}

#[cfg(not(debug_assertions))]
fn hand_over_in_development(_: &str, _: &str, _: Option<&str>) {}

#[tauri::command]
pub fn suite_secret_status(app: AppHandle, id: String) -> Result<Vec<KeyStatus>, String> {
    let profile = profile(&app)?;
    statuses(&profile, store(), &manifest_of(&profile, &id)?)
}

#[tauri::command]
pub fn suite_secret_set(app: AppHandle, id: String, key: String, value: String, agreed: Option<bool>) -> Result<Vec<KeyStatus>, String> {
    let manifest = manifest_of(&profile(&app)?, &id)?;
    if let Some(words) = &declared(&manifest, &key)?.agree
        && agreed != Some(true)
    {
        return Err(format!("Tick \"{words}\" first: without it the key is not taken."));
    }
    let done = save(&profile(&app)?, store(), &id, &key, &value);
    crate::panels::forget_suite(&id);
    done
}

#[tauri::command]
pub fn suite_secret_clear(app: AppHandle, id: String, key: String) -> Result<Vec<KeyStatus>, String> {
    let done = remove(&profile(&app)?, store(), &id, &key);
    crate::panels::forget_suite(&id);
    done
}

#[cfg(test)]
mod tests {
    use super::*;
    use lios_engine::secrets::MemoryStore;

    const CANARY: &str = "CANARY-7f3a91c2e4b8d605";

    fn world(name: &str) -> (std::path::PathBuf, Profile) {
        let root = std::env::temp_dir().join(format!("lios-suitekeys-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let profile = Profile::create(&root.join("profile")).unwrap();
        let dir = profile.modules_dir().join("notes");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("module.json"),
            r#"{"schema":1,"id":"notes","name":"Notes","version":"1.0.0","publisher":"P","servers":[{"name":"s","command":"python3"}],
                "secrets":[{"id":"NOTES_API_KEY","label":"Notes service key","help":"Under Developer settings."},{"id":"NOTES_TEAM","label":"Team","required":false}]}"#,
        )
        .unwrap();
        (root, profile)
    }

    /// Everything under `root`, as one text, to look for a value in.
    fn all_files(root: &std::path::Path) -> String {
        fn walk(dir: &std::path::Path, into: &mut String) {
            for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
                let path = entry.path();
                if path.is_dir() {
                    walk(&path, into);
                } else {
                    into.push_str(&String::from_utf8_lossy(&std::fs::read(&path).unwrap_or_default()));
                    into.push('\n');
                }
            }
        }
        let mut all = String::new();
        walk(root, &mut all);
        all
    }

    #[test]
    fn saving_a_key_puts_it_in_the_store_only_and_the_answer_says_saved_without_the_value() {
        let (root, profile) = world("save");
        let store = MemoryStore::default();
        let before = statuses(&profile, &store, &manifest_of(&profile, "notes").unwrap()).unwrap();
        assert!(before.iter().all(|k| !k.set));
        let after = save(&profile, &store, "notes", "NOTES_API_KEY", &format!("  {CANARY}  ")).unwrap();
        assert_eq!(after.iter().filter(|k| k.set).map(|k| k.id.as_str()).collect::<Vec<_>>(), ["NOTES_API_KEY"]);
        assert_eq!(store.get("notes", "NOTES_API_KEY").unwrap().as_deref(), Some(CANARY), "trimmed, in the store");
        let answer = serde_json::to_string(&after).unwrap();
        assert!(!answer.contains("CANARY") && !answer.to_lowercase().contains("value"), "the screen is never told the value: {answer}");
        let on_disk = all_files(&root);
        assert!(!on_disk.contains("CANARY"), "no file of ours holds the key:\n{on_disk}");
        assert_eq!(std::fs::read_to_string(profile.suite_state_dir("notes").join("keys-set")).unwrap(), "NOTES_API_KEY\n", "only the name is kept");
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn saving_a_key_never_makes_it_a_variable_of_the_running_program() {
        // The engine inherits this program's environment (and keeps a record of it on disk), and the AI's own commands can read it. Only a
        // development run with the in-memory store hands a key over that way; a real run reads the password store in the gateway.
        assert!(!secrets::dev_store_selected(), "this test must run the way a real run does");
        let (root, profile) = world("env");
        let store = MemoryStore::default();
        save(&profile, &store, "notes", "NOTES_API_KEY", CANARY).unwrap();
        let leaked: Vec<String> = std::env::vars().filter(|(k, v)| v.contains("CANARY") || k.starts_with("LIOS_DEV_SUITE_SECRET")).map(|(k, _)| k).collect();
        assert!(leaked.is_empty(), "the key became a variable: {leaked:?}");
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn removing_a_key_takes_it_out_of_the_store_and_the_suite_needs_it_again() {
        let (root, profile) = world("remove");
        let store = MemoryStore::default();
        save(&profile, &store, "notes", "NOTES_API_KEY", CANARY).unwrap();
        assert!(profile.missing_secrets(&manifest_of(&profile, "notes").unwrap()).is_empty());
        let after = remove(&profile, &store, "notes", "NOTES_API_KEY").unwrap();
        assert!(after.iter().all(|k| !k.set));
        assert_eq!(store.get("notes", "NOTES_API_KEY").unwrap(), None);
        let missing = profile.missing_secrets(&manifest_of(&profile, "notes").unwrap());
        assert_eq!(missing.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["NOTES_API_KEY"], "'Needs a key' is back");
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn a_wrong_suite_a_key_it_never_asked_for_and_a_bad_value_are_each_refused_in_plain_words_and_save_nothing() {
        let (root, profile) = world("refuse");
        let store = MemoryStore::default();
        assert!(save(&profile, &store, "nope", "NOTES_API_KEY", CANARY).unwrap_err().contains("not installed"));
        assert!(save(&profile, &store, "notes", "OTHER_KEY", CANARY).unwrap_err().contains("does not ask"));
        assert!(save(&profile, &store, "notes", "NOTES_API_KEY", "abc").unwrap_err().contains("too short"));
        assert!(save(&profile, &store, "notes", "NOTES_API_KEY", "  ").unwrap_err().contains("first"));
        assert_eq!(store.get("notes", "NOTES_API_KEY").unwrap(), None);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn a_key_removed_behind_the_apps_back_is_noticed_and_the_suite_is_not_started() {
        let (root, profile) = world("drift");
        let store = MemoryStore::default();
        let manifest = manifest_of(&profile, "notes").unwrap();
        save(&profile, &store, "notes", "NOTES_API_KEY", CANARY).unwrap();
        store.delete("notes", "NOTES_API_KEY").unwrap(); // someone cleaned the password store by hand
        assert!(reconcile(&profile, &store, &[&manifest]), "the list of saved names was out of date");
        assert!(!reconcile(&profile, &store, &[&manifest]), "and now agrees");
        let scan = profile.sync_modules().unwrap();
        assert_eq!(scan.needs_keys.len(), 1);
        assert!(scan.modules.is_empty());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn removing_a_suite_removes_its_keys() {
        let (root, profile) = world("gone");
        let store = MemoryStore::default();
        let manifest = manifest_of(&profile, "notes").unwrap();
        save(&profile, &store, "notes", "NOTES_API_KEY", CANARY).unwrap();
        remove_all(&profile, &store, &manifest);
        assert_eq!(store.get("notes", "NOTES_API_KEY").unwrap(), None);
        assert!(!profile.suite_state_dir("notes").join("keys-set").exists());
        let _ = std::fs::remove_dir_all(root);
    }
}
