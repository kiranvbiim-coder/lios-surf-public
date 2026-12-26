//! Installing, updating, disabling and removing modules. Every change is staged next to its destination and swapped in
//! with a rename, so a failed install leaves what was there untouched, and the version replaced by an update is kept for
//! one rollback. The person's data is never deleted here.
//!
//! Layout under `<app data>/modules/`: `<id>/` (installed), `.previous/<id>/` (the version before the last update),
//! `.staging/` (work in progress, emptied on every call), `.state.json` (which modules are switched off).

use crate::unwaited::clear_scratch;
use std::{
    fs,
    io,
    path::{Path, PathBuf},
};

use serde_json::{Value, json};

use crate::{
    modules::{APP_VERSION, FileAccess, Manifest, is_quiet, permissions_digest, validate},
    profile::Profile,
    signing::{TrustStore, Verification, verify_module},
};

/// An archive may not unpack to more than this, nor hold more files than the limit (a zip bomb guard).
const MAX_UNPACKED_BYTES: u64 = 3 * 1024 * 1024 * 1024;
const MAX_FILES: usize = 50_000;

/// What a person is asked before a module with real reach goes live.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsentNeeded {
    pub id: String,
    pub name: String,
    pub version: String,
    pub publisher: String,
    pub network: Vec<String>,
    pub files: FileAccess,
    pub secrets: Vec<String>,
    pub licensed: bool,
    /// Hand this back as `InstallOptions::accept` to say yes.
    pub digest: String,
    /// True when this module was accepted before with different permissions (an update that asks for more or other things).
    pub changed: bool,
}

/// How to install: whether an older version may replace a newer one, and the digest of the permissions the person accepted.
#[derive(Debug, Clone, Default)]
pub struct InstallOptions {
    pub allow_downgrade: bool,
    pub accept: Option<String>,
    /// Install a module nobody trusted signed (the person was asked and said yes).
    pub allow_unsigned: bool,
    /// Keys to trust instead of the app's built-in ones (tests).
    pub trust: Option<TrustStore>,
}

impl InstallOptions {
    /// For developer installs and tests: unsigned modules are fine.
    pub fn unsigned_ok() -> Self {
        Self {
            allow_unsigned: true,
            ..Self::default()
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum LifecycleError {
    #[error("'{}' asks for permissions that must be accepted first", .0.name)]
    NeedsConsent(Box<ConsentNeeded>),
    #[error("the Suite is not valid: {}", .0.join("; "))]
    Invalid(Vec<String>),
    #[error("{0}")]
    Unsafe(String),
    /// Nobody this app trusts signed it. Ask the person; if they agree, install again with `allow_unsigned`.
    #[error("this Suite is not signed by a publisher this app trusts: {0}")]
    Unsigned(String),
    #[error("this Suite was changed or damaged after it was signed: {0}")]
    Tampered(String),
    #[error(
        "version {offered} is older than the installed {installed}; installing it would be a downgrade"
    )]
    Downgrade { installed: String, offered: String },
    #[error("Suite '{0}' is not installed")]
    NotInstalled(String),
    #[error("Suite '{0}' has no earlier version to go back to")]
    NothingToRollBack(String),
    #[error("{0}")]
    Archive(String),
    #[error("the update was undone because the data migration failed: {0}")]
    MigrationFailed(String),
    /// Another Suite that is on already provides what this one does; says so and offers the swap.
    #[error("{0}")]
    ProviderTaken(Box<crate::capabilities::ProviderConflict>),
    #[error("{0}")]
    Io(#[from] io::Error),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Installed {
    pub id: String,
    pub version: String,
    /// The version this one replaced, if any.
    pub replaced: Option<String>,
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 40
        && !id.starts_with('-')
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn read_manifest(folder: &Path) -> Result<Manifest, LifecycleError> {
    let text = fs::read_to_string(folder.join("module.json"))
        .map_err(|e| LifecycleError::Invalid(vec![format!("module.json cannot be read: {e}")]))?;
    serde_json::from_str(&text)
        .map_err(|e| LifecycleError::Invalid(vec![format!("module.json is not valid: {e}")]))
}

/// Copies the bytes and the permissions, not the extended attributes: `fs::copy` on macOS would carry over the browser's
/// download mark (`com.apple.quarantine`), and Gatekeeper then vets every native library of a Suite on first load.
fn copy_file_without_marks(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut source = fs::File::open(from)?;
    let permissions = source.metadata()?.permissions();
    let mut target = fs::File::create(to)?;
    std::io::copy(&mut source, &mut target)?;
    drop(target);
    fs::set_permissions(to, permissions) // keeps the executable bit
}

fn copy_tree(
    from: &Path,
    to: &Path,
    budget: &mut u64,
    files: &mut usize,
) -> Result<(), LifecycleError> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let target = to.join(entry.file_name());
        if kind.is_symlink() {
            return Err(LifecycleError::Unsafe(format!(
                "'{}' is a link; Suites may not contain links",
                entry.path().display()
            )));
        }
        if kind.is_dir() {
            copy_tree(&entry.path(), &target, budget, files)?;
        } else {
            *files += 1;
            let size = entry.metadata()?.len();
            if *files > MAX_FILES || size > *budget {
                return Err(LifecycleError::Unsafe("the Suite is too large".into()));
            }
            *budget -= size;
            copy_file_without_marks(&entry.path(), &target)?;
        }
    }
    Ok(())
}

/// Unpacks a zip with the module either at its root or inside its single top-level folder.
pub(crate) fn unpack(
    zip_path: &Path,
    into: &Path,
    strip_single_folder: bool,
) -> Result<(), LifecycleError> {
    unpack_limited(zip_path, into, strip_single_folder, MAX_UNPACKED_BYTES)
}

/// Copies `from` to `to`, adding every byte to `used` (shared by all the archive's entries) and failing once `used` passes `limit`.
fn copy_counted(
    from: &mut impl io::Read,
    to: &mut impl io::Write,
    used: &std::sync::atomic::AtomicU64,
    limit: u64,
) -> Result<(), LifecycleError> {
    let mut buffer = vec![0u8; 64 * 1024];
    loop {
        let n = from.read(&mut buffer)?;
        if n == 0 {
            return Ok(());
        }
        if used.fetch_add(n as u64, std::sync::atomic::Ordering::SeqCst).saturating_add(n as u64) > limit {
            return Err(LifecycleError::Unsafe("the archive unpacks to more data than it said it would".into()));
        }
        to.write_all(&buffer[..n])?;
    }
}

/// [`unpack`] with the most bytes the archive may unpack to (what it really inflates to, not what it says it will).
pub(crate) fn unpack_limited(
    zip_path: &Path,
    into: &Path,
    strip_single_folder: bool,
    limit: u64,
) -> Result<(), LifecycleError> {
    let mut archive = zip::ZipArchive::new(fs::File::open(zip_path)?)
        .map_err(|e| LifecycleError::Archive(format!("not a readable zip file: {e}")))?;
    if archive.len() > MAX_FILES {
        return Err(LifecycleError::Unsafe(
            "the archive holds too many files".into(),
        ));
    }
    let mut names = Vec::new();
    for i in 0..archive.len() {
        let entry = archive
            .by_index(i)
            .map_err(|e| LifecycleError::Archive(e.to_string()))?;
        // `enclosed_name` keeps a `..` that stays inside as a whole; after the single top folder is stripped it would lead out.
        let name = entry.enclosed_name().filter(|n| !n.components().any(|part| part == std::path::Component::ParentDir)).ok_or_else(|| {
            LifecycleError::Unsafe(format!(
                "'{}' would unpack outside the Suite folder",
                entry.name()
            ))
        })?;
        names.push(name);
    }
    // A single top-level folder holding module.json is stripped.
    let strip = if !strip_single_folder || names.iter().any(|n| n == Path::new("module.json")) {
        None
    } else {
        let tops: std::collections::BTreeSet<_> =
            names.iter().filter_map(|n| n.components().next()).collect();
        match (tops.len(), tops.iter().next()) {
            (1, Some(top)) => Some(PathBuf::from(top.as_os_str())),
            _ => None,
        }
    };
    // First pass (cheap, sequential): every entry's target, size and kind are checked before any byte is written.
    let mut total: u64 = 0;
    let mut jobs: Vec<(usize, PathBuf)> = Vec::new();
    for (i, name) in names.iter().enumerate() {
        let entry = archive
            .by_index(i)
            .map_err(|e| LifecycleError::Archive(e.to_string()))?;
        let relative = match &strip {
            Some(top) => match name.strip_prefix(top) {
                Ok(rest) if !rest.as_os_str().is_empty() => rest.to_path_buf(),
                _ => continue,
            },
            None => name.clone(),
        };
        if entry.unix_mode().is_some_and(|m| m & 0o170000 == 0o120000) {
            return Err(LifecycleError::Unsafe(format!(
                "'{}' is a link; modules may not contain links",
                entry.name()
            )));
        }
        let target = into.join(&relative);
        if entry.is_dir() {
            fs::create_dir_all(&target)?;
            continue;
        }
        total = total.saturating_add(entry.size());
        if total > limit {
            return Err(LifecycleError::Unsafe(
                "the archive unpacks to too much data".into(),
            ));
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        jobs.push((i, target));
    }
    drop(archive);
    // Second pass: inflating is the slow part, so it runs on several threads, each with its own handle on the zip.
    let workers = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(2)
        .clamp(1, 6);
    let next = std::sync::atomic::AtomicUsize::new(0);
    let inflated = std::sync::atomic::AtomicU64::new(0);
    let failure: std::sync::Mutex<Option<LifecycleError>> = std::sync::Mutex::new(None);
    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| {
                let run = || -> Result<(), LifecycleError> {
                    let mut archive = zip::ZipArchive::new(io::BufReader::new(fs::File::open(zip_path)?))
                        .map_err(|e| LifecycleError::Archive(e.to_string()))?;
                    loop {
                        let n = next.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                        let Some((i, target)) = jobs.get(n) else {
                            return Ok(());
                        };
                        if failure.lock().is_ok_and(|f| f.is_some()) {
                            return Ok(());
                        }
                        let mut entry = archive
                            .by_index(*i)
                            .map_err(|e| LifecycleError::Archive(e.to_string()))?;
                        let mut out = io::BufWriter::with_capacity(256 * 1024, fs::File::create(target)?);
                        // The declared size can lie, so what is really inflated is counted against one budget for the whole archive.
                        copy_counted(&mut entry, &mut out, &inflated, limit)?;
                        io::Write::flush(&mut out)?;
                        #[cfg(unix)]
                        if let Some(mode) = entry.unix_mode() {
                            use std::os::unix::fs::PermissionsExt;
                            fs::set_permissions(target, fs::Permissions::from_mode(mode & 0o777))?;
                        }
                    }
                };
                if let Err(e) = run()
                    && let Ok(mut f) = failure.lock()
                {
                    f.get_or_insert(e);
                }
            });
        }
    });
    if let Ok(mut f) = failure.lock()
        && let Some(e) = f.take()
    {
        return Err(e);
    }
    Ok(())
}

