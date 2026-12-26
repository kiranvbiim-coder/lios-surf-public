//! Settings > Safety > "AI usage limit" (design note R). The engine counts, warns and stops (`--warn-cost`, `--max-cost`); the rules for
//! who may choose and lower the numbers live in `lios_engine::usage_caps`. Here: the three window commands, and giving the next
//! engine the numbers that apply (`caps_for_start`, called where the engine is started).
//!
//! A stop level applies to the chat that is open from its next message (the host checks its own tallies before every message). The
//! reminder level is the engine's own flag, read at start, so it applies from the next chat. The window says so.

use std::path::Path;

use lios_engine::{
    signing::TrustStore,
    usage_caps::{self, Effective},
};
use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::{projects, state::AppState};

/// What the Safety screen and the chat's stop line show. Cents, so the window never handles a float.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UsageLimitView {
    /// `None`: no reminder level is set. Nothing is set by default.
    pub warn_cents: Option<u32>,
    pub stop_cents: Option<u32>,
    /// The stop level in model requests (for a sign-in that reports no price). `None`: not set.
    pub stop_requests: Option<u32>,
    /// So many minutes the AI may work on one message (`run_time.rs`).
    pub run_minutes: Option<u32>,
    /// A signed administrator policy lowered what the person asked for.
    pub limited_by_admin: bool,
    /// "Raise the limit for this chat" can still raise it.
    pub can_raise: bool,
    /// A signed policy file is there but cannot be trusted. A sentence, never a path.
    pub policy_problem: Option<String>,
    /// Another sentence about these levels (the saved ones could not be read, a lower one is set elsewhere).
    pub note: Option<String>,
}

fn view(e: &Effective, run_minutes: Option<u32>) -> UsageLimitView {
    UsageLimitView {
        warn_cents: e.caps.warn_cents,
        stop_cents: e.caps.stop_cents,
        stop_requests: e.caps.stop_requests,
        run_minutes,
        limited_by_admin: e.limited_by_admin,
        can_raise: e.can_raise,
        policy_problem: e.policy_problem.as_ref().map(|_|  "Your administrator's settings file could not be checked, so a safe limit is in place: about $3 or 200 requests per chat. Ask your administrator to fix the file.".to_owned()),
        note: e.note.clone(),
    }
}

fn say(e: impl ToString) -> String {
    lios_engine::redact::redact(&e.to_string())
}

fn profile_root(data_dir: &Path) -> std::path::PathBuf {
    data_dir.join("profile")
}

/// What the engine for `project_path` (resuming `session`, if any) is started with.
pub fn caps_for_start(data_dir: &Path, project_path: &str, session: Option<&str>) -> usage_caps::UsageCaps {
    caps_for_start_with(data_dir, project_path, session, &TrustStore::builtin())
}

fn caps_for_start_with(data_dir: &Path, project_path: &str, session: Option<&str>, trust: &TrustStore) -> usage_caps::UsageCaps {
    usage_caps::load(&profile_root(data_dir), project_path, session, trust).caps
}

/// The minutes one run may take in the folder of this chat.
pub fn minutes_for(app: &AppHandle, run: u64) -> Option<u32> {
    let project = app.state::<AppState>().chats().into_iter().find(|c| c.run == run)?.project_id;
    let (data_dir, path) = data_and_path(app, &project).ok()?;
    usage_caps::run_minutes(&profile_root(&data_dir), &path)
}

fn data_and_path(app: &AppHandle, project_id: &str) -> Result<(std::path::PathBuf, String), String> {
    let data_dir = app.path().app_local_data_dir().map_err(say)?;
    let project = projects::find(&data_dir, project_id)?;
    Ok((data_dir, project.path))
}

#[tauri::command]
pub fn get_usage_limit(app: AppHandle, project_id: String, session_id: Option<String>) -> Result<UsageLimitView, String> {
    let (data_dir, path) = data_and_path(&app, &project_id)?;
    let root = profile_root(&data_dir);
    Ok(view(&usage_caps::load(&root, &path, session_id.as_deref(), &TrustStore::builtin()), usage_caps::run_minutes(&root, &path)))
}

