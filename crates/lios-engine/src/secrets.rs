//! Keys a Suite asks for (an API key, a password for its own service).
//!
//! The value lives in the computer's password store and nowhere else: never in a file of ours, never in the engine's profile, never in
//! the engine's environment (the AI's own commands can read that). The gateway reads it from the store when a Suite's server starts and
//! puts it in that server's environment alone; every line the server says on the way out is cleaned of it first.
//!
//! This file uses only the standard library because the gateway program includes it by path (one copy of the rules).

use std::{
    collections::{BTreeSet, HashMap},
    fmt, fs, io,
    path::Path,
    sync::Mutex,
};

/// What the password store files our entries under.
pub const SERVICE: &str = "LiOS-Surf Suite keys";

/// A key shorter than this is refused: cleaning it out of text would also rub out ordinary words.
pub const MIN_LEN: usize = 6;
/// A key longer than this is refused (tokens are far shorter; this stops a pasted file).
pub const MAX_LEN: usize = 4096;

/// What replaces a key wherever it would have shown.
pub const HIDDEN: &str = "(hidden)";

/// The store's entry name for one key of one Suite.
pub fn account(suite: &str, id: &str) -> String {
    format!("{suite}/{id}")
}

/// Something went wrong with the password store. The message is plain words and never carries a key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoreError(pub String);

impl fmt::Display for StoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for StoreError {}

/// Where a Suite's keys are kept. The real one is the computer's password store (`secrets_os`).
pub trait SuiteSecretStore: Send + Sync {
    fn get(&self, suite: &str, id: &str) -> Result<Option<String>, StoreError>;
    fn set(&self, suite: &str, id: &str, value: &str) -> Result<(), StoreError>;
    fn delete(&self, suite: &str, id: &str) -> Result<(), StoreError>;
}

/// A store that lives in memory only (tests and development runs).
#[derive(Default)]
pub struct MemoryStore(Mutex<HashMap<String, String>>);

impl SuiteSecretStore for MemoryStore {
    fn get(&self, suite: &str, id: &str) -> Result<Option<String>, StoreError> {
        Ok(self.0.lock().unwrap().get(&account(suite, id)).cloned())
    }
    fn set(&self, suite: &str, id: &str, value: &str) -> Result<(), StoreError> {
        self.0.lock().unwrap().insert(account(suite, id), value.to_owned());
        Ok(())
    }
    fn delete(&self, suite: &str, id: &str) -> Result<(), StoreError> {
        self.0.lock().unwrap().remove(&account(suite, id));
        Ok(())
    }
}

/// Debug builds only: a development run that keeps keys in memory (`LIOS_DEV_SECRET_STORE=memory`) hands them to the gateway as
/// variables of the engine it started, because a program cannot read another program's memory. Synthetic values only. A release
/// build does not contain this: it always reads the real store.
pub fn dev_store_selected() -> bool {
    cfg!(debug_assertions) && std::env::var_os("LIOS_DEV_SECRET_STORE").is_some_and(|v| v == "memory")
}

/// The variable a development run uses for one key (see [`dev_store_selected`]).
pub fn dev_variable(suite: &str, id: &str) -> String {
    format!("LIOS_DEV_SUITE_SECRET__{suite}__{id}")
}

/// Reads keys from the variables of [`dev_variable`]. Debug builds only.
#[cfg(debug_assertions)]
pub struct DevVariableStore;

#[cfg(debug_assertions)]
impl SuiteSecretStore for DevVariableStore {
    fn get(&self, suite: &str, id: &str) -> Result<Option<String>, StoreError> {
        Ok(std::env::var(dev_variable(suite, id)).ok().filter(|v| !v.is_empty()))
    }
    fn set(&self, _: &str, _: &str, _: &str) -> Result<(), StoreError> {
        Err(StoreError("this store is read only".into()))
    }
    fn delete(&self, _: &str, _: &str) -> Result<(), StoreError> {
        Err(StoreError("this store is read only".into()))
    }
}

/// A value a person typed or pasted as a key, checked: trimmed, not too short, not too long, one line.
pub fn check_value(raw: &str) -> Result<String, String> {
    let value = raw.trim();
    if value.is_empty() {
        return Err("Type or paste the key first.".into());
    }
    if value.chars().any(char::is_control) {
        return Err("That doesn't look like a key: it has more than one line. Copy just the key.".into());
    }
    if value.chars().count() < MIN_LEN {
        return Err("That looks too short to be a key. Check that you copied all of it.".into());
    }
    if value.len() > MAX_LEN {
        return Err("That is too long to be a key. Copy just the key.".into());
    }
    Ok(value.to_owned())
}

// ---- Which keys are saved: a list of names (never values), so the app can say "Needs a key" without opening the store ----

const MARKER: &str = "keys-set";

/// The names of the keys known to be saved for a Suite (`<gateway folder>/<suite>/keys-set`). Names only, never values.
pub fn saved_names(suite_state: &Path) -> BTreeSet<String> {
    fs::read_to_string(suite_state.join(MARKER))
        .map(|text| text.lines().map(str::trim).filter(|l| !l.is_empty()).map(str::to_owned).collect())
        .unwrap_or_default()
}

