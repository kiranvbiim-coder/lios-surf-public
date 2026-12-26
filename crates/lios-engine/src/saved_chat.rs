//! Reading a saved chat without an engine: another chat can be on the screen while the engine works on its own. The lines are the ones that chat would show
//! when reopened, so the engine's rules for them are followed here (pin `session/session-context.ts`: `resolveSessionLeafId`, `buildSessionContext`,
//! `buildBranchContext`): the branch the chat stands on, from its last compaction or `/clear` on, without answers that failed. One thing the
//! engine leaves out is shown all the same: what an answer had said when the person stopped it. The file's format is the engine's
//! own and pinned with it; `tests/read_saved.rs` compares the two on the real engine.

use std::{collections::{HashMap, HashSet}, path::Path};

use serde_json::Value;

use crate::{HistoryEntry, display_path::MaskContext};

/// The chat in `file`. `blobs` is where the engine keeps the pictures of its chats.
pub fn read_chat(file: &Path, blobs: &Path, project: &Path) -> std::io::Result<Vec<HistoryEntry>> {
    let mut messages = shown_messages(entries_in(&std::fs::read(file)?));
    bring_pictures(&mut messages, blobs);
    let ctx = MaskContext::new(project);
    Ok(crate::engine::masked_history(crate::engine::history_from(&messages, &ctx), &ctx))
}

/// From so large a file on, its end is read by itself first: the whole takes seconds, the end a fraction of that.
const LONG_FILE: u64 = 2 * 1024 * 1024;
/// So many messages at least are the end that is shown first; it begins with words of the person.
const END: usize = 60;

/// The end of a long chat, read, built and masked as the whole is (`read_chat`), only of fewer messages. `None` where the file is not long or has no
/// place to begin: then the whole is soon there.
pub fn read_chat_end(file: &Path, blobs: &Path, project: &Path) -> std::io::Result<Option<Vec<HistoryEntry>>> {
    if file.metadata()?.len() < LONG_FILE {
        return Ok(None);
    }
    let mut messages = shown_messages(entries_in(&std::fs::read(file)?));
    let Some(from) = messages[..messages.len().saturating_sub(END)].iter().rposition(|m| text(m, "role") == Some("user")) else { return Ok(None) };
    let mut end = messages.split_off(from);
    bring_pictures(&mut end, blobs);
    let ctx = MaskContext::new(project);
    Ok(Some(crate::engine::masked_history(crate::engine::history_from(&end, &ctx), &ctx)))
}

/// The lines of a chat's file that read. One that does not is a write that was cut off, or is still going on, perhaps in the middle of a letter: only that line
/// is left out, as the engine does.
fn entries_in(bytes: &[u8]) -> Vec<Value> {
    bytes.split(|b| *b == b'\n').filter_map(|line| serde_json::from_slice(line).ok()).collect()
}

fn text<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

/// A copy of the chat in `file` as it stood after its last whole answer, as a chat of its own in the same folder, named `name`: for a job beside the chat (`/tan`), which
/// may be at work on its next answer meanwhile. Only the branch it stands on. Returns the number of the copy. What an answer reached for by the number of the old
/// chat (the saved whole text of a very long step) is not copied.
pub fn copy_beside(file: &Path, name: &str) -> std::io::Result<String> {
    let mut entries = entries_in(&std::fs::read(file)?);
    let none = || std::io::Error::new(std::io::ErrorKind::InvalidData, "This chat has no answer yet that could be copied.");
    let mut head = entries.iter().find(|e| text(e, "type") == Some("session")).cloned().ok_or_else(none)?;
    let mut branch = branch_of(&mut entries);
    let whole = |n: &usize| { let m = &entries[*n]["message"]; text(&entries[*n], "type") == Some("message") && text(m, "role") == Some("assistant") && text(m, "stopReason") == Some("stop") };
    branch.truncate(branch.iter().rposition(whole).ok_or_else(none)? + 1);
    let id = crate::engine::new_session_id();
    let now = crate::session_ops::iso_from_millis(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |t| t.as_millis() as u64));
    (head["id"], head["timestamp"]) = (id.clone().into(), now.clone().into());
    let title = serde_json::json!({"type": "title", "v": 1, "title": name.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(60).collect::<String>(), "updatedAt": now, "pad": ""});
    let lines: String = [&title, &head].into_iter().chain(branch.iter().map(|n| &entries[*n])).map(|e| format!("{e}\n")).collect();
    crate::safe_file::write(&file.with_file_name(format!("{}_{id}.jsonl", now.replace([':', '.'], "-"))), lines.as_bytes())?;
    Ok(id)
}

