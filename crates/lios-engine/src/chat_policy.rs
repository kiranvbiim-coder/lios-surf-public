//! Whether the model's reasoning is shown, and the administrator's signed limits (design note L).
//!
//! Every step is always shown in full (owner decision, 20 Dec 2026): there is no Plain level and no detail setting.
//! * Thinking: ALWAYS ON for everyone. There is no personal switch and no unsigned way to turn it off.
//!   Only a verified signed policy with `thinking: "off"` can disable it for a company. Masking is always applied.
//!
//! **Who can limit it.** A company administrator can switch thinking off with `policy.signed.json`, which the host accepts only
//! when its signature verifies against a key the app trusts ([`TrustStore`]). Any other local file, including a `policy.json`
//! anyone can type, can never turn thinking off. A signed file whose signature does not verify leaves thinking on and reports a
//! problem. What a signature cannot do: stop a person who owns the computer from deleting the file. Real enforcement of that
//! needs the file in a place only an administrator can write (a managed install) or the company's own server.

use std::{
    fs, io,
    path::Path,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};

use ed25519_dalek::{Signature, Signer, SigningKey, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};

use crate::signing::{TrustStore, hex, unhex};

pub const UNSIGNED_POLICY_FILE: &str = "policy.json";
pub const SIGNED_POLICY_FILE: &str = "policy.signed.json";
const POLICY_PRODUCT: &str = "lios-pi-chat-policy";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WorkspaceKind {
    Personal,
    Company,
}

/// An administrator's limits.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AdminPolicy {
    #[serde(default)]
    pub product: String,
    /// `off` disables the model's reasoning display for a company. Counts only in a verified signed policy; default is on.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thinking: Option<ThinkingSwitch>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub licensee: Option<String>,
    /// `forbidden` removes Developer mode from the window. In a signed policy the host then also refuses what runs a program straight from the message box
    /// (`!`, `!!`, `$`, `$$`) and what prints the engine's raw data (`/dump`, `/advisor dump`); the ordinary commands stay ([`refused_under_the_lock`]).
    /// Only a signed policy can say `allowed` in a way that counts; an unsigned file can only say `forbidden`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub developer_mode: Option<DeveloperMode>,
    /// The most one chat may spend before the engine stops sending requests, in cents (design note R). A ceiling: a signed value
    /// counts as the administrator's; an unsigned value can only lower what applies.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_cost_cents: Option<u32>,
    /// The spend at which the person is reminded, in cents. Also a ceiling.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warn_cost_cents: Option<u32>,
    /// The most model requests one chat may make, for sign-ins that report no price. Also a ceiling (design note R).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_requests: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ThinkingSwitch {
    On,
    Off,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DeveloperMode {
    Allowed,
    Forbidden,
}

/// Whether Developer mode may exist at all on this computer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeveloperAccess {
    pub allowed: bool,
    /// The administrator's signed policy (or a signed policy that cannot be trusted) is why it is not allowed.
    pub forbidden_by_admin: bool,
}

/// The rule for Developer mode, apart from the files. No policy: allowed. An unsigned file can only forbid. A signed policy can
/// forbid or allow, and a signed file that does not verify is the strictest policy: forbidden.
pub fn developer_access(unsigned: &AdminPolicy, admin: &AdminState) -> DeveloperAccess {
    match admin {
        AdminState::Invalid(_) => DeveloperAccess { allowed: false, forbidden_by_admin: true },
        AdminState::Valid(policy) if policy.developer_mode == Some(DeveloperMode::Forbidden) => DeveloperAccess { allowed: false, forbidden_by_admin: true },
        _ => DeveloperAccess { allowed: unsigned.developer_mode != Some(DeveloperMode::Forbidden), forbidden_by_admin: false },
    }
}

/// What a person sends that a company's signed lock keeps from being done.
#[derive(Debug, Clone, Copy)]
pub(crate) enum Sent<'a> {
    /// A command or Python line from the message box, which the engine runs without the AI.
    Program,
    /// A typed message or `/command`.
    Line(&'a str),
}

