//! What a chat has cost and how many times a model was asked, read from the files the engine keeps for it, only what was added since the last time.
//! This is what the limits are held against, so it counts every call that was paid for:
//!  * the chat's own file, all of it: answers of branches that were left, and what a shortened chat no longer shows (pin `session/session-entries.ts`: an
//!    answer is a `message`, everything else the engine asks a model for, such as shortening the chat or naming it, a `model_usage`);
//!  * its helpers' files, in the folder beside it (`<chat>/<helper>.jsonl`, a helper's own helpers one level down);
//!  * its advisors' files (`<chat>/__advisor*.jsonl`), told apart: the engine reports their cost nowhere (`advisor_cost_changed` carries no amount) and
//!    counts them back from there itself when a chat is reopened (pin `session/session-advisors.ts` 1757, `session/agent-session.ts` 17839).

use std::{
    collections::HashMap,
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

/// In a long run the files are read at most this often; before a message is sent they are always read.
const EVERY: Duration = Duration::from_secs(1);

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Tally {
    /// Money that is billed.
    pub micro: u64,
    /// The list price of what a subscription covers.
    pub covered: u64,
    pub requests: u64,
}

impl Tally {
    fn add(&mut self, other: Tally) {
        self.micro = self.micro.saturating_add(other.micro);
        self.covered = self.covered.saturating_add(other.covered);
        self.requests = self.requests.saturating_add(other.requests);
    }
}

#[derive(Default)]
struct Seen {
    /// How far the file was read, and which file it was.
    at: u64,
    id: u64,
    now: Tally,
    /// What was paid and is no longer in the file, since it was written anew.
    gone: Tally,
}

#[derive(Default)]
pub(crate) struct ChatSpend {
    folder: PathBuf,
    seen: HashMap<PathBuf, Seen>,
    last: Option<Instant>,
    payers: crate::payers::Payers,
}

fn is_advisor(path: &Path) -> bool {
    path.file_name().and_then(|n| n.to_str()).is_some_and(|name| name.starts_with("__advisor"))
}

#[cfg(unix)]
fn id_of(meta: &std::fs::Metadata) -> u64 {
    std::os::unix::fs::MetadataExt::ino(meta)
}

#[cfg(not(unix))]
fn id_of(_: &std::fs::Metadata) -> u64 {
    0
}

impl ChatSpend {
    /// Counts for the chat kept in `chat` from now on; the same chat keeps what was counted.
    pub fn follow(&mut self, chat: Option<&str>) {
        let folder = chat.map(|file| PathBuf::from(file).with_extension("")).unwrap_or_default();
        if folder != self.folder {
            *self = Self { folder, payers: std::mem::take(&mut self.payers), ..Self::default() };
        }
    }

    /// The file of the open chat, once it is known.
    pub fn file(&self) -> Option<PathBuf> {
        (!self.folder.as_os_str().is_empty()).then(|| self.folder.with_extension("jsonl"))
    }

    /// Who pays is known better now: everything is read once more.
    pub fn paid_by(&mut self, payers: &crate::payers::Payers) {
        if self.payers != *payers {
            self.payers = payers.clone();
            for seen in self.seen.values_mut() {
                (seen.at, seen.now) = (0, Tally::default());
            }
            self.refresh();
        }
    }

    /// Adds what was written since the last time. A line still being written is left for the next time.
    pub fn refresh(&mut self) {
        if !self.folder.as_os_str().is_empty() {
            self.last = Some(Instant::now());
            self.read_or_say(self.folder.with_extension("jsonl"));
            self.read_folder(&self.folder.clone());
        }
    }

    pub fn refresh_if_due(&mut self) {
        if self.last.is_none_or(|last| last.elapsed() >= EVERY) {
            self.refresh();
        }
    }

    pub fn advisors(&self) -> Tally {
        self.sum(true)
    }

    /// The chat and its helpers. `None` when the chat's file was not read.
    pub fn chat(&self) -> Option<Tally> {
        self.seen.contains_key(&self.folder.with_extension("jsonl")).then(|| self.sum(false))
    }

    fn sum(&self, advisors: bool) -> Tally {
        let mut all = Tally::default();
        for (_, seen) in self.seen.iter().filter(|(path, _)| is_advisor(path) == advisors) {
            all.add(seen.now);
            all.add(seen.gone);
        }
        all
    }

    fn read_folder(&mut self, folder: &Path) {
        for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
            let path = entry.path();
            if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                self.read_folder(&path);
            } else if path.extension().is_some_and(|e| e == "jsonl") {
                self.read_or_say(path);
            }
        }
    }

    /// A file that is not there (a chat nobody has written in yet) has cost nothing. One that cannot be read is missing from the sum, so that is said.
    fn read_or_say(&mut self, path: PathBuf) {
        let read = self.read_on(path);
        if !read.as_ref().is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound) {
            crate::unwaited::or_log("read what a chat has cost", read);
        }
    }

    fn read_on(&mut self, path: PathBuf) -> std::io::Result<()> {
        let mut file = File::open(&path)?;
        let meta = file.metadata()?;
        let seen = self.seen.entry(path).or_default();
        let mut paid = None;
        if meta.len() < seen.at || (seen.at > 0 && seen.id != id_of(&meta)) {
            let mut all = seen.now;
            all.add(seen.gone);
            paid = Some(all);
            *seen = Seen::default();
        }
        seen.id = id_of(&meta);
        file.seek(SeekFrom::Start(seen.at))?;
        let mut added = Vec::new();
        file.read_to_end(&mut added)?;
        let whole = added.iter().rposition(|b| *b == b'\n').map_or(0, |n| n + 1);
        seen.at += whole as u64;
        for line in added[..whole].split(|b| *b == b'\n') {
            // Most lines of a long chat are not calls; only those that can be are parsed.
            if !line.windows(7).any(|w| w == b"\"usage\"") {
                continue;
            }
            let Ok(entry) = serde_json::from_slice::<serde_json::Value>(line) else { continue };
            let said = match entry["type"].as_str() {
                Some("message") if entry["message"]["role"] == "assistant" => &entry["message"],
                Some("model_usage") => &entry,
                _ => continue,
            };
            let price = (said["usage"]["cost"]["total"].as_f64().unwrap_or(0.0).max(0.0) * 1e6).round() as u64;
            let (micro, covered) = if self.payers.covers(said) { (0, price) } else { (price, 0) };
            seen.now.add(Tally { micro, covered, requests: 1 });
        }
        if let Some(paid) = paid {
            seen.gone = Tally { micro: paid.micro.saturating_sub(seen.now.micro), covered: paid.covered.saturating_sub(seen.now.covered), requests: paid.requests.saturating_sub(seen.now.requests) };
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn each_review_is_counted_once_also_when_it_is_written_in_two_parts() {
        let root = std::env::temp_dir().join(format!("lios-chat-spend-{}", std::process::id()));
        std::fs::create_dir_all(root.join("chat")).unwrap();
        let line = |cost: f64| format!("{}\n", serde_json::json!({ "type": "message", "message": { "role": "assistant", "usage": { "cost": { "total": cost } } } }));
        std::fs::write(root.join("chat/__advisor.jsonl"), line(0.5)).unwrap();
        std::fs::write(root.join("chat/__advisor.second.jsonl"), line(0.25)).unwrap();
        std::fs::write(root.join("chat/helper.jsonl"), line(9.0)).unwrap();
        std::fs::create_dir_all(root.join("chat/helper")).unwrap();
        std::fs::write(root.join("chat/helper/__advisor.jsonl"), line(0.25)).unwrap();
        let mut spend = ChatSpend::default();
        spend.follow(root.join("chat.jsonl").to_str());
        spend.refresh();
        spend.refresh();
        assert_eq!((spend.advisors().micro, spend.advisors().requests), (1_000_000, 3));

        let next = line(1.0);
        let (first, second) = next.split_at(20);
        let mut file = std::fs::OpenOptions::new().append(true).open(root.join("chat/__advisor.jsonl")).unwrap();
        file.write_all(first.as_bytes()).unwrap();
        spend.refresh();
        assert_eq!(spend.advisors().requests, 3);
        file.write_all(second.as_bytes()).unwrap();
        spend.refresh();
        assert_eq!((spend.advisors().micro, spend.advisors().requests), (2_000_000, 4));

        std::fs::write(root.join("chat/__advisor.jsonl"), line(2.0)).unwrap();
        spend.refresh();
        assert_eq!(spend.advisors(), Tally { micro: 2_500_000, covered: 0, requests: 4 }, "a file written anew is read from its start, and what was asked before stays asked");

        spend.follow(root.join("other.jsonl").to_str());
        spend.refresh();
        assert_eq!((spend.advisors().micro, spend.advisors().requests), (0, 0), "another chat begins at nothing");
        std::fs::remove_dir_all(root).unwrap();
    }

    /// Three answers, one of them on a branch that was left, the chat shortened and named, and a helper that asked twice.
    #[test]
    fn everything_the_chat_paid_for_is_counted_from_its_whole_file() {
        let root = std::env::temp_dir().join(format!("lios-chat-spend-whole-{}", std::process::id()));
        std::fs::create_dir_all(root.join("chat")).unwrap();
        let usage = serde_json::json!({ "totalTokens": 10, "cost": { "total": 0.5 } });
        let answer = |id: &str, parent: &str| format!("{}\n", serde_json::json!({ "type": "message", "id": id, "parentId": parent, "message": { "role": "assistant", "usage": usage } }));
        let other = |what: &str| format!("{}\n", serde_json::json!({ "type": "model_usage", "purpose": what, "usage": usage }));
        let asked = "{\"type\":\"message\",\"message\":{\"role\":\"user\",\"content\":\"what is \\\"usage\\\"?\"}}\n";
        let chat = [asked.to_owned(), answer("a", "u"), answer("b", "u"), other("compaction:summary"), "{\"type\":\"compaction\",\"summary\":\"s\"}\n".into(), answer("c", "b"), other("title")].concat();
        std::fs::write(root.join("chat.jsonl"), &chat).unwrap();
        std::fs::write(root.join("chat/helper.jsonl"), answer("h", "x") + &answer("i", "h")).unwrap();
        let mut spend = ChatSpend::default();
        spend.follow(root.join("chat.jsonl").to_str());
        assert_eq!(spend.chat(), None, "not read is not nothing");
        spend.refresh();
        assert_eq!(spend.chat(), Some(Tally { micro: 3_500_000, covered: 0, requests: 7 }));
        // The engine writes the same chat anew in another file's place, a little longer: nothing counts twice.
        std::fs::write(root.join("new"), format!("{{\"type\":\"session\"}}\n{chat}")).unwrap();
        std::fs::rename(root.join("new"), root.join("chat.jsonl")).unwrap();
        spend.refresh();
        assert_eq!(spend.chat(), Some(Tally { micro: 3_500_000, covered: 0, requests: 7 }));
        std::fs::remove_dir_all(root).unwrap();
    }

    /// Paid 10, then the engine writes a shorter file that holds 4, and 5 more are paid: 15 were paid.
    #[test]
    fn spending_after_a_file_was_written_shorter_adds_to_all_that_was_paid() {
        let root = std::env::temp_dir().join(format!("lios-chat-spend-short-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let answers = |n: usize| "{\"type\":\"message\",\"message\":{\"role\":\"assistant\",\"usage\":{\"cost\":{\"total\":1.0}}}}\n".repeat(n);
        let file = root.join("chat.jsonl");
        let mut spend = ChatSpend::default();
        spend.follow(file.to_str());
        let mut now = |held: usize, anew: bool| {
            let to = if anew { root.join("new") } else { file.clone() };
            std::fs::write(&to, answers(held)).unwrap();
            std::fs::rename(&to, &file).unwrap();
            spend.refresh();
            spend.chat().unwrap().requests
        };
        assert_eq!(now(10, true), 10);
        assert_eq!(now(4, true), 10, "written shorter");
        assert_eq!(now(9, false), 15, "five more in the same file");
        assert_eq!(now(3, true), 15);
        assert_eq!(now(4, false), 16);
        std::fs::remove_dir_all(root).unwrap();
    }
}
