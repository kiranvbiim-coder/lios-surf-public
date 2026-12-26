//! Settings > Chat: whether the model's reasoning is shown (design note L). Every step is always shown in full; there is no detail setting.
//!
//! The rules (reasoning on for everyone; an administrator may switch it off only with a *signed* policy) live in
//! `lios_engine::chat_policy`. Here: where the workspace kind is known, the window command, and applying the result to the
//! running conversation so the next event follows it.
//!
//! A workspace counts as a **company workspace** when a LiOS Company is connected on this computer (a host-made Suite folder
//! `modules/company-*` exists, see `company.rs`).

use std::{path::Path, sync::atomic::Ordering};

use lios_engine::{
    chat_policy::{self, DeveloperAccess, Effective, WorkspaceKind},
    signing::TrustStore,
};
use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::{projects, state::AppState};

/// What the Chat settings show, in values the window turns into words.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatControlsView {
    /// Always true unless a verified signed policy switched thinking off for the company.
    pub thinking: bool,
    pub thinking_off_by_admin: bool,
    /// A signed policy file is there but cannot be trusted, so the strictest policy applies. A sentence, never a path.
    pub policy_problem: Option<String>,
    /// The workspace is a company workspace .
    pub company: bool,
}

/// Company when a connected Company's Suite folder exists in `data_dir/modules`.
pub fn workspace_kind(data_dir: &Path) -> WorkspaceKind {
    let connected = std::fs::read_dir(data_dir.join("modules")).is_ok_and(|entries| {
        entries.flatten().any(|e| e.file_name().to_string_lossy().starts_with("company-") && e.path().is_dir())
    });
    if connected { WorkspaceKind::Company } else { WorkspaceKind::Personal }
}

/// What applies to the workspace at `project_path`, read from the profile's files.
pub fn effective_for(data_dir: &Path, _project_path: &str) -> (Effective, WorkspaceKind) {
    (chat_policy::load(&data_dir.join("profile"), &TrustStore::builtin()), workspace_kind(data_dir))
}

fn view(effective: &Effective, kind: WorkspaceKind) -> ChatControlsView {
    ChatControlsView {
        thinking: effective.thinking,
        thinking_off_by_admin: effective.thinking_off_by_admin,
        policy_problem: effective.policy_problem.as_ref().map(|_| "The administrator's settings file could not be checked, so the most careful setting applies.".to_owned()),
        company: kind == WorkspaceKind::Company,
    }
}

fn say(e: impl ToString) -> String {
    lios_engine::redact::redact(&e.to_string())
}

fn data_and_path(app: &AppHandle, project_id: &str) -> Result<(std::path::PathBuf, String), String> {
    let data_dir = app.path().app_local_data_dir().map_err(say)?;
    let project = projects::find(&data_dir, project_id)?;
    Ok((data_dir, project.path))
}

/// Gives the running conversation the reasoning switch that applies to this workspace. Called once a conversation starts.
pub fn apply_to_running(app: &AppHandle, state: &AppState, project_id: &str) {
    let Ok((data_dir, path)) = data_and_path(app, project_id) else { return };
    let (effective, _) = effective_for(&data_dir, &path);
    for handle in state.handles_in(project_id) {
        handle.chat_controls().set(&effective);
    }
}

#[tauri::command]
pub fn get_chat_controls(app: AppHandle, project_id: String) -> Result<ChatControlsView, String> {
    let (data_dir, path) = data_and_path(&app, &project_id)?;
    let (effective, kind) = effective_for(&data_dir, &path);
    Ok(view(&effective, kind))
}

/// Whether Developer mode may exist here (the administrator's signed policy, or the person's own file asking for none).
pub fn developer_access(data_dir: &Path) -> DeveloperAccess {
    chat_policy::load_developer_access(&data_dir.join("profile"), &TrustStore::builtin())
}

/// What the window shows of Developer mode: whether the switch exists at all, and whether an administrator is the reason it does not.
#[tauri::command]
pub fn get_developer_access(app: AppHandle) -> Result<DeveloperAccess, String> {
    Ok(developer_access(&app.path().app_local_data_dir().map_err(say)?))
}

