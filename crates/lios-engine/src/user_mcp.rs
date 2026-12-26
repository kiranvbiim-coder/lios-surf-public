//! What the person's own tool servers (`mcp_servers.rs`, the engine's own `mcp.json` files) need beyond list, add, switch and remove:
//! settings and KEYS for a program, and a check that says whether it works and how many tools it gives.
//!
//! * A key's value is typed into the app's secret field and lives in the computer's password store (`secrets.rs`, suite id `mcp-<name>`) and
//!   nowhere else. A program with keys is written into the engine's file as a call to the gateway program, which reads the values from the store
//!   itself and gives them to that server alone (the same road a Suite's keys take). The file holds only the key NAMES, as `--secret-required NAME`;
//!   the screen learns saved or not saved, never a value. So a key never passes through the engine, the file, or this program's command lines.
//! * Settings (a folder, a region) are plain `env` entries of the engine's file. A setting whose name or value looks like a key is refused.
//! * The check starts the server the way the engine would (same command, same environment, through the gateway when it has keys) and asks it
//!   (initialize, tools/list): ok with its tool names, or the plain reason it is not.

use std::{collections::BTreeMap, path::Path, time::Duration};

use serde::Serialize;
use serde_json::{Value, json};

use crate::{
    doctor::check_command,
    mcp_servers::{McpError, read, servers_mut, valid_name, write},
    modules::gateway_path,
    profile::Profile,
    secrets::SuiteSecretStore,
};

const SECRET_NAME_PARTS: [&str; 7] = ["KEY", "TOKEN", "SECRET", "PASSWORD", "PASSWD", "CREDENTIAL", "AUTH"];

/// The store's suite id for a server's keys.
pub fn suite_id(name: &str) -> String {
    format!("mcp-{name}")
}

