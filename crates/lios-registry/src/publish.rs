//! The publisher's side: building and signing an index. Used by `lios-sign index`; never needed by the app.
use std::{
    collections::BTreeMap,
    fs,
    io::Read,
    path::{Path, PathBuf},
};

use ed25519_dalek::{Signer, SigningKey};
use lios_engine::{modules::Manifest, signing::hex};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::{
    Artifact, Index, LicenceInfo, Reaches, SuiteEntry,
    index::{SCHEMA, signed_bytes},
};

/// The index as pretty JSON with its `signature` added (Ed25519 over the canonical bytes of everything else).
pub fn sign_index(index: &Index, key: &SigningKey) -> Vec<u8> {
    let mut document = serde_json::to_value(index).expect("serialisable");
    let signature = hex(&key.sign(signed_bytes(&document).as_bytes()).to_bytes());
    document["signature"] = Value::String(signature);
    serde_json::to_vec_pretty(&document).expect("serialisable")
}

pub struct IndexOptions {
    pub key_id: String,
    pub serial: u64,
    /// Seconds since 1970 (the issue time).
    pub now: i64,
    pub valid_days: u32,
    /// Prefixed to each zip's file name; empty keeps the URLs relative to wherever the index is served.
    pub base_url: String,
    /// Used for every zip whose file name does not say which computer it is for.
    pub platform: Option<String>,
}

const PLATFORMS: &[&str] = &["darwin-arm64", "darwin-x86_64", "windows-x86_64", "linux-x86_64", "linux-arm64", "windows-arm64"];

fn platform_of(file_name: &str, fallback: &Option<String>) -> Result<String, String> {
    PLATFORMS
        .iter()
        .find(|p| file_name.contains(*p))
        .map(|p| (*p).to_owned())
        .or_else(|| fallback.clone())
        .ok_or_else(|| {
            format!("cannot tell which computer {file_name} is for: put one of {} in its name, or pass --platform", PLATFORMS.join(", "))
        })
}

fn read_manifest(zip_path: &Path) -> Result<Manifest, String> {
    let mut archive = zip::ZipArchive::new(fs::File::open(zip_path).map_err(|e| format!("{}: {e}", zip_path.display()))?)
        .map_err(|e| format!("{} is not a zip file: {e}", zip_path.display()))?;
    // module.json at the top, or inside the single top-level folder.
    let name = (0..archive.len())
        .filter_map(|i| archive.by_index(i).ok().map(|f| f.name().to_owned()))
        .find(|n| n == "module.json" || (n.ends_with("/module.json") && n.matches('/').count() == 1))
        .ok_or(format!("{} has no module.json", zip_path.display()))?;
    let mut text = String::new();
    archive.by_name(&name).map_err(|e| e.to_string())?.read_to_string(&mut text).map_err(|e| e.to_string())?;
    serde_json::from_str(&text).map_err(|e| format!("module.json in {} is not valid: {e}", zip_path.display()))
}

fn hash(path: &Path) -> Result<(String, u64), String> {
    let mut file = fs::File::open(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let (mut hasher, mut size, mut buffer) = (Sha256::new(), 0u64, vec![0u8; 1 << 16]);
    loop {
        let n = file.read(&mut buffer).map_err(|e| e.to_string())?;
        if n == 0 {
            return Ok((hex(&hasher.finalize()), size));
        }
        hasher.update(&buffer[..n]);
        size += n as u64;
    }
}

/// Reads each signed module zip (id, name, version, licence and reach come from its own `module.json`), measures it, and
/// returns the signed index. Zips of the same Suite for different computers share one entry and must agree on its details.
pub fn build_index(zips: &[PathBuf], key: &SigningKey, options: &IndexOptions) -> Result<Vec<u8>, String> {
    if zips.is_empty() {
        return Err("give at least one module zip".into());
    }
    let mut suites: BTreeMap<String, SuiteEntry> = BTreeMap::new();
    for zip_path in zips {
        let file_name = zip_path.file_name().and_then(|n| n.to_str()).ok_or("bad file name")?.to_owned();
        let platform = platform_of(&file_name, &options.platform)?;
        let manifest = read_manifest(zip_path)?;
        let (sha256, bytes) = hash(zip_path)?;
        let artifact = Artifact { url: format!("{}{file_name}", options.base_url), bytes, sha256 };
        let entry = SuiteEntry {
            id: manifest.id.clone(),
            name: manifest.name.clone(),
            summary: if manifest.description.trim().is_empty() { manifest.name.clone() } else { manifest.description.trim().to_owned() },
            version: manifest.version.clone(),
            min_app_version: manifest.min_app_version.clone().unwrap_or_else(|| "0.0.0".into()),
            licence: LicenceInfo {
                kind: match manifest.licence.kind {
                    lios_engine::modules::LicenceKind::Free => "free",
                    lios_engine::modules::LicenceKind::Licensed => "licensed",
                }
                .into(),
                product: manifest.licence.product.clone(),
            },
            reaches: Reaches {
                network: manifest.permissions.network.clone(),
                files: serde_json::to_value(manifest.permissions.files)
                    .ok()
                    .and_then(|v| v.as_str().map(str::to_owned))
                    .ok_or("unreadable file access")?,
            },
            packs: vec![],
            platforms: BTreeMap::new(),
        };
        let slot = suites.entry(manifest.id.clone()).or_insert_with(|| entry.clone());
        let same = (&slot.name, &slot.version, &slot.licence, &slot.reaches, &slot.min_app_version) == (&entry.name, &entry.version, &entry.licence, &entry.reaches, &entry.min_app_version);
        if !same {
            return Err(format!("{file_name} disagrees with another zip of '{}' about its version, licence or reach", manifest.id));
        }
        if slot.platforms.insert(platform.clone(), artifact).is_some() {
            return Err(format!("two zips of '{}' are for {platform}", manifest.id));
        }
    }
    let issued = crate::format_timestamp(options.now);
    let index = Index {
        schema: SCHEMA,
        serial: options.serial,
        key_id: options.key_id.clone(),
        generated_at: issued.clone(),
        issued_at: issued,
        expires_at: crate::format_timestamp(options.now + i64::from(options.valid_days) * 86_400),
        suites: suites.into_values().collect(),
    };
    Ok(sign_index(&index, key))
}
