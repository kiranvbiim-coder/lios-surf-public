//! Live masking of text meant for a person's eyes, such as the model's reasoning as it streams (design note L, section 3).
//!
//! Text is judged in whole *units*, never in fragments. A unit is a run of non-space characters (a "word"), joined with the
//! next word when the two only make sense together: a key and its value (`password:` `hunter2`), `Bearer` and its token, an
//! `Authorization:` header to the end of its line, a private key block. [`mask_text`] is the rule for a whole text; a
//! [`StreamMasker`] gives exactly the same text, however the input is cut, because both walk the same units and a unit is
//! only judged once it is complete.
//!
//! * The unfinished word at the end of what has arrived is held back, never shown.
//! * A word of more than [`MAX_WORD`] bytes is a blob, not a word: it becomes one `[hidden]`. A web address may be longer, and letters of a
//!   language written without spaces do not count (see [`too_long`]); there a clause also ends at `、` or `。`.
//! * After a silence the host may call [`StreamMasker::flush_undecided`]. It never shows half a word: it shows `[hidden]` for
//!   what was waiting and hides the rest of that word when it arrives.

use std::sync::LazyLock;

use regex::Regex;

use crate::{
    display_path::MaskContext,
    mask_unit::mask_unit,
    redact::{HASH_NAMES, HIDDEN, hide_codes_in_address, in_quoted_secret, secret_names, tagged_secret},
};

/// The longest value in quotes that is waited for: a quote that never closes must not hold back the rest of a long line.
const QUOTED_MOST: usize = 2048;

/// The longest word shown. A longer run without spaces is cut and hidden.
pub const MAX_WORD: usize = 256;
/// The longest web address shown.
const MAX_ADDRESS: usize = 2048;
/// The longest word of letters that are not ASCII, so that what is held back stays small.
const MAX_CLAUSE: usize = 4096;

/// Whether `word` is a blob. Once the beginning of a word is one, so is all of it: a stream decides the same as the whole text.
fn too_long(word: &str) -> bool {
    if word.len() <= MAX_WORD {
        return false;
    }
    let ascii = |part: &str| part.bytes().filter(u8::is_ascii).count();
    let address = address_in(word);
    word.len() > MAX_CLAUSE || address.len() > MAX_ADDRESS || ascii(&word[..address.start]) + ascii(&word[address.end..]) > MAX_WORD
}

/// Where the web address in `word` stands, to the mark that ends it; empty when there is none. One that begins later than here is not looked for:
/// before its beginning is whole, what stands before it could be too long already, and a stream would decide otherwise than the whole text.
fn address_in(word: &str) -> std::ops::Range<usize> {
    let begins = ["http://", "https://"].iter().filter_map(|scheme| word.find(scheme)).min().filter(|at| *at <= MAX_WORD - 16);
    let Some(from) = begins else { return 0..0 };
    from..word[from..].find(['"', '\'', '`', '<', '>', '\\', ')', ']']).map_or(word.len(), |n| from + n)
}

/// Where a clause of a language without spaces ends inside `word`. Only in plain words: behind a name (`password:秘密、…`), in an address or in
/// a path the mark can be part of the value.
fn clause_end(word: &str) -> Option<usize> {
    let mark = word.find(['、', '。', '，', '；', '！', '？'])?;
    let plain = !word[..mark].contains([':', '=', '/', '\\', '"', '\'', '`', '<', '@']);
    plain.then(|| mark + word[mark..].chars().next().map_or(0, char::len_utf8))
}

fn rx(pattern: &str) -> Regex {
    Regex::new(pattern).expect("a built-in masking pattern")
}