/// Saves the person's levels (whole cents, whole requests; empty = no limit). The answer is what applies after any administrator ceiling.
#[tauri::command]
pub fn set_usage_limit(app: AppHandle, state: State<'_, AppState>, project_id: String, warn_cents: Option<u32>, stop_cents: Option<u32>, stop_requests: Option<u32>, run_minutes: Option<u32>) -> Result<UsageLimitView, String> {
    let (data_dir, path) = data_and_path(&app, &project_id)?;
    usage_caps::save_workspace(&profile_root(&data_dir), &path, usage_caps::WorkspaceLevels { warn_cents, stop_cents, stop_requests })?;
    usage_caps::save_run_minutes(&profile_root(&data_dir), &path, run_minutes)?;
    // The stop holds for the chat that is open now, from its next message; the reminder, which the engine reads at start, from the next chat.
    state.apply_usage_caps(&path, |session| caps_for_start(&data_dir, &path, Some(session)));
    let root = profile_root(&data_dir);
    Ok(view(&usage_caps::load(&root, &path, None, &TrustStore::builtin()), usage_caps::run_minutes(&root, &path)))
}

/// "Raise the limit for this chat": this chat's stop level goes up (never past an administrator's ceiling). The window then reopens
/// the same chat, which starts under the new level.
#[tauri::command]
pub fn raise_usage_limit(app: AppHandle, project_id: String, session_id: String) -> Result<UsageLimitView, String> {
    let (data_dir, path) = data_and_path(&app, &project_id)?;
    raise(&data_dir, &path, &session_id, &TrustStore::builtin())
}

/// The command's whole behaviour, apart from finding the data folder: raises when the rules allow, refuses (with a sentence) when a
/// ceiling or "nothing is set" stops it. Tests call this with their own trust store.
fn raise(data_dir: &Path, project_path: &str, session_id: &str, trust: &TrustStore) -> Result<UsageLimitView, String> {
    usage_caps::raise_chat(&profile_root(data_dir), project_path, session_id, trust)?;
    let root = profile_root(data_dir);
    Ok(view(&usage_caps::load(&root, project_path, Some(session_id), trust), usage_caps::run_minutes(&root, project_path)))
}

#[cfg(test)]
mod tests {
    use ed25519_dalek::SigningKey;
    use lios_engine::{chat_policy::{AdminPolicy, SIGNED_POLICY_FILE, sign_policy}, signing::TrustedKey};

    use super::*;