/// Remembers which keys are saved (names only).
pub fn remember_saved_names(suite_state: &Path, names: &BTreeSet<String>) -> io::Result<()> {
    fs::create_dir_all(suite_state)?;
    let path = suite_state.join(MARKER);
    if names.is_empty() {
        return match fs::remove_file(&path) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        };
    }
    let text: String = names.iter().map(|n| format!("{n}\n")).collect();
    fs::write(path, text)
}

// ---- Cleaning a key out of text ----

/// Rubs a set of keys out of text, in every form they commonly turn up in: as they are, quoted for JSON, percent-encoded, in hex and in
/// base64 (standard and URL-safe, with and without padding, and as a piece in the middle of longer base64 text).
pub struct Redactor {
    needles: Vec<String>,
}

pub(crate) const STD: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const URL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

pub(crate) fn base64(bytes: &[u8], alphabet: &[u8; 64]) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = (chunk[0] as u32) << 16 | (*chunk.get(1).unwrap_or(&0) as u32) << 8 | *chunk.get(2).unwrap_or(&0) as u32;
        for i in 0..=chunk.len() {
            out.push(alphabet[(n >> (18 - 6 * i) & 63) as usize] as char);
        }
        for _ in chunk.len()..3 {
            out.push('=');
        }
    }
    out
}

/// What a key looks like inside longer base64 text when `before` unknown bytes precede it: the characters that no longer depend on the
/// neighbours (the ones the key's own bytes fully decide).
fn base64_inside(value: &[u8], before: usize, alphabet: &[u8; 64]) -> String {
    let mut bytes = vec![0u8; before];
    bytes.extend_from_slice(value);
    let encoded = base64(&bytes, alphabet);
    let encoded = encoded.trim_end_matches('=');
    let skip = (before * 8).div_ceil(6);
    let mut kept = encoded.get(skip..).unwrap_or("").to_owned();
    if (before + value.len()) % 3 != 0 {
        kept.pop(); // the last character mixes in whatever follows
    }
    kept
}

fn json_quoted(value: &str) -> String {
    value.replace('\\', "\\\\").replace('"', "\\\"").replace('\n', "\\n").replace('\r', "\\r").replace('\t', "\\t")
}

fn percent_encoded(value: &str, hex: &[u8; 16]) -> String {
    let mut out = String::new();
    for b in value.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push('%');
            out.push(hex[(b >> 4) as usize] as char);
            out.push(hex[(b & 15) as usize] as char);
        }
    }
    out
}

fn hex(value: &[u8], digits: &[u8; 16]) -> String {
    value.iter().flat_map(|b| [digits[(b >> 4) as usize] as char, digits[(b & 15) as usize] as char]).collect()
}

impl Redactor {
    pub fn new<I, S>(values: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: AsRef<str>,
    {
        let mut needles = BTreeSet::new();
        for value in values {
            let value = value.as_ref();
            if value.len() < MIN_LEN {
                continue;
            }
            let bytes = value.as_bytes();
            needles.insert(value.to_owned());
            needles.insert(json_quoted(value));
            needles.insert(percent_encoded(value, b"0123456789ABCDEF"));
            needles.insert(percent_encoded(value, b"0123456789abcdef"));
            needles.insert(hex(bytes, b"0123456789abcdef"));
            needles.insert(hex(bytes, b"0123456789ABCDEF"));
            for alphabet in [STD, URL] {
                let whole = base64(bytes, alphabet);
                needles.insert(whole.trim_end_matches('=').to_owned());
                needles.insert(whole);
                for before in 0..3 {
                    needles.insert(base64_inside(bytes, before, alphabet));
                }
            }
        }
        let mut needles: Vec<String> = needles.into_iter().filter(|n| n.len() >= MIN_LEN).collect();
        needles.sort_by(|a, b| b.len().cmp(&a.len()).then_with(|| a.cmp(b)));
        Redactor { needles }
    }

    pub fn is_empty(&self) -> bool {
        self.needles.is_empty()
    }

    /// The text with every form of every key replaced by [`HIDDEN`].
    pub fn clean(&self, text: &str) -> String {
        let mut out = text.to_owned();
        for needle in &self.needles {
            if out.contains(needle.as_str()) {
                out = out.replace(needle.as_str(), HIDDEN);
            }
        }
        out
    }
}

impl fmt::Debug for Redactor {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Redactor(hidden)")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CANARY: &str = "CANARY-7f3a91c2e4b8d605";

    #[test]
    fn the_key_is_rubbed_out_as_it_is_in_json_in_a_url_and_in_hex() {
        let r = Redactor::new([CANARY]);
        for text in [
            format!("key={CANARY}"),
            format!("{{\"error\":\"bad key {CANARY}\"}}"),
            format!("https://x.example/?k={}", percent_encoded(CANARY, b"0123456789ABCDEF")),
            format!("hex {}", hex(CANARY.as_bytes(), b"0123456789abcdef")),
        ] {
            let cleaned = r.clean(&text);
            assert!(cleaned.contains(HIDDEN), "{text} -> {cleaned}");
            assert!(!cleaned.contains("CANARY"), "{cleaned}");
        }
    }

