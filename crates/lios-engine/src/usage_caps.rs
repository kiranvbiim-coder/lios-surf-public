//! The AI usage limit: an optional warn level and stop level for one chat, in the engine's own unit (USD), passed to the pinned
//! engine at start, and an optional stop level in requests for a sign-in that reports no price. **Nothing is set by default**: the
//! engine runs as it is unless the person or a signed administrator policy sets a limit. The engine does the counting and the
//! stopping of dollars; this file only decides the numbers (design note R).
//!
//! Engine mechanism (omp 19.8.2, `omp --help`): `--warn-cost=<value>` "Warn once when the session's spend, subagents included,
//! reaches this many USD" and `--max-cost=<value>` "Stop sending model requests once the session's spend reaches this many USD;
//! requests already in flight can finish past it". Settings `session.warnCost` / `session.maxCost`. Details in
//! `docs/design-notes/R-cost-caps.md`.
//!
//! Money here is whole **cents** (`u32`), so the policy file and the comparisons never meet a float.
//!
//! **Who can lower and who can raise.** The person chooses a warn and a stop level per workspace (`usage-prefs.json` in the
//! profile) and may raise one chat's stop level ("Raise the limit for this chat"). A *signed* administrator policy
//! (`policy.signed.json`, `maxCostCents`, `warnCostCents`) is a ceiling nobody below it can pass. The unsigned `policy.json` takes
//! part only as a second ceiling (`min`): it can lower what applies, never raise it above the person's choice or the signed
//! ceiling. A signed file that does not verify caps everything at the product defaults.

use std::{collections::BTreeMap, fs, path::Path};

use serde::{Deserialize, Serialize};

use crate::{
    chat_policy::{AdminPolicy, AdminState, read_policies},
    signing::TrustStore,
};

pub const PREFS_FILE: &str = "usage-prefs.json";

/// What applies only when a signed administrator file cannot be trusted: the most careful limit, so a forged or damaged file never
/// leaves a chat unlimited. Not a product default (there is none).
pub const UNTRUSTED_POLICY_WARN_CENTS: u32 = 100;
pub const UNTRUSTED_POLICY_STOP_CENTS: u32 = 300;
pub const UNTRUSTED_POLICY_STOP_REQUESTS: u32 = 200;
/// What a person may type: from one cent to $1,000, and from one request to 100,000.
pub const MIN_CENTS: u32 = 1;
pub const MAX_CENTS: u32 = 100_000;
pub const MIN_REQUESTS: u32 = 1;
pub const MAX_REQUESTS: u32 = 100_000;

/// The numbers a chat is started with. `None` is "no limit set".
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageCaps {
    pub warn_cents: Option<u32>,
    pub stop_cents: Option<u32>,
    /// A stop level in model requests, counted by the host (the engine has no per-chat request limit).
    pub stop_requests: Option<u32>,
}

/// `1234` is `12.34`: the text the engine's flags take (USD).
pub fn usd(cents: u32) -> String {
    format!("{}.{:02}", cents / 100, cents % 100)
}

impl UsageCaps {
    /// The engine's own flags, only for the levels that are set. With nothing set the engine gets no flag.
    pub fn args(&self) -> Vec<String> {
        let mut args = Vec::new();
        if let Some(c) = self.warn_cents {
            args.extend(["--warn-cost".to_owned(), usd(c)]);
        }
        if let Some(c) = self.stop_cents {
            args.extend(["--max-cost".to_owned(), usd(c)]);
        }
        args
    }

