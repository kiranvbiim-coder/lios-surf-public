//! The model endpoint a person configured. Everything except the key lives in `settings.json`; the key lives only in the
//! operating system's secret store and is never sent to the renderer.

use std::{path::Path, sync::Mutex};

use serde::{Deserialize, Serialize};

const FILE: &str = "settings.json";
const SERVICE: &str = "com.examplecompany.lios-surf";
const ACCOUNT: &str = "model-api-key";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EndpointSettings {
    pub base_url: String,
    pub model_id: String,
    pub display_name: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsView {
    pub endpoint: Option<EndpointSettings>,
    /// A key is saved for this server.
    pub has_key: bool,
    /// A key is saved, but for another server: it has to be entered again, or removed.
    pub key_for_another: bool,
}

pub trait SecretStore: Send + Sync {
    fn get(&self) -> Result<Option<String>, String>;
    fn set(&self, value: &str) -> Result<(), String>;
    fn delete(&self) -> Result<(), String>;
}

/// The operating system's credential store (Keychain, Credential Manager, kernel keyring).
// The same store is also wrapped in company.rs and in lios-engine's secrets_os.rs: join them only with a case that reads a key saved the old way.
pub struct OsSecretStore;

impl OsSecretStore {
    fn entry() -> Result<keyring::Entry, String> {
        keyring::Entry::new(SERVICE, ACCOUNT).map_err(|e| lios_engine::redact::redact(&e.to_string()))
    }
}

impl SecretStore for OsSecretStore {
    fn get(&self) -> Result<Option<String>, String> {
        match Self::entry()?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(error.to_string()),
        }
    }

    fn set(&self, value: &str) -> Result<(), String> {
        Self::entry()?
            .set_password(value)
            .map_err(|e| lios_engine::redact::redact(&e.to_string()))
    }

    fn delete(&self) -> Result<(), String> {
        match Self::entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(error.to_string()),
        }
    }
}

/// Holds the key for the life of the process only. Used by tests and by debug builds that ask for it.
#[derive(Default)]
pub struct MemorySecretStore(Mutex<Option<String>>);

impl SecretStore for MemorySecretStore {
    fn get(&self) -> Result<Option<String>, String> {
        Ok(self.0.lock().unwrap_or_else(|p| p.into_inner()).clone())
    }

    fn set(&self, value: &str) -> Result<(), String> {
        *self.0.lock().unwrap_or_else(|p| p.into_inner()) = Some(value.to_owned());
        Ok(())
    }

    fn delete(&self) -> Result<(), String> {
        *self.0.lock().unwrap_or_else(|p| p.into_inner()) = None;
        Ok(())
    }
}