impl Profile {
    fn previous_dir(&self) -> PathBuf {
        self.modules_dir().join(".previous")
    }

    /// The version from before goes back after a new one could not be put in its place. When even that fails the Suite is missing until it is installed
    /// again; its files are still in the folder named in the app's own log.
    fn put_back(&self, id: &str, destination: &Path) {
        crate::unwaited::or_log(&format!("put the earlier version of {id} back from {}", self.previous_dir().join(id).display()), fs::rename(self.previous_dir().join(id), destination));
    }

    fn staging_dir(&self) -> PathBuf {
        self.modules_dir().join(".staging")
    }

    fn state_file(&self) -> PathBuf {
        self.modules_dir().join(".state.json")
    }

    /// Ids switched off, in order. When the list cannot be read every installed Suite counts as off: one the person switched off must not come back by itself.
    pub fn disabled_modules(&self) -> Vec<String> {
        let all: Result<Value, _> = crate::safe_file::read(&self.state_file());
        let Ok(all) = all else {
            crate::safe_file::say_unreadable("Which Suites were switched on", "All are off for now; switch on the ones you use.");
            let mut installed: Vec<String> = fs::read_dir(self.modules_dir())
                .into_iter()
                .flatten()
                .flatten()
                .filter(|e| e.path().is_dir())
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .filter(|id| valid_id(id))
                .collect();
            installed.sort();
            return installed;
        };
        all["disabled"].as_array().map(|list| list.iter().filter_map(|i| i.as_str().map(str::to_owned)).collect()).unwrap_or_default()
    }

    pub(crate) fn write_disabled(&self, mut disabled: Vec<String>) -> io::Result<()> {
        disabled.sort();
        disabled.dedup();
        crate::safe_file::replace(&self.state_file(), "Which Suites are switched on", &json!({ "disabled": disabled }))
    }

    pub fn set_module_enabled(&self, id: &str, enabled: bool) -> Result<(), LifecycleError> {
        if !valid_id(id) || !self.modules_dir().join(id).is_dir() {
            return Err(LifecycleError::NotInstalled(id.to_owned()));
        }
        if enabled {
            if let Some(conflict) = self.provider_conflict(id) {
                return Err(LifecycleError::ProviderTaken(Box::new(conflict)));
            }
        }
        let mut disabled = self.disabled_modules();
        disabled.retain(|d| d != id);
        if !enabled {
            disabled.push(id.to_owned());
        }
        self.write_disabled(disabled)?;
        self.sync_modules()?;
        Ok(())
    }

    /// Installs (or updates) the module in `source`, a folder holding `module.json`.
    pub fn install_module_from_folder(
        &self,
        source: &Path,
        options: &InstallOptions,
    ) -> Result<Installed, LifecycleError> {
        let manifest = read_manifest(source)?;
        if !valid_id(&manifest.id) {
            return Err(LifecycleError::Invalid(vec![format!(
                "id: '{}' must be 1-40 lowercase letters, digits or '-'",
                manifest.id
            )]));
        }
        fs::create_dir_all(self.modules_dir())?;
        let work = self.staging_dir();
        clear_scratch(&work);
        let staged = work.join(&manifest.id);
        let outcome = (|| {
            let (mut budget, mut files) = (MAX_UNPACKED_BYTES, 0);
            copy_tree(source, &staged, &mut budget, &mut files)?;
            self.activate(&staged, options)
        })();
        clear_scratch(&work);
        outcome
    }

    /// Installs (or updates) from a zip file.
    pub fn install_module_from_zip(
        &self,
        archive: &Path,
        options: &InstallOptions,
    ) -> Result<Installed, LifecycleError> {
        fs::create_dir_all(self.modules_dir())?;
        let work = self.staging_dir();
        clear_scratch(&work);
        let unpacked = work.join("unpacked");
        let outcome = (|| {
            unpack(archive, &unpacked, true)?;
            let manifest = read_manifest(&unpacked)?;
            let staged = work.join(&manifest.id);
            if !valid_id(&manifest.id) {
                return Err(LifecycleError::Invalid(vec![format!(
                    "id: '{}' must be 1-40 lowercase letters, digits or '-'",
                    manifest.id
                )]));
            }
            fs::rename(&unpacked, &staged)?;
            self.activate(&staged, options)
        })();
        clear_scratch(&work);
        outcome
    }

    /// Validates the staged folder (named after its id) and swaps it in, keeping the old version for one rollback.
    fn activate(
        &self,
        staged: &Path,
        options: &InstallOptions,
    ) -> Result<Installed, LifecycleError> {
        let manifest = read_manifest(staged)?;
        let errors = validate(&manifest, staged, APP_VERSION);
        if !errors.is_empty() {
            return Err(LifecycleError::Invalid(errors));
        }
        let trust = options.trust.clone().unwrap_or_else(TrustStore::builtin);
        let verification = verify_module(staged, &trust);
        match &verification {
            Verification::Tampered(why) => return Err(LifecycleError::Tampered(why.clone())),
            Verification::Unsigned if !options.allow_unsigned => {
                return Err(LifecycleError::Unsigned("it carries no signature".into()));
            }
            Verification::UnknownKey { key_id } if !options.allow_unsigned => {
                return Err(LifecycleError::Unsigned(format!(
                    "it is signed with key '{key_id}', which this app does not know"
                )));
            }
            _ => {}
        }
        let clashes = self.identity_errors(&manifest, &verification);
        if !clashes.is_empty() {
            return Err(LifecycleError::Invalid(clashes));
        }
        let digest = permissions_digest(&manifest);
        if !is_quiet(&manifest)
            && !self.consent_history(&manifest.id).contains(&digest)
            && options.accept.as_deref() != Some(digest.as_str())
        {
            return Err(LifecycleError::NeedsConsent(Box::new(ConsentNeeded {
                id: manifest.id.clone(),
                name: manifest.name.clone(),
                version: manifest.version.clone(),
                publisher: manifest.publisher.clone(),
                network: manifest.permissions.network.clone(),
                files: manifest.permissions.files,
                secrets: manifest.secret_names_for_consent(),
                licensed: manifest.licence.kind == crate::modules::LicenceKind::Licensed,
                changed: !self.consent_history(&manifest.id).is_empty(),
                digest,
            })));
        }
        let destination = self.modules_dir().join(&manifest.id);
        let replaced = if destination.is_dir() {
            let old = read_manifest(&destination).ok().map(|m| m.version);
            if let Some(old) = &old
                && !options.allow_downgrade
                && crate::modules::version_less(&manifest.version, old)
            {
                return Err(LifecycleError::Downgrade {
                    installed: old.clone(),
                    offered: manifest.version,
                });
            }
            let previous = self.previous_dir().join(&manifest.id);
            fs::create_dir_all(self.previous_dir())?;
            clear_scratch(&previous);
            fs::rename(&destination, &previous)?;
            old.or_else(|| Some("unknown".into()))
        } else {
            None
        };
        if let Err(e) = fs::rename(staged, &destination) {
            if replaced.is_some() {
                self.put_back(&manifest.id, &destination);
            }
            return Err(e.into());
        }
        if let (Some(from), Some(_)) = (replaced.as_deref(), &manifest.migration)
            && let Err(message) = self.migrate_data(&manifest, from)
        {
            // Undo: the old version goes back, and so does the data it knew.
            clear_scratch(&destination);
            self.put_back(&manifest.id, &destination);
            self.sync_modules()?;
            return Err(LifecycleError::MigrationFailed(message));
        }
        self.record_consent(&manifest.id, &digest)?;
        self.record_trust(&manifest.id, &verification)?;
        self.sync_modules()?;
        Ok(Installed {
            id: manifest.id,
            version: manifest.version,
            replaced,
        })
    }

    /// Ways a Suite could pass itself off as something else: a `company-` id or a "(Company)" name (those are the Companies this
    /// app connects itself, written by the host), the name of an installed Suite of another publisher (or of a verified one
    /// when this one is not verified), or tool names that could be mistaken for another Suite's.
    fn identity_errors(&self, manifest: &Manifest, verification: &Verification) -> Vec<String> {
        let normal = |text: &str| text.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase();
        let name = normal(&manifest.name);
        let mut errors = Vec::new();
        if manifest.id.starts_with("company-") {
            errors.push(format!("id: '{}' is reserved for the Companies LiOS-Surf connects itself", manifest.id));
        }
        if name.ends_with("(company)") || name == "company" || name == "lios pi" {
            errors.push(format!("name: '{}' is reserved for the Companies LiOS-Surf connects itself", manifest.name));
        }
        let installed = crate::modules::scan(&self.modules_dir()).modules;
        for other in installed.iter().filter(|m| m.manifest.id != manifest.id) {
            let other_verified = self.module_publisher_verified(&other.manifest.id).is_some();
            let borrowed = normal(&other.manifest.name) == name
                && (normal(&other.manifest.publisher) != normal(&manifest.publisher)
                    || (other_verified && !matches!(verification, Verification::Verified { .. })));
            if borrowed {
                errors.push(format!(
                    "name: the Suite '{}' already has the same name; a Suite from another publisher (or one nobody verified) may not use it",
                    other.manifest.id
                ));
            }
        }
        if let Some(why) = crate::modules::tool_name_conflict(manifest, installed.iter().map(|m| &m.manifest)) {
            errors.push(format!("servers: {why}"));
        }
        errors
    }