    /// No dollar limit and no request limit.
    pub fn is_unset(&self) -> bool {
        self.warn_cents.is_none() && self.stop_cents.is_none() && self.stop_requests.is_none()
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceLevels {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warn_cents: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stop_cents: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stop_requests: Option<u32>,
}

/// What a person may choose: each level in range and the reminder below the stop. Answers in a sentence. Unset is always fine.
pub fn validate(levels: WorkspaceLevels) -> Result<(), String> {
    let cents = |c: Option<u32>| c.is_none_or(|c| (MIN_CENTS..=MAX_CENTS).contains(&c));
    if !cents(levels.warn_cents) || !cents(levels.stop_cents) {
        return Err("Use an amount from $0.01 to $1,000, or leave it empty for no limit.".to_owned());
    }
    if levels.stop_requests.is_some_and(|r| !(MIN_REQUESTS..=MAX_REQUESTS).contains(&r)) {
        return Err("Use a number of requests from 1 to 100,000, or leave it empty for no limit.".to_owned());
    }
    if let (Some(w), Some(s)) = (levels.warn_cents, levels.stop_cents)
        && w >= s
    {
        return Err("The reminder must be lower than the stop.".to_owned());
    }
    Ok(())
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PrefsFile {
    #[serde(default)]
    workspaces: BTreeMap<String, WorkspaceLevels>,
    /// The dollar stop level a person raised one chat to, by chat id.
    #[serde(default)]
    chats: BTreeMap<String, u32>,
    /// The request stop level a person raised one chat to, by chat id.
    #[serde(default)]
    chat_requests: BTreeMap<String, u32>,
    /// So many minutes the AI may work on one message, by workspace. The host counts them.
    #[serde(default)]
    run_minutes: BTreeMap<String, u32>,
}

/// What applies now, and why it may differ from what the person asked for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Effective {
    /// What the engine and the host are started with.
    pub caps: UsageCaps,
    /// The highest dollar stop level any rule above the person allows. `None`: no ceiling.
    pub ceiling_stop_cents: Option<u32>,
    /// The highest request stop level any rule above the person allows. `None`: no ceiling.
    pub ceiling_requests: Option<u32>,
    /// A signed administrator policy (or a signed file that cannot be trusted) is why a level applies or is lower than the person asked for.
    pub limited_by_admin: bool,
    /// A signed administrator policy sets (or a file that cannot be trusted pins) a stop level, so a raise stops at it.
    pub admin_ceiling: bool,
    /// Whether "Raise the limit for this chat" can still raise a level that is set.
    pub can_raise: bool,
    /// Set when a signed policy file could not be trusted.
    pub policy_problem: Option<String>,
    /// Something else the person should know about these levels, a whole sentence.
    pub note: Option<String>,
}

fn lowest(a: Option<u32>, b: Option<u32>) -> Option<u32> {
    match (a, b) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (a, b) => a.or(b),
    }
}

/// A ceiling only ever lowers; where nothing was set it sets.
fn under(level: Option<u32>, ceiling: Option<u32>) -> Option<u32> {
    lowest(level, ceiling)
}

/// The rule, apart from the files. `person` is the workspace's saved levels; `chat_stop` and `chat_requests` the levels this chat was raised to.
pub fn effective(person: WorkspaceLevels, chat_stop: Option<u32>, chat_requests: Option<u32>, unsigned: &AdminPolicy, admin: &AdminState) -> Effective {
    let mut stop = match (person.stop_cents, chat_stop) {
        (Some(s), Some(r)) => Some(s.max(r)),
        (s, r) => s.or(r),
    };
    let mut requests = match (person.stop_requests, chat_requests) {
        (Some(s), Some(r)) => Some(s.max(r)),
        (s, r) => s.or(r),
    };
    let mut warn = person.warn_cents;
    let (signed_stop, signed_warn, signed_requests, problem) = match admin {
        AdminState::None => (None, None, None, None),
        AdminState::Valid(policy) => (policy.max_cost_cents, policy.warn_cost_cents, policy.max_requests, None),
        // A signed file we cannot trust: nothing may rise above the most careful numbers.
        AdminState::Invalid(reason) => (Some(UNTRUSTED_POLICY_STOP_CENTS), Some(UNTRUSTED_POLICY_WARN_CENTS), Some(UNTRUSTED_POLICY_STOP_REQUESTS), Some(reason.clone())),
    };
    // A signed ceiling first: whatever it takes away or sets is the administrator's doing.
    let before = (stop, warn, requests);
    stop = under(stop, signed_stop);
    warn = under(warn, signed_warn);
    requests = under(requests, signed_requests);
    let limited_by_admin = (stop, warn, requests) != before;
    // The unsigned file is a second ceiling: it can only take away.
    let stop_ceiling = lowest(signed_stop, unsigned.max_cost_cents);
    let requests_ceiling = lowest(signed_requests, unsigned.max_requests);
    stop = under(stop, unsigned.max_cost_cents);
    warn = under(warn, unsigned.warn_cost_cents);
    requests = under(requests, unsigned.max_requests);
    stop = stop.map(|s| s.clamp(MIN_CENTS, MAX_CENTS));
    requests = requests.map(|r| r.clamp(MIN_REQUESTS, MAX_REQUESTS));
    // A reminder at or above the stop would say nothing: keep it one cent below (or at the stop when the stop is one cent).
    warn = warn.map(|w| match stop {
        Some(s) => w.clamp(MIN_CENTS, s.saturating_sub(1).max(MIN_CENTS)),
        None => w.clamp(MIN_CENTS, MAX_CENTS),
    });
    let money_raisable = stop.is_some_and(|s| stop_ceiling.is_none_or(|c| s < c) && s < MAX_CENTS);
    let requests_raisable = requests.is_some_and(|r| requests_ceiling.is_none_or(|c| r < c) && r < MAX_REQUESTS);
    Effective {
        caps: UsageCaps { warn_cents: warn, stop_cents: stop, stop_requests: requests },
        ceiling_stop_cents: stop_ceiling,
        ceiling_requests: requests_ceiling,
        limited_by_admin,
        admin_ceiling: signed_stop.is_some() || signed_requests.is_some(),
        can_raise: money_raisable || requests_raisable,
        policy_problem: problem,
        note: None,
    }
}

/// The stop level "Raise the limit for this chat" moves a chat to: twice the current one, never past the ceiling. `None` when it
/// is already at the ceiling.
pub fn raised_stop(stop: u32, ceiling: Option<u32>, max: u32) -> Option<u32> {
    let top = ceiling.unwrap_or(max).min(max);
    (stop < top).then(|| stop.saturating_mul(2).max(stop + 1).min(top))
}

/// While the saved limits cannot be read the most careful ones apply: no limit at all would spend money the person meant to keep.
const CAREFUL: WorkspaceLevels = WorkspaceLevels { warn_cents: Some(UNTRUSTED_POLICY_WARN_CENTS), stop_cents: Some(UNTRUSTED_POLICY_STOP_CENTS), stop_requests: Some(UNTRUSTED_POLICY_STOP_REQUESTS) };
const NOT_READ: &str = "Your saved usage limits could not be read, so low ones apply for now. Set your limits again in Settings; the old file is kept.";

/// `session.warnCost` and `session.maxCost` of the engine's own settings file, in cents. The file is read as text: asking the engine for them starts a program.
fn engine_levels(profile_root: &Path) -> (Option<u32>, Option<u32>) {
    let text = fs::read_to_string(profile_root.join("config/agent/config.yml")).unwrap_or_default();
    let of = |key: &str| {
        text.lines()
            .skip_while(|l| l.trim_end() != "session:")
            .skip(1)
            .take_while(|l| l.starts_with(' ') || l.trim().is_empty())
            .find_map(|l| l.trim().strip_prefix(key)?.strip_prefix(':')?.trim().parse::<f64>().ok())
            .filter(|dollars| *dollars > 0.0)
            .map(|dollars| ((dollars * 100.0).round() as u32).clamp(MIN_CENTS, MAX_CENTS))
    };
    (of("warnCost"), of("maxCost"))
}

fn change_prefs(profile_root: &Path, change: impl FnOnce(&mut PrefsFile)) -> Result<(), String> {
    crate::safe_file::change(&profile_root.join(PREFS_FILE), "Your usage limits", PrefsFile::default, change).map_err(|e| crate::redact::redact(&e.to_string()))
}

/// Reads the files in `profile_root` and says what applies to `workspace` and, when given, to the chat `session`.
pub fn load(profile_root: &Path, workspace: &str, session: Option<&str>, trust: &TrustStore) -> Effective {
    let (mut prefs, not_read) = match crate::safe_file::read::<PrefsFile>(&profile_root.join(PREFS_FILE)) {
        Ok(prefs) => (prefs, false),
        Err(crate::safe_file::Unreadable) => (PrefsFile::default(), true),
    };
    let person = if not_read { CAREFUL } else { prefs.workspaces.remove(workspace).unwrap_or_default() };
    let chat = session.and_then(|s| prefs.chats.get(s).copied());
    let chat_requests = session.and_then(|s| prefs.chat_requests.get(s).copied());
    let (mut unsigned, admin) = read_policies(profile_root, trust);
    // The same two levels can be set among all the engine's settings. The flags a chat starts with beat those, so they count here as a ceiling: the lower
    // of the two applies.
    let (warn, stop) = engine_levels(profile_root);
    unsigned.warn_cost_cents = lowest(unsigned.warn_cost_cents, warn);
    unsigned.max_cost_cents = lowest(unsigned.max_cost_cents, stop);
    let mut now = effective(person, chat, chat_requests, &unsigned, &admin);
    now.note = if not_read {
        Some(NOT_READ.to_owned())
    } else {
        stop.filter(|low| now.caps.stop_cents == Some(*low) && lowest(person.stop_cents, chat) != Some(*low))
            .map(|low| format!("The limit in dollars set under All settings, Cost, applies here: ${}.{:02}.", low / 100, low % 100))
    };
    now
}

/// Saves a person's own levels for a workspace (empty = no limit). Refused (with a sentence) when they are not a sensible set.
pub fn save_workspace(profile_root: &Path, workspace: &str, levels: WorkspaceLevels) -> Result<(), String> {
    validate(levels)?;
    change_prefs(profile_root, |file| { file.workspaces.insert(workspace.to_owned(), levels); })
}

/// A day at most.
pub const MAX_RUN_MINUTES: u32 = 1_440;

/// The time limit of one run in a workspace. While the file cannot be read, a careful one.
pub fn run_minutes(profile_root: &Path, workspace: &str) -> Option<u32> {
    match crate::safe_file::read::<PrefsFile>(&profile_root.join(PREFS_FILE)) {
        Ok(prefs) => prefs.run_minutes.get(workspace).map(|m| (*m).clamp(1, MAX_RUN_MINUTES)),
        Err(crate::safe_file::Unreadable) => Some(30),
    }
}

pub fn save_run_minutes(profile_root: &Path, workspace: &str, minutes: Option<u32>) -> Result<(), String> {
    if minutes.is_some_and(|m| !(1..=MAX_RUN_MINUTES).contains(&m)) {
        return Err("Use a whole number of minutes from 1 to 1,440, or leave it empty for no limit.".to_owned());
    }
    change_prefs(profile_root, |file| match minutes {
        Some(m) => drop(file.run_minutes.insert(workspace.to_owned(), m)),
        None => drop(file.run_minutes.remove(workspace)),
    })
}

/// What a raise moved each level to; `None` for a level that is not set (or not raised).
pub type Raised = (Option<u32>, Option<u32>);

/// Raises one chat's stop levels (see [`raised_stop`]) and says what they are now. `Err` when nothing is set or a ceiling stops it.
pub fn raise_chat(profile_root: &Path, workspace: &str, session: &str, trust: &TrustStore) -> Result<Raised, String> {
    let now = load(profile_root, workspace, Some(session), trust);
    let money = now.caps.stop_cents.and_then(|s| raised_stop(s, now.ceiling_stop_cents, MAX_CENTS));
    let requests = now.caps.stop_requests.and_then(|r| raised_stop(r, now.ceiling_requests, MAX_REQUESTS));
    if money.is_none() && requests.is_none() {
        return Err(if now.caps.stop_cents.is_none() && now.caps.stop_requests.is_none() {
            "No usage limit is set for this chat, so there is nothing to raise.".to_owned()
        } else if now.admin_ceiling {
            "Your administrator set this limit, so it cannot be raised here. Ask them if this chat needs more.".to_owned()
        } else {
            "This is already the highest limit that applies on this computer.".to_owned()
        });
    }
    change_prefs(profile_root, |file| {
        if let Some(m) = money {
            file.chats.insert(session.to_owned(), m);
        }
        if let Some(r) = requests {
            file.chat_requests.insert(session.to_owned(), r);
        }
    })?;
    Ok((money, requests))
}

#[cfg(test)]
mod tests {
    use ed25519_dalek::SigningKey;