    #[test]
    fn a_key_with_quotes_is_rubbed_out_inside_json_text() {
        let tricky = "pa\"ss\\word-123456";
        let line = format!("{{\"text\":\"{}\"}}", json_quoted(tricky));
        let cleaned = Redactor::new([tricky]).clean(&line);
        assert!(!cleaned.contains("pa\\\"ss"), "{cleaned}");
        serde_like_valid(&cleaned);
    }

    fn serde_like_valid(text: &str) {
        assert!(text.starts_with("{\"text\":\"") && text.ends_with("\"}"), "{text}");
    }

    #[test]
    fn base64_of_the_key_is_rubbed_out_whole_unpadded_url_safe_and_in_the_middle_of_longer_text() {
        let r = Redactor::new([CANARY]);
        let n = CANARY.len();
        for alphabet in [STD, URL] {
            for (before, after) in [("", ""), ("a", ""), ("ab", "z"), ("abc", "xy"), ("Authorization: ", " end"), ("q", "wxyz")] {
                let mixed = format!("{before}{CANARY}{after}");
                let encoded = base64(mixed.as_bytes(), alphabet);
                let cleaned = r.clean(&encoded);
                assert!(cleaned.contains(HIDDEN), "base64 of {before:?}+key+{after:?} was not cleaned: {encoded} -> {cleaned}");
                // Every 3-byte group that lies wholly inside the key is decided by the key alone; none of those characters may survive.
                let b = before.len();
                let (first, last) = (b.div_ceil(3), (b + n) / 3);
                let decided = &encoded[4 * first..4 * last];
                assert!(decided.len() >= 8, "the test must look at a real stretch");
                assert!(!cleaned.contains(decided), "the key's own base64 survives ({before:?}): {cleaned}");
            }
        }
    }

    #[test]
    fn padded_and_unpadded_whole_values_are_both_cleaned() {
        let r = Redactor::new([CANARY]);
        let padded = base64(CANARY.as_bytes(), STD);
        assert!(padded.ends_with('=') || CANARY.len() % 3 == 0, "{padded}");
        for text in [padded.clone(), padded.trim_end_matches('=').to_owned()] {
            assert_eq!(r.clean(&format!("x {text} y")), format!("x {HIDDEN} y"));
        }
    }

    #[test]
    fn ordinary_text_is_left_alone_and_short_keys_are_not_used_as_needles() {
        let r = Redactor::new([CANARY, "abc"]);
        assert_eq!(r.clean("nothing secret here"), "nothing secret here");
        assert!(Redactor::new(["abc"]).is_empty(), "a very short key would rub out ordinary words");
        assert!(Redactor::new(Vec::<String>::new()).is_empty());
    }

    #[test]
    fn the_redactor_never_prints_its_needles() {
        assert_eq!(format!("{:?}", Redactor::new([CANARY])), "Redactor(hidden)");
    }

    #[test]
    fn a_typed_key_is_trimmed_and_judged_in_plain_words() {
        assert_eq!(check_value("  sk-live-123456  ").unwrap(), "sk-live-123456");
        assert!(check_value("   ").unwrap_err().contains("first"));
        assert!(check_value("abc").unwrap_err().contains("too short"));
        assert!(check_value("line1-xxxxxx\nline2-yyyyyy").unwrap_err().contains("more than one line"));
        assert!(check_value(&"k".repeat(MAX_LEN + 1)).unwrap_err().contains("too long"));
    }

    #[test]
    fn the_memory_store_keeps_each_suites_keys_apart() {
        let store = MemoryStore::default();
        store.set("notes", "NOTES_API_KEY", CANARY).unwrap();
        assert_eq!(store.get("notes", "NOTES_API_KEY").unwrap().as_deref(), Some(CANARY));
        assert_eq!(store.get("other", "NOTES_API_KEY").unwrap(), None, "another Suite never sees it");
        store.delete("notes", "NOTES_API_KEY").unwrap();
        assert_eq!(store.get("notes", "NOTES_API_KEY").unwrap(), None);
        store.delete("notes", "NOTES_API_KEY").unwrap();
    }

    #[test]
    fn the_saved_names_list_holds_names_only_and_empties_away() {
        let dir = std::env::temp_dir().join(format!("lios-secrets-names-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        assert!(saved_names(&dir).is_empty());
        let names: BTreeSet<String> = ["NOTES_API_KEY".to_owned()].into();
        remember_saved_names(&dir, &names).unwrap();
        assert_eq!(saved_names(&dir), names);
        let text = fs::read_to_string(dir.join("keys-set")).unwrap();
        assert_eq!(text, "NOTES_API_KEY\n");
        remember_saved_names(&dir, &BTreeSet::new()).unwrap();
        assert!(!dir.join("keys-set").exists());
        remember_saved_names(&dir, &BTreeSet::new()).unwrap();
        let _ = fs::remove_dir_all(dir);
    }
}
