//! Who provides what, and what a Suite's own screens may do (rows 1.12 and 1.18 of the plan).
//!
//! **One provider per capability.** A manifest lists the capabilities it is the provider of (`finance.calc`). Two enabled
//! Suites never provide the same one: the host refuses to switch a second one on, with a plain sentence and an explicit
//! "Use this one instead" action that switches the other off and this one on in one step. A *family* of capabilities can be
//! reserved to one Suite (`finance.*` belongs to the Suite `finance`): any other package that claims one, for example a pack
//! that re-provides the finance base tools, fails `lios-sign conform` and is never installed or loaded.
//!
//! **No direct paths.** A screen action goes through a tool or says in plain words why only a person may do it.

use std::collections::BTreeSet;

use crate::{
    lifecycle::LifecycleError,
    modules::{Manifest, ScreenAction, valid_capability, valid_name},
    profile::Profile,
    signing::TrustStore,
};

/// Capability families that belong to exactly one Suite: `(family, the only Suite id that may provide it)`.
/// A family is the part before the first dot.
pub const RESERVED_FAMILIES: &[(&str, &str)] = &[("finance", "finance")];

/// The words on the button that swaps one provider for another.
pub const SWAP_LABEL: &str = "Use this one instead";

/// The part of a capability before the first dot (`finance` in `finance.calc`).
pub fn family(capability: &str) -> &str {
    capability.split('.').next().unwrap_or("")
}

/// A capability another Suite already provides.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Taken {
    pub capability: String,
    pub holder_id: String,
    pub holder_name: String,
}

impl Taken {
    /// The sentence the Suites screen shows for a Suite that was left out.
    pub fn sentence(&self) -> String {
        format!(
            "it provides '{}', which the Suite '{}' already provides (only one Suite can; switch one of them off)",
            self.capability, self.holder_id
        )
    }
}

/// Whether `candidate` claims a capability one of `others` (Suites that are enabled and loaded) already provides.
pub fn capability_conflict<'a>(
    candidate: &Manifest,
    others: impl IntoIterator<Item = &'a Manifest>,
) -> Option<Taken> {
    let others: Vec<&Manifest> = others.into_iter().filter(|o| o.id != candidate.id).collect();
    candidate.provides.iter().find_map(|capability| {
        others.iter().find(|o| o.provides.contains(capability)).map(|o| Taken {
            capability: capability.clone(),
            holder_id: o.id.clone(),
            holder_name: o.name.clone(),
        })
    })
}

// ---- what a manifest may declare ----

/// Everything wrong with `provides` and `screens` in one manifest, each starting with where it is.
pub fn declaration_errors(manifest: &Manifest) -> Vec<String> {
    let mut errors = Vec::new();
    let mut provided = BTreeSet::new();
    for (i, capability) in manifest.provides.iter().enumerate() {
        if !valid_capability(capability) {
            errors.push(format!(
                "provides[{i}]: '{capability}' must be two or more lowercase words joined by dots, such as finance.calc"
            ));
            continue;
        }
        if !provided.insert(capability) {
            errors.push(format!("provides[{i}]: '{capability}' is listed twice"));
        }
        if let Some((fam, owner)) = RESERVED_FAMILIES.iter().find(|(fam, _)| *fam == family(capability)) {
            if manifest.id != *owner {
                errors.push(format!(
                    "provides[{i}]: '{capability}' belongs to the Suite '{owner}': every '{fam}.' capability is kept for it, so a Suite named '{}' cannot provide it (a pack that adds to '{owner}' must not claim what '{owner}' already does)",
                    manifest.id
                ));
            }
        }
    }
    errors.extend(screen_errors(manifest));
    errors
}

fn screen_errors(manifest: &Manifest) -> Vec<String> {
    let mut errors = Vec::new();
    let tool_names: Vec<&str> = manifest.tools.keys().filter(|k| !k.contains('*')).map(String::as_str).collect();
    let mut screen_ids = BTreeSet::new();
    for (s, screen) in manifest.screens.iter().enumerate() {
        if !valid_name(&screen.id) {
            errors.push(format!("screens[{s}].id: '{}' must be 1-40 lowercase letters, digits or '-'", screen.id));
        } else if !screen_ids.insert(&screen.id) {
            errors.push(format!("screens[{s}].id: '{}' is listed twice", screen.id));
        }
        if screen.title.trim().is_empty() {
            errors.push(format!("screens[{s}].title: must not be empty"));
        } else if let Some(why) = plain_problem(&screen.title, &tool_names) {
            errors.push(format!("screens[{s}].title: '{}' {why}", screen.title));
        }
        if let Some(panel) = &screen.panel {
            if let Some(why) = panel_entry_problem(&panel.entry) {
                errors.push(format!("screens[{s}].panel.entry: '{}' {why}", panel.entry));
            }
        }
        let mut action_ids = BTreeSet::new();
        for (a, action) in screen.actions.iter().enumerate() {
            errors.extend(action_errors(manifest, &tool_names, &format!("screens[{s}].actions[{a}]"), action, &mut action_ids));
        }
    }
    if manifest.screens.iter().filter(|s| s.panel.is_some()).count() > MOST_PANELS {
        errors.push(format!("screens: a Suite may bring at most {MOST_PANELS} pages beside the chat"));
    }
    errors
}

