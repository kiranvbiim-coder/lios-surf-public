//! Masking of structured data: a tool call's arguments, a Suite's result, JSON printed inside a text.
//!
//! [`crate::mask_stream::mask_text`] judges a text by what is in it. That is not enough for JSON: `"hunter2"` alone says nothing, the name it
//! stands under does. Here a value is hidden for where it stands: under a secret's name, beside one (`{"name": "API_KEY", "value": …}`,
//! `["Authorization", …]`) or after a flag that names one (`["--token", …]`). Object keys are masked too: a path or a key can be a key.
//! Which names are secret is decided in one place, [`crate::redact::secret_name`].

use std::{borrow::Cow, sync::LazyLock};

use regex::{Captures, Regex};
use serde_json::{Map, Value};

use crate::{
    display_path::MaskContext,
    mask_stream::{MAX_WORD, mask_text},
    redact::{HIDDEN, known_hash, known_key, plain_value, secret_flag, secret_name, secret_variable},
};

/// `value` as a person may see it: every text masked, everything a secret's name stands for hidden.
pub fn mask_json(value: &Value, ctx: &MaskContext) -> Value {
    walk(value, &Rules { text: &|text| mask_tool_text(text, ctx), exact: &|_, _, _| false })
}

/// An answer of the engine that the window reads as data: as [`mask_json`], but what names a thing (`entryId`) and a picture's bytes stay exact.
/// A key in a known format is never a name, whatever it stands under.
pub fn mask_answer(value: &Value, ctx: &MaskContext) -> Value {
    let exact = |map: &Map<String, Value>, key: &str, value: &str| {
        let id = key == "id" || key.ends_with("Id");
        let picture = key == "data" && map.get("type").and_then(Value::as_str) == Some("image");
        (id && value.len() <= 80 && value.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b':' | b'|')) && !known_key(value)) || (picture && value.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'=')))
    };
    walk(value, &Rules { text: &|text| mask_tool_text(text, ctx), exact: &exact })
}

/// [`mask_text`] for a text that may hold JSON (a tool's output, a question with its arguments).
pub fn mask_tool_text(text: &str, ctx: &MaskContext) -> String {
    let text = hide_named_in_text(text);
    let mut out = String::with_capacity(text.len());
    let mut judged = 0;
    let mut at = 0;
    for line in text.split_inclusive('\n') {
        let start = at;
        at += line.len();
        // JSON written without spaces is one word, and so long a word is hidden whole as a blob: its values are judged one by one instead.
        let long = line.len() > MAX_WORD && line.trim_start().starts_with(['{', '[']) && line.split_whitespace().any(|word| word.len() > MAX_WORD);
        if let Some(value) = long.then(|| serde_json::from_str::<Value>(line).ok()).flatten() {
            out.push_str(&mask_text(&text[judged..start], ctx));
            out.push_str(&mask_json(&value, ctx).to_string());
            out.push_str(&line[line.trim_end().len()..]);
            judged = at;
        }
    }
    out.push_str(&mask_text(&text[judged..], ctx));
    out
}

/// `value` with only what a secret's name stands for hidden, all other text as it was (for what is judged as text later, such as the audit).
pub fn hide_named(value: &Value) -> Value {
    walk(value, &Rules { text: &|text| hide_named_in_text(text).into_owned(), exact: &|_, _, _| false })
}

/// A line `NAME=value` as `env`, `export -p` and a `.env` file print it, also behind a line number.
static ENV_LINE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^(\s*(?:\d+[:|\t ]\s*)?(?:export |declare -x |set )?)([A-Za-z_][A-Za-z0-9_.-]*)=([^\r\n]+)").expect("a fixed pattern"));

/// Anything that could make [`walk`] hide something. Text without it needs no reading as JSON at all.
static MAY_NAME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)pass|pwd|secret|token|cred|auth|bearer|cookie|key|-u\b|--(?:proxy-)?user|\\u").expect("a fixed pattern"));