/// Why this is not done under a company's signed lock; `None`: it is. The policy is read each time, so a lock that arrives counts at once.
pub(crate) fn refused_under_the_lock(profile_root: &Path, trust: &TrustStore, sent: Sent) -> Option<&'static str> {
    let why = match sent {
        Sent::Program => "Your company's settings do not allow commands from the message box, so nothing was run. You can ask the AI to do it.",
        Sent::Line(line) => {
            let mut words = line.split(|c: char| crate::typed_command::is_space(c) || c == ':').filter(|w| !w.is_empty()).map(str::to_ascii_lowercase);
            let raw = match words.next()?.as_str() {
                "/dump" => true,
                "/advisor" => words.next().as_deref() == Some("dump"),
                _ => false,
            };
            raw.then_some("Your company's settings do not allow this command: it shows the raw data of the chat. Nothing was sent.")?
        }
    };
    load_developer_access(profile_root, trust).forbidden_by_admin.then_some(why)
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Envelope {
    payload: String,
    key_id: String,
    signature: String,
}

pub fn sign_policy(policy: &AdminPolicy, key: &SigningKey, key_id: &str) -> String {
    let mut policy = policy.clone();
    policy.product = POLICY_PRODUCT.to_owned();
    let payload = serde_json::to_string(&policy).expect("serialisable");
    let signature = hex(&key.sign(payload.as_bytes()).to_bytes());
    serde_json::to_string_pretty(&Envelope { payload, key_id: key_id.to_owned(), signature }).expect("serialisable")
}

pub fn verify_policy(text: &str, trust: &TrustStore) -> Result<AdminPolicy, String> {
    let envelope: Envelope = serde_json::from_str(text).map_err(|_| "the policy file is not readable".to_owned())?;
    let key = trust.find(&envelope.key_id).ok_or_else(|| format!("it is signed with key '{}', which this app does not trust", envelope.key_id))?;
    let signature = unhex(&envelope.signature).and_then(|b| Signature::from_slice(&b).ok()).ok_or("the signature is not valid")?;
    VerifyingKey::from_bytes(&key.public)
        .ok()
        .filter(|v| v.verify(envelope.payload.as_bytes(), &signature).is_ok())
        .ok_or("the signature does not match: the file was changed or is not from the publisher")?;
    let policy: AdminPolicy = serde_json::from_str(&envelope.payload).map_err(|e| format!("the policy content is not valid: {e}"))?;
    if policy.product != POLICY_PRODUCT {
        return Err("the file is signed, but it is not a chat policy".to_owned());
    }
    Ok(policy)
}

/// What the signed policy file amounts to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AdminState {
    /// No signed policy file: no administrator limits.
    None,
    Valid(AdminPolicy),
    /// A signed policy file is there but does not verify: the strictest policy applies.
    Invalid(String),
}

/// What applies now.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Effective {
    /// Always true unless a verified signed policy says `thinking: "off"`.
    pub thinking: bool,
    pub thinking_off_by_admin: bool,
    /// Set when a signed policy file could not be trusted.
    pub policy_problem: Option<String>,
}

/// The rule, apart from the files. The unsigned local policy file never counts for thinking: it can never turn it off.
pub fn effective(admin: &AdminState) -> Effective {
    match admin {
        AdminState::None => Effective { thinking: true, thinking_off_by_admin: false, policy_problem: None },
        AdminState::Valid(policy) => {
            let off = policy.thinking == Some(ThinkingSwitch::Off);
            Effective { thinking: !off, thinking_off_by_admin: off, policy_problem: None }
        }
        AdminState::Invalid(reason) => Effective { thinking: true, thinking_off_by_admin: false, policy_problem: Some(reason.clone()) },
    }
}

