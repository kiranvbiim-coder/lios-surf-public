/// Every message is one plain sentence a non-technical person can act on.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum RegistryError {
    #[error("No Suite directory is set up yet.")]
    NoDirectory,
    #[error("Couldn't reach the Suite directory. Check your internet connection and try again.")]
    Offline,
    #[error("This Suite list isn't from Limuria, so it was not used.")]
    BadSignature,
    #[error("The Suite list couldn't be read, so it was not used.")]
    Malformed,
    #[error("This Suite list is out of date, so it was not used. Check your internet connection and try again.")]
    Expired,
    #[error("This Suite list is older than one this app has already seen, so it was not used.")]
    Older,
    #[error("That would put an older version over the one you have, so it was not done.")]
    Downgrade,
    #[error("The download was damaged, so it was thrown away. Try again.")]
    Damaged,
    #[error("This needs about {} free and you have {}.", gigabytes(*need), gigabytes(*have))]
    LowDisk { need: u64, have: u64 },
    #[error("The download was cancelled.")]
    Cancelled,
    #[error("The Suite directory isn't using a secure connection, so it was not used.")]
    Insecure,
    #[error("The download tried to go to an address Limuria didn't list, so it was stopped.")]
    WrongHost,
    #[error("This Suite doesn't match what the Suite list promised ({0}), so it was not installed.")]
    Mismatch(String),
    #[error("This Suite isn't available for this computer yet.")]
    NoPlatform,
    #[error("The Suite directory had a problem. Try again in a little while.")]
    Server,
    /// The detail is for logs; the person sees one fixed sentence.
    #[error("Couldn't save the download on this computer. Check that the disk isn't full or locked.")]
    Disk(String),
}

fn gigabytes(bytes: u64) -> String {
    format!("{:.1} GB", bytes as f64 / 1_000_000_000.0)
}

impl From<std::io::Error> for RegistryError {
    fn from(error: std::io::Error) -> Self {
        RegistryError::Disk(error.to_string())
    }
}