/// Hides what a secret's name stands for in the JSON and the `NAME=value` lines inside `text`. JSON without such a name, and everything that is not JSON, stays
/// letter for letter as it is.
pub fn hide_named_in_text(text: &str) -> Cow<'_, str> {
    let lines = ENV_LINE.replace_all(text, |c: &Captures| if secret_variable(&c[2]) { format!("{}{}={HIDDEN}", &c[1], &c[2]) } else { c[0].to_owned() });
    match lines {
        Cow::Owned(lines) if lines != text => Cow::Owned(hide_named_in_json(&lines).into_owned()),
        _ => hide_named_in_json(text),
    }
}

fn hide_named_in_json(text: &str) -> Cow<'_, str> {
    hide_named_counting(text, &mut 0)
}

/// How much may be read in vain before a text of `len` bytes is given up on.
fn vain_most(len: usize) -> usize {
    8 * len + 100_000
}

/// `vain`: how many bytes were read as JSON and were none.
fn hide_named_counting<'a>(text: &'a str, vain: &mut usize) -> Cow<'a, str> {
    // Past the last such word there is nothing to find, but for what stands right under it.
    let Some(last) = MAY_NAME.find_iter(text).last().map(|m| m.end()) else { return Cow::Borrowed(text) };
    let mut out: Option<String> = None;
    let (mut copied, mut at) = (0, 0);
    // Every bracket may start JSON, and one that does not is found out only by reading on. Ordinary text costs a fraction of this; a text
    // made of open brackets would cost its length again for each.
    while let Some(found) = text[at..].find(['{', '[']) {
        let start = at + found;
        if start >= last && !named_before(&text[..start]) {
            break;
        }
        // JSON starts a line or follows a label, a quote or a bracket; `f(x){` and `a[0]` do not.
        let starts = text[..start].chars().next_back().is_none_or(|c| c.is_whitespace() || matches!(c, ':' | '=' | '(' | '\'' | '"' | '`' | '>'));
        let mut values = serde_json::Deserializer::from_str(&text[start..]).into_iter::<Value>();
        let parsed = if starts { values.next() } else { None };
        let (value, end) = match parsed {
            Some(Ok(value)) => (value, start + values.byte_offset()),
            // JSON that stops half way (still being written, or cut): judged as far as it goes.
            Some(Err(e)) if e.is_eof() => match closed(&text[start..]) {
                Some(value) => (value, text.len()),
                None => {
                    *vain += text.len() - start;
                    at = start + 1;
                    (Value::Null, 0)
                }
            },
            Some(Err(e)) => {
                *vain += read_before(&text[start..], &e);
                at = start + 1;
                (Value::Null, 0)
            }
            None => {
                at = start + 1;
                continue;
            }
        };
        if end == 0 {
            if *vain < vain_most(text.len()) {
                continue;
            }
            // Not judged, so not shown.
            let mut out = out.unwrap_or_default();
            out.push_str(&text[copied..start]);
            out.push_str(HIDDEN);
            return Cow::Owned(out);
        }
        let hidden = if named_before(&text[..start]) { hide(&value) } else { hide_named(&value) };
        if hidden != value {
            let out = out.get_or_insert_with(|| String::with_capacity(text.len()));
            out.push_str(&text[copied..start]);
            let many_lines = text[start..end].contains('\n');
            out.push_str(&if many_lines { serde_json::to_string_pretty(&hidden).unwrap_or_default() } else { hidden.to_string() });
            copied = end;
        }
        at = end;
    }
    match out {
        None => Cow::Borrowed(text),
        Some(mut out) => {
            out.push_str(&text[copied..]);
            Cow::Owned(out)
        }
    }
}

/// Whether the JSON that starts here stands under a secret's name (`"credentials": {`), in a text whose beginning is not JSON or was cut off.
fn named_before(text: &str) -> bool {
    let Some(name) = text.trim_end().strip_suffix(':').map(str::trim_end) else { return false };
    let name = match name.strip_suffix('"') {
        Some(quoted) => quoted.rsplit('"').next(),
        None => name.rsplit(|c: char| !(c.is_alphanumeric() || matches!(c, '_' | '-' | '.'))).next(),
    };
    name.is_some_and(|name| !name.is_empty() && secret_name(name))
}

