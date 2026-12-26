//! How long a person waits for the first word, and what keeps that short.

use serde_json::Value;

/// The engine finds memories by meaning with a language model of its own: 630 MB of memory, and three seconds to load whenever it was not used for 15 minutes
/// (measured 24 Dec 2026: the first "hi" of a new chat waited 3.3 s before it was sent at all). On a computer with 8 GB it goes by the words instead, which needs
/// no model. The same where that model is not on the computer yet (`here`): it is fetched only for who chose it. Nothing that was remembered is changed. Whoever chose
/// anything about it in Settings keeps that. `settings`: the person's config.yml.
///
/// Every start also switches off the engine's own copying of a chat's words into memory, whatever the person's or a folder's settings say: it passes no
/// mask for keys (before-tool.js), and what is remembered is written with the memory tools only.
pub(crate) fn memory_overlay(memory_bytes: Option<u64>, here: bool, settings: &str) -> &'static str {
    let small = memory_bytes.is_some_and(|bytes| bytes < 12 << 30);
    let chosen = settings.lines().any(|line| {
        let line = line.trim_start();
        ["noEmbeddings:", "embeddingModel:", "embeddingVariant:", "embeddingApiUrl:"].iter().any(|key| line.starts_with(key))
    });
    if (small || !here) && !chosen { "mnemopi:\n  autoRetain: false\n  noEmbeddings: true\n" } else { "mnemopi:\n  autoRetain: false\n" }
}

/// The memory of this computer; `None` where it is not asked for.
#[cfg(unix)]
pub(crate) fn computer_memory() -> Option<u64> {
    // SAFETY: both calls only read a number of the system.
    let (pages, size) = unsafe { (libc::sysconf(libc::_SC_PHYS_PAGES), libc::sysconf(libc::_SC_PAGESIZE)) };
    u64::try_from(pages).ok()?.checked_mul(u64::try_from(size).ok()?).filter(|bytes| *bytes > 0)
}
#[cfg(not(unix))]
pub(crate) fn computer_memory() -> Option<u64> {
    None
}

/// Writes one line for the first answer after each message: what we needed before it was sent, and what the AI service needed. Numbers only, never words.
#[derive(Default)]
pub(crate) struct FirstWord {
    pressed: Option<u64>,
}

impl FirstWord {
    /// `message`: a finished message as the engine sends it.
    pub fn note(&mut self, message: &Value) -> Option<String> {
        let at = message.get("timestamp").and_then(Value::as_f64).map(|ms| ms as u64);
        match message.get("role").and_then(Value::as_str) {
            Some("user") => {
                self.pressed = at;
                None
            }
            Some("assistant") => {
                let pressed = self.pressed.take()?;
                let ms = |key: &str| message.get(key).and_then(Value::as_f64).map_or("?".to_owned(), |v| format!("{v:.0}"));
                let count = |key: &str| message.pointer(&format!("/usage/{key}")).and_then(Value::as_u64).unwrap_or(0);
                Some(format!(
                    "answer: sent after {} ms, first word {} ms later, whole {} ms; {} new tokens, {} known ones",
                    at.map_or(0, |sent| sent.saturating_sub(pressed)),
                    ms("ttft"),
                    ms("duration"),
                    count("input") + count("cacheWrite"),
                    count("cacheRead"),
                ))
            }
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_small_computer_remembers_without_a_model_of_its_own() {
        let (off, as_is) = ("mnemopi:\n  autoRetain: false\n  noEmbeddings: true\n", "mnemopi:\n  autoRetain: false\n");
        assert_eq!(memory_overlay(Some(8 << 30), true, "memory:\n  backend: mnemopi\n"), off);
        assert_eq!(memory_overlay(Some(16 << 30), true, ""), as_is);
        assert_eq!(memory_overlay(None, true, ""), as_is, "nobody knows how much there is: as the engine does it");
        assert_eq!(memory_overlay(Some(16 << 30), false, ""), off, "nothing is fetched that nobody chose");
        assert_eq!(memory_overlay(Some(16 << 30), false, "mnemopi:\n  noEmbeddings: false\n"), as_is);
        for own in ["mnemopi:\n  noEmbeddings: false\n", "mnemopi:\n  embeddingVariant: multilingual\n"] {
            assert_eq!(memory_overlay(Some(8 << 30), true, own), as_is, "what the person chose stays: {own}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn the_memory_of_this_computer_is_known() {
        assert!(computer_memory().is_some_and(|bytes| bytes > 256 << 20));
    }

    #[test]
    fn the_log_says_what_the_first_word_waited_for_and_no_word_of_it() {
        let mut first = FirstWord::default();
        assert_eq!(first.note(&json!({"role": "user", "content": "secret words", "timestamp": 1_000})), None);
        let answer = json!({"role": "assistant", "content": [{"type": "text", "text": "more words"}], "timestamp": 4_320, "ttft": 16_812.1, "duration": 19_047.2, "usage": {"input": 31_668, "cacheRead": 0}});
        assert_eq!(first.note(&answer).as_deref(), Some("answer: sent after 3320 ms, first word 16812 ms later, whole 19047 ms; 31668 new tokens, 0 known ones"));
        assert_eq!(first.note(&answer), None, "later steps of the same answer are not a first word");
    }
}