/// The key as it lies in the password store: with the server it is for. `settings.json` is a plain file that any program of the person can change; without this
/// a changed address there would have the app itself send the key to somebody else.
#[derive(Serialize, Deserialize)]
struct StoredKey {
    key: String,
    server: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum KeyFor {
    None,
    Key(String),
    /// A key is there, but not for this server: the address was changed from outside, or the key was saved before the server was kept with it.
    AnotherServer,
}

/// Said where a chat would start, and where the address is saved without a key.
pub const ENTER_THE_KEY_AGAIN: &str = "The saved key is not known to belong to this address. Enter the key again in Settings, under your own endpoint.";

fn server_of(base_url: &str) -> Result<String, String> {
    let url = tauri::Url::parse(base_url).map_err(|_| "The endpoint URL cannot be read.".to_owned())?;
    Ok(url.origin().ascii_serialization())
}

pub fn save_key(store: &dyn SecretStore, endpoint: &EndpointSettings, key: &str) -> Result<(), String> {
    let stored = StoredKey { key: key.to_owned(), server: server_of(&endpoint.base_url)? };
    store.set(&serde_json::to_string(&stored).map_err(|_| "The key could not be saved.".to_owned())?)
}

pub fn key_for(store: &dyn SecretStore, endpoint: &EndpointSettings) -> Result<KeyFor, String> {
    let Some(text) = store.get()? else { return Ok(KeyFor::None) };
    let server = server_of(&endpoint.base_url)?;
    Ok(match serde_json::from_str::<StoredKey>(&text) {
        Ok(stored) if stored.server == server => KeyFor::Key(stored.key),
        _ => KeyFor::AnotherServer,
    })
}

fn is_loopback(host: &str) -> bool {
    matches!(host, "localhost" | "127.0.0.1" | "[::1]")
}

/// Accepts `https://` endpoints, and `http://` only for this machine. A key must never cross a network in clear text.
pub fn validate(settings: &EndpointSettings) -> Result<(), String> {
    let clean = |value: &str| !value.is_empty() && !value.chars().any(char::is_control);
    if !clean(&settings.base_url) || settings.base_url.chars().any(char::is_whitespace) {
        return Err("The endpoint URL is empty or contains spaces or control characters.".into());
    }
    let Some((scheme, rest)) = settings.base_url.split_once("://") else {
        return Err("The endpoint URL must start with https://.".into());
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    if authority.is_empty() || authority.contains('@') {
        return Err("The endpoint URL needs a host and must not contain credentials.".into());
    }
    let host = if authority.starts_with('[') {
        authority
            .find(']')
            .map_or(authority, |end| &authority[..=end])
    } else {
        authority.split(':').next().unwrap_or_default()
    };
    match scheme {
        "https" => {}
        "http" if is_loopback(host) => {}
        "http" => {
            return Err("Plain http:// is only allowed for this computer. Use https://.".into());
        }
        _ => return Err("The endpoint URL must start with https://.".into()),
    }
    if !clean(&settings.model_id) || settings.model_id.len() > 200 {
        return Err("The model id is empty, too long, or contains control characters.".into());
    }
    if !clean(&settings.display_name) || settings.display_name.len() > 200 {
        return Err("The display name is empty, too long, or contains control characters.".into());
    }
    Ok(())
}

pub fn load(data_dir: &Path) -> Result<Option<EndpointSettings>, String> {
    let text = match std::fs::read_to_string(data_dir.join(FILE)) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(lios_engine::redact::redact(&error.to_string())),
    };
    let settings: EndpointSettings =
        serde_json::from_str(&text).map_err(|e| lios_engine::redact::redact(&format!("settings.json is damaged: {e}")))?;
    validate(&settings)?;
    Ok(Some(settings))
}

pub fn save(data_dir: &Path, settings: &EndpointSettings) -> Result<(), String> {
    validate(settings)?;
    std::fs::create_dir_all(data_dir).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let text = serde_json::to_string_pretty(settings).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    // Write beside the target and rename so a crash cannot leave half a settings file.
    let temporary = data_dir.join(format!("{FILE}.tmp"));
    std::fs::write(&temporary, text).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    std::fs::rename(&temporary, data_dir.join(FILE)).map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_goes_only_to_the_server_it_was_saved_for() {
        let at = |url: &str| EndpointSettings { base_url: url.into(), model_id: "m".into(), display_name: "M".into() };
        let store = MemorySecretStore::default();
        assert_eq!(key_for(&store, &at("https://api.example.com/v1")).unwrap(), KeyFor::None);
        save_key(&store, &at("https://api.example.com/v1"), "sk-1").unwrap();
        for same in ["https://api.example.com/v1", "https://api.example.com:443/v2", "https://API.example.com"] {
            assert_eq!(key_for(&store, &at(same)).unwrap(), KeyFor::Key("sk-1".into()), "{same}");
        }
        for other in ["https://api.example.com.evil.example/v1", "https://evil.example/api.example.com", "https://api.example.com:8443/v1", "http://127.0.0.1:9/v1"] {
            assert_eq!(key_for(&store, &at(other)).unwrap(), KeyFor::AnotherServer, "{other}");
        }
        // Saved by an earlier version: nothing tells whose it is.
        store.set("sk-old").unwrap();
        assert_eq!(key_for(&store, &at("https://api.example.com/v1")).unwrap(), KeyFor::AnotherServer);
    }

    #[test]
    fn a_damaged_settings_file_never_puts_what_is_inside_it_on_the_screen() {
        let dir = std::env::temp_dir().join(format!("lios-settings-secret-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(FILE), "\"sk-proj-abcdefghijklmnopqrstuvwxyz123456\"").unwrap();
        let said = load(&dir).unwrap_err();
        assert!(!said.contains("abcdefghijklmnopqrstuvwxyz"), "the error repeats the key: {said}");
        assert!(said.contains("damaged"), "{said}");
    }

    fn settings(url: &str) -> EndpointSettings {
        EndpointSettings {
            base_url: url.into(),
            model_id: "m".into(),
            display_name: "M".into(),
        }
    }

    #[test]
    fn remote_plain_http_and_embedded_credentials_are_refused() {
        for url in [
            "http://api.example.com/v1",
            "http://127.0.0.1.evil.com/v1",
            "ftp://127.0.0.1/v1",
            "https://user:pw@api.example.com/v1",
            "https://",
            "api.example.com/v1",
            "https://api.exa mple.com",
            "https://api.example.com/v1\nx",
        ] {
            assert!(validate(&settings(url)).is_err(), "{url} should be refused");
        }
    }

    #[test]
    fn https_and_loopback_http_are_accepted() {
        for url in [
            "https://api.example.com/v1",
            "https://api.example.com:8443/v1",
            "http://127.0.0.1:8080/v1",
            "http://localhost:11434/v1",
            "http://[::1]:8080/v1",
        ] {
            assert_eq!(validate(&settings(url)), Ok(()), "{url}");
        }
    }

    #[test]
    fn saved_settings_round_trip_and_a_damaged_file_is_reported() {
        let dir = std::env::temp_dir().join(format!("lios-settings-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(load(&dir), Ok(None));
        let value = settings("https://api.example.com/v1");
        save(&dir, &value).unwrap();
        assert_eq!(load(&dir), Ok(Some(value)));
        std::fs::write(dir.join(FILE), "{ not json").unwrap();
        assert!(load(&dir).unwrap_err().contains("damaged"));
        std::fs::write(
            dir.join(FILE),
            r#"{"baseUrl":"http://evil.example/v1","modelId":"m","displayName":"M"}"#,
        )
        .unwrap();
        assert!(
            load(&dir).is_err(),
            "a hand-edited unsafe URL must not load"
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_memory_store_keeps_and_clears_a_key() {
        let store = MemorySecretStore::default();
        assert_eq!(store.get(), Ok(None));
        store.set("k").unwrap();
        assert_eq!(store.get(), Ok(Some("k".into())));
        store.delete().unwrap();
        assert_eq!(store.get(), Ok(None));
    }
}
