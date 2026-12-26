//! Who pays for a call. The engine writes the list price behind every answer, also where a subscription covers it. A limit in dollars is for money that is really
//! billed (Quinn, 24 December 2026), so what a subscription covers is counted apart. What is not known counts as billed: the limit then stops too early, never too late.
//!
//! The engine's own limit (`--max-cost`) counts list prices and cannot be told otherwise. It is used, as it is the stricter one, as long as nobody is signed in with
//! a subscription; else the host alone holds the chat to the limit, as it does with the limit in requests. Whether somebody is, is known only from a running engine,
//! so it is written down for the next start.

use std::{collections::BTreeSet, path::Path};

use serde::{Deserialize, Serialize};

const FILE: &str = "sign-ins.json";
/// Services there is only a subscription for. The same list as `PLANS` in usageDaysLogic.ts.
const PLANS: [&str; 5] = ["openai-codex", "github-copilot", "xai-oauth", "google-ai-ultra", "cursor"];
/// Services with both, a key and a subscription.
const BOTH: [&str; 1] = ["anthropic"];

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub(crate) struct Payers {
    /// The sign-ins that are subscriptions, and those that are keys, by the engine's number for them.
    plans: BTreeSet<i64>,
    keys: BTreeSet<i64>,
    /// Somebody is signed in with a subscription.
    any: bool,
}

impl Payers {
    pub fn load(profile_root: &Path) -> Self {
        crate::safe_file::read::<Option<Self>>(&profile_root.join(FILE)).ok().flatten().unwrap_or_default()
    }

    pub fn save(&self, profile_root: &Path) {
        let text = serde_json::to_vec(self).unwrap_or_default();
        crate::unwaited::or_log("note who is signed in with a subscription", crate::safe_file::write(&profile_root.join(FILE), &text));
    }

    /// The sign-ins of one service: number and whether it is a key. `used`: the one that answered; when the engine does not list it, it is no subscription.
    pub fn note(&mut self, used: i64, accounts: &[(i64, bool)]) {
        for (id, key) in accounts {
            if *key { &mut self.keys } else { &mut self.plans }.insert(*id);
        }
        if !self.plans.contains(&used) {
            self.keys.insert(used);
        }
        self.any |= !self.plans.is_empty();
    }

    /// An answer came from a service there is only a subscription for.
    pub fn note_plan(&mut self) {
        self.any = true;
    }

    pub fn any_plan(&self) -> bool {
        self.any
    }

    pub fn by_plan(&self, provider: &str, account: Option<i64>) -> bool {
        PLANS.contains(&provider) || account.is_some_and(|id| self.plans.contains(&id))
    }

    /// The same of an answer or a small job as the engine writes it.
    pub fn covers(&self, said: &serde_json::Value) -> bool {
        self.by_plan(said["provider"].as_str().unwrap_or_default(), said["credentialId"].as_i64())
    }

    /// A sign-in nobody has told us about: it may be a subscription.
    pub fn is_new(&self, said: &serde_json::Value) -> Option<(String, i64)> {
        let (provider, id) = (said["provider"].as_str()?, said["credentialId"].as_i64()?);
        (BOTH.contains(&provider) && !self.plans.contains(&id) && !self.keys.contains(&id)).then(|| (provider.to_owned(), id))
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn only_what_is_known_to_be_a_subscription_is_not_billed() {
        let mut payers = Payers::default();
        let said = |provider: &str, id: Option<i64>| json!({"provider": provider, "credentialId": id});
        assert!(payers.covers(&said("openai-codex", None)) && !payers.any_plan());
        assert!(!payers.covers(&said("anthropic", Some(3))) && payers.is_new(&said("anthropic", Some(3))) == Some(("anthropic".to_owned(), 3)));
        assert!(!payers.covers(&said("custom", None)) && payers.is_new(&said("custom", None)).is_none());
        payers.note(5, &[(3, false), (4, true)]);
        assert!(payers.any_plan() && payers.covers(&said("anthropic", Some(3))) && !payers.covers(&said("anthropic", Some(4))));
        assert!([3, 4, 5].iter().all(|id| payers.is_new(&said("anthropic", Some(*id))).is_none()) && !payers.covers(&said("anthropic", None)));
        let dir = std::env::temp_dir().join(format!("lios-payers-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(Payers::load(&dir), Payers::default());
        payers.save(&dir);
        assert_eq!(Payers::load(&dir), payers);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