/// The unit so far ends where a value is still to come.
static VALUE_COMES: LazyLock<Regex> = LazyLock::new(|| {
    rx(&format!(r#"(?i)(?:(?:{})(?:\\*["'])?\s*[:=]?\s*(?:\\*["'])?|(?-u:\b)(?:authorization|proxy-authorization)["']?\s*[:=]?\s*["']?|["'](?:set-)?cookie\s*:\s*|(?-u:\b)(?:bearer|basic)|(?:^|\s|[^\x00-\x7F])(?:-u|--user|--proxy-user)|(?-u:\b)login(?:\s+\S+)?)$"#, secret_names()))
});
/// An authorization header, or a cookie header in quotes: everything to the end of the line is its value.
static AUTH_LINE: LazyLock<Regex> = LazyLock::new(|| rx(r#"(?i)(?-u:\b)(?:authorization|proxy-authorization)\s*[:=]|["'](?:set-)?cookie\s*:|(?-u:\b)(?:set-)?cookie\s*:\s*[^\s=;"']+="#));
/// The next word on the line may be the commit or checksum this names (see `redact::known_hashes`).
static HASH_COMES: LazyLock<Regex> = LazyLock::new(|| rx(&format!(r#"(?i)(?:^|[^\w-])(?:{HASH_NAMES})["'`]?\s*[:=]?$"#)));
static KEY_BEGIN: LazyLock<Regex> = LazyLock::new(|| rx(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"));
static KEY_END: LazyLock<Regex> = LazyLock::new(|| rx(r"-----END [A-Z ]*PRIVATE KEY-----"));

#[derive(Clone, Copy, PartialEq, Eq)]
enum More {
    /// The next word belongs to this unit.
    Any,
    /// The next word belongs to this unit unless a line ends first.
    SameLine,
}

fn wants_more(unit: &str) -> Option<More> {
    if let Some(begin) = unit.rfind("-----BEGIN") {
        let tail = &unit[begin..];
        let header_done = KEY_BEGIN.is_match(tail);
        if header_done && !KEY_END.is_match(tail) {
            return Some(More::Any);
        }
        if !header_done && tail.len() < 80 {
            return Some(More::Any);
        }
    }
    if let Some(found) = AUTH_LINE.find(unit) {
        // Inside quotes (`-H 'Authorization: Bearer x'`) the header ends at the closing quote, not at the end of the line.
        let quote = found.as_str().chars().next().filter(|c| matches!(c, '\'' | '"')).or_else(|| unit[..found.start()].chars().next_back()).filter(|c| matches!(c, '\'' | '"'));
        if quote.is_some_and(|q| unit.len() > found.end() && unit.ends_with(q)) {
            return None;
        }
        return Some(More::SameLine);
    }
    // The value of a tag goes on to the closing tag, or the end of its line.
    if let Some(value) = tagged_secret(unit, 0).filter(|v| v.end == unit.len()) {
        return Some(if value.is_empty() { More::Any } else { More::SameLine });
    }
    if VALUE_COMES.is_match(unit) {
        return Some(More::Any);
    }
    if unit.len() < QUOTED_MOST && in_quoted_secret(unit) {
        return Some(More::SameLine);
    }
    HASH_COMES.is_match(unit).then_some(More::SameLine)
}

enum Scan {
    /// More text must arrive before this can be judged.
    Wait,
    /// The next word is a blob; this many bytes of the buffer are it (all of them when it is still arriving).
    Blob { bytes: usize, arriving: bool },
    /// The unit is the first `bytes` bytes of the buffer.
    Unit(usize),
}

/// Reads the unit at the start of `buf` (which starts with a non-space). `last` means no more text will come.
fn scan(buf: &str, last: bool) -> Scan {
    let mut end = 0;
    let mut mode = None;
    loop {
        let rest = &buf[end..];
        let word_from = end + (rest.len() - rest.trim_start().len());
        let gap = &buf[end..word_from];
        if end > 0 {
            if mode == Some(More::SameLine) && gap.contains(['\n', '\r']) {
                return Scan::Unit(end);
            }
            if word_from == buf.len() {
                return if last { Scan::Unit(end) } else { Scan::Wait };
            }
        }
        let word_to = buf[word_from..].find(char::is_whitespace).map_or(buf.len(), |n| word_from + n);
        let arriving = word_to == buf.len() && !last;
        if end == 0
            && let Some(clause) = clause_end(&buf[..word_to]).filter(|n| !too_long(&buf[..*n]))
        {
            return Scan::Unit(clause);
        }
        if too_long(&buf[word_from..word_to]) {
            return if end == 0 { Scan::Blob { bytes: word_to, arriving } } else { Scan::Unit(end) };
        }
        if arriving {
            return Scan::Wait;
        }
        end = word_to;
        match wants_more(&buf[..end]) {
            Some(next) => mode = Some(next),
            None => return Scan::Unit(end),
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Skip {
    No,
    /// The rest of the word being read is already covered by a placeholder.
    RestOfWord,
    /// The next word is covered by a placeholder.
    NextWord,
}

pub struct StreamMasker {
    ctx: MaskContext,
    buf: String,
    skip: Skip,
}

impl StreamMasker {
    pub fn new(ctx: MaskContext) -> Self {
        Self { ctx, buf: String::new(), skip: Skip::No }
    }

    /// Takes the next piece of text and returns what is safe to show now.
    pub fn push(&mut self, text: &str) -> String {
        self.buf.push_str(text);
        self.drain(false)
    }

    /// The text has ended: judges and returns everything still held.
    pub fn finish(&mut self) -> String {
        let out = self.drain(true);
        self.skip = Skip::No;
        out
    }

    /// Whether some text is being held back.
    pub fn has_pending(&self) -> bool {
        self.buf.chars().any(|c| !c.is_whitespace())
    }

    /// For a silence of the stream (about 400 ms): shows `[hidden]` for what is held and nothing of it, and covers the rest
    /// of that word when it arrives. Returns an empty string when nothing is held.
    pub fn flush_undecided(&mut self) -> String {
        if !self.has_pending() {
            return String::new();
        }
        let ends_in_space = self.buf.ends_with(char::is_whitespace);
        let trailing: String = self.buf.chars().rev().take_while(|c| c.is_whitespace()).collect::<Vec<_>>().into_iter().rev().collect();
        self.buf.clear();
        self.skip = if ends_in_space { Skip::NextWord } else { Skip::RestOfWord };
        format!("{HIDDEN}{trailing}")
    }

    fn drain(&mut self, last: bool) -> String {
        // The text is read through a moving position and cut once at the end: cutting the front off a large buffer for every word would take time quadratic in its size.
        let buf = std::mem::take(&mut self.buf);
        let mut at = 0;
        let mut out = String::new();
        loop {
            let rest = &buf[at..];
            // A word already covered by a placeholder.
            match self.skip {
                Skip::No => {}
                Skip::RestOfWord => match rest.find(char::is_whitespace) {
                    Some(n) => {
                        at += n;
                        self.skip = Skip::No;
                    }
                    None => {
                        at = buf.len();
                        break;
                    }
                },
                Skip::NextWord => {
                    let space = rest.len() - rest.trim_start().len();
                    out.push_str(&rest[..space]);
                    at += space;
                    if at == buf.len() {
                        break;
                    }
                    self.skip = Skip::RestOfWord;
                    continue;
                }
            }
            let rest = &buf[at..];
            // Spaces are never secret.
            let space = rest.len() - rest.trim_start().len();
            out.push_str(&rest[..space]);
            at += space;
            if at == buf.len() {
                break;
            }
            match scan(&buf[at..], last) {
                Scan::Wait => break,
                Scan::Blob { bytes, arriving } => {
                    out.push_str(HIDDEN);
                    at += bytes;
                    if arriving {
                        self.skip = Skip::RestOfWord;
                    }
                }
                Scan::Unit(bytes) => {
                    let unit = &buf[at..at + bytes];
                    let long = unit.len() > MAX_WORD && unit.contains("://");
                    out.push_str(&if long { mask_unit(&hide_codes_in_address(unit), &self.ctx) } else { mask_unit(unit, &self.ctx) });
                    at += bytes;
                }
            }
        }
        self.buf = buf[at..].to_owned();
        out
    }
}

/// The whole-text rule: `text` as a person may see it. A [`StreamMasker`] fed the same text in any pieces shows the same.
pub fn mask_text(text: &str, ctx: &MaskContext) -> String {
    let mut masker = StreamMasker::new(ctx.clone());
    let mut out = masker.push(text);
    out.push_str(&masker.finish());
    out
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;

    fn ctx() -> MaskContext {
        MaskContext::with_home(Path::new("/Users/zed_user/proj"), Some("/Users/zed_user"))
    }

    fn m(text: &str) -> String {
        mask_text(text, &ctx())
    }

    /// Secrets, each a distinctive string, and the words around them that are fine to show.
    const SECRETS: &[&str] = &[
        "zed_user",
        "sk-proj-abcdefghijklmnopqrstuvwxyz012345",
        "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
        "tok_ABCDEFGH12345678xyz",
        "hunter2zed",
        "dGhpcyBpcyBhIHZlcnkgbG9uZyBiYXNlNjQgc2VjcmV0IHZhbHVl0123456789",
        "MIIEvQIBADANBgkqhkiG9w0BAQEF",
    ];

    const FIXTURES: &[&str] = &[
        "I will read /Users/zed_user/secretplan/plan.txt now, then think.",
        "open /Users/zed_user/proj/src/a.rs please and also ~/.omp/agent/secretplan.yml.",
        "windows C:\\Users\\zed_user\\secretplan.txt ok and \"/Users/zed_user/x\" quoted",
        "key sk-proj-abcdefghijklmnopqrstuvwxyz012345 end and ghp_abcdefghijklmnopqrstuvwxyz0123456789.",
        "send Authorization: Bearer tok_ABCDEFGH12345678xyz\nnext line is fine",
        "the password: hunter2zed and more words; api_key=hunter2zed too; \"password\": \"hunter2zed\"",
        "blob dGhpcyBpcyBhIHZlcnkgbG9uZyBiYXNlNjQgc2VjcmV0IHZhbHVl0123456789 done",
        "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEF\n-----END PRIVATE KEY----- after",
        "I will call mcp__finance_calc_bond_price then omp and oh-my-pi and OMP.",
        "plain words only, nothing to hide here at all.",
    ];

    fn feed(parts: &[&str]) -> Vec<String> {
        let mut masker = StreamMasker::new(ctx());
        let mut chunks: Vec<String> = parts.iter().map(|p| masker.push(p)).collect();
        chunks.push(masker.finish());
        chunks
    }

    fn no_secret_fragment(chunk: &str) {
        for secret in SECRETS {
            let bytes = secret.as_bytes();
            for w in bytes.windows(6) {
                if let Ok(piece) = std::str::from_utf8(w) {
                    assert!(!chunk.contains(piece), "a fragment {piece:?} of {secret:?} reached the screen in {chunk:?}");
                }
            }
        }
        assert!(!chunk.to_lowercase().contains("oh-my-pi"), "{chunk:?}");
        assert!(!chunk.contains("/Users") && !chunk.contains("C:\\"), "{chunk:?}");
        for word in chunk.split(|c: char| !c.is_alphanumeric() && c != '-' && c != '_') {
            assert!(!word.eq_ignore_ascii_case("omp"), "the product name reached the screen in {chunk:?}");
        }
    }

    #[test]
    fn the_whole_text_rule_hides_secrets_and_the_product_name_and_shows_paths_with_home_as_tilde() {
        assert_eq!(m("I will read /Users/zed_user/secretplan/plan.txt now, then think."), "I will read ~/secretplan/plan.txt now, then think.");
        assert_eq!(m("open /Users/zed_user/proj/src/a.rs please"), "open src/a.rs please");
        assert_eq!(m("see ~/.omp/agent/models.yml."), "see ~/.lios/agent/models.yml.");
        assert_eq!(m("at C:\\Users\\zed_user\\a.txt ok"), "at ~\\a.txt ok");
        assert_eq!(m("run omp now, OMP, oh-my-pi"), "run LiOS now, LiOS, LiOS-Surf");
        assert_eq!(m("call mcp__finance_calc_bond_price now"), "call mcp__finance_calc_bond_price now");
        assert_eq!(m("Authorization: Bearer tok_ABCDEFGH12345678xyz\nnext"), "Authorization: [hidden]\nnext");
        assert_eq!(m("the password: hunter2zed and more"), "the password: [hidden] and more");
        assert_eq!(m("Bearer abcdefgh12345678 ok"), "Bearer [hidden] ok");
        assert_eq!(m("a -----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY----- z"), "a [hidden private key] z");
        assert_eq!(m("version 1.2.3 of fin-calc, 3 files, 100 words."), "version 1.2.3 of fin-calc, 3 files, 100 words.");
        assert_eq!(m("a url https://example.com/x/y stays text"), "a url https://example.com/x/y stays text");
        assert_eq!(m("slash /compact and and/or and 1/2 stay"), "slash /compact and and/or and 1/2 stay");
    }

    #[test]
    fn every_split_point_gives_the_same_text_as_the_whole_and_never_shows_a_fragment() {
        for fixture in FIXTURES {
            let whole = m(fixture);
            no_secret_fragment(&whole);
            for cut in 0..=fixture.len() {
                if !fixture.is_char_boundary(cut) {
                    continue;
                }
                let chunks = feed(&[&fixture[..cut], &fixture[cut..]]);
                for chunk in &chunks {
                    no_secret_fragment(chunk);
                }
                assert_eq!(chunks.concat(), whole, "split at {cut} of {fixture:?}");
            }
            // One character at a time is the hardest split of all.
            let singles: Vec<String> = fixture.chars().map(String::from).collect();
            let parts: Vec<&str> = singles.iter().map(String::as_str).collect();
            let chunks = feed(&parts);
            chunks.iter().for_each(|c| no_secret_fragment(c));
            assert_eq!(chunks.concat(), whole, "char by char: {fixture:?}");
        }
    }

    /// A tiny seeded generator so the fuzz run is the same every time.
    struct Rng(u64);
    impl Rng {
        fn next(&mut self) -> u64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            self.0
        }
        fn below(&mut self, n: usize) -> usize {
            (self.next() % n as u64) as usize
        }
    }

    #[test]
    fn two_thousand_random_texts_cut_at_random_points_never_show_a_secret_and_match_the_whole() {
        const WORDS: &[&str] = &["thinking", "about", "the", "bond", "price", "then", "check", "file", "and", "maybe", "retry", "é", "🚀", "1.25", "(done)", "\"quoted\""];
        const PIECES: &[&str] = &[
            "/Users/zed_user/secretplan/plan.txt",
            "/Users/zed_user/proj/src/a.rs",
            "~/.omp/agent/secretplan.yml",
            "C:\\Users\\zed_user\\secretplan.txt",
            "/home/zed_user/x",
            "sk-proj-abcdefghijklmnopqrstuvwxyz012345",
            "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
            "Bearer tok_ABCDEFGH12345678xyz",
            "Authorization: Bearer tok_ABCDEFGH12345678xyz",
            "password: hunter2zed",
            "api_key=hunter2zed",
            "dGhpcyBpcyBhIHZlcnkgbG9uZyBiYXNlNjQgc2VjcmV0IHZhbHVl0123456789",
            "omp",
            "oh-my-pi",
            "mcp__finance_calc_bond_price",
            "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEF\n-----END PRIVATE KEY-----",
        ];
        let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
        for case in 0..2000 {
            let mut text = String::new();
            for _ in 0..(3 + rng.below(12)) {
                if rng.below(3) == 0 {
                    text.push_str(PIECES[rng.below(PIECES.len())]);
                } else {
                    text.push_str(WORDS[rng.below(WORDS.len())]);
                }
                text.push_str([" ", " ", "\n", ", ", ". ", "  ", "=", "(", "\"", ":"][rng.below(10)]);
            }
            let whole = m(&text);
            no_secret_fragment(&whole);
            let mut cuts: Vec<usize> = (0..rng.below(6)).map(|_| rng.below(text.len() + 1)).collect();
            cuts.sort_unstable();
            let mut parts: Vec<&str> = Vec::new();
            let mut from = 0;
            for cut in cuts {
                let mut cut = cut.max(from);
                while !text.is_char_boundary(cut) {
                    cut += 1;
                }
                parts.push(&text[from..cut]);
                from = cut;
            }
            parts.push(&text[from..]);
            let chunks = feed(&parts);
            for chunk in &chunks {
                no_secret_fragment(chunk);
            }
            assert_eq!(chunks.concat(), whole, "case {case}: {text:?} in {parts:?}");
        }
    }

    #[test]
    fn an_unfinished_word_is_held_until_it_is_whole() {
        let mut masker = StreamMasker::new(ctx());
        assert_eq!(masker.push("see /Users/zed_us"), "see ");
        assert!(masker.has_pending());
        assert_eq!(masker.push("er/secretplan.txt now"), "~/secretplan.txt ");
        assert_eq!(masker.finish(), "now");
        assert!(!masker.has_pending());
    }

    #[test]
    fn silence_never_shows_half_a_token_it_shows_a_placeholder_and_swallows_the_rest_of_that_token() {
        let mut masker = StreamMasker::new(ctx());
        let mut shown = masker.push("see /Users/zed_us");
        shown += &masker.flush_undecided();
        assert_eq!(shown, "see [hidden]");
        assert!(!masker.has_pending());
        shown += &masker.push("er/secretplan.txt and more");
        shown += &masker.finish();
        assert_eq!(shown, "see [hidden] and more");
        // Nothing waiting: nothing to flush.
        let mut empty = StreamMasker::new(ctx());
        assert_eq!(empty.push("whole wor"), "whole ");
        assert_eq!(empty.flush_undecided(), "[hidden]", "the unfinished word is held, so it is replaced");
        assert_eq!(empty.flush_undecided(), "", "nothing is waiting any more");
        // A key waiting for its value stays hidden when the value arrives after the silence.
        let mut waiting = StreamMasker::new(ctx());
        let mut out = waiting.push("the password: ");
        out += &waiting.flush_undecided();
        out += &waiting.push("hunter2zed and more");
        out += &waiting.finish();
        assert!(!out.contains("hunter2zed"), "{out:?}");
    }

    #[test]
    fn a_token_that_never_ends_is_cut_at_256_bytes_and_hidden_without_growing_the_buffer() {
        let mut masker = StreamMasker::new(ctx());
        let mut shown = masker.push("start ");
        let block = "a".repeat(10_000);
        for _ in 0..100 {
            shown += &masker.push(&block); // one million bytes in all
        }
        shown += &masker.push(" end");
        shown += &masker.finish();
        assert_eq!(shown, "start [hidden] end");
        assert_eq!(m(&format!("x {} y", "g".repeat(257))), "x [hidden] y");
        assert_eq!(m(&format!("x {} y", "g".repeat(256))), format!("x {} y", "g".repeat(256)));
    }

    #[test]
    fn odd_input_never_panics() {
        for input in ["", "\u{0}", "\"", "Authorization:", "bearer ", "password=", "-----BEGIN", "~", "/", "C:\\", &"é".repeat(600), &"a1 ".repeat(3000)] {
            let _ = m(input);
        }
    }

    /// `(what it is, the text, the parts of it that must not be shown)`. Each is planted alone, bare in a text. The values are put together
    /// here from pieces so that no line of this file looks like a key to a scanner.
    fn bare_secrets() -> Vec<(&'static str, String, Vec<String>)> {
        let body = |n: usize| "aB3dE6gH9jK2mN5pQ8rS1tU4vW7xY0zC".chars().cycle().take(n).collect::<String>();
        let hex = |n: usize| "9f86d081884c7d659a2feaa0c55ad015".chars().cycle().take(n).collect::<String>();
        let one = |what: &'static str, value: String| (what, format!("use {value} now"), vec![value]);
        let around = |what: &'static str, before: &str, value: String, after: &str| (what, format!("{before}{value}{after}"), vec![value]);
        vec![
            one("Stripe live", format!("sk_{}_{}", "live", body(24))),
            one("Stripe restricted", format!("rk_{}_{}", "live", body(24))),
            one("Stripe test", format!("sk_{}_{}", "test", body(24))),
            one("Stripe webhook", format!("wh{}_{}", "sec", body(32))),
            one("GitLab", format!("gl{}-{}", "pat", body(20))),
            one("Hugging Face", format!("h{}_{}", "f", body(34))),
            one("Google client", format!("GOC{}-{}", "SPX", body(28))),
            one("Google API", format!("AI{}{}", "za", body(35))),
            one("npm", format!("np{}_{}", "m", body(36))),
            one("Telegram", format!("{}:{}", "123456789", body(35))),
            around("Telegram in an address", "https://api.telegram.org/bot", format!("{}:{}", "123456789", body(35)), "/getMe"),
            one("Twilio", format!("S{}{}", "K", hex(32))),
            around("Slack webhook", "post to https://hooks.slack.com/services/", format!("T{}/B{}/{}", "0123ABCD", "0456EFGH", body(24)), " now"),
            around("Azure SAS", "https://a.blob.core.windows.net/c/f?sv=2022-11-02&sr=b&sig=", format!("{}%2B{}%3D", body(9), body(12)), "&se=2027"),
            around("signature", "https://a.b/f?expires=5&Signature=", "planted9value".into(), "&x=1"),
            around("AWS signature", "https://s3.aws/f?X-Amz-Expires=60&X-Amz-Signature=", hex(24), "&x=1"),
            around("AWS session", "https://s3.aws/f?X-Amz-Security-Token=", "planted%2Fvalue%2B9".into(), "&x=1"),
            around("access token in an address", "https://a.b/f?access_token=", "planted9value".into(), "#top"),
            around("key in an address", "GET https://maps.a.b/js?v=3&key=", "planted9valueplanted".into(), "&x=1"),
            around("XML", "<user>bob</user><password>", "hunter2zed".into(), "</password>"),
            around("XML, words", "<db:password type=\"x\">", "hunter2 zed".into(), "</db:password> after"),
            around("XML over lines", "<clientSecret>\n  ", "hunter2zed".into(), "\n</clientSecret>\nafter"),
            around("XML cut short", "a <password>", "hunter2zed".into(), ""),
            around("a quoted value of several words", "the password: \"", "correct horse battery staple".into(), "\" then more"),
            around("single quotes", "api_key = '", "planted9 value8 xyz".into(), "', next"),
            around("backticks", "secret: `", "correct horse battery".into(), "` then"),
            around("an escaped quote inside", "password: \"", r#"correct \" horse battery"#.into(), "\" then more"),
            around("the other quote inside", "password: \"", "it's correct horse".into(), "\" then more"),
            around("JSON inside a quoted log line", "log: \"{\\\"password\\\": \\\"", "hunter2zed".into(), "\\\", \\\"a\\\": 1}\""),
            around("a quoted value cut short", "a\npassword: \"", "correct horse battery".into(), ""),
            around("netrc", "machine a.b login bob password ", "hunter2zed".into(), " after"),
            around("netrc over lines", "machine a.b\n  login bob\n  password ", "hunter2zed".into(), "\nafter"),
            around("passphrase", "passphrase: ", "hunter2zed".into(), " after"),
            around("cookie line", "> Cookie: ", "sid=planted9value; other=planted8value".into(), "\nnext"),
            around("set-cookie line", "< set-cookie: ", "sid=planted9value; Path=/".into(), "\nnext"),
        ]
    }

    #[test]
    fn a_secret_that_stands_bare_in_a_text_is_hidden_however_the_text_is_cut() {
        let mut bad = Vec::new();
        for (what, text, secrets) in bare_secrets() {
            let whole = m(&text);
            let pieces = |shown: &str| secrets.iter().any(|s| s.as_bytes().windows(8).any(|w| shown.contains(std::str::from_utf8(w).unwrap())));
            if pieces(&whole) {
                bad.push(format!("{what}: {whole}"));
                continue;
            }
            assert!(whole.contains(HIDDEN), "{what}: {whole}");
            for cut in 0..=text.len() {
                let chunks = feed(&[&text[..cut], &text[cut..]]);
                assert!(!chunks.iter().any(|c| pieces(c)), "{what} cut at {cut}: {chunks:?}");
                assert_eq!(chunks.concat(), whole, "{what} cut at {cut}");
            }
        }
        assert!(bad.is_empty(), "{} of {} shown:\n{}", bad.len(), bare_secrets().len(), bad.join("\n"));
    }

    /// The owner's rule (22 Dec 2026): a commit or a checksum the text says is one is shown, any other long code is not.
    #[test]
    fn a_commit_or_checksum_is_shown_only_when_the_words_before_it_say_so_however_the_text_is_cut() {
        let (commit, sum) = ("e6aaf19a4e234a30bf5b96c1d4e0a95e9b78d412", "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08");
        let shown = [
            format!("commit {commit}\nAuthor: Bob"),
            format!("commit {commit} (HEAD -> main)"),
            format!("tree {commit}\nparent {commit}\nauthor x"),
            format!("100644 blob {commit}\tREADME.md"),
            format!("It is in commit `{commit}`, on main."),
            format!("Updating {commit}..{commit} now"),
            format!("index {commit}...{commit} 100644"),
            format!("name = \"serde\"\nchecksum = \"{sum}\"\n"),
            format!("Digest: sha256:{sum}\nStatus: ok"),
            format!("image@sha256:{sum}"),
            format!("\"commit\": \"{commit}\","),
            "\"integrity\": \"sha512-z4PhNX7vuL3xVChQ1m2AB9Yg5AULVxXcg/SpIdNs6c5H0NE8XYXysP+DGNKHfuwvY7kxvUdBeoGlODJ6+SfaPg==\",".to_owned(),
        ];
        let hidden = [
            format!("{commit} is the commit"),
            format!("{sum}  file.txt sha256"),
            format!("run\n{commit}\n"),
            format!("commit\n{commit}"),
            format!("the commit was {commit}"),
            format!("token commit {commit}"),
            format!("password sha256:{sum}"),
            format!("--token {commit}"),
            format!("api_key=sha256:{sum}"),
            format!("secret: {commit}..{commit}"),
            format!("commit_token={commit}"),
            format!("x-api-key: commit {commit}"),
            format!("commit {}", &commit[..36]),
            format!("Signature={sum}"),
        ];
        for (texts, show) in [(&shown[..], true), (&hidden[..], false)] {
            for text in texts {
                let whole = m(text);
                if show {
                    assert_eq!(&whole, text);
                } else {
                    assert!(whole.contains(HIDDEN) && !whole.contains(&commit[..12]) && !whole.contains(&sum[..12]), "{text:?} -> {whole:?}");
                }
                for cut in 0..=text.len() {
                    let chunks = feed(&[&text[..cut], &text[cut..]]);
                    assert_eq!(chunks.concat(), whole, "{text:?} cut at {cut}");
                }
                let singles: Vec<String> = text.chars().map(String::from).collect();
                assert_eq!(feed(&singles.iter().map(String::as_str).collect::<Vec<_>>()).concat(), whole, "char by char: {text:?}");
            }
        }
    }

    /// Lines that look a little like the ones above and hold nothing: all of them stay.
    #[test]
    fn ordinary_lines_near_each_pattern_stay() {
        let mut hidden = Vec::new();
        for text in [
            "the password policy and the login page",
            "login page is slow, login bob again",
            "open https://a.b/f?key=home&page=2 and https://a.b/?signature_type=x",
            "https://hooks.slack.com/services is the address of the docs",
            "call sk_live_mode() or sk_test_mode, hf_model, glpat- tokens start so",
            "a passphrase is long, its secret is length; the cookie banner",
            "fn next(&self) -> Option<Token> { Vec<Token>::new() }",
            "Result<Password, Error> and Map<String, Secret>, then more words",
            "<tokenCount>512</tokenCount> <name>bob</name>",
            "at 12:30:45 on 2026-12-22, ratio 16:9, port 8080:80",
            "SKU 4711, SKILL.md, key=home, sig=none",
            "git commit -m 'token refresh' --max-tokens 4096",
        ] {
            let shown = m(text);
            if shown != text {
                hidden.push(format!("{text}\n   -> {shown}"));
            }
        }
        assert!(hidden.is_empty(), "{}", hidden.join("\n"));
    }

    /// A language written without spaces, and a long address, are no blobs. However the text is cut, the same is shown.
    #[test]
    fn a_sentence_without_spaces_and_a_long_address_are_shown() {
        let japanese = "第三四半期の売上高は前年同期比で十二パーセント増加し、営業利益は過去最高を更新しました。".repeat(8);
        let no_marks = "売上高は前年同期比で増加".repeat(20);
        let address = format!("https://example.com/search?{}", (0..40).map(|n| format!("filter{n}=value{n}")).collect::<Vec<_>>().join("&"));
        for text in [format!("要約：{japanese} end"), format!("{no_marks} end"), format!("see [the list]({address}) now")] {
            let whole = m(&text);
            assert_eq!(whole, text);
            let singles: Vec<String> = text.chars().map(String::from).collect();
            assert_eq!(feed(&singles.iter().map(String::as_str).collect::<Vec<_>>()).concat(), whole);
        }
        // It appears clause by clause, not when the paragraph is over.
        let mut masker = StreamMasker::new(ctx());
        assert_eq!(masker.push("売上は増加し、利益"), "売上は増加し、");

        let blob = "aB3dE6gH9jK2mN5pQ8rS1tU4vW7xY0zC".repeat(9);
        for (text, secret) in [
            ("password: 秘密、hunter2zed です".to_owned(), "hunter2zed"),
            ("password=秘密。hunter2zed 次".to_owned(), "hunter2zed"),
            ("鍵は、sk-proj-abcdefghijklmnopqrstuvwxyz012345、です".to_owned(), "sk-proj"),
            (format!("{blob}。hunter2zed x"), "hunter2zed"),
            (format!("https://a.b/{blob}?token=hunter2zed&x=1"), "hunter2zed"),
            (format!("https://a.b/{blob}?x=1"), "aB3dE6gH"),
            (format!("https://a.b/{}", "x".repeat(3000)), "xxx"),
            ("売".repeat(3000), "売"),
        ] {
            let whole = m(&text);
            assert!(!whole.contains(secret), "{text:?} -> {whole:?}");
            for cut in (0..=text.len()).filter(|c| text.is_char_boundary(*c)).step_by(if text.len() > 1000 { 97 } else { 1 }) {
                let chunks = feed(&[&text[..cut], &text[cut..]]);
                assert!(!chunks.concat().contains(secret), "cut at {cut}: {chunks:?}");
                assert_eq!(chunks.concat(), whole, "cut at {cut}");
            }
        }
    }

    /// Words that wait for their value do so also right behind a letter that is not ASCII, and behind a colour of a terminal.
    #[test]
    fn a_value_is_waited_for_behind_any_letter() {
        for text in ["送信Bearer hunter2zed99 end", "送信Authorization: hunter2zed\nend", "例login bob password hunter2zed end", "接続-u bob:hunter2zed end", "\u{1b}[1m--token hunter2zed end", "例Cookie: sid=hunter2zed; b=hunter2zed\nend"] {
            let whole = m(text);
            assert!(!whole.contains("hunter2") && whole.ends_with("end"), "{text:?} -> {whole:?}");
            for cut in (0..=text.len()).filter(|c| text.is_char_boundary(*c)) {
                assert_eq!(feed(&[&text[..cut], &text[cut..]]).concat(), whole, "cut at {cut}");
            }
        }
    }

    /// Only the address itself may be longer than a word, and no code may hide in it: base64 has `/` in it, as an address has.
    #[test]
    fn a_blob_beside_or_inside_an_address_stays_hidden() {
        let base64: String = "aB3dE6gH9jK2mN5pQ8rS1tU4v/W7xY0zC+dE1fG4hJ7kL0mN3p/Q6rS9".repeat(26);
        let words = "a-page-about-something".repeat(12);
        for text in [
            format!("{{\"url\":\"https://a.b\",\"data\":\"{base64}\"}} end"),
            format!("{{\"data\":\"{base64}\",\"url\":\"https://a.b\"}} end"),
            format!("[x](https://a.b){base64} end"),
            format!("https://a.b/{} end", &base64[..500]),
            format!("https://a.b/{words}?state={} end", &base64[..90]),
            format!("https://a.b/{words}?u=data:image/png;base64,{} end", &base64[..300]),
            format!("https://a.b/{words}?id=k3j4h5g6f7d8s9a0q1w2/e3r4t5y6u7i8o9p0z1x2 end"),
        ] {
            let whole = m(&text);
            for piece in ["aB3dE6", "W7xY0z", "Q6rS9", "k3j4h5", "e3r4t5"] {
                assert!(!whole.contains(piece), "{piece} of {text}\n -> {whole}");
            }
            assert!(whole.ends_with(" end"), "{whole}");
            for cut in (0..=text.len()).step_by(7) {
                assert_eq!(feed(&[&text[..cut], &text[cut..]]).concat(), whole, "cut at {cut}: {text}");
            }
        }
        // The address begins just where a word would be too long: one piece or many, the same comes out.
        for before in 236..262 {
            let text = format!("{}https://example.com/{} end", "(".repeat(before), "page/".repeat(30));
            let singles: Vec<String> = text.chars().map(String::from).collect();
            assert_eq!(feed(&singles.iter().map(String::as_str).collect::<Vec<_>>()).concat(), m(&text), "{before}");
        }
    }

    #[test]
    fn a_long_ordinary_text_is_masked_in_bounded_time() {
        let line = "Compiling lios-engine v0.1.0 (~/proj/crates/lios-engine) login page <div> a: b, https://a.b/c?d=e 12:30:45\n";
        let text = line.repeat((1 << 20) / line.len());
        let at = std::time::Instant::now();
        m(&text);
        eprintln!("mask_text: {} bytes in {:?}", text.len(), at.elapsed());
        assert!(at.elapsed() < std::time::Duration::from_secs(60));
    }

    /// One list of names: what is a secret as a JSON key is one in a line of text too.
    #[test]
    fn every_word_that_names_a_secret_is_caught_in_text() {
        let missed: Vec<_> = crate::redact::SECRET_WORDS.iter().filter(|w| m(&format!("{w}: hunter2zed")).contains("hunter2zed") || m(&format!("{w}=hunter2zed")).contains("hunter2zed")).collect();
        assert!(missed.is_empty(), "{missed:?}");
        assert!(crate::redact::SECRET_WORDS.iter().all(|w| crate::redact::secret_name(w)));
    }
}
