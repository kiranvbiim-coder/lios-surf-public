//! A connected Company as an ordinary host-made Suite folder (`modules/company-<id>/module.json`), so the engine, "Pause AI",
//! read-only workspaces and the audit trail all treat it exactly as they treat any Suite. The contract
//! for each tool is derived from what this Company told us at connect time (never from anything the model says): reads and changes
//! go through (a change is reported in words from Pi's nouns, no card), nothing is undoable unless Company says so (it says nothing today),
//! and a tool Company marks as acting outside Company counts as reaching the outside world.

use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::capabilities::Noun;

/// The one server a Company Suite has; the engine names its tools `mcp__company_<id>_api_<tool>`.
pub const SERVER: &str = "api";

pub fn module_id(id: &str) -> String {
    format!("company-{id}")
}

/// A short id is eight lowercase hex digits. Nothing else is ever used as a folder or store name.
pub fn valid_id(id: &str) -> bool {
    id.len() == 8
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Tools Pi never gives the AI, whatever Company lists for this connection (design note G: `agent.delegate`, `sandbox.exec` and
/// `outside.action` stay out unless a later, explicit Pi decision adds them). Matches Company's dotted id (`agent.delegate`,
/// `lios.agent.delegate`) or its MCP name (`sandbox_exec`), and the whole family under each prefix.
pub fn withheld(id_or_name: &str) -> bool {
    let norm: String = id_or_name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .collect();
    let bare = norm.strip_prefix("lios_").unwrap_or(&norm);
    ["agent_", "sandbox_", "outside_"]
        .iter()
        .any(|family| bare.starts_with(family))
}

/// One tool as Company listed it at connect time.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredTool {
    /// The tool's MCP name (`lios_client_read`).
    pub name: String,
    /// Company's dotted id (`lios.client.read`).
    pub id: String,
    pub change: bool,
    pub external: bool,
}

/// What is kept about a connected Company, apart from the token: the facts shown to the person and the tools to derive contracts from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Registered {
    pub id: String,
    pub company_name: String,
    pub address: String,
    pub connection_name: String,
    pub can_change: bool,
    pub acts_as: String,
    pub expires_at: Option<String>,
    pub company_version: String,
    pub tools: Vec<StoredTool>,
}

fn area(tool_id: &str) -> String {
    match Noun::of_tool(tool_id) {
        Some(noun) => noun.plural().to_string(),
        None => tool_id
            .split('.')
            .nth(1)
            .unwrap_or("records")
            .replace('_', " "),
    }
}

/// "Change projects and tasks in Acme Ltd" (what the card and the step line say).
pub fn title(company: &str, tool: &StoredTool) -> String {
    if tool.id == "lios.pi.changes" {
        return format!("Check a change waiting for approval in {company}");
    }
    format!(
        "{} {} in {company}",
        if tool.change { "Change" } else { "Look at" },
        area(&tool.id)
    )
}

fn host_of(address: &str) -> Option<String> {
    let rest = address.split_once("://").map_or(address, |(_, rest)| rest);
    let host = rest.split(['/', ':']).next()?.to_string();
    let ok = host.contains('.')
        && !host.starts_with(['.', '-'])
        && !host.ends_with(['.', '-'])
        && host
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-');
    ok.then_some(host)
}

/// The `module.json` of a connected Company. `command` is this app's own binary and `registry` the folder holding the non-secret
/// registry, so the server the engine starts is `<app> company-bridge <id> <registry>`.
pub fn module_json(entry: &Registered, command: &Path, registry: &Path) -> Value {
    let company = &entry.company_name;
    let mut tools = serde_json::Map::new();
    let mut display = serde_json::Map::new();
    for tool in &entry.tools {
        let title = title(company, tool);
        let verb = if tool.change {
            ("Changing", "Changed")
        } else {
            ("Looking at", "Looked at")
        };
        let what = title
            .split_once(' ')
            .map_or(title.as_str(), |(_, rest)| rest)
            .to_string();
        let mut contract = json!({
            "access": if tool.change { "write" } else { "read" },
            "reach": if tool.external { "outside-world" } else { "network" },
            "doing": format!("{} {what}", verb.0),
            "done": format!("{} {what}", verb.1),
        });
        if tool.change {
            // Company's tools carry no way to take a change back, so none is promised; the card says so.
            contract["undo"] = json!("none");
        }
        tools.insert(tool.name.clone(), contract);
        display.insert(tool.name.clone(), json!({ "title": title }));
    }
    let network: Vec<String> = host_of(&entry.address).into_iter().collect();
    json!({
        "schema": 1,
        "id": module_id(&entry.id),
        "name": format!("{company} (Company)"),
        "version": "1.0.0",
        "description": format!(
            "Your company's own LiOS Company{}. Connected by your admin as '{}', acting as {}.",
            if entry.company_version.is_empty() { String::new() } else { format!(" (version {})", entry.company_version) },
            entry.connection_name, entry.acts_as
        ),
        "publisher": company,
        "permissions": { "network": network },
        "servers": [{
            "name": SERVER,
            "command": command.to_string_lossy(),
            "args": ["company-bridge", entry.id, registry.to_string_lossy()],
        }],
        "display": display,
        "tools": tools,
    })
}
