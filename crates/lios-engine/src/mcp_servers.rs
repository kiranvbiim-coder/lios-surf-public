//! The person's own tool servers (MCP): list, add, switch off and on, remove. The engine keeps them in `mcp.json` files, one for every project
//! of this person (`user`) and one inside a project (`project`); these functions edit those files the way the engine's own `/mcp add`,
//! `/mcp enable`, `/mcp disable` and `/mcp remove` do, keeping every other server and every other key as it was. Suites are NOT listed here:
//! the host owns their own file (`.mcp.json`) and the Suites screen manages them.

use std::{fs, path::Path};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use crate::redact::redact;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Scope {
    /// Every project of this person.
    User,
    /// Only this project.
    Project,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerRow {
    pub name: String,
    pub scope: Scope,
    /// "program" (started on this computer) or "web" (reached at an address).
    pub kind: &'static str,
    /// The command line or the address, with secrets masked.
    pub detail: String,
    pub enabled: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum McpError {
    BadName,
    NoCommand,
    BadAddress,
    Exists,
    Missing,
    Io(String),
}

impl std::fmt::Display for McpError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::BadName => "A server name uses letters, numbers, dashes and underscores only (up to 50).",
            Self::NoCommand => "Say which program starts the server.",
            Self::BadAddress => "A web address starts with http:// or https://.",
            Self::Exists => "A server with that name is already there.",
            Self::Missing => "That server is no longer in the list.",
            Self::Io(e) => return write!(f, "The server list could not be changed: {e}"),
        })
    }
}

/// Where the engine reads the servers of every project of this profile.
pub fn user_file(profile_root: &Path) -> std::path::PathBuf {
    profile_root.join("config/agent/mcp.json")
}

/// Where the engine reads the servers of one project (measured on the pinned engine: its own project folder, nowhere else).
pub fn project_file(project: &Path) -> std::path::PathBuf {
    project.join(".omp/mcp.json")
}

/// A command line as words: spaces separate, single or double quotes keep a word together (`npx -y "my server"`).
pub fn split_words(line: &str) -> Vec<String> {
    let (mut words, mut cur, mut quote, mut any) = (Vec::new(), String::new(), None::<char>, false);
    for c in line.chars() {
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (Some(_), c) => cur.push(c),
            (None, '"' | '\'') => {
                quote = Some(c);
                any = true;
            }
            (None, c) if c.is_whitespace() => {
                if any || !cur.is_empty() {
                    words.push(std::mem::take(&mut cur));
                    any = false;
                }
            }
            (None, c) => cur.push(c),
        }
    }
    if any || !cur.is_empty() {
        words.push(cur);
    }
    words
}

fn io(e: impl std::fmt::Display) -> McpError {
    McpError::Io(redact(&e.to_string()))
}

pub(crate) fn read(path: &Path) -> Result<Map<String, Value>, McpError> {
    match fs::read_to_string(path) {
        Ok(text) if text.trim().is_empty() => Ok(Map::new()),
        Ok(text) => match serde_json::from_str::<Value>(&text) {
            Ok(Value::Object(map)) => Ok(map),
            _ => Err(McpError::Io("the list is damaged, so it was left as it is".into())),
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Map::new()),
        Err(e) => Err(io(e)),
    }
}

pub(crate) fn write(path: &Path, root: Map<String, Value>) -> Result<(), McpError> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(io)?;
    }
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_string_pretty(&Value::Object(root)).map_err(io)? + "\n").map_err(io)?;
    fs::rename(&tmp, path).map_err(io)
}

pub(crate) fn servers_mut(root: &mut Map<String, Value>) -> &mut Map<String, Value> {
    let entry = root.entry("mcpServers").or_insert_with(|| json!({}));
    if !entry.is_object() {
        *entry = json!({});
    }
    entry.as_object_mut().expect("an object")
}

pub(crate) fn valid_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 50 && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// The servers in one file.
pub fn list_file(path: &Path, scope: Scope) -> Vec<ServerRow> {
    let Ok(root) = read(path) else { return Vec::new() };
    let Some(Value::Object(servers)) = root.get("mcpServers") else { return Vec::new() };
    servers
        .iter()
        .map(|(name, cfg)| {
            let web = cfg.get("url").is_some() || matches!(cfg.get("type").and_then(Value::as_str), Some("http" | "sse"));
            let detail = if web {
                cfg.get("url").and_then(Value::as_str).unwrap_or_default().to_owned()
            } else {
                let mut parts = vec![cfg.get("command").and_then(Value::as_str).unwrap_or_default().to_owned()];
                parts.extend(cfg.get("args").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).map(str::to_owned));
                parts.join(" ")
            };
            ServerRow { name: name.clone(), scope, kind: if web { "web" } else { "program" }, detail: redact(&detail), enabled: cfg.get("enabled").and_then(Value::as_bool) != Some(false) }
        })
        .collect()
}

