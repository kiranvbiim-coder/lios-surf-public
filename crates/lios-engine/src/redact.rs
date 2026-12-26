//! Takes secrets and private paths out of any text the host writes down or shows as its own: the audit trail, a card, an
//! engine's last words, an error, a support bundle. What it hides: LiOS-Surf connection tokens, one-time codes and connection codes,
//! provider keys (`sk-`, `ghp_`, …), `Bearer` values and `Authorization` headers, `password=`/`token:` style values, JWTs and private
//! key blocks, long hex or base64-looking runs, the person's home folder (shown as `~`) and the names of password-store items.
//! It never fails and never changes text that holds none of these. The person's own chat is not passed through here: it is
//! theirs, and stays as they wrote it (a support bundle leaves chats out unless they tick them).

use std::sync::LazyLock;

use regex::{Captures, Regex};

/// What stands where a secret was.
pub const HIDDEN: &str = "[hidden]";

/// Names of the items LiOS-Surf keeps in the computer's password store.
const PASSWORD_STORE_NAMES: &[&str] = &["com.examplecompany.lios-surf", "LiOS-Surf Company", "model-api-key"];

/// The names a secret stands under, as a pattern for running text (`password: x`): [`SECRET_WORDS`] and the names made of two words.
/// [`secret_name`] asks the same of a whole name, such as a JSON key, where more can be told.
pub fn secret_names() -> String {
    format!("api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key|{}", SECRET_WORDS.join("|"))
}

/// The single words that name a secret. The one list, for text and for names.
pub const SECRET_WORDS: &[&str] = &["password", "passwords", "passwd", "pwd", "passphrase", "passcode", "secret", "secrets", "token", "credential", "credentials", "authorization", "bearer", "cookie", "cookies", "apikey", "accesskey", "privatekey", "secretkey"];

/// The words that say the code after them is a commit or a checksum, as a pattern.
pub const HASH_NAMES: &str = "commit|parent|tree|blob|object|revision|rev|sha|sha-?1|sha-?256|sha-?384|sha-?512|checksum|digest|integrity";

/// The words of a name: `clientSecret`, `client_secret`, `Client-Secret` and `CLIENTSecret` are all `client`, `secret`.
fn name_words(name: &str) -> Vec<String> {
    let chars: Vec<char> = name.chars().collect();
    let mut words = vec![String::new()];
    for (i, c) in chars.iter().enumerate() {
        if !c.is_alphanumeric() {
            words.push(String::new());
            continue;
        }
        let before = i.checked_sub(1).map(|p| chars[p]);
        let new_word = c.is_uppercase() && (before.is_some_and(|b| b.is_lowercase() || b.is_ascii_digit()) || before.is_some_and(char::is_uppercase) && chars.get(i + 1).is_some_and(|n| n.is_lowercase()));
        if new_word {
            words.push(String::new());
        }
        words.last_mut().expect("never empty").extend(c.to_lowercase());
    }
    words.retain(|w| !w.is_empty());
    words
}

/// Words that say a name is about a secret, not the secret: how many, how long, of what kind, whether there is one.
const ABOUT: &[&str] = &["count", "counts", "length", "len", "size", "limit", "limits", "max", "min", "total", "budget", "usage", "used", "type", "rate", "estimate", "policy", "status", "state", "enabled", "required", "expires", "expiry", "ttl", "url", "uri", "endpoint", "path", "file"];

/// Whether a value under this name is a secret (`password`, `apiKey`, `X-Auth-Token`, `db.password`; not `maxTokens`, `key`, `tokenizer`, `password.md`).
pub fn secret_name(name: &str) -> bool {
    // A path is a file, not a name; of a dotted name the last part says what it is (`db.password` is one, `password.md` is not).
    if name.len() > 80 || name.contains(['/', '\\', '\n']) {
        return false;
    }
    let words = name_words(name.rsplit('.').next().unwrap_or(name));
    if words.iter().any(|w| ABOUT.contains(&w.as_str())) {
        return false;
    }
    let ends = |w: &str| ["password", "passwd", "passphrase", "secret", "apikey"].iter().any(|s| w.ends_with(s));
    let one = |w: &String| (w != "token" && SECRET_WORDS.contains(&w.as_str())) || ends(w);
    // One token is a secret; many are a count of text. `input_token_details` counts too.
    let token = words.iter().any(|w| w.ends_with("token")) && !words.iter().any(|w| matches!(w.as_str(), "input" | "output" | "prompt" | "completion" | "cached" | "reasoning" | "per"));
    let key = words.windows(2).any(|w| w[1] == "key" && matches!(w[0].as_str(), "api" | "access" | "private" | "secret" | "auth" | "signing" | "encryption" | "master" | "account" | "ssh" | "subscription"));
    let header = words.len() > 1 && words[0] == "x" && words.iter().any(|w| w == "auth" || w == "key");
    words.iter().any(one) || token || key || header
}

/// Whether a command-line flag names a secret, so that the argument after it is one (`--token`, `--db-pass`; not `--max-tokens`).
#[allow(dead_code)]
pub fn secret_flag(flag: &str) -> bool {
    let Some(name) = flag.strip_prefix('-').map(|f| f.trim_start_matches('-')).filter(|f| !f.is_empty() && !f.contains(['=', ' '])) else { return false };
    secret_name(name) || name_words(name).iter().any(|w| matches!(w.as_str(), "pass" | "cred" | "creds" | "auth"))
}

/// Whether an environment variable holds a secret: as [`secret_name`], and there `DB_PASS` and `MAPS_KEY` do too.
#[allow(dead_code)]
pub fn secret_variable(name: &str) -> bool {
    let words = name_words(name);
    let last = |of: &[&str]| words.len() > 1 && words.last().is_some_and(|w| of.contains(&w.as_str()));
    secret_name(name) || last(&["pass", "creds"]) || last(&["key"]) && !words.iter().any(|w| matches!(w.as_str(), "public" | "primary" | "foreign" | "sort" | "cache"))
}

fn rx(pattern: &str) -> Regex {
    Regex::new(pattern).expect("a built-in redaction pattern")
}