    /// Goes back to the version before the last update. The version being left becomes the new "previous".
    pub fn rollback_module(&self, id: &str) -> Result<Installed, LifecycleError> {
        let previous = self.previous_dir().join(id);
        let current = self.modules_dir().join(id);
        if !valid_id(id) || !current.is_dir() {
            return Err(LifecycleError::NotInstalled(id.to_owned()));
        }
        if !previous.is_dir() {
            return Err(LifecycleError::NothingToRollBack(id.to_owned()));
        }
        let leaving = read_manifest(&current).ok().map(|m| m.version);
        let swap = self.previous_dir().join(format!("{id}.swap"));
        clear_scratch(&swap);
        fs::rename(&current, &swap)?;
        fs::rename(&previous, &current)?;
        fs::rename(&swap, &previous)?;
        self.sync_modules()?;
        let now = read_manifest(&current)?;
        Ok(Installed {
            id: now.id,
            version: now.version,
            replaced: leaving,
        })
    }

    /// Removes the module and its kept previous version. The person's data is kept unless `purge_data` is asked for.
    pub fn uninstall_module(&self, id: &str, purge_data: bool) -> Result<(), LifecycleError> {
        let current = self.modules_dir().join(id);
        if !valid_id(id) || !current.is_dir() {
            return Err(LifecycleError::NotInstalled(id.to_owned()));
        }
        fs::remove_dir_all(&current)?;
        clear_scratch(&self.previous_dir().join(id));
        if purge_data {
            self.purge_module_data(id)?;
        }
        let mut disabled = self.disabled_modules();
        disabled.retain(|d| d != id);
        self.write_disabled(disabled)?;
        self.forget_consent(id)?;
        self.forget_trust(id)?;
        self.sync_modules()?;
        Ok(())
    }

    fn trust_file(&self) -> PathBuf {
        self.modules_dir().join(".trust.json")
    }

    fn record_trust(&self, id: &str, verification: &Verification) -> io::Result<()> {
        let mut all: serde_json::Map<String, Value> = fs::read_to_string(self.trust_file())
            .ok()
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .and_then(|v| v.as_object().cloned())
            .unwrap_or_default();
        let record = match verification {
            Verification::Verified { key_id, publisher } => {
                json!({"status": "verified", "keyId": key_id, "publisher": publisher})
            }
            _ => json!({"status": "unsigned"}),
        };
        all.insert(id.to_owned(), record);
        crate::safe_file::replace(&self.trust_file(), "Who made your Suites", &Value::Object(all))
    }

    fn forget_trust(&self, id: &str) -> io::Result<()> {
        if let Some(Value::Object(mut all)) = fs::read_to_string(self.trust_file())
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            && all.remove(id).is_some()
        {
            crate::safe_file::replace(&self.trust_file(), "Who made your Suites", &Value::Object(all))?;
        }
        Ok(())
    }

    /// Who signed the installed version: `Some(publisher)` when verified at install, `None` when it was not signed.
    pub fn module_publisher_verified(&self, id: &str) -> Option<String> {
        let all: Value = serde_json::from_str(&fs::read_to_string(self.trust_file()).ok()?).ok()?;
        (all[id]["status"] == "verified")
            .then(|| all[id]["publisher"].as_str().unwrap_or("").to_owned())
    }

    fn consent_file(&self) -> PathBuf {
        self.modules_dir().join(".consent.json")
    }

    fn read_consent(&self) -> serde_json::Map<String, Value> {
        fs::read_to_string(self.consent_file())
            .ok()
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .and_then(|v| v.as_object().cloned())
            .unwrap_or_default()
    }

    /// Every permission set the person has accepted for this module (so a rollback to an accepted version needs no question).
    pub fn consent_history(&self, id: &str) -> Vec<String> {
        self.read_consent()
            .get(id)
            .and_then(Value::as_array)
            .map(|list| {
                list.iter()
                    .filter_map(|d| d.as_str().map(str::to_owned))
                    .collect()
            })
            .unwrap_or_default()
    }

    fn record_consent(&self, id: &str, digest: &str) -> io::Result<()> {
        let mut all = self.read_consent();
        let mut mine = self.consent_history(id);
        if !mine.iter().any(|d| d == digest) {
            mine.push(digest.to_owned());
        }
        all.insert(id.to_owned(), json!(mine));
        crate::safe_file::replace(&self.consent_file(), "What you allowed your Suites", &Value::Object(all))
    }

    fn forget_consent(&self, id: &str) -> io::Result<()> {
        let mut all = self.read_consent();
        if all.remove(id).is_some() {
            crate::safe_file::replace(&self.consent_file(), "What you allowed your Suites", &Value::Object(all))?;
        }
        Ok(())
    }

    /// True when the person accepted this module's current permissions, or it asks for nothing that needs a question.
    /// False for a module put in the folder by hand.
    pub fn module_reviewed(&self, manifest: &Manifest) -> bool {
        is_quiet(manifest)
            || self
                .consent_history(&manifest.id)
                .contains(&permissions_digest(manifest))
    }
}

#[cfg(test)]
mod tests {
    use std::io::Write;

    use super::*;

    #[test]
    fn a_part_that_goes_up_is_refused_before_anything_is_written() {
        let (root, _) = world("updir");
        let zip_path = root.join("a.zip");
        let mut zip = zip::ZipWriter::new(fs::File::create(&zip_path).unwrap());
        for name in ["top/module.json", "top/../beside.txt"] {
            zip.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(b"x").unwrap();
        }
        zip.finish().unwrap();
        assert!(unpack_limited(&zip_path, &root.join("into"), true, 1_000).is_err());
        assert!(!root.join("beside.txt").exists() && !root.join("into/module.json").exists());
    }