    fn data(name: &str) -> std::path::PathBuf {
        let data = std::env::temp_dir().join(format!("lios-usage-caps-host-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);
        std::fs::create_dir_all(data.join("profile")).unwrap();
        data
    }

    fn levels(warn: Option<u32>, stop: Option<u32>) -> usage_caps::WorkspaceLevels {
        usage_caps::WorkspaceLevels { warn_cents: warn, stop_cents: stop, stop_requests: None }
    }

    #[test]
    fn a_new_chat_starts_with_no_limit_then_under_the_saved_level_and_a_reopened_one_under_its_raised_level() {
        let data = data("levels");
        assert!(caps_for_start(&data, "/work", None).is_unset(), "nothing is set by default, so the engine gets no limit flag");
        usage_caps::save_workspace(&profile_root(&data), "/work", levels(Some(50), Some(100))).unwrap();
        usage_caps::raise_chat(&profile_root(&data), "/work", "chat-a", &TrustStore::builtin()).unwrap();
        assert_eq!(caps_for_start(&data, "/work", None).stop_cents, Some(100));
        assert_eq!(caps_for_start(&data, "/work", Some("chat-a")).stop_cents, Some(200));
        assert_eq!(caps_for_start(&data, "/work", Some("chat-b")).stop_cents, Some(100));
        std::fs::write(data.join("profile").join(lios_engine::chat_policy::UNSIGNED_POLICY_FILE), r#"{"maxCostCents": 30, "warnCostCents": 10}"#).unwrap();
        let lowered = caps_for_start(&data, "/work", Some("chat-a"));
        assert_eq!((lowered.warn_cents, lowered.stop_cents), (Some(10), Some(30)));
    }

    /// Calls the Rust command's own logic directly, as the window would, with a signed policy that lowers the ceiling.
    #[test]
    fn with_a_signed_lower_cap_the_raise_is_refused_by_the_command_itself_and_the_view_has_no_raise() {
        let data = data("ceiling");
        let publisher = SigningKey::from_bytes(&[7; 32]);
        let trust = TrustStore::new(vec![TrustedKey { id: "limuria-1".into(), publisher: "Limuria".into(), public: publisher.verifying_key().to_bytes() }]);
        let root = profile_root(&data);
        usage_caps::save_workspace(&root, "/work", levels(None, Some(1000))).unwrap();
        std::fs::write(root.join(SIGNED_POLICY_FILE), sign_policy(&AdminPolicy { max_cost_cents: Some(300), ..AdminPolicy::default() }, &publisher, "limuria-1")).unwrap();
        // The person asked for $10; the administrator's $3 applies, and there is nothing above it to raise to.
        let shown = view(&usage_caps::load(&root, "/work", Some("chat-1"), &trust), None);
        assert_eq!((shown.stop_cents, shown.can_raise, shown.limited_by_admin), (Some(300), false, true));
        let refused = raise(&data, "/work", "chat-1", &trust).unwrap_err();
        assert!(refused.contains("administrator"), "{refused}");
        assert_eq!(usage_caps::load(&root, "/work", Some("chat-1"), &trust).caps.stop_cents, Some(300), "the refused raise changed nothing");
        // Raising several times can never pass the ceiling either.
        for _ in 0..3 {
            let _ = raise(&data, "/work", "chat-1", &trust);
        }
        assert_eq!(caps_for_start_with(&data, "/work", Some("chat-1"), &trust).stop_cents, Some(300));
    }

    /// The command's own logic with a signed policy that sets a request ceiling: the button's value is refused, repeatedly, and the
    /// view never offers a raise.
    #[test]
    fn a_signed_request_ceiling_is_refused_by_the_command_and_the_view_offers_no_raise() {
        let data = data("req-ceiling");
        let publisher = SigningKey::from_bytes(&[7; 32]);
        let trust = TrustStore::new(vec![TrustedKey { id: "limuria-1".into(), publisher: "Limuria".into(), public: publisher.verifying_key().to_bytes() }]);
        let root = profile_root(&data);
        usage_caps::save_workspace(&root, "/work", usage_caps::WorkspaceLevels { warn_cents: None, stop_cents: None, stop_requests: Some(900) }).unwrap();
        std::fs::write(root.join(SIGNED_POLICY_FILE), sign_policy(&AdminPolicy { max_requests: Some(120), ..AdminPolicy::default() }, &publisher, "limuria-1")).unwrap();
        let shown = view(&usage_caps::load(&root, "/work", Some("chat-1"), &trust), None);
        assert_eq!((shown.stop_requests, shown.can_raise, shown.limited_by_admin), (Some(120), false, true));
        for _ in 0..3 {
            let refused = raise(&data, "/work", "chat-1", &trust).unwrap_err();
            assert!(refused.contains("administrator"), "{refused}");
        }
        assert_eq!(caps_for_start_with(&data, "/work", Some("chat-1"), &trust).stop_requests, Some(120));
    }

    #[test]
    fn an_untrusted_policy_file_pins_the_numbers_the_screen_promises() {
        assert_eq!((usage_caps::UNTRUSTED_POLICY_STOP_CENTS, usage_caps::UNTRUSTED_POLICY_STOP_REQUESTS), (300, 200), "src/uxText.ts usagePolicyProblem says about $3 or 200 requests");
    }

    #[test]
    fn raising_with_no_limit_set_says_so_in_a_sentence() {
        let data = data("unset");
        let refused = raise(&data, "/work", "chat-1", &TrustStore::builtin()).unwrap_err();
        assert!(refused.contains("No usage limit is set"), "{refused}");
    }
}
