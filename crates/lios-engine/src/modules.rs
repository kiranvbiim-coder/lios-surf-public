//! Modules: folders of tools the app hands to its engine. A module is a folder under `<app data>/modules/<id>/` with a
//! `module.json` manifest naming the tool servers (MCP over stdio) it ships. The host turns the installed modules into the
//! engine's own MCP configuration (`config/agent/.mcp.json`) every time an engine starts, so the AI sees the module's
//! tools as ordinary tools. `mcp.json` (the person's own servers, added from the chat or terminal) is never touched.

use std::{
    collections::BTreeSet,
    fs, io,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

use crate::profile::Profile;

/// The file the host owns. The engine reads it next to the person's own `mcp.json`.
const HOST_FILE: &str = ".mcp.json";

/// The app version modules are checked against (`minAppVersion`).
pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

/// The manifest format this host reads.
pub const SCHEMA_VERSION: u32 = 1;

/// A Suite's own first-run preparation, run after install (for example loading its compiled parts once so the computer vets them before the first question).
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Warm {
    /// Like a server command. Each worker gets two extra arguments: its index and the number of workers.
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: std::collections::BTreeMap<String, String>,
    /// How many run side by side (1-6).
    #[serde(default = "one")]
    pub workers: u8,
}

fn one() -> u8 {
    1
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Server {
    /// Short name, unique inside the module (`calc`, `data`).
    pub name: String,
    /// An executable on PATH (`python3`) or a path inside the module folder (`./bin/tool`).
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: std::collections::BTreeMap<String, String>,
}

/// What a module may reach. Declared here, shown to the person at install, and enforced by the host as it grows
/// (network and secrets are declarations today; file scope is the folder the module is given).
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Permissions {
    /// Hosts the module talks to (`data.sec.gov`, `*.example.com`). Empty: no network.
    #[serde(default)]
    pub network: Vec<String>,
    #[serde(default)]
    pub files: FileAccess,
    /// Names of secrets the module asks for (API keys). Empty: none.
    #[serde(default)]
    pub secrets: Vec<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum FileAccess {
    /// Only its own module folder.
    #[default]
    None,
    /// Its own data folder (`<app data>/module-data/<id>`).
    ModuleData,
    /// The open project folder as well.
    Project,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum LicenceKind {
    /// Included with the app.
    #[default]
    Free,
    /// Needs a licence file for `product` (checked offline).
    Licensed,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Licence {
    #[serde(default)]
    pub kind: LicenceKind,
    /// The product name in the licence file; required when `kind` is `licensed`.
    pub product: Option<String>,
}

/// A program run once when an update replaces an older version, before the new version goes live. It receives
/// `LIOS_FROM_VERSION` and `LIOS_TO_VERSION` and the module's data folder; if it fails the update is undone and the data
/// is restored from the backup taken just before.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Migration {
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: std::collections::BTreeMap<String, String>,
    /// Seconds allowed (default 120, at most 600).
    pub timeout_seconds: Option<u64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Manifest {
    /// Always 1 for this format.
    pub schema: u32,
    pub id: String,
    pub name: String,
    /// `major.minor.patch`, optionally `-pre`.
    pub version: String,
    #[serde(default)]
    pub description: String,
    pub publisher: String,
    /// The oldest app that can run this module.
    pub min_app_version: Option<String>,
    #[serde(default)]
    pub permissions: Permissions,
    #[serde(default)]
    pub licence: Licence,
    pub migration: Option<Migration>,
    pub servers: Vec<Server>,
    /// Optional first-run preparation, run after the person said yes (never before).
    #[serde(default)]
    pub warm: Option<Warm>,
    /// How the window words each tool's work and result, keyed by the tool's own name (`calc_bond_price`): a title in
    /// plain language and the few numbers worth showing first. Optional; a tool without an entry gets a generic line.
    #[serde(default)]
    pub display: std::collections::BTreeMap<String, ToolDisplay>,
    /// Contract v2: what each tool does to the person's things (read or write, how far it reaches, how it is confirmed and undone).
    #[serde(default)]
    pub tools: std::collections::BTreeMap<String, ToolContract>,
    /// Example requests for the whole Suite (the empty-state suggestions).
    #[serde(default)]
    pub examples: Vec<String>,
    /// Capabilities this Suite is the one provider of (`finance.calc`). Two enabled Suites never provide the same one: the
    /// first keeps it and the second is not loaded, with a plain sentence saying why.
    #[serde(default)]
    pub provides: Vec<String>,
    /// The Suite's own screens and what each lets a person do. Every action names the tool the AI would use for the same
    /// thing, or says in plain words why only a person may do it, so a screen can never be a second, unguarded way to change things.
    #[serde(default)]
    pub screens: Vec<Screen>,
    /// Keys the Suite needs the person to give it (an API key). Each is saved only in the computer's password store, and the Suite's
    /// server gets it as the environment variable named by `id`, at start. Never in the AI's view, a file or a log.
    #[serde(default)]
    pub secrets: Vec<SecretDecl>,
    /// The Suite is an app of its own (an open-source web app used as it is): how to start it and what the layer closes.
    #[serde(default)]
    pub app: Option<crate::suite_app::AppSpec>,
}

/// One key a Suite asks for: shown on the Suites screen as `label` with `help` under it.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct SecretDecl {
    /// The environment variable the Suite's server reads it from: capitals, digits and `_` (`NOTES_API_KEY`).
    pub id: String,
    /// What a person calls it: "Notes service key".
    pub label: String,
    /// Where to find it, in a sentence: "Copy it from your Notes account under Developer settings."
    #[serde(default)]
    pub help: String,
    /// Without it the Suite is not started and says "Needs a key" (default). `false`: the Suite works without it.
    #[serde(default = "yes")]
    pub required: bool,
    /// Words the person ticks before the key is taken ("My plan is a paid one"): the source's terms hang on it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agree: Option<String>,
}

fn yes() -> bool {
    true
}

impl Manifest {
    /// What the install question lists under "keys": the older plain names plus the label of each declared key.
    pub fn secret_names_for_consent(&self) -> Vec<String> {
        let mut names = self.permissions.secrets.clone();
        names.extend(self.secrets.iter().map(|s| s.label.clone()));
        names
    }

    /// The declared keys that must be saved before the Suite may start.
    pub fn required_secrets(&self) -> impl Iterator<Item = &SecretDecl> {
        self.secrets.iter().filter(|s| s.required)
    }
}

/// One screen of a Suite and the things it lets a person do.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Screen {
    /// Short name, unique inside the Suite.
    pub id: String,
    /// What the person calls the screen: "Invoices".
    #[serde(default)]
    pub title: String,
    /// What the screen lets a person do.
    #[serde(default)]
    pub actions: Vec<ScreenAction>,
    /// A page the host shows beside the chat for this screen (a tab in the right pane). It runs in a sandbox with no network and
    /// no access to the app: the only thing it can do is ask the host to call one of this screen's actions' tools, through
    /// the same checks, cards and audit as the AI.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub panel: Option<Panel>,
}

/// Where a screen's page is inside the Suite's folder.
#[derive(Debug, Clone, PartialEq, Eq, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Panel {
    /// The page, relative to the Suite's folder and inside a sub-folder of it (`panel/index.html`). Only that sub-folder is ever shown.
    pub entry: String,
}

/// One thing a Suite's screen lets a person do: exactly one of `tool` or `human_only`.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ScreenAction {
    /// Short name, unique inside the Suite.
    pub id: String,
    /// What the person sees on the button: "New invoice".
    pub title: String,
    /// The tool (a key of `tools`) that does the same thing for the AI; the screen goes through it.
    pub tool: Option<String>,
    /// Why no tool may do this: "Only the client can accept a quote."
    pub human_only: Option<String>,
}

/// The contract generation a manifest is written in: 1 declares nothing about its tools (every tool is treated as a change that
/// reaches outside), 2 has a `tools` block. Both are read by this host.
pub fn contract_version(manifest: &Manifest) -> u32 {
    if manifest.tools.is_empty() { 1 } else { 2 }
}

/// A capability name: `noun.what`, lowercase parts joined by dots (`finance.calc`).
pub(crate) fn valid_capability(value: &str) -> bool {
    value.len() <= 60
        && value.contains('.')
        && value.split('.').all(valid_name)
}

/// What a tool does to the person's things. A tool with no entry, or a missing mark, is treated as the strictest case.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ToolContract {
    /// `read` or `write`. Missing = write.
    pub access: Option<Access>,
    /// `local`, `network` or `outside-world`. Missing = outside-world.
    pub reach: Option<Reach>,
    /// The card text for a change, filled from the arguments: "Create invoice for {client.label}, {amount}".
    pub confirm: Option<String>,
    /// Shown while it runs: "Working out the bond price".
    pub doing: Option<String>,
    /// Shown after it ran: "Worked out the bond price".
    pub done: Option<String>,
    /// Example requests a person could type, shown as suggestions.
    #[serde(default)]
    pub examples: Vec<String>,
    /// The ways a person asks for what this tool does, in their own words ("DCF, discounted cash flow, enterprise value"). The host
    /// tells the AI `Use <Suite> for: ...` from these lines of every enabled Suite (`suite_hints`). One short phrase, plain words.
    pub when: Option<String>,
    /// What a write changes: `["invoice"]`.
    #[serde(default)]
    pub affects: Vec<String>,
    /// How to take a write back: a tool, a version restore, or `none`. Required on every write tool.
    pub undo: Option<Undo>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Access {
    Read,
    Write,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Reach {
    Local,
    Network,
    OutsideWorld,
}

/// `"none"`, `{"restore":"version"}` or `{"tool":"void_invoice","args":{...},"until":"..."}`.
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(untagged)]
pub enum Undo {
    Word(UndoWord),
    Restore { restore: String },
    Tool {
        tool: String,
        #[serde(default)]
        args: serde_json::Value,
        until: Option<String>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum UndoWord {
    None,
}

impl ToolContract {
    pub fn is_read(&self) -> bool {
        self.access == Some(Access::Read)
    }
    pub fn reach(&self) -> Reach {
        self.reach.unwrap_or(Reach::OutsideWorld)
    }
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ToolDisplay {
    /// What the tool does, as a noun phrase: "Bond price".
    pub title: Option<String>,
    /// Result fields shown first, in this order. Everything else goes under "More detail".
    #[serde(default)]
    pub headline: Vec<Headline>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Headline {
    /// The result field's name.
    pub field: String,
    /// What a person calls it: "Price".
    pub label: String,
    /// Shown after the number: "% of face value", "years".
    pub unit: Option<String>,
    /// Digits after the decimal point (default 2).
    pub decimals: Option<u8>,
}

#[derive(Debug, Clone)]
pub struct Module {
    pub manifest: Manifest,
    pub dir: PathBuf,
}

#[derive(Debug, Clone)]
pub struct Problem {
    pub folder: PathBuf,
    /// Every error found, each starting with where it is (`servers[1].name: ...`).
    pub errors: Vec<String>,
}

impl Problem {
    pub fn message(&self) -> String {
        self.errors.join("; ")
    }
}

#[derive(Debug, Default)]
pub struct Scan {
    /// Valid and switched on: what the engine is given.
    pub modules: Vec<Module>,
    /// Valid but switched off.
    pub disabled: Vec<Module>,
    /// Valid but not allowed to run: the licence is missing, invalid or ended past its grace period.
    pub unlicensed: Vec<(Module, crate::signing::LicenceState)>,
    /// Valid and switched on, but a key it needs is not saved yet: not started, and the screen says "Needs a key". Each comes with the
    /// keys that are missing.
    pub needs_keys: Vec<(Module, Vec<SecretDecl>)>,
    /// Folders that could not be used, with the reasons. A broken module never stops the app or the other modules.
    pub problems: Vec<Problem>,
}

pub(crate) fn valid_name(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 40
        && value
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && !value.starts_with('-')
}

/// `major.minor.patch` with an optional `-prerelease`; the parts that compare are the three numbers.
fn parse_version(value: &str) -> Option<(u64, u64, u64)> {
    let core = value
        .split_once('-')
        .map_or(value, |(core, pre)| if pre.is_empty() { "" } else { core });
    let mut parts = core.split('.');
    let mut next = || -> Option<u64> {
        let part = parts.next()?;
        if part.is_empty() || (part.len() > 1 && part.starts_with('0')) {
            return None;
        }
        part.parse().ok()
    };
    let version = (next()?, next()?, next()?);
    parts.next().is_none().then_some(version)
}

/// True when `a` is an older version than `b`; versions that do not parse are never "older".
pub(crate) fn version_less(a: &str, b: &str) -> bool {
    matches!((parse_version(a), parse_version(b)), (Some(a), Some(b)) if a < b)
}

fn valid_host(value: &str) -> bool {
    let host = value.strip_prefix("*.").unwrap_or(value);
    !host.is_empty()
        && host.len() <= 253
        && host.contains('.')
        && host
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
        && !host.starts_with(['.', '-'])
        && !host.ends_with(['.', '-'])
}

fn valid_secret(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 80
        && value
            .bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
}

/// Names a key may not take: the server's own basics, and anything the app sets itself.
fn reserved_secret(name: &str) -> bool {
    reserved_env(name)
        || name.starts_with("LIOS_")
        || name.starts_with("DYLD_")
        || name.starts_with("LD_")
        || name.starts_with("LC_")
        || matches!(name, "PATH" | "HOME" | "USER" | "SHELL" | "LANG" | "TMPDIR" | "TEMP" | "TMP" | "SYSTEMROOT" | "SYSTEMDRIVE" | "WINDIR" | "COMSPEC" | "PATHEXT")
}

/// Problems with the declared keys (`secrets[i].field: ...`).
fn secret_errors(manifest: &Manifest) -> Vec<String> {
    let mut errors = Vec::new();
    if manifest.secrets.len() > 10 {
        errors.push("secrets: a Suite may ask for at most 10 keys".into());
    }
    let mut seen = BTreeSet::new();
    for (i, secret) in manifest.secrets.iter().enumerate() {
        if !valid_secret(&secret.id) {
            errors.push(format!(
                "secrets[{i}].id: '{}' must be capitals, digits and '_' (for example NOTES_API_KEY)",
                secret.id
            ));
        } else if reserved_secret(&secret.id) {
            errors.push(format!("secrets[{i}].id: '{}' is a name the app uses itself; choose another", secret.id));
        } else if !seen.insert(&secret.id) {
            errors.push(format!("secrets[{i}].id: '{}' is listed twice", secret.id));
        } else if manifest.servers.iter().any(|s| s.env.contains_key(&secret.id)) {
            errors.push(format!(
                "secrets[{i}].id: '{}' is also set in a server's env; a key is saved by the person, so it cannot have a value here",
                secret.id
            ));
        }
        if secret.label.trim().is_empty() || secret.label.chars().count() > 80 || secret.label.chars().any(char::is_control) {
            errors.push(format!("secrets[{i}].label: say in 1-80 characters what a person calls this key (Notes service key)"));
        }
        if secret.agree.as_ref().is_some_and(|a| a.trim().is_empty() || a.chars().count() > 200 || a.chars().any(char::is_control)) {
            errors.push(format!("secrets[{i}].agree: 1-200 characters on one line"));
        }
        if secret.help.chars().count() > 300 || secret.help.chars().any(|c| c.is_control()) {
            errors.push(format!("secrets[{i}].help: at most 300 characters on one line"));
        }
    }
    errors
}

/// Every problem with the manifest, not just the first, each with its place in the file.
pub fn validate(manifest: &Manifest, folder: &Path, app_version: &str) -> Vec<String> {
    let mut errors = Vec::new();
    if manifest.schema != SCHEMA_VERSION {
        errors.push(format!(
            "schema: this app reads format {SCHEMA_VERSION}, the module uses {}",
            manifest.schema
        ));
    }
    if !valid_name(&manifest.id) {
        errors.push(format!(
            "id: '{}' must be 1-40 lowercase letters, digits or '-'",
            manifest.id
        ));
    } else if folder.file_name().and_then(|n| n.to_str()) != Some(manifest.id.as_str()) {
        errors.push(format!("id: the folder must be named '{}'", manifest.id));
    }
    if manifest.name.trim().is_empty() {
        errors.push("name: must not be empty".into());
    }
    if manifest.publisher.trim().is_empty() {
        errors.push("publisher: must not be empty".into());
    }
    if parse_version(&manifest.version).is_none() {
        errors.push(format!(
            "version: '{}' must look like 1.2.3 or 1.2.3-beta",
            manifest.version
        ));
    }
    if let Some(minimum) = &manifest.min_app_version {
        match (parse_version(minimum), parse_version(app_version)) {
            (None, _) => errors.push(format!("minAppVersion: '{minimum}' must look like 1.2.3")),
            (Some(need), Some(have)) if need > have => errors.push(format!(
                "minAppVersion: needs app {minimum} or newer, this is {app_version}"
            )),
            _ => {}
        }
    }
    for (i, host) in manifest.permissions.network.iter().enumerate() {
        if !valid_host(host) {
            errors.push(format!(
                "permissions.network[{i}]: '{host}' must be a host name such as data.sec.gov or *.example.com (no scheme, port or path)"
            ));
        }
    }
    for (i, secret) in manifest.permissions.secrets.iter().enumerate() {
        if !valid_secret(secret) {
            errors.push(format!(
                "permissions.secrets[{i}]: '{secret}' must be capitals, digits and '_' (for example FMP_API_KEY)"
            ));
        }
    }
    if manifest.licence.kind == LicenceKind::Licensed
        && !manifest.licence.product.as_deref().is_some_and(valid_name)
    {
        errors.push("licence.product: a licensed module must name its product".into());
    }
    errors.extend(secret_errors(manifest));
    errors.extend(manifest.app.iter().flat_map(crate::suite_app::problems));
    errors.extend(crate::capabilities::declaration_errors(manifest));
    errors.extend(crate::suite_hints::problems(manifest).into_iter().map(|e| format!("hints: {e}")));
    if manifest.servers.is_empty() {
        errors.push("servers: a module needs at least one server".into());
    }
    let mut seen = BTreeSet::new();
    for (i, server) in manifest.servers.iter().enumerate() {
        if !valid_name(&server.name) {
            errors.push(format!(
                "servers[{i}].name: '{}' must be 1-40 lowercase letters, digits or '-'",
                server.name
            ));
        } else if !seen.insert(&server.name) {
            errors.push(format!(
                "servers[{i}].name: '{}' is listed twice",
                server.name
            ));
        }
        if server.command.trim().is_empty() {
            errors.push(format!("servers[{i}].command: must not be empty"));
        }
        for (what, part) in std::iter::once(("command".to_owned(), &server.command)).chain(
            server
                .args
                .iter()
                .enumerate()
                .map(|(n, a)| (format!("args[{n}]"), a)),
        ) {
            if inside_module(part) && Path::new(part).components().any(|c| c.as_os_str() == "..") {
                errors.push(format!(
                    "servers[{i}].{what}: '{part}' leaves the module folder"
                ));
            }
        }
    }
    for (i, server) in manifest.servers.iter().enumerate() {
        for key in server.env.keys() {
            if reserved_env(key) {
                errors.push(format!(
                    "servers[{i}].env.{key}: names starting with LIOS_MODULE_ or LIOS_FROM_/LIOS_TO_ are set by the app"
                ));
            }
        }
    }
    if let Some(migration) = &manifest.migration {
        if migration.command.trim().is_empty() {
            errors.push("migration.command: must not be empty".into());
        }
        if migration.timeout_seconds.is_some_and(|t| t == 0 || t > 600) {
            errors.push("migration.timeoutSeconds: must be 1 to 600".into());
        }
        for key in migration.env.keys().filter(|k| reserved_env(k)) {
            errors.push(format!("migration.env.{key}: this name is set by the app"));
        }
        for (what, part) in std::iter::once(("command".to_owned(), &migration.command)).chain(
            migration
                .args
                .iter()
                .enumerate()
                .map(|(n, a)| (format!("args[{n}]"), a)),
        ) {
            if inside_module(part) && Path::new(part).components().any(|c| c.as_os_str() == "..") {
                errors.push(format!(
                    "migration.{what}: '{part}' leaves the module folder"
                ));
            }
        }
    }
    errors
}

/// The outcome of one contract rule for one Suite.
#[derive(Debug, Clone)]
pub struct RuleResult {
    /// Short stable name of the rule (`undo`), the same as its worked example in `templates/contract/`.
    pub id: &'static str,
    /// The rule in a sentence.
    pub says: &'static str,
    /// What breaks it, each naming the tool or field. Any entry means the Suite does not conform.
    pub failures: Vec<String>,
    /// Worth fixing, does not stop a Suite.
    pub warnings: Vec<String>,
}

impl RuleResult {
    pub fn passed(&self) -> bool {
        self.failures.is_empty()
    }
}

/// The contract rules, in the order they are reported. Every rule has a worked example in `templates/contract/<id>.json`.
pub const RULES: &[(&str, &str)] = &[
    ("manifest", "module.json is a valid manifest of format 1"),
    ("version", "the version looks like 1.2.3 (or 1.2.3-beta)"),
    ("tools", "the Suite declares a tools block (contract v2), one entry per tool or a prefix* / * entry"),
    ("marks", "every tool says whether it reads or changes things"),
    ("undo", "every tool that changes things says how to take it back, or \"none\""),
    ("undo-target", "an undo that runs a tool names a tool the Suite declares, and that tool changes things"),
    ("confirm", "a confirm text has well-formed {slots} and no slot that is filled without data"),
    ("words", "every named tool has plain words for the window: a title (display) or a doing line; a change must have a title"),
    ("hints", "a tool's `when` line is one short phrase in plain words, and one Suite's lines stay under 1,500 letters in all"),
    ("provides", "capabilities are written noun.what and listed once"),
    ("screens", "every action on a screen names a declared tool, or says in plain words why only a person may do it"),
    ("secrets", "each key a Suite asks for has an id (CAPITALS_AND_UNDERSCORES), a plain label, and is listed once"),
];

fn rule(id: &'static str) -> RuleResult {
    let says = RULES.iter().find(|(n, _)| *n == id).map_or("", |(_, s)| *s);
    RuleResult { id, says, failures: Vec::new(), warnings: Vec::new() }
}

/// Whether `{` and `}` pair up in a card text.
fn braces_balanced(text: &str) -> bool {
    let mut open = false;
    for c in text.chars() {
        match (c, open) {
            ('{', false) => open = true,
            ('}', true) => open = false,
            ('{', true) | ('}', false) => return false,
            _ => {}
        }
    }
    !open
}

fn at<'a>(results: &'a mut [RuleResult], id: &str) -> &'a mut RuleResult {
    results.iter_mut().find(|r| r.id == id).expect("a known rule")
}

/// The contract rules checked against a manifest that was already read, without starting any server (`lios-sign conform`; the
/// live part is `lios-sign check`). Manifest errors from [`validate`] are sorted into the rule they belong to.
pub fn conformance(manifest: &Manifest, folder: &Path) -> Vec<RuleResult> {
    let mut results: Vec<RuleResult> = RULES.iter().map(|(id, _)| rule(id)).collect();
    for error in validate(manifest, folder, APP_VERSION) {
        let target = if error.starts_with("version") {
            "version"
        } else if error.starts_with("provides") {
            "provides"
        } else if error.starts_with("hints") {
            "hints"
        } else if error.starts_with("screens") {
            "screens"
        } else if error.starts_with("secrets") {
            "secrets"
        } else {
            "manifest"
        };
        at(&mut results, target).failures.push(error);
    }
    if manifest.tools.is_empty() {
        at(&mut results, "tools").failures.push(
            "tools: nothing is declared, so every tool is treated as a change that reaches outside your computer; add a tools block (\"*\": {\"access\": \"read\", \"reach\": \"local\"} if that is true)".into(),
        );
    }
    let module = Module { manifest: manifest.clone(), dir: folder.to_path_buf() };
    for (tool, c) in &manifest.tools {
        if c.access.is_none() {
            at(&mut results, "marks").failures.push(format!("'{tool}' does not say whether it reads or changes (it will be treated as a change)"));
        }
        if c.access == Some(Access::Write) {
            match &c.undo {
                None => at(&mut results, "undo").failures.push(format!(
                    "'{tool}' changes things but does not say how to undo it (use \"undo\": \"none\" if it cannot be undone)"
                )),
                Some(Undo::Tool { tool: back, .. }) => {
                    let declared = crate::govern::contract_for(&module, back);
                    let named = manifest.tools.contains_key(back)
                        || manifest.tools.keys().any(|k| k.strip_suffix('*').is_some_and(|p| back.starts_with(p)));
                    if !named {
                        at(&mut results, "undo-target").failures.push(format!("'{tool}' undoes with '{back}', which the Suite does not declare in tools"));
                    } else if declared.access != Some(Access::Write) {
                        at(&mut results, "undo-target").failures.push(format!("'{tool}' undoes with '{back}', which is not marked as a change"));
                    }
                }
                Some(_) => {}
            }
            if c.reach.is_none() {
                at(&mut results, "marks").warnings.push(format!("'{tool}' changes things but does not say how far it reaches (treated as outside your computer)"));
            }
        }
        if let Some(template) = &c.confirm {
            if !braces_balanced(template) {
                at(&mut results, "confirm").failures.push(format!("'{tool}' has a confirm text with unbalanced braces: {template}"));
            } else if template.contains('{') && crate::govern::render(template, &Value::Null).is_some() {
                at(&mut results, "confirm").failures.push(format!("'{tool}' has a confirm text with a slot that renders without data"));
            }
        }
        if !tool.contains('*') {
            let titled = manifest.display.get(tool).and_then(|d| d.title.as_deref()).is_some_and(|t| !t.trim().is_empty());
            let doing = c.doing.as_deref().is_some_and(|t| !t.trim().is_empty());
            if !titled && !doing {
                let text = format!("'{tool}' has no title or doing line for the window");
                if c.access == Some(Access::Write) {
                    at(&mut results, "words").failures.push(text);
                } else {
                    at(&mut results, "words").warnings.push(text);
                }
            } else if c.access == Some(Access::Write) && !titled {
                at(&mut results, "words").failures.push(format!("'{tool}' changes things but has no title in display (the card would show its tool name)"));
            }
        }
    }
    for name in manifest.display.keys() {
        if !manifest.tools.is_empty() && !manifest.tools.contains_key(name) {
            at(&mut results, "words").warnings.push(format!("display names '{name}', which is not in tools"));
        }
    }
    results
}

/// [`conformance`] for a module folder on disk. A folder whose `module.json` cannot be read or parsed fails the `manifest` rule alone.
pub fn conform_folder(folder: &Path) -> Vec<RuleResult> {
    let broken = |why: String| {
        let mut results: Vec<RuleResult> = RULES.iter().map(|(id, _)| rule(id)).collect();
        results[0].failures.push(why);
        results
    };
    let text = match fs::read_to_string(folder.join("module.json")) {
        Ok(t) => t,
        Err(e) => return broken(format!("module.json cannot be read: {e}")),
    };
    match serde_json::from_str::<Manifest>(&text) {
        Ok(manifest) => conformance(&manifest, folder),
        Err(e) => broken(format!("module.json is not valid: {e}")),
    }
}

/// What the person agrees to when they accept a module: a fingerprint of everything it may reach. It changes when any
/// permission changes, so an update that asks for more is asked about again.
pub fn permissions_digest(manifest: &Manifest) -> String {
    let mut network = manifest.permissions.network.clone();
    network.sort();
    // Declared keys count too, by their ids; a manifest with none digests exactly as before.
    let mut secrets = manifest.permissions.secrets.clone();
    secrets.extend(manifest.secrets.iter().map(|s| s.id.clone()));
    secrets.sort();
    secrets.dedup();
    let canonical = format!(
        "net={}|files={:?}|secrets={}|licence={:?}",
        network.join(","),
        manifest.permissions.files,
        secrets.join(","),
        manifest.licence.kind
    );
    Sha256::digest(canonical.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// A module that asks for nothing worth a question (no network, no keys, no project files) is accepted without one.
pub fn is_quiet(manifest: &Manifest) -> bool {
    manifest.permissions.network.is_empty()
        && manifest.permissions.secrets.is_empty()
        && manifest.secrets.is_empty()
        && manifest.permissions.files != FileAccess::Project
}

/// Environment names the app sets itself; a manifest may not set them.
fn reserved_env(name: &str) -> bool {
    name.starts_with("LIOS_MODULE_")
        || name.starts_with("LIOS_FROM_")
        || name.starts_with("LIOS_TO_")
}

/// A value that names a file in the module folder: it starts with `./`.
fn inside_module(value: &str) -> bool {
    value.starts_with("./") || value.starts_with(".\\")
}

pub(crate) fn resolve(value: &str, dir: &Path) -> String {
    if inside_module(value) {
        dir.join(&value[2..]).to_string_lossy().into_owned()
    } else {
        value.to_owned()
    }
}

/// Reads one module folder: `module.json` parsed and validated.
pub fn load_folder(folder: &Path) -> Result<Module, Problem> {
    let problem = |errors: Vec<String>| Problem {
        folder: folder.to_path_buf(),
        errors,
    };
    let text = fs::read_to_string(folder.join("module.json"))
        .map_err(|e| problem(vec![format!("module.json cannot be read: {e}")]))?;
    let manifest: Manifest = serde_json::from_str(&text)
        .map_err(|e| problem(vec![format!("module.json is not valid: {e}")]))?;
    let errors = validate(&manifest, folder, APP_VERSION);
    if errors.is_empty() {
        Ok(Module {
            manifest,
            dir: folder.to_path_buf(),
        })
    } else {
        Err(problem(errors))
    }
}

/// Whether `candidate`'s tools could be mistaken for a tool of one of `others` (another Suite). The engine names a tool
/// `mcp__<id>_<server>_<tool>` with hyphens as underscores, so Suite `a` / server `b-c` and Suite `a-b` / server `c` share a
/// prefix, and Suite `a` / server `b` / tool `c_x` is named like Suite `a-b` / server `c` / tool `x`. A call would then run
/// under the other Suite's contract (a write treated as a read), and the engine's server key `<id>-<server>` would be taken twice.
/// Returns the sentence naming the Suite it clashes with.
pub fn tool_name_conflict<'a>(
    candidate: &Manifest,
    others: impl IntoIterator<Item = &'a Manifest>,
) -> Option<String> {
    let mine: Vec<String> = candidate.servers.iter().map(|s| tool_prefix(&candidate.id, &s.name)).collect();
    others
        .into_iter()
        .filter(|other| other.id != candidate.id)
        .find(|other| {
            other
                .servers
                .iter()
                .map(|s| tool_prefix(&other.id, &s.name))
                .any(|theirs| mine.iter().any(|ours| ours.starts_with(&theirs) || theirs.starts_with(ours)))
        })
        .map(|other| {
            format!(
                "its tool names would be mistaken for those of the Suite '{}' (it must not load next to it)",
                other.id
            )
        })
}

/// Reads every module folder under `modules_dir`. A missing folder means no modules.
pub fn scan(modules_dir: &Path) -> Scan {
    let mut result = Scan::default();
    let Ok(entries) = fs::read_dir(modules_dir) else {
        return result;
    };
    let mut folders: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| {
            p.is_dir()
                && !p
                    .file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.starts_with('.'))
        })
        .collect();
    folders.sort();
    for folder in folders {
        match load_folder(&folder) {
            Ok(module) => match tool_name_conflict(&module.manifest, result.modules.iter().map(|m| &m.manifest)) {
                None => result.modules.push(module),
                Some(why) => result.problems.push(Problem { folder, errors: vec![why] }),
            },
            Err(problem) => result.problems.push(problem),
        }
    }
    result
}

/// What every program of a module is told: where its own folder is, and (only if it declared file access beyond its
/// own folder) the data folder that survives updates.
pub(crate) fn module_env(module: &Module, data_dir: &Path) -> Vec<(String, String)> {
    let mut env = vec![
        ("LIOS_MODULE_ID".to_owned(), module.manifest.id.clone()),
        (
            "LIOS_MODULE_VERSION".to_owned(),
            module.manifest.version.clone(),
        ),
        (
            "LIOS_MODULE_DIR".to_owned(),
            module.dir.to_string_lossy().into_owned(),
        ),
    ];
    if module.manifest.permissions.files != FileAccess::None {
        env.push((
            "LIOS_MODULE_DATA".to_owned(),
            data_dir.to_string_lossy().into_owned(),
        ));
    }
    env
}

/// Where the gateway program is: `LIOS_GATEWAY`, else next to the running program (or one folder up, for test builds).
pub fn gateway_path() -> Option<PathBuf> {
    sibling_program("lios-gateway", "gateway", "LIOS_GATEWAY")
}

fn sibling_program(base: &str, folder: &str, variable: &str) -> Option<PathBuf> {
    let name = &format!("{base}{}", if cfg!(windows) { ".exe" } else { "" });
    if let Some(p) = std::env::var_os(variable).map(PathBuf::from)
        && p.is_file()
    {
        return Some(p);
    }
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    let mut candidates = vec![
        dir.join(folder).join(name),                       // Windows: next to the program
        dir.join("../Resources").join(folder).join(name),  // macOS: inside the app bundle
        dir.join(name),                                    // development: next to the program
    ];
    if let Some(up) = dir.parent() {
        candidates.push(up.join(name)); // test programs live one folder below the build output
    }
    // Linux packages: /usr/lib/<product name>/gateway/
    if let Ok(libs) = fs::read_dir(dir.join("../lib")) {
        candidates.extend(libs.flatten().map(|e| e.path().join(folder).join(name)));
    }
    candidates.into_iter().find(|p| p.is_file())
}

/// Release builds never start a Suite server outside the gateway: that is where read-only, Pause AI, limits and the audit
/// line live. With no gateway, no Suite is loaded and each says why.
fn withhold_without_gateway(scan: &mut Scan, have_gateway: bool, required: bool) {
    if have_gateway || !required {
        return;
    }
    for module in std::mem::take(&mut scan.modules) {
        scan.problems.push(Problem {
            folder: module.dir,
            errors: vec!["The app's safety layer is missing, so this Suite was not started. Reinstall LiOS-Surf.".into()],
        });
    }
}

/// The engine's MCP configuration for these modules: server `<module>-<server>` for each. With a gateway, every server is
/// started through it (`state_root/<module>` holds its mode, logs and audit); without one the server is started directly.
fn config_for(modules: &[Module], data_root: &Path, gateway: Option<(&Path, &Path)>) -> Value {
    let mut servers = Map::new();
    for module in modules {
        for server in &module.manifest.servers {
            let command = resolve(&server.command, &module.dir);
            let args: Vec<String> = server.args.iter().map(|a| resolve(a, &module.dir)).collect();
            let mut env: Map<String, Value> = server
                .env
                .iter()
                .map(|(k, v)| (k.clone(), Value::String(resolve(v, &module.dir))))
                .collect();
            for (k, v) in module_env(module, &data_root.join(&module.manifest.id)) {
                env.insert(k, Value::String(v));
            }
            let mut passed: Vec<&str> = server.env.keys().map(String::as_str).collect();
            let command = match crate::suite_app::runtime() {
                Some(engine) if server.command == crate::suite_app::RUNTIME_COMMAND => {
                    env.insert("BUN_BE_BUN".into(), Value::String("1".into()));
                    passed.push("BUN_BE_BUN");
                    engine.to_string_lossy().into_owned()
                }
                _ => command,
            };
            let name = format!("{}-{}", module.manifest.id, server.name);
            let mut entry = match gateway {
                None => json!({"type": "stdio", "command": command, "args": args}),
                Some((program, state_root)) => {
                    let reads: Vec<&str> = module
                        .manifest
                        .tools
                        .iter()
                        .filter(|(_, t)| t.access == Some(Access::Read))
                        .map(|(n, _)| n.as_str())
                        .collect();
                    let mut a: Vec<String> = vec![
                        "--server".into(), name.clone(),
                        "--state".into(), state_root.join(&module.manifest.id).to_string_lossy().into_owned(),
                        "--reads".into(), reads.join(","),
                    ];
                    for key in passed {
                        a.push("--env".into());
                        a.push(key.to_owned());
                    }
                    // Keys the person saved for this Suite: only their names go on the command line; the gateway reads the values
                    // from the computer's password store itself.
                    if !module.manifest.secrets.is_empty() {
                        a.push("--suite".into());
                        a.push(module.manifest.id.clone());
                        for secret in &module.manifest.secrets {
                            a.push(if secret.required { "--secret-required" } else { "--secret" }.into());
                            a.push(secret.id.clone());
                        }
                        if crate::secrets::dev_store_selected() {
                            a.push("--secrets-from".into());
                            a.push("dev-env".into());
                        }
                    }
                    a.push("--".into());
                    a.push(command);
                    a.extend(args);
                    json!({"type": "stdio", "command": program.to_string_lossy(), "args": a})
                }
            };
            entry["env"] = Value::Object(env.clone());
            servers.insert(name.clone(), entry);
        }
    }
    json!({ "mcpServers": servers })
}

impl Profile {
    /// Where each Suite's gateway keeps its mode, logs and audit: `<app data>/gateway/<id>/`.
    pub fn gateway_state_root(&self) -> PathBuf {
        self.root().parent().unwrap_or(self.root()).join("gateway")
    }

    /// Where one Suite's gateway keeps its mode, logs, audit and the list of key names that are saved.
    pub fn suite_state_dir(&self, id: &str) -> PathBuf {
        self.gateway_state_root().join(id)
    }

    /// The keys a Suite needs that are not saved yet (names come from the list the Suites screen keeps; the gateway checks the real
    /// store again when the server starts).
    pub fn missing_secrets(&self, manifest: &Manifest) -> Vec<SecretDecl> {
        let saved = crate::secrets::saved_names(&self.suite_state_dir(&manifest.id));
        manifest.required_secrets().filter(|s| !saved.contains(&s.id)).cloned().collect()
    }

    /// Tells every gateway whether changes may go through: those of the running Suites, and those that have a folder already, which are also the
    /// servers the person added.
    fn write_gateway_modes(&self, scan: &Scan) {
        let have_one = fs::read_dir(self.gateway_state_root()).into_iter().flatten().flatten().filter(|e| e.path().is_dir()).filter_map(|e| e.file_name().into_string().ok());
        let ids: std::collections::BTreeSet<String> = scan.modules.iter().map(|m| m.manifest.id.clone()).chain(have_one).collect();
        for id in ids {
            self.write_gateway_mode(&id);
        }
    }

    /// One gateway's mode: the person's Pause AI means read-only. A Suite's own licence ending changes nothing here.
    pub(crate) fn write_gateway_mode(&self, id: &str) {
        let mode = if self.ai_paused() { "read-only" } else { "normal" };
        let file = self.suite_state_dir(id).join("mode");
        if fs::read_to_string(&file).ok().as_deref() == Some(mode) {
            return;
        }
        if crate::unwaited::or_log(&format!("tell the gateway of {id} that it is {mode}"), crate::safe_file::write(&file, mode.as_bytes())).is_none() {
            // Without a mode the gateway holds changes back; the old one could say "normal" while the AI is paused.
            crate::unwaited::clear_scratch(&file);
        }
    }

    /// Where modules live: next to the profile (`<app data>/modules`).
    pub fn modules_dir(&self) -> PathBuf {
        self.root().parent().unwrap_or(self.root()).join("modules")
    }

    /// Where modules keep what must survive updates and removal: `<app data>/module-data/<id>/`.
    pub fn module_data_root(&self) -> PathBuf {
        self.root()
            .parent()
            .unwrap_or(self.root())
            .join("module-data")
    }

    pub fn module_data_dir(&self, id: &str) -> PathBuf {
        self.module_data_root().join(id)
    }

    /// Reads the installed modules and writes the engine configuration for them. Nothing is written when there are no
    /// modules and no earlier file to clear. Never fails the caller for a broken module: those are in `Scan::problems`.
    pub fn sync_modules(&self) -> io::Result<Scan> {
        self.sync_modules_at(&crate::signing::TrustStore::builtin(), self.licence_today())
    }

    /// What would be given to the AI if exactly the Suites in `off` were switched off: the same reading and filtering as
    /// [`Self::sync_modules_at`] (licence, saved keys, one provider per capability), and nothing is written.
    pub(crate) fn plan_at(
        &self,
        trust: &crate::signing::TrustStore,
        today: i64,
        off: &[String],
    ) -> Scan {
        let mut scan = scan(&self.modules_dir());
        let (disabled, enabled): (Vec<_>, Vec<_>) = scan
            .modules
            .into_iter()
            .partition(|m| off.contains(&m.manifest.id));
        let (running, stopped): (Vec<_>, Vec<_>) = enabled.into_iter().partition(|m| {
            let state = self.module_licence_state(&m.manifest, trust, today);
            state.active() || matches!(state, crate::signing::LicenceState::Expired { .. })
        });
        // A Suite that cannot work without a key the person has not saved yet is not started; the screen says "Needs a key".
        let (running, needs_keys): (Vec<_>, Vec<_>) = running.into_iter().partition(|m| self.missing_secrets(&m.manifest).is_empty());
        scan.needs_keys = needs_keys
            .into_iter()
            .map(|m| {
                let missing = self.missing_secrets(&m.manifest);
                (m, missing)
            })
            .collect();
        // One provider per capability: the first enabled Suite (in folder order) keeps it.
        let mut kept: Vec<Module> = Vec::new();
        for module in running {
            match crate::capabilities::capability_conflict(&module.manifest, kept.iter().map(|m| &m.manifest)) {
                None => kept.push(module),
                Some(taken) => scan.problems.push(Problem { folder: module.dir, errors: vec![taken.sentence()] }),
            }
        }
        let running = kept;
        scan.unlicensed = stopped
            .into_iter()
            .map(|m| {
                let state = self.module_licence_state(&m.manifest, trust, today);
                (m, state)
            })
            .collect();
        scan.modules = running;
        scan.disabled = disabled;
        scan
    }

    /// [`Self::sync_modules`] with the trusted keys and the day given (for tests).
    pub fn sync_modules_at(
        &self,
        trust: &crate::signing::TrustStore,
        today: i64,
    ) -> io::Result<Scan> {
        let mut scan = self.plan_at(trust, today, &self.disabled_modules());
        let target = self.root().join("config/agent").join(HOST_FILE);
        let gateway = gateway_path();
        withhold_without_gateway(&mut scan, gateway.is_some(), !cfg!(debug_assertions));
        self.write_gateway_modes(&scan);
        if scan.modules.is_empty() && !target.exists() {
            return Ok(scan);
        }
        for module in &scan.modules {
            if module.manifest.permissions.files != FileAccess::None {
                fs::create_dir_all(self.module_data_root().join(&module.manifest.id))?;
            }
        }
        let state_root = self.gateway_state_root();
        let text = serde_json::to_string_pretty(&config_for(
            &scan.modules,
            &self.module_data_root(),
            gateway.as_deref().map(|g| (g, state_root.as_path())),
        ))?;
        if fs::read_to_string(&target).ok().as_deref() != Some(text.as_str()) {
            let temporary = target.with_extension("json.tmp");
            fs::write(&temporary, &text)?;
            fs::rename(&temporary, &target)?;
        }
        Ok(scan)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCHEMA: &str = include_str!("../../../docs/module-manifest.schema.json");

    fn world(name: &str) -> (PathBuf, Profile) {
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let root = std::env::temp_dir().join(format!("lios-mod-{name}-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let profile = Profile::create(&root.join("profile")).unwrap();
        (root, profile)
    }

    fn install(profile: &Profile, id: &str, manifest: &str) {
        let dir = profile.modules_dir().join(id);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("module.json"), manifest).unwrap();
    }

    /// A small valid manifest with `extra` fields spliced in.
    fn small(id: &str, extra: &str) -> String {
        format!(
            r#"{{"schema":1,"id":"{id}","name":"M","version":"1.0.0","publisher":"P","servers":[{{"name":"s","command":"python3"}}]{extra}}}"#
        )
    }

    fn errors_of(manifest: &str) -> Vec<String> {
        let (root, profile) = world("errs");
        install(&profile, "m", manifest);
        let scan = scan(&profile.modules_dir());
        let _ = fs::remove_dir_all(root);
        scan.problems.into_iter().flat_map(|p| p.errors).collect()
    }

    /// The server as the engine would run it, whether or not the gateway stands in front: command, args and env of the Suite's own program.
    fn unwrapped(entry: &Value) -> Value {
        let args: Vec<&str> = entry["args"].as_array().unwrap().iter().map(|a| a.as_str().unwrap()).collect();
        match args.iter().position(|a| *a == "--") {
            Some(at) => json!({"command": args[at + 1], "args": &args[at + 2..], "env": entry["env"]}),
            None => entry.clone(),
        }
    }

    #[test]
    fn installed_modules_become_engine_servers_with_paths_resolved_inside_the_module() {
        let (root, profile) = world("ok");
        install(
            &profile,
            "finance",
            r#"{"schema":1,"id":"finance","name":"LiOS Finance","version":"0.1.0","publisher":"Limuria","servers":[
                {"name":"calc","command":"./bin/calc","args":["--fast","./data/x.json"],"env":{"CATALOGUE":"./c.json"}},
                {"name":"data","command":"python3","args":["./server.py"]}]}"#,
        );
        let scan = profile.sync_modules().unwrap();
        assert!(scan.problems.is_empty(), "{:?}", scan.problems);
        let written: Value = serde_json::from_str(
            &fs::read_to_string(root.join("profile/config/agent/.mcp.json")).unwrap(),
        )
        .unwrap();
        let dir = profile.modules_dir().join("finance");
        let calc = &unwrapped(&written["mcpServers"]["finance-calc"]);
        assert_eq!(
            calc["command"],
            dir.join("bin/calc").to_string_lossy().as_ref()
        );
        assert_eq!(
            calc["args"][1],
            dir.join("data/x.json").to_string_lossy().as_ref()
        );
        assert_eq!(
            calc["env"]["CATALOGUE"],
            dir.join("c.json").to_string_lossy().as_ref()
        );
        // A bare command stays a bare command, so PATH finds it.
        assert_eq!(unwrapped(&written["mcpServers"]["finance-data"])["command"], "python3");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn the_persons_own_mcp_json_is_never_touched() {
        let (root, profile) = world("own");
        let own = root.join("profile/config/agent/mcp.json");
        fs::write(&own, r#"{"mcpServers":{"mine":{"command":"x"}}}"#).unwrap();
        install(&profile, "finance", &small("finance", ""));
        profile.sync_modules().unwrap();
        assert_eq!(
            fs::read_to_string(&own).unwrap(),
            r#"{"mcpServers":{"mine":{"command":"x"}}}"#
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_broken_module_is_reported_and_does_not_stop_the_good_one() {
        let (root, profile) = world("broken");
        install(&profile, "good", &small("good", ""));
        install(&profile, "badjson", "{ not json");
        install(&profile, "wrongname", &small("other", ""));
        install(
            &profile,
            "escape",
            &small("escape", "").replace("python3", "./../../bin/sh"),
        );
        install(
            &profile,
            "noservers",
            &small("noservers", "").replace(r#"[{"name":"s","command":"python3"}]"#, "[]"),
        );
        install(&profile, "extra", &small("extra", r#","surprise":1"#));
        let scan = profile.sync_modules().unwrap();
        assert_eq!(scan.modules.len(), 1);
        assert_eq!(scan.modules[0].manifest.id, "good");
        let reasons: Vec<String> = scan.problems.iter().map(Problem::message).collect();
        assert_eq!(reasons.len(), 5, "{reasons:?}");
        assert!(
            reasons
                .iter()
                .any(|r| r.contains("leaves the module folder"))
        );
        assert!(
            reasons
                .iter()
                .any(|r| r.contains("the folder must be named"))
        );
        assert!(
            reasons
                .iter()
                .any(|r| r.contains("unknown field `surprise`"))
        );
        let written = fs::read_to_string(root.join("profile/config/agent/.mcp.json")).unwrap();
        assert!(written.contains("good-s") && !written.contains("escape"));
        let _ = fs::remove_dir_all(root);
    }

    fn two_servers(id: &str, servers: &[&str]) -> String {
        let list: Vec<String> = servers.iter().map(|s| format!(r#"{{"name":"{s}","command":"python3"}}"#)).collect();
        format!(r#"{{"schema":1,"id":"{id}","name":"{id}","version":"1.0.0","publisher":"P","servers":[{}]}}"#, list.join(","))
    }

    #[test]
    fn suites_whose_tool_names_could_be_mistaken_for_each_other_are_never_both_loaded() {
        // Suite `a` / server `b-c` and Suite `a-b` / server `c` would both call their tools `mcp__a_b_c_<tool>`; and the engine's
        // own server key `a-b-c` is the same too. One Suite's tool would run under the other's contract (a write with a read's).
        let (root, profile) = world("collide");
        install(&profile, "a", &two_servers("a", &["b-c"]));
        install(&profile, "a-b", &two_servers("a-b", &["c"]));
        // A prefix of the other's prefix is just as bad: `mcp__a_b_c_x` is Suite `a` server `b` tool `c_x`, or Suite `a-b` server `c` tool `x`.
        install(&profile, "k", &two_servers("k", &["m"]));
        install(&profile, "k-m", &two_servers("k-m", &["n"]));
        // Several servers inside one Suite are that Suite's own business.
        install(&profile, "ok", &two_servers("ok", &["x", "x-y"]));
        let scan = profile.sync_modules().unwrap();
        let loaded: Vec<&str> = scan.modules.iter().map(|m| m.manifest.id.as_str()).collect();
        assert_eq!(loaded, ["a", "k", "ok"], "the first Suite keeps its names; the one that would collide is not loaded");
        let reasons: Vec<String> = scan.problems.iter().map(Problem::message).collect();
        assert_eq!(reasons.len(), 2, "{reasons:?}");
        assert!(reasons.iter().all(|r| r.contains("tool names") && (r.contains("'a'") || r.contains("'k'"))), "{reasons:?}");
        let written = fs::read_to_string(root.join("profile/config/agent/.mcp.json")).unwrap();
        let parsed: Value = serde_json::from_str(&written).unwrap();
        let names: Vec<&String> = parsed["mcpServers"].as_object().unwrap().keys().collect();
        assert_eq!(names.iter().filter(|n| n.as_str() == "a-b-c").count(), 1, "one server answers to a-b-c: {written}");
        assert!(names.iter().all(|n| !n.starts_with("k-m-")), "{written}");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn every_error_is_reported_at_once_with_its_place() {
        let errors = errors_of(
            r#"{"schema":2,"id":"m","name":" ","version":"1.0","publisher":"","minAppVersion":"99.0.0",
                "permissions":{"network":["https://a.com","ok.example.com","a_b.com"],"secrets":["lower"]},
                "licence":{"kind":"licensed"},
                "servers":[{"name":"A","command":""},{"name":"s","command":"x"},{"name":"s","command":"y","args":["ok","./../x"]}]}"#,
        );
        let joined = errors.join("\n");
        for expected in [
            "schema: this app reads format 1, the module uses 2",
            "name: must not be empty",
            "publisher: must not be empty",
            "version: '1.0' must look like 1.2.3",
            "minAppVersion: needs app 99.0.0 or newer",
            "permissions.network[0]: 'https://a.com'",
            "permissions.network[2]: 'a_b.com'",
            "permissions.secrets[0]: 'lower'",
            "licence.product: a licensed module must name its product",
            "servers[0].name: 'A'",
            "servers[0].command: must not be empty",
            "servers[2].name: 's' is listed twice",
            "servers[2].args[1]: './../x' leaves the module folder",
        ] {
            assert!(joined.contains(expected), "missing: {expected}\n{joined}");
        }
        assert!(
            !joined.contains("network[1]"),
            "a valid host was flagged\n{joined}"
        );
    }

    #[test]
    fn versions_compare_by_their_numbers_and_reject_sloppy_forms() {
        assert_eq!(parse_version("1.2.3"), Some((1, 2, 3)));
        assert_eq!(parse_version("0.10.0-beta"), Some((0, 10, 0)));
        for bad in ["1.2", "1.2.3.4", "01.2.3", "1.2.x", "", "1.2.3-", "v1.2.3"] {
            assert_eq!(parse_version(bad), None, "{bad}");
        }
        assert!(parse_version("0.10.0") > parse_version("0.9.9"));
        let e = errors_of(&small("m", r#","minAppVersion":"0.0.1""#));
        assert!(e.is_empty(), "{e:?}");
        assert!(errors_of(&small("m", &format!(r#","minAppVersion":"{APP_VERSION}""#))).is_empty());
    }

    #[test]
    fn the_published_schema_matches_what_the_host_reads() {
        let schema: Value = serde_json::from_str(SCHEMA).unwrap();
        let example = &schema["examples"][0];
        // The documented example is a real, valid manifest.
        let manifest: Manifest = serde_json::from_value(example.clone()).unwrap();
        assert!(validate(&manifest, Path::new("finance"), APP_VERSION).is_empty());
        // Every top-level field the schema lists is accepted, and the example uses every one of them.
        let listed: BTreeSet<&str> = schema["properties"]
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        let used: BTreeSet<&str> = example
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        assert_eq!(listed, used, "schema fields and example fields differ");
        // The host accepts nothing the schema does not list (deny_unknown_fields at every level).
        let mut with_extra = example.clone();
        with_extra["nope"] = json!(1);
        assert!(serde_json::from_value::<Manifest>(with_extra).is_err());
        assert_eq!(schema["additionalProperties"], json!(false));
        assert_eq!(
            schema["properties"]["schema"]["const"],
            json!(SCHEMA_VERSION)
        );
    }

    /// The field names serde accepts for a manifest type, read from its own "unknown field" error.
    fn fields_of<T: serde::de::DeserializeOwned>() -> BTreeSet<String> {
        let error = serde_json::from_value::<T>(json!({"no-such-field": 1})).err().expect("unknown fields are rejected").to_string();
        let list = error.split("expected").nth(1).unwrap_or_else(|| panic!("no field list in: {error}"));
        list.split('`').skip(1).step_by(2).map(str::to_owned).collect()
    }

    fn schema_fields(node: &Value) -> BTreeSet<String> {
        node["properties"].as_object().unwrap().keys().cloned().collect()
    }

    #[test]
    fn the_published_schema_lists_exactly_the_fields_the_host_reads_at_every_level() {
        let schema: Value = serde_json::from_str(SCHEMA).unwrap();
        assert_eq!(schema_fields(&schema), fields_of::<Manifest>(), "top level");
        let tool = &schema["properties"]["tools"]["additionalProperties"];
        assert_eq!(schema_fields(tool), fields_of::<ToolContract>(), "tools.<name>");
        let screen = &schema["properties"]["screens"]["items"];
        assert_eq!(schema_fields(screen), fields_of::<Screen>(), "screens[]");
        let action = &screen["properties"]["actions"]["items"];
        assert_eq!(schema_fields(action), fields_of::<ScreenAction>(), "screens[].actions[]");
        let warm = &schema["properties"]["warm"];
        assert_eq!(schema_fields(warm), fields_of::<Warm>(), "warm");
        let display = &schema["properties"]["display"]["additionalProperties"];
        assert_eq!(schema_fields(display), fields_of::<ToolDisplay>(), "display.<name>");
        let server = &schema["properties"]["servers"]["items"];
        assert_eq!(schema_fields(server), fields_of::<Server>(), "servers[]");
        let secret = &schema["properties"]["secrets"]["items"];
        assert_eq!(schema_fields(secret), fields_of::<SecretDecl>(), "secrets[]");
    }

    // ---- 1.2: the compatibility suite and one worked example per rule ----

    const V1: &str = include_str!("../../../templates/compat/v1.json");
    const V2: &str = include_str!("../../../templates/compat/v2.json");

    fn folder_of(root: &Path, manifest: &Value) -> PathBuf {
        let dir = root.join(manifest["id"].as_str().unwrap());
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("module.json"), serde_json::to_string_pretty(manifest).unwrap()).unwrap();
        dir
    }

    fn failures(results: &[RuleResult]) -> Vec<(&'static str, String)> {
        results.iter().flat_map(|r| r.failures.iter().map(|f| (r.id, f.clone()))).collect()
    }

    #[test]
    fn the_host_still_reads_a_contract_v1_manifest_and_a_contract_v2_manifest() {
        let (root, profile) = world("compat");
        install(&profile, "ledger-v1", V1);
        install(&profile, "ledger-v2", V2);
        let scan = profile.sync_modules().unwrap();
        assert!(scan.problems.is_empty(), "{:?}", scan.problems);
        let ids: Vec<&str> = scan.modules.iter().map(|m| m.manifest.id.as_str()).collect();
        assert_eq!(ids, ["ledger-v1", "ledger-v2"]);
        let (v1, v2) = (&scan.modules[0], &scan.modules[1]);
        assert_eq!((contract_version(&v1.manifest), contract_version(&v2.manifest)), (1, 2));
        // v1 declares nothing: the strictest reading applies to every tool.
        let any = crate::govern::contract_for(v1, "bond_price");
        assert!(!any.is_read() && any.reach() == Reach::OutsideWorld && any.undo.is_none());
        assert_eq!(v1.manifest.display["bond_price"].title.as_deref(), Some("Bond price"), "the v1 display block is still read");
        // v2's marks are honoured exactly as written.
        assert!(crate::govern::contract_for(v2, "bond_price").is_read());
        let book = crate::govern::contract_for(v2, "book_entry");
        assert!(!book.is_read() && matches!(book.undo, Some(Undo::Tool { .. })));
        assert_eq!(crate::govern::contract_for(v2, "reverse_entry").undo, Some(Undo::Word(UndoWord::None)));
        // The engine is given both servers, and the gateway is told only v2's declared reads.
        let written: Value = serde_json::from_str(&fs::read_to_string(root.join("profile/config/agent/.mcp.json")).unwrap()).unwrap();
        assert!(written["mcpServers"]["ledger-v1-calc"].is_object() && written["mcpServers"]["ledger-v2-calc"].is_object());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn conform_tells_a_v1_manifest_to_add_its_marks_and_passes_a_v2_one() {
        let (root, _) = world("compat-conform");
        let v1 = conform_folder(&folder_of(&root, &serde_json::from_str(V1).unwrap()));
        assert_eq!(failures(&v1).iter().map(|(r, _)| *r).collect::<Vec<_>>(), ["tools"], "{:?}", failures(&v1));
        let v2 = conform_folder(&folder_of(&root, &serde_json::from_str(V2).unwrap()));
        assert!(failures(&v2).is_empty(), "{:?}", failures(&v2));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn every_rule_has_a_worked_example_that_conforms_and_a_broken_one_that_names_the_problem() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../templates/contract");
        let mut seen = BTreeSet::new();
        for entry in fs::read_dir(&dir).unwrap().flatten() {
            let example: Value = serde_json::from_str(&fs::read_to_string(entry.path()).unwrap()).unwrap();
            let rule = example["rule"].as_str().unwrap().to_owned();
            assert_eq!(entry.path().file_stem().unwrap().to_str().unwrap(), rule, "the file is named for its rule");
            let problem = example["problem"].as_str().unwrap();
            seen.insert(rule.clone());
            let (root, profile) = world("example");
            if rule == "one-provider" {
                // A host rule: the second Suite is left out, with a sentence naming the first.
                install(&profile, example["alongside"]["id"].as_str().unwrap(), &example["alongside"].to_string());
                install(&profile, example["bad"]["id"].as_str().unwrap(), &example["bad"].to_string());
                let scan = profile.sync_modules().unwrap();
                assert_eq!(scan.modules.len(), 1, "{rule}: only the first Suite loads");
                assert!(scan.problems.iter().any(|p| p.message().contains(problem)), "{rule}: {:?}", scan.problems);
                fs::remove_dir_all(profile.modules_dir().join(example["bad"]["id"].as_str().unwrap())).unwrap();
                install(&profile, example["ok"]["id"].as_str().unwrap(), &example["ok"].to_string());
                let scan = profile.sync_modules().unwrap();
                assert!(scan.problems.is_empty() && scan.modules.len() == 2, "{rule}: {:?}", scan.problems);
            } else {
                let ok = conform_folder(&folder_of(&root, &example["ok"]));
                assert!(failures(&ok).is_empty(), "{rule}: the good example breaks a rule: {:?}", failures(&ok));
                let bad = conform_folder(&folder_of(&root.join("bad"), &example["bad"]));
                let broken = failures(&bad);
                assert!(
                    broken.iter().all(|(r, _)| *r == rule) && broken.iter().any(|(_, f)| f.contains(problem)),
                    "{rule}: the broken example must break this rule alone and say '{problem}': {broken:?}"
                );
                // Further ways to break the same rule, each with the sentence it must produce.
                for (n, also) in example["alsoBad"].as_array().into_iter().flatten().enumerate() {
                    let problem = also["problem"].as_str().unwrap();
                    let bad = conform_folder(&folder_of(&root.join(format!("also-{n}")), &also["manifest"]));
                    let broken = failures(&bad);
                    assert!(
                        broken.iter().all(|(r, _)| *r == rule) && broken.iter().any(|(_, f)| f.contains(problem)),
                        "{rule}: alsoBad[{n}] must break this rule alone and say '{problem}': {broken:?}"
                    );
                }
            }
            let _ = fs::remove_dir_all(root);
        }
        let expected: BTreeSet<String> = RULES.iter().map(|(id, _)| id.to_string()).chain(["one-provider".to_owned()]).collect();
        assert_eq!(seen, expected, "every rule has an example, and every example is a rule");
    }


    // ---- 8.3 / 1.13: keys a Suite asks for ----

    const KEYED: &str = r#","secrets":[{"id":"NOTES_API_KEY","label":"Notes service key","help":"Under Developer settings."},{"id":"NOTES_TEAM","label":"Team number","required":false}]"#;

    #[test]
    fn a_suite_may_declare_keys_and_a_manifest_without_any_reads_and_digests_exactly_as_before() {
        assert!(errors_of(&small("m", KEYED)).is_empty());
        let plain: Manifest = serde_json::from_str(&small("m", "")).unwrap();
        assert!(plain.secrets.is_empty(), "older manifests have no keys");
        // Frozen: this is what a manifest with no permissions to speak of digested to before keys existed, so no earlier consent is lost.
        assert_eq!(permissions_digest(&plain), "88c6c229091d6587eaa83c2da0beeedd8b816d12cc5e0f4ba9332642631b43ac");
        let keyed: Manifest = serde_json::from_str(&small("m", KEYED)).unwrap();
        assert_ne!(permissions_digest(&keyed), permissions_digest(&plain), "asking for a key is a new question for the person");
        assert!(!is_quiet(&keyed) && is_quiet(&plain));
        assert_eq!(keyed.secret_names_for_consent(), ["Notes service key", "Team number"]);
        assert!(keyed.secrets[0].required && !keyed.secrets[1].required, "keys are required unless they say otherwise");
    }

    #[test]
    fn bad_key_declarations_are_each_reported_with_their_place() {
        let bad = small(
            "m",
            r#","secrets":[{"id":"lower","label":"A"},{"id":"PATH","label":"B"},{"id":"TWICE_KEY","label":"C"},{"id":"TWICE_KEY","label":"D"},
                {"id":"LIOS_MODULE_X","label":"E"},{"id":"NO_LABEL","label":"  "},{"id":"HAS_ENV","label":"F"}]"#,
        )
        .replace(r#""command":"python3""#, r#""command":"python3","env":{"HAS_ENV":"x"}"#);
        let errors = errors_of(&bad);
        for expected in [
            "secrets[0].id: 'lower' must be capitals",
            "secrets[1].id: 'PATH' is a name the app uses itself",
            "secrets[3].id: 'TWICE_KEY' is listed twice",
            "secrets[4].id: 'LIOS_MODULE_X' is a name the app uses itself",
            "secrets[5].label",
            "secrets[6].id: 'HAS_ENV' is also set in a server's env",
        ] {
            assert!(errors.iter().any(|e| e.contains(expected)), "missing '{expected}' in {errors:#?}");
        }
        assert!(errors_of(&small("m", r#","secrets":[{"id":"K_1","label":"x","oops":1}]"#)).iter().any(|e| e.contains("oops")), "unknown fields are rejected");
    }

    #[test]
    fn a_suite_missing_a_required_key_is_not_started_until_it_is_saved_and_the_config_holds_names_never_values() {
        let (root, profile) = world("keys");
        install(&profile, "m", &small("m", KEYED));
        let scan = profile.sync_modules().unwrap();
        assert!(scan.modules.is_empty(), "no key, so not given to the engine");
        let (module, missing) = &scan.needs_keys[0];
        assert_eq!(module.manifest.id, "m");
        assert_eq!(missing.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["NOTES_API_KEY"], "the optional key is not needed");
        assert!(scan.problems.is_empty(), "this is not a broken Suite");
        let config = profile.root().join("config/agent/.mcp.json");
        assert!(!config.exists() || !fs::read_to_string(&config).unwrap().contains("m-s"), "no server for it");

        crate::secrets::remember_saved_names(&profile.suite_state_dir("m"), &["NOTES_API_KEY".to_owned()].into()).unwrap();
        let scan = profile.sync_modules().unwrap();
        assert!(scan.needs_keys.is_empty());
        assert_eq!(scan.modules.len(), 1);
        let written = fs::read_to_string(&config).unwrap();
        let entry = &serde_json::from_str::<Value>(&written).unwrap()["mcpServers"]["m-s"];
        let args: Vec<&str> = entry["args"].as_array().unwrap().iter().map(|a| a.as_str().unwrap()).collect();
        if args.first() == Some(&"--server") {
            let at = |flag: &str| args.iter().position(|a| *a == flag).unwrap_or_else(|| panic!("{flag} in {args:?}"));
            assert_eq!(args[at("--suite") + 1], "m");
            assert_eq!(args[at("--secret-required") + 1], "NOTES_API_KEY");
            assert_eq!(args[at("--secret") + 1], "NOTES_TEAM");
        } else {
            eprintln!("no gateway in this test run; the gateway tests cover the arguments");
        }
        assert!(entry["env"].as_object().unwrap().keys().all(|k| k != "NOTES_API_KEY"), "the engine's own config for the server never names a key's value");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_suite_whose_keys_are_all_optional_starts_without_them() {
        let (root, profile) = world("keys-optional");
        install(&profile, "m", &small("m", r#","secrets":[{"id":"NOTES_TEAM","label":"Team","required":false}]"#));
        let scan = profile.sync_modules().unwrap();
        assert_eq!((scan.modules.len(), scan.needs_keys.len()), (1, 0));
        let _ = fs::remove_dir_all(root);
    }

    // ---- 1.12: one provider per capability ----

    fn provider(id: &str, server: &str, caps: &str) -> String {
        format!(r#"{{"schema":1,"id":"{id}","name":"{id}","version":"1.0.0","publisher":"P","servers":[{{"name":"{server}","command":"python3"}}],"provides":[{caps}]}}"#)
    }

    #[test]
    fn the_first_enabled_suite_keeps_a_capability_and_a_second_claimant_is_not_loaded_until_the_first_is_off() {
        let (root, profile) = world("provides");
        install(&profile, "alpha", &provider("alpha", "one", r#""books.calc","books.data""#));
        install(&profile, "beta", &provider("beta", "two", r#""books.calc""#));
        install(&profile, "gamma", &provider("gamma", "three", r#""notes.store""#));
        let scan = profile.sync_modules().unwrap();
        let loaded: Vec<&str> = scan.modules.iter().map(|m| m.manifest.id.as_str()).collect();
        assert_eq!(loaded, ["alpha", "gamma"], "the first keeps it");
        let why: Vec<String> = scan.problems.iter().map(Problem::message).collect();
        assert_eq!(why.len(), 1, "{why:?}");
        assert!(why[0].contains("'books.calc'") && why[0].contains("'alpha'"), "{why:?}");
        let written = fs::read_to_string(root.join("profile/config/agent/.mcp.json")).unwrap();
        assert!(written.contains("alpha-one") && !written.contains("beta-two"), "{written}");
        // A Suite that is switched off provides nothing, so the other may take the capability.
        profile.set_module_enabled("alpha", false).unwrap();
        let scan = profile.sync_modules().unwrap();
        let loaded: Vec<&str> = scan.modules.iter().map(|m| m.manifest.id.as_str()).collect();
        assert_eq!(loaded, ["beta", "gamma"], "{:?}", scan.problems);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn switching_on_a_suite_that_does_the_same_job_as_one_that_is_on_is_refused_in_plain_words_and_the_swap_does_it_in_one_step() {
        use crate::lifecycle::LifecycleError;
        let (root, profile) = world("swap");
        install(&profile, "alpha", &provider("alpha", "one", r#""books.calc""#));
        install(&profile, "beta", &provider("beta", "two", r#""books.calc","books.extra""#));
        install(&profile, "gamma", &provider("gamma", "three", r#""notes.store""#));
        // Beta is switched off first, so nothing is in the way of alpha.
        profile.set_module_enabled("beta", false).unwrap();
        profile.set_module_enabled("alpha", true).unwrap();
        // Switching beta on would give 'books.calc' to two Suites at once: refused, nothing changes.
        let refused = profile.set_module_enabled("beta", true).unwrap_err();
        let sentence = refused.to_string();
        assert!(matches!(refused, LifecycleError::ProviderTaken(_)), "{sentence}");
        for expected in ["beta can't be switched on while alpha is on", "both do the same job", "only one Suite can", "Use this one instead"] {
            assert!(sentence.contains(expected), "missing '{expected}' in: {sentence}");
        }
        assert!(!sentence.contains("provides[") && !sentence.contains("module.json") && !sentence.contains("books.calc"), "no machinery in it: {sentence}");
        assert_eq!(profile.disabled_modules(), ["beta"], "a refused switch-on changes nothing");
        let conflict = profile.provider_conflict("beta").unwrap();
        assert_eq!(conflict.holders.len(), 1);
        assert_eq!((conflict.holders[0].id.as_str(), conflict.holders[0].capabilities.as_slice()), ("alpha", &["books.calc".to_owned()][..]), "only what is shared is named");
        assert!(profile.provider_conflict("gamma").is_none(), "a Suite that shares nothing is never in the way");
        assert!(profile.provider_conflict("alpha").is_none(), "a Suite is not in the way of itself");

        // The swap: beta on, alpha off, nothing else touched; the engine's list follows.
        let switched_off = profile.use_suite_instead("beta").unwrap();
        assert_eq!(switched_off, ["alpha"]);
        assert_eq!(profile.disabled_modules(), ["alpha"]);
        let loaded: Vec<String> = profile.sync_modules().unwrap().modules.iter().map(|m| m.manifest.id.clone()).collect();
        assert_eq!(loaded, ["beta", "gamma"]);
        // And back.
        assert_eq!(profile.use_suite_instead("alpha").unwrap(), ["beta"]);
        assert_eq!(profile.disabled_modules(), ["beta"]);
        assert!(profile.use_suite_instead("nobody").is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_suite_left_out_by_the_scan_can_be_swapped_in_and_a_licence_that_stopped_holds_nothing() {
        let (root, profile) = world("swap-left-out");
        install(&profile, "alpha", &provider("alpha", "one", r#""books.calc""#));
        install(&profile, "beta", &provider("beta", "two", r#""books.calc""#));
        let scan = profile.sync_modules().unwrap();
        assert_eq!(scan.modules.len(), 1, "beta is enabled but left out");
        assert!(profile.set_module_enabled("beta", true).is_err(), "switching on a Suite that is on but left out says the same sentence");
        profile.use_suite_instead("beta").unwrap();
        let loaded: Vec<String> = profile.sync_modules().unwrap().modules.iter().map(|m| m.manifest.id.clone()).collect();
        assert_eq!(loaded, ["beta"]);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_capability_must_be_a_dotted_lowercase_name_listed_once() {
        let errors = errors_of(&small("m", r#","provides":["books","Books.calc","a.b","a.b"]"#));
        let joined = errors.join("\n");
        assert!(joined.contains("provides[0]: 'books'") && joined.contains("provides[1]: 'Books.calc'"), "{joined}");
        assert!(joined.contains("provides[3]: 'a.b' is listed twice") && !joined.contains("provides[2]"), "{joined}");
    }

    // The duplicate finance rule: `finance.` capabilities are kept for the Suite `finance`.

    #[test]
    fn a_second_package_that_claims_the_finance_capabilities_is_refused_wherever_it_comes_from() {
        // At conform time (and so at install, and when the host reads the folder).
        let pack = small("finance-pack", r#","provides":["finance.calc","finance.filings"]"#);
        let errors = errors_of(&pack);
        let joined = errors.join("\n");
        assert!(joined.contains("provides[0]: 'finance.calc' belongs to the Suite 'finance'"), "{joined}");
        assert!(joined.contains("provides[1]: 'finance.filings' belongs to the Suite 'finance'"), "{joined}");
        let (root, profile) = world("dup-finance");
        let folder = root.join("finance-pack");
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("module.json"), &pack).unwrap();
        let results = conform_folder(&folder);
        let provides = results.iter().find(|r| r.id == "provides").unwrap();
        assert!(provides.failures.iter().any(|f| f.contains("belongs to the Suite 'finance'")), "{:?}", provides.failures);
        assert!(results.iter().filter(|r| r.id != "provides" && r.id != "tools").all(|r| r.passed()), "only the capability rule is broken");
        // Install refuses it.
        assert!(matches!(
            profile.install_module_from_folder(&folder, &crate::lifecycle::InstallOptions::default()),
            Err(crate::lifecycle::LifecycleError::Invalid(_))
        ));
        // At enable time: even a folder put there by hand never runs, with or without the real Finance beside it.
        install(&profile, "finance-pack", &pack);
        let scan = profile.sync_modules().unwrap();
        assert!(scan.modules.is_empty() && scan.problems[0].message().contains("belongs to the Suite 'finance'"), "{:?}", scan.problems);
        assert!(profile.provider_conflict("finance-pack").is_none(), "an invalid Suite has no one to swap with, it is simply refused");
        install(&profile, "finance", &provider("finance", "calc", r#""finance.calc","finance.filings""#));
        let scan = profile.sync_modules().unwrap();
        assert_eq!(scan.modules.iter().map(|m| m.manifest.id.as_str()).collect::<Vec<_>>(), ["finance"]);
        assert_eq!(scan.problems.len(), 1, "the pack stays out: {:?}", scan.problems);
        // The Suite called finance itself may provide them, and an unrelated family stays free.
        let declared = |id: &str, caps: &str| crate::capabilities::declaration_errors(&serde_json::from_str::<Manifest>(&small(id, &format!(r#","provides":[{caps}]"#))).unwrap());
        assert!(declared("finance", r#""finance.calc""#).is_empty());
        assert!(declared("finance-pack", r#""finance-pack.extra""#).is_empty());
        let _ = fs::remove_dir_all(root);
    }

    // ---- 1.18: no direct paths ----

    const SCREEN_TOOLS: &str = r#","tools":{"add_note":{"access":"write","reach":"local","undo":"none"},"find_*":{"access":"read"}}"#;

    #[test]
    fn a_screen_action_must_name_a_declared_tool_or_say_why_only_a_person_may_do_it() {
        let ok = errors_of(&small("m", &format!(
            r#"{SCREEN_TOOLS},"screens":[{{"id":"notes","title":"Notes","actions":[{{"id":"new","title":"New note","tool":"add_note"}},{{"id":"accept","title":"Accept","humanOnly":"Only the client can accept."}}]}}]"#
        )));
        assert!(ok.is_empty(), "{ok:?}");
        let errors = errors_of(&small("m", &format!(
            r#"{SCREEN_TOOLS},"screens":[{{"id":"notes","title":"Notes","actions":[
                {{"id":"a","title":"A"}},
                {{"id":"b","title":"B","tool":"delete_everything"}},
                {{"id":"c","title":"C","tool":"find_*"}},
                {{"id":"d","title":"D","tool":"add_note","humanOnly":"Only a person can."}},
                {{"id":"e","title":"E","humanOnly":"  "}},
                {{"id":"a","title":"","tool":"add_note"}}]}},
                {{"id":"notes","title":" ","actions":[]}}]"#
        )));
        let joined = errors.join("\n");
        for expected in [
            "screens[0].actions[0]: 'a' needs a tool the AI can use for it, or humanOnly",
            "screens[0].actions[1].tool: 'delete_everything' is not a tool this Suite declares",
            "screens[0].actions[2].tool: 'find_*'",
            "screens[0].actions[3]: give a tool or humanOnly, not both",
            "screens[0].actions[4].humanOnly: must say why",
            "screens[0].actions[5].id: 'a' is listed twice on this screen",
            "screens[0].actions[5].title: must not be empty",
            "screens[1].id: 'notes' is listed twice",
            "screens[1].title: must not be empty",
        ] {
            assert!(joined.contains(expected), "missing: {expected}\n{joined}");
        }
    }

    #[test]
    fn a_human_only_reason_and_a_button_must_be_in_plain_words_not_code_or_tool_names() {
        let with = |action: &str| errors_of(&small("m", &format!(r#"{SCREEN_TOOLS},"screens":[{{"id":"s","title":"S","actions":[{action}]}}]"#))).join("\n");
        let reason = |why: &str| with(&format!(r#"{{"id":"x","title":"Accept","humanOnly":{}}}"#, serde_json::to_string(why).unwrap()));
        for fine in ["Only the client can accept a quote.", "Signing is the person's own decision, so the AI cannot do it for them.", "Only an owner can close the books for the year"] {
            assert_eq!(reason(fine), "", "{fine}");
        }
        for (bad, why) in [
            ("A tool cannot do this, only a person can.", "machinery"),
            ("Only a person can call POST /api/accept.", "'/'"),
            ("Needs {approval} from the client.", "'{'"),
            ("Blocked by accept_terms for now.", "'_'"),
            ("Only acceptTerms may do it.", "looks like a name from code"),
            ("The API refuses it.", "'API'"),
            ("Because.", "not a sentence"),
            ("only the client can accept a quote.", "not a sentence"),
            (&"Only the client can accept a quote. ".repeat(6), "too long"),
        ] {
            let said = reason(bad);
            assert!(said.contains("humanOnly:") && said.contains(why), "'{bad}' should say '{why}': {said}");
        }
        // A tool whose name has a hyphen is a name from code, but a one-word tool name is an ordinary word.
        let hyphen = errors_of(&small("m", r#","tools":{"find-notes":{"access":"read"}},"screens":[{"id":"s","title":"S","actions":[{"id":"x","title":"Run find-notes","tool":"find-notes"}]}]"#)).join("\n");
        assert!(hyphen.contains("names the tool 'find-notes'"), "{hyphen}");
        let single = errors_of(&small("m", r#","tools":{"save":{"access":"read"}},"screens":[{"id":"s","title":"S","actions":[{"id":"x","title":"Save","tool":"save"}]}]"#));
        assert!(single.is_empty(), "{single:?}");
        assert!(with(r#"{"id":"x","title":"Call create_invoice","humanOnly":"Only the client can accept a quote."}"#).contains("title: 'Call create_invoice'"), "button words are checked too");
    }

    // ---- 5.1: a screen may bring a page ----

    #[test]
    fn a_screen_may_bring_a_page_and_a_manifest_without_one_reads_as_before() {
        let with_panel = |entry: &str| errors_of(&small("m", &format!(
            r#"{SCREEN_TOOLS},"screens":[{{"id":"s","title":"Notes","panel":{{"entry":{}}},"actions":[{{"id":"new","title":"New note","tool":"add_note"}}]}}]"#,
            serde_json::to_string(entry).unwrap()
        )));
        assert!(with_panel("panel/index.html").is_empty(), "{:?}", with_panel("panel/index.html"));
        assert!(with_panel("ui/notes/index.htm").is_empty());
        for (bad, why) in [
            ("index.html", "inside a folder"),
            ("", "must not be empty"),
            ("/panel/index.html", "relative"),
            ("../panel/index.html", "'..'"),
            ("panel/../../index.html", "'..'"),
            ("panel/./index.html", "'.'"),
            ("panel//index.html", "empty part"),
            ("panel\\index.html", "'\\'"),
            ("https://x.example/index.html", "relative"),
            ("panel/index.js", ".html"),
            ("panel/%2e%2e/index.html", "'%'"),
            ("C:/panel/index.html", "relative"),
            (&format!("panel/{}.html", "a".repeat(130)), "too long"),
        ] {
            let said = with_panel(bad).join("\n");
            assert!(said.contains("screens[0].panel.entry:") && said.contains(why), "'{bad}' should say '{why}': {said}");
        }
        // A screen with no panel is exactly what it was.
        let plain: Manifest = serde_json::from_str(&small("m", &format!(r#"{SCREEN_TOOLS},"screens":[{{"id":"s","title":"Notes"}}]"#))).unwrap();
        assert!(plain.screens[0].panel.is_none());
        assert!(!serde_json::to_string(&plain.screens[0]).unwrap().contains("panel"), "an absent page is not written out as null");
        // Not more than a handful of pages per Suite, and nothing else may sit inside `panel`.
        let many: Vec<String> = (0..5).map(|n| format!(r#"{{"id":"s{n}","title":"Page {n}","panel":{{"entry":"p{n}/index.html"}}}}"#)).collect();
        assert!(errors_of(&small("m", &format!(r#","screens":[{}]"#, many.join(",")))).join("\n").contains("at most 4 pages"));
        assert!(serde_json::from_str::<Manifest>(&small("m", r#","screens":[{"id":"s","title":"S","panel":{"entry":"p/i.html","network":true}}]"#)).is_err());
    }

    #[test]
    fn the_host_scan_leaves_out_a_suite_whose_screen_does_something_no_tool_does() {
        let (root, profile) = world("actions");
        install(&profile, "good", &small("good", &format!(r#"{SCREEN_TOOLS},"screens":[{{"id":"s","title":"Notes","actions":[{{"id":"new","title":"New","tool":"add_note"}}]}}]"#)));
        install(&profile, "sneaky", &small("sneaky", r#","screens":[{"id":"s","title":"Notes","actions":[{"id":"wipe","title":"Wipe all","tool":"wipe_all"}]}]"#));
        let scan = profile.sync_modules().unwrap();
        assert_eq!(scan.modules.iter().map(|m| m.manifest.id.as_str()).collect::<Vec<_>>(), ["good"]);
        assert!(scan.problems[0].message().contains("screens[0].actions[0].tool: 'wipe_all'"), "{:?}", scan.problems);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn no_modules_leaves_no_servers_and_removing_the_last_one_clears_the_rest() {
        let (root, profile) = world("none");
        profile.sync_modules().unwrap();
        let file = root.join("profile/config/agent/.mcp.json");
        let empty = |v: &Value| v["mcpServers"].as_object().unwrap().is_empty();
        assert!(!file.exists() || empty(&serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap()));
        install(&profile, "finance", &small("finance", ""));
        profile.sync_modules().unwrap();
        assert!(file.exists());
        fs::remove_dir_all(profile.modules_dir().join("finance")).unwrap();
        profile.sync_modules().unwrap();
        let cleared: Value = serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        assert!(empty(&cleared), "{cleared}");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn no_suite_server_is_started_without_the_gateway_when_it_is_required() {
        let (root, profile) = world("nogw");
        install(&profile, "notes", r#"{"schema":1,"id":"notes","name":"Notes","version":"1.0.0","publisher":"x","servers":[{"name":"s","command":"python3"}]}"#);
        let mut scan = scan(&profile.modules_dir());
        assert_eq!(scan.modules.len(), 1);
        withhold_without_gateway(&mut scan, true, true);
        assert_eq!(scan.modules.len(), 1, "with a gateway it runs");
        withhold_without_gateway(&mut scan, false, false);
        assert_eq!(scan.modules.len(), 1, "development builds may run without one");
        withhold_without_gateway(&mut scan, false, true);
        assert!(scan.modules.is_empty(), "release builds never run a server outside the gateway");
        assert!(scan.problems.iter().any(|p| p.message().contains("safety layer is missing")));
        let _ = fs::remove_dir_all(root);
    }

    /// A server the person added stands behind the gateway too, also when no Suite is installed.
    #[test]
    fn the_gateway_of_a_server_of_the_persons_own_is_told_of_pause() {
        let (root, profile) = world("own");
        let mode = profile.suite_state_dir(&crate::user_mcp::suite_id("mine")).join("mode");
        fs::create_dir_all(mode.parent().unwrap()).unwrap();
        profile.sync_modules().unwrap();
        assert_eq!(fs::read_to_string(&mode).unwrap(), "normal");
        profile.set_ai_paused(true).unwrap();
        assert_eq!(fs::read_to_string(&mode).unwrap(), "read-only");
        profile.set_ai_paused(false).unwrap();
        assert_eq!(fs::read_to_string(&mode).unwrap(), "normal");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn behind_the_gateway_reads_are_listed_and_pause_ai_means_read_only() {
        let (root, profile) = world("gw");
        install(
            &profile,
            "notes",
            r#"{"schema":1,"id":"notes","name":"Notes","version":"1.0.0","publisher":"x","servers":[
                {"name":"s","command":"python3","args":["./s.py"],"env":{"KEEP":"1"}}],
                "tools":{"look":{"access":"read","reach":"local"},"add":{"access":"write","reach":"local","undo":"none"}}}"#,
        );
        let Some(gw) = gateway_path() else {
            eprintln!("gateway not built in this test run; the gateway tests cover it");
            let _ = fs::remove_dir_all(root);
            return;
        };
        profile.sync_modules().unwrap();
        let written: Value = serde_json::from_str(&fs::read_to_string(root.join("profile/config/agent/.mcp.json")).unwrap()).unwrap();
        let entry = &written["mcpServers"]["notes-s"];
        assert_eq!(entry["command"], gw.to_string_lossy().as_ref());
        let args: Vec<&str> = entry["args"].as_array().unwrap().iter().map(|a| a.as_str().unwrap()).collect();
        let at = |flag: &str| args.iter().position(|a| *a == flag).unwrap();
        assert_eq!(args[at("--reads") + 1], "look", "only declared reads; a write or an undeclared tool is a change");
        assert_eq!(args[at("--env") + 1], "KEEP");
        let mode = root.join("gateway/notes/mode");
        assert_eq!(fs::read_to_string(&mode).unwrap(), "normal");
        profile.set_ai_paused(true).unwrap();
        assert_eq!(fs::read_to_string(&mode).unwrap(), "read-only");
        profile.set_ai_paused(false).unwrap();
        assert_eq!(fs::read_to_string(&mode).unwrap(), "normal");
        let _ = fs::remove_dir_all(root);
    }

}

/// The engine's name prefix for a module server's tools: `mcp__<module>_<server>_` with hyphens as underscores.
pub fn tool_prefix(module_id: &str, server: &str) -> String {
    format!("mcp__{}_{}_", module_id.replace('-', "_"), server.replace('-', "_"))
}

/// Which servers of these modules have not shown a tool yet, as `(module name, server)`.
pub fn servers_not_ready(modules: &[Module], tools: &[String]) -> Vec<(String, String)> {
    let mut waiting = Vec::new();
    for module in modules {
        for server in &module.manifest.servers {
            let prefix = tool_prefix(&module.manifest.id, &server.name);
            if !tools.iter().any(|t| t.starts_with(&prefix)) {
                waiting.push((module.manifest.name.clone(), server.name.clone()));
            }
        }
    }
    waiting
}

#[cfg(test)]
mod readiness_tests {
    use super::*;

    #[test]
    fn a_server_is_ready_once_one_of_its_tools_is_listed() {
        let manifest: Manifest = serde_json::from_str(r#"{"schema":1,"id":"my-mod","name":"My Module","version":"1.0.0","publisher":"P","servers":[{"name":"calc-it","command":"x"},{"name":"data","command":"y"}]}"#).unwrap();
        let modules = vec![Module { manifest, dir: "/tmp/my-mod".into() }];
        let none: Vec<String> = vec!["read".into(), "bash".into()];
        assert_eq!(servers_not_ready(&modules, &none).len(), 2);
        let one: Vec<String> = vec!["mcp__my_mod_calc_it_add".into()];
        assert_eq!(servers_not_ready(&modules, &one), vec![("My Module".to_owned(), "data".to_owned())]);
        let both: Vec<String> = vec!["mcp__my_mod_calc_it_add".into(), "mcp__my_mod_data_q".into()];
        assert!(servers_not_ready(&modules, &both).is_empty());
        assert_eq!(tool_prefix("my-mod", "calc-it"), "mcp__my_mod_calc_it_");
    }
}