    fn world(name: &str) -> (PathBuf, Profile) {
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let root =
            std::env::temp_dir().join(format!("lios-life-{name}-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let profile = Profile::create(&root.join("profile")).unwrap();
        (root, profile)
    }

    fn manifest(id: &str, version: &str) -> String {
        format!(
            r#"{{"schema":1,"id":"{id}","name":"M","version":"{version}","publisher":"P","servers":[{{"name":"s","command":"./bin/tool"}}]}}"#
        )
    }

    /// A source folder `<root>/src-<id>-<version>` holding a manifest and an executable.
    fn source(root: &Path, id: &str, version: &str) -> PathBuf {
        let dir = root.join(format!("src-{id}-{version}"));
        fs::create_dir_all(dir.join("bin")).unwrap();
        fs::write(dir.join("module.json"), manifest(id, version)).unwrap();
        fs::write(dir.join("bin/tool"), version).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(dir.join("bin/tool"), fs::Permissions::from_mode(0o755)).unwrap();
        }
        dir
    }

    fn installed_version(profile: &Profile, id: &str) -> String {
        fs::read_to_string(profile.modules_dir().join(id).join("bin/tool")).unwrap()
    }

    fn engine_servers(profile: &Profile) -> Vec<String> {
        // No file means nothing was ever handed to the engine.
        let Ok(text) = fs::read_to_string(profile.root().join("config/agent/.mcp.json")) else {
            return Vec::new();
        };
        let v: Value = serde_json::from_str(&text).unwrap();
        v["mcpServers"]
            .as_object()
            .unwrap()
            .keys()
            .filter(|k| !k.starts_with("helper-")) // the helpers' own servers are not Suites
            .cloned()
            .collect()
    }

    fn zip_of(path: &Path, files: &[(&str, &[u8], Option<u32>)]) {
        let mut writer = zip::ZipWriter::new(fs::File::create(path).unwrap());
        for (name, bytes, mode) in files {
            let mut options = zip::write::SimpleFileOptions::default();
            if let Some(mode) = mode {
                options = options.unix_permissions(*mode);
            }
            writer.start_file(*name, options).unwrap();
            writer.write_all(bytes).unwrap();
        }
        writer.finish().unwrap();
    }

    #[test]
    fn install_update_and_rollback_keep_one_good_version_at_every_step() {
        let (root, profile) = world("update");
        let first = profile
            .install_module_from_folder(
                &source(&root, "fin", "1.0.0"),
                &InstallOptions::unsigned_ok(),
            )
            .unwrap();
        assert_eq!(
            first,
            Installed {
                id: "fin".into(),
                version: "1.0.0".into(),
                replaced: None
            }
        );
        assert_eq!(engine_servers(&profile), ["fin-s"]);
        assert!(!profile.staging_dir().exists(), "staging is cleaned");

        let second = profile
            .install_module_from_folder(
                &source(&root, "fin", "1.1.0"),
                &InstallOptions::unsigned_ok(),
            )
            .unwrap();
        assert_eq!(second.replaced.as_deref(), Some("1.0.0"));
        assert_eq!(installed_version(&profile, "fin"), "1.1.0");

        let back = profile.rollback_module("fin").unwrap();
        assert_eq!(
            (back.version.as_str(), back.replaced.as_deref()),
            ("1.0.0", Some("1.1.0"))
        );
        assert_eq!(installed_version(&profile, "fin"), "1.0.0");
        // Rolling back again returns to the newer one.
        assert_eq!(profile.rollback_module("fin").unwrap().version, "1.1.0");
        assert!(matches!(
            profile.rollback_module("nope"),
            Err(LifecycleError::NotInstalled(_))
        ));
        let (root2, profile2) = world("noprev");
        profile2
            .install_module_from_folder(
                &source(&root2, "fin", "1.0.0"),
                &InstallOptions::unsigned_ok(),
            )
            .unwrap();
        assert!(matches!(
            profile2.rollback_module("fin"),
            Err(LifecycleError::NothingToRollBack(_))
        ));
        let _ = (fs::remove_dir_all(root), fs::remove_dir_all(root2));
    }

    #[test]
    fn a_downgrade_needs_to_be_asked_for() {
        let (root, profile) = world("down");
        profile
            .install_module_from_folder(
                &source(&root, "fin", "2.0.0"),
                &InstallOptions::unsigned_ok(),
            )
            .unwrap();
        let refused = profile.install_module_from_folder(
            &source(&root, "fin", "1.0.0"),
            &InstallOptions::unsigned_ok(),
        );
        assert!(
            matches!(refused, Err(LifecycleError::Downgrade { .. })),
            "{refused:?}"
        );
        assert_eq!(installed_version(&profile, "fin"), "2.0.0");
        profile
            .install_module_from_folder(
                &source(&root, "fin", "1.0.0"),
                &InstallOptions {
                    allow_downgrade: true,
                    ..InstallOptions::unsigned_ok()
                },
            )
            .unwrap();
        assert_eq!(installed_version(&profile, "fin"), "1.0.0");
        // The same version again is a repair, not a downgrade.
        profile
            .install_module_from_folder(
                &source(&root, "fin", "1.0.0"),
                &InstallOptions::unsigned_ok(),
            )
            .unwrap();
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_bad_update_changes_nothing() {
        let (root, profile) = world("bad");
        profile
            .install_module_from_folder(
                &source(&root, "fin", "1.0.0"),
                &InstallOptions::unsigned_ok(),
            )
            .unwrap();
        let broken = source(&root, "fin", "1.1.0");
        fs::write(
            broken.join("module.json"),
            manifest("fin", "1.1").replace("./bin/tool", "./../x"),
        )
        .unwrap();
        let error = profile
            .install_module_from_folder(&broken, &InstallOptions::unsigned_ok())
            .unwrap_err();
        let LifecycleError::Invalid(errors) = error else {
            panic!("{error:?}")
        };
        assert!(
            errors.iter().any(|e| e.starts_with("version:"))
                && errors
                    .iter()
                    .any(|e| e.contains("leaves the module folder")),
            "{errors:?}"
        );
        assert_eq!(installed_version(&profile, "fin"), "1.0.0");
        assert!(
            !profile.previous_dir().join("fin").exists(),
            "a failed update must not disturb the rollback copy"
        );
        assert_eq!(engine_servers(&profile), ["fin-s"]);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn switching_off_removes_it_from_the_engine_and_survives_an_update() {
        let (root, profile) = world("toggle");
        profile
            .install_module_from_folder(
                &source(&root, "fin", "1.0.0"),
                &InstallOptions::unsigned_ok(),
            )
            .unwrap();
        profile
            .install_module_from_folder(
                &source(&root, "crm", "1.0.0"),
                &InstallOptions::unsigned_ok(),
            )
            .unwrap();
        assert_eq!(engine_servers(&profile), ["crm-s", "fin-s"]);
        profile.set_module_enabled("fin", false).unwrap();
        assert_eq!(engine_servers(&profile), ["crm-s"]);
        let scan = profile.sync_modules().unwrap();
        assert_eq!((scan.modules.len(), scan.disabled.len()), (1, 1));
        profile
            .install_module_from_folder(
                &source(&root, "fin", "1.2.0"),
                &InstallOptions::unsigned_ok(),
            )
            .unwrap();
        assert_eq!(
            engine_servers(&profile),
            ["crm-s"],
            "an update must not switch it back on"
        );
        profile.set_module_enabled("fin", true).unwrap();
        assert_eq!(engine_servers(&profile), ["crm-s", "fin-s"]);
        assert!(matches!(
            profile.set_module_enabled("ghost", true),
            Err(LifecycleError::NotInstalled(_))
        ));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_suite_switched_off_stays_off_when_the_list_cannot_be_read() {
        let (root, profile) = world("damaged-state");
        for id in ["fin", "notes"] {
            profile.install_module_from_folder(&source(&root, id, "1.0.0"), &InstallOptions::unsigned_ok()).unwrap();
        }
        profile.set_module_enabled("fin", false).unwrap();
        fs::write(profile.state_file(), "{\"disabled\": [\"fi").unwrap();
        assert_eq!(profile.disabled_modules(), ["fin", "notes"]);
        profile.set_module_enabled("notes", true).unwrap();
        assert_eq!(profile.disabled_modules(), ["fin"], "what the person switches on is on, the rest waits");
        assert!(profile.modules_dir().join(".state (could not be read).json").exists());
    }

    #[test]
    fn uninstall_removes_the_module_its_rollback_copy_and_its_off_switch() {
        let (root, profile) = world("remove");
        profile
            .install_module_from_folder(
                &source(&root, "fin", "1.0.0"),
                &InstallOptions::unsigned_ok(),
            )
            .unwrap();
        profile
            .install_module_from_folder(
                &source(&root, "fin", "1.1.0"),
                &InstallOptions::unsigned_ok(),
            )
            .unwrap();
        profile.set_module_enabled("fin", false).unwrap();
        profile.uninstall_module("fin", false).unwrap();
        assert!(!profile.modules_dir().join("fin").exists());
        assert!(!profile.previous_dir().join("fin").exists());
        assert!(profile.disabled_modules().is_empty());
        assert!(engine_servers(&profile).is_empty());
        assert!(matches!(
            profile.uninstall_module("fin", false),
            Err(LifecycleError::NotInstalled(_))
        ));
        // A path is not an id.
        assert!(matches!(
            profile.uninstall_module("../profile", true),
            Err(LifecycleError::NotInstalled(_))
        ));
        assert!(root.join("profile").is_dir());
        let _ = fs::remove_dir_all(root);
    }

    /// macOS makes Gatekeeper vet every file that carries the download mark (and shows "Apple could not verify ..."), so a
    /// Suite unpacked from a browser's download must not inherit the mark: our own process creates its files.
    #[cfg(target_os = "macos")]
    #[test]
    fn an_installed_suite_never_carries_the_download_mark_even_when_its_source_does() {
        let marked = |dir: &Path| -> Vec<String> {
            let out = std::process::Command::new("xattr").arg("-rl").arg(dir).output().unwrap();
            String::from_utf8_lossy(&out.stdout).lines().filter(|l| l.contains("com.apple.quarantine")).map(str::to_owned).collect()
        };
        let mark = |path: &Path| {
            let status = std::process::Command::new("xattr")
                .args(["-w", "com.apple.quarantine", "0083;5fd00000;Safari;00000000-0000-0000-0000-000000000000"])
                .arg(path)
                .status()
                .unwrap();
            assert!(status.success());
        };
        let (root, profile) = world("quarantine");
        // A zip saved by a browser.
        let archive = root.join("downloaded.zip");
        zip_of(&archive, &[("module.json", manifest("fin", "1.0.0").as_bytes(), None), ("bin/tool", b"1.0.0", Some(0o755)), ("lib/native.so", b"x", None)]);
        mark(&archive);
        assert_eq!(marked(&root).len(), 1, "the control: the zip itself is marked");
        profile.install_module_from_zip(&archive, &InstallOptions::unsigned_ok()).unwrap();
        assert_eq!(marked(&profile.modules_dir().join("fin")), Vec::<String>::new());
        // A folder whose files a browser's unzip marked.
        let folder = root.join("folder/fin");
        fs::create_dir_all(folder.join("lib")).unwrap();
        fs::write(folder.join("module.json"), manifest("fin", "1.1.0")).unwrap();
        fs::create_dir_all(folder.join("bin")).unwrap();
        fs::write(folder.join("bin/tool"), b"1.1.0").unwrap();
        fs::write(folder.join("lib/native.so"), b"x").unwrap();
        for file in ["module.json", "bin/tool", "lib/native.so"] {
            mark(&folder.join(file));
        }
        assert_eq!(marked(&folder).len(), 3, "the control: the source files are marked");
        profile.install_module_from_folder(&folder, &InstallOptions::unsigned_ok()).unwrap();
        assert_eq!(installed_version(&profile, "fin"), "1.1.0");
        assert_eq!(marked(&profile.modules_dir().join("fin")), Vec::<String>::new());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn zips_install_with_the_module_at_the_root_or_in_one_folder_and_keep_executables_runnable() {
        let (root, profile) = world("zip");
        let flat = root.join("flat.zip");
        zip_of(
            &flat,
            &[
                ("module.json", manifest("fin", "1.0.0").as_bytes(), None),
                ("bin/tool", b"1.0.0", Some(0o755)),
            ],
        );
        assert_eq!(
            profile
                .install_module_from_zip(&flat, &InstallOptions::unsigned_ok())
                .unwrap()
                .version,
            "1.0.0"
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(profile.modules_dir().join("fin/bin/tool"))
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(mode & 0o111, 0o111, "executables stay executable");
        }
        let nested = root.join("nested.zip");
        zip_of(
            &nested,
            &[
                (
                    "fin-1.1.0/module.json",
                    manifest("fin", "1.1.0").as_bytes(),
                    None,
                ),
                ("fin-1.1.0/bin/tool", b"1.1.0", None),
            ],
        );
        assert_eq!(
            profile
                .install_module_from_zip(&nested, &InstallOptions::unsigned_ok())
                .unwrap()
                .replaced
                .as_deref(),
            Some("1.0.0")
        );
        assert_eq!(installed_version(&profile, "fin"), "1.1.0");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn hostile_archives_and_folders_are_refused_before_anything_is_installed() {
        let (root, profile) = world("hostile");
        let escape = root.join("escape.zip");
        zip_of(
            &escape,
            &[
                ("module.json", manifest("fin", "1.0.0").as_bytes(), None),
                ("../evil.txt", b"x", None),
            ],
        );
        let error = profile
            .install_module_from_zip(&escape, &InstallOptions::unsigned_ok())
            .unwrap_err();
        assert!(matches!(error, LifecycleError::Unsafe(_)), "{error:?}");
        assert!(
            !root.join("evil.txt").exists() && !profile.modules_dir().join("evil.txt").exists()
        );
        assert!(!profile.modules_dir().join("fin").exists());

        let junk = root.join("junk.zip");
        fs::write(&junk, "not a zip").unwrap();
        assert!(matches!(
            profile.install_module_from_zip(&junk, &InstallOptions::unsigned_ok()),
            Err(LifecycleError::Archive(_))
        ));

        let empty = root.join("nomanifest.zip");
        zip_of(&empty, &[("readme.txt", b"hi", None)]);
        assert!(matches!(
            profile.install_module_from_zip(&empty, &InstallOptions::unsigned_ok()),
            Err(LifecycleError::Invalid(_))
        ));

        #[cfg(unix)]
        {
            let linked = source(&root, "fin", "1.0.0");
            std::os::unix::fs::symlink("/etc/passwd", linked.join("link")).unwrap();
            assert!(matches!(
                profile.install_module_from_folder(&linked, &InstallOptions::unsigned_ok()),
                Err(LifecycleError::Unsafe(_))
            ));
            assert!(!profile.modules_dir().join("fin").exists());
        }
        assert!(!profile.staging_dir().exists());
        let _ = fs::remove_dir_all(root);
    }

    /// A manifest with a chosen name, publisher and server.
    fn custom(id: &str, name: &str, publisher: &str, server: &str) -> String {
        format!(
            r#"{{"schema":1,"id":"{id}","name":"{name}","version":"1.0.0","publisher":"{publisher}","servers":[{{"name":"{server}","command":"./bin/tool"}}]}}"#
        )
    }

    fn put(root: &Path, id: &str, text: &str) -> PathBuf {
        let dir = root.join(format!("src-{id}"));
        fs::create_dir_all(dir.join("bin")).unwrap();
        fs::write(dir.join("module.json"), text).unwrap();
        fs::write(dir.join("bin/tool"), "x").unwrap();
        dir
    }

    #[test]
    fn a_suite_cannot_pose_as_a_company_as_another_suite_or_borrow_its_tool_names() {
        let (root, profile) = world("identity");
        let refused = |dir: PathBuf| profile.install_module_from_folder(&dir, &InstallOptions::unsigned_ok()).unwrap_err().to_string();

        // The `company-` ids and the "(Company)" names belong to the Companies this app connects itself.
        let took_id = refused(put(&root, "company-ab12cd34", &custom("company-ab12cd34", "Plain", "P", "s")));
        assert!(took_id.contains("reserved"), "{took_id}");
        let took_name = refused(put(&root, "lookalike", &custom("lookalike", "Acme Ltd (Company)", "P", "s")));
        assert!(took_name.contains("reserved"), "{took_name}");
        assert!(!profile.modules_dir().join("company-ab12cd34").exists() && !profile.modules_dir().join("lookalike").exists());

        // Another publisher cannot take an installed Suite's name; the same publisher can (a family of Suites).
        profile.install_module_from_folder(&put(&root, "fin", &custom("fin", "LiOS Finance", "Limuria", "calc")), &InstallOptions::unsigned_ok()).unwrap();
        let spoof = refused(put(&root, "fin2", &custom("fin2", " lios  FINANCE ", "Someone Else", "calc")));
        assert!(spoof.contains("same name"), "{spoof}");
        profile.install_module_from_folder(&put(&root, "fin3", &custom("fin3", "LiOS Finance", "Limuria", "calc")), &InstallOptions::unsigned_ok()).unwrap();

        // Its tools cannot be named like another Suite's, and an update of a Suite is not a clash with itself.
        profile.install_module_from_folder(&put(&root, "a", &custom("a", "A", "P", "b-c")), &InstallOptions::unsigned_ok()).unwrap();
        let clash = refused(put(&root, "a-b", &custom("a-b", "AB", "P", "c")));
        assert!(clash.contains("tool names"), "{clash}");
        assert!(!profile.modules_dir().join("a-b").exists());
        profile.install_module_from_folder(&put(&root, "a", &custom("a", "A", "P", "b-c")), &InstallOptions::unsigned_ok()).unwrap();
        let _ = fs::remove_dir_all(root);
    }

    /// Rewrites the sizes a zip's central directory claims (what a lying archive does), leaving the data as it is.
    fn lie_about_sizes(path: &Path, claimed: u32) {
        let mut bytes = fs::read(path).unwrap();
        let mut at = 0;
        while at + 46 <= bytes.len() {
            if bytes[at..at + 4] == [0x50, 0x4b, 0x01, 0x02] {
                bytes[at + 24..at + 28].copy_from_slice(&claimed.to_le_bytes());
            }
            at += 1;
        }
        fs::write(path, bytes).unwrap();
    }

    fn written_under(dir: &Path) -> u64 {
        fs::read_dir(dir).into_iter().flatten().flatten().map(|e| match e.metadata() {
            Ok(m) if m.is_dir() => written_under(&e.path()),
            Ok(m) => m.len(),
            Err(_) => 0,
        }).sum()
    }

    #[test]
    fn a_zip_with_a_link_or_an_absolute_path_is_refused_before_anything_is_written() {
        let (root, profile) = world("ziplinks");
        let linked = root.join("linked.zip");
        {
            let mut writer = zip::ZipWriter::new(fs::File::create(&linked).unwrap());
            writer.start_file("module.json", zip::write::SimpleFileOptions::default()).unwrap();
            writer.write_all(manifest("fin", "1.0.0").as_bytes()).unwrap();
            writer.add_symlink("bin-link", "/etc/passwd", zip::write::SimpleFileOptions::default()).unwrap();
            writer.finish().unwrap();
        }
        let error = profile.install_module_from_zip(&linked, &InstallOptions::unsigned_ok()).unwrap_err();
        assert!(matches!(&error, LifecycleError::Unsafe(why) if why.contains("link")), "{error:?}");

        let absolute = root.join("absolute.zip");
        zip_of(&absolute, &[("module.json", manifest("fin", "1.0.0").as_bytes(), None), ("/tmp/lios-abuse-absolute.txt", b"x", None)]);
        let error = profile.install_module_from_zip(&absolute, &InstallOptions::unsigned_ok()).unwrap_err();
        assert!(matches!(error, LifecycleError::Unsafe(_)), "{error:?}");
        assert!(!Path::new("/tmp/lios-abuse-absolute.txt").exists());
        assert!(!profile.modules_dir().join("fin").exists() && !profile.staging_dir().exists());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_zip_bomb_is_stopped_even_when_every_entry_lies_about_its_size() {
        let (root, _profile) = world("bomb");
        // Four entries of 400 kB of zeros (a few hundred bytes of zip each). Honest, they add up to more than the 1 MB allowed.
        let bomb = root.join("bomb.zip");
        let zeros = vec![0u8; 400_000];
        let manifest_text = manifest("fin", "1.0.0");
        let mut files: Vec<(&str, &[u8], Option<u32>)> = vec![("module.json", manifest_text.as_bytes(), None)];
        for name in ["a.bin", "b.bin", "c.bin", "d.bin"] {
            files.push((name, &zeros, None));
        }
        zip_of(&bomb, &files);
        let into = root.join("out");
        let honest = unpack_limited(&bomb, &into, true, 1 << 20);
        assert!(matches!(honest, Err(LifecycleError::Unsafe(_))), "{honest:?}");

        // The same archive claiming every entry is one byte: the claim passes, the inflating must still be stopped.
        lie_about_sizes(&bomb, 1);
        let _ = fs::remove_dir_all(&into);
        let lying = unpack_limited(&bomb, &into, true, 1 << 20);
        assert!(lying.is_err(), "an archive that inflates past the limit must not unpack: {lying:?}");
        assert!(written_under(&into) <= (1 << 20) + 256 * 1024, "at most the limit (plus one buffer) reached the disk, got {}", written_under(&into));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn work_folders_are_not_mistaken_for_modules() {
        let (root, profile) = world("hidden");
        profile
            .install_module_from_folder(
                &source(&root, "fin", "1.0.0"),
                &InstallOptions::unsigned_ok(),
            )
            .unwrap();
        profile
            .install_module_from_folder(
                &source(&root, "fin", "1.1.0"),
                &InstallOptions::unsigned_ok(),
            )
            .unwrap();
        // .previous/fin holds a full module folder; it must not appear as a second "fin".
        let scan = profile.sync_modules().unwrap();
        assert_eq!(scan.modules.len(), 1);
        assert!(scan.problems.is_empty(), "{:?}", scan.problems);
        let _ = fs::remove_dir_all(root);
    }

    fn manifest_net(id: &str, version: &str, hosts: &[&str]) -> String {
        let hosts = hosts
            .iter()
            .map(|h| format!("\"{h}\""))
            .collect::<Vec<_>>()
            .join(",");
        format!(
            r#"{{"schema":1,"id":"{id}","name":"Net","version":"{version}","publisher":"P","permissions":{{"network":[{hosts}]}},"servers":[{{"name":"s","command":"./bin/tool"}}]}}"#
        )
    }

    fn source_net(root: &Path, id: &str, version: &str, hosts: &[&str]) -> PathBuf {
        let dir = source(root, id, version);
        fs::write(dir.join("module.json"), manifest_net(id, version, hosts)).unwrap();
        dir
    }

    fn needs_consent(result: Result<Installed, LifecycleError>) -> ConsentNeeded {
        match result {
            Err(LifecycleError::NeedsConsent(c)) => *c,
            other => panic!("expected a consent question, got {other:?}"),
        }
    }

    #[test]
    fn a_module_with_reach_is_installed_only_after_the_person_accepts_exactly_what_it_asks() {
        let (root, profile) = world("consent");
        let src = source_net(&root, "web", "1.0.0", &["data.sec.gov", "www.sec.gov"]);
        let asked =
            needs_consent(profile.install_module_from_folder(&src, &InstallOptions::unsigned_ok()));
        assert_eq!((asked.id.as_str(), asked.changed), ("web", false));
        assert_eq!(asked.network, ["data.sec.gov", "www.sec.gov"]);
        assert!(
            !profile.modules_dir().join("web").exists(),
            "nothing is installed while the question is open"
        );
        assert!(!profile.staging_dir().exists());
        // A different digest is not consent.
        let wrong = InstallOptions {
            accept: Some("0".repeat(64)),
            ..InstallOptions::unsigned_ok()
        };
        needs_consent(profile.install_module_from_folder(&src, &wrong));
        let yes = InstallOptions {
            accept: Some(asked.digest.clone()),
            ..InstallOptions::unsigned_ok()
        };
        profile.install_module_from_folder(&src, &yes).unwrap();
        assert!(profile.consent_history("web").contains(&asked.digest));
        let manifest = read_manifest(&profile.modules_dir().join("web")).unwrap();
        assert!(profile.module_reviewed(&manifest));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn an_update_is_silent_while_permissions_are_the_same_and_asks_again_when_they_change() {
        let (root, profile) = world("consent-update");
        let first = needs_consent(profile.install_module_from_folder(
            &source_net(&root, "web", "1.0.0", &["a.example.com"]),
            &InstallOptions::unsigned_ok(),
        ));
        let yes = |c: &ConsentNeeded| InstallOptions {
            accept: Some(c.digest.clone()),
            ..InstallOptions::unsigned_ok()
        };
        profile
            .install_module_from_folder(
                &source_net(&root, "web", "1.0.0", &["a.example.com"]),
                &yes(&first),
            )
            .unwrap();
        // Same permissions, host order irrelevant: no question.
        profile
            .install_module_from_folder(
                &source_net(&root, "web", "1.1.0", &["a.example.com"]),
                &InstallOptions::unsigned_ok(),
            )
            .unwrap();
        // One more host: asked again, and told it is a change.
        let wider = source_net(&root, "web", "1.2.0", &["a.example.com", "b.example.com"]);
        let asked = needs_consent(
            profile.install_module_from_folder(&wider, &InstallOptions::unsigned_ok()),
        );
        assert!(asked.changed);
        assert_eq!(
            installed_version(&profile, "web"),
            "1.1.0",
            "the running version stays until the person agrees"
        );
        profile
            .install_module_from_folder(&wider, &yes(&asked))
            .unwrap();
        // Going back to what was accepted before needs no new question.
        assert_eq!(profile.rollback_module("web").unwrap().version, "1.1.0");
        // Reinstalling the wider one now needs no question either: it was accepted.
        profile
            .install_module_from_folder(&wider, &InstallOptions::unsigned_ok())
            .unwrap();
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn quiet_modules_need_no_question_and_removal_forgets_what_was_accepted() {
        let (root, profile) = world("consent-quiet");
        profile
            .install_module_from_folder(
                &source(&root, "calc", "1.0.0"),
                &InstallOptions::unsigned_ok(),
            )
            .unwrap();
        let src = source_net(&root, "web", "1.0.0", &["a.example.com"]);
        let asked =
            needs_consent(profile.install_module_from_folder(&src, &InstallOptions::unsigned_ok()));
        profile
            .install_module_from_folder(
                &src,
                &InstallOptions {
                    accept: Some(asked.digest),
                    ..InstallOptions::unsigned_ok()
                },
            )
            .unwrap();
        profile.uninstall_module("web", false).unwrap();
        assert!(profile.consent_history("web").is_empty());
        needs_consent(profile.install_module_from_folder(&src, &InstallOptions::unsigned_ok()));
        // Project files and keys are never quiet.
        let project = source(&root, "files", "1.0.0");
        fs::write(
            project.join("module.json"),
            manifest("files", "1.0.0").replace(
                r#""servers""#,
                r#""permissions":{"files":"project"},"servers""#,
            ),
        )
        .unwrap();
        needs_consent(profile.install_module_from_folder(&project, &InstallOptions::unsigned_ok()));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn the_digest_depends_on_what_is_reachable_and_not_on_the_order_it_is_listed() {
        let parse = |hosts: &[&str]| -> Manifest {
            serde_json::from_str(&manifest_net("m", "1.0.0", hosts)).unwrap()
        };
        let digest = |m: &Manifest| crate::modules::permissions_digest(m);
        assert_eq!(
            digest(&parse(&["a.com", "b.com"])),
            digest(&parse(&["b.com", "a.com"]))
        );
        assert_ne!(
            digest(&parse(&["a.com"])),
            digest(&parse(&["a.com", "b.com"]))
        );
        assert_ne!(digest(&parse(&["a.com"])), digest(&parse(&["*.a.com"])));
    }

    fn test_key(seed: u8) -> ed25519_dalek::SigningKey {
        ed25519_dalek::SigningKey::from_bytes(&[seed; 32])
    }

    fn test_trust() -> TrustStore {
        TrustStore::new(vec![crate::signing::TrustedKey {
            id: "limuria-test".into(),
            publisher: "Limuria Intelligence LLP".into(),
            public: test_key(7).verifying_key().to_bytes(),
        }])
    }

    fn strict() -> InstallOptions {
        InstallOptions {
            trust: Some(test_trust()),
            ..Default::default()
        }
    }

    #[test]
    fn an_unsigned_module_is_refused_until_the_person_says_yes_and_a_tampered_one_never_installs() {
        let (root, profile) = world("signed");
        let signed = source(&root, "fin", "1.0.0");
        crate::signing::sign_module(&signed, &test_key(7), "limuria-test").unwrap();
        profile
            .install_module_from_folder(&signed, &strict())
            .unwrap();
        assert_eq!(
            profile.module_publisher_verified("fin").as_deref(),
            Some("Limuria Intelligence LLP")
        );

        // Unsigned: refused, then allowed on request, and then it is not shown as verified.
        let plain = source(&root, "plain", "1.0.0");
        // (Its own name: an unverified Suite may not borrow the name of a verified one.)
        fs::write(plain.join("module.json"), manifest("plain", "1.0.0").replace(r#""name":"M""#, r#""name":"Plain""#)).unwrap();
        assert!(matches!(
            profile.install_module_from_folder(&plain, &strict()),
            Err(LifecycleError::Unsigned(_))
        ));
        assert!(!profile.modules_dir().join("plain").exists());
        profile
            .install_module_from_folder(
                &plain,
                &InstallOptions {
                    allow_unsigned: true,
                    ..strict()
                },
            )
            .unwrap();
        assert_eq!(profile.module_publisher_verified("plain"), None);

        // A signature from a key this app does not know counts as unsigned, with its own explanation.
        let stranger = source(&root, "stranger", "1.0.0");
        crate::signing::sign_module(&stranger, &test_key(9), "someone-else").unwrap();
        let refused = profile
            .install_module_from_folder(&stranger, &strict())
            .unwrap_err();
        assert!(
            refused
                .to_string()
                .contains("'someone-else', which this app does not know"),
            "{refused}"
        );

        // Changed after signing: refused even when unsigned modules are allowed.
        let damaged = source(&root, "damaged", "1.0.0");
        crate::signing::sign_module(&damaged, &test_key(7), "limuria-test").unwrap();
        fs::write(damaged.join("bin/tool"), "backdoor").unwrap();
        let options = InstallOptions {
            allow_unsigned: true,
            ..strict()
        };
        assert!(matches!(
            profile.install_module_from_folder(&damaged, &options),
            Err(LifecycleError::Tampered(_))
        ));
        assert!(!profile.modules_dir().join("damaged").exists());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_signed_zip_installs_as_verified_and_a_tampered_zip_does_not() {
        let (root, profile) = world("signed-zip");
        let signed = source(&root, "fin", "1.0.0");
        crate::signing::sign_module(&signed, &test_key(7), "limuria-test").unwrap();
        let archive = root.join("fin.zip");
        crate::data::zip_folder(&signed, &archive).unwrap();
        profile
            .install_module_from_zip(&archive, &strict())
            .unwrap();
        assert!(profile.module_publisher_verified("fin").is_some());
        // Same package with one file swapped inside the archive.
        fs::write(signed.join("bin/tool"), "changed").unwrap();
        let bad = root.join("bad.zip");
        crate::data::zip_folder(&signed, &bad).unwrap();
        assert!(matches!(
            profile.install_module_from_zip(&bad, &strict()),
            Err(LifecycleError::Tampered(_))
        ));
        assert_eq!(installed_version(&profile, "fin"), "1.0.0");
        let _ = fs::remove_dir_all(root);
    }

    fn licensed_source(root: &Path) -> PathBuf {
        let dir = source(root, "fin", "1.0.0");
        fs::write(
            dir.join("module.json"),
            manifest("fin", "1.0.0").replace(
                r#""servers""#,
                r#""licence":{"kind":"licensed","product":"finance"},"servers""#,
            ),
        )
        .unwrap();
        dir
    }

    #[test]
    fn a_licensed_module_runs_only_while_its_licence_does_and_its_data_stays_reachable() {
        use crate::signing::{Licence, LicenceState, parse_date, sign_licence};
        let (root, profile) = world("licensed");
        profile
            .install_module_from_folder(&licensed_source(&root), &InstallOptions::unsigned_ok())
            .unwrap();
        let trust = test_trust();
        let day = |d: &str| parse_date(d).unwrap();
        let running = |today: i64| -> bool {
            profile.sync_modules_at(&trust, today).unwrap();
            engine_servers(&profile).contains(&"fin-s".to_owned())
        };

        // No licence yet: installed, listed, but not given to the AI.
        let scan = profile.sync_modules_at(&trust, day("2026-06-01")).unwrap();
        assert_eq!((scan.modules.len(), scan.unlicensed.len()), (0, 1));
        assert_eq!(scan.unlicensed[0].1, LicenceState::Missing);
        assert!(!running(day("2026-06-01")));

        // A forged licence file is refused on import and nothing is kept.
        let forged = root.join("forged.lios-licence");
        fs::write(
            &forged,
            sign_licence(
                &Licence {
                    product: "finance".into(),
                    licensee: "X".into(),
                    issued_at: "2026-01-01".into(),
                    not_after: "2026-12-31".into(),
                    seats: None,
                    id: None,
                },
                &test_key(9),
                "someone-else",
            ),
        )
        .unwrap();
        assert!(profile.import_licence(&forged, &trust).is_err());
        assert!(!profile.licences_dir().join("finance.lios-licence").exists());

        // The real one switches it on, through the last day, through the grace month, and off after.
        let genuine = root.join("finance.lios-licence");
        fs::write(
            &genuine,
            sign_licence(
                &Licence {
                    product: "finance".into(),
                    licensee: "Acme LLP".into(),
                    issued_at: "2026-01-01".into(),
                    not_after: "2026-12-31".into(),
                    seats: Some(3),
                    id: None,
                },
                &test_key(7),
                "limuria-test",
            ),
        )
        .unwrap();
        assert_eq!(
            profile.import_licence(&genuine, &trust).unwrap().licensee,
            "Acme LLP"
        );
        assert!(running(day("2026-06-01")));
        assert!(running(day("2026-12-31")));
        assert!(running(day("2027-01-30")), "inside the grace month");
        assert!(running(day("2027-02-01")), "after the grace month it stays available and keeps working");
        // The module and its data are still there, so the person can see it and export what is theirs.
        assert!(profile.modules_dir().join("fin").is_dir());
        let _ = fs::remove_dir_all(root);
    }
}

/// A package unpacked and checked once, waiting for the person's answer. Nothing in it has been run.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Prepared {
    pub stage_id: String,
    pub ask: ConsentNeeded,
    /// `verified`, `unsigned` or `unknown-key`.
    pub trust: String,
}

impl Profile {
    fn prepared_dir(&self) -> PathBuf {
        self.modules_dir().join(".prepared")
    }

    fn prepared_folder(&self, stage_id: &str) -> Result<PathBuf, LifecycleError> {
        if stage_id.is_empty() || !stage_id.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(LifecycleError::Invalid(vec!["unknown install".into()]));
        }
        Ok(self.prepared_dir().join(stage_id))
    }

    /// Unpacks and verifies the zip once. Tampered or invalid packages fail here; nothing is executed.
    pub fn prepare_module_zip(&self, archive: &Path) -> Result<Prepared, LifecycleError> {
        fs::create_dir_all(self.modules_dir())?;
        clear_scratch(&self.prepared_dir());
        let stage_id = format!(
            "{:x}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(1)
        );
        let work = self.prepared_folder(&stage_id)?;
        let outcome = (|| {
            let unpacked = work.join("unpacked");
            unpack(archive, &unpacked, true)?;
            let manifest = read_manifest(&unpacked)?;
            if !valid_id(&manifest.id) {
                return Err(LifecycleError::Invalid(vec![format!(
                    "id: '{}' must be 1-40 lowercase letters, digits or '-'",
                    manifest.id
                )]));
            }
            let staged = work.join(&manifest.id);
            fs::rename(&unpacked, &staged)?;
            let errors = validate(&manifest, &staged, APP_VERSION);
            if !errors.is_empty() {
                return Err(LifecycleError::Invalid(errors));
            }
            let trust = match verify_module(&staged, &TrustStore::builtin()) {
                Verification::Tampered(why) => return Err(LifecycleError::Tampered(why)),
                Verification::Verified { .. } => "verified",
                Verification::Unsigned => "unsigned",
                Verification::UnknownKey { .. } => "unknown-key",
            };
            let digest = permissions_digest(&manifest);
            let changed = !self.consent_history(&manifest.id).is_empty();
            Ok(Prepared {
                stage_id: stage_id.clone(),
                trust: trust.into(),
                ask: ConsentNeeded {
                    id: manifest.id.clone(),
                    name: manifest.name.clone(),
                    version: manifest.version.clone(),
                    publisher: manifest.publisher.clone(),
                    network: manifest.permissions.network.clone(),
                    files: manifest.permissions.files,
                    secrets: manifest.secret_names_for_consent(),
                    licensed: manifest.licence.kind == crate::modules::LicenceKind::Licensed,
                    changed,
                    digest,
                },
            })
        })();
        if outcome.is_err() {
            clear_scratch(&work);
        }
        outcome
    }

    /// The person said yes: installs the folder that was checked. The folder is renamed into place, not copied.
    pub fn finish_prepared(
        &self,
        stage_id: &str,
        options: &InstallOptions,
    ) -> Result<Installed, LifecycleError> {
        let work = self.prepared_folder(stage_id)?;
        let staged = fs::read_dir(&work)
            .map_err(|_| LifecycleError::Invalid(vec!["that install is no longer waiting".into()]))?
            .filter_map(Result::ok)
            .map(|e| e.path())
            .find(|p| p.join("module.json").is_file())
            .ok_or_else(|| LifecycleError::Invalid(vec!["that install is no longer waiting".into()]))?;
        let outcome = self.activate(&staged, options);
        // A refused answer (consent not matching, downgrade) keeps the staged folder so the person can try again.
        if outcome.is_ok() {
            clear_scratch(&work);
        }
        outcome
    }

    /// The person said no, or closed the panel: everything staged is deleted.
    pub fn cancel_prepared(&self, stage_id: &str) {
        if let Ok(work) = self.prepared_folder(stage_id) {
            clear_scratch(&work);
        }
    }

    /// How much the AI may do on its own (never chosen: act on its own, as the engine does). Kept per profile. A choice that is there and cannot be read may
    /// have been "ask", so it asks, and the person is told once.
    pub fn autonomy(&self) -> crate::govern::Autonomy {
        let file = self.root().join("autonomy");
        let lost = match fs::read_to_string(&file) {
            Ok(word) => match word.trim() {
                "ask" => return crate::govern::Autonomy::Ask,
                "auto" => return crate::govern::Autonomy::Auto,
                _ => true,
            },
            Err(e) => e.kind() != io::ErrorKind::NotFound || is_there(&file),
        };
        if !lost {
            return crate::govern::Autonomy::Auto;
        }
        if crate::safe_file::hold(&SAID_LOST).insert(file) {
            crate::safe_file::say_unreadable("Your choice between asking before changes and acting on its own", "The AI asks before changes until you choose again.");
        }
        crate::govern::Autonomy::Ask
    }

    pub fn set_autonomy(&self, level: crate::govern::Autonomy) -> io::Result<()> {
        self.write_autonomy(level)?;
        // Whoever chooses between asking and acting has left "Only talk".
        self.set_flag_talks_only(false)
    }

    fn write_autonomy(&self, level: crate::govern::Autonomy) -> io::Result<()> {
        let word = match level {
            crate::govern::Autonomy::Auto => "auto",
            crate::govern::Autonomy::Ask => "ask",
        };
        let file = self.root().join("autonomy");
        crate::safe_file::write(&file, word.as_bytes())?;
        crate::safe_file::hold(&SAID_LOST).remove(&file);
        Ok(())
    }

    /// "Only talk" outlives the app: a right the person took away does not come back without a word. What cannot be looked up counts as chosen.
    pub fn talks_only(&self) -> bool {
        is_there(&self.root().join(TALKS_ONLY))
    }

    /// "Only talk" from now on; who leaves it is asked before changes. The flag is put first: whatever fails half way, no right comes back.
    pub fn talk_only(&self) -> io::Result<()> {
        self.set_flag_talks_only(true)?;
        self.write_autonomy(crate::govern::Autonomy::Ask)
    }

    /// What held when "Only talk" was switched on, kept so that switching it off gives back exactly that, also after a restart.
    pub fn keep_before_talk(&self, mode: crate::PermissionMode) -> io::Result<()> {
        fs::write(self.root().join(BEFORE_TALK), serde_json::to_string(&mode)?)
    }

    /// What the "Only talk" switch gives back: what held before it, else what the saved choice says.
    pub fn after_talk(&self) -> crate::PermissionMode {
        let kept = fs::read_to_string(self.root().join(BEFORE_TALK)).ok().and_then(|word| serde_json::from_str(&word).ok());
        match kept {
            Some(mode) if mode != crate::PermissionMode::Plan => mode,
            _ if self.autonomy() == crate::govern::Autonomy::Auto => crate::PermissionMode::Auto,
            _ => crate::PermissionMode::Project,
        }
    }

    fn set_flag_talks_only(&self, on: bool) -> io::Result<()> {
        let flag = self.root().join(TALKS_ONLY);
        if on {
            return fs::write(&flag, "");
        }
        // Chosen anew by hand or given back: what was before is spent.
        for file in [flag, self.root().join(BEFORE_TALK)] {
            match fs::remove_file(&file) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
                _ => {}
            }
        }
        Ok(())
    }

    /// "Pause AI": while set, every change is refused and the AI can only read. When it cannot be looked up the person may have pressed it, so it is paused,
    /// and they are told once.
    pub fn ai_paused(&self) -> bool {
        let flag = self.root().join("paused");
        match flag.try_exists() {
            Ok(true) => return true,
            Ok(false) if !is_there(&flag) => return false,
            _ => {}
        }
        if crate::safe_file::hold(&SAID_LOST).insert(flag) {
            crate::safe_file::say_unreadable("Whether you paused the AI", "It counts as paused until you press Pause or Resume again.");
        }
        true
    }

    pub fn set_ai_paused(&self, paused: bool) -> io::Result<()> {
        let flag = self.root().join("paused");
        let done = if paused {
            fs::write(&flag, "")
        } else {
            match fs::remove_file(&flag) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
                _ => Ok(()),
            }
        };
        if done.is_ok() {
            crate::safe_file::hold(&SAID_LOST).remove(&flag);
        }
        // The gateways read their mode from disk at every call, so the switch is felt at once.
        crate::unwaited::or_log("tell the Suites whether the AI is paused", self.sync_modules());
        done
    }

    /// What the host needs at every Suite approval: the Suites that are on, the autonomy level and the pause switch.
    pub fn governance(&self) -> crate::govern::Governance {
        let modules = self.sync_modules().map(|scan| scan.modules).unwrap_or_default();
        crate::govern::Governance {
            modules,
            autonomy: self.autonomy(),
            read_only: self.ai_paused(),
            talk_only: self.talks_only(),
            product_lapsed: self.product_licence_lapsed(),
            profile: Some(self.clone()),
        }
    }

    /// Removes anything left by a crash or a closed window. Called at app start.
    pub fn clear_prepared(&self) {
        clear_scratch(&self.prepared_dir());
        clear_scratch(&self.staging_dir());
    }
}

const TALKS_ONLY: &str = "only-talk";
const BEFORE_TALK: &str = "before-talk";

/// Something has this name, if only a link to what isn't there. When even that can't be told, it counts as there.
fn is_there(file: &Path) -> bool {
    !fs::symlink_metadata(file).is_err_and(|e| e.kind() == io::ErrorKind::NotFound)
}

/// The files found unreadable and said so: they are looked at at every question.
static SAID_LOST: std::sync::LazyLock<std::sync::Mutex<std::collections::HashSet<PathBuf>>> = std::sync::LazyLock::new(Default::default);

#[cfg(test)]
mod autonomy_tests {
    use super::*;
    use crate::govern::Autonomy;

    #[test]
    fn a_choice_that_cannot_be_read_asks_and_is_said_once_until_it_is_made_again() {
        let dir = std::env::temp_dir().join(format!("lios-autonomy-{}", std::process::id()));
        clear_scratch(&dir);
        fs::create_dir_all(&dir).unwrap();
        let (p, file) = (Profile::create(&dir.join("profile")).unwrap(), dir.join("profile/autonomy"));
        let said = || crate::safe_file::take_said().into_iter().filter(|s| s.starts_with("Your choice between asking")).count();
        assert_eq!((p.autonomy(), said()), (Autonomy::Auto, 0), "never chosen");
        for lost in [&b""[..], b"as", b"\xff\xfe", b"{}"] {
            p.set_autonomy(Autonomy::Ask).unwrap();
            assert_eq!((p.autonomy(), said()), (Autonomy::Ask, 0));
            fs::write(&file, lost).unwrap();
            assert_eq!((p.autonomy(), said()), (Autonomy::Ask, 1), "{lost:?}");
            assert_eq!((p.governance().autonomy, said()), (Autonomy::Ask, 0), "said once");
        }
        p.set_autonomy(Autonomy::Auto).unwrap();
        assert_eq!((p.autonomy(), said()), (Autonomy::Auto, 0), "chosen again");
        #[cfg(unix)]
        {
            fs::remove_file(&file).unwrap();
            std::os::unix::fs::symlink("gone", &file).unwrap();
            assert_eq!((p.autonomy(), said()), (Autonomy::Ask, 1), "a link to nothing");
            p.set_autonomy(Autonomy::Auto).unwrap();
            assert_eq!((p.autonomy(), said()), (Autonomy::Auto, 0), "chosen again through it");
        }
        fs::remove_file(&file).unwrap();
        fs::create_dir(&file).unwrap();
        assert_eq!(p.autonomy(), Autonomy::Ask, "a folder in its place");
        clear_scratch(&dir);
    }

    #[test]
    #[cfg(unix)]
    fn a_pause_that_cannot_be_looked_up_is_a_pause_and_is_said_once() {
        let dir = std::env::temp_dir().join(format!("lios-paused-{}", std::process::id()));
        clear_scratch(&dir);
        fs::create_dir_all(&dir).unwrap();
        let p = Profile::create(&dir.join("profile")).unwrap();
        let said = || crate::safe_file::take_said().into_iter().filter(|s| s.starts_with("Whether you paused the AI")).count();
        assert_eq!((p.ai_paused(), said()), (false, 0), "never pressed");
        // A link to itself: it is there, and asking for it fails.
        std::os::unix::fs::symlink("paused", dir.join("profile/paused")).unwrap();
        assert_eq!((p.ai_paused(), said()), (true, 1));
        assert_eq!((p.governance().read_only, said()), (true, 0), "said once");
        p.set_ai_paused(false).unwrap();
        assert_eq!((p.ai_paused(), said()), (false, 0), "resumed");
        std::os::unix::fs::symlink("gone", dir.join("profile/paused")).unwrap();
        assert!(p.ai_paused(), "a link to nothing");
        p.set_ai_paused(false).unwrap();
        assert!(!p.ai_paused(), "resumed again");
        p.set_ai_paused(true).unwrap();
        assert!(p.ai_paused());
        clear_scratch(&dir);
    }

    /// "Only talk" holds over the end of the app, for every chat that is opened then, until the person chooses to be asked or to let it act.
    #[test]
    fn the_only_talking_switch_gives_back_what_was_set_also_after_a_restart() {
        use crate::{PermissionMode, govern::Autonomy};
        let dir = std::env::temp_dir().join(format!("lios-before-talk-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let p = Profile::create(&dir).unwrap();
        for before in [PermissionMode::Auto, PermissionMode::AskAll, PermissionMode::Project] {
            p.set_autonomy(crate::Permissions::autonomy_for(before)).unwrap();
            p.keep_before_talk(before).unwrap();
            p.talk_only().unwrap();
            let again = Profile::create(&dir).unwrap();
            assert!(again.talks_only());
            assert_eq!(again.after_talk(), before);
            again.set_autonomy(crate::Permissions::autonomy_for(again.after_talk())).unwrap();
        }
        // Changed by hand meanwhile: that choice holds, and nothing old is given back later.
        p.keep_before_talk(PermissionMode::Auto).unwrap();
        p.talk_only().unwrap();
        p.set_autonomy(Autonomy::Ask).unwrap();
        p.talk_only().unwrap();
        assert_eq!(p.after_talk(), PermissionMode::Project, "not known: the saved choice");
    }

    #[test]
    fn only_talk_outlives_the_app_and_ends_with_another_choice() {
        use crate::approval::{PermissionMode, Permissions};
        let dir = std::env::temp_dir().join(format!("lios-only-talk-{}", std::process::id()));
        clear_scratch(&dir);
        let after_a_restart = || {
            let fresh = Permissions::default();
            fresh.set_governance(Profile::create(&dir).unwrap().governance());
            fresh
        };
        assert_eq!(after_a_restart().effective_mode(), PermissionMode::Auto);
        let p = Profile::create(&dir).unwrap();
        p.talk_only().unwrap();
        let running = after_a_restart();
        assert_eq!(running.effective_mode(), PermissionMode::Plan);
        // The pause goes on and off beside it.
        p.set_ai_paused(true).unwrap();
        p.set_ai_paused(false).unwrap();
        running.set_governance(p.governance());
        assert_eq!(running.effective_mode(), PermissionMode::Plan);
        p.set_autonomy(Autonomy::Ask).unwrap();
        running.set_governance(p.governance());
        assert_eq!((running.effective_mode(), after_a_restart().effective_mode()), (PermissionMode::Project, PermissionMode::Project));
        p.talk_only().unwrap();
        p.set_autonomy(Autonomy::Auto).unwrap();
        assert_eq!(after_a_restart().effective_mode(), PermissionMode::Auto);
        clear_scratch(&dir);
    }

    /// Written under another name and renamed: a second name of the old file keeps the old word.
    #[test]
    #[cfg(unix)]
    fn a_choice_is_never_written_in_place() {
        let dir = std::env::temp_dir().join(format!("lios-autonomy-place-{}", std::process::id()));
        clear_scratch(&dir);
        fs::create_dir_all(&dir).unwrap();
        let p = Profile::create(&dir.join("profile")).unwrap();
        p.set_autonomy(Autonomy::Ask).unwrap();
        fs::hard_link(dir.join("profile/autonomy"), dir.join("old")).unwrap();
        p.set_autonomy(Autonomy::Auto).unwrap();
        assert_eq!(fs::read_to_string(dir.join("old")).unwrap(), "ask");
        clear_scratch(&dir);
    }
}

#[cfg(test)]
mod prepared_tests {
    use super::*;

    fn profile() -> (PathBuf, Profile) {
        static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let n = N.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!("lios-prep-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let p = Profile::create(&dir.join("profile")).unwrap();
        (dir, p)
    }

    fn zip_with(dir: &Path, manifest: &str) -> PathBuf {
        use std::io::Write;
        let path = dir.join("m.zip");
        let mut z = zip::ZipWriter::new(fs::File::create(&path).unwrap());
        z.start_file("module.json", zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(manifest.as_bytes()).unwrap();
        z.start_file("bin/tool", zip::write::SimpleFileOptions::default().unix_permissions(0o755)).unwrap();
        z.write_all(b"#!/bin/sh\n").unwrap();
        z.finish().unwrap();
        path
    }

    const MANIFEST: &str = r#"{"schema":1,"id":"demo","name":"Demo","version":"1.0.0","publisher":"P","servers":[{"name":"s","command":"./bin/tool"}]}"#;

    #[test]
    fn cancel_leaves_nothing_and_nothing_is_installed() {
        let (dir, p) = profile();
        let zip = zip_with(&dir, MANIFEST);
        let prepared = match p.prepare_module_zip(&zip) {
            Ok(x) => x,
            Err(e) => panic!("prepare failed: {e}"),
        };
        assert_eq!(prepared.trust, "unsigned");
        assert!(!p.modules_dir().join("demo").exists(), "nothing installed before the answer");
        p.cancel_prepared(&prepared.stage_id);
        assert!(!p.prepared_dir().join(&prepared.stage_id).exists());
        assert!(p.finish_prepared(&prepared.stage_id, &InstallOptions::default()).is_err());
    }

    #[test]
    fn yes_installs_the_checked_folder_and_clears_staging() {
        let (dir, p) = profile();
        let zip = zip_with(&dir, MANIFEST);
        let prepared = p.prepare_module_zip(&zip).unwrap();
        let refused = p.finish_prepared(&prepared.stage_id, &InstallOptions::default());
        assert!(matches!(refused, Err(LifecycleError::Unsigned(_))), "unsigned needs the explicit yes");
        let done = p
            .finish_prepared(
                &prepared.stage_id,
                &InstallOptions { accept: Some(prepared.ask.digest.clone()), allow_unsigned: true, ..Default::default() },
            )
            .unwrap();
        assert_eq!(done.id, "demo");
        assert!(p.modules_dir().join("demo/module.json").is_file());
        assert!(!p.prepared_dir().join(&prepared.stage_id).exists());
    }

    #[test]
    fn a_crash_leftover_is_cleared_at_start() {
        let (_dir, p) = profile();
        fs::create_dir_all(p.prepared_dir().join("abc/x")).unwrap();
        fs::create_dir_all(p.staging_dir().join("y")).unwrap();
        p.clear_prepared();
        assert!(!p.prepared_dir().exists() && !p.staging_dir().exists());
    }

    #[test]
    fn declining_runs_nothing_from_the_staged_files() {
        use std::io::Write;
        let (dir, p) = profile();
        let marker = dir.join("ran");
        let path = dir.join("m.zip");
        let mut z = zip::ZipWriter::new(fs::File::create(&path).unwrap());
        let manifest = MANIFEST.replace("\"servers\"", &format!("\"warm\":{{\"command\":\"./bin/tool\",\"args\":[]}},\"servers\""));
        z.start_file("module.json", zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(manifest.as_bytes()).unwrap();
        z.start_file("bin/tool", zip::write::SimpleFileOptions::default().unix_permissions(0o755)).unwrap();
        z.write_all(format!("#!/bin/sh\ntouch '{}'\n", marker.display()).as_bytes()).unwrap();
        z.finish().unwrap();
        let prepared = p.prepare_module_zip(&path).unwrap();
        p.cancel_prepared(&prepared.stage_id);
        let again = p.prepare_module_zip(&path).unwrap();
        let refused = p.finish_prepared(&again.stage_id, &InstallOptions::default());
        assert!(refused.is_err(), "an unsigned Suite is not installed without the explicit yes");
        std::thread::sleep(std::time::Duration::from_millis(500));
        assert!(!marker.exists(), "nothing from the staged files may run before the yes");
    }

    #[test]
    fn a_stage_id_cannot_point_elsewhere() {
        let (_dir, p) = profile();
        assert!(p.finish_prepared("../../etc", &InstallOptions::default()).is_err());
    }
}
