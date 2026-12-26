//! Who made a module, whether it is intact, and whether it may run: signed packages and offline licence files.
//!
//! * A **package** carries `module.files.json` (path, size and SHA-256 of every file) and `module.sig.json` (an Ed25519
//!   signature over the exact bytes of the first). Changing, adding or removing any file breaks verification.
//! * A **licence file** is a signed statement: this product, for this licensee, from this day until that day. It is
//!   checked offline. After the end day there is a 30-day grace period (it still runs, with a warning); after that the
//!   module stops being given to the AI, while the person's data stays readable and exportable.
//! * Keys: the app trusts the public keys in [`TrustStore::builtin`]. The private keys stay with the publisher
//!   (`lios-sign`); nothing in the app can sign.

use std::{
    fs,
    io::{self, Read},
    path::Path,
};

use ed25519_dalek::{Signature, Signer, SigningKey, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::modules::{LicenceKind, Manifest};

pub const FILES_NAME: &str = "module.files.json";
pub const SIG_NAME: &str = "module.sig.json";
/// Days a licence keeps working after it ends.
pub const GRACE_DAYS: i64 = 30;
/// LiOS-Surf's own licence has no grace period (owner decision 20 Dec, DECISIONS 30): read-only the day after it ends. Suite licences keep [`GRACE_DAYS`] (DECISIONS 32).
pub const PRODUCT_GRACE_DAYS: i64 = 0;
/// The product name inside LiOS-Surf's own licence file (`licences/lios-pi.lios-licence`).
pub const PRODUCT_LICENCE: &str = "lios-pi";

/// Public keys the shipped app trusts: (key id, publisher name, public key as 64 hex characters). The private halves stay with the
/// publisher (`lios-sign keygen --keychain`; backup in docs/KEY-BACKUP.md). Never put a private key here.
/// `limuria-suites-2026`: fingerprint (first 16 hex of the SHA-256 of the key bytes) 837523a165e59717.
pub const BUILTIN_KEYS: &[(&str, &str, &str)] = &[(
    "limuria-suites-2026",
    "Example Company",
    "e315f7cfd052863027f61eceaf26fb07a78f485b81f02b6f0f96861e2beb3135",
)];

#[derive(Debug, Clone)]
pub struct TrustedKey {
    pub id: String,
    pub publisher: String,
    pub public: [u8; 32],
}

#[derive(Debug, Clone, Default)]
pub struct TrustStore {
    keys: Vec<TrustedKey>,
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn unhex(text: &str) -> Option<Vec<u8>> {
    let text = text.trim();
    if !text.len().is_multiple_of(2) || !text.is_ascii() {
        return None;
    }
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).ok())
        .collect()
}

impl TrustStore {
    pub fn new(keys: Vec<TrustedKey>) -> Self {
        Self { keys }
    }

    /// The keys built into the app. Debug builds also read `LIOS_DEV_TRUST_KEYS` (`id=hexpublickey;id2=...`) so a
    /// developer can try signed modules before the real keys exist; release builds ignore it.
    pub fn builtin() -> Self {
        let mut keys: Vec<TrustedKey> = BUILTIN_KEYS
            .iter()
            .filter_map(|(id, publisher, key)| {
                Some(TrustedKey {
                    id: (*id).to_owned(),
                    publisher: (*publisher).to_owned(),
                    public: unhex(key)?.try_into().ok()?,
                })
            })
            .collect();
        #[cfg(debug_assertions)]
        if let Ok(extra) = std::env::var("LIOS_DEV_TRUST_KEYS") {
            for pair in extra.split(';') {
                if let Some((id, key)) = pair.split_once('=')
                    && let Some(public) = unhex(key).and_then(|k| k.try_into().ok())
                {
                    keys.push(TrustedKey {
                        id: id.trim().to_owned(),
                        publisher: format!("{} (developer key)", id.trim()),
                        public,
                    });
                }
            }
        }
        Self { keys }
    }

    pub fn find(&self, id: &str) -> Option<&TrustedKey> {
        self.keys.iter().find(|k| k.id == id)
    }
}

#[derive(Debug, thiserror::Error)]
pub enum SignError {
    #[error("{0}")]
    Invalid(String),
    #[error("{0}")]
    Io(#[from] io::Error),
}

// ---------------------------------------------------------------- packages

#[derive(Serialize, Deserialize)]
struct FileEntry {
    path: String,
    sha256: String,
    size: u64,
}

#[derive(Serialize, Deserialize)]
struct FileList {
    files: Vec<FileEntry>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SigFile {
    key_id: String,
    algorithm: String,
    signature: String,
}

fn hash_file(path: &Path) -> io::Result<(String, u64)> {
    let mut file = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 1 << 16];
    let mut size = 0;
    loop {
        let n = file.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        hasher.update(&buffer[..n]);
        size += n as u64;
    }
    Ok((hex(&hasher.finalize()), size))
}

fn walk(root: &Path, dir: &Path, out: &mut Vec<FileEntry>) -> Result<(), SignError> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let relative = entry
            .path()
            .strip_prefix(root)
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/");
        if kind.is_symlink() {
            return Err(SignError::Invalid(format!(
                "'{relative}' is a link; modules may not contain links"
            )));
        }
        if kind.is_dir() {
            walk(root, &entry.path(), out)?;
        } else if relative != FILES_NAME && relative != SIG_NAME {
            let (sha256, size) = hash_file(&entry.path())?;
            out.push(FileEntry {
                path: relative,
                sha256,
                size,
            });
        }
    }
    Ok(())
}

