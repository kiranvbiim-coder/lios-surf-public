//! The Suite directory client. See docs/design-notes/K-suites-inside-the-app.md and decision 29.
//!
//! Verification order, nothing unpacked before step 3: (1) the index signature (and its end date and serial), (2) the
//! downloaded bytes' SHA-256 against the index entry, (3) the package's own signature when the host unpacks it.

use std::{collections::BTreeMap, path::PathBuf};

use lios_engine::signing::TrustStore;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Artifact {
    pub url: String,
    pub bytes: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LicenceInfo {
    /// `free` or `licensed`.
    pub kind: String,
    pub product: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Reaches {
    pub network: Vec<String>,
    /// `none`, `module-data` or `project`.
    pub files: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SuiteEntry {
    pub id: String,
    pub name: String,
    pub summary: String,
    pub version: String,
    pub min_app_version: String,
    pub licence: LicenceInfo,
    pub reaches: Reaches,
    #[serde(default)]
    pub packs: Vec<String>,
    /// Keyed by `darwin-arm64`, `darwin-x86_64`, `windows-x86_64`, `linux-x86_64`.
    pub platforms: BTreeMap<String, Artifact>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Index {
    pub schema: u32,
    /// Goes up with every index the publisher issues; an older one is refused.
    pub serial: u64,
    pub key_id: String,
    pub generated_at: String,
    pub issued_at: String,
    pub expires_at: String,
    pub suites: Vec<SuiteEntry>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Progress {
    pub done: u64,
    pub total: u64,
}

mod client;
mod error;
mod index;
mod settings;
mod version;
#[cfg(feature = "publish")]
pub mod publish;

pub use client::platform_key;
pub use error::RegistryError;
pub use index::{format_timestamp, parse_timestamp, verify_index};
pub use settings::RegistrySettings;

pub struct Registry {
    base_url: String,
    trust: TrustStore,
    cache_dir: PathBuf,
    agent: ureq::Agent,
    settings: client::Settings,
    lock: std::sync::Mutex<()>,
}

