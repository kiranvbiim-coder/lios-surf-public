//! The host's own record that LiOS-Surf's product licence has been imported, and the latest time the app has seen.
//!
//! Without it "no licence file" cannot be told from "never had one", so deleting the file after the end day would lift the read-only
//! lock. The record is `licences/.licence-record.json`: `{product_imported, last_seen, mac}` where `mac` is an HMAC-SHA-256 of the two
//! values under a per-install random key. In the shipped app the key lives in the computer's password store (the host installs it with
//! [`use_host_key_store`]); without a store (tests, development runs) it is a file next to the record. A person cannot edit the record by
//! hand (the mac stops matching), and removing the record file alone does not help either: the key outlives it, and a key with no record
//! counts as a deleted record. Removing the licence folder AND the key resets the app to "never had a licence". That cannot be
//! prevented from inside the app: whoever owns the computer account can reset anything the app keeps on it (docs/SECURITY.md, Licence gaps).

use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::OnceLock,
};

use rand_core::{OsRng, RngCore};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::secrets::{StoreError, SuiteSecretStore};

pub const RECORD_FILE: &str = ".licence-record.json";
const KEY_FILE: &str = ".licence-record-key";
const KEY_SUITE: &str = "lios-pi";
const KEY_ID: &str = "licence-record-key";
/// A clock more than this far behind the latest time the app has seen counts as set back.
pub const CLOCK_SLACK_SECS: u64 = 24 * 3600;
/// When only the time moved on, the record is rewritten no more often than this.
const REFRESH_SECS: u64 = 3600;

static HOST_STORE: OnceLock<Box<dyn SuiteSecretStore>> = OnceLock::new();

/// The desktop shell calls this once at start with the computer's password store. Later calls do nothing.
pub fn use_host_key_store(store: Box<dyn SuiteSecretStore>) {
    let _ = HOST_STORE.set(store); // ignored: the first one stays, as promised above
}

pub(crate) fn host_store(dir: &Path) -> Box<dyn SuiteSecretStore + '_> {
    match HOST_STORE.get() {
        Some(store) => Box::new(Ref(store.as_ref())),
        None => Box::new(FileKeyStore(dir.join(KEY_FILE))),
    }
}

struct Ref<'a>(&'a dyn SuiteSecretStore);
impl SuiteSecretStore for Ref<'_> {
    fn get(&self, s: &str, i: &str) -> Result<Option<String>, StoreError> { self.0.get(s, i) }
    fn set(&self, s: &str, i: &str, v: &str) -> Result<(), StoreError> { self.0.set(s, i, v) }
    fn delete(&self, s: &str, i: &str) -> Result<(), StoreError> { self.0.delete(s, i) }
}

/// The key as a file, for runs with no password store.
struct FileKeyStore(PathBuf);

impl SuiteSecretStore for FileKeyStore {
    fn get(&self, _: &str, _: &str) -> Result<Option<String>, StoreError> {
        match fs::read_to_string(&self.0) {
            Ok(text) => Ok(Some(text.trim().to_owned())),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(_) => Err(StoreError("the licence record key cannot be read".into())),
        }
    }
    fn set(&self, _: &str, _: &str, value: &str) -> Result<(), StoreError> {
        if let Some(dir) = self.0.parent() {
            fs::create_dir_all(dir).map_err(|_| StoreError("the licence record key cannot be saved".into()))?;
        }
        fs::write(&self.0, value).map_err(|_| StoreError("the licence record key cannot be saved".into()))
    }
    fn delete(&self, _: &str, _: &str) -> Result<(), StoreError> {
        match fs::remove_file(&self.0) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err(StoreError("the licence record key cannot be removed".into())),
        }
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// HMAC-SHA-256 (RFC 2104).
fn hmac_sha256(key: &[u8], message: &[u8]) -> [u8; 32] {
    let mut block = [0u8; 64];
    if key.len() > 64 {
        block[..32].copy_from_slice(&Sha256::digest(key));
    } else {
        block[..key.len()].copy_from_slice(key);
    }
    let mut inner = Sha256::new();
    inner.update(block.map(|b| b ^ 0x36));
    inner.update(message);
    let mut outer = Sha256::new();
    outer.update(block.map(|b| b ^ 0x5c));
    outer.update(inner.finalize());
    outer.finalize().into()
}

#[derive(Serialize, Deserialize)]
struct Record {
    product_imported: bool,
    last_seen: u64,
    mac: String,
}

fn mac_of(key: &str, product_imported: bool, last_seen: u64) -> String {
    hex(&hmac_sha256(key.as_bytes(), format!("lios-pi licence record v1|{}|{last_seen}", u8::from(product_imported)).as_bytes()))
}

fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// What the record says.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Standing {
    /// No record and no key: no product licence was ever imported here (the unlicensed or development state).
    NeverImported,
    /// A genuine record: a product licence was imported, and the latest time the app saw (seconds since 1970).
    Imported { last_seen: u64 },
    /// A record or a key exists but the record is missing, edited, or cannot be checked: treated as lapsed.
    Unverifiable,
}

