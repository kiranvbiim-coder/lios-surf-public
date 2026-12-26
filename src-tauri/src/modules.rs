//! The Modules screen's commands: what is installed, install/update from a folder or zip, switch on or off, roll back,
//! remove, and ask a module's servers to prove they work. The rules live in `lios_engine::{modules, lifecycle, doctor}`.
//! A change reaches the engine when a new chat starts (the engine reads its tool servers at start).

use lios_engine::unwaited::or_log;
use std::{path::Path, time::Duration};

use lios_engine::{
    Profile,
    audit::AuditEntry,
    doctor::{ServerReport, check_module, warm_module},
    lifecycle::{ConsentNeeded, InstallOptions, LifecycleError},
    modules::{FileAccess, LicenceKind, Module},
    signing::{LicenceState, TrustStore, Verification, verify_module},
};
use serde::Serialize;
use tauri::{AppHandle, Manager};

/// A Suite's own words for one tool, for the window.
#[derive(Serialize)]
pub struct ToolHint {
    #[serde(skip_serializing_if = "Option::is_none")]
    doing: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    done: Option<String>,
    examples: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModuleRow {
    tools: std::collections::BTreeMap<String, ToolHint>,
    examples: Vec<String>,
    display: std::collections::BTreeMap<String, lios_engine::modules::ToolDisplay>,
    id: String,
    name: String,
    version: String,
    description: String,
    publisher: String,
    enabled: bool,
    network: Vec<String>,
    files: &'static str,
    secrets: Vec<String>,
    /// The keys the Suite asks the person for (names and words only; whether each is saved comes from `suite_secret_status`).
    keys: Vec<lios_engine::modules::SecretDecl>,
    /// A key it cannot start without is not saved yet.
    needs_key: bool,
    licensed: bool,
    servers: Vec<String>,
    can_roll_back: bool,
    data_bytes: u64,
    /// The person accepted these permissions (or it asks for nothing that needs a question).
    reviewed: bool,
    /// The publisher whose signature was verified at install; `None` when the module was not signed.
    signed_by: Option<String>,
    licence: LicenceState,
    /// Licensed, and the licence does not allow it to run right now (it is not given to the AI).
    licence_blocked: bool,
}

#[derive(Serialize)]
pub struct ProblemRow {
    folder: String,
    errors: Vec<String>,
}

#[derive(Serialize)]
pub struct ModulesView {
    modules: Vec<ModuleRow>,
    problems: Vec<ProblemRow>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledRow {
    id: String,
    version: String,
    replaced: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerCheck {
    server: String,
    ok: bool,
    tools: Vec<String>,
    start_ms: u64,
    total_ms: u64,
    warnings: Vec<String>,
    error: Option<String>,
    stderr_tail: String,
}

fn data_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

pub(crate) fn profile(app: &AppHandle) -> Result<Profile, String> {
    Profile::create(&data_dir(app)?.join("profile")).map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

fn say(error: LifecycleError) -> String {
    lios_engine::redact::redact(&error.to_string())
}

fn row(module: &Module, enabled: bool, profile: &Profile, licence: LicenceState) -> ModuleRow {
    let m = &module.manifest;
    ModuleRow {
        id: m.id.clone(),
        name: m.name.clone(),
        version: m.version.clone(),
        description: m.description.clone(),
        publisher: m.publisher.clone(),
        enabled,
        network: m.permissions.network.clone(),
        files: match m.permissions.files {
            FileAccess::None => "its own folder only",
            FileAccess::ModuleData => "its own data folder",
            FileAccess::Project => "the open project",
        },
        secrets: m.secret_names_for_consent(),
        keys: m.secrets.clone(),
        needs_key: !profile.missing_secrets(m).is_empty(),
        licensed: m.licence.kind == LicenceKind::Licensed,
        display: m.display.clone(),
        tools: m
            .tools
            .iter()
            .filter(|(k, c)| !k.contains('*') && (c.doing.is_some() || c.done.is_some() || !c.examples.is_empty()))
            .map(|(k, c)| (k.clone(), ToolHint { doing: c.doing.clone(), done: c.done.clone(), examples: c.examples.clone() }))
            .collect(),
        examples: m.examples.clone(),
        servers: m.servers.iter().map(|s| s.name.clone()).collect(),
        can_roll_back: profile.modules_dir().join(".previous").join(&m.id).is_dir(),
        data_bytes: profile.module_data_size(&m.id),
        reviewed: profile.module_reviewed(m),
        signed_by: profile.module_publisher_verified(&m.id),
        licence,
        licence_blocked: false,
    }
}

#[tauri::command]
pub fn list_modules(app: AppHandle) -> Result<ModulesView, String> {
    let profile = profile(&app)?;
    let mut scan = profile.sync_modules().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    // A key removed from the password store by hand is noticed here, so "Needs a key" is never out of date.
    let asking: Vec<&lios_engine::modules::Manifest> = scan.modules.iter().chain(scan.disabled.iter()).chain(scan.needs_keys.iter().map(|(m, _)| m)).map(|m| &m.manifest).collect();
    if crate::suite_secrets::reconcile_app(&profile, &asking) {
        scan = profile.sync_modules().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    }
    let trust = TrustStore::builtin();
    let today = profile.licence_today();
    let state = |m: &Module| profile.module_licence_state(&m.manifest, &trust, today);
    let mut modules: Vec<ModuleRow> = scan
        .modules
        .iter()
        .map(|m| row(m, true, &profile, state(m)))
        .chain(
            scan.disabled
                .iter()
                .map(|m| row(m, false, &profile, state(m))),
        )
        .chain(scan.needs_keys.iter().map(|(m, _)| row(m, true, &profile, state(m))))
        .chain(scan.unlicensed.iter().map(|(m, why)| {
            let mut blocked = row(m, true, &profile, why.clone());
            blocked.licence_blocked = true;
            blocked
        }))
        .collect();
    modules.sort_by_key(|m| m.name.to_lowercase());
    let problems = scan
        .problems
        .iter()
        .map(|p| ProblemRow {
            folder: p
                .folder
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default(),
            errors: p.errors.clone(),
        })
        .collect();
    Ok(ModulesView { modules, problems })
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum InstallResult {
    Installed(InstalledRow),
    /// The module asks for permissions the person has not accepted; ask them, then call again with `accept` = the digest.
    NeedsConsent(Box<ConsentNeeded>),
    /// Nobody this app trusts signed it; ask the person, then call again with `allow_unsigned`.
    Unsigned {
        reason: String,
    },
}

/// The door for a Suite from this computer: closed where the administrator has switched it off, and nothing nobody trusts goes through it unless
/// Developer mode is on. The window hides what this refuses.
fn may_add(allowed: bool, developer_on: bool, allow_unsigned: bool) -> Result<(), String> {
    if !allowed {
        return Err("Adding a Suite from this computer is switched off by your administrator's settings.".to_owned());
    }
    if allow_unsigned && !developer_on {
        return Err("Nobody LiOS trusts signed this Suite. It can only be added with Developer mode on.".to_owned());
    }
    Ok(())
}

fn door(app: &AppHandle, allow_unsigned: bool) -> Result<(), String> {
    let data = app.path().app_local_data_dir().map_err(plain_error)?;
    may_add(crate::chat_controls::developer_access(&data).allowed, app.state::<crate::state::AppState>().developer_on.load(std::sync::atomic::Ordering::SeqCst), allow_unsigned)
}

/// `path` is a folder holding module.json, or a .zip file.
#[tauri::command]
pub async fn install_module(
    app: AppHandle,
    path: String,
    allow_downgrade: bool,
    accept: Option<String>,
    allow_unsigned: bool,
) -> Result<InstallResult, String> {
    door(&app, allow_unsigned)?;
    let profile = profile(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let source = Path::new(&path);
        let options = InstallOptions {
            allow_downgrade,
            accept,
            allow_unsigned,
            trust: None,
        };
        let outcome = if source.is_dir() {
            profile.install_module_from_folder(source, &options)
        } else {
            profile.install_module_from_zip(source, &options)
        };
        match outcome {
            Ok(installed) => Ok(InstallResult::Installed(InstalledRow {
                id: installed.id,
                version: installed.version,
                replaced: installed.replaced,
            })),
            Err(LifecycleError::NeedsConsent(asked)) => Ok(InstallResult::NeedsConsent(asked)),
            Err(LifecycleError::Unsigned(reason)) => Ok(InstallResult::Unsigned { reason }),
            Err(other) => Err(say(other)),
        }
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// Unpacks and checks a zip once; nothing in it is run. The answer carries what the person is asked.
#[tauri::command]
pub async fn prepare_module_zip(
    app: AppHandle,
    path: String,
) -> Result<lios_engine::lifecycle::Prepared, String> {
    door(&app, false)?;
    let profile = profile(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        profile.prepare_module_zip(Path::new(&path)).map_err(say)
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// The person said yes to the prepared install.
#[tauri::command]
pub async fn finish_module_install(
    app: AppHandle,
    stage_id: String,
    allow_downgrade: bool,
    accept: String,
    allow_unsigned: bool,
) -> Result<InstalledRow, String> {
    door(&app, allow_unsigned)?;
    let profile = profile(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let options = InstallOptions {
            allow_downgrade,
            accept: Some(accept),
            allow_unsigned,
            trust: None,
        };
        let installed = profile
            .finish_prepared(&stage_id, &options)
            .map_err(say)?;
        // Only now, after the yes and the checks, the Suite may prepare itself (its first load is slow on a new computer).
        let warm_profile = profile.clone();
        let warm_id = installed.id.clone();
        std::thread::spawn(move || {
            if let Ok(scan) = warm_profile.sync_modules()
                && let Some(module) = scan.modules.iter().find(|m| m.manifest.id == warm_id)
            {
                // ignored: one with nothing to prepare, or that could not, is only slower on its first use
                let _ = warm_module(module, &warm_profile, Duration::from_secs(300));
            }
        });
        Ok(InstalledRow {
            id: installed.id,
            version: installed.version,
            replaced: installed.replaced,
        })
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[tauri::command]
pub fn cancel_module_install(app: AppHandle, stage_id: String) -> Result<(), String> {
    profile(&app)?.cancel_prepared(&stage_id);
    Ok(())
}

/// The module's latest calls by the AI, newest first.
#[tauri::command]
pub fn module_activity(
    app: AppHandle,
    id: String,
    limit: usize,
) -> Result<Vec<AuditEntry>, String> {
    Ok(profile(&app)?.module_activity(&id, limit.min(200)))
}

#[tauri::command]
pub fn set_module_enabled(app: AppHandle, id: String, enabled: bool) -> Result<(), String> {
    profile(&app)?.set_module_enabled(&id, enabled).map_err(say)
}

/// What stops this Suite being switched on: another Suite that is on already does the same job. `None` when nothing does.
#[tauri::command]
pub fn suite_provider_conflict(app: AppHandle, id: String) -> Result<Option<ProviderConflictRow>, String> {
    Ok(profile(&app)?.provider_conflict(&id).map(|c| ProviderConflictRow {
        suite_name: c.suite_name.clone(),
        sentence: c.sentence(),
        action: lios_engine::capabilities::SWAP_LABEL,
        switches_off: c.holders.iter().map(|h| h.name.clone()).collect(),
    }))
}

/// "Use this one instead": switches this Suite on and the Suite(s) that do the same job off, in one step. Returns the names switched off.
#[tauri::command]
pub fn use_suite_instead(app: AppHandle, id: String) -> Result<Vec<String>, String> {
    profile(&app)?.use_suite_instead(&id).map_err(say)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderConflictRow {
    suite_name: String,
    sentence: String,
    action: &'static str,
    switches_off: Vec<String>,
}

/// Removes a Suite. Keeping the data touches nothing in its data folder. Deleting the data first saves a backup zip in
/// `backup_dir` and stops (nothing removed) if that backup cannot be written. Returns where the backup is.
/// Saves the Suite's data as a zip in `backup_dir` (named `<name> <kind> <time>.zip`) and returns where it is; `None` when
/// there is no data. `nothing_was` finishes the sentence if the backup can't be written ("so nothing was removed").
pub fn save_data_backup(profile: &Profile, id: &str, name: &str, kind: &str, backup_dir: &Path, nothing_was: &str) -> Result<Option<std::path::PathBuf>, String> {
    if profile.module_data_size(id) == 0 {
        return Ok(None);
    }
    let failed = || format!("Couldn't save a backup of your data, so nothing was {nothing_was}.");
    std::fs::create_dir_all(backup_dir).map_err(|_| failed())?;
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let mut path = backup_dir.join(format!("{name} {kind} {stamp}.zip"));
    let mut n = 1;
    while path.exists() {
        n += 1;
        path = backup_dir.join(format!("{name} {kind} {stamp} ({n}).zip"));
    }
    profile.export_module_data(id, &path).map_err(|_| failed())?;
    Ok(Some(path))
}

pub fn remove_with_backup(profile: &Profile, id: &str, name: &str, delete_data: bool, backup_dir: &Path) -> Result<Option<std::path::PathBuf>, String> {
    let backup = if delete_data { save_data_backup(profile, id, name, "data backup", backup_dir, "removed")? } else { None };
    let asked_for_keys = crate::suite_secrets::installed_manifest(profile, id);
    profile.uninstall_module(id, delete_data).map_err(say)?;
    if let Some(manifest) = asked_for_keys {
        crate::suite_secrets::forget_all(profile, &manifest);
    }
    Ok(backup)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Removed {
    backup_path: Option<String>,
}

fn backups_folder(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app.path().document_dir().or_else(|_| app.path().home_dir()).map_err(|e| lios_engine::redact::redact(&e.to_string()))?.join("LiOS backups"))
}

/// Removes the Suite (the person was asked first). Deleting its data saves a backup in Documents and names it.
#[tauri::command]
pub fn remove_suite(app: AppHandle, id: String, delete_data: bool) -> Result<Removed, String> {
    let profile = profile(&app)?;
    let name = profile
        .sync_modules()
        .ok()
        .and_then(|s| s.modules.iter().chain(s.disabled.iter()).chain(s.unlicensed.iter().map(|(m, _)| m)).find(|m| m.manifest.id == id).map(|m| m.manifest.name.clone()))
        .unwrap_or_else(|| id.clone());
    let dir = backups_folder(&app)?;
    let backup = remove_with_backup(&profile, &id, &name, delete_data, &dir)?;
    Ok(Removed { backup_path: backup.map(|p| p.display().to_string()) })
}

/// Writes the module's data as a zip at `path`; returns the bytes written.
#[tauri::command]
pub fn export_module_data(app: AppHandle, id: String, path: String) -> Result<u64, String> {
    profile(&app)?
        .export_module_data(&id, Path::new(&path))
        .map_err(say)
}

#[tauri::command]
pub fn rollback_module(app: AppHandle, id: String) -> Result<InstalledRow, String> {
    let installed = profile(&app)?.rollback_module(&id).map_err(say)?;
    Ok(InstalledRow {
        id: installed.id,
        version: installed.version,
        replaced: installed.replaced,
    })
}

/// Starts each of the module's servers like the engine would and reports what they answered.
#[tauri::command]
pub async fn check_module_servers(app: AppHandle, id: String) -> Result<Vec<ServerCheck>, String> {
    let profile = profile(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let scan = profile.sync_modules().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
        let module = scan
            .modules
            .iter()
            .chain(scan.disabled.iter())
            .find(|m| m.manifest.id == id)
            .ok_or_else(|| LifecycleError::NotInstalled(id.clone()).to_string())?;
        Ok(
            check_module(module, Some(&profile), Duration::from_secs(45))
                .into_iter()
                .map(|r: ServerReport| ServerCheck {
                    server: r.server,
                    ok: r.ok,
                    tools: r.tools,
                    start_ms: r.start_ms,
                    total_ms: r.total_ms,
                    warnings: r.warnings,
                    error: r.error,
                    stderr_tail: r.stderr_tail,
                })
                .collect(),
        )
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LicenceRow {
    product: String,
    licensee: String,
    not_after: String,
}

/// Checks a licence file and keeps it for its product when it is genuine.
#[tauri::command]
pub fn import_licence(app: AppHandle, path: String) -> Result<LicenceRow, String> {
    let profile = profile(&app)?;
    let licence = profile.import_licence(Path::new(&path), &TrustStore::builtin())?;
    profile.sync_modules().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    // A new product licence lifts a lapse at once, in a chat that is already open.
    app.state::<crate::state::AppState>().permissions.set_governance(profile.governance());
    Ok(LicenceRow {
        product: licence.product,
        licensee: licence.licensee,
        not_after: licence.not_after,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FilesCheck {
    /// `verified`, `unsigned`, `unknownKey` or `tampered`.
    status: &'static str,
    detail: String,
}

/// Re-reads every file of the installed module against its signature.
#[tauri::command]
pub async fn verify_module_files(app: AppHandle, id: String) -> Result<FilesCheck, String> {
    let profile = profile(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        if id.is_empty() || id.contains(['/', '\\', '.']) {
            return Err(LifecycleError::NotInstalled(id).to_string());
        }
        let folder = profile.modules_dir().join(&id);
        if !folder.is_dir() {
            return Err(LifecycleError::NotInstalled(id).to_string());
        }
        Ok(match verify_module(&folder, &TrustStore::builtin()) {
            Verification::Verified { publisher, .. } => FilesCheck {
                status: "verified",
                detail: format!("Every file matches what {publisher} signed."),
            },
            Verification::Unsigned => FilesCheck {
                status: "unsigned",
                detail: "It carries no signature, so nothing can be checked.".into(),
            },
            Verification::UnknownKey { key_id } => FilesCheck {
                status: "unknownKey",
                detail: format!("It is signed with key '{key_id}', which this app does not know."),
            },
            Verification::Tampered(why) => FilesCheck {
                status: "tampered",
                detail: format!("Changed or damaged after signing: {why}"),
            },
        })
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// Which module servers of this computer's enabled modules the open chat has not got tools from yet.
#[tauri::command]
pub async fn modules_waiting(
    app: AppHandle,
    state: tauri::State<'_, crate::state::AppState>,
    run: u64,
) -> Result<Vec<String>, String> {
    let handle = state.handle_for(run)?;
    let profile = profile(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let scan = profile.sync_modules().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
        let tools = handle.tool_names().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
        let mut names: Vec<String> = lios_engine::modules::servers_not_ready(&scan.modules, &tools)
            .into_iter()
            .map(|(module, _)| module)
            .collect();
        names.dedup();
        Ok(names)
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// "Asking before changes" (default) or "Acting on its own".
#[tauri::command]
pub fn get_autonomy(app: AppHandle) -> Result<String, String> {
    // Read from the live state the approvals use, not from the saved choice: the two must never disagree on screen.
    Ok(match app.state::<crate::state::AppState>().permissions.level() {
        lios_engine::govern::Autonomy::Auto => "auto",
        lios_engine::govern::Autonomy::Ask => "ask",
    }
    .into())
}

/// The label for the level the engine is really at.
#[tauri::command]
pub fn get_autonomy_label(app: AppHandle) -> String {
    app.state::<crate::state::AppState>().permissions.level_label().to_owned()
}

#[tauri::command]
pub fn set_autonomy(app: AppHandle, level: String) -> Result<(), String> {
    let profile = profile(&app)?;
    lios_engine::plan_first::over(&profile).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let level = if level == "auto" {
        lios_engine::govern::Autonomy::Auto
    } else {
        lios_engine::govern::Autonomy::Ask
    };
    profile.set_autonomy(level).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    app.state::<crate::state::AppState>().permissions.set_governance(profile.governance());
    Ok(())
}

#[tauri::command]
pub fn get_ai_paused(app: AppHandle) -> Result<bool, String> {
    Ok(profile(&app)?.ai_paused())
}

/// Pause AI: nothing may change until it is switched back on. Applies to the next request at once.
#[tauri::command]
pub fn set_ai_paused(app: AppHandle, paused: bool) -> Result<(), String> {
    let profile = profile(&app)?;
    profile.set_ai_paused(paused).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    app.state::<crate::state::AppState>().permissions.set_governance(profile.governance());
    // Pausing ends what is running now: the turn is aborted and every helper cancelled (their cards say "AI is paused").
    if paused {
        for handle in app.state::<crate::state::AppState>().handles() {
            handle.stopping(true);
            std::thread::spawn(move || {
                or_log("stop what was running when the AI was paused", handle.stop_everything(lios_engine::REASON_PAUSED));
            });
        }
    }
    Ok(())
}

/// Whether the change this step of the AI made to the Suite can still be taken back.
#[tauri::command]
pub fn can_undo_change(app: AppHandle, state: tauri::State<'_, crate::state::AppState>, id: String, call_id: String) -> Result<bool, String> {
    Ok(profile(&app)?.can_undo_change(&id, &state.steps_named(&data_dir(&app)?, &call_id)))
}

/// Whether the changes the AI made to files in one step can still be taken back.
#[tauri::command]
pub fn can_undo_file_change(app: AppHandle, call_id: String) -> Result<bool, String> {
    Ok(profile(&app)?.can_undo_file_change(&call_id))
}

#[tauri::command]
pub fn undo_file_change(app: AppHandle, call_id: String, sure: bool) -> Result<lios_engine::file_change::Undone, String> {
    profile(&app)?.undo_file_change(&call_id, sure)
}

/// Puts the Suite's data back as it was before this step's change, while nothing came after it. What changed in it since then is asked about first (`sure`).
#[tauri::command]
pub fn undo_last_change(app: AppHandle, state: tauri::State<'_, crate::state::AppState>, id: String, call_id: String, sure: bool) -> Result<lios_engine::file_change::Undone, String> {
    profile(&app)?.undo_last_change(&id, &state.steps_named(&data_dir(&app)?, &call_id), sure).map_err(say)
}

#[cfg(test)]
mod remove_tests {
    use super::*;

    #[test]
    fn a_suite_problem_shown_to_the_person_is_cleaned_of_keys() {
        let said = say(LifecycleError::NotInstalled("sk-proj-abcdefghijklmnopqrstuvwxyz123456".into()));
        assert!(!said.contains("abcdefghijklmnopqrstuvwxyz"), "{said}");
        assert!(said.contains("not installed"), "{said}");
    }
    use lios_engine::lifecycle::InstallOptions;
    use std::fs;

    fn world(name: &str) -> (std::path::PathBuf, Profile) {
        let root = std::env::temp_dir().join(format!("lios-remove-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let profile = Profile::create(&root.join("profile")).unwrap();
        let src = root.join("src");
        fs::create_dir_all(src.join("bin")).unwrap();
        fs::write(src.join("module.json"), r#"{"schema":1,"id":"fin","name":"LiOS Finance","version":"1.0.0","publisher":"P","permissions":{"files":"module-data"},"servers":[{"name":"s","command":"./bin/tool"}]}"#).unwrap();
        fs::write(src.join("bin/tool"), "x").unwrap();
        profile.install_module_from_folder(&src, &InstallOptions { allow_downgrade: false, accept: None, allow_unsigned: true, trust: None }).ok();
        // Consent may be asked first; accept it by digest when so.
        if !profile.modules_dir().join("fin").is_dir() {
            let ask = match profile.install_module_from_folder(&src, &InstallOptions { allow_downgrade: false, accept: None, allow_unsigned: true, trust: None }) {
                Err(lios_engine::lifecycle::LifecycleError::NeedsConsent(a)) => a.digest,
                other => panic!("install did not start: {other:?}"),
            };
            profile.install_module_from_folder(&src, &InstallOptions { allow_downgrade: false, accept: Some(ask), allow_unsigned: true, trust: None }).unwrap();
        }
        let data = profile.module_data_dir("fin");
        fs::create_dir_all(&data).unwrap();
        fs::write(data.join("ledger.txt"), "my numbers").unwrap();
        (root, profile)
    }

    #[test]
    fn keeping_the_data_touches_nothing_in_it() {
        let (root, profile) = world("keep");
        let backups = root.join("backups");
        let out = remove_with_backup(&profile, "fin", "LiOS Finance", false, &backups).unwrap();
        assert!(out.is_none());
        assert!(!profile.modules_dir().join("fin").exists(), "programs are gone");
        assert_eq!(fs::read_to_string(profile.module_data_dir("fin").join("ledger.txt")).unwrap(), "my numbers");
        assert!(!backups.exists(), "no backup is needed when nothing is deleted");
    }

    #[test]
    fn deleting_the_data_saves_a_backup_first_that_holds_it() {
        let (root, profile) = world("delete");
        let backups = root.join("backups");
        let path = remove_with_backup(&profile, "fin", "LiOS Finance", true, &backups).unwrap().expect("a backup path");
        assert!(path.starts_with(&backups) && path.extension().unwrap() == "zip");
        assert!(fs::metadata(&path).unwrap().len() > 0);
        assert!(!profile.module_data_dir("fin").exists(), "the data is deleted");
        // The backup really contains the file: restore it into a fresh folder name.
        profile.restore_module_data("fin", &path).unwrap();
        assert_eq!(fs::read_to_string(profile.module_data_dir("fin").join("ledger.txt")).unwrap(), "my numbers");
    }

    #[test]
    fn an_update_backs_the_data_up_first_and_leaves_the_data_where_it_is() {
        let (root, profile) = world("update");
        let backups = root.join("backups");
        let path = save_data_backup(&profile, "fin", "LiOS Finance", "data backup before update", &backups, "changed").unwrap().expect("a backup path");
        assert!(path.file_name().unwrap().to_string_lossy().contains("before update") && path.starts_with(&backups));
        assert_eq!(fs::read_to_string(profile.module_data_dir("fin").join("ledger.txt")).unwrap(), "my numbers", "the data stays");
        fs::remove_dir_all(profile.module_data_dir("fin")).unwrap();
        profile.restore_module_data("fin", &path).unwrap();
        assert_eq!(fs::read_to_string(profile.module_data_dir("fin").join("ledger.txt")).unwrap(), "my numbers", "the backup holds the data");
    }

    #[test]
    fn no_data_means_no_backup_and_a_blocked_backup_says_nothing_was_changed() {
        let (root, profile) = world("update-edge");
        fs::remove_dir_all(profile.module_data_dir("fin")).unwrap();
        assert_eq!(save_data_backup(&profile, "fin", "LiOS Finance", "data backup before update", &root.join("b"), "changed").unwrap(), None);
        assert!(!root.join("b").exists());
        fs::create_dir_all(profile.module_data_dir("fin")).unwrap();
        fs::write(profile.module_data_dir("fin").join("ledger.txt"), "x").unwrap();
        let blocker = root.join("blocked");
        fs::write(&blocker, "file").unwrap();
        let err = save_data_backup(&profile, "fin", "LiOS Finance", "data backup before update", &blocker.join("inside"), "changed").unwrap_err();
        assert_eq!(err, "Couldn't save a backup of your data, so nothing was changed.");
    }

    #[test]
    fn if_the_backup_cannot_be_written_nothing_is_removed() {
        let (root, profile) = world("nobackup");
        let blocker = root.join("blocked");
        fs::write(&blocker, "a file where a folder should be").unwrap();
        let err = remove_with_backup(&profile, "fin", "LiOS Finance", true, &blocker.join("inside")).unwrap_err();
        assert_eq!(err, "Couldn't save a backup of your data, so nothing was removed.");
        assert!(profile.modules_dir().join("fin").is_dir());
        assert!(profile.module_data_dir("fin").join("ledger.txt").exists());
    }
}

// ---- The Suite directory (design note K): list what Limuria offers, add / update from it with progress ----

use std::{
    collections::HashMap,
    sync::{Arc, Mutex, OnceLock, atomic::{AtomicBool, Ordering}},
};
use lios_registry::{Registry, RegistrySettings, SuiteEntry};
use tauri::ipc::Channel;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reaches {
    network: Vec<String>,
    files: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AvailableLicence {
    state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    until: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AvailableSuite {
    id: String,
    name: String,
    summary: String,
    version: String,
    size_bytes: u64,
    licence: AvailableLicence,
    status: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    installed_version: Option<String>,
    reaches: Reaches,
    can_add: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    free_bytes: Option<u64>,
    needs_bytes: u64,
    data_bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Available {
    suites: Vec<AvailableSuite>,
    offline: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    problem: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AddEvent {
    stage: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    done: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    total: Option<u64>,
    message: String,
}

fn event(stage: &'static str, message: &str) -> AddEvent {
    AddEvent { stage, done: None, total: None, message: message.to_owned() }
}

fn data_root(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

fn registry_settings_file(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(data_root(app)?.join("profile").join("registry-settings.json"))
}

/// What is saved in the profile, with the environment (`LIOS_REGISTRY_URL`, `LIOS_REGISTRY_TRUST`) filling what is empty.
fn effective_settings(app: &AppHandle) -> Result<RegistrySettings, String> {
    let saved = RegistrySettings::load(&registry_settings_file(app)?);
    Ok(saved.resolved(std::env::var("LIOS_REGISTRY_URL").ok().as_deref(), std::env::var("LIOS_REGISTRY_TRUST").ok().as_deref()))
}

/// Shipping builds trust only the keys built into the app; a developer build may also name a trust file.
const SHIPPING_BUILD: bool = !cfg!(debug_assertions);

/// Test hook (developer builds only): pretend this many bytes are free, so the low-disk sentences can be shown.
fn pretend_free_bytes() -> Option<u64> {
    #[cfg(debug_assertions)]
    {
        std::env::var("LIOS_TEST_FREE_BYTES").ok().and_then(|v| v.trim().parse().ok())
    }
    #[cfg(not(debug_assertions))]
    {
        None
    }
}

fn registry_for(app: &AppHandle) -> Result<Option<Registry>, String> {
    let settings = effective_settings(app)?;
    if settings.url.is_empty() {
        return Ok(None);
    }
    let cache = data_root(app)?.join("registry-cache");
    let mut registry = Registry::new(&settings.url, settings.trust(SHIPPING_BUILD, TrustStore::builtin()), cache);
    if let Some(free) = pretend_free_bytes() {
        registry = registry.with_free_space(Box::new(move |_| Some(free)));
    }
    Ok(Some(registry))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistrySettingsView {
    url: String,
    trust_path: String,
    /// False in a shipping build: it only ever trusts the keys built into the app.
    trust_path_used: bool,
}

#[tauri::command]
pub fn get_registry_settings(app: AppHandle) -> Result<RegistrySettingsView, String> {
    let s = effective_settings(&app)?;
    Ok(RegistrySettingsView { url: s.url, trust_path_used: !SHIPPING_BUILD && !s.trust_path.is_empty(), trust_path: s.trust_path })
}

#[tauri::command]
pub fn set_registry_settings(app: AppHandle, url: String, trust_path: String) -> Result<RegistrySettingsView, String> {
    let url = url.trim().to_owned();
    if !url.is_empty() && !(url.starts_with("https://") || url.starts_with("http://127.0.0.1") || url.starts_with("http://localhost")) {
        return Err("The Suite directory address must start with https://.".into());
    }
    RegistrySettings { url, trust_path: trust_path.trim().to_owned() }.save(&registry_settings_file(&app)?).map_err(plain_error)?;
    get_registry_settings(app)
}

/// App start: forget half-finished downloads and installs left by a crash or a closed window.
pub fn clean_at_start(app: &AppHandle) {
    if let Ok(data) = data_root(app)
        && let Ok(profile) = Profile::create(&data.join("profile"))
    {
        profile.clear_prepared();
    }
    if let Ok(Some(registry)) = registry_for(app) {
        or_log("clear the Suites' download folder", registry.clean_cache());
    }
}

fn free_bytes(path: &Path) -> Option<u64> {
    if let Some(pretend) = pretend_free_bytes() {
        return Some(pretend);
    }
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        let mut probe = path.to_path_buf();
        while !probe.exists() && probe.pop() {}
        let c = std::ffi::CString::new(probe.as_os_str().as_bytes()).ok()?;
        let mut st: libc::statvfs = unsafe { std::mem::zeroed() };
        (unsafe { libc::statvfs(c.as_ptr(), &mut st) } == 0).then(|| st.f_bavail as u64 * st.f_frsize as u64)
    }
    #[cfg(not(unix))]
    {
        let _ = path;
        None
    }
}

fn plain_error(e: impl std::fmt::Display) -> String {
    lios_engine::redact::redact(&e.to_string())
}

/// Newer version than the installed one (numeric, dot separated).
fn is_newer(a: &str, b: &str) -> bool {
    let parts = |v: &str| v.split(['.', '-']).map(|x| x.parse::<u64>().unwrap_or(0)).collect::<Vec<_>>();
    let (pa, pb) = (parts(a), parts(b));
    (0..pa.len().max(pb.len())).map(|i| (pa.get(i).copied().unwrap_or(0), pb.get(i).copied().unwrap_or(0))).find(|(x, y)| x != y).is_some_and(|(x, y)| x > y)
}

fn licence_word(state: &LicenceState) -> (&'static str, bool) {
    match state {
        LicenceState::Free => ("included", false),
        LicenceState::Valid { .. } | LicenceState::Grace { .. } => ("licensed", false),
        LicenceState::Expired { .. } => ("ended", false),
        LicenceState::Missing | LicenceState::Invalid { .. } => ("needs-licence", true),
    }
}

/// What can be added (the signed directory) merged with what is already here. Offline or with no directory the installed
/// Suites still show, and the reason is one sentence.
#[tauri::command]
pub async fn list_available_suites(app: AppHandle, allow_older: Option<bool>) -> Result<Available, String> {
    let allow_older = allow_older.unwrap_or(false);
    let profile = profile(&app)?;
    let registry = registry_for(&app)?;
    let data_dir = app.path().app_local_data_dir().map_err(plain_error)?;
    tauri::async_runtime::spawn_blocking(move || {
        let (index, offline, problem) = match &registry {
            None => (None, false, Some("No Suite directory is set up yet.".to_owned())),
            Some(r) => {
                match if allow_older { r.fetch_index_for_listing() } else { r.fetch_index() } {
                    Ok(i) => (Some(i), false, None),
                    Err(e) => (None, true, Some(e.to_string())),
                }
            }
        };
        let scan = profile.sync_modules().map_err(plain_error)?;
        let trust = TrustStore::builtin();
        let today = profile.licence_today();
        let installed: Vec<(&Module, &'static str, LicenceState)> = scan
            .modules
            .iter()
            .map(|m| (m, "on"))
            .chain(scan.disabled.iter().map(|m| (m, "off")))
            .map(|(m, st)| (m, st, profile.module_licence_state(&m.manifest, &trust, today)))
            .chain(scan.unlicensed.iter().map(|(m, why)| (m, "on", why.clone())))
            .filter(|(m, _, _)| !m.manifest.id.starts_with("company-"))
            .collect();
        let free = free_bytes(&data_dir);
        let mut suites: Vec<AvailableSuite> = Vec::new();
        for entry in index.iter().flat_map(|i| i.suites.iter()) {
            let artifact = entry.artifact_for_this_computer().ok();
            let have = installed.iter().find(|(m, _, _)| m.manifest.id == entry.id);
            let size = artifact.map_or(0, |a| a.bytes);
            let needs = size.saturating_mul(3);
            let (status, installed_version, licence) = match have {
                Some((m, st, lic)) => {
                    let (word, _) = licence_word(lic);
                    (if is_newer(&entry.version, &m.manifest.version) { "update" } else { *st }, Some(m.manifest.version.clone()), word)
                }
                None => ("available", None, if entry.licence.kind == "licensed" { "needs-licence" } else { "included" }),
            };
            let (can_add, reason) = if artifact.is_none() {
                (false, Some("This Suite is not available for this computer yet.".to_owned()))
            } else if free.is_some_and(|f| f < needs) && status == "available" {
                (false, Some(format!("This needs about {:.1} GB free and you have {:.1} GB.", needs as f64 / 1073741824.0, free.unwrap_or(0) as f64 / 1073741824.0)))
            } else if licence == "needs-licence" && status == "available" {
                (false, Some("This Suite needs a licence file.".to_owned()))
            } else {
                (true, None)
            };
            suites.push(AvailableSuite {
                id: entry.id.clone(),
                name: entry.name.clone(),
                summary: entry.summary.clone(),
                version: entry.version.clone(),
                size_bytes: size,
                licence: AvailableLicence { state: licence, until: None },
                status,
                installed_version,
                reaches: Reaches { network: entry.reaches.network.clone(), files: entry.reaches.files.clone() },
                can_add,
                reason,
                free_bytes: free,
                needs_bytes: needs,
                data_bytes: profile.module_data_size(&entry.id),
            });
        }
        // Installed Suites the directory does not list (added by hand, or the directory is out of reach) still get a card.
        for (m, st, lic) in &installed {
            if suites.iter().any(|s| s.id == m.manifest.id) {
                continue;
            }
            let (word, _) = licence_word(lic);
            suites.push(AvailableSuite {
                id: m.manifest.id.clone(),
                name: m.manifest.name.clone(),
                summary: m.manifest.description.clone(),
                version: m.manifest.version.clone(),
                size_bytes: 0,
                licence: AvailableLicence { state: word, until: None },
                status: st,
                installed_version: Some(m.manifest.version.clone()),
                reaches: Reaches { network: m.manifest.permissions.network.clone(), files: match m.manifest.permissions.files { FileAccess::None => "none", FileAccess::ModuleData => "module-data", FileAccess::Project => "project" }.into() },
                can_add: true,
                reason: None,
                free_bytes: free,
                needs_bytes: 0,
                data_bytes: profile.module_data_size(&m.manifest.id),
            });
        }
        suites.sort_by_key(|s| s.name.to_lowercase());
        Ok(Available { suites, offline, problem })
    })
    .await
    .map_err(plain_error)?
}

fn cancels() -> &'static Mutex<HashMap<String, Arc<AtomicBool>>> {
    static C: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();
    C.get_or_init(Default::default)
}

#[tauri::command]
pub fn cancel_add(id: String) -> Result<(), String> {
    if let Some(flag) = cancels().lock().map_err(plain_error)?.get(&id) {
        flag.store(true, Ordering::SeqCst);
    }
    Ok(())
}

fn add_from_directory(profile: &Profile, registry: &Registry, id: &str, allow_older: bool, flag: &AtomicBool, backup_dir: &Path, send: &dyn Fn(AddEvent)) -> Result<(), String> {
    send(event("checking-space", "Checking there is room…"));
    let index = if allow_older { registry.fetch_index_allow_downgrade() } else { registry.fetch_index() }.map_err(plain_error)?;
    let entry: &SuiteEntry = index.suites.iter().find(|s| s.id == id).ok_or("That Suite is not in the directory any more.")?;
    let installed = profile.sync_modules().ok().and_then(|s| s.modules.iter().chain(s.disabled.iter()).chain(s.unlicensed.iter().map(|(m, _)| m)).find(|m| m.manifest.id == id).map(|m| m.manifest.version.clone()));
    registry.check_version(entry, installed.as_deref(), allow_older).map_err(plain_error)?;
    let artifact = entry.artifact_for_this_computer().map_err(plain_error)?;
    let mut progress = |p: lios_registry::Progress| send(AddEvent { stage: "downloading", done: Some(p.done), total: Some(p.total), message: "Downloading…".into() });
    let file = registry.download(artifact, &mut progress, flag).map_err(|e| if flag.load(Ordering::SeqCst) { "Cancelled. Nothing was added.".to_owned() } else { plain_error(e) })?;
    send(event("verifying", "Checking it came from Limuria…"));
    let outcome = (|| -> Result<String, String> {
        send(event("unpacking", "Unpacking…"));
        let prepared = profile.prepare_module_zip(&file).map_err(say)?;
        if let Err(e) = registry.matches_prepared(entry, &prepared.ask) {
            profile.cancel_prepared(&prepared.stage_id);
            return Err(plain_error(e));
        }
        // Replacing a Suite that is already here: its data is saved first, and the person is told where.
        let mut done_message = "Added.".to_owned();
        if let Some(have) = &installed {
            send(event("backing-up", "Saving a backup of your data first…"));
            let kind = format!("data backup before {have} to {}", entry.version);
            match save_data_backup(profile, id, &entry.name, &kind, backup_dir, "changed") {
                Ok(Some(path)) => done_message = format!("A backup of your data was saved at {}.", path.display()),
                Ok(None) => {}
                Err(m) => {
                    profile.cancel_prepared(&prepared.stage_id);
                    return Err(m);
                }
            }
        }
        // The signed directory vouched for these exact bytes (hash) and for what the package declares (matches_module),
        // and the person said yes to the sentence that names what it reaches, so the package's own signature may be absent.
        let options = InstallOptions { allow_downgrade: allow_older, accept: Some(prepared.ask.digest.clone()), allow_unsigned: prepared.trust != "verified", trust: None };
        let installed = profile.finish_prepared(&prepared.stage_id, &options).map_err(|e| { profile.cancel_prepared(&prepared.stage_id); say(e) })?;
        send(event("preparing", &format!("Getting {} ready, about a minute the first time", entry.name)));
        if let Ok(scan) = profile.sync_modules()
            && let Some(module) = scan.modules.iter().find(|m| m.manifest.id == installed.id)
        {
            // ignored: one with nothing to prepare, or that could not, is only slower on its first use
            let _ = warm_module(module, profile, Duration::from_secs(300));
        }
        Ok(done_message)
    })();
    lios_engine::unwaited::clear_scratch(&file);
    let done_message = outcome?;
    send(event("done", &done_message));
    Ok(())
}

async fn add_or_update(app: AppHandle, id: String, on_progress: Channel<AddEvent>, allow_older: bool) -> Result<(), String> {
    let profile = profile(&app)?;
    let Some(registry) = registry_for(&app)? else {
        let m = "No Suite directory is set up yet.".to_owned();
        let _ = on_progress.send(event("failed", &m)); // ignored: the same words are the answer below
        return Err(m);
    };
    let backup_dir = backups_folder(&app)?;
    let flag = Arc::new(AtomicBool::new(false));
    cancels().lock().map_err(plain_error)?.insert(id.clone(), flag.clone());
    let key = id.clone();
    let channel = on_progress.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let send = |e: AddEvent| {
            let _ = channel.send(e); // ignored: the window has gone, and nobody is there to read it
        };
        add_from_directory(&profile, &registry, &id, allow_older, &flag, &backup_dir, &send)
    })
    .await
    .map_err(plain_error)?;
    if let Ok(mut c) = cancels().lock() {
        c.remove(&key);
    }
    if let Err(m) = &result {
        let _ = on_progress.send(event("failed", m)); // ignored: the same words are the answer below
    }
    result
}

/// Downloads a Suite from the signed directory, checks it, unpacks it once and turns it on. `allow_older` is the
/// Developer-mode "reinstall an older version".
#[tauri::command]
pub async fn add_suite(app: AppHandle, id: String, on_progress: Channel<AddEvent>, allow_older: Option<bool>) -> Result<(), String> {
    add_or_update(app, id, on_progress, allow_older.unwrap_or(false)).await
}

/// Same flow as `add_suite`; the data is backed up by the install itself (data backup before a replace).
#[tauri::command]
pub async fn update_suite(app: AppHandle, id: String, on_progress: Channel<AddEvent>) -> Result<(), String> {
    add_or_update(app, id, on_progress, false).await
}

#[cfg(test)]
mod door_tests {
    #[test]
    fn the_door_for_a_suite_from_this_computer() {
        assert!(super::may_add(true, false, false).is_ok(), "a signed one, for anybody");
        assert!(super::may_add(true, false, true).is_err(), "an unsigned one needs Developer mode");
        assert!(super::may_add(true, true, true).is_ok());
        assert!(super::may_add(false, true, false).is_err(), "the administrator's no holds for all");
    }
}