fn file_list(folder: &Path) -> Result<Vec<FileEntry>, SignError> {
    let mut files = Vec::new();
    walk(folder, folder, &mut files)?;
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(files)
}

/// Writes `module.files.json` and `module.sig.json` into `folder`, replacing any earlier ones.
pub fn sign_module(folder: &Path, key: &SigningKey, key_id: &str) -> Result<(), SignError> {
    let list = serde_json::to_string(&FileList {
        files: file_list(folder)?,
    })
    .expect("serialisable");
    let signature = key.sign(list.as_bytes());
    let sig = SigFile {
        key_id: key_id.to_owned(),
        algorithm: "ed25519".into(),
        signature: hex(&signature.to_bytes()),
    };
    fs::write(folder.join(FILES_NAME), &list)?;
    fs::write(
        folder.join(SIG_NAME),
        serde_json::to_string_pretty(&sig).expect("serialisable"),
    )?;
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verification {
    /// No signature files.
    Unsigned,
    /// Signed by a key the app trusts, and every file matches.
    Verified { key_id: String, publisher: String },
    /// Signed, but by a key this app does not know.
    UnknownKey { key_id: String },
    /// Signature or files do not match: damaged or changed after signing. Never installable.
    Tampered(String),
}

/// The signature over the file list, by a key this app trusts: what it lists, and whose key signed it.
fn signed_list<'t>(folder: &Path, trust: &'t TrustStore) -> Result<(String, &'t TrustedKey, FileList), Verification> {
    let (Ok(list_bytes), Ok(sig_text)) = (
        fs::read(folder.join(FILES_NAME)),
        fs::read_to_string(folder.join(SIG_NAME)),
    ) else {
        // One of the two without the other is a damaged signature, not an unsigned module.
        return Err(if folder.join(FILES_NAME).exists() || folder.join(SIG_NAME).exists() {
            Verification::Tampered("the signature files are incomplete".into())
        } else {
            Verification::Unsigned
        });
    };
    let Ok(sig) = serde_json::from_str::<SigFile>(&sig_text) else {
        return Err(Verification::Tampered("module.sig.json is not readable".into()));
    };
    if sig.algorithm != "ed25519" {
        return Err(Verification::Tampered(format!("unknown signature type '{}'", sig.algorithm)));
    }
    let Some(key) = trust.find(&sig.key_id) else {
        return Err(Verification::UnknownKey { key_id: sig.key_id });
    };
    let signature = unhex(&sig.signature).and_then(|b| Signature::from_slice(&b).ok());
    let verifying = VerifyingKey::from_bytes(&key.public);
    match (signature, verifying) {
        (Some(signature), Ok(verifying)) if verifying.verify(&list_bytes, &signature).is_ok() => {}
        _ => return Err(Verification::Tampered("the signature does not match the file list".into())),
    }
    let Ok(listed) = serde_json::from_slice::<FileList>(&list_bytes) else {
        return Err(Verification::Tampered("module.files.json is not readable".into()));
    };
    Ok((sig.key_id, key, listed))
}

/// Whose files stand under `part` of an installed module, checked now: every one as it was signed, none added, none gone. For what is read
/// long after the install and speaks to the AI (a Suite's skills), without reading the whole module again.
pub fn verify_part(folder: &Path, part: &str, trust: &TrustStore) -> Option<String> {
    let (_, key, listed) = signed_list(folder, trust).ok()?;
    let mut actual = Vec::new();
    walk(folder, &folder.join(part), &mut actual).ok()?;
    let under = format!("{part}/");
    let expected: std::collections::BTreeMap<&str, &FileEntry> = listed.files.iter().filter(|f| f.path.starts_with(&under)).map(|f| (f.path.as_str(), f)).collect();
    let same = actual.len() == expected.len() && actual.iter().all(|f| expected.get(f.path.as_str()).is_some_and(|e| e.sha256 == f.sha256 && e.size == f.size));
    same.then(|| key.publisher.clone())
}

/// Checks a module folder: the signature, then every file against the signed list.
pub fn verify_module(folder: &Path, trust: &TrustStore) -> Verification {
    let (key_id, key, listed) = match signed_list(folder, trust) {
        Ok(signed) => signed,
        Err(why) => return why,
    };
    let actual = match file_list(folder) {
        Ok(actual) => actual,
        Err(e) => return Verification::Tampered(e.to_string()),
    };
    let expected: std::collections::BTreeMap<&str, &FileEntry> =
        listed.files.iter().map(|f| (f.path.as_str(), f)).collect();
    for file in &actual {
        match expected.get(file.path.as_str()) {
            None => {
                return Verification::Tampered(format!("'{}' was added after signing", file.path));
            }
            Some(e) if e.sha256 != file.sha256 || e.size != file.size => {
                return Verification::Tampered(format!(
                    "'{}' was changed after signing",
                    file.path
                ));
            }
            Some(_) => {}
        }
    }
    let present: std::collections::BTreeSet<&str> =
        actual.iter().map(|f| f.path.as_str()).collect();
    if let Some(missing) = expected.keys().find(|p| !present.contains(*p)) {
        return Verification::Tampered(format!("'{missing}' is missing"));
    }
    Verification::Verified {
        key_id,
        publisher: key.publisher.clone(),
    }
}

