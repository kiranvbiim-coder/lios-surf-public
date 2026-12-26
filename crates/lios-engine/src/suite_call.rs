//! The one call from a screen of LiOS-Surf, or of a Suite's page, to a Suite's tool (docs/FINANCE.md J4). It goes the road of the AI's own call: the same prompt the
//! engine would give the host is read by [`govern::govern`], so Pause AI, the licence, "Only talk" and the Suite's own contract hold for a button as they do for the AI.

use serde::Serialize;
use serde_json::{Value, json};

use crate::{
    govern::{self, Change, Governance, Governed},
    modules::Module,
};

/// The finance add-on, the one Suite LiOS-Surf's own screens call.
pub const FINANCE: &str = "finance";
/// Only the Suite of this name that carries our verified signature is the finance add-on: somebody else's of the same id never feeds our own screens.
pub const FINANCE_PUBLISHER: &str = "Limuria Intelligence LLP";

pub const NOT_ON: &str = "This Suite isn't on, so its page can't do anything. Switch it on in Suites.";
pub const PAUSED: &str = "The AI is paused, so nothing can be changed right now. Turn Pause AI off to make changes.";
pub const NOT_ALLOWED: &str = "This page can't do that. A page can only do what its own buttons are listed for.";
pub const CHECK_FAILED: &str = "This change couldn't be checked, so nothing was changed.";

/// Whether this verified publisher is ours. A debug build also takes a developer's key (`LIOS_DEV_TRUST_KEYS`, see `signing.rs`): a test add-on, and the screen says so.
/// A release build knows one publisher only.
pub fn finance_signer(publisher: Option<&str>) -> Option<FinanceSigner> {
    match publisher {
        Some(FINANCE_PUBLISHER) => Some(FinanceSigner::Ours),
        #[cfg(debug_assertions)]
        Some(p) if p.ends_with(" (developer key)") => Some(FinanceSigner::Test),
        _ => None,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FinanceSigner {
    Ours,
    Test,
}

/// What the host does with such a call.
#[derive(Debug, Clone, PartialEq)]
pub enum Verdict {
    /// Run it now (a read, or a change: no question either way; `snapshot` asks for a copy of the Suite's data first).
    Run { snapshot: bool, change: Option<Change> },
    /// Do not run it, and say this.
    Refuse(String),
}

/// The prompt the engine would give the host for this call: the one [`govern::govern`] reads.
fn prompt_for(module: &Module, tool: &str, args: &Value) -> Option<String> {
    let server = module.manifest.servers.first()?;
    Some(format!(
        "Allow tool: mcp__{}_{}_{tool}\nOrigin: MCP server tool\nArguments: {}",
        module.manifest.id.replace('-', "_"),
        server.name.replace('-', "_"),
        args
    ))
}

/// Only a tool the Suite declares by its own name: a tool nobody has described is not run on a guess.
/// `govern` is the contract check (the host's own `Permissions::govern`, or a test's stand-in).
pub fn decide(gov: &Governance, govern: impl FnOnce(&str) -> Governed, suite_id: &str, tool: &str, args: &Value) -> Verdict {
    let Some(module) = gov.modules.iter().find(|m| m.manifest.id == suite_id) else {
        return Verdict::Refuse(NOT_ON.into());
    };
    if tool.contains('*') || !module.manifest.tools.contains_key(tool) {
        return Verdict::Refuse(NOT_ALLOWED.into());
    }
    let Some(prompt) = prompt_for(module, tool, args) else { return Verdict::Refuse(CHECK_FAILED.into()) };
    match govern(&prompt) {
        Governed::Approve { change } => {
            let snapshot = change.as_ref().is_some_and(|c| c.snapshot);
            Verdict::Run { snapshot, change }
        }
        Governed::Deny { message, .. } => Verdict::Refuse(if govern::is_product_lapse_message(&message) { message } else { PAUSED.into() }),
        // A Suite with no contract cannot be told apart from a change: nothing is done on a guess.
        Governed::NotCovered => Verdict::Refuse(CHECK_FAILED.into()),
    }
}

/// What a screen gets: `{ ok, data, source, note }`, or `{ ok: false, reason, whatToDo }`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(untagged)]
pub enum Reply {
    #[serde(rename_all = "camelCase")]
    Done { ok: bool, data: Value, source: Value, note: Option<String> },
    #[serde(rename_all = "camelCase")]
    Not { ok: bool, reason: String, what_to_do: String },
}

pub fn not(reason: &str, what_to_do: &str) -> Reply {
    Reply::Not { ok: false, reason: reason.into(), what_to_do: what_to_do.into() }
}

/// Puts words before the note of an answer that has numbers, so the screen shows them beside the numbers.
pub fn also_say(reply: Reply, words: &str) -> Reply {
    match reply {
        Reply::Done { ok, data, source, note } => Reply::Done { ok, data, source, note: Some(note.map_or_else(|| words.to_owned(), |n| format!("{words} {n}"))) },
        other => other,
    }
}

/// What the tool answered. Where it says `data`, `source` and `note` itself they are taken as they are; otherwise all it said is the data and there is no source.
pub fn reply(ok: bool, text: &str, data: Option<Value>) -> Reply {
    let mut data = data.unwrap_or_else(|| Value::String(text.into()));
    let said = |key: &str| data.get(key).and_then(Value::as_str).map(str::to_owned);
    if !ok || data.get("ok") == Some(&Value::Bool(false)) {
        let reason = said("reason").unwrap_or_else(|| text.to_owned());
        return not(&reason, &said("whatToDo").unwrap_or_default());
    }
    let mut note = said("note");
    let source = data.get("source").cloned().unwrap_or_else(|| json!([]));
    // Every number has a source and a date; where the tool named none, the screen says so.
    if source.as_array().is_none_or(Vec::is_empty) {
        note = Some(note.map_or_else(|| "Source not named.".to_owned(), |n| format!("{n} Source not named.")));
    }
    if let Some(inner) = data.get_mut("data") {
        data = inner.take();
    }
    Reply::Done { ok: true, data, source, note }
}