    use super::*;
    use crate::{chat_policy::sign_policy, signing::TrustedKey};

    fn policy(max: Option<u32>, warn: Option<u32>) -> AdminPolicy {
        AdminPolicy { max_cost_cents: max, warn_cost_cents: warn, ..AdminPolicy::default() }
    }

    #[test]
    fn of_the_two_places_for_a_limit_in_dollars_the_lower_one_applies() {
        let d = std::env::temp_dir().join(format!("lios-caps-two-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(d.join("config/agent")).unwrap();
        let trust = TrustStore::builtin();
        save_workspace(&d, "/w", levels(None, Some(500))).unwrap();
        fs::write(d.join("config/agent/config.yml"), "theme:\n  maxCost: 1\nsession:\n  warnCost: 1.5\n  maxCost: 2\n").unwrap();
        let now = load(&d, "/w", None, &trust);
        assert_eq!((now.caps.warn_cents, now.caps.stop_cents), (Some(150), Some(200)));
        assert!(now.note.unwrap().contains("$2.00") && !now.can_raise);
        save_workspace(&d, "/w", levels(None, Some(100))).unwrap();
        let now = load(&d, "/w", None, &trust);
        assert_eq!((now.caps.stop_cents, now.note), (Some(100), None));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn the_minutes_of_a_run_are_kept_by_workspace_and_beside_the_other_limits() {
        let d = std::env::temp_dir().join(format!("lios-caps-minutes-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        save_workspace(&d, "/w", levels(None, Some(500))).unwrap();
        assert_eq!(run_minutes(&d, "/w"), None, "nothing is set by default");
        save_run_minutes(&d, "/w", Some(45)).unwrap();
        assert!(save_run_minutes(&d, "/w", Some(0)).is_err() && save_run_minutes(&d, "/w", Some(1_441)).is_err());
        assert_eq!((run_minutes(&d, "/w"), run_minutes(&d, "/other"), load(&d, "/w", None, &TrustStore::builtin()).caps.stop_cents), (Some(45), None, Some(500)));
        save_run_minutes(&d, "/w", None).unwrap();
        assert_eq!(run_minutes(&d, "/w"), None);
        fs::write(d.join(PREFS_FILE), "{").unwrap();
        assert_eq!(run_minutes(&d, "/w"), Some(30), "a limit that cannot be read is not no limit");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn limits_that_cannot_be_read_are_never_no_limits_and_the_file_is_kept() {
        let d = std::env::temp_dir().join(format!("lios-caps-damaged-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        let trust = TrustStore::builtin();
        save_workspace(&d, "/w", levels(None, Some(500))).unwrap();
        let whole = fs::read_to_string(d.join(PREFS_FILE)).unwrap();
        let half = &whole[..whole.len() / 2];
        fs::write(d.join(PREFS_FILE), half).unwrap();
        let now = load(&d, "/w", None, &trust);
        assert!(now.caps.stop_cents.is_some_and(|c| c <= 500) && now.note.is_some(), "{now:?}");
        save_workspace(&d, "/other", levels(None, Some(100))).unwrap();
        let kept = fs::read_dir(&d).unwrap().flatten().find(|e| e.file_name().to_string_lossy().contains("could not be read")).expect("the old file is kept");
        assert_eq!(fs::read_to_string(kept.path()).unwrap(), half);
        assert_eq!(load(&d, "/other", None, &trust).caps.stop_cents, Some(100));
        let _ = fs::remove_dir_all(&d);
    }

    fn levels(warn: Option<u32>, stop: Option<u32>) -> WorkspaceLevels {
        WorkspaceLevels { warn_cents: warn, stop_cents: stop, stop_requests: None }
    }

    fn eff(person: WorkspaceLevels, unsigned: &AdminPolicy, admin: &AdminState) -> Effective {
        effective(person, None, None, unsigned, admin)
    }

    fn keys() -> (SigningKey, TrustStore, SigningKey) {
        let publisher = SigningKey::from_bytes(&[7; 32]);
        let trust = TrustStore::new(vec![TrustedKey { id: "limuria-1".into(), publisher: "Limuria".into(), public: publisher.verifying_key().to_bytes() }]);
        (publisher, trust, SigningKey::from_bytes(&[9; 32]))
    }

    fn dir(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("lios-usage-caps-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn with_nothing_saved_no_limit_is_set_and_the_engine_gets_no_flag() {
        let got = eff(WorkspaceLevels::default(), &AdminPolicy::default(), &AdminState::None);
        assert!(got.caps.is_unset());
        assert!(got.caps.args().is_empty(), "no --warn-cost / --max-cost unless someone set one: {:?}", got.caps.args());
        assert!(!got.can_raise && !got.limited_by_admin && got.policy_problem.is_none());
    }

    #[test]
    fn a_level_the_person_set_reaches_the_engine_and_a_lone_reminder_is_allowed() {
        let both = eff(levels(Some(100), Some(300)), &AdminPolicy::default(), &AdminState::None);
        assert_eq!(both.caps.args(), ["--warn-cost", "1.00", "--max-cost", "3.00"]);
        assert!(both.can_raise);
        let warn_only = eff(levels(Some(100), None), &AdminPolicy::default(), &AdminState::None);
        assert_eq!(warn_only.caps.args(), ["--warn-cost", "1.00"]);
        assert!(!warn_only.can_raise, "nothing is set to stop, so nothing to raise");
    }

    #[test]
    fn a_signed_ceiling_lowers_what_the_person_asked_for_and_sets_a_limit_where_the_person_set_none() {
        let got = eff(levels(Some(500), Some(2000)), &AdminPolicy::default(), &AdminState::Valid(policy(Some(800), Some(300))));
        assert_eq!(got.caps, UsageCaps { warn_cents: Some(300), stop_cents: Some(800), stop_requests: None });
        assert!(got.limited_by_admin);
        assert_eq!(got.ceiling_stop_cents, Some(800));
        let unset = eff(WorkspaceLevels::default(), &AdminPolicy::default(), &AdminState::Valid(policy(Some(800), None)));
        assert_eq!(unset.caps.stop_cents, Some(800), "a signed policy still applies when the person set nothing");
        assert!(unset.limited_by_admin && unset.admin_ceiling && !unset.can_raise);
    }

    #[test]
    fn an_unsigned_file_can_only_lower_never_raise_above_the_signed_ceiling_or_the_persons_own_choice() {
        let person = levels(Some(50), Some(200));
        let raise = policy(Some(1_000_000), Some(1_000_000));
        assert_eq!(eff(person, &raise, &AdminState::None).caps, UsageCaps { warn_cents: Some(50), stop_cents: Some(200), stop_requests: None });
        let got = effective(person, Some(5000), None, &policy(Some(5000), None), &AdminState::Valid(policy(Some(500), None)));
        assert_eq!(got.caps.stop_cents, Some(500));
        assert!(!got.can_raise);
        let got = eff(person, &policy(Some(100), None), &AdminState::None);
        assert_eq!(got.caps.stop_cents, Some(100));
        assert!(!got.limited_by_admin);
    }

    #[test]
    fn a_signed_file_that_does_not_verify_holds_everything_at_the_most_careful_numbers() {
        let person = levels(Some(5000), Some(9000));
        let got = effective(person, Some(20_000), None, &AdminPolicy::default(), &AdminState::Invalid("bad signature".into()));
        assert_eq!(got.caps, UsageCaps { warn_cents: Some(100), stop_cents: Some(300), stop_requests: Some(200) });
        assert!(got.limited_by_admin && !got.can_raise && got.policy_problem.is_some());
        let lower = levels(Some(10), Some(20));
        assert_eq!(eff(lower, &AdminPolicy::default(), &AdminState::Invalid("x".into())).caps.stop_cents, Some(20));
    }

    #[test]
    fn a_reminder_never_sits_at_or_above_the_stop() {
        let got = eff(levels(Some(900), Some(400)), &AdminPolicy::default(), &AdminState::None);
        assert!(got.caps.warn_cents < got.caps.stop_cents, "{got:?}");
        assert!(validate(levels(Some(300), Some(300))).is_err() && validate(levels(Some(0), Some(300))).is_err() && validate(levels(Some(100), Some(100_001))).is_err());
        assert!(validate(levels(Some(1), Some(2))).is_ok() && validate(WorkspaceLevels::default()).is_ok() && validate(levels(None, Some(5))).is_ok());
        assert!(validate(WorkspaceLevels { stop_requests: Some(0), ..Default::default() }).is_err());
    }

    #[test]
    fn requests_are_a_second_limit_that_a_signed_policy_can_set_and_only_lower() {
        let person = WorkspaceLevels { stop_requests: Some(500), ..Default::default() };
        let signed = AdminPolicy { max_requests: Some(120), ..AdminPolicy::default() };
        let got = eff(person, &AdminPolicy::default(), &AdminState::Valid(signed.clone()));
        assert_eq!(got.caps.stop_requests, Some(120));
        assert!(got.limited_by_admin && !got.can_raise);
        let none = eff(WorkspaceLevels::default(), &AdminPolicy::default(), &AdminState::Valid(signed));
        assert_eq!(none.caps.stop_requests, Some(120), "set by the signed policy when the person set none");
        // Nothing set about dollars: the engine still gets no flag.
        assert!(none.caps.args().is_empty());
    }

    #[test]
    fn raising_one_chat_doubles_its_stop_level_up_to_the_ceiling_and_then_refuses() {
        assert_eq!(raised_stop(300, None, MAX_CENTS), Some(600));
        assert_eq!(raised_stop(300, Some(500), MAX_CENTS), Some(500));
        assert_eq!(raised_stop(500, Some(500), MAX_CENTS), None);
        assert_eq!(raised_stop(MAX_CENTS, None, MAX_CENTS), None);
        assert_eq!(raised_stop(1, None, MAX_CENTS), Some(2));
    }

    #[test]
    fn files_round_trip_and_a_raise_belongs_to_one_chat_only() {
        let (publisher, trust, _) = keys();
        let d = dir("files");
        assert!(load(&d, "/w", None, &trust).caps.is_unset(), "nothing set by default");
        assert!(raise_chat(&d, "/w", "chat-1", &trust).unwrap_err().contains("No usage limit is set"));
        save_workspace(&d, "/w", levels(Some(20), Some(50))).unwrap();
        assert_eq!(load(&d, "/w", None, &trust).caps, UsageCaps { warn_cents: Some(20), stop_cents: Some(50), stop_requests: None });
        assert!(load(&d, "/other", None, &trust).caps.is_unset(), "another workspace keeps no limit");
        assert_eq!(raise_chat(&d, "/w", "chat-1", &trust), Ok((Some(100), None)));
        assert_eq!(load(&d, "/w", Some("chat-1"), &trust).caps.stop_cents, Some(100));
        assert_eq!(load(&d, "/w", Some("chat-2"), &trust).caps.stop_cents, Some(50), "another chat is not raised");
        assert!(save_workspace(&d, "/w", levels(Some(60), Some(50))).is_err());
        // Clearing the levels puts the workspace back to no limit.
        save_workspace(&d, "/other", WorkspaceLevels::default()).unwrap();
        assert!(load(&d, "/other", None, &trust).caps.is_unset());
        fs::write(d.join(crate::chat_policy::SIGNED_POLICY_FILE), sign_policy(&policy(Some(100), None), &publisher, "limuria-1")).unwrap();
        let err = raise_chat(&d, "/w", "chat-1", &trust).unwrap_err();
        assert!(err.contains("administrator") && !err.contains("max"), "{err}");
        assert_eq!(load(&d, "/w", Some("chat-1"), &trust).caps.stop_cents, Some(100));
    }

    #[test]
    fn requests_and_dollars_are_raised_together_and_each_stops_at_its_own_ceiling() {
        let (_, trust, _) = keys();
        let d = dir("both");
        save_workspace(&d, "/w", WorkspaceLevels { warn_cents: None, stop_cents: Some(50), stop_requests: Some(40) }).unwrap();
        assert_eq!(raise_chat(&d, "/w", "c", &trust), Ok((Some(100), Some(80))));
        let got = load(&d, "/w", Some("c"), &trust);
        assert_eq!((got.caps.stop_cents, got.caps.stop_requests), (Some(100), Some(80)));
    }

    #[test]
    fn an_unsigned_policy_file_lowers_but_a_forged_signed_one_only_pins_the_careful_numbers() {
        let (_, trust, forger) = keys();
        let d = dir("files2");
        fs::write(d.join(crate::chat_policy::UNSIGNED_POLICY_FILE), r#"{"maxCostCents": 40}"#).unwrap();
        assert_eq!(load(&d, "/w", None, &trust).caps.stop_cents, Some(40), "an unsigned file may set a limit where none was set");
        fs::write(d.join(crate::chat_policy::SIGNED_POLICY_FILE), sign_policy(&policy(Some(99_999), None), &forger, "limuria-1")).unwrap();
        let got = load(&d, "/w", None, &trust);
        assert!(got.policy_problem.is_some());
        assert_eq!(got.caps.stop_cents, Some(40), "the lower of the unsigned file and the careful numbers");
    }
}
