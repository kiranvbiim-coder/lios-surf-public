//! The keys of this computer, one entry for each team, in the computer's own password store and nowhere else.

use std::fmt;

use zeroize::Zeroizing;

/// What the password store files them under. A name of their own: nothing else of LiOS-Surf can meet them.
pub const SERVICE: &str = "LiOS-Surf Team keys";

/// The keys of one team as the helper wrote them. Not looked into, never shown, wiped from memory at the end.
pub struct Keys(Zeroizing<String>);

impl Keys {
    pub fn new(text: String) -> Self {
        Self(Zeroizing::new(text))
    }
    pub fn text(&self) -> &str {
        &self.0
    }
}
impl fmt::Debug for Keys {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Keys(…)")
    }
}

/// The store gave no answer: locked, refused, or out of order. It never means that there are no keys, so whoever asks waits and asks again.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeychainError {
    NoAnswer,
    /// more than this store takes in one entry
    TooLong,
}
impl fmt::Display for KeychainError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::NoAnswer => "The computer's password store is locked or did not answer. Unlock it and try again.",
            Self::TooLong => "The computer's password store has no room for the keys of this team.",
        })
    }
}
impl std::error::Error for KeychainError {}

pub trait Keychain: Send + Sync {
    /// `None` only if the store has answered that there is no such entry.
    fn get(&self, team: &str) -> Result<Option<Keys>, KeychainError>;
    fn set(&self, team: &str, keys: &Keys) -> Result<(), KeychainError>;
    /// An entry that is not there is no error: it may be asked twice.
    fn delete(&self, team: &str) -> Result<(), KeychainError>;
}

/// Keychain, Credential Manager, the kernel's keyring.
pub struct OsKeychain {
    pub service: String,
}
impl Default for OsKeychain {
    fn default() -> Self {
        Self { service: SERVICE.into() }
    }
}

impl OsKeychain {
    fn entry(&self, team: &str) -> Result<keyring::Entry, KeychainError> {
        keyring::Entry::new(&self.service, team).map_err(|e| plain(&e))
    }
}
/// The store's own message is not passed on.
fn plain(error: &keyring::Error) -> KeychainError {
    if matches!(error, keyring::Error::TooLong(..)) { KeychainError::TooLong } else { KeychainError::NoAnswer }
}

impl Keychain for OsKeychain {
    fn get(&self, team: &str) -> Result<Option<Keys>, KeychainError> {
        match self.entry(team)?.get_password() {
            Ok(text) => Ok(Some(Keys::new(text))),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(plain(&e)),
        }
    }
    fn set(&self, team: &str, keys: &Keys) -> Result<(), KeychainError> {
        self.entry(team)?.set_password(keys.text()).map_err(|e| plain(&e))
    }
    fn delete(&self, team: &str) -> Result<(), KeychainError> {
        match self.entry(team)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(plain(&e)),
        }
    }
}
