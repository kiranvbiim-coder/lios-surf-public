//! Chats of other AI programs on this computer, copied into a folder of this app so that they can be gone on with. The engine reads their form (jobs/chats.js);
//! theirs are never written to, and nothing is looked at before the person asks for it. The copy is made aside and moved in when it is whole.

use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{ConfigStore, EngineError, engine_job, usage_days};

const JOB: &str = include_str!("jobs/chats.js");
const SOURCES: [(&str, &str); 4] = [("claude", ".claude/projects"), ("codex", ".codex"), ("antigravity", ".gemini/antigravity-cli"), ("terminal", ".omp/agent/sessions")];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OtherChat {
    pub id: String,
    pub title: String,
    pub folder: String,
    /// Milliseconds since 1970.
    pub modified: f64,
}

/// Which of the programs have been used on this computer.
pub fn other_programs(home: &Path) -> Vec<&'static str> {
    SOURCES.iter().filter(|(_, folder)| home.join(folder).is_dir()).map(|(id, _)| *id).collect()
}

fn known(source: &str) -> Result<(), EngineError> {
    SOURCES.iter().any(|(id, _)| *id == source).then_some(()).ok_or_else(|| EngineError::Setting("That program is not known here.".into()))
}

/// The newest chats of one program, and whether there are more.
pub fn other_chats(store: &ConfigStore, home: &Path, source: &str) -> Result<(Vec<OtherChat>, bool), EngineError> {
    const FAILED: &str = "Its chats could not be read. Nothing was changed.";
    known(source)?;
    let job = engine_job::run(store, JOB, json!({"op": "list", "home": home, "source": source}), FAILED)?;
    let mut all: Vec<OtherChat> = serde_json::from_value(job.said["chats"].clone()).map_err(|_| EngineError::Setting(FAILED.into()))?;
    for chat in &mut all {
        chat.title = crate::redact::redact(&chat.title);
    }
    Ok((all, job.said["more"] == true))
}

/// What is not words: names, marks and pictures, which stay as they are.
const NOT_WORDS: [&str; 16] = ["id", "parentId", "type", "role", "timestamp", "data", "mimeType", "toolCallId", "toolName", "name", "model", "provider", "api", "responseId", "stopReason", "customType"];

/// Hides the keys and passwords in the words of one line. `true`: something was hidden.
fn hide(value: &mut Value) -> bool {
    match value {
        Value::String(text) => {
            let hidden = crate::redact::without_keys(text);
            let changed = hidden != *text;
            *text = hidden;
            changed
        }
        Value::Array(all) => all.iter_mut().fold(false, |changed, v| hide(v) | changed),
        Value::Object(all) => {
            let mut changed = false;
            for (name, v) in all.iter_mut() {
                if !NOT_WORDS.contains(&name.as_str()) && !name.to_ascii_lowercase().ends_with("signature") {
                    changed |= hide(v);
                }
            }
            if changed {
                // A provider signs its own words only; changed ones would be refused with the old mark.
                all.retain(|name, _| !name.to_ascii_lowercase().ends_with("signature"));
            }
            changed
        }
        _ => false,
    }
}

/// The line with the name of the chat, without a key in it. `None`: there is one and it could not be taken out.
fn named_without_keys(line: &str, name: &str) -> Option<String> {
    let shown = crate::redact::without_keys(name);
    if shown == name {
        return Some(line.to_owned());
    }
    let (old, new) = (Value::from(name).to_string(), Value::from(shown).to_string());
    let line = line.contains(&old).then(|| line.replacen(&old, &new, 1))?;
    Some(line.replacen("\"pad\":\"", &format!("\"pad\":\"{}", " ".repeat(old.len().saturating_sub(new.len()))), 1))
}

/// The same for what lies beside the chat, in every text there.
fn without_keys_beside(dir: &Path) -> std::io::Result<()> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        if entry.file_type()?.is_dir() {
            without_keys_beside(&entry.path())?;
        } else if entry.file_type()?.is_file()
            && let Ok(text) = String::from_utf8(std::fs::read(entry.path())?)
        {
            let shown = crate::redact::without_keys(&text);
            if shown != text {
                std::fs::write(entry.path(), shown)?;
            }
        }
    }
    Ok(())
}

/// The copy without the keys that stood in the chat: they are neither shown here nor given to a model.
fn without_keys(chat: &Path) -> std::io::Result<()> {
    let text = std::fs::read_to_string(chat)?;
    let mut out = String::with_capacity(text.len());
    for line in text.split_inclusive('\n') {
        let entry = serde_json::from_str::<Value>(line).ok();
        // The first lines say what file this is; the engine finds them by their place and rewrites a name in it, so they keep their form and their length.
        if let Some(entry) = entry.as_ref().filter(|e| matches!(e["type"].as_str(), Some("title" | "session"))) {
            out.push_str(&named_without_keys(line, entry["title"].as_str().unwrap_or_default()).ok_or(std::io::ErrorKind::InvalidData)?);
            continue;
        }
        match entry.map(|mut entry| (hide(&mut entry), entry)) {
            Some((true, entry)) => {
                out.push_str(&entry.to_string());
                out.push('\n');
            }
            _ => out.push_str(line),
        }
    }
    std::fs::write(chat, out)
}

