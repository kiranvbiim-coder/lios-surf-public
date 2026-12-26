//! The computer's own password store (Keychain, Credential Manager, the kernel keyring) as the place a Suite's keys live.
//! Used by the app (to save and remove a key) and by the gateway (to read it when a Suite's server starts).

use crate::secrets::{SERVICE, StoreError, SuiteSecretStore, account};

pub struct OsStore;

fn entry(suite: &str, id: &str) -> Result<keyring::Entry, StoreError> {
    keyring::Entry::new(SERVICE, &account(suite, id)).map_err(|e| plain(&e))
}

/// Plain words for what went wrong; the store's own message is not passed on (it can name the entry, never the key, but there is
/// nothing a person can do with it).
fn plain(error: &keyring::Error) -> StoreError {
    StoreError(match error {
        keyring::Error::NoStorageAccess(_) => "The computer's password store is locked or not available. Unlock it and try again.".into(),
        keyring::Error::PlatformFailure(_) => "The computer's password store did not answer. Try again in a moment.".into(),
        _ => "The computer's password store refused this key.".into(),
    })
}

impl SuiteSecretStore for OsStore {
    fn get(&self, suite: &str, id: &str) -> Result<Option<String>, StoreError> {
        match entry(suite, id)?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(plain(&e)),
        }
    }

    fn set(&self, suite: &str, id: &str, value: &str) -> Result<(), StoreError> {
        entry(suite, id)?.set_password(value).map_err(|e| plain(&e))
    }

    fn delete(&self, suite: &str, id: &str) -> Result<(), StoreError> {
        match entry(suite, id)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(plain(&e)),
        }
    }
}