/// How much of `text` was read before the reader gave up.
fn read_before(text: &str, error: &serde_json::Error) -> usize {
    let lines: usize = text.split_inclusive('\n').take(error.line().saturating_sub(1)).map(str::len).sum();
    lines + error.column()
}

/// The value a JSON text that stops half way has said so far.
pub(crate) fn closed(text: &str) -> Option<Value> {
    if text.trim_start().is_empty() {
        return None;
    }
    let (mut open, mut in_string, mut escaped, mut to_mark) = (Vec::new(), false, None, "");
    for (i, c) in text.char_indices() {
        if in_string {
            match (escaped, c) {
                (Some(from), 'u') if from + 1 == i => {}
                // `\u` is followed by four digits.
                (Some(from), _) if text[from..].starts_with("\\u") && i < from + 5 => {}
                (Some(_), _) => escaped = None,
                (None, '\\') => escaped = Some(i),
                (None, '"') => in_string = false,
                _ => {}
            }
            continue;
        }
        match c {
            '"' => in_string = true,
            '{' => open.push('}'),
            '[' => open.push(']'),
            '}' | ']' => drop(open.pop()),
            _ => {}
        }
        if matches!(c, '{' | '[' | ',' | ':') {
            to_mark = &text[..=i];
        }
    }
    let ends: String = open.iter().rev().collect();
    let whole = if in_string { format!("{}\"", &text[..escaped.unwrap_or(text.len())]) } else { text.to_owned() };
    let tries = [format!("{whole}{ends}"), format!("{whole}:null{ends}"), format!("{to_mark}null{ends}"), format!("{}{ends}", to_mark.trim_end_matches(','))];
    tries.iter().find_map(|t| serde_json::from_str(t).ok())
}

struct Rules<'a> {
    text: &'a dyn Fn(&str) -> String,
    /// Whether the text under this key of this object is shown letter for letter.
    exact: &'a dyn Fn(&Map<String, Value>, &str, &str) -> bool,
}

fn walk(value: &Value, rules: &Rules) -> Value {
    match value {
        Value::String(s) => Value::String((rules.text)(s)),
        Value::Array(items) => Value::Array(walk_items(items, rules)),
        Value::Object(map) => Value::Object(walk_map(map, rules)),
        other => other.clone(),
    }
}

fn walk_map(map: &Map<String, Value>, rules: &Rules) -> Map<String, Value> {
    // `{"name": "API_KEY", "value": "…"}`: the name is a value and names its neighbour.
    let named = map.iter().any(|(k, v)| matches!(k.to_ascii_lowercase().as_str(), "name" | "key" | "header" | "field" | "param" | "parameter" | "variable" | "env") && v.as_str().is_some_and(secret_name));
    let mut out = Map::with_capacity(map.len());
    for (key, value) in map {
        let beside = named && matches!(key.to_ascii_lowercase().as_str(), "value" | "val" | "values" | "content" | "contents" | "data" | "default");
        let shown = if beside || secret_name(key) {
            hide(value)
        } else if value.as_str().is_some_and(|v| known_hash(key, v) || (rules.exact)(map, key, v)) {
            value.clone()
        } else {
            walk(value, rules)
        };
        let mut name = (rules.text)(key);
        // Two keys can mask to the same words; neither entry is lost.
        for n in 2.. {
            if !out.contains_key(&name) {
                break;
            }
            name = format!("{} ({n})", (rules.text)(key));
        }
        out.insert(name, shown);
    }
    out
}

fn walk_items(items: &[Value], rules: &Rules) -> Vec<Value> {
    // A list of `[name, value]` pairs (headers).
    let pair = |v: &Value| v.as_array().filter(|p| p.len() == 2).and_then(|p| p[0].as_str().map(|name| (name.to_owned(), p[1].clone())));
    if items.iter().all(|v| pair(v).is_some()) {
        return items.iter().filter_map(pair).map(|(name, value)| Value::Array(vec![Value::String((rules.text)(&name)), if secret_name(&name) { hide(&value) } else { walk(&value, rules) }])).collect();
    }
    let mut before: Option<&str> = None;
    items
        .iter()
        .map(|item| {
            let after = before.take();
            before = item.as_str();
            match (after, item) {
                (Some(flag), Value::String(s)) if secret_flag(flag) && !s.starts_with("--") => hide(item),
                (Some(name), Value::String(_)) if header_name(name) => hide(item),
                (Some("-u" | "--user" | "--proxy-user"), Value::String(s)) if s.contains(':') => hide(item),
                (Some(flag), Value::Number(_)) if secret_flag(flag) => hide(item),
                _ => walk(item, rules),
            }
        })
        .collect()
}