// ---------------------------------------------------------------- licences

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Licence {
    pub product: String,
    pub licensee: String,
    /// First day it is valid, `YYYY-MM-DD`.
    pub issued_at: String,
    /// Last day it is valid, `YYYY-MM-DD`.
    pub not_after: String,
    pub seats: Option<u32>,
    pub id: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Envelope {
    payload: String,
    key_id: String,
    signature: String,
}

pub fn sign_licence(licence: &Licence, key: &SigningKey, key_id: &str) -> String {
    let payload = serde_json::to_string(licence).expect("serialisable");
    let signature = hex(&key.sign(payload.as_bytes()).to_bytes());
    serde_json::to_string_pretty(&Envelope {
        payload,
        key_id: key_id.to_owned(),
        signature,
    })
    .expect("serialisable")
}

pub fn verify_licence(text: &str, trust: &TrustStore) -> Result<Licence, String> {
    let envelope: Envelope =
        serde_json::from_str(text).map_err(|_| "the licence file is not readable".to_owned())?;
    let key = trust.find(&envelope.key_id).ok_or_else(|| {
        format!(
            "it is signed with key '{}', which this app does not trust",
            envelope.key_id
        )
    })?;
    let signature = unhex(&envelope.signature)
        .and_then(|b| Signature::from_slice(&b).ok())
        .ok_or("the signature is not valid")?;
    VerifyingKey::from_bytes(&key.public)
        .ok()
        .filter(|v| v.verify(envelope.payload.as_bytes(), &signature).is_ok())
        .ok_or("the signature does not match: the file was changed or is not from the publisher")?;
    serde_json::from_str(&envelope.payload)
        .map_err(|e| format!("the licence content is not valid: {e}"))
}

/// Days since 1970-01-01 for a calendar date (proleptic Gregorian).
pub fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// `YYYY-MM-DD` to days since 1970; `None` for anything that is not a real date.
pub fn parse_date(text: &str) -> Option<i64> {
    let mut parts = text.split('-');
    let (y, m, d) = (parts.next()?, parts.next()?, parts.next()?);
    if parts.next().is_some() || y.len() != 4 || m.len() != 2 || d.len() != 2 {
        return None;
    }
    let (y, m, d): (i64, i64, i64) = (y.parse().ok()?, m.parse().ok()?, d.parse().ok()?);
    let days = days_from_civil(y, m, d);
    // Reject 2026-02-31 and friends: the date must survive the round trip.
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let longest = [
        31,
        if leap { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    ((1..=12).contains(&m) && d >= 1 && d <= longest[(m - 1) as usize]).then_some(days)
}

pub fn system_today() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| (d.as_secs() / 86_400) as i64)
}

/// Why LiOS-Surf's own licence makes everything read-only.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProductLapse {
    /// The licence has ended (no grace period), or the file is not a genuine licence.
    Ended,
    /// A licence was imported before, but its file or the host's record of it is gone or cannot be checked.
    NotFound,
    /// The computer's clock is more than a day behind the latest time the app has seen.
    ClockBack,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum LicenceState {
    /// Included with the app.
    Free,
    Valid {
        days_left: i64,
        licensee: String,
    },
    /// Ended, still running for `days_left` more days.
    Grace {
        days_left: i64,
        licensee: String,
    },
    /// Ended and past the grace period: not given to the AI; data stays readable and exportable.
    Expired {
        days_ago: i64,
    },
    Missing,
    Invalid {
        reason: String,
    },
}

impl LicenceState {
    /// Whether the module is given to the AI.
    pub fn active(&self) -> bool {
        matches!(self, Self::Free | Self::Valid { .. } | Self::Grace { .. })
    }
}

/// The state of a module's licence on day `today` (days since 1970), given the licence file's text if there is one.
pub fn licence_state(
    manifest: &Manifest,
    file: Option<&str>,
    trust: &TrustStore,
    today: i64,
) -> LicenceState {
    if manifest.licence.kind != LicenceKind::Licensed {
        return LicenceState::Free;
    }
    let Some(text) = file else {
        return LicenceState::Missing;
    };
    state_from_text(manifest.licence.product.as_deref(), text, trust, today)
}

/// The state of one signed licence text that must be for `product`. Everything that cannot be proved genuine is `Invalid`.
fn state_from_text(product: Option<&str>, text: &str, trust: &TrustStore, today: i64) -> LicenceState {
    let invalid = |reason: &str| LicenceState::Invalid {
        reason: reason.to_owned(),
    };
    let licence = match verify_licence(text, trust) {
        Ok(licence) => licence,
        Err(reason) => return LicenceState::Invalid { reason },
    };
    if Some(licence.product.as_str()) != product {
        return invalid(&format!(
            "it is a licence for '{}', not for this module",
            licence.product
        ));
    }
    let (Some(from), Some(until)) = (
        parse_date(&licence.issued_at),
        parse_date(&licence.not_after),
    ) else {
        return invalid("its dates are not valid");
    };
    if until < from {
        return invalid("it ends before it starts");
    }
    if today < from {
        return invalid(&format!(
            "it starts on {}; check the computer's date",
            licence.issued_at
        ));
    }
    let left = until - today;
    if left >= 0 {
        LicenceState::Valid {
            days_left: left,
            licensee: licence.licensee,
        }
    } else if -left <= GRACE_DAYS {
        LicenceState::Grace {
            days_left: GRACE_DAYS + left,
            licensee: licence.licensee,
        }
    } else {
        LicenceState::Expired { days_ago: -left }
    }
}

// ---------------------------------------------------------------- the app's licence folder

impl crate::profile::Profile {
    /// `<app data>/licences/`: one `<product>.lios-licence` file per licensed product.
    pub fn licences_dir(&self) -> std::path::PathBuf {
        self.root().parent().unwrap_or(self.root()).join("licences")
    }

    fn licence_file(&self, product: &str) -> std::path::PathBuf {
        self.licences_dir().join(format!("{product}.lios-licence"))
    }

    /// Today as the licence check sees it. The newest day ever seen is remembered, so setting the computer's clock back
    /// does not bring an ended licence back to life (a day of slack covers time zones).
    pub fn licence_today(&self) -> i64 {
        let marker = self.licences_dir().join(".clock");
        let seen: i64 = fs::read_to_string(&marker)
            .ok()
            .and_then(|t| t.trim().parse().ok())
            .unwrap_or(0);
        let now = system_today();
        if now > seen {
            // An old day that stays lets the clock be set back that far.
            crate::unwaited::or_log("note today's date for the licences", fs::create_dir_all(self.licences_dir()).and_then(|()| fs::write(&marker, now.to_string())));
            now
        } else if now < seen - 1 {
            seen
        } else {
            now.max(seen)
        }
    }

    /// The licence state of one module on `today`.
    pub fn module_licence_state(
        &self,
        manifest: &Manifest,
        trust: &TrustStore,
        today: i64,
    ) -> LicenceState {
        let text = manifest
            .licence
            .product
            .as_deref()
            .and_then(|product| fs::read_to_string(self.licence_file(product)).ok());
        licence_state(manifest, text.as_deref(), trust, today)
    }

    /// The state of LiOS-Surf's own licence file alone. No file = `Missing`; a file that cannot be proved genuine is `Invalid`.
    /// (Whether a missing file means "never had one" or "removed" is decided by the host's record: see [`Self::product_licence_lapse_at`].)
    pub fn product_licence_state(&self, trust: &TrustStore, today: i64) -> LicenceState {
        match fs::read_to_string(self.licence_file(PRODUCT_LICENCE)) {
            Ok(text) => match state_from_text(Some(PRODUCT_LICENCE), &text, trust, today) {
                // The shared check gives a Suite's 30 days; the product's own licence gets none.
                LicenceState::Grace { days_left, .. } => LicenceState::Expired { days_ago: GRACE_DAYS - days_left - PRODUCT_GRACE_DAYS },
                other => other,
            },
            Err(e) if e.kind() == io::ErrorKind::NotFound => LicenceState::Missing,
            Err(_) => LicenceState::Invalid { reason: "the licence file cannot be read".to_owned() },
        }
    }

    /// Whether the licence FILE alone has ended past its grace month, or is not a genuine licence (an edited end date, another
    /// publisher's signature). No file is not a lapse here; the record of an earlier import makes it one (see [`Self::product_licence_lapse_at`]).
    pub fn product_licence_lapsed_at(&self, trust: &TrustStore, today: i64) -> bool {
        matches!(self.product_licence_state(trust, today), LicenceState::Expired { .. } | LicenceState::Invalid { .. })
    }

    /// Why LiOS-Surf must be read-only on its own licence, at `now` (seconds since 1970), or `None`. `store` keeps the key of the host's
    /// licence record. Once a product licence has been imported (the host's tamper-evident record says so):
    /// * the licence file missing is a lapse, not "never had one";
    /// * a record that was removed, edited or cannot be checked is a lapse;
    /// * a clock more than a day behind the latest time the app has seen is a lapse (setting the clock back does not extend a licence);
    /// * otherwise the licence file decides (ended, or not genuine = lapse).
    ///
    /// Before any import there is no record and an absent file is the unlicensed state, which is not a lapse.
    pub fn product_licence_lapse_at(&self, trust: &TrustStore, now: u64, store: &dyn crate::secrets::SuiteSecretStore) -> Option<ProductLapse> {
        use crate::licence_record::{CLOCK_SLACK_SECS, Standing, advance, standing};
        let dir = self.licences_dir();
        let mut today = (now / 86_400) as i64;
        let imported = match standing(&dir, store) {
            Standing::Unverifiable => return Some(ProductLapse::NotFound),
            Standing::NeverImported => false,
            Standing::Imported { last_seen } => {
                if now.saturating_add(CLOCK_SLACK_SECS) < last_seen {
                    return Some(ProductLapse::ClockBack);
                }
                advance(&dir, store, last_seen, now);
                today = today.max((last_seen / 86_400) as i64);
                true
            }
        };
        match self.product_licence_state(trust, today) {
            LicenceState::Expired { .. } | LicenceState::Invalid { .. } => Some(ProductLapse::Ended),
            LicenceState::Missing if imported => Some(ProductLapse::NotFound),
            _ => None,
        }
    }

    /// [`Self::product_licence_lapse_at`] with the app's keys, the real clock and the host's key store. Read at every change attempt.
    pub fn product_licence_lapse(&self) -> Option<ProductLapse> {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
        let dir = self.licences_dir();
        self.product_licence_lapse_at(&TrustStore::builtin(), now, &*crate::licence_record::host_store(&dir))
    }

    pub fn product_licence_lapsed(&self) -> bool {
        self.product_licence_lapse().is_some()
    }

    /// Checks a licence file and, if it is genuine, keeps it for its product. Returns what it says.
    pub fn import_licence(&self, source: &Path, trust: &TrustStore) -> Result<Licence, String> {
        let text = fs::read_to_string(source)
            .map_err(|e| format!("the licence file cannot be read: {e}"))?;
        let licence = verify_licence(&text, trust)?;
        if licence.product.is_empty()
            || !licence
                .product
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        {
            return Err("the licence names a product that is not valid".into());
        }
        fs::create_dir_all(self.licences_dir()).map_err(|e| e.to_string())?;
        let target = self.licence_file(&licence.product);
        let before = fs::read(&target).ok();
        fs::write(&target, text).map_err(|e| e.to_string())?;
        if licence.product == PRODUCT_LICENCE {
            // From now on a missing file is a lapse, not "never had one". If the record cannot be kept, nothing is kept.
            let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
            let dir = self.licences_dir();
            if let Err(why) = crate::licence_record::record_import(&dir, &*crate::licence_record::host_store(&dir), now) {
                match before {
                    Some(old) => drop(fs::write(&target, old)),
                    None => drop(fs::remove_file(&target)),
                }
                return Err(why);
            }
        }
        Ok(licence)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::Manifest;

    fn key(seed: u8) -> SigningKey {
        SigningKey::from_bytes(&[seed; 32])
    }

    fn trust() -> TrustStore {
        TrustStore::new(vec![TrustedKey {
            id: "limuria-test".into(),
            publisher: "Example Company".into(),
            public: key(7).verifying_key().to_bytes(),
        }])
    }

    fn folder(name: &str) -> std::path::PathBuf {
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("lios-sig-{name}-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("bin")).unwrap();
        fs::write(dir.join("module.json"), "{}").unwrap();
        fs::write(dir.join("bin/tool"), "program").unwrap();
        fs::write(dir.join("data.txt"), "data").unwrap();
        dir
    }

    fn signed(name: &str) -> std::path::PathBuf {
        let dir = folder(name);
        sign_module(&dir, &key(7), "limuria-test").unwrap();
        dir
    }

    fn tampered(v: Verification) -> String {
        match v {
            Verification::Tampered(why) => why,
            other => panic!("expected tampering, got {other:?}"),
        }
    }

    #[test]
    fn the_licence_state_reaches_the_window_with_the_field_names_it_reads() {
        // The window reads daysLeft and daysAgo; snake_case names made it print "undefined more days".
        let grace = serde_json::to_value(LicenceState::Grace { days_left: 29, licensee: "A".into() }).unwrap();
        assert_eq!(grace, serde_json::json!({"state": "grace", "daysLeft": 29, "licensee": "A"}));
        let valid = serde_json::to_value(LicenceState::Valid { days_left: 3, licensee: "A".into() }).unwrap();
        assert_eq!(valid, serde_json::json!({"state": "valid", "daysLeft": 3, "licensee": "A"}));
        let expired = serde_json::to_value(LicenceState::Expired { days_ago: 31 }).unwrap();
        assert_eq!(expired, serde_json::json!({"state": "expired", "daysAgo": 31}));
    }

    #[test]
    fn a_signed_package_verifies_and_any_change_to_it_does_not() {
        let dir = signed("verify");
        assert_eq!(
            verify_module(&dir, &trust()),
            Verification::Verified {
                key_id: "limuria-test".into(),
                publisher: "Example Company".into()
            }
        );
        assert_eq!(
            verify_module(&folder("plain"), &trust()),
            Verification::Unsigned
        );

        fs::write(dir.join("bin/tool"), "programX").unwrap();
        assert!(tampered(verify_module(&dir, &trust())).contains("'bin/tool' was changed"));
        fs::write(dir.join("bin/tool"), "program").unwrap();
        assert!(
            matches!(verify_module(&dir, &trust()), Verification::Verified { .. }),
            "putting it back restores it"
        );

        fs::write(dir.join("extra.sh"), "evil").unwrap();
        assert!(tampered(verify_module(&dir, &trust())).contains("'extra.sh' was added"));
        fs::remove_file(dir.join("extra.sh")).unwrap();

        fs::remove_file(dir.join("data.txt")).unwrap();
        assert!(tampered(verify_module(&dir, &trust())).contains("'data.txt' is missing"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn forged_or_half_removed_signatures_are_tampering_not_unsigned() {
        // The attacker edits a file and rewrites the file list to match: the signature no longer fits the list.
        let dir = signed("forge");
        fs::write(dir.join("bin/tool"), "evil").unwrap();
        let (hash, size) = hash_file(&dir.join("bin/tool")).unwrap();
        let list = fs::read_to_string(dir.join(FILES_NAME)).unwrap();
        let old_hash = hash_file(&{
            let other = folder("orig");
            other.join("bin/tool")
        })
        .unwrap()
        .0;
        fs::write(
            dir.join(FILES_NAME),
            list.replace(&old_hash, &hash)
                .replace("\"size\":7", &format!("\"size\":{size}")),
        )
        .unwrap();
        assert!(tampered(verify_module(&dir, &trust())).contains("signature does not match"));

        // Signed by a different private key but claiming the trusted id.
        let imposter = folder("imposter");
        sign_module(&imposter, &key(9), "limuria-test").unwrap();
        assert!(tampered(verify_module(&imposter, &trust())).contains("signature does not match"));

        // Only one of the two signature files left.
        let half = signed("half");
        fs::remove_file(half.join(SIG_NAME)).unwrap();
        assert!(tampered(verify_module(&half, &trust())).contains("incomplete"));

        // A real signature from a key the app does not know is "unknown", not "tampered".
        let stranger = folder("stranger");
        sign_module(&stranger, &key(9), "someone-else").unwrap();
        assert_eq!(
            verify_module(&stranger, &trust()),
            Verification::UnknownKey {
                key_id: "someone-else".into()
            }
        );
        for d in [dir, imposter, half, stranger] {
            let _ = fs::remove_dir_all(d);
        }
    }

    fn manifest(licensed: bool, product: &str) -> Manifest {
        let licence = if licensed {
            format!(r#","licence":{{"kind":"licensed","product":"{product}"}}"#)
        } else {
            String::new()
        };
        serde_json::from_str(&format!(
            r#"{{"schema":1,"id":"fin","name":"F","version":"1.0.0","publisher":"P"{licence},"servers":[{{"name":"s","command":"x"}}]}}"#
        ))
        .unwrap()
    }

    fn licence(product: &str, from: &str, until: &str) -> Licence {
        Licence {
            product: product.into(),
            licensee: "Acme LLP".into(),
            issued_at: from.into(),
            not_after: until.into(),
            seats: Some(5),
            id: None,
        }
    }

    #[test]
    fn dates_are_real_dates() {
        assert_eq!(parse_date("1970-01-01"), Some(0));
        assert_eq!(parse_date("2000-03-01"), Some(11_017));
        assert!(parse_date("2024-02-29").is_some());
        for bad in [
            "2026-02-29",
            "2026-02-31",
            "2026-13-01",
            "2026-00-10",
            "2026-1-1",
            "26-01-01",
            "2026-01-01-01",
            "",
            "yesterday",
        ] {
            assert_eq!(parse_date(bad), None, "{bad}");
        }
        assert_eq!(
            parse_date("2026-12-31").unwrap() - parse_date("2026-01-01").unwrap(),
            364
        );
    }

    #[test]
    fn a_licence_is_valid_until_its_last_day_then_runs_on_for_a_month_then_stops() {
        let m = manifest(true, "finance");
        let file = sign_licence(
            &licence("finance", "2026-01-01", "2026-12-31"),
            &key(7),
            "limuria-test",
        );
        let last = parse_date("2026-12-31").unwrap();
        let at = |day: i64| licence_state(&m, Some(&file), &trust(), day);
        assert_eq!(
            at(last - 10),
            LicenceState::Valid {
                days_left: 10,
                licensee: "Acme LLP".into()
            }
        );
        assert_eq!(
            at(last),
            LicenceState::Valid {
                days_left: 0,
                licensee: "Acme LLP".into()
            },
            "the last day still counts"
        );
        assert_eq!(
            at(last + 1),
            LicenceState::Grace {
                days_left: 29,
                licensee: "Acme LLP".into()
            }
        );
        assert_eq!(
            at(last + 30),
            LicenceState::Grace {
                days_left: 0,
                licensee: "Acme LLP".into()
            }
        );
        assert_eq!(at(last + 31), LicenceState::Expired { days_ago: 31 });
        assert!(at(last + 30).active() && !at(last + 31).active());
        assert!(
            matches!(
                at(parse_date("2025-12-31").unwrap()),
                LicenceState::Invalid { .. }
            ),
            "not yet valid"
        );
    }

    #[test]
    fn a_licence_that_is_missing_forged_for_another_product_or_unknown_never_unlocks_the_module() {
        let m = manifest(true, "finance");
        let today = parse_date("2026-06-01").unwrap();
        assert_eq!(
            licence_state(&m, None, &trust(), today),
            LicenceState::Missing
        );
        assert_eq!(
            licence_state(&manifest(false, ""), None, &trust(), today),
            LicenceState::Free
        );
        let good = sign_licence(
            &licence("finance", "2026-01-01", "2026-12-31"),
            &key(7),
            "limuria-test",
        );
        // Extending the end date by hand breaks the signature.
        let edited = good.replace("2026-12-31", "2099-12-31");
        assert!(
            matches!(licence_state(&m, Some(&edited), &trust(), today), LicenceState::Invalid { reason } if reason.contains("signature does not match"))
        );
        let other_product = sign_licence(
            &licence("crm", "2026-01-01", "2026-12-31"),
            &key(7),
            "limuria-test",
        );
        assert!(
            matches!(licence_state(&m, Some(&other_product), &trust(), today), LicenceState::Invalid { reason } if reason.contains("'crm'"))
        );
        let stranger = sign_licence(
            &licence("finance", "2026-01-01", "2026-12-31"),
            &key(9),
            "someone-else",
        );
        assert!(
            matches!(licence_state(&m, Some(&stranger), &trust(), today), LicenceState::Invalid { reason } if reason.contains("does not trust"))
        );
        assert!(matches!(
            licence_state(&m, Some("garbage"), &trust(), today),
            LicenceState::Invalid { .. }
        ));
        let backwards = sign_licence(
            &licence("finance", "2026-12-31", "2026-01-01"),
            &key(7),
            "limuria-test",
        );
        assert!(matches!(
            licence_state(&m, Some(&backwards), &trust(), today),
            LicenceState::Invalid { .. }
        ));
    }

    #[test]
    fn setting_the_clock_back_does_not_revive_an_ended_licence() {
        let root = std::env::temp_dir().join(format!("lios-clock-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let profile = crate::profile::Profile::create(&root.join("profile")).unwrap();
        let now = system_today();
        assert_eq!(profile.licence_today(), now);
        // The computer has seen a day 100 days in the future (an earlier run), then the clock is wound back.
        fs::write(
            profile.licences_dir().join(".clock"),
            (now + 100).to_string(),
        )
        .unwrap();
        assert_eq!(profile.licence_today(), now + 100);
        // Ordinary one-day jitter between time zones is not an attack.
        fs::write(profile.licences_dir().join(".clock"), (now + 1).to_string()).unwrap();
        assert_eq!(profile.licence_today(), now + 1);
        let _ = fs::remove_dir_all(root);
    }

    // ---- the product's own licence (read-only for everything when it has ended)

    fn product_profile(tag: &str, file: Option<String>) -> (std::path::PathBuf, crate::profile::Profile) {
        let root = std::env::temp_dir().join(format!("lios-plic-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let profile = crate::profile::Profile::create(&root.join("profile")).unwrap();
        if let Some(text) = file {
            fs::create_dir_all(profile.licences_dir()).unwrap();
            fs::write(profile.licences_dir().join(format!("{PRODUCT_LICENCE}.lios-licence")), text).unwrap();
        }
        (root, profile)
    }

    fn product_file(until: &str) -> String {
        sign_licence(&licence(PRODUCT_LICENCE, "2026-01-01", until), &key(7), "limuria-test")
    }

    #[test]
    fn the_product_licence_is_read_only_the_day_after_it_ends_with_no_grace() {
        let day = |d: &str| parse_date(d).unwrap();
        let (root, p) = product_profile("states", Some(product_file("2026-06-30")));
        assert!(!p.product_licence_lapsed_at(&trust(), day("2026-06-30")), "its last day still works");
        assert!(p.product_licence_lapsed_at(&trust(), day("2026-07-01")), "the day after it ends: read-only, no grace");
        assert!(p.product_licence_lapsed_at(&trust(), day("2026-07-30")));
        assert!(p.product_licence_lapsed_at(&trust(), day("2027-06-30")));
        assert!(matches!(p.product_licence_state(&trust(), day("2026-03-01")), LicenceState::Valid { .. }));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn no_product_licence_file_means_no_licence_was_ever_issued_and_is_not_read_only() {
        let (root, p) = product_profile("none", None);
        assert_eq!(p.product_licence_state(&trust(), 0), LicenceState::Missing);
        assert!(!p.product_licence_lapsed_at(&trust(), parse_date("2030-01-01").unwrap()));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn an_edited_unsigned_or_foreign_product_licence_never_extends_anything() {
        let long_ago = parse_date("2027-12-31").unwrap();
        let ended = product_file("2026-06-30");
        // The end date edited inside the signed text: the signature no longer matches.
        let envelope: serde_json::Value = serde_json::from_str(&ended).unwrap();
        let payload = envelope["payload"].as_str().unwrap().replace("2026-06-30", "2099-12-31");
        let mut edited = envelope.clone();
        edited["payload"] = payload.into();
        let stranger = sign_licence(&licence(PRODUCT_LICENCE, "2026-01-01", "2099-12-31"), &key(9), "limuria-test");
        let other_key_id = sign_licence(&licence(PRODUCT_LICENCE, "2026-01-01", "2099-12-31"), &key(7), "somebody-else");
        let other_product = sign_licence(&licence("finance", "2026-01-01", "2099-12-31"), &key(7), "limuria-test");
        for (name, text) in [
            ("edited end date", edited.to_string()),
            ("signed with a key this app does not hold", stranger),
            ("key id that is not trusted", other_key_id),
            ("a licence for another product", other_product),
            ("not a licence at all", "2099-12-31".to_owned()),
        ] {
            let (root, p) = product_profile("tamper", Some(text));
            assert!(p.product_licence_lapsed_at(&trust(), long_ago), "{name}: must not give the product any more time");
            assert!(!p.product_licence_state(&trust(), 0).active(), "{name}: not a working licence");
            let _ = fs::remove_dir_all(root);
        }
    }

    // ---- what an earlier import remembers (the host's licence record), with the clock and the key store passed in

    fn secs(d: &str) -> u64 {
        parse_date(d).unwrap() as u64 * 86_400
    }

    #[test]
    fn once_a_product_licence_was_imported_a_missing_file_is_read_only_but_before_that_it_is_not() {
        use crate::{licence_record, secrets::{MemoryStore, SuiteSecretStore}};
        let store = MemoryStore::default();
        let now = secs("2026-03-01");
        let (root, p) = product_profile("gone", None);
        assert_eq!(p.product_licence_lapse_at(&trust(), now, &store), None, "never had a licence: the unlicensed state");
        fs::create_dir_all(p.licences_dir()).unwrap();
        let file = p.licences_dir().join(format!("{PRODUCT_LICENCE}.lios-licence"));
        fs::write(&file, product_file("2026-06-30")).unwrap();
        licence_record::record_import(&p.licences_dir(), &store, now).unwrap();
        assert_eq!(p.product_licence_lapse_at(&trust(), now, &store), None, "a valid licence changes nothing");
        // Ended, then the file is deleted: still read-only, in the words for a missing licence.
        assert_eq!(p.product_licence_lapse_at(&trust(), secs("2026-08-15"), &store), Some(ProductLapse::Ended));
        fs::remove_file(&file).unwrap();
        assert_eq!(p.product_licence_lapse_at(&trust(), secs("2026-08-15"), &store), Some(ProductLapse::NotFound));
        // Deleting the record as well does not help: the key outlives it.
        fs::remove_file(p.licences_dir().join(licence_record::RECORD_FILE)).unwrap();
        assert_eq!(p.product_licence_lapse_at(&trust(), secs("2026-08-15"), &store), Some(ProductLapse::NotFound));
        // Only removing the key too gives back the never-had state: the accepted gap (whoever owns the account can reset the app).
        store.delete("lios-pi", "licence-record-key").unwrap();
        assert_eq!(p.product_licence_lapse_at(&trust(), secs("2026-08-15"), &store), None);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn setting_the_clock_back_more_than_a_day_makes_the_licence_read_only_and_a_day_of_slack_does_not() {
        use crate::{licence_record, secrets::MemoryStore};
        let store = MemoryStore::default();
        let (root, p) = product_profile("clock", Some(product_file("2026-06-30")));
        let day = 86_400u64;
        let t0 = secs("2026-06-20");
        licence_record::record_import(&p.licences_dir(), &store, t0).unwrap();
        // A week later the app is used, so the latest time seen moves on.
        assert_eq!(p.product_licence_lapse_at(&trust(), t0 + 7 * day, &store), None, "still inside the licence");
        // The clock is wound back to before the end day to dodge the end: refused, and in its own words.
        assert_eq!(p.product_licence_lapse_at(&trust(), t0 - 5 * day, &store), Some(ProductLapse::ClockBack));
        assert_eq!(p.product_licence_lapse_at(&trust(), t0 + 7 * day - day - 1, &store), Some(ProductLapse::ClockBack), "just over a day behind");
        // Time-zone sized differences are not an attack.
        assert_eq!(p.product_licence_lapse_at(&trust(), t0 + 7 * day - day, &store), None);
        // The wound-back clock never gives a day back: with the licence over and the clock behind by under a day, it is still read-only.
        assert_eq!(p.product_licence_lapse_at(&trust(), secs("2026-07-31") + 100, &store), Some(ProductLapse::Ended));
        assert_eq!(p.product_licence_lapse_at(&trust(), secs("2026-07-31") + 100 - day, &store), Some(ProductLapse::Ended));
        // Editing the saved time by hand (to push it back) is caught as an edited record.
        let record = p.licences_dir().join(licence_record::RECORD_FILE);
        let text = fs::read_to_string(&record).unwrap();
        fs::write(&record, text.replace(&format!("{}", secs("2026-07-31") + 100), "1")).unwrap();
        assert_eq!(p.product_licence_lapse_at(&trust(), t0, &store), Some(ProductLapse::NotFound));
        let _ = fs::remove_dir_all(root);
    }

    // ---- the key the shipped app trusts

    #[test]
    fn the_shipped_app_trusts_the_publisher_key_and_refuses_what_a_stranger_signed() {
        let builtin = TrustStore::builtin();
        let ours = builtin.find("limuria-suites-2026").expect("the publisher key is built in");
        assert_eq!(ours.publisher, "Example Company");
        assert_eq!(hex(&Sha256::digest(ours.public))[..16], *"837523a165e59717", "the fingerprint Quinn was given");
        assert!(VerifyingKey::from_bytes(&ours.public).is_ok(), "a real curve point");
        for (id, publisher, key) in BUILTIN_KEYS {
            assert!(!id.is_empty() && !publisher.is_empty() && unhex(key).is_some_and(|b| b.len() == 32), "{id}: a well-formed row");
        }
        // A Suite signed under some other key id: unknown. Signed under OUR id with someone else's key: the signature does not match.
        let stranger_id = signed("stranger-id"); // key(7), id "limuria-test"
        assert_eq!(
            verify_module(&stranger_id, &builtin),
            Verification::UnknownKey { key_id: "limuria-test".into() }
        );
        let forged = folder("forged-id");
        sign_module(&forged, &key(7), "limuria-suites-2026").unwrap();
        assert!(matches!(verify_module(&forged, &builtin), Verification::Tampered(_)), "our key id with another key never verifies");
        // The other way round, with a throwaway key standing in for ours: a Suite signed by the trusted key verifies and names the publisher.
        let stand_in = TrustStore::new(vec![TrustedKey {
            id: "limuria-suites-2026".into(),
            publisher: ours.publisher.clone(),
            public: key(7).verifying_key().to_bytes(),
        }]);
        assert_eq!(
            verify_module(&forged, &stand_in),
            Verification::Verified { key_id: "limuria-suites-2026".into(), publisher: "Example Company".into() }
        );
        for dir in [stranger_id, forged] {
            let _ = fs::remove_dir_all(dir);
        }
    }
}
