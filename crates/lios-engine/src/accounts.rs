//! Several accounts of one provider: which one a chat keeps to, how much each has left, and the resets an account has saved.
//!
//! The engine does the choosing. Keeping to one account is its own `/session pin`, a preference that ends when another account has to answer: the
//! engine then keeps to that one (`recordSelection` in its account store), and so the choice kept here ends too; what is left and the resets are its own `usage` command, run beside the chat. Names of accounts are for
//! the window only: never a log, the audit or a support file.

use std::{collections::BTreeMap, path::Path, time::Duration};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{ConfigStore, EngineError, SignedIn, safe_file::{self, Unreadable}};

/// Reading every account's usage, and spending a reset (it is listed, checked again and spent), takes longer than a setting.
const USAGE_TIME: Duration = Duration::from_secs(60);
const RESET_TIME: Duration = Duration::from_secs(120);
const PINS_WHAT: &str = "The accounts you chose for your chats";
const PINS_FILE: &str = "account-pins.json";
/// A chat's own choice is kept by the engine for thirty days; the window need not know older ones.
const PINS_KEPT: usize = 500;

pub(crate) const CHOOSING: &str = "The account is being changed already. One moment.";
pub(crate) const BUSY: &str = "Wait until this answer is finished, then choose the account.";
pub const NOT_KNOWN_IF_SPENT: &str = "The provider did not answer in time. The reset may have been used: check what is left before you try again.";

// ------------------------------------------------------------------------------------------------ what is left

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Limit {
    pub label: String,
    /// 0 to 100; none when the provider gives no figure.
    pub left_percent: Option<f64>,
    /// Milliseconds since 1970.
    pub resets_at: Option<f64>,
    pub used_up: bool,
}

/// One account as the provider reports it.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub provider: String,
    /// The engine's number, when it gives one here.
    pub account: Option<i64>,
    /// An email address or the provider's own id.
    pub who: Option<String>,
    pub limits: Vec<Limit>,
    /// The provider no longer accepts the sign-in.
    pub sign_in_again: bool,
    /// The plan as the provider names it ("free", "plus"), when it says one.
    pub plan: Option<String>,
    /// Of a ChatGPT sign-in, whether it can make pictures: "should", "no", "unknown".
    pub pictures: Option<&'static str>,
}

fn text(value: &Value, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|k| value.get(k).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned))
}

const WHO: [&str; 5] = ["email", "accountId", "projectId", "orgName", "orgId"];

/// The engine's own order for how much is used: the fraction, what is left, used of the limit, a percentage.
fn used_fraction(amount: &Value) -> Option<f64> {
    let n = |k: &str| amount.get(k).and_then(Value::as_f64);
    n("usedFraction")
        .or_else(|| n("remainingFraction").map(|left| 1.0 - left))
        .or_else(|| n("used").zip(n("limit").filter(|l| *l > 0.0)).map(|(used, limit)| used / limit))
        .or_else(|| n("used").filter(|_| amount.get("unit").and_then(Value::as_str) == Some("percent")).map(|p| p / 100.0))
}

fn limit(value: &Value) -> Limit {
    let used = value.get("amount").and_then(used_fraction);
    let status = value.get("status").and_then(Value::as_str);
    Limit {
        label: text(value, &["label"]).or_else(|| value.get("window").and_then(|w| text(w, &["label"]))).unwrap_or_else(|| "Usage".to_owned()),
        left_percent: used.map(|u| ((1.0 - u) * 100.0).clamp(0.0, 100.0).round()),
        resets_at: value.pointer("/window/resetsAt").and_then(Value::as_f64),
        used_up: status == Some("exhausted") || (matches!(status, None | Some("unknown")) && used.is_some_and(|u| u >= 1.0)),
    }
}

/// What `usage --json` says, one entry per account. Accounts the provider reports nothing for are listed without limits.
pub fn usage_of(report: &Value) -> Vec<Usage> {
    let list = |key: &str| report.get(key).and_then(Value::as_array).cloned().unwrap_or_default();
    let of = |entry: &Value, about: &Value, limits: Vec<Limit>| Usage {
        provider: text(entry, &["provider"]).unwrap_or_default(),
        account: about.get("credentialId").and_then(Value::as_i64),
        who: text(about, &WHO),
        limits,
        sign_in_again: about.get("usageAuthRejected").and_then(Value::as_bool) == Some(true),
        plan: text(about, &["planType"]),
        pictures: (entry.get("provider").and_then(Value::as_str) == Some("openai-codex")).then(|| crate::pictures::chatgpt(text(about, &["planType"]).as_deref())),
    };
    let reported = list("reports").into_iter().map(|r| {
        let limits = r.get("limits").and_then(Value::as_array).map(|l| l.iter().map(limit).collect()).unwrap_or_default();
        of(&r, r.get("metadata").unwrap_or(&Value::Null), limits)
    });
    let silent = list("accountsWithoutUsage").into_iter().map(|a| of(&a, &a, Vec::new()));
    reported.chain(silent).collect()
}

