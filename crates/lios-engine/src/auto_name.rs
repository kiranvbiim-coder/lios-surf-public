//! An unnamed chat gets a name by itself, as in the engine's own terminal (omp `session/agent-session.ts`, `#noteTitleInput` to `#advanceDeferredTitle`).
//!
//! The engine names chats only in its terminal (omp `main.ts` 2238, `autoTitle: isInteractive`), so the host asks for it the way a person can: `/rename` without
//! a name. When it asks is omp's own rule:
//!
//! * once per message of the person, when the reply to it begins (words or a step), while the chat has no name and no other name is in the making;
//! * after a message that named no task (a greeting), once more when the AI has said forty words, from the conversation;
//! * a request the engine took and never answered (a title it dropped without a word) counts for thirty seconds, then the next message asks again;
//! * Stop ends a name in the making, and the next reply asks again. `PI_NO_TITLE` turns it off, as in the terminal.
//!
//! The request runs beside the turn and adds nothing to the chat; the engine's line that answers it is kept back. What it costs is written in the chat's file and
//! never said in an event, so it is counted from there. Nothing here waits for the engine while the lock is held: the event pump takes it too.
//!
//! A name is never written over. One the person gives while ours is in the making makes the engine drop ours; should ours have reached the engine after theirs, theirs is
//! put back.

use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    sync::{
        Mutex, MutexGuard,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

use omp_rpc::{AssistantMessageEvent, Client, GetStateCommand, PromptCommand, RpcAgentEvent, RpcNotification, SetSessionNameCommand};
use serde_json::Value;

/// What the AI has said before a chat whose message named no task is asked about again (omp `DEFERRED_TITLE_MIN_WORDS`).
const DEFERRED_WORDS: usize = 40;

/// How long the engine may take to answer `/rename`. A slow answer inside it is waited for: a second request would only end the first and be paid for as well.
const ANSWER_TIME: Duration = Duration::from_secs(30);

/// One request of the title model: what it cost and what it read and wrote.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Request {
    pub model: Option<String>,
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
    pub cache_write: u64,
    pub total: u64,
    pub cost: f64,
}

/// The person's newest message: whether its reply has begun and whether a name was asked for it.
#[derive(Default)]
struct Message {
    replied: bool,
    tried: bool,
}

#[derive(Default)]
struct Deferred {
    declined: bool,
    words: usize,
}

/// What is to be done now, outside the lock.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Do {
    /// Ask for a name (its number tells it from an older one).
    Ask(u64),
    /// Our name came after the person's: theirs again.
    PutBack(String),
}

#[derive(Default)]
struct Naming {
    /// The open chat has a name.
    named: bool,
    message: Option<Message>,
    deferred: Option<Deferred>,
    /// The number of the request the engine is working on.
    asked: Option<u64>,
    asked_at: Option<Instant>,
    number: u64,
    /// Lines the engine may still answer to requests that no longer count (an error, a limit, a name by the person).
    late: u32,
    /// The name the person gave while one was in the making.
    theirs: Option<String>,
    /// The chat's file while its title requests are still to be counted, and those already seen in it.
    counting: Option<(PathBuf, HashSet<String>)>,
}

impl Naming {
    fn ask(&mut self) -> Option<Do> {
        self.number += 1;
        (self.asked, self.asked_at) = (Some(self.number), Some(Instant::now()));
        Some(Do::Ask(self.number))
    }

    /// omp `#maybeStartTitle`.
    fn for_message(&mut self) -> Option<Do> {
        let message = self.message.as_mut().filter(|m| m.replied && !m.tried && !self.named && self.asked.is_none())?;
        message.tried = true;
        self.deferred = Some(Deferred::default());
        self.ask()
    }

    /// omp `#advanceDeferredTitle`.
    fn once_more(&mut self) -> Option<Do> {
        let ready = self.deferred.as_ref().is_some_and(|d| d.declined && d.words >= DEFERRED_WORDS);
        if !ready || self.named || self.asked.is_some() {
            return None;
        }
        self.deferred = None;
        self.ask()
    }

    fn declined(&mut self) -> Option<Do> {
        self.asked = None;
        self.for_message().or_else(|| {
            if let Some(deferred) = self.deferred.as_mut() {
                deferred.declined = true;
            }
            self.once_more()
        })
    }