/// A header that carries a secret. In a flat list its value is the next item; other names there (`["password", "token"]`) are only words.
fn header_name(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    matches!(name.as_str(), "authorization" | "proxy-authorization" | "cookie" | "set-cookie") || (name.starts_with("x-") && secret_name(&name))
}

/// A value a secret's name stands for. Yes, no, nothing, an empty value and a word of code (`"include"`) say nothing secret.
fn hide(value: &Value) -> Value {
    let empty = match value {
        Value::Null | Value::Bool(_) => true,
        Value::String(s) => s.is_empty() || plain_value(s),
        Value::Array(items) => items.is_empty(),
        Value::Object(map) => map.is_empty(),
        Value::Number(_) => false,
    };
    if empty { value.clone() } else { Value::String(HIDDEN.to_owned()) }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_text_that_is_no_json_yet_is_read_as_nothing() {
        for text in ["", "é", "\"", "é{", " "] {
            let _ = closed(text); // no panic: the first piece of a call can be empty
        }
        assert_eq!(closed(""), None);
        assert_eq!(closed(r#"{"path": "a.txt", "content": "ha"#), Some(serde_json::json!({"path": "a.txt", "content": "ha"})));
        assert_eq!(closed(r#"{"path""#), Some(serde_json::json!({"path": null})));
    }

    #[test]
    fn json_inside_a_text_is_hidden_in_place_and_all_other_text_is_untouched() {
        for same in ["fn f() { [1, 2] }", "a[0] = {", "[info] password policy", r#"{"b": 1,   "a": 2}"#, "no json", r#"{"maxTokens": 5}"#, "{\"a\": [1, {\"b", "array["] {
            assert!(matches!(hide_named_in_text(same), Cow::Borrowed(t) if t == same), "{same}");
        }
        assert_eq!(hide_named_in_text(r#"Arguments: {"cookie":"x1"} then [1]"#), r#"Arguments: {"cookie":"[hidden]"} then [1]"#);
        let lines = "{\"a\":1}\n{\"password\":[\"x1\"]}\n{\"password\":\"cut";
        assert_eq!(hide_named_in_text(lines), "{\"a\":1}\n{\"password\":\"[hidden]\"}\n{\"password\":\"[hidden]\"}");
        assert_eq!(hide_named_in_text("log {bad {\"secret\":{\"n\":7}} end"), "log {bad {\"secret\":\"[hidden]\"} end");
    }

    #[test]
    fn json_under_a_name_that_is_not_part_of_what_can_be_read_is_hidden() {
        assert_eq!(hide_named_in_text("  1],\n  \"credentials\": {\n    \"user\": \"planted\"\n  },\n  \"n\": [1]\n}"), "  1],\n  \"credentials\": \"[hidden]\",\n  \"n\": [1]\n}");
        assert_eq!(hide_named_in_text("secrets: [\"planted\"] ok: [\"x\"]"), "secrets: \"[hidden]\" ok: [\"x\"]");
    }

    #[test]
    fn json_that_stops_at_any_point_does_not_show_what_a_name_hides() {
        let text = r#"x {"a": 1, "password": {"now": "plan\\u0074ed\"1", "n": [48151623, true]}, "argv": ["--token", "planted2"], "b": "c"}"#;
        for (cut, _) in text.char_indices() {
            let shown = hide_named_in_text(&text[..cut]);
            assert!(!shown.contains("pla") && !shown.contains("481"), "{shown}");
        }
    }

    #[test]
    fn a_bracket_that_opens_nothing_does_not_end_the_search() {
        for before in ["[ { log ", "{\"a\" [ ", "[[[ x ", "( { \"b\": tru x "] {
            let shown = hide_named_in_text(&format!("{before}\n{{\"password\": [\"planted\"]}}")).into_owned();
            assert!(!shown.contains("planted"), "{shown}");
        }
        // Deeper than the reader goes, and never closed.
        let shown = hide_named_in_text(&format!("{}{{\"password\": [\"planted\"]}}", "[ ".repeat(500))).into_owned();
        assert!(!shown.contains("planted"), "{shown}");
    }

    /// It runs on every partial update of a step, so no text may make it slow: ordinary logs are read once, a text of nothing but open
    /// brackets is given up on and not shown. What is read is counted, because a slow computer is not a slow rule.
    #[test]
    fn a_long_text_full_of_brackets_is_not_read_over_and_over() {
        let line = "[info] { \"a\": [1, 2], \"key\": \"x\" } f(x) { return a[0]; } [ {\"q\": 1 ] \n";
        let log = line.repeat((1 << 20) / line.len());
        for (what, text, whole) in [("log", log, true), ("open brackets", format!("{}token", "[ ".repeat(1 << 19)), false), ("open objects", format!("{}token", "{\"a\": [ ".repeat(1 << 17)), false)] {
            let mut vain = 0;
            let shown = hide_named_counting(&text, &mut vain);
            // The last try may go over the limit by one reading of the text.
            assert!(vain <= vain_most(text.len()) + text.len(), "{what}: {vain} bytes read for {}", text.len());
            assert_eq!(shown == text, whole, "{what}");
        }
    }

    #[test]
    fn a_header_and_its_value_in_a_flat_list() {
        assert_eq!(hide_named(&json!(["Accept", "x/y", "Cookie", "sid=planted", "X-Api-Key", "planted", "Host", "a.b"])), json!(["Accept", "x/y", "Cookie", HIDDEN, "X-Api-Key", HIDDEN, "Host", "a.b"]));
        let words = json!(["password", "token", "secret"]);
        assert_eq!(hide_named(&words), words, "a list of words is not a list of headers");
    }

    #[test]
    fn a_commit_under_its_name_is_shown() {
        let commit = "e6aaf19a4e234a30bf5b96c1d4e0a95e9b78d412";
        let ctx = MaskContext::with_home(std::path::Path::new("/w"), None);
        assert_eq!(mask_json(&json!({"commit": commit, "id": commit, "token": commit, "commit_token": commit}), &ctx), json!({"commit": commit, "id": HIDDEN, "token": HIDDEN, "commit_token": HIDDEN}));
    }

    #[test]
    fn json_without_a_space_in_it_is_judged_value_by_value_and_not_hidden_whole() {
        let ctx = MaskContext::with_home(std::path::Path::new("/w"), None);
        let list: Vec<u32> = (0..200).collect();
        let line = json!({"list": list, "price": 98.5, "token": "planted"}).to_string();
        let shown = mask_tool_text(&format!("before\n{line}\npassword: planted"), &ctx);
        assert_eq!(shown, format!("before\n{}\npassword: [hidden]", line.replace("planted", HIDDEN)));
        assert_eq!(mask_tool_text(&"x1".repeat(200), &ctx), HIDDEN, "a blob is still a blob");
    }

    #[test]
    fn two_keys_that_mask_to_the_same_words_both_stay() {
        let ctx = MaskContext::with_home(std::path::Path::new("/w"), None);
        let got = mask_json(&json!({"sk-proj-abcdefghijklmnop1": 1, "sk-proj-abcdefghijklmnop2": 2}), &ctx);
        assert_eq!(got, json!({"[hidden]": 1, "[hidden] (2)": 2}));
    }

    #[test]
    fn empty_yes_and_no_values_stay() {
        assert_eq!(hide_named(&json!({"password": "$HUNTER2", "secret": "$DB_PASS2", "token": "$TOKEN"})), json!({"password": HIDDEN, "secret": "$DB_PASS2", "token": "$TOKEN"}));
        let v = json!({"password": "", "token": null, "secret": true, "cookies": [], "credentials": {}});
        assert_eq!(hide_named(&v), v);
    }
}