/// A reset an account has saved, as its provider lists it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reset {
    pub provider: String,
    pub account: i64,
    pub who: Option<String>,
    /// How many can be used now.
    pub ready: i64,
    /// When the first of them is lost, as the provider writes the time.
    pub expires_at: Option<String>,
}

/// The accounts with a reset that can be used now; the others have no button.
pub fn resets_of(report: &Value) -> Vec<Reset> {
    let accounts = report.get("accounts").and_then(Value::as_array);
    accounts
        .into_iter()
        .flatten()
        .filter_map(|a| {
            Some(Reset {
                provider: text(a, &["provider"])?,
                account: a.get("credentialId").and_then(Value::as_i64)?,
                who: text(a, &WHO),
                ready: a.get("redeemableCount").and_then(Value::as_i64).filter(|n| *n > 0)?,
                expires_at: text(a, &["soonestExpiry"]),
            })
        })
        .collect()
}

fn read_json(store: &ConfigStore, args: &[&str]) -> Result<Value, EngineError> {
    let printed = store.omp_within(args, USAGE_TIME)?;
    serde_json::from_str(&printed).map_err(|_| EngineError::Refused("The figures could not be read. Try again.".into()))
}

pub fn usage(store: &ConfigStore) -> Result<Vec<Usage>, EngineError> {
    read_json(store, &["usage", "--json"]).map(|r| usage_of(&r))
}

/// The providers whose sign-in or key makes pictures work now, as the engine lists its image models; keys in the environment and saved ones count too.
pub fn picture_providers(store: &ConfigStore) -> Result<Vec<String>, EngineError> {
    let listed = read_json(store, &["models", "--kind", "image", "--json"])?;
    let Some(models) = listed["models"].as_array() else { return Err(EngineError::Refused("The list of picture models could not be read.".into())) };
    let mut providers: Vec<String> = models.iter().filter_map(|m| m["provider"].as_str().map(str::to_owned)).collect();
    providers.sort();
    providers.dedup();
    Ok(providers)
}

pub fn resets(store: &ConfigStore) -> Result<Vec<Reset>, EngineError> {
    read_json(store, &["usage", "reset", "--json"]).map(|r| resets_of(&r))
}

/// Uses one saved reset of one account. It cannot be taken back, so the person was asked first.
pub fn spend_reset(store: &ConfigStore, provider: &str, account: i64) -> Result<(), EngineError> {
    if provider.is_empty() || !provider.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')) {
        return Err(EngineError::Refused("That account is not known here.".into()));
    }
    match store.omp_within(&["usage", "reset", &format!("{provider}/{account}")], RESET_TIME) {
        Ok(_) => Ok(()),
        Err(EngineError::Setting(reason)) if reason == crate::config::NO_ANSWER => Err(EngineError::Refused(NOT_KNOWN_IF_SPENT.into())),
        Err(EngineError::Setting(_)) => Err(EngineError::Refused("The reset was not used. It may be gone, or the provider refused it.".into())),
        Err(other) => Err(other),
    }
}

// ------------------------------------------------------------------------------------------------ which account a chat keeps to

/// The engine's command that makes the open chat keep to an account (its own label for that number), or choose by itself again.
pub(crate) fn pin_command(account: Option<i64>) -> String {
    account.map_or_else(|| "/session unpin".to_owned(), |id| format!("/session pin OAuth credential #{id}"))
}

/// Whether this is what the engine answers to that command, and not to something else asked in the same moment.
pub(crate) fn is_pin_reply(text: &str) -> bool {
    const BEGINS: [&str; 9] = ["Pinned ", "Unpinned ", "Cannot pin ", "Cannot unpin ", "Could not load provider accounts", "Select a model before pinning", "No stored OAuth accounts for ", "\"oauth credential #", "\"OAuth credential #"];
    BEGINS.iter().any(|b| text.starts_with(b)) || text.ends_with(" is no longer available to pin.") || text.ends_with(" account is pinned to this session.") || (text.starts_with("No ") && text.contains(" account matches \""))
}