pub fn standing(dir: &Path, store: &dyn SuiteSecretStore) -> Standing {
    let key = store.get(KEY_SUITE, KEY_ID);
    let file = fs::read_to_string(dir.join(RECORD_FILE));
    match (file, key) {
        (Err(e), Ok(None) | Err(_)) if e.kind() == io::ErrorKind::NotFound => Standing::NeverImported,
        (Err(_), _) => Standing::Unverifiable,
        (Ok(text), Ok(Some(key))) => match serde_json::from_str::<Record>(&text) {
            Ok(r) if r.product_imported && same(&r.mac, &mac_of(&key, true, r.last_seen)) => Standing::Imported { last_seen: r.last_seen },
            _ => Standing::Unverifiable,
        },
        (Ok(_), _) => Standing::Unverifiable,
    }
}

fn write(dir: &Path, key: &str, last_seen: u64) -> io::Result<()> {
    let record = Record { product_imported: true, last_seen, mac: mac_of(key, true, last_seen) };
    crate::safe_file::write(&dir.join(RECORD_FILE), serde_json::to_string(&record).expect("serialisable").as_bytes())
}

/// A product licence was just imported: make sure there is a key, and write the record with `now` (never an earlier time than a
/// genuine record already holds). Plain-words error when the password store cannot be used.
pub fn record_import(dir: &Path, store: &dyn SuiteSecretStore, now: u64) -> Result<(), String> {
    let kept = match standing(dir, store) {
        Standing::Imported { last_seen } => last_seen,
        _ => 0,
    };
    let key = match store.get(KEY_SUITE, KEY_ID) {
        Ok(Some(key)) => key,
        Ok(None) => {
            let mut bytes = [0u8; 32];
            OsRng.fill_bytes(&mut bytes);
            let key = hex(&bytes);
            store.set(KEY_SUITE, KEY_ID, &key).map_err(|e| e.0)?;
            key
        }
        Err(e) => return Err(e.0),
    };
    write(dir, &key, now.max(kept)).map_err(|_| "LiOS-Surf could not save its licence record on this computer.".to_owned())
}

/// The app is being used at `now`: move the latest-seen time forward (at most once an hour). A failure to write is not a problem:
/// the old time stays, which only makes the clock check stricter.
pub fn advance(dir: &Path, store: &dyn SuiteSecretStore, last_seen: u64, now: u64) {
    if now > last_seen.saturating_add(REFRESH_SECS)
        && let Ok(Some(key)) = store.get(KEY_SUITE, KEY_ID)
    {
        let _ = write(dir, &key, now); // ignored: the old time stays, which only makes the check stricter
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::secrets::MemoryStore;

    #[test]
    fn hmac_matches_the_published_test_vectors() {
        // RFC 4231 test cases 1 and 6 (a key longer than the block).
        assert_eq!(hex(&hmac_sha256(&[0x0b; 20], b"Hi There")), "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7");
        assert_eq!(
            hex(&hmac_sha256(&[0xaa; 131], b"Test Using Larger Than Block-Size Key - Hash Key First")),
            "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54"
        );
    }

    fn dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("lios-rec-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn a_record_cannot_be_edited_moved_or_kept_without_its_key() {
        let d = dir("rec");
        let store = MemoryStore::default();
        assert_eq!(standing(&d, &store), Standing::NeverImported);
        record_import(&d, &store, 1_000).unwrap();
        assert_eq!(standing(&d, &store), Standing::Imported { last_seen: 1_000 });
        // Editing the time by hand breaks the mac.
        let text = fs::read_to_string(d.join(RECORD_FILE)).unwrap();
        fs::write(d.join(RECORD_FILE), text.replace("1000", "9999999999")).unwrap();
        assert_eq!(standing(&d, &store), Standing::Unverifiable);
        // A record under another install's key does not verify.
        record_import(&d, &store, 1_000).unwrap();
        let other = MemoryStore::default();
        other.set(KEY_SUITE, KEY_ID, "another-install").unwrap();
        assert_eq!(standing(&d, &other), Standing::Unverifiable);
        // A key with no record is a deleted record; a record with no key cannot be checked.
        fs::remove_file(d.join(RECORD_FILE)).unwrap();
        assert_eq!(standing(&d, &store), Standing::Unverifiable);
        record_import(&d, &store, 1_000).unwrap();
        assert_eq!(standing(&d, &MemoryStore::default()), Standing::Unverifiable);
        // Only removing both the record and the key resets to "never had one" (the accepted gap).
        fs::remove_file(d.join(RECORD_FILE)).unwrap();
        store.delete(KEY_SUITE, KEY_ID).unwrap();
        assert_eq!(standing(&d, &store), Standing::NeverImported);
        let _ = fs::remove_dir_all(d);
    }

    #[test]
    fn the_time_only_moves_forward_and_a_new_import_never_moves_it_back() {
        let d = dir("time");
        let store = MemoryStore::default();
        record_import(&d, &store, 10_000).unwrap();
        advance(&d, &store, 10_000, 10_000 + 60);
        assert_eq!(standing(&d, &store), Standing::Imported { last_seen: 10_000 }, "less than an hour: not rewritten");
        advance(&d, &store, 10_000, 10_000 + 2 * 3600);
        assert_eq!(standing(&d, &store), Standing::Imported { last_seen: 10_000 + 2 * 3600 });
        // Re-importing with the clock set back keeps the later time.
        record_import(&d, &store, 5).unwrap();
        assert_eq!(standing(&d, &store), Standing::Imported { last_seen: 10_000 + 2 * 3600 });
        let _ = fs::remove_dir_all(d);
    }
}
