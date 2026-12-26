use std::collections::HashMap;
use std::sync::Mutex;

use crate::problem::{CompanyProblem, ProblemKind};
use crate::secret::Secret;

/// Where a connection's token lives between runs: the computer's own password store in the app, a map in tests. It is keyed by the
/// connection's short id (never by anything a person typed) and holds the token and nothing else.
pub trait TokenStore {
    fn get(&self, id: &str) -> Result<Option<Secret>, CompanyProblem>;
    fn set(&self, id: &str, token: &Secret) -> Result<(), CompanyProblem>;
    fn delete(&self, id: &str) -> Result<(), CompanyProblem>;
}

/// The one sentence for a password store that would not answer.
pub fn store_problem() -> CompanyProblem {
    CompanyProblem::new(
        ProblemKind::Other,
        "LiOS-Surf could not use your computer's password store for this connection.",
        "Unlock it (sign in to your computer again if needed), then try again.",
    )
}

/// Holds tokens for the life of the process only (tests).
#[derive(Default)]
pub struct MemoryTokenStore(Mutex<HashMap<String, String>>);

impl TokenStore for MemoryTokenStore {
    fn get(&self, id: &str) -> Result<Option<Secret>, CompanyProblem> {
        Ok(self
            .0
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .get(id)
            .map(Secret::new))
    }

    fn set(&self, id: &str, token: &Secret) -> Result<(), CompanyProblem> {
        self.0
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .insert(id.to_string(), token.expose().to_string());
        Ok(())
    }

    fn delete(&self, id: &str) -> Result<(), CompanyProblem> {
        self.0.lock().unwrap_or_else(|p| p.into_inner()).remove(id);
        Ok(())
    }
}