pub fn add_program(path: &Path, name: &str, command: &str, args: &[String]) -> Result<(), McpError> {
    if !valid_name(name) {
        return Err(McpError::BadName);
    }
    if command.trim().is_empty() {
        return Err(McpError::NoCommand);
    }
    let mut root = read(path)?;
    let servers = servers_mut(&mut root);
    if servers.contains_key(name) {
        return Err(McpError::Exists);
    }
    let mut cfg = json!({"type": "stdio", "command": command.trim()});
    if !args.is_empty() {
        cfg["args"] = json!(args);
    }
    servers.insert(name.to_owned(), cfg);
    write(path, root)
}

pub fn add_web(path: &Path, name: &str, url: &str) -> Result<(), McpError> {
    if !valid_name(name) {
        return Err(McpError::BadName);
    }
    let url = url.trim();
    let lower = url.to_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) || url.chars().any(char::is_whitespace) || url.len() < 9 {
        return Err(McpError::BadAddress);
    }
    let mut root = read(path)?;
    let servers = servers_mut(&mut root);
    if servers.contains_key(name) {
        return Err(McpError::Exists);
    }
    servers.insert(name.to_owned(), json!({"type": "http", "url": url}));
    write(path, root)
}

pub fn set_enabled(path: &Path, name: &str, on: bool) -> Result<(), McpError> {
    let mut root = read(path)?;
    let cfg = servers_mut(&mut root).get_mut(name).and_then(Value::as_object_mut).ok_or(McpError::Missing)?;
    if on {
        cfg.remove("enabled");
    } else {
        cfg.insert("enabled".into(), json!(false));
    }
    write(path, root)
}

pub fn remove(path: &Path, name: &str) -> Result<(), McpError> {
    let mut root = read(path)?;
    servers_mut(&mut root).remove(name).ok_or(McpError::Missing)?;
    write(path, root)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("lios-mcp-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir.join("mcp.json")
    }

    #[test]
    fn servers_are_added_switched_and_removed_without_touching_anything_else_in_the_file() {
        let path = file("edit");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, r#"{"keep": {"x": 1}, "mcpServers": {"old": {"type": "stdio", "command": "python3", "args": ["a.py", "--key=sk-proj-abcdefghijklmnopqrstuvwxyz012345"], "env": {"K": "v"}}}}"#).unwrap();
        add_program(&path, "notes", "npx", &["-y".into(), "notes-server".into()]).unwrap();
        add_web(&path, "wiki", "https://wiki.example.com/mcp").unwrap();
        let rows = list_file(&path, Scope::User);
        assert_eq!(rows.iter().map(|r| (r.name.as_str(), r.kind, r.enabled)).collect::<Vec<_>>(), vec![("notes", "program", true), ("old", "program", true), ("wiki", "web", true)]);
        assert_eq!(rows[0].detail, "npx -y notes-server");
        assert!(rows[1].detail.starts_with("python3 a.py") && !rows[1].detail.contains("sk-proj-abcdef"), "{}", rows[1].detail);
        assert_eq!(rows[2].detail, "https://wiki.example.com/mcp");
        set_enabled(&path, "old", false).unwrap();
        assert!(!list_file(&path, Scope::User).iter().find(|r| r.name == "old").unwrap().enabled);
        set_enabled(&path, "old", true).unwrap();
        remove(&path, "wiki").unwrap();
        let saved: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(saved["keep"]["x"], 1, "other keys stay");
        assert_eq!(saved["mcpServers"]["old"]["env"]["K"], "v", "a server's own settings stay");
        assert!(saved["mcpServers"]["old"].get("enabled").is_none(), "on is the absence of the flag, as the engine writes it");
        assert!(saved["mcpServers"].get("wiki").is_none());
    }

    #[test]
    fn a_command_line_is_split_into_words_with_quotes_keeping_a_word_together() {
        assert_eq!(split_words("npx -y notes-server"), ["npx", "-y", "notes-server"]);
        assert_eq!(split_words(r#"  python3 "my server.py"  --name 'a b' "" x"#), ["python3", "my server.py", "--name", "a b", "", "x"]);
        assert!(split_words("   ").is_empty());
    }

    #[test]
    fn bad_input_is_refused_in_plain_words_and_a_damaged_list_is_never_overwritten() {
        let path = file("bad");
        assert_eq!(add_program(&path, "bad name", "x", &[]), Err(McpError::BadName));
        assert_eq!(add_program(&path, "ok", "  ", &[]), Err(McpError::NoCommand));
        assert_eq!(add_web(&path, "ok", "ftp://x.example.com"), Err(McpError::BadAddress));
        assert_eq!(add_web(&path, "ok", "https://a b.example.com"), Err(McpError::BadAddress));
        add_program(&path, "ok", "x", &[]).unwrap();
        assert_eq!(add_program(&path, "ok", "y", &[]), Err(McpError::Exists));
        assert_eq!(set_enabled(&path, "nope", false), Err(McpError::Missing));
        assert_eq!(remove(&path, "nope"), Err(McpError::Missing));
        fs::write(&path, "{ not json").unwrap();
        assert!(matches!(add_program(&path, "n", "x", &[]), Err(McpError::Io(_))));
        assert_eq!(fs::read_to_string(&path).unwrap(), "{ not json", "a damaged file is left exactly as it was");
        assert!(list_file(&path, Scope::User).is_empty());
    }
}