fn valid_variable(name: &str) -> bool {
    let mut chars = name.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_') && name.len() <= 64 && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

pub(crate) fn secret_looking_name(name: &str) -> bool {
    let upper = name.to_ascii_uppercase();
    SECRET_NAME_PARTS.iter().any(|p| upper.contains(p))
}

/// Plain words for whatever is wrong with the settings, keys and arguments of a program, or nothing.
pub fn check_program(command: &str, args: &[String], env: &BTreeMap<String, String>, keys: &[String]) -> Result<(), String> {
    if command.trim().is_empty() || command.contains('\n') {
        return Err("Say which program starts the server.".into());
    }
    // A folder of the person is no key: most servers for files are started with one.
    let clean = |t: &str| crate::redact::without_codes(t) == t;
    if args.iter().any(|a| a.contains('\n')) {
        return Err("An argument cannot have more than one line.".into());
    }
    if !args.iter().all(|a| clean(a)) {
        return Err("An argument looks like a key or a password. Add keys as keys, not as arguments.".into());
    }
    for (name, value) in env {
        if !valid_variable(name) {
            return Err(format!("'{name}' is not a usable setting name."));
        }
        if secret_looking_name(name) {
            return Err(format!("'{name}' looks like a key. Add it as a key instead, so it is kept in the password store and not shown."));
        }
        if value.contains('\n') || !clean(value) {
            return Err(format!("The value of '{name}' looks like a key or a password. Add it as a key instead."));
        }
    }
    for key in keys {
        if !valid_variable(key) {
            return Err(format!("'{key}' is not a usable key name."));
        }
        if env.contains_key(key) {
            return Err(format!("'{key}' is both a setting and a key."));
        }
    }
    Ok(())
}

/// The names of the keys an entry of the engine's file asks the gateway for (`--secret-required NAME`), in order.
pub fn entry_keys(entry: &Value) -> Vec<String> {
    let args: Vec<&str> = entry["args"].as_array().map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
    args.windows(2).filter(|w| w[0] == "--secret-required" || w[0] == "--secret").map(|w| w[1].to_owned()).collect()
}

/// The entry for the engine's file: the program as it is, or (with keys) the gateway program wrapped around it.
fn entry_for(profile: &Profile, name: &str, command: &str, args: &[String], env: &BTreeMap<String, String>, keys: &[String]) -> Result<Value, String> {
    let env_json: serde_json::Map<String, Value> = env.iter().map(|(k, v)| (k.clone(), Value::String(v.clone()))).collect();
    if keys.is_empty() {
        let mut entry = json!({"type": "stdio", "command": command.trim()});
        if !args.is_empty() {
            entry["args"] = json!(args);
        }
        if !env_json.is_empty() {
            entry["env"] = Value::Object(env_json);
        }
        return Ok(entry);
    }
    let gateway = gateway_path().ok_or("The app's safety layer is missing, so a server with keys cannot start. Reinstall LiOS-Surf.")?;
    let id = suite_id(name);
    profile.write_gateway_mode(&id);
    let mut wrapped: Vec<String> = vec!["--server".into(), name.to_owned(), "--state".into(), profile.suite_state_dir(&id).to_string_lossy().into_owned(), "--reads".into(), String::new()];
    for key in env.keys() {
        wrapped.push("--env".into());
        wrapped.push(key.clone());
    }
    wrapped.push("--suite".into());
    wrapped.push(id);
    for key in keys {
        wrapped.push("--secret-required".into());
        wrapped.push(key.clone());
    }
    if crate::secrets::dev_store_selected() {
        wrapped.push("--secrets-from".into());
        wrapped.push("dev-env".into());
    }
    wrapped.push("--".into());
    wrapped.push(command.trim().to_owned());
    wrapped.extend(args.iter().cloned());
    let mut entry = json!({"type": "stdio", "command": gateway.to_string_lossy(), "args": wrapped});
    if !env_json.is_empty() {
        entry["env"] = Value::Object(env_json);
    }
    Ok(entry)
}

/// Adds a program with settings and keys to the engine's file (`path`). The values of the keys are saved separately, by the secret field.
pub fn add_program_with_keys(profile: &Profile, path: &Path, name: &str, command: &str, args: &[String], env: &BTreeMap<String, String>, keys: &[String]) -> Result<(), String> {
    if !valid_name(name) {
        return Err(McpError::BadName.to_string());
    }
    check_program(command, args, env, keys)?;
    let entry = entry_for(profile, name, command, args, env, keys)?;
    let mut root = read(path).map_err(|e| e.to_string())?;
    let servers = servers_mut(&mut root);
    if servers.contains_key(name) {
        return Err(McpError::Exists.to_string());
    }
    servers.insert(name.to_owned(), entry);
    write(path, root).map_err(|e| e.to_string())
}

/// The entry of one server in one file, if there is one.
pub fn entry_of(path: &Path, name: &str) -> Option<Value> {
    read(path).ok()?.get("mcpServers")?.get(name).cloned()
}

/// Deletes the keys saved for a server (call when the server is removed). Safe when it has none.
pub fn forget_keys(profile: &Profile, path: &Path, name: &str, store: &dyn SuiteSecretStore) {
    if let Some(entry) = entry_of(path, name) {
        for key in entry_keys(&entry) {
            crate::unwaited::or_log(&format!("delete the saved key {key} of the removed server {name}"), store.delete(&suite_id(name), &key));
        }
        crate::unwaited::clear_scratch(&profile.suite_state_dir(&suite_id(name)));
    }
}

/// Which of a server's keys are saved: names and yes/no only.
pub fn key_states(path: &Path, name: &str, store: &dyn SuiteSecretStore) -> Vec<(String, bool)> {
    let Some(entry) = entry_of(path, name) else { return Vec::new() };
    entry_keys(&entry).into_iter().map(|k| { let set = matches!(store.get(&suite_id(name), &k), Ok(Some(_))); (k, set) }).collect()
}

/// What a server said when it was started and asked for its tools.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ServerStatus {
    pub name: String,
    /// "off", "needs-keys", "ok", "broken" or "web" (an address: nothing here starts it).
    pub state: String,
    pub tools: Vec<String>,
    /// Plain words, masked.
    pub problem: Option<String>,
    /// Key names that are not saved yet.
    pub missing_keys: Vec<String>,
}