static PRIVATE_KEY: LazyLock<Regex> = LazyLock::new(|| rx(r"(?s)-----BEGIN [A-Z ]*PRIVATE KEY-----.*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)"));
// `(?-u:\b)`: a border of ASCII words. Japanese and Chinese put no space before a key, and their letters are letters to a plain `\b`.
static JWT: LazyLock<Regex> = LazyLock::new(|| rx(r"(?-u:\b)eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*"));
static PREFIXED: LazyLock<Regex> = LazyLock::new(|| {
    rx(r"(?-u:\b)(?:lios_pic?_[A-Za-z0-9_-]{6,}|lipi1\.[A-Za-z0-9_-]{12,}|sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|xox[abeprs]-[A-Za-z0-9-]{10,}|xapp-[A-Za-z0-9-]{10,}|(?:AKIA|ASIA)[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|[rs]k_(?:live|test)_[A-Za-z0-9]{10,}|whsec_[A-Za-z0-9+/=]{16,}|gl(?:pat|dt|rt|cbt|ptt|ft|soat|agent)-[A-Za-z0-9_.-]{16,}|hf_[A-Za-z0-9]{20,}|GOCSPX-[A-Za-z0-9_-]{16,}|npm_[A-Za-z0-9]{30,}|SK[0-9a-fA-F]{32})")
});
static AUTHORIZATION: LazyLock<Regex> = LazyLock::new(|| rx(r#"(?i)(?-u:\b)(authorization|proxy-authorization)(\s*[:=]\s*)([^\r\n"']+)"#));
/// A cookie header: in quotes (`-H 'Cookie: sid=…'`) or with a `name=value` in it, to its end.
static COOKIE_HEADER: LazyLock<Regex> = LazyLock::new(|| rx(r#"(?i)(["'](?:set-)?cookie\s*:\s*|(?-u:\b)(?:set-)?cookie\s*:\s*[^\s=;"']+=)[^\r\n"']+"#));
/// Telegram's bot token: the bot's number and 35 characters, also inside an address (`/bot123:…/`).
static BOT_TOKEN: LazyLock<Regex> = LazyLock::new(|| rx(r"[0-9]{8,10}:[A-Za-z0-9_-]{35}"));
/// An address that is itself the secret: whoever has it can post.
static WEBHOOK: LazyLock<Regex> = LazyLock::new(|| rx(r#"(?i)(hooks\.slack\.com/(?:services|workflows|triggers)/|discord(?:app)?\.com/api/webhooks/)[^\s"'<>]+"#));
/// The question part of a web address, and in it the parameters that sign or open it. `key=` opens only when it looks like a key.
static URL_QUERY: LazyLock<Regex> = LazyLock::new(|| rx(r#"://[^\s"'<>?]*\?[^\s"'<>]+"#));
static URL_SECRET: LazyLock<Regex> = LazyLock::new(|| rx(r"(?i)([?&;](?:sig|signature|x-(?:amz|goog)-(?:signature|security-token|credential)|[a-z_-]*token)=)[^&;#]+|([?&;]key=)[^&;#]{16,}"));
/// The signature of an Azure link whose address is not with it.
static BARE_SIG: LazyLock<Regex> = LazyLock::new(|| rx(r"(?i)(?-u:\b)(sig=)[A-Za-z0-9%+/_-]{20,}"));
/// `login bob password …`, as a .netrc file has it.
static NETRC: LazyLock<Regex> = LazyLock::new(|| rx(r"(?i)(?-u:\b)(login\s+\S+\s+(?:password|passwd)\s+)\S+"));
/// A tag that names a secret: not a type in code (`Option<Token>`), which follows a name.
static SECRET_TAG: LazyLock<Regex> = LazyLock::new(|| rx(r"<([A-Za-z][\w:.-]*)(?:\s[^<>]*)?>\s*"));
static BEARER: LazyLock<Regex> = LazyLock::new(|| rx(r"(?i)(?-u:\b)(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}"));
static ASSIGNED: LazyLock<Regex> = LazyLock::new(|| {
    rx(&format!(r#"(?i)({})((?:\\*["'])?\s*[:=]\s*(?:\\*["'])?)((?:\\[^\s"']|[^\s"',;&}})\]\\])+)"#, secret_names()))
});
// Secrets in a command line: a flag that names one (`--token X`, `--password=X`), a login (`-u user:pass`, `--user user:pass`), a
// web address with a login (`https://user:pass@host`) and a header that names one (`X-Api-Key: X`).
static SECRET_FLAG: LazyLock<Regex> = LazyLock::new(|| {
    rx(r#"(?i)(--?[a-z0-9-]*(?:token|password|passwd|secret|api-?key|apikey|auth|pass|key|cred|cookie)[a-z0-9-]*)((?:\s+|=)["']?)[^\s"']+"#)
});
/// Words that have the name of a secret in them and are none (`--author Quinn`).
const NOT_A_SECRET: &[&str] = &["author", "authors", "keyword", "keywords", "keyboard", "keymap", "monkey", "bypass", "compass", "passthrough", "passive"];

/// Whether what looks like a flag that names a secret is none: it counts something, its word only has the name of a secret in it, or it is the
/// second half of a word of two (`co-author Smith`, `a turn-key solution`). `before`: the text up to it.
fn no_secret_flag(before: &str, flag: &str, value: &str) -> bool {
    let words = name_words(flag);
    if words.iter().any(|w| w == "tokens" || ABOUT.contains(&w.as_str())) {
        return true;
    }
    let is_none = |w: &String| NOT_A_SECRET.contains(&w.as_str());
    let names = |w: &String| ["token", "pass", "secret", "key", "auth", "cred", "cookie"].iter().any(|s| w.contains(s));
    if words.iter().any(is_none) && !words.iter().any(|w| !is_none(w) && names(w)) {
        return true;
    }
    // One dash behind a letter joins two words. A colour of a terminal and a line end that is still written out (`\n`) end in a letter and are no word.
    static NO_WORD: LazyLock<Regex> = LazyLock::new(|| rx(r"(?:\x1b\[[0-9;]*[A-Za-z]|\\[nrt])$"));
    let near = &before[before.char_indices().rev().nth(15).map_or(0, |(at, _)| at)..];
    let joined = !flag.starts_with("--") && near.ends_with(|c: char| c.is_ascii_alphanumeric() || c == '_') && !NO_WORD.is_match(near);
    // `db-password hunter2` is no sentence: what follows has to be a word of one.
    let value = value.trim_end_matches(['.', ',', ';', ':', '!', '?', ')']);
    joined && value.chars().count() <= 16 && value.split('-').all(is_word)
}

fn hide_flags(text: String) -> String {
    let mut out = String::new();
    let mut at = 0;
    while let Some(found) = SECRET_FLAG.captures_at(&text, at) {
        let [whole, flag, between] = [0, 1, 2].map(|n| found.get(n).expect("all groups take part"));
        if no_secret_flag(&text[..flag.start()], flag.as_str(), &text[between.end()..whole.end()]) {
            // What follows may be a flag of its own: `--author --token x`.
            out.push_str(&text[at..flag.end()]);
            at = flag.end();
        } else {
            out.push_str(&text[at..between.end()]);
            out.push_str(HIDDEN);
            at = whole.end();
        }
    }
    if at == 0 { text } else { out + &text[at..] }
}
static LOGIN_FLAG: LazyLock<Regex> = LazyLock::new(|| rx(r#"((?:^|\s|[^\x00-\x7F])(?:-u|--user|--proxy-user)(?:\s+|=)["']?)[^\s"']+:[^\s"']+"#));
static URL_LOGIN: LazyLock<Regex> = LazyLock::new(|| rx(r"([A-Za-z][A-Za-z0-9+.-]*://)[^\s/@:]+:[^\s/@]+@"));
static SECRET_HEADER: LazyLock<Regex> = LazyLock::new(|| rx(r#"(?i)(?-u:\b)(x-[a-z-]*(?:key|token|secret|auth)[a-z-]*)(\s*:\s*)[^\r\n"']+"#));
static HEX: LazyLock<Regex> = LazyLock::new(|| rx(r"(?-u:\b)[0-9a-fA-F]{32,}(?-u:\b)"));
static LONG_RUN: LazyLock<Regex> = LazyLock::new(|| rx(r"[A-Za-z0-9_+=-]{40,}"));
static OTHER_HOMES: LazyLock<Regex> = LazyLock::new(|| rx(r"(?:/Us[e]rs/|/ho[m]e/)[^/\s:;,]+|[A-Za-z]:\\Us[e]rs\\[^\\\s:;,]+"));

/// Letters only, written as a word is: small, with a capital in front, or all capitals.
fn is_word(text: &str) -> bool {
    !text.is_empty() && text.chars().all(char::is_alphabetic) && (!text.chars().skip(1).any(char::is_uppercase) || !text.chars().any(char::is_lowercase))
}

/// Whether what follows `basic` or `bearer` is the next word of a sentence (`a basic understanding`, `bearer securities`) and not a login.
/// A bearer's token may be any word somebody chose, so there only the words of finance and of documentation count.
fn word_after_scheme(scheme: &str, value: &str) -> bool {
    const AFTER_BEARER: &[&str] = &["securities", "certificate", "certificates", "instrument", "instruments", "document", "documents", "debenture", "debentures", "authentication", "authorization"];
    let value = value.trim_end_matches('.');
    if scheme.eq_ignore_ascii_case("bearer") {
        return AFTER_BEARER.contains(&value.to_ascii_lowercase().as_str());
    }
    value.split(['-', '/']).all(is_word) && !is_encoded_login(value)
}

/// Whether `value` is `name:password` in base64.
fn is_encoded_login(value: &str) -> bool {
    const DIGITS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let (mut bits, mut have, mut colon) = (0u32, 0, false);
    for b in value.bytes() {
        let Some(digit) = DIGITS.iter().position(|d| *d == b) else { return false };
        bits = bits << 6 | digit as u32;
        have += 6;
        if have >= 8 {
            have -= 8;
            let byte = (bits >> have) as u8;
            colon |= byte == b':';
            if !(byte == b' ' || byte.is_ascii_graphic()) {
                return false;
            }
        }
    }
    colon
}

/// Whether a long run is words and numbers joined by `-` or `_`, as a file name is (`2026-12-24-Quarterly-Report-Acme-Final`). A key has parts
/// that mix letters and digits, or capitals and small letters, over and over.
fn is_joined_words(run: &str) -> bool {
    let parts: Vec<&str> = run.split(['-', '_']).filter(|p| !p.is_empty()).collect();
    let number = |p: &str| p.len() <= 8 && p.bytes().all(|b| b.is_ascii_digit());
    let words = |p: &str| p.len() <= 20 && p.bytes().all(|b| b.is_ascii_alphabetic()) && p.as_bytes().windows(2).filter(|w| w[0].is_ascii_lowercase() && w[1].is_ascii_uppercase()).count() <= 1;
    // `v12`, `Q3`, `FY26`: letters of one kind, then digits.
    let numbered = |p: &str| {
        let letters = p.trim_end_matches(|c: char| c.is_ascii_digit());
        p.len() <= 6 && letters.len() < p.len() && is_word(letters)
    };
    let odd = parts.iter().filter(|p| !number(p) && !words(p)).count();
    parts.len() >= 3 && odd <= 3 && odd * 2 < parts.len() && parts.iter().all(|p| number(p) || words(p) || numbered(p)) && parts.iter().filter(|p| p.len() >= 4 && is_word(p)).count() >= 2
}

/// Hides the codes in a web address that is longer than a word may be. Base64 has `/` in it, so a run is judged over it here: one that has a part
/// which mixes letters and digits as a code does goes as a whole, with the words beside it.
#[allow(dead_code)]
pub fn hide_codes_in_address(text: &str) -> String {
    static RUN: LazyLock<Regex> = LazyLock::new(|| rx(r"[A-Za-z0-9_+=%/-]{40,}"));
    let is_code = |part: &str| {
        let any = |test: fn(&u8) -> bool| part.as_bytes().iter().any(test);
        let (upper, lower) = (any(u8::is_ascii_uppercase), any(u8::is_ascii_lowercase));
        any(u8::is_ascii_digit) && (part.len() >= 8 && upper && lower || part.len() >= 20 && (upper || lower)) && !is_joined_words(part)
    };
    RUN.replace_all(text, |c: &Captures| if c[0].split('/').any(is_code) { HIDDEN.to_owned() } else { c[0].to_owned() }).into_owned()
}

/// A computer at home or in the office: a folder in its address is somebody's folder.
fn is_near(host: &str) -> bool {
    let second = || host.split('.').nth(1).and_then(|n| n.parse::<u8>().ok());
    !host.contains('.')
        || ["127.", "10.", "192.168.", "169.254.", "0."].iter().any(|n| host.starts_with(n))
        || host.starts_with("172.") && second().is_some_and(|n| (16..32).contains(&n))
        || [".local", ".lan", ".internal", ".corp", ".home", ".intranet", ".home.arpa"].iter().any(|end| host.ends_with(end))
}

/// Whether the folder at `at` is a part of a web address (`https://site.com/home/news`). Of an address nearby, and behind a `?` or a
/// comma, it is a folder of a person.
fn in_web_address(text: &str, at: usize) -> bool {
    let word = text[..at].rfind(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '~' | '%' | ':' | '@' | '/' | '-'))).map_or(0, |n| n + text[n..].chars().next().map_or(0, char::len_utf8));
    let before = &text[word..at];
    let Some(host) = before.strip_prefix("https://").or_else(|| before.strip_prefix("http://")) else { return false };
    // `http://sam@192.168.1.5:80/…`: the name before the last `@` is no part of the host.
    let host = host.split('/').next().and_then(|h| h.rsplit('@').next()).and_then(|h| h.split(':').next());
    !is_near(&host.unwrap_or("").to_ascii_lowercase())
}

/// Where the value of a tag that names a secret begins and ends (`<password>…</password>`), looking from `from`. A value that is not closed goes
/// to the end of the text.
pub fn tagged_secret(text: &str, from: usize) -> Option<std::ops::Range<usize>> {
    let mut at = from;
    while let Some(found) = SECRET_TAG.captures_at(text, at) {
        let (whole, tag) = (found.get(0).expect("group 0"), found.get(1).expect("the tag"));
        let in_code = text[..tag.start() - 1].chars().next_back().is_some_and(|c| c.is_alphanumeric() || c == '_');
        if !in_code && secret_name(tag.as_str().rsplit(':').next().unwrap_or("")) {
            let end = text[whole.end()..].find('<').map_or(text.len(), |n| whole.end() + n);
            if end > whole.end() || end == text.len() {
                return Some(whole.end()..end);
            }
        }
        at = whole.end();
    }
    None
}

fn hide_tagged(text: String) -> String {
    let mut out = String::new();
    let mut at = 0;
    while let Some(value) = tagged_secret(&text, at).filter(|v| !v.is_empty()) {
        out.push_str(&text[at..value.start]);
        out.push_str(HIDDEN);
        // The spaces before the closing tag stay.
        at = value.start + text[value.clone()].trim_end().len();
    }
    if at == 0 { text } else { out + &text[at..] }
}

/// Hides a value of several words between quotes (`password: "correct horse"`), to the closing quote or, when it is not there, the end of the
/// line. A value of one word is [`hide_assigned`]'s.
fn hide_quoted(text: &str) -> String {
    static QUOTED: LazyLock<Regex> = LazyLock::new(|| rx(&format!(r#"(?i)((?:{})["']?\s*[:=]\s*)(?:"((?:\\.|[^"\\\r\n])+)|'((?:\\.|[^'\\\r\n])+)|`((?:\\.|[^`\\\r\n])+))"#, secret_names())));
    QUOTED
        .replace_all(text, |c: &Captures| {
            let (quote, value) = [('"', c.get(2)), ('\'', c.get(3)), ('`', c.get(4))].into_iter().find_map(|(q, v)| Some((q, v?.as_str()))).unwrap_or_default();
            if !value.trim_end().contains(char::is_whitespace) { c[0].to_owned() } else { format!("{}{quote}{HIDDEN}", &c[1]) }
        })
        .into_owned()
}

/// Whether `text` ends inside such a value.
#[allow(dead_code)]
pub fn in_quoted_secret(text: &str) -> bool {
    static OPEN: LazyLock<Regex> = LazyLock::new(|| rx(&format!(r#"(?i)(?:{})["']?\s*[:=]\s*(?:"(?:\\.|[^"\\\r\n])+|'(?:\\.|[^'\\\r\n])+|`(?:\\.|[^`\\\r\n])+)$"#, secret_names())));
    OPEN.is_match(text)
}

/// Hides every run of `rule` that `is_key` calls one, except a checksum or a commit the text itself says is that (owner's decision, 22 Dec 2026).
fn hide_runs(text: &str, rule: &Regex, is_key: impl Fn(&str) -> bool) -> String {
    let mut known: Option<Vec<std::ops::Range<usize>>> = None;
    rule.replace_all(text, |c: &Captures| {
        let run = c.get(0).expect("group 0");
        let shown = !is_key(run.as_str()) || known.get_or_insert_with(|| known_hashes(text)).iter().any(|k| k.start <= run.start() && run.end() <= k.end);
        if shown { run.as_str().to_owned() } else { HIDDEN.to_owned() }
    })
    .into_owned()
}

/// Whether `value`, standing under `name`, is a commit or a checksum (`{"commit": "…"}`).
#[allow(dead_code)]
pub fn known_hash(name: &str, value: &str) -> bool {
    static NAME: LazyLock<Regex> = LazyLock::new(|| rx(&format!("(?i)^(?:{HASH_NAMES})$")));
    matches!(value.len(), 40 | 64 | 128) && value.bytes().all(|b| b.is_ascii_hexdigit()) && NAME.is_match(name)
}

/// Whether a key in a known provider's format (`sk-…`, `AKIA…`) is in `text`.
pub fn known_key(text: &str) -> bool {
    PREFIXED.is_match(text) || BOT_TOKEN.is_match(text)
}

/// Whether a message holds what can only be a key: one of a known form, a signed login or a private key. A password in plain words is not known by its form.
pub fn holds_a_key(text: &str) -> bool {
    known_key(text) || PRIVATE_KEY.is_match(text) || JWT.is_match(text)
}

/// The same message without these keys.
pub fn keys_left_out(text: &str) -> String {
    const LEFT_OUT: &str = "[a key was here]";
    [&*PRIVATE_KEY, &*JWT, &*PREFIXED, &*BOT_TOKEN].into_iter().fold(text.to_owned(), |text, key| key.replace_all(&text, LEFT_OUT).into_owned())
}

/// Whether `value` as a whole is a word of code that cannot be a secret (`{"credentials": "include"}`).
/// `$HUNTER2` standing alone may be a password; `$DB_PASSWORD` and `$HOME` are where one is read from.
pub fn plain_value(value: &str) -> bool {
    if value.strip_prefix('$').is_some_and(|name| !name.contains(['_', '{']) && name.bytes().any(|b| b.is_ascii_digit())) {
        return false;
    }
    PLAIN.find(value).is_some_and(|m| m.end() == value.len()) && !value.ends_with(['\n', ' ', ',', ';', '\'', '"', '`'])
}

/// Where the text says what its long codes are: `commit <hash>`, `sha256:<hash>`, `checksum = "<hash>"`, `<hash>..<hash>`, a lock file's
/// `sha512-…`. Only words before the code count (what follows it has not arrived yet in a stream), and never on a line that has named a secret.
fn known_hashes(text: &str) -> Vec<std::ops::Range<usize>> {
    static SAID: LazyLock<Regex> = LazyLock::new(|| {
        rx(&format!(r#"(?i)(?:^|[^\w-])(?:(?:{HASH_NAMES})["'`]?(?:\s*[:=]\s*|\s+|-)["'`(]?(?:[0-9a-f]{{128}}|[0-9a-f]{{64}}|[0-9a-f]{{40}})|[0-9a-f]{{40}}\.{{2,3}}[0-9a-f]{{40}}|sha(?:1|256|384|512)-[a-z0-9+/]{{27,88}}={{0,2}})(?:$|[^\w+/=-])"#))
    });
    static NAMED: LazyLock<Regex> = LazyLock::new(|| rx(&format!("(?i){}", secret_names())));
    let mut out = Vec::new();
    let mut at = 0;
    while let Some(found) = SAID.find_at(text, at) {
        let from = found.start() + usize::from(found.as_str().starts_with(['\n', '\r']));
        let line = text[..from].rfind(['\n', '\r']).map_or(0, |n| n + 1);
        if !NAMED.is_match(&text[line..from]) {
            out.push(found.range());
        }
        // The mark that ended one may begin the next.
        at = found.end() - text[..found.end()].chars().next_back().filter(|c| !c.is_ascii_alphanumeric()).map_or(0, char::len_utf8);
    }
    out
}

/// A value that code writes after a secret's name and that cannot be one: a literal, a type, or where the secret is read from. The exact word.
static PLAIN: LazyLock<Regex> = LazyLock::new(|| {
    rx(concat!(
        r"^(?:true|false|True|False|null|undefined|None|none|nil|string|str|String|number|int|boolean|bool|any|unknown|object|Buffer|bytes|required|optional|include|omit|same-origin|inherit",
        r#"|os\.environ(?:\[["']?\w+["']?\]|\.get\(["']\w+["']\))|process\.env(?:\.\w+|\[["']\w+["']\])|env\.\w+|\$\{\w+\}|\$[A-Z_][A-Z0-9_]*|<[A-Za-z_-]+>)"#,
        r#"(?:$|[\s"'`,;)}\]])"#
    ))
});

/// Whether the value that starts `rest` is one of [`PLAIN`]. `before` is the text up to its name, `between` what stands between them: `NAME=word`
/// alone on its line is a setting, not code, and there every word may be the password.
fn is_plain(before: &str, between: &str, rest: &str) -> bool {
    let Some(found) = PLAIN.find(rest) else { return false };
    // A quoted value is over at its closing quote: `"include me"` is not `include`.
    if let Some(quote) = between.chars().next_back().filter(|c| matches!(c, '"' | '\'')) {
        return found.as_str().ends_with(quote);
    }
    let line = before.rsplit(['\n', '\r']).next().unwrap_or("");
    let line = line.trim_start().strip_prefix("export ").unwrap_or(line.trim_start());
    let whole_line = line.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') && (found.as_str().ends_with(['\n', '\r']) || matches!(rest[found.end()..].trim_start_matches([' ', '\t']).chars().next(), None | Some('\n' | '\r')));
    !(between == "=" && whole_line && !found.as_str().ends_with([',', ';', ')', '}', ']']))
}

/// A key whose value is itself a key (`password: password: x`) hides the value of the inner one, not the key.
fn hide_assigned(text: &str) -> String {
    // A key (with its separator) at the very end of a value: its own value is the next word.
    static KEY_AT_END: LazyLock<Regex> = LazyLock::new(|| {
        rx(&format!(r#"(?i)(?:{})["']?[:=]$"#, secret_names()))
    });
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    while let Some(found) = ASSIGNED.captures_at(text, at) {
        let whole = found.get(0).expect("group 0");
        let value = found.get(3).expect("the value group");
        out.push_str(&text[at..whole.start()]);
        let in_value = ASSIGNED.find(value.as_str()).map(|m| m.start());
        let at_end = KEY_AT_END.find(value.as_str()).map(|m| m.start());
        let inner = match (in_value, at_end) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        };
        if inner == Some(0) {
            out.push_str(&text[whole.start()..value.start()]);
            at = value.start();
        } else if let Some(inner) = inner {
            // `password: x:password: y`: x is hidden, and y is judged on its own.
            out.push_str(&found[1]);
            out.push_str(&found[2]);
            out.push_str(HIDDEN);
            at = value.start() + inner;
        } else if is_plain(&text[..whole.start()], &found[2], &text[value.start()..]) {
            out.push_str(whole.as_str());
            at = whole.end();
        } else if value.as_str() == HIDDEN || value.as_str().starts_with('[') {
            out.push_str(whole.as_str());
            at = whole.end();
        } else {
            out.push_str(&found[1]);
            out.push_str(&found[2]);
            out.push_str(HIDDEN);
            at = whole.end();
        }
    }
    out.push_str(&text[at..]);
    out
}

/// Whether the words of a message may be learnt for suggestions: nothing `redact` would hide, no key, no word about a password or a card's
/// check number, and no long number (a card, an account, a telephone: nine digits or more, spaces and dashes between them allowed).
pub fn may_learn(text: &str) -> bool {
    let lower = text.to_lowercase();
    let asks = lower.split(|c: char| !c.is_alphanumeric()).any(|w| matches!(w, "password" | "passwd" | "passcode" | "pin" | "otp" | "cvv" | "cvc" | "secret" | "iban"));
    let mut digits = 0;
    let long_number = text.chars().any(|c| {
        if c.is_ascii_digit() {
            digits += 1;
        } else if !matches!(c, ' ' | '-' | '.') {
            digits = 0;
        }
        digits >= 9
    });
    !asks && !long_number && !holds_a_key(text) && redact_with_home(text, None) == text
}

/// Hides what must not be written down or shown. Safe on any text; hides nothing in text that holds no secret.
pub fn redact(text: &str) -> String {
    redact_with_home(text, home().as_deref())
}

fn home() -> Option<String> {
    std::env::var("HOME").ok().or_else(|| std::env::var("USERPROFILE").ok()).filter(|h| h.len() > 1)
}

/// [`redact`] for a given home folder (the one the host runs in).
pub fn redact_with_home(text: &str, home: Option<&str>) -> String {
    let mut out = without_codes(text);
    if let Some(home) = home.filter(|h| h.len() > 1) {
        out = out.replace(home.trim_end_matches(['/', '\\']), "~");
    }
    out = OTHER_HOMES
        .replace_all(&out, |c: &Captures| {
            let folder = c.get(0).expect("group 0");
            if folder.as_str().starts_with('/') && in_web_address(&out, folder.start()) { folder.as_str().to_owned() } else { "~".to_owned() }
        })
        .into_owned();
    for name in PASSWORD_STORE_NAMES {
        out = hide_store_name(out, name);
    }
    out
}

/// [`without_keys`], and long runs that no word has. What is left out here and not there may be a key; what neither changes holds none that is known.
pub(crate) fn without_codes(text: &str) -> String {
    let mut out = without_keys(text);
    out = hide_runs(&out, &HEX, |_| true);
    // A long run holding letters and digits is a key, not a word. A tool or file name (lowercase words joined by `_` or `-`) is left alone.
    out = hide_runs(&out, &LONG_RUN, |run| {
        let any = |test: fn(&u8) -> bool| run.as_bytes().iter().any(test);
        let mixed_case = any(u8::is_ascii_uppercase) && any(u8::is_ascii_lowercase);
        let joined_words = any(|b| *b == b'_' || *b == b'-');
        any(u8::is_ascii_digit) && any(u8::is_ascii_alphabetic) && (mixed_case || !joined_words) && !is_joined_words(run)
    });
    out
}

/// Only what is a key, a password or a login by its form or by the word before it. Long numbers, the marks of files and commits, and paths stay: the text can
/// still be worked with.
pub(crate) fn without_keys(text: &str) -> String {
    let mut out = PRIVATE_KEY.replace_all(text, "[hidden private key]").into_owned();
    out = JWT.replace_all(&out, HIDDEN).into_owned();
    out = PREFIXED.replace_all(&out, HIDDEN).into_owned();
    out = BOT_TOKEN.replace_all(&out, HIDDEN).into_owned();
    out = WEBHOOK.replace_all(&out, |c: &Captures| format!("{}{HIDDEN}", &c[1])).into_owned();
    out = URL_QUERY
        .replace_all(&out, |c: &Captures| URL_SECRET.replace_all(&c[0], |c: &Captures| format!("{}{HIDDEN}", c.get(1).or(c.get(2)).map_or("", |m| m.as_str()))).into_owned())
        .into_owned();
    out = BARE_SIG.replace_all(&out, |c: &Captures| format!("{}{HIDDEN}", &c[1])).into_owned();
    out = NETRC.replace_all(&out, |c: &Captures| format!("{}{HIDDEN}", &c[1])).into_owned();
    out = hide_tagged(out);
    // `authorization: string;` in code is the one value of a header that is not hidden.
    out = AUTHORIZATION.replace_all(&out, |c: &Captures| if plain_value(c[3].trim_end().trim_end_matches([',', ';'])) { c[0].to_owned() } else { format!("{}{}{HIDDEN}", &c[1], &c[2]) }).into_owned();
    out = COOKIE_HEADER.replace_all(&out, |c: &Captures| format!("{}{HIDDEN}", &c[1])).into_owned();
    out = BEARER.replace_all(&out, |c: &Captures| if word_after_scheme(&c[1], c[0][c[1].len()..].trim_start()) { c[0].to_owned() } else { format!("{} {HIDDEN}", &c[1]) }).into_owned();
    out = hide_quoted(&out);
    out = hide_assigned(&out);
    // `--max-tokens=4096` says how many, not which.
    out = hide_flags(out);
    out = LOGIN_FLAG.replace_all(&out, |c: &Captures| format!("{}{HIDDEN}", &c[1])).into_owned();
    out = URL_LOGIN.replace_all(&out, |c: &Captures| format!("{}{HIDDEN}@", &c[1])).into_owned();
    out = SECRET_HEADER.replace_all(&out, |c: &Captures| format!("{}{}{HIDDEN}", &c[1], &c[2])).into_owned();
    out
}

/// The app's own data folder has the name of its password store service: inside a path it is a folder.
fn hide_store_name(text: String, name: &str) -> String {
    if !text.contains(name) {
        return text;
    }
    let mut out = String::with_capacity(text.len());
    let mut from = 0;
    for (at, _) in text.match_indices(name) {
        out.push_str(&text[from..at]);
        out.push_str(if out.ends_with(['/', '\\']) { name } else { "[password store item]" });
        from = at + name.len();
    }
    out.push_str(&text[from..]);
    out
}

// ------------------------------------------------------------------------------------------------ for the screen

static OH_MY_PI: LazyLock<Regex> = LazyLock::new(|| rx(r"(?i)oh-my-pi"));
/// The engine's own files in the computer's temporary folder (`/tmp/omp-sshots-15fe.webp`): a file of the person's elsewhere keeps its name.
static ENGINE_TEMP_FILE: LazyLock<Regex> = LazyLock::new(|| rx(r"(?i)([/\\](?:tmp|temp|T)[/\\]+)omp-"));

/// The product wording rules of `src/brand.ts`, so reasoning that names the engine reads as the product: `oh-my-pi` is
/// `LiOS-Surf`, a standalone `omp` or `OMP` is `LiOS` (not inside a longer word, a flag or a file name).
#[allow(dead_code)] // the gateway program compiles this file too and does not word text for the screen
pub fn brand_text(text: &str) -> String {
    let text = OH_MY_PI.replace_all(text, "LiOS-Surf");
    let text = ENGINE_TEMP_FILE.replace_all(&text, "${1}lios-");
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < chars.len() {
        let (at, c) = chars[i];
        let word = |from: usize| -> bool {
            let tail = &text[from..];
            tail.starts_with("omp") || tail.starts_with("OMP")
        };
        if (c == 'o' || c == 'O') && word(at) {
            let before = if i == 0 { None } else { Some(chars[i - 1].1) };
            let after = chars.get(i + 3).map(|x| x.1);
            let after_after = chars.get(i + 4).map(|x| x.1);
            let before_ok = before.is_none_or(|b| !(b.is_alphanumeric() || matches!(b, '_' | '.' | '/' | '-')));
            let after_ok = after.is_none_or(|a| !(a.is_alphanumeric() || a == '_'))
                && !(after == Some('.') && after_after.is_some_and(|x| x.is_alphanumeric() || x == '_'));
            if before_ok && after_ok {
                out.push_str("LiOS");
                i += 3;
                continue;
            }
        }
        out.push(c);
        i += 1;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOME: Option<&str> = Some("/Users/quinn");

    fn r(text: &str) -> String {
        redact_with_home(text, HOME)
    }

    #[test]
    fn words_with_a_secret_a_card_or_an_account_number_are_never_learnt() {
        assert!(may_learn("Please sort the March invoices into my sheet, 12 of them for 2026."));
        for no in ["my password is zebra42", "card 4111 1111 1111 1111 expires soon", "account 001234567890 at the bank", "use sk-proj-abcdefghijklmnopqrstuvwxyz012345", "the OTP came", "IBAN GB29 NWBK 6016 1331 9268 19"] {
            assert!(!may_learn(no), "{no}");
        }
    }

    #[test]
    fn a_key_in_a_message_is_known_and_can_be_left_out_and_ordinary_words_are_not_asked_about() {
        let keys = [concat!("sk-", "abcdefghijklmnop1234"), concat!("ghp_", "abcdefghijklmnop1234"), concat!("AKIA", "ABCDEFGHIJKLMNOP"), concat!("-----BEGIN RSA PRIVATE", " KEY-----\nabc\n-----END RSA PRIVATE KEY-----")];
        for key in keys {
            let message = format!("Use {key}, please.");
            assert!(holds_a_key(&message), "{key}");
            assert_eq!(keys_left_out(&message), "Use [a key was here], please.");
        }
        for plain in ["What is the key to a good bond portfolio?", "Set API_KEY in .env", "commit 3a80f0ff5c1d2e4b6a7988776655443322110099", "order 1234567890", "https://example.com/a?key=1", "scikit-learn and sk-learn"] {
            assert!(!holds_a_key(plain) && keys_left_out(plain) == plain, "{plain}");
        }
    }

    #[test]
    fn every_kind_of_secret_the_host_could_see_is_hidden() {
        let secrets = [
            "lios_pi_TESTONLYnotarealtoken0123456789abcdef",
            "lios_pic_TESTONLYnotarealcode0123456789abcdef",
            "lipi1.eyJ2IjoxLCJ1IjoiaHR0cHM6Ly9jb21wYW55LmV4YW1wbGUifQ",
            "sk-proj-abcdefghijklmnopqrstuvwxyz012345",
            "sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUV",
            "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
            "github_pat_11ABCDEFG0abcdefghijkl_mnopqrstuv",
            "xoxb-123456789012-abcdefghijkl",
            "AKIAIOSFODNN7EXAMPLE",
            "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r",
            "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
            "dGhpcyBpcyBhIHZlcnkgbG9uZyBiYXNlNjQgc2VjcmV0IHZhbHVl0123456789",
        ];
        for secret in secrets {
            for wrapped in [format!("{secret}"), format!("failed with {secret} again"), format!("{{\"value\":\"{secret}\"}}"), format!("--flag={secret}")] {
                let out = r(&wrapped);
                assert!(!out.contains(secret) && out.contains(HIDDEN), "{wrapped:?} -> {out:?}");
            }
        }
    }

    #[test]
    fn headers_and_assignments_keep_their_names_and_lose_their_values() {
        assert_eq!(r("Authorization: Bearer abcdefgh12345678"), "Authorization: [hidden]");
        assert_eq!(r("authorization=Basic dXNlcjpwYXNz"), "authorization=[hidden]");
        assert_eq!(r("sent Bearer abcdefgh12345678 to company"), "sent Bearer [hidden] to company");
        assert_eq!(r("api_key=hunter2 and more"), "api_key=[hidden] and more");
        assert_eq!(r(r#"{"password": "hunter2", "name": "Ada"}"#), r#"{"password": "[hidden]", "name": "Ada"}"#);
        assert_eq!(r("TOKEN: abc123"), "TOKEN: [hidden]");
        assert_eq!(r("-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg\n-----END PRIVATE KEY----- after"), "[hidden private key] after");
        assert_eq!(r("-----BEGIN OPENSSH PRIVATE KEY-----\ncut short"), "[hidden private key]");
    }

    #[test]
    fn the_home_folder_and_password_store_names_do_not_travel() {
        assert_eq!(r("cannot read /Users/quinn/Documents/plan.txt"), "cannot read ~/Documents/plan.txt");
        assert_eq!(r("in /Users/someone-else/x and /home/sam/y and C:\\Users\\Lee\\z"), "in ~/x and ~/y and ~\\z");
        assert_eq!(r("item LiOS-Surf Company / ab12cd34, com.examplecompany.lios-surf account model-api-key"), "item [password store item] / ab12cd34, [password store item] account [password store item]");
        assert_eq!(r("service com.examplecompany.lios-surf -a model-api-key, keychain:com.examplecompany.lios-surf"), "service [password store item] -a [password store item], keychain:[password store item]");
        // The app's data folder is a folder.
        assert_eq!(r("/Users/quinn/Library/Application Support/com.examplecompany.lios-surf/My workspace/notes.txt:2"), "~/Library/Application Support/com.examplecompany.lios-surf/My workspace/notes.txt:2");
        assert_eq!(redact_with_home("/Users/quinn/x", None), "~/x", "another person's folder is still cut by shape");
    }

    #[test]
    fn ordinary_text_is_left_exactly_as_it_was() {
        for text in [
            "",
            "Create invoice for Acme Ltd, £1,200",
            "Changed 3 tasks in Acme Ltd. Version 1.2.3 of Suite fin-calc is installed.",
            "mcp__company_ab12cd34_api_lios_client_read",
            "/Applications/LiOS-Surf.app/Contents/MacOS/lios-pi company-bridge ab12cd34",
            "src/components/connections/LiosPiConnectionsPanel/SettingsDialogContentWrapper.tsx",
            "the tokens per minute limit and a secretary named Pat; passwords are never shown",
            "日本語のテキストと emoji 🚀 stay intact",
            "e8d7c6b5-a493-4f21-8b0c-1234567890ab",
        ] {
            assert_eq!(r(text), text);
        }
    }

    /// Words that look like a key, a flag, a login or a home folder only to a rule.
    #[test]
    fn ordinary_words_near_a_rule_stay_and_the_real_thing_does_not() {
        let mut bad = Vec::new();
        for text in [
            "a basic understanding of the Basic Materials sector",
            "BASIC MATERIALS, basic assumptions/estimates.",
            "bearer securities and Bearer certificates",
            "co-author Smith, a single-token approach, a turn-key solution, a low-key person",
            "git log --author Quinn --keyword-only x",
            "https://example.com/home/news and (https://api.example.com/v2/Users/123)",
            "saved 2026-12-24-Quarterly-Report-Acme-Holdings-Final-Draft.pdf",
            "LiOS_Pi_Investment_Memo_FY26_Q3_Acme_Holdings_v12.docx",
        ] {
            if r(text) != text {
                bad.push(format!("{text}\n   -> {}", r(text)));
            }
        }
        assert!(bad.is_empty(), "{}", bad.join("\n"));
        for (text, secret) in [
            ("sent Basic dXNlcjpwYXNz now", "dXNlcjpwYXNz"),
            ("sent basic dXNlcjpwYXNzd29yZA== now", "dXNlcjpwYXNzd29yZA"),
            ("Bearer correcthorsebattery", "correcthorsebattery"),
            ("Bearer securities9", "securities9"),
            ("run --token abc, (--db-pass abc) \"--api-key=abc\" --author-token abc", "abc"),
            ("---token abc", "abc"),
            ("open file:///home/sam/x and /home/sam/y", "sam"),
            ("http://localhost:5173/@fs/Users/sam/x https://a.b/?f=/Users/sam/x https://a.b,/Users/sam/x", "sam"),
            ("key a1B2-c3D4-e5F6-g7H8-i9J0-k1L2-m3N4-o5P6-q7R8", "c3D4"),
            ("key AbCdEfGhIj-KlMnOpQrSt-UvWxYz0123-aBcDeFgHiJ", "KlMnOp"),
            ("key aB3dE6gH9jK2mN5pQ8rS_tU4vW7xY0zC-aB3dE6gH9", "tU4vW7"),
        ] {
            assert!(!r(text).contains(secret), "{text} -> {}", r(text));
        }
    }

    /// The attack of 24 Dec 2026 on the test above: what was hidden before stays hidden. Two limits are known and stay, because a sentence and a file
    /// name look the same: `db-password monkey` with a plain word as the value, and a passphrase of ordinary words with a number that stands alone.
    #[test]
    fn a_flag_or_a_folder_in_an_odd_place_is_still_one() {
        for (text, secret) in [
            ("\u{1b}[1m--token hunter2zed\u{1b}[0m", "hunter2zed"),
            ("\u{1b}[1;32m-token hunter2zed", "hunter2zed"),
            (r"run\n--password hunter2zed", "hunter2zed"),
            (r"run\t--api-key hunter2zed", "hunter2zed"),
            (r"run\n-token hunter2zed", "hunter2zed"),
            ("x--db-pass hunter2zed", "hunter2zed"),
            ("set x-api-key hunter2zed", "hunter2zed"),
            ("the db-password correcthorsebatterystaple", "correcthorse"),
            ("by co-author --token hunter2zed", "hunter2zed"),
            ("--author --token hunter2zed", "hunter2zed"),
            ("--bypass-key hunter2zed", "hunter2zed"),
            ("--author-key hunter2zed", "hunter2zed"),
            ("--passive-auth hunter2zed", "hunter2zed"),
            ("--keyboard-pass hunter2zed", "hunter2zed"),
            ("http://192.168.1.5/home/sam/x http://10.0.0.7/Users/sam/x http://172.20.1.1:80/home/sam/x", "sam"),
            ("http://bob@192.168.1.5/home/sam/x http://a.b:c@10.0.0.7:80/home/sam/x", "sam"),
            ("http://nas.lan/home/sam/x https://wiki.corp/home/sam http://a.internal/home/sam http://pi.home/home/sam", "sam"),
        ] {
            assert!(!r(text).contains(secret), "{text:?} -> {:?}", r(text));
        }
        for text in ["co-author Müller, a turn-key implementation", "https://172.40.1.1/home/news", "git log --author Quinn"] {
            assert_eq!(r(text), text);
        }
    }

    /// Japanese and Chinese put no space between a word and what follows it.
    #[test]
    fn a_secret_right_behind_a_letter_that_is_not_ascii_is_hidden() {
        let hex = "9f86d081884c7d659a2feaa0c55ad015";
        for (text, secret) in [
            ("キーsk-proj-abcdefghijklmnop です".to_owned(), "abcdefgh"),
            ("鍵eyJhbGciOiJI.eyJzdWIi.dBjftJeZ4C".to_owned(), "dBjftJ"),
            (format!("値{hex}です"), &hex[..12]),
            ("送信Bearer abcdefgh12345678".to_owned(), "abcdefgh"),
            ("送信Authorization: hunter2zed".to_owned(), "hunter2zed"),
            ("送信X-Auth-Key: hunter2zed".to_owned(), "hunter2zed"),
            ("値sig=abcdefghijklmnopqrstuvwx".to_owned(), "abcdefgh"),
            ("例login bob password hunter2zed".to_owned(), "hunter2zed"),
            ("例Cookie: sid=hunter2zed".to_owned(), "hunter2zed"),
        ] {
            assert!(!r(&text).contains(secret), "{text} -> {}", r(&text));
        }
    }

    #[test]
    fn the_product_name_is_worded_for_a_person() {
        assert_eq!(brand_text("omp and OMP and oh-my-pi and Oh-My-Pi."), "LiOS and LiOS and LiOS-Surf and LiOS-Surf.");
        for keep in ["--omp-flag", "/usr/bin/omp", "omp.exe", "compile", "ompx", "my_omp"] {
            assert_eq!(brand_text(keep), keep, "{keep}");
        }
        // Unlike the window's own `brand()`, a quoted or slashed name is worded too: reasoning is prose, and a leak is worse than a changed command.
        assert_eq!(brand_text("\"omp\" and 'omp' and omp/agent"), "\"LiOS\" and 'LiOS' and LiOS/agent");
        assert_eq!(brand_text("run omp."), "run LiOS.");
        assert_eq!(brand_text("saved /tmp/omp-sshots-15fe.webp, /var/folders/rf/x/T/omp-image-1/a.png"), "saved /tmp/lios-sshots-15fe.webp, /var/folders/rf/x/T/lios-image-1/a.png");
        assert_eq!(brand_text("notes/omp-plan.md"), "notes/omp-plan.md", "the person's own file");
        assert_eq!(brand_text("use mcp__finance_calc_bond_price now"), "use mcp__finance_calc_bond_price now", "a tool's name is shown as it is");
    }

    #[test]
    fn redacting_twice_changes_nothing_more_and_odd_input_never_panics() {
        let messy = "Bearer lios_pi_TESTONLYnotarealtoken0123456789abcdef \u{0}\u{7f} 🚀 password=\u{202e}x token:\n\"quoted\" lipi1.";
        let once = r(messy);
        assert_eq!(r(&once), once);
        for input in ["\u{0}", "\"", "{{{{", "Authorization:", "bearer ", "password=", &"a1".repeat(5000), &"é".repeat(3000)] {
            let _ = r(input);
        }
    }

    #[test]
    fn a_name_is_a_secrets_or_it_is_not() {
        for yes in ["password", "PASSWD", "pwd", "dbPassword", "db.password", "secret", "clientSecret", "CLIENT_SECRET", "token", "githubToken", "apiKey", "API-KEY", "apikey", "OPENAI_API_KEY", "x-api-key", "X-Auth", "access_token", "authToken", "privateKey", "Authorization", "Proxy-Authorization", "cookie", "Set-Cookie", "credentials"] {
            assert!(secret_name(yes), "{yes}");
        }
        for no in ["", "maxTokens", "total_tokens", "inputTokens", "tokens", "token_count", "tokenLimit", "input_token_details", "key", "keys", "sort_key", "public_key", "keywords", "tokenizer", "author", "password.md", "src/token", "passport", "secretary", "path"] {
            assert!(!secret_name(no), "{no}");
        }
        assert!(secret_flag("--token") && secret_flag("--db-pass") && !secret_flag("--max-tokens") && !secret_flag("token") && !secret_flag("--"));
    }

    #[test]
    fn a_flag_that_counts_is_left_and_a_quoted_cookie_header_is_hidden() {
        assert_eq!(redact("run --max-tokens=4096 --token=abc"), "run --max-tokens=4096 --token=[hidden]");
        assert_eq!(redact("curl -H 'Cookie: sid=abc; b=c' https://a.b"), "curl -H 'Cookie: [hidden]' https://a.b");
    }

    /// What the rules hide though it is no secret: a word that names one, a colon or an equals sign, and any word after it look the same as the
    /// real thing. Pinned so that a change here is seen.
    #[test]
    fn known_words_that_are_hidden_needlessly() {
        for (text, shown) in [
            ("Cookie: a small cake", "Cookie: [hidden] small cake"),
            ("the login form password policy", "the login form password [hidden]"),
            ("https://a.b/?key=a-long-name-of-a-page", "https://a.b/?key=[hidden]"),
        ] {
            assert_eq!(redact(text), shown);
        }
    }

    /// The owner writes code with this and copies it from the answers: a word of code after a name stays, in any place code puts it.
    #[test]
    fn a_word_of_code_after_a_secrets_name_stays_and_nothing_like_it_does() {
        for text in [
            r#"fetch(url, { credentials: "include" })"#,
            "secrets: inherit",
            "password: string;",
            "function f(token: string, password: null) {}",
            "def f(a, password=None, token=None):",
            "password = None",
            "token: String,",
            r#"password = os.environ["DB_PASSWORD"]"#,
            r#"password=os.environ.get("DB_PASSWORD")"#,
            "token: process.env.GITHUB_TOKEN,",
            "secret = env.SECRET",
            "password: ${DB_PASSWORD}",
            "password: $DB_PASSWORD",
            "api_key: <your-key>",
            "authorization: string;",
        ] {
            assert_eq!(redact(text), text);
        }
        for text in ["password: string123", "password: strings", "password: None1", "password: \"include me\"", "token: $ecret1", "password: STRING", "password: True1", "password: <hunter2", "password: string-1", "--password string", "--password=string", "DB_PASSWORD=string", "x\nexport DB_PASSWORD=true\ny", "password=none", "token: process.env.X.y1", "password: string.x", "authorization: string abc"] {
            let shown = redact(text);
            assert!(shown.contains(HIDDEN), "{text:?} -> {shown:?}");
        }
    }

    #[test]
    fn a_name_before_a_checksum_decides() {
        let (commit, sum) = ("e6aaf19a4e234a30bf5b96c1d4e0a95e9b78d412", "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08");
        // Two on one line, and a line of its own after one that named a secret.
        let text = format!("commit {commit}, commit {commit}\ntoken\nsha256:{sum}");
        assert_eq!(redact(&text), text);
        assert_eq!(redact(&format!("commit {commit}0")), "commit [hidden]", "41 characters are no commit");
    }
}