    /// A message of the main chat is complete.
    fn message(&mut self, message: &Value) -> Option<Do> {
        let text = |key: &str| message.get(key).and_then(Value::as_str);
        match text("role") {
            Some("user") if text("attribution") == Some("user") => {
                self.message = Some(Message::default());
                if self.asked.is_some() && self.asked_at.is_some_and(|at| at.elapsed() >= ANSWER_TIME) {
                    self.asked = None;
                    self.late += 1;
                }
                None
            }
            Some("assistant") if text("stopReason") == Some("aborted") => {
                // Stop takes the name in the making with it, without a word.
                if self.asked.take().is_some() {
                    self.late += 1;
                }
                (self.deferred, self.message) = (None, self.message.take().map(|_| Message::default()));
                None
            }
            Some("assistant") if text("stopReason") != Some("error") => {
                let words: usize = message.get("content").and_then(Value::as_array).into_iter().flatten().filter_map(|b| b.get("text").or_else(|| b.get("thinking")).and_then(Value::as_str)).map(|t| t.split_whitespace().count()).sum();
                self.deferred.as_mut()?.words += words;
                self.once_more()
            }
            _ => None,
        }
    }

    /// Whether `line` answers a request of ours, and what follows from it.
    fn answer(&mut self, line: &str) -> (bool, Option<Do>) {
        let renamed = line.starts_with("Session renamed to ");
        let declined = line.starts_with("Could not generate a session title.") || line.starts_with("Rename failed: ");
        if !(renamed || declined || line.starts_with("Session name not changed")) || (self.asked.is_none() && self.late == 0) {
            return (false, None);
        }
        if self.theirs.as_ref().is_some_and(|name| line == format!("Session renamed to {name}.")) {
            return (false, None);
        }
        if self.asked.is_none() {
            self.late -= 1;
            self.named |= renamed;
            return (true, self.theirs.clone().filter(|_| renamed).map(Do::PutBack));
        }
        if declined {
            return (true, self.declined());
        }
        (self.asked, self.named) = (None, true);
        (true, None)
    }
}

#[derive(Default)]
pub(crate) struct AutoName {
    /// Only the app names chats; a test counts every request the model gets.
    on: AtomicBool,
    naming: Mutex<Naming>,
}

impl AutoName {
    fn lock(&self) -> MutexGuard<'_, Naming> {
        self.naming.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn switch_on(&self) {
        self.on.store(std::env::var_os("PI_NO_TITLE").is_none_or(|v| v.is_empty()), Ordering::SeqCst);
    }

    /// Another chat is open now. The engine answers nothing for the one that was left.
    pub fn chat_changed(&self) {
        let mut naming = self.lock();
        *naming = Naming { number: naming.number, ..Naming::default() };
    }

    /// The person names the chat (`None`: they ask the engine for a name themselves, and see its answer).
    pub fn named_by_person(&self, name: Option<&str>) {
        let mut naming = self.lock();
        let ours = naming.asked.take().is_some();
        naming.number += 1;
        (naming.deferred, naming.message) = (None, None);
        match name {
            Some(name) => {
                naming.named = true;
                naming.theirs = Some(name.to_owned());
                naming.late += u32::from(ours);
            }
            // Theirs is the newer request: the engine answers that one only.
            None => naming.late = 0,
        }
    }

    /// Follows the main chat.
    pub fn observe(&self, notification: &RpcNotification) -> Option<Do> {
        if !self.on.load(Ordering::Relaxed) {
            return None;
        }
        match notification {
            RpcNotification::RpcAgentEvent(RpcAgentEvent::MessageUpdate(update)) => {
                if !matches!(update.assistant_message_event, AssistantMessageEvent::TextStart(_) | AssistantMessageEvent::ToolcallStart(_)) {
                    return None;
                }
                let mut naming = self.lock();
                naming.message.as_mut()?.replied = true;
                naming.for_message()
            }
            RpcNotification::RpcAgentEvent(RpcAgentEvent::MessageEnd(end)) => {
                let message = serde_json::to_value(&end.message).ok()?;
                self.lock().message(&message)
            }
            _ => None,
        }
    }

    /// The engine says the chat's name.
    pub fn has_name(&self) {
        self.lock().named = true;
    }

    /// Whether this is the engine's answer to our own `/rename`: it is not shown.
    pub fn answer(&self, line: &str) -> (bool, Option<Do>) {
        self.lock().answer(line)
    }