/// Copies one chat into `sessions`, the chats of the folder `into`. Gives back the id of the copy.
pub fn bring_chat(store: &ConfigStore, home: &Path, source: &str, id: &str, into: &Path, sessions: &Path) -> Result<String, EngineError> {
    const FAILED: &str = "This chat could not be copied. Nothing was changed.";
    known(source)?;
    let failed = |e: std::io::Error| {
        drop(crate::unwaited::or_log("bring a chat over", Err::<(), _>(e)));
        EngineError::Setting(FAILED.into())
    };
    let job = engine_job::run(store, JOB, json!({"op": "copy", "home": home, "source": source, "id": id, "folder": into}), FAILED)?;
    if job.said["gone"] == true {
        return Err(EngineError::Setting("That chat is not there any more.".into()));
    }
    let (Some(new), Some(name)) = (job.said["id"].as_str(), job.said["file"].as_str()) else { return Err(EngineError::Setting(FAILED.into())) };
    if job.said["messages"] == 0 {
        return Err(EngineError::Setting("There is nothing in this chat that could be copied.".into()));
    }
    let profile = store.engine().1;
    // Its pictures first, named after what is in them: one that is there already is the same.
    let (from, to) = (job.agent().join("blobs"), profile.root().join("config/agent/blobs"));
    for picture in std::fs::read_dir(&from).into_iter().flatten().flatten() {
        std::fs::create_dir_all(&to).map_err(failed)?;
        let place = to.join(picture.file_name());
        if !place.exists() {
            std::fs::rename(picture.path(), place).map_err(failed)?;
        }
    }
    std::fs::create_dir_all(sessions).map_err(failed)?;
    let copy = job.out().join(name);
    without_keys(&copy).map_err(failed)?;
    usage_days::not_ours(profile, &copy).map_err(failed)?;
    // What a tool printed at length lies in a folder beside the chat.
    let beside = name.trim_end_matches(".jsonl");
    if job.out().join(beside).is_dir() {
        without_keys_beside(&job.out().join(beside)).map_err(failed)?;
        std::fs::rename(job.out().join(beside), sessions.join(beside)).map_err(failed)?;
    }
    std::fs::rename(&copy, sessions.join(name)).map_err(failed)?;
    Ok(new.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_go_and_everything_else_stays() {
        const KEY: &str = "sk-abcdefghijklmnopqrstuvwxyz123456";
        let mut plain = json!({"type": "message", "id": KEY, "message": {"role": "assistant", "content": [{"type": "text", "text": "/Users/kim/notes is sorted, commit 0123456789abcdef0123456789abcdef01234567", "textSignature": "abc"}, {"type": "image", "data": KEY}]}});
        let before = plain.clone();
        assert!(!hide(&mut plain) && plain == before, "{plain}");
        let mut with = json!({"type": "message", "message": {"content": [{"type": "thinking", "thinking": format!("the key {KEY}"), "thinkingSignature": "abc"}, {"type": "toolCall", "id": "c1", "arguments": {"command": format!("curl -H 'x-api-key: {KEY}' https://a.example")}}, {"type": "text", "text": "fine", "textSignature": "kept"}]}});
        assert!(hide(&mut with));
        let said = with.to_string();
        assert!(!said.contains(KEY) && !said.contains("thinkingSignature") && said.contains("kept") && said.contains("https://a.example") && said.contains("\"c1\""), "{said}");
    }

    #[test]
    fn the_name_of_the_chat_and_what_lies_beside_it_lose_their_keys_too() {
        const KEY: &str = "sk-abcdefghijklmnopqrstuvwxyz123456";
        let line = format!("{{\"type\":\"title\",\"title\":\"Use {KEY} \\\"now\\\"\",\"pad\":\"   \"}}\n");
        let shown = named_without_keys(&line, &format!("Use {KEY} \"now\"")).unwrap();
        assert!(!shown.contains(KEY) && shown.len() == line.len(), "{shown}");
        assert_eq!(serde_json::from_str::<Value>(&shown).unwrap()["title"], "Use [hidden] \"now\"");
        let dir = std::env::temp_dir().join(format!("lios-beside-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("in")).unwrap();
        std::fs::write(dir.join("in/output.log"), format!("API_KEY={KEY}\nkept\n")).unwrap();
        std::fs::write(dir.join("picture"), [0u8, 159, 146, 150]).unwrap();
        without_keys_beside(&dir).unwrap();
        let text = std::fs::read_to_string(dir.join("in/output.log")).unwrap();
        assert!(!text.contains(KEY) && text.contains("kept"), "{text}");
        assert_eq!(std::fs::read(dir.join("picture")).unwrap(), [0u8, 159, 146, 150]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