fn read_json<T: for<'de> Deserialize<'de> + Default>(path: &Path) -> T {
    fs::read_to_string(path).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

/// The two policy files in `profile_root`: the unsigned one (a preference) and what the signed one amounts to.
pub(crate) fn read_policies(profile_root: &Path, trust: &TrustStore) -> (AdminPolicy, AdminState) {
    let unsigned = read_json::<AdminPolicy>(&profile_root.join(UNSIGNED_POLICY_FILE));
    let signed = profile_root.join(SIGNED_POLICY_FILE);
    let admin = match fs::read_to_string(&signed) {
        Ok(text) => match verify_policy(&text, trust) {
            Ok(policy) => AdminState::Valid(policy),
            Err(reason) => AdminState::Invalid(reason),
        },
        Err(e) if e.kind() == io::ErrorKind::NotFound => AdminState::None,
        Err(e) => AdminState::Invalid(format!("the policy file cannot be read: {e}")),
    };
    (unsigned, admin)
}

/// Reads the files in `profile_root` and says what applies.
pub fn load(profile_root: &Path, trust: &TrustStore) -> Effective {
    let (_, admin) = read_policies(profile_root, trust);
    effective(&admin)
}

/// Whether Developer mode may exist, from the files in `profile_root`.
pub fn load_developer_access(profile_root: &Path, trust: &TrustStore) -> DeveloperAccess {
    let (unsigned, admin) = read_policies(profile_root, trust);
    developer_access(&unsigned, &admin)
}

#[derive(Debug)]
struct Inner {
    thinking: AtomicBool,
}

/// What applies to the running chat, shared between the window's settings and the thread that turns engine events into
/// window events. A change applies from the next event.
#[derive(Debug, Clone)]
pub struct ChatControls(Arc<Inner>);

impl ChatControls {
    pub fn new(effective: &Effective) -> Self {
        Self(Arc::new(Inner { thinking: AtomicBool::new(effective.thinking) }))
    }

    pub fn set(&self, effective: &Effective) {
        self.0.thinking.store(effective.thinking, Ordering::SeqCst);
    }

    pub fn show_thinking(&self) -> bool {
        self.0.thinking.load(Ordering::SeqCst)
    }
}

impl Default for ChatControls {
    /// No policy: reasoning shown.
    fn default() -> Self {
        Self::new(&effective(&AdminState::None))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::signing::TrustedKey;

    fn keys() -> (SigningKey, TrustStore, SigningKey) {
        let publisher = SigningKey::from_bytes(&[7; 32]);
        let trust = TrustStore::new(vec![TrustedKey { id: "limuria-1".into(), publisher: "Limuria".into(), public: publisher.verifying_key().to_bytes() }]);
        (publisher, trust, SigningKey::from_bytes(&[9; 32]))
    }

    fn dir(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("lios-chat-policy-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn thinking_is_on_by_default_an_unsigned_file_cannot_turn_it_off_and_a_signed_policy_can() {
        let (publisher, trust, mine) = keys();
        let d = dir("thinking");
        assert_eq!(load(&d, &trust), Effective { thinking: true, thinking_off_by_admin: false, policy_problem: None });
        // Every spelling an unsigned file might try.
        for text in [r#"{"thinking":"off"}"#, r#"{"allowThinking":false}"#, r#"{"showThinking":false}"#] {
            fs::write(d.join(UNSIGNED_POLICY_FILE), text).unwrap();
            let e = load(&d, &trust);
            assert!(e.thinking && !e.thinking_off_by_admin, "unsigned {text} must not switch thinking off");
        }
        // A signed policy may switch it off; "on" and silence leave it on.
        let signed = |t, key: &SigningKey| sign_policy(&AdminPolicy { thinking: t, ..AdminPolicy::default() }, key, "limuria-1");
        fs::write(d.join(SIGNED_POLICY_FILE), signed(Some(ThinkingSwitch::Off), &publisher)).unwrap();
        let e = load(&d, &trust);
        assert!(!e.thinking && e.thinking_off_by_admin);
        for t in [Some(ThinkingSwitch::On), None] {
            fs::write(d.join(SIGNED_POLICY_FILE), signed(t, &publisher)).unwrap();
            assert!(load(&d, &trust).thinking);
        }
        // A policy signed by a key the app does not trust, or edited after signing, is not a way to switch it off.
        fs::write(d.join(SIGNED_POLICY_FILE), signed(Some(ThinkingSwitch::Off), &mine)).unwrap();
        let e = load(&d, &trust);
        assert!(e.thinking && e.policy_problem.is_some());
        let edited = signed(Some(ThinkingSwitch::On), &publisher).replace("\\\"on\\\"", "\\\"off\\\"");
        fs::write(d.join(SIGNED_POLICY_FILE), edited).unwrap();
        assert!(load(&d, &trust).thinking);
        fs::write(d.join(SIGNED_POLICY_FILE), "not json").unwrap();
        assert!(load(&d, &trust).thinking);
    }

    #[test]
    fn a_policy_for_something_else_is_refused_and_the_running_controls_follow_a_change() {
        let (publisher, trust, _) = keys();
        // A signed payload of another product.
        let other = serde_json::json!({"product": "lios-pi-licence", "thinking": "off"}).to_string();
        let envelope = serde_json::json!({"payload": other, "keyId": "limuria-1", "signature": hex(&publisher.sign(other.as_bytes()).to_bytes())});
        assert!(verify_policy(&envelope.to_string(), &trust).unwrap_err().contains("not a chat policy"));
        let controls = ChatControls::default();
        assert!(controls.show_thinking());
        controls.set(&effective(&AdminState::Valid(AdminPolicy { thinking: Some(ThinkingSwitch::Off), ..AdminPolicy::default() })));
        assert!(!controls.show_thinking());
    }

    #[test]
    fn developer_mode_is_allowed_by_default_and_only_a_signed_policy_can_lock_it_or_allow_it() {
        let (publisher, trust, mine) = keys();
        let d = dir("developer");
        assert_eq!(load_developer_access(&d, &trust), DeveloperAccess { allowed: true, forbidden_by_admin: false });
        let signed = |mode, key: &SigningKey| sign_policy(&AdminPolicy { developer_mode: Some(mode), ..AdminPolicy::default() }, key, "limuria-1");
        // The person's own unsigned file can forbid, and it is not "the administrator".
        fs::write(d.join(UNSIGNED_POLICY_FILE), r#"{"developerMode":"forbidden"}"#).unwrap();
        assert!(refused_under_the_lock(&d, &trust, Sent::Program).is_none(), "only the company's signed word");
        assert_eq!(load_developer_access(&d, &trust), DeveloperAccess { allowed: false, forbidden_by_admin: false });
        // A signed policy forbids; an unsigned file that says "allowed" cannot undo it.
        fs::write(d.join(UNSIGNED_POLICY_FILE), r#"{"developerMode":"allowed"}"#).unwrap();
        fs::write(d.join(SIGNED_POLICY_FILE), signed(DeveloperMode::Forbidden, &publisher)).unwrap();
        assert_eq!(load_developer_access(&d, &trust), DeveloperAccess { allowed: false, forbidden_by_admin: true });
        let refused = |sent| refused_under_the_lock(&d, &trust, sent).is_some();
        assert!(refused(Sent::Program) && refused(Sent::Line("/dump raw")) && refused(Sent::Line(" /advisor  dump")) && refused(Sent::Line("/dump:raw")));
        assert!(!refused(Sent::Line("/advisor on")) && !refused(Sent::Line("/compact")) && !refused(Sent::Line("write /dump down")), "ordinary commands stay");
        // Edited text with the old signature, a signature from a key the app does not trust, and garbage are the strictest policy.
        let edited = signed(DeveloperMode::Forbidden, &publisher).replace("forbidden", "allowed");
        fs::write(d.join(SIGNED_POLICY_FILE), edited).unwrap();
        assert!(!load_developer_access(&d, &trust).allowed);
        fs::write(d.join(SIGNED_POLICY_FILE), signed(DeveloperMode::Allowed, &mine)).unwrap();
        assert_eq!(load_developer_access(&d, &trust), DeveloperAccess { allowed: false, forbidden_by_admin: true });
        fs::write(d.join(SIGNED_POLICY_FILE), "not json").unwrap();
        assert!(!load_developer_access(&d, &trust).allowed);
        // A verified signed "allowed" allows, unless the person's own file forbids.
        fs::write(d.join(SIGNED_POLICY_FILE), signed(DeveloperMode::Allowed, &publisher)).unwrap();
        fs::remove_file(d.join(UNSIGNED_POLICY_FILE)).unwrap();
        assert!(load_developer_access(&d, &trust).allowed);
        fs::write(d.join(UNSIGNED_POLICY_FILE), r#"{"developerMode":"forbidden"}"#).unwrap();
        assert!(!load_developer_access(&d, &trust).allowed);
    }

    #[test]
    fn the_developer_switch_does_not_change_what_the_chat_shows() {
        let (publisher, trust, _) = keys();
        let d = dir("developer-chat");
        fs::write(d.join(SIGNED_POLICY_FILE), sign_policy(&AdminPolicy { developer_mode: Some(DeveloperMode::Forbidden), ..AdminPolicy::default() }, &publisher, "limuria-1")).unwrap();
        let e = load(&d, &trust);
        assert_eq!((e.thinking, e.policy_problem), (true, None));
    }
}