/// Leaves only what stands in the tree of the chat, and says which of it is the branch the chat stands on, from its beginning.
fn branch_of(entries: &mut Vec<Value>) -> Vec<usize> {
    entries.retain(|e| !matches!(text(e, "type"), Some("session" | "title") | None) && text(e, "id").is_some());
    let place: HashMap<&str, usize> = entries.iter().enumerate().filter_map(|(n, e)| Some((text(e, "id")?, n))).collect();
    // The branch, from the leaf up. A file whose entries point in a ring ends at the first one met again.
    let mut branch: Vec<usize> = Vec::new();
    let mut met = HashSet::new();
    let mut at = leaf(entries, &place);
    while let Some(n) = at.filter(|n| met.insert(*n)) {
        branch.push(n);
        at = text(&entries[n], "parentId").and_then(|id| place.get(id)).copied();
    }
    branch.reverse();
    branch
}

/// The messages the engine would start this chat with.
fn shown_messages(mut entries: Vec<Value>) -> Vec<Value> {
    let mut branch = branch_of(&mut entries);
    let start = shown_from(&branch.iter().map(|n| &entries[*n]).collect::<Vec<_>>());
    let mut messages: Vec<Value> = Vec::new();
    for n in branch.drain(start..) {
        if text(&entries[n], "type") == Some("message") && let Some(message) = entries[n].get_mut("message") {
            messages.push(message.take());
        }
    }
    without_failed(messages)
}

/// Where the chat stands: what the last entry says it is, or the newest entry that stands for itself when that one is gone.
fn leaf(entries: &[Value], place: &HashMap<&str, usize>) -> Option<usize> {
    let own = |e: &Value| e.get("activeLeafId").is_none() || e.get("activeLeafId") == e.get("id");
    let last = entries.last()?;
    match last.get("activeLeafId") {
        None => Some(entries.len() - 1),
        Some(Value::Null) => None,
        Some(id) => id.as_str().and_then(|id| place.get(id)).copied().or_else(|| entries.iter().rposition(own)),
    }
}

/// The id of the entry at which the chat of these lines stands; what is added hangs there. The head of the file is no entry.
pub(crate) fn leaf_id(lines: &[Value]) -> Option<String> {
    let entries: Vec<Value> = lines.iter().filter(|e| !matches!(text(e, "type"), Some("title" | "session"))).cloned().collect();
    let place = entries.iter().enumerate().filter_map(|(at, e)| Some((text(e, "id")?, at))).collect();
    leaf(&entries, &place).and_then(|at| text(&entries[at], "id").map(str::to_owned))
}

/// The first entry of the branch that is shown: after the last `/clear`, or from what the last compaction kept.
fn shown_from(branch: &[&Value]) -> usize {
    let last = |kind: &str| branch.iter().rposition(|e| text(e, "type") == Some(kind));
    let (cleared, compacted) = (last("reset_boundary"), last("compaction"));
    let Some(compacted) = compacted.filter(|at| cleared.is_none_or(|clear| clear < *at)) else { return cleared.map_or(0, |at| at + 1) };
    let before = |key: &str| text(branch[compacted], key).and_then(|id| branch[..compacted].iter().position(|e| text(e, "id") == Some(id)));
    before("firstKeptEntryId").or_else(|| before("providerReplayThroughEntryId").map(|at| at + 1)).unwrap_or(compacted)
}

/// The words of an answer the person stopped, alone: its steps never ran to their end. `None` for any other message and for one without words.
fn stopped_words(message: &Value) -> Option<Value> {
    if text(message, "role") != Some("assistant") || text(message, "stopReason") != Some("aborted") {
        return None;
    }
    let mut message = message.clone();
    let content = message.get_mut("content")?.as_array_mut()?;
    content.retain(|b| text(b, "type") == Some("text"));
    content.iter().any(|b| text(b, "text").is_some_and(|t| !t.trim().is_empty())).then_some(message)
}