    /// Nothing may be asked of a model now: the next message has its own try.
    pub fn not_now(&self) {
        let mut naming = self.lock();
        (naming.asked, naming.deferred) = (None, None);
    }

    /// Does what `observe` or `answer` asked for; blocks until the engine has taken it.
    pub fn go(&self, client: &Client, what: Do) {
        match what {
            Do::PutBack(name) => drop(client.call(&SetSessionNameCommand { name })),
            Do::Ask(number) => self.ask(client, number),
        }
    }

    fn ask(&self, client: &Client, number: u64) {
        let state = client.call(&GetStateCommand {}).ok().and_then(|s| serde_json::to_value(s).ok()).unwrap_or_default();
        let text = |key: &str| state.get(key).and_then(Value::as_str).filter(|t| !t.trim().is_empty());
        let counting = text("sessionFile").map(PathBuf::from).map(|file| {
            let seen = title_requests(&file).into_iter().map(|(id, _)| id).collect();
            (file, seen)
        });
        {
            let mut naming = self.lock();
            if naming.asked != Some(number) {
                return;
            }
            if text("sessionId").is_none() || text("sessionName").is_some() {
                naming.named = text("sessionName").is_some();
                naming.asked = None;
                return;
            }
            if naming.counting.is_none() {
                naming.counting = counting;
            }
        }
        let asked = client.prompt_and_wait(&PromptCommand { message: "/rename".to_owned(), images: None, streaming_behavior: None }, ANSWER_TIME);
        let mut naming = self.lock();
        if asked.is_err() && naming.asked == Some(number) {
            // It may still be answered.
            naming.asked = None;
            naming.late += 1;
        }
    }

    /// The title requests made since this was last asked. `over`: the turn has ended; with no name in the making the file is then left alone.
    pub fn take_requests(&self, over: bool) -> Vec<Request> {
        let mut naming = self.lock();
        let running = naming.asked.is_some();
        let Some((file, seen)) = naming.counting.as_mut() else { return Vec::new() };
        let new = title_requests(file).into_iter().filter(|(id, _)| seen.insert(id.clone())).map(|(_, request)| request).collect();
        if over && !running {
            naming.counting = None;
        }
        new
    }
}

/// The title requests written in a chat's file (omp `appendModelUsage`, purposes `title` and `title-fork`), with the ids of their entries.
fn title_requests(file: &Path) -> Vec<(String, Request)> {
    let text = std::fs::read(file).unwrap_or_default();
    String::from_utf8_lossy(&text).lines().filter(|line| line.contains("\"model_usage\"")).filter_map(title_request).collect()
}