/// The window tells the host the switch changed. The answer is what applies: on only if the policy allows it.
#[tauri::command]
pub fn set_developer_mode(app: AppHandle, state: State<'_, AppState>, on: bool) -> Result<bool, String> {
    let allowed = developer_access(&app.path().app_local_data_dir().map_err(say)?).allowed;
    state.developer_on.store(on && allowed, Ordering::SeqCst);
    Ok(on && allowed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("lios-chatctl-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("profile")).unwrap();
        dir
    }

    const WS: &str = "/work/plan";

    #[test]
    fn a_workspace_shows_reasoning_by_default_and_a_connected_company_is_a_company_workspace() {
        let data = scratch("personal");
        let (e, kind) = effective_for(&data, WS);
        assert_eq!((kind, e.thinking), (WorkspaceKind::Personal, true));
        let data = scratch("company");
        std::fs::create_dir_all(data.join("modules").join("company-acme")).unwrap();
        // A plain folder with another name is not a connection.
        std::fs::create_dir_all(data.join("modules").join("finance")).unwrap();
        let (e, kind) = effective_for(&data, WS);
        assert_eq!((kind, e.thinking), (WorkspaceKind::Company, true));
    }

    #[test]
    fn a_signed_policy_that_cannot_be_checked_shows_a_sentence_without_a_path_and_never_switches_thinking_off() {
        let data = scratch("badpolicy");
        std::fs::write(data.join("profile").join(chat_policy::SIGNED_POLICY_FILE), "{ not a real signed policy").unwrap();
        let (e, kind) = effective_for(&data, WS);
        let v = view(&e, kind);
        assert_eq!((v.thinking, v.thinking_off_by_admin), (true, false));
        let problem = v.policy_problem.expect("a sentence");
        assert!(!problem.contains('/') && !problem.contains("json"), "{problem}");
    }

    /// The terminal commands are not in the shipping command list: every one is behind `support-terminal`, in the list and in
    /// its definition, so a build without the feature does not contain them.
    #[test]
    fn the_terminal_commands_exist_only_behind_the_support_feature() {
        const GATE: &str = "#[cfg(feature = \"support-terminal\")]";
        let names = ["terminal_open", "terminal_write", "terminal_resize", "terminal_close", "open_in_terminal"];
        let lib: Vec<&str> = include_str!("lib.rs").lines().map(str::trim).collect();
        let ipc: Vec<&str> = include_str!("ipc.rs").lines().map(str::trim).collect();
        for name in names {
            let entry = format!("ipc::{name},");
            let at = lib.iter().position(|l| *l == entry).unwrap_or_else(|| panic!("{name} is not in the command list at all"));
            assert_eq!(lib[at - 1], GATE, "{name} in the command list is not behind the support feature");
            let def = ipc.iter().position(|l| l.starts_with("pub async fn ") && l[13..].starts_with(name) || l.starts_with("pub fn ") && l[7..].starts_with(name)).unwrap_or_else(|| panic!("{name} is not defined"));
            let mut above = def - 1;
            while ipc[above] == "#[tauri::command]" || ipc[above].starts_with("///") {
                above -= 1;
            }
            assert_eq!(ipc[above], GATE, "{name} is defined without the support feature");
        }
    }

    #[test]
    fn the_unsigned_file_asking_for_developer_mode_does_not_give_it_when_a_signed_policy_forbids() {
        let data = scratch("developer-unsigned");
        std::fs::write(data.join("profile").join(chat_policy::UNSIGNED_POLICY_FILE), r#"{"developerMode":"allowed"}"#).unwrap();
        assert!(developer_access(&data).allowed);
        // A signed file that does not verify is the strictest policy.
        std::fs::write(data.join("profile").join(chat_policy::SIGNED_POLICY_FILE), r#"{"payload":"{\"developerMode\":\"allowed\"}","keyId":"x","signature":"00"}"#).unwrap();
        assert_eq!(developer_access(&data), DeveloperAccess { allowed: false, forbidden_by_admin: true });
    }
}