/// The most pages one Suite may show beside the chat (each is a tab).
pub const MOST_PANELS: usize = 4;

/// Why a page's address inside the Suite's folder cannot be used, or `None`. The address is checked again, against the real
/// folder, each time a file is served; this keeps a manifest that could never work from being installed.
pub fn panel_entry_problem(entry: &str) -> Option<String> {
    if entry.is_empty() {
        return Some("must not be empty".into());
    }
    if entry.chars().count() > 120 {
        return Some("is too long (120 letters at most)".into());
    }
    if entry.starts_with('/') || entry.contains(':') {
        return Some("must be relative to the Suite's folder (panel/index.html)".into());
    }
    if let Some(c) = entry.chars().find(|c| matches!(c, '\\' | '%' | '?' | '#') || c.is_control()) {
        return Some(format!("may not contain '{c}'"));
    }
    let parts: Vec<&str> = entry.split('/').collect();
    if parts.iter().any(|p| p.is_empty()) {
        return Some("has an empty part (two slashes in a row)".into());
    }
    if parts.contains(&"..") {
        return Some("may not use '..' to leave its folder".into());
    }
    if parts.contains(&".") {
        return Some("may not use '.' in the address".into());
    }
    if parts.len() < 2 {
        return Some("must be inside a folder of its own (panel/index.html), so the Suite's other files are never shown".into());
    }
    if !(entry.ends_with(".html") || entry.ends_with(".htm")) {
        return Some("must be a .html page".into());
    }
    None
}

fn action_errors<'a>(
    manifest: &Manifest,
    tool_names: &[&str],
    at: &str,
    action: &'a ScreenAction,
    ids: &mut BTreeSet<&'a String>,
) -> Vec<String> {
    let mut errors = Vec::new();
    if !valid_name(&action.id) {
        errors.push(format!("{at}.id: '{}' must be 1-40 lowercase letters, digits or '-'", action.id));
    } else if !ids.insert(&action.id) {
        errors.push(format!("{at}.id: '{}' is listed twice on this screen", action.id));
    }
    if action.title.trim().is_empty() {
        errors.push(format!("{at}.title: must not be empty"));
    } else if action.title.trim().chars().count() > 40 {
        errors.push(format!("{at}.title: '{}' is too long for a button (40 letters at most)", action.title));
    } else if let Some(why) = plain_problem(&action.title, tool_names) {
        errors.push(format!("{at}.title: '{}' {why}", action.title));
    }
    match (&action.tool, &action.human_only) {
        (Some(tool), None) => {
            if !manifest.tools.contains_key(tool) || tool.contains('*') {
                errors.push(format!(
                    "{at}.tool: '{tool}' is not a tool this Suite declares in tools (a screen may only do what the AI can do through a tool)"
                ));
            }
        }
        (None, Some(why)) => {
            if why.trim().is_empty() {
                errors.push(format!("{at}.humanOnly: must say why only a person may do this"));
            } else if let Some(problem) = reason_problem(why, tool_names) {
                errors.push(format!("{at}.humanOnly: '{why}' {problem}"));
            }
        }
        (Some(_), Some(_)) => errors.push(format!("{at}: give a tool or humanOnly, not both")),
        (None, None) => errors.push(format!(
            "{at}: '{}' needs a tool the AI can use for it, or humanOnly with the reason only a person may do it",
            action.id
        )),
    }
    errors
}

/// Words that belong to the machinery, not to a person.
const JARGON: &[&str] = &[
    "api", "json", "mcp", "endpoint", "stdout", "stderr", "http", "https", "sql", "regex", "uuid", "payload", "schema", "tool", "tools",
    "server", "servers", "gateway", "daemon", "null", "undefined",
];