fn title_request(line: &str) -> Option<(String, Request)> {
    let entry: Value = serde_json::from_str(line).ok()?;
    let text = |key: &str| entry.get(key).and_then(Value::as_str);
    if text("type")? != "model_usage" || !text("purpose")?.starts_with("title") {
        return None;
    }
    let n = |key: &str| entry.pointer(&format!("/usage/{key}")).and_then(Value::as_f64).unwrap_or(0.0);
    let request = Request {
        model: text("model").map(str::to_owned),
        input: n("input") as u64,
        output: n("output") as u64,
        cache_read: n("cacheRead") as u64,
        cache_write: n("cacheWrite") as u64,
        total: n("totalTokens") as u64,
        cost: n("cost/total"),
    };
    Some((text("id")?.to_owned(), request))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn entry(id: &str, purpose: &str, cost: f64) -> String {
        json!({"type": "model_usage", "id": id, "parentId": null, "purpose": purpose, "model": "small", "usage": {"input": 500, "output": 9, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 509, "cost": {"total": cost}}}).to_string()
    }

    #[test]
    fn only_new_title_requests_are_counted_and_each_once() {
        let file = std::env::temp_dir().join(format!("lios-auto-name-{}.jsonl", std::process::id()));
        let write = |lines: &[String]| std::fs::write(&file, lines.join("\n") + "\n").unwrap();
        let message = json!({"type": "message", "id": "m", "message": {"role": "user", "content": "say \"model_usage\" and title"}}).to_string();
        write(&[message.clone(), entry("old", "title", 0.5), entry("other", "advisor", 0.7)]);
        let names = AutoName::default();
        *names.lock() = Naming { asked: Some(1), counting: Some((file.clone(), HashSet::from(["old".to_owned()]))), ..Naming::default() };
        assert!(names.take_requests(true).is_empty());
        write(&[message, entry("old", "title", 0.5), entry("other", "advisor", 0.7), entry("new", "title", 0.25)]);
        let got = names.take_requests(false);
        assert_eq!(got.iter().map(|r| (r.input, r.output, r.cost)).collect::<Vec<_>>(), [(500, 9, 0.25)]);
        assert!(names.take_requests(true).is_empty());
        std::fs::remove_file(&file).unwrap();
    }

    const RENAMED: &str = "Session renamed to Bonds.";
    const DECLINED: &str = "Could not generate a session title. Use /rename <title> to set one.";

    fn said(n: &mut Naming) -> Option<Do> {
        assert_eq!(n.message(&json!({"role": "user", "attribution": "user", "content": "x"})), None);
        n.message.as_mut().unwrap().replied = true;
        n.for_message()
    }

    fn answered(n: &mut Naming, words: usize, stop: &str) -> Option<Do> {
        n.message(&json!({"role": "assistant", "stopReason": stop, "content": [{"type": "text", "text": "word ".repeat(words)}]}))
    }

    #[test]
    fn each_message_has_one_try_and_a_greeting_one_more_from_the_conversation() {
        let mut n = Naming::default();
        assert_eq!(said(&mut n), Some(Do::Ask(1)));
        assert_eq!(n.for_message(), None, "a reply of several blocks asks once");
        assert_eq!(n.answer(DECLINED), (true, None));
        assert_eq!(answered(&mut n, 20, "toolUse"), None);
        assert_eq!(answered(&mut n, 20, "stop"), Some(Do::Ask(2)), "forty words later");
        assert_eq!(n.answer(DECLINED), (true, None));
        assert_eq!(answered(&mut n, 90, "stop"), None, "not again for this message");
        // The next message, and one more while its request still runs.
        assert_eq!(said(&mut n), Some(Do::Ask(3)));
        assert_eq!(said(&mut n), None);
        assert_eq!(n.answer(DECLINED), (true, Some(Do::Ask(4))));
        assert_eq!(n.answer(RENAMED), (true, None));
        assert_eq!((said(&mut n), n.answer(RENAMED)), (None, (false, None)), "it has a name; a later line answers the person");
    }

    #[test]
    fn stop_ends_the_try_and_the_next_reply_asks_again() {
        let mut n = Naming::default();
        said(&mut n);
        assert_eq!(answered(&mut n, 50, "aborted"), None);
        n.message.as_mut().unwrap().replied = true;
        assert_eq!(n.for_message(), Some(Do::Ask(2)));
    }

    #[test]
    fn a_request_the_engine_dropped_without_a_word_does_not_end_naming() {
        let mut n = Naming::default();
        said(&mut n);
        assert_eq!(said(&mut n), None, "it may still be answered");
        n.asked_at = Instant::now().checked_sub(ANSWER_TIME);
        assert_eq!(said(&mut n), Some(Do::Ask(2)));
        // The old answer after all, then ours: both are kept back.
        assert_eq!(n.answer(RENAMED), (true, None));
        assert_eq!(n.answer(RENAMED), (true, None));
    }

    #[test]
    fn a_name_the_person_gives_stays_and_late_lines_are_kept_back() {
        let names = AutoName::default();
        assert_eq!(names.answer(RENAMED), (false, None), "nothing was asked");
        said(&mut names.lock());
        assert_eq!(names.answer("Exported to a.html"), (false, None));
        names.named_by_person(Some("Mine"));
        assert_eq!(names.answer("Session renamed to Mine."), (false, None), "their own answer is shown");
        assert_eq!(names.answer(RENAMED), (true, Some(Do::PutBack("Mine".into()))), "ours reached the engine after theirs");
        assert_eq!(names.answer(RENAMED), (false, None));
        assert_eq!(said(&mut names.lock()), None);

        // They ask the engine themselves: only their request is answered, and they see it.
        let names = AutoName::default();
        said(&mut names.lock());
        names.named_by_person(None);
        assert_eq!(names.answer(RENAMED), (false, None));

        // After an error the engine may still answer.
        let names = AutoName::default();
        said(&mut names.lock());
        { let mut n = names.lock(); (n.asked, n.late) = (None, 1); }
        assert_eq!(names.answer(DECLINED), (true, None));
    }
}
