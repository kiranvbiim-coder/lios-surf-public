//! What LiOS-Surf and the team program may say to each other: pipe.json, built in. The Bun side asks the same of the same file (src/app/pipe-fits.ts).

use std::{collections::{BTreeMap, HashMap}, sync::LazyLock};

use serde::Deserialize;
use serde_json::{Value, value::RawValue};

#[derive(Deserialize)]
pub struct Message {
    fields: BTreeMap<String, String>,
}
#[derive(Deserialize)]
pub struct Pipe {
    pub version: u32,
    pub longest_line: usize,
    pub to_helper: BTreeMap<String, Message>,
    pub to_pi: BTreeMap<String, Message>,
    calls: Vec<String>,
}
pub static PIPE: LazyLock<Pipe> = LazyLock::new(|| serde_json::from_str(include_str!("../pipe.json")).expect("pipe.json is built in"));

/// The first letter of a value tells its kind; keys need not be read for it.
fn is(kind: &str, first: u8) -> bool {
    match kind {
        "text" => first == b'"',
        "number" => first == b'-' || first.is_ascii_digit(),
        "bool" => matches!(first, b't' | b'f'),
        "list" => first == b'[',
        "keys" | "keys of teams" => first == b'{',
        _ => kind == "any",
    }
}
/// What is wrong with it: only names out of the file and of fields, never what stands in them.
fn look<'a>(known: &BTreeMap<String, Message>, t: &str, call: Option<&str>, there: impl Fn(&str) -> Option<u8>, names: impl Iterator<Item = &'a str>) -> Result<(), String> {
    let Some(message) = known.get(t) else { return Err("a message nobody knows".into()) };
    for (field, kind) in &message.fields {
        let name = field.strip_suffix('?');
        match there(name.unwrap_or(field)) {
            Some(first) if !is(kind, first) => return Err(format!("{t}: {field} is of another kind")),
            None if name.is_none() => return Err(format!("{t}: {field} is missing")),
            _ => {}
        }
    }
    for name in names {
        if name != "t" && !message.fields.contains_key(name) && !message.fields.contains_key(&format!("{name}?")) {
            return Err(format!("{t}: a field nobody knows"));
        }
    }
    if t == "do" && !call.is_some_and(|c| PIPE.calls.iter().any(|known| known == c)) { Err("do: a call nobody knows".into()) } else { Ok(()) }
}
pub fn misfit(known: &BTreeMap<String, Message>, m: &Value) -> Result<(), String> {
    let Some(all) = m.as_object() else { return Err("not a message".into()) };
    let first = |v: &Value| match v { Value::Null => b'n', Value::Bool(_) => b't', Value::Number(_) => b'0', Value::String(_) => b'"', Value::Array(_) => b'[', Value::Object(_) => b'{' };
    look(known, m["t"].as_str().unwrap_or_default(), m["call"].as_str(), |f| all.get(f).map(first), all.keys().map(String::as_str))
}
/// The same for a line whose values are not taken apart.
pub fn misfit_raw(known: &BTreeMap<String, Message>, m: &HashMap<String, &RawValue>) -> Result<(), String> {
    let t: String = m.get("t").and_then(|v| serde_json::from_str(v.get()).ok()).unwrap_or_default();
    look(known, &t, None, |f| m.get(f).and_then(|v| v.get().bytes().next()), m.keys().map(String::as_str))
}