/// The engine's answer in our words: `Ok` when the chat now does what was asked.
pub(crate) fn pin_outcome(account: Option<i64>, reply: &str) -> Result<(), &'static str> {
    let nothing_to_undo = account.is_none() && reply.contains(" is pinned to this session");
    match reply {
        r if r.starts_with("Pinned ") || r.starts_with("Unpinned ") || nothing_to_undo => Ok(()),
        r if r.contains("streaming") => Err(BUSY),
        _ => Err("That account cannot be chosen for this chat. It has to belong to the provider of the model in use, and be signed in through the browser."),
    }
}

/// What a chat keeps to, and when that was last chosen (milliseconds since 1970).
#[derive(Default, Serialize, Deserialize)]
struct Kept {
    at: u64,
    accounts: BTreeMap<String, i64>,
}

type Pins = BTreeMap<String, Kept>;

/// The account the person chose for a chat, by provider. The engine keeps the choice itself but does not tell which it was; here are only
/// the chat's id, the account's number and the time.
pub fn pins_of(data_dir: &Path, chat: &str) -> Result<BTreeMap<String, i64>, Unreadable> {
    Ok(safe_file::read::<Pins>(&data_dir.join(PINS_FILE))?.remove(chat).unwrap_or_default().accounts)
}

fn change_pins(data_dir: &Path, change: impl FnOnce(&mut Pins)) -> Result<(), String> {
    safe_file::change(&data_dir.join(PINS_FILE), PINS_WHAT, Pins::new, |all| {
        change(all);
        all.retain(|_, kept| !kept.accounts.is_empty());
        while all.len() > PINS_KEPT
            && let Some(oldest) = all.iter().min_by_key(|(_, kept)| kept.at).map(|(chat, _)| chat.clone())
        {
            all.remove(&oldest);
        }
    })
    .map_err(|e| crate::redact::redact(&e.to_string()))
}

/// `None`: the engine chooses by itself again.
pub fn remember_pin(data_dir: &Path, chat: &str, provider: &str, account: Option<i64>) -> Result<(), String> {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |t| t.as_millis() as u64);
    remember_at(data_dir, chat, provider, account, now)
}

fn remember_at(data_dir: &Path, chat: &str, provider: &str, account: Option<i64>, now: u64) -> Result<(), String> {
    change_pins(data_dir, |all| match account {
        Some(id) => {
            let kept = all.entry(chat.to_owned()).or_default();
            kept.at = now;
            kept.accounts.insert(provider.to_owned(), id);
        }
        None => {
            if let Some(kept) = all.get_mut(chat) {
                kept.accounts.remove(provider);
            }
        }
    })
}

/// A person who types the engine's own command chooses past the window: what the window knew of this chat no longer holds.
pub fn heed_typed(data_dir: &Path, chat: Option<&str>, message: &str) {
    let mut words = message.split(crate::typed_command::is_space).filter(|word| !word.is_empty());
    if words.next() == Some("/session")
        && matches!(words.next(), Some("pin" | "unpin"))
        && let Some(chat) = chat
        && pins_of(data_dir, chat).is_ok_and(|kept| !kept.is_empty())
    {
        if let Err(e) = change_pins(data_dir, |all| drop(all.remove(chat))) {
            crate::support::note(data_dir, &format!("could not forget the account chosen for a chat: {e}"));
        }
    }
}

/// Why a chat no longer keeps to the chosen account: the line in the chat and what is behind it. `None`: it still does.
pub(crate) fn choice_ended(chosen: i64, accounts: &[SignedIn]) -> Option<(&'static str, &'static str)> {
    match accounts.iter().find(|a| a.id == chosen) {
        None => Some(("The account you chose is signed out; the chat chooses by itself now", "Sign in with it again, or choose another one under Account and model.")),
        Some(kept) if !kept.active && accounts.iter().any(|a| a.active) => {
            Some(("The account you chose could not answer; the chat goes on with another one", "It stays with that one. When yours can answer again, choose it again under Account and model."))
        }
        Some(_) => None,
    }
}

/// The last time an open chat went on with another account of a provider: the engine's numbers, which the window turns into names.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountMove {
    pub provider: String,
    pub from: i64,
    pub to: i64,
    /// Milliseconds since 1970.
    pub at: u64,
}

/// Which account answered last, by provider, and the last change of it.
#[derive(Default)]
pub(crate) struct Answered {
    last: BTreeMap<String, i64>,
    pub moved: Option<AccountMove>,
}