/// Starts one server the way the engine would and asks it what it offers. Keys are read by the gateway program, never here.
pub fn check_entry(profile: &Profile, path: &Path, name: &str, store: &dyn SuiteSecretStore, timeout: Duration) -> ServerStatus {
    let status = |state: &str, tools: Vec<String>, problem: Option<String>, missing: Vec<String>| ServerStatus {
        name: name.to_owned(), state: state.into(), tools, problem: problem.map(|p| crate::redact::redact(&p)), missing_keys: missing,
    };
    let Some(entry) = entry_of(path, name) else { return status("broken", vec![], Some("That server is not in the list.".into()), vec![]) };
    if entry.get("enabled").and_then(Value::as_bool) == Some(false) {
        return status("off", vec![], None, vec![]);
    }
    if entry.get("url").is_some() || matches!(entry["type"].as_str(), Some("http" | "sse")) {
        return status("web", vec![], None, vec![]);
    }
    let missing: Vec<String> = key_states(path, name, store).into_iter().filter(|(_, set)| !set).map(|(k, _)| k).collect();
    if !missing.is_empty() {
        return status("needs-keys", vec![], Some("Save the keys it needs first.".into()), missing);
    }
    let program = entry["command"].as_str().unwrap_or_default().to_owned();
    let args: Vec<String> = entry["args"].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_owned)).collect()).unwrap_or_default();
    let env: Vec<(String, String)> = entry["env"].as_object().map(|o| o.iter().filter_map(|(k, v)| v.as_str().map(|v| (k.clone(), v.to_owned()))).collect()).unwrap_or_default();
    let report = check_command(name, &program, &args, &env, Some(profile), timeout);
    if report.ok {
        status("ok", report.tools, None, vec![])
    } else {
        let tail = report.stderr_tail.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("").to_owned();
        let why = report.error.unwrap_or_else(|| "it did not start".into());
        status("broken", vec![], Some(if tail.is_empty() { why } else { format!("{why} ({tail})") }), vec![])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_secret_cannot_be_typed_as_a_plain_setting_or_an_argument() {
        let none = BTreeMap::new();
        assert!(check_program("/bin/echo", &[], &none, &[]).is_ok());
        assert!(check_program("", &[], &none, &[]).is_err());
        let mut env = BTreeMap::new();
        env.insert("API_KEY".to_owned(), "whatever".to_owned());
        assert!(check_program("x", &[], &env, &[]).unwrap_err().contains("Add it as a key"));
        let mut env = BTreeMap::new();
        env.insert("REGION".to_owned(), "sk-proj-abcdefghijklmnopqrstuvwxyz012345".to_owned());
        assert!(check_program("x", &[], &env, &[]).unwrap_err().contains("looks like a key"));
        assert!(check_program("x", &["/Users/kim/notes".into(), "/home/kim/notes".into()], &none, &[]).is_ok(), "a folder of the person");
        assert!(check_program("x", &["--token=sk-proj-abcdefghijklmnopqrstuvwxyz012345".into()], &none, &[]).is_err());
        let mut env = BTreeMap::new();
        env.insert("REGION".to_owned(), "eu-west-1".to_owned());
        assert!(check_program("x", &[], &env, &["NOTES_API_KEY".into()]).is_ok());
        assert!(check_program("x", &[], &env, &["bad name".into()]).is_err());
    }

    #[test]
    fn the_names_of_a_wrapped_servers_keys_are_read_back_from_the_engines_file() {
        let entry = json!({"type": "stdio", "command": "/g", "args": ["--server", "n", "--suite", "mcp-n", "--secret-required", "A_KEY", "--secret-required", "B_KEY", "--", "prog"]});
        assert_eq!(entry_keys(&entry), ["A_KEY", "B_KEY"]);
        assert!(entry_keys(&json!({"command": "prog"})).is_empty());
    }
}
