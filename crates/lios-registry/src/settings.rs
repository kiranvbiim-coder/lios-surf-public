use std::{fs, io, path::Path};

use lios_engine::signing::{TrustStore, TrustedKey, unhex};
use serde::{Deserialize, Serialize};

/// What a person in Developer mode may set: where the Suite directory is, and (developer builds only) a file of extra keys
/// that may sign it. Kept in the profile, so it survives a restart.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RegistrySettings {
    pub url: String,
    pub trust_path: String,
}

impl RegistrySettings {
    /// A missing or unreadable file means nothing is set.
    pub fn load(file: &Path) -> Self {
        fs::read(file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    pub fn save(&self, file: &Path) -> io::Result<()> {
        if let Some(parent) = file.parent() {
            fs::create_dir_all(parent)?;
        }
        let temporary = file.with_extension("json.tmp");
        fs::write(&temporary, serde_json::to_vec_pretty(self).expect("serialisable"))?;
        fs::rename(&temporary, file)
    }

    /// What was saved wins; the environment (a developer's shell, a test run) only fills what is empty.
    pub fn resolved(&self, env_url: Option<&str>, env_trust_path: Option<&str>) -> Self {
        let pick = |saved: &str, env: Option<&str>| {
            let saved = saved.trim();
            if saved.is_empty() { env.map(str::trim).unwrap_or("").to_owned() } else { saved.to_owned() }
        };
        RegistrySettings { url: pick(&self.url, env_url), trust_path: pick(&self.trust_path, env_trust_path) }
    }

    /// The keys that may sign the directory. A shipping build (`release`) trusts only `built_in`, whatever the path says.
    /// A developer build reads `id=publickeyhex` lines from the path; a path that gives no key changes nothing.
    pub fn trust(&self, release: bool, built_in: TrustStore) -> TrustStore {
        let path = self.trust_path.trim();
        if release || path.is_empty() {
            return built_in;
        }
        let Ok(text) = fs::read_to_string(path) else {
            return built_in;
        };
        let keys: Vec<TrustedKey> = text
            .lines()
            .filter_map(|line| {
                let (id, hex) = line.split_once('=')?;
                let public = unhex(hex).and_then(|b| b.try_into().ok())?;
                Some(TrustedKey { id: id.trim().into(), publisher: id.trim().into(), public })
            })
            .collect();
        if keys.is_empty() { built_in } else { TrustStore::new(keys) }
    }
}