/// The engine's own list of a chat, with the stopped answers it left out put back from the chat's file, each after the messages it stood after.
pub(crate) fn with_stopped(mut told: Vec<Value>, file: &Path) -> Vec<Value> {
    let Ok(bytes) = std::fs::read(file) else { return told };
    let stopped = |m: &Value| text(m, "role") == Some("assistant") && matches!(text(m, "stopReason"), Some("aborted" | "error"));
    let counts = |m: &Value| matches!(text(m, "role"), Some("user" | "assistant" | "toolResult")) && !stopped(m);
    let same = |a: &Value, b: &Value| a.get("timestamp").is_some() && a.get("timestamp") == b.get("timestamp");
    let (mut before, mut missing) = (0, Vec::new());
    for message in shown_messages(entries_in(&bytes)) {
        if counts(&message) {
            before += 1;
        } else if stopped(&message) && !told.iter().any(|m| stopped(m) && same(m, &message)) {
            missing.push((before, message));
        }
    }
    for (before, message) in missing.into_iter().rev() {
        let at = if before == 0 { told.iter().position(counts) } else { told.iter().enumerate().filter(|(_, m)| counts(m)).nth(before - 1).map(|(n, _)| n + 1) };
        told.insert(at.unwrap_or(told.len()), message);
    }
    told
}

/// Without the answers the engine leaves out when it reads a chat back: those that failed or were stopped, with their steps, and calls nobody answered. The words of a
/// stopped one stay.
fn without_failed(messages: Vec<Value>) -> Vec<Value> {
    let blocks = |m: &Value| m.get("content").and_then(Value::as_array).cloned().unwrap_or_default();
    let calls = |m: &Value| blocks(m).iter().filter(|b| text(b, "type") == Some("toolCall")).filter_map(|b| text(b, "id").map(str::to_owned)).collect::<Vec<_>>();
    let answer = |m: &Value| text(m, "role") == Some("assistant");
    let failed = |m: &Value| answer(m) && (m.get("retryRecovery").is_some_and(|r| !r.is_null()) || matches!(text(m, "stopReason"), Some("aborted" | "error")));
    let dropped: HashSet<String> = messages.iter().filter(|m| failed(m)).flat_map(calls).collect();
    let answered: HashSet<String> = messages.iter().filter(|m| text(m, "role") == Some("toolResult")).filter_map(|m| text(m, "toolCallId").map(str::to_owned)).collect();
    messages
        .into_iter()
        .filter(|m| !(text(m, "role") == Some("toolResult") && text(m, "toolCallId").is_some_and(|id| dropped.contains(id))))
        .filter_map(|m| if failed(&m) { stopped_words(&m) } else { Some(m) })
        .map(|mut m| {
            if answer(&m) && let Some(content) = m.get_mut("content").and_then(Value::as_array_mut) {
                content.retain(|b| text(b, "type") != Some("toolCall") || text(b, "id").is_some_and(|id| answered.contains(id)));
            }
            m
        })
        .collect()
}

/// Puts back the pictures the engine keeps beside its chats (`blob:sha256:<hash>`), newest first, up to what a reopened chat loads.
pub(crate) fn bring_pictures(messages: &mut [Value], blobs: &Path) {
    let mut left = crate::engine::HISTORY_PICTURES;
    for message in messages.iter_mut().rev() {
        bring_into(message, blobs, &mut left);
    }
}