impl Answered {
    /// `message`: a finished message as the engine sends it.
    pub fn note(&mut self, message: &Value, now: u64) {
        if message.get("role").and_then(Value::as_str) == Some("assistant")
            && let Some(provider) = message.get("provider").and_then(Value::as_str)
            && let Some(to) = message.get("credentialId").and_then(Value::as_i64)
            && let Some(from) = self.last.insert(provider.to_owned(), to)
            && from != to
        {
            self.moved = Some(AccountMove { provider: provider.to_owned(), from, to, at: now });
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn what_is_left_is_read_the_way_the_engine_reads_it() {
        let report = json!({
            "reports": [
                {"provider": "anthropic", "metadata": {"email": "one@example.test", "orgId": "o1"}, "limits": [
                    {"label": "Claude 5 Hour", "window": {"label": "5 Hour", "resetsAt": 1000.0}, "amount": {"usedFraction": 0.38, "unit": "percent"}, "status": "ok"},
                    {"label": "Claude 7 Day", "window": {}, "amount": {"used": 100, "unit": "percent"}, "status": "unknown"},
                    {"label": "", "window": {"label": "Weekly"}, "amount": {"used": 5, "limit": 20, "unit": "requests"}},
                    {"label": "No figure", "amount": {"unit": "unknown"}, "status": "exhausted"}]},
                {"provider": "kimi-code", "metadata": {"credentialId": 9}, "limits": []}],
            "accountsWithoutUsage": [{"provider": "anthropic", "type": "oauth", "email": "two@example.test", "usageAuthRejected": true}]
        });
        let all = usage_of(&report);
        assert_eq!(all.len(), 3);
        assert_eq!(all[0].who.as_deref(), Some("one@example.test"));
        let seen: Vec<_> = all[0].limits.iter().map(|l| (l.label.as_str(), l.left_percent, l.used_up)).collect();
        assert_eq!(seen, [("Claude 5 Hour", Some(62.0), false), ("Claude 7 Day", Some(0.0), true), ("Weekly", Some(75.0), false), ("No figure", None, true)]);
        assert_eq!((all[1].account, all[1].who.clone()), (Some(9), None));
        assert!(all[2].sign_in_again && all[2].limits.is_empty());
        assert!(usage_of(&json!({})).is_empty());
    }

    #[test]
    fn only_an_account_with_a_reset_ready_is_offered_one() {
        let report = json!({"accounts": [
            {"provider": "openai-codex", "credentialId": 3, "email": "a@example.test", "availableCount": 2, "redeemableCount": 1, "soonestExpiry": "2027-01-02T00:00:00Z"},
            {"provider": "openai-codex", "credentialId": 4, "availableCount": 1, "redeemableCount": 0},
            {"provider": "anthropic", "credentialId": 5, "error": "HTTP 401"}]});
        assert_eq!(resets_of(&report), [Reset { provider: "openai-codex".into(), account: 3, who: Some("a@example.test".into()), ready: 1, expires_at: Some("2027-01-02T00:00:00Z".into()) }]);
    }

    #[test]
    fn the_engines_answer_to_a_choice_of_account_is_told_in_plain_words() {
        assert_eq!(pin_command(Some(12)), "/session pin OAuth credential #12");
        assert_eq!(pin_command(None), "/session unpin");
        assert!(pin_outcome(Some(1), "Pinned a@example.test to this session for Anthropic.").is_ok());
        assert!(pin_outcome(None, "Unpinned a@example.test; Anthropic account selection is automatic again.").is_ok());
        assert!(pin_outcome(None, "No Anthropic account is pinned to this session.").is_ok(), "it already chooses by itself");
        assert!(pin_outcome(Some(1), "No Anthropic account is pinned to this session.").is_err());
        for refused in ["Cannot pin an account while the session is streaming.", "No Anthropic account matches \"nobody@example.test\".", "nobody@example.test is no longer available to pin.", "No stored OAuth accounts for Anthropic. Use /login to add one."] {
            let words = pin_outcome(Some(1), refused).unwrap_err();
            assert!(!words.contains("example.test"), "{words}");
            assert!(is_pin_reply(refused), "{refused}");
        }
        assert!(!is_pin_reply("Session renamed to \"Bond prices\"."));
    }

    #[test]
    fn a_chats_own_account_is_kept_by_number_and_given_up_when_the_person_types_the_command() {
        let dir = std::env::temp_dir().join(format!("lios-account-pins-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let of = |chat: &str| pins_of(&dir, chat).unwrap();
        remember_pin(&dir, "chat-1", "anthropic", Some(4)).unwrap();
        remember_pin(&dir, "chat-1", "openai-codex", Some(5)).unwrap();
        remember_pin(&dir, "chat-2", "anthropic", Some(6)).unwrap();
        assert_eq!(of("chat-1").into_iter().collect::<Vec<_>>(), [("anthropic".to_owned(), 4), ("openai-codex".to_owned(), 5)]);
        remember_pin(&dir, "chat-1", "anthropic", None).unwrap();
        assert_eq!(of("chat-1").len(), 1);
        heed_typed(&dir, Some("chat-1"), "/session info");
        assert_eq!(of("chat-1").len(), 1);
        heed_typed(&dir, Some("chat-1"), "  /session  pin someone");
        assert!(of("chat-1").is_empty());
        assert_eq!(of("chat-2").len(), 1, "another chat keeps its own");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_choice_that_could_not_be_forgotten_is_in_the_apps_own_log() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("lios-account-pins-stays-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        remember_pin(&dir, "chat-1", "anthropic", Some(4)).unwrap();
        crate::support::note(&dir, "started");
        // Nothing new can be made in the folder; the log is there already and takes its line.
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o500)).unwrap();
        heed_typed(&dir, Some("chat-1"), "/session pin someone");
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).unwrap();
        assert_eq!(pins_of(&dir, "chat-1").unwrap().len(), 1);
        let log = std::fs::read_to_string(dir.join("host.log")).unwrap();
        assert!(log.contains("could not forget the account chosen for a chat"), "{log}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn when_there_are_too_many_the_oldest_choice_goes_whatever_the_chats_are_called() {
        let dir = std::env::temp_dir().join(format!("lios-account-pins-many-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        // The names run against the time: the last name is the oldest choice.
        let all: Pins = (0..PINS_KEPT).map(|n| (format!("chat-{:04}", 9999 - n), Kept { at: 1000 + n as u64, accounts: BTreeMap::from([("anthropic".to_owned(), 1)]) })).collect();
        safe_file::write(&dir.join(PINS_FILE), &serde_json::to_vec(&all).unwrap()).unwrap();
        remember_at(&dir, "chat-0000", "anthropic", Some(2), 5000).unwrap();
        assert!(pins_of(&dir, "chat-9999").unwrap().is_empty(), "the oldest went");
        assert_eq!(pins_of(&dir, "chat-9998").unwrap().len(), 1);
        assert_eq!(pins_of(&dir, "chat-0000").unwrap()["anthropic"], 2, "the new one stays");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_damaged_file_is_not_an_empty_one_and_is_kept_beside_the_new_one() {
        let dir = std::env::temp_dir().join(format!("lios-account-pins-damaged-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        safe_file::write(&dir.join(PINS_FILE), b"{\"chat-1\": ").unwrap();
        assert_eq!(pins_of(&dir, "chat-1"), Err(Unreadable));
        heed_typed(&dir, Some("chat-1"), "/session pin someone");
        assert_eq!(pins_of(&dir, "chat-1"), Err(Unreadable), "nothing is written over it by the way");
        remember_pin(&dir, "chat-2", "anthropic", Some(6)).unwrap();
        assert_eq!(pins_of(&dir, "chat-2").unwrap().len(), 1);
        assert_eq!(std::fs::read(dir.join("account-pins (could not be read).json")).unwrap(), b"{\"chat-1\": ");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_choice_ends_when_its_account_is_signed_out_or_another_one_answers() {
        let one = |id, active| SignedIn { id, label: "one@example.test".into(), detail: String::new(), active, key: false };
        assert_eq!(choice_ended(4, &[one(4, true), one(5, false)]), None);
        assert_eq!(choice_ended(4, &[one(4, false), one(5, false)]), None, "the engine names none in use: nothing is known");
        assert!(choice_ended(4, &[one(4, false), one(5, true)]).unwrap().0.contains("could not answer"));
        assert!(choice_ended(4, &[one(5, true)]).unwrap().0.contains("signed out"));
        assert!(choice_ended(4, &[]).unwrap().0.contains("signed out"));
    }

    #[test]
    fn the_last_change_of_account_is_known_by_number_and_time() {
        let mut answered = Answered::default();
        let says = |provider: &str, id: i64| json!({"role": "assistant", "provider": provider, "credentialId": id});
        answered.note(&says("anthropic", 4), 1);
        answered.note(&says("openai-codex", 9), 2);
        answered.note(&json!({"role": "user", "provider": "anthropic", "credentialId": 8}), 3);
        assert_eq!(answered.moved, None);
        answered.note(&says("anthropic", 5), 4);
        answered.note(&says("anthropic", 5), 6);
        assert_eq!(answered.moved, Some(AccountMove { provider: "anthropic".into(), from: 4, to: 5, at: 4 }));
    }
}