/// Why `text` is not in words a person would use on a button or in a reason, or `None` when it is. Rejects code-looking
/// characters, paths and addresses, snake_case or camelCase names, one of the Suite's own tool names, and machinery words.
pub fn plain_problem(text: &str, tool_names: &[&str]) -> Option<String> {
    if let Some(c) = text.chars().find(|c| matches!(c, '{' | '}' | '<' | '>' | '[' | ']' | '\\' | '`' | '|' | '_' | '$' | '/' | '=' | '@' | '#')) {
        return Some(format!("is not in plain words (it has '{c}', which belongs to code, not to a sentence)"));
    }
    // A tool name with a hyphen in it (`bond-price`) is a name from code; a one-word tool name is an ordinary word and is let through.
    let lowered = text.to_lowercase();
    if let Some(t) = tool_names.iter().find(|t| t.contains('-') && lowered.contains(&t.to_lowercase())) {
        return Some(format!("is not in plain words (it names the tool '{t}'; say what it does instead)"));
    }
    for word in text.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()) {
        let lower = word.to_lowercase();
        if JARGON.contains(&lower.as_str()) {
            return Some(format!("is not in plain words ('{word}' is a word for the machinery, not for a person)"));
        }
        let mut chars = word.chars();
        chars.next();
        let rest: Vec<char> = chars.collect();
        if rest.windows(2).any(|w| w[0].is_lowercase() && w[1].is_uppercase()) {
            return Some(format!("is not in plain words ('{word}' looks like a name from code)"));
        }
    }
    None
}

/// The extra rules for a human-only reason: a real sentence (three words or more, starting with a capital letter), in plain words.
pub fn reason_problem(reason: &str, tool_names: &[&str]) -> Option<String> {
    let reason = reason.trim();
    if reason.chars().count() > 160 {
        return Some("is too long for a reason (160 letters at most): say it in one sentence".into());
    }
    if reason.split_whitespace().count() < 3 || !reason.chars().next().is_some_and(char::is_uppercase) {
        return Some("is not a sentence: say why only a person may do it, in words, starting with a capital letter (Only the client can accept a quote.)".into());
    }
    plain_problem(reason, tool_names)
}

// ---- the host side: who provides what right now ----

/// A Suite that already holds a capability the one being switched on would also provide.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Holder {
    pub id: String,
    pub name: String,
    pub capabilities: Vec<String>,
}

/// Switching `suite_id` on would give a capability to two Suites.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProviderConflict {
    pub suite_id: String,
    pub suite_name: String,
    pub holders: Vec<Holder>,
}

impl ProviderConflict {
    fn holder_names(&self) -> String {
        let names: Vec<&str> = self.holders.iter().map(|h| h.name.as_str()).collect();
        match names.as_slice() {
            [one] => (*one).to_owned(),
            [rest @ .., last] => format!("{} and {last}", rest.join(", ")),
            [] => String::new(),
        }
    }

    /// The plain sentence for the person, naming the swap. The capability's own name is for developers and is not in it.
    pub fn sentence(&self) -> String {
        format!(
            "{} can't be switched on while {} is on: both do the same job, and only one Suite can. Choose \"{SWAP_LABEL}\" to switch {} off and {} on.",
            self.suite_name,
            self.holder_names(),
            self.holder_names(),
            self.suite_name
        )
    }
}

impl std::fmt::Display for ProviderConflict {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.sentence())
    }
}

impl Profile {
    /// What stops `suite_id` being switched on: other enabled, working Suites that already provide one of its capabilities.
    /// `None` when nothing does (or the Suite is not valid, which is a different problem, reported on its own).
    pub fn provider_conflict(&self, suite_id: &str) -> Option<ProviderConflict> {
        let dir = self.modules_dir().join(suite_id);
        let me = crate::modules::load_folder(&dir).ok()?.manifest;
        if me.provides.is_empty() {
            return None;
        }
        let mut off = self.disabled_modules();
        off.push(suite_id.to_owned());
        let running = self.plan_at(&TrustStore::builtin(), self.licence_today(), &off).modules;
        let holders: Vec<Holder> = running
            .iter()
            .filter(|m| m.manifest.id != me.id)
            .filter_map(|m| {
                let shared: Vec<String> = m.manifest.provides.iter().filter(|c| me.provides.contains(c)).cloned().collect();
                (!shared.is_empty()).then(|| Holder { id: m.manifest.id.clone(), name: m.manifest.name.clone(), capabilities: shared })
            })
            .collect();
        (!holders.is_empty()).then_some(ProviderConflict { suite_id: me.id, suite_name: me.name, holders })
    }

    /// The "Use this one instead" action: switches `suite_id` on and every Suite that holds one of its capabilities off, in one
    /// step. Returns the names of the Suites that were switched off.
    pub fn use_suite_instead(&self, suite_id: &str) -> Result<Vec<String>, LifecycleError> {
        if !self.modules_dir().join(suite_id).is_dir() {
            return Err(LifecycleError::NotInstalled(suite_id.to_owned()));
        }
        let holders = self.provider_conflict(suite_id).map(|c| c.holders).unwrap_or_default();
        let mut disabled = self.disabled_modules();
        disabled.retain(|d| d != suite_id);
        disabled.extend(holders.iter().map(|h| h.id.clone()));
        self.write_disabled(disabled)?;
        self.sync_modules()?;
        Ok(holders.into_iter().map(|h| h.name).collect())
    }
}