/// A picture can be in the content or anywhere in what a step reports.
fn bring_into(value: &mut Value, blobs: &Path, left: &mut usize) {
    match value {
        Value::Array(items) => items.iter_mut().for_each(|v| bring_into(v, blobs, left)),
        Value::Object(fields) => {
            let hash = fields.get("data").and_then(Value::as_str).and_then(|d| d.strip_prefix("blob:sha256:")).filter(|h| h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit()));
            let Some(file) = hash.map(|h| blobs.join(h)) else { return fields.values_mut().for_each(|v| bring_into(v, blobs, left)) };
            let size = file.metadata().map_or(usize::MAX, |m| m.len() as usize).saturating_mul(4) / 3;
            if size <= *left && let Ok(bytes) = std::fs::read(&file) {
                *left -= size;
                fields.insert("data".into(), Value::from(crate::secrets::base64(&bytes, crate::secrets::STD)));
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn said(id: &str, parent: Option<&str>, role: &str, words: &str) -> Value {
        json!({"type": "message", "id": id, "parentId": parent, "message": {"role": role, "content": [{"type": "text", "text": words}], "stopReason": "stop"}})
    }

    fn words(entries: Vec<Value>) -> Vec<String> {
        shown_messages(entries).iter().map(|m| m["content"][0]["text"].as_str().unwrap_or("-").to_owned()).collect()
    }

    #[test]
    fn only_a_line_that_was_cut_off_is_left_out_even_inside_a_letter() {
        let mut file = format!("{}\n{{\"broken\n{}\n", said("a", None, "user", "one"), said("b", Some("a"), "assistant", "zwölf €")).into_bytes();
        assert_eq!(words(entries_in(&file)), ["one", "zwölf €"]);
        file.extend("{\"type\":\"message\",\"id\":\"c\",\"parentId\":\"b\",\"message\":{\"content\":\"€".as_bytes());
        file.pop();
        assert!(std::str::from_utf8(&file).is_err());
        assert_eq!(words(entries_in(&file)), ["one", "zwölf €"]);
    }

    #[test]
    fn the_branch_the_chat_stands_on_is_read_and_no_other() {
        let mut chat = vec![json!({"type": "title", "title": "x"}), json!({"type": "session", "id": "s"}), said("a", None, "user", "one"), said("b", Some("a"), "assistant", "two"),
            said("c", Some("b"), "user", "left behind"), said("d", Some("b"), "user", "three")];
        assert_eq!(words(chat.clone()), ["one", "two", "three"]);
        // A note about the chat says where it stands without standing there itself; one whose place is gone counts for nothing.
        chat.push(json!({"type": "usage", "id": "u", "parentId": "d", "activeLeafId": "c"}));
        assert_eq!(words(chat.clone()), ["one", "two", "left behind"]);
        chat.push(json!({"type": "usage", "id": "v", "parentId": "d", "activeLeafId": "gone"}));
        assert_eq!(words(chat.clone()), ["one", "two", "three"]);
        chat.push(json!({"type": "usage", "id": "w", "activeLeafId": null}));
        assert!(words(chat).is_empty());
        assert_eq!(words(vec![said("a", Some("b"), "user", "x"), said("b", Some("a"), "user", "y")]), ["x", "y"], "a ring ends");
    }

    #[test]
    fn a_copy_beside_is_the_chat_up_to_its_last_whole_answer() {
        let dir = std::env::temp_dir().join(format!("lios-copy-beside-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("2026-12-24T10-00-00-000Z_old.jsonl");
        let mut working = said("e", Some("d"), "assistant", "I look");
        working["message"]["stopReason"] = "toolUse".into();
        let chat = [json!({"type": "title", "title": "Old"}), json!({"type": "session", "id": "old", "version": 3, "cwd": "/w"}), said("a", None, "user", "one"), said("b", Some("a"), "assistant", "two"), said("x", Some("a"), "assistant", "left behind"),
            said("d", Some("b"), "user", "go on"), working];
        std::fs::write(&file, chat.iter().map(|e| format!("{e}\n")).collect::<String>()).unwrap();
        let before = std::fs::read(&file).unwrap();
        let id = copy_beside(&file, "Look  up\nthe price").unwrap();
        let copy = std::fs::read_dir(&dir).unwrap().flatten().find(|e| e.file_name().to_string_lossy().ends_with(&format!("_{id}.jsonl"))).unwrap().path();
        let copied = entries_in(&std::fs::read(&copy).unwrap());
        assert_eq!((copied[0]["title"].as_str(), copied[1]["id"].as_str(), copied[1]["cwd"].as_str()), (Some("Look up the price"), Some(id.as_str()), Some("/w")));
        assert_eq!(words(copied), ["one", "two"]);
        assert_eq!(std::fs::read(&file).unwrap(), before, "the chat itself stays as it is");
        std::fs::write(&file, chat[..3].iter().map(|e| format!("{e}\n")).collect::<String>()).unwrap();
        assert!(copy_beside(&file, "x").is_err());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn it_starts_at_the_last_compaction_or_clear() {
        let kept = |id: &str| json!({"type": "compaction", "id": "k", "parentId": "c", "summary": "s", "firstKeptEntryId": id});
        let chat = |mark: Value| vec![said("a", None, "user", "one"), said("b", Some("a"), "assistant", "two"), said("c", Some("b"), "user", "three"), mark, said("d", Some("k"), "assistant", "four")];
        assert_eq!(words(chat(kept("b"))), ["two", "three", "four"]);
        assert_eq!(words(chat(kept(""))), ["four"]);
        assert_eq!(words(chat(json!({"type": "reset_boundary", "id": "k", "parentId": "c"}))), ["four"]);
    }

    #[test]
    fn answers_that_failed_and_calls_nobody_answered_are_left_out() {
        let call = |id: &str| json!({"type": "toolCall", "id": id, "name": "bash", "arguments": {}});
        let entry = |id: &str, parent: &str, message: Value| json!({"type": "message", "id": id, "parentId": parent, "message": message});
        let messages = shown_messages(vec![said("a", None, "user", "one"), entry("b", "a", json!({"role": "assistant", "stopReason": "error", "content": [{"type": "text", "text": "dead"}, call("x")]})),
            entry("c", "b", json!({"role": "toolResult", "toolCallId": "x", "content": []})), entry("d", "c", json!({"role": "assistant", "stopReason": "toolUse", "content": [call("y"), call("z")]})),
            entry("e", "d", json!({"role": "toolResult", "toolCallId": "y", "content": []}))]);
        assert_eq!(messages.len(), 3);
        assert_eq!(messages[1]["content"], json!([call("y")]));
    }

    #[test]
    fn the_words_of_a_stopped_answer_stay_and_are_put_back_where_the_engine_left_them_out() {
        let message = |role: &str, words: &str, stop: &str, at: u64| json!({"role": role, "stopReason": stop, "timestamp": at, "content": [{"type": "text", "text": words}, {"type": "toolCall", "id": "x", "name": "bash"}]});
        let all = [message("user", "one", "", 1), message("assistant", "begun", "aborted", 2), message("user", "two", "", 3), message("assistant", " ", "aborted", 4), message("assistant", "tried", "error", 5), message("assistant", "last", "aborted", 6)];
        let lines: Vec<Value> = all.iter().enumerate().map(|(n, m)| json!({"type": "message", "id": n.to_string(), "parentId": n.checked_sub(1).map(|p| p.to_string()), "message": m})).collect();
        assert_eq!(words(lines.clone()), ["one", "begun", "two", "last"]);
        assert_eq!(shown_messages(lines.clone())[1]["content"].as_array().unwrap().len(), 1, "its steps are not shown");
        let file = std::env::temp_dir().join(format!("lios-stopped-words-{}.jsonl", std::process::id()));
        std::fs::write(&file, lines.iter().map(|l| format!("{l}\n")).collect::<String>()).unwrap();
        let told = |messages: Vec<Value>| with_stopped(messages, &file).iter().map(|m| m["content"][0]["text"].as_str().unwrap_or("-").to_owned()).collect::<Vec<_>>();
        let summary = json!({"role": "compactionSummary"});
        assert_eq!(told(vec![summary, all[0].clone(), all[2].clone()]), ["-", "one", "begun", "two", "last"]);
        assert_eq!(told(vec![all[0].clone(), all[1].clone(), all[2].clone(), all[5].clone()]), ["one", "begun", "two", "last"], "what the engine still has is not shown twice");
        let _ = std::fs::remove_file(&file);
        assert_eq!(told(vec![all[0].clone()]), ["one"]);
    }

    #[test]
    fn a_picture_comes_back_from_beside_the_chat_and_a_bad_address_reads_nothing() {
        let dir = std::env::temp_dir().join(format!("lios-saved-chat-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let hash = "ab".repeat(32);
        std::fs::write(dir.join(&hash), b"hi!").unwrap();
        let mut messages = [json!({"role": "toolResult", "content": [{"type": "image", "mimeType": "image/png", "data": format!("blob:sha256:{hash}")}, {"type": "image", "mimeType": "image/png", "data": "blob:sha256:../../etc/passwd"}]})];
        bring_pictures(&mut messages, &dir);
        assert_eq!((&messages[0]["content"][0]["data"], &messages[0]["content"][1]["data"]), (&json!("aGkh"), &json!("blob:sha256:../../etc/passwd")));
        let _ = std::fs::remove_dir_all(dir);
    }
}

#[cfg(test)]
mod end_tests {
    use super::*;

    fn chat(dir: &Path, turns: usize, padding: usize) -> std::path::PathBuf {
        let mut file = String::from("{\"type\":\"session\",\"id\":\"s\",\"cwd\":\"/tmp\"}\n");
        let mut parent = "null".to_owned();
        for n in 0..turns {
            for (id, role, words) in [(format!("u{n}"), "user", format!("question {n}")), (format!("a{n}"), "assistant", format!("answer {n} with the key sk-proj-abcdefghijklmnopqrstuvwxyz012345 {}", "x ".repeat(padding)))] {
                file.push_str(&format!("{{\"type\":\"message\",\"id\":\"{id}\",\"parentId\":{parent},\"message\":{}}}\n", serde_json::json!({"role": role, "content": [{"type": "text", "text": words}]})));
                parent = format!("\"{id}\"");
            }
        }
        let path = dir.join(format!("{turns}-{padding}.jsonl"));
        std::fs::write(&path, file).unwrap();
        path
    }

    #[test]
    fn the_end_of_a_long_chat_is_the_end_of_the_whole_masked_the_same_and_a_short_one_has_none() {
        let dir = std::env::temp_dir().join(format!("lios-end-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (long, short) = (chat(&dir, 100, 11_000), chat(&dir, 100, 10));
        let whole = read_chat(&long, &dir, Path::new("/tmp")).unwrap();
        let end = read_chat_end(&long, &dir, Path::new("/tmp")).unwrap().expect("long");
        let said = |entries: &[HistoryEntry]| entries.iter().map(|e| (e.role.clone(), e.text.clone())).collect::<Vec<_>>();
        assert!(end.len() >= END && end.len() < whole.len() && end[0].role == "user", "{}", end.len());
        assert_eq!(said(&end), said(&whole[whole.len() - end.len()..]));
        assert!(!end.iter().any(|e| e.text.contains("sk-proj-")), "masked");
        assert!(read_chat_end(&short, &dir, Path::new("/tmp")).unwrap().is_none());
        // A key block that begins in the message before the cut and ends in the one after it: the end shows exactly what the whole shows.
        let cut = whole.len() - end.len();
        let mut lines: Vec<String> = std::fs::read_to_string(&long).unwrap().lines().map(str::to_owned).collect();
        let (before, after) = (lines.iter().position(|l| l.contains(&format!("answer {} with", cut / 2 - 1))).unwrap(), lines.iter().position(|l| l.contains(&format!("answer {} with", cut / 2))).unwrap());
        lines[before] = lines[before].replace("with the key", "-----BEGIN PRIVATE KEY-----\\nMIIEvQIBADANBgkqhkiG9w0BAQEF with the key");
        lines[after] = lines[after].replace("with the key", "AASCBKcwggSj\\n-----END PRIVATE KEY----- with the key");
        std::fs::write(&long, lines.join("\n")).unwrap();
        let (whole, end) = (read_chat(&long, &dir, Path::new("/tmp")).unwrap(), read_chat_end(&long, &dir, Path::new("/tmp")).unwrap().unwrap());
        assert_eq!(said(&end), said(&whole[whole.len() - end.len()..]), "masked as in the whole");
        assert!(!whole.iter().any(|e| e.text.contains("MIIEvQIBADAN")));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
