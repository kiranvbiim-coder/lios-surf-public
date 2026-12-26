//! What the window's tool views are given: a step's arguments and its result, whole and masked, the same live and in a reopened chat.
//!
//! `{ "args": … }` when a step starts, `{ "result": { "content": [{type, text}], "details": …, "isError": … } }` while it runs and when it ends; a
//! saved step has both. `argsCut` and `resultCut` name the texts that are not whole (JSON pointers), which may be looked at and not copied,
//! opened or undone from. Every text and every object key has been through the masker ([`mask_json`]), also fields nobody here knows. Pictures are
//! not in it (`images` carries them). The order matters: a text is first bounded where a line ends (a megabyte is judged, not more), then masked,
//! and only then cut to what is sent, so no cut can take a secret's name away from it.

use std::borrow::Cow;

use serde_json::{Map, Value, json};

use crate::{display_path::MaskContext, mask_value::mask_json};

/// The most of one text that is judged at all.
pub const JUDGED: usize = 1 << 20;
/// The most that is sent of one text, and of one payload.
const TEXT: usize = 64 << 10;
const PAYLOAD: usize = 256 << 10;
/// Texts are not shortened below this to make room; after that lists lose items.
const SMALLEST: usize = 1 << 10;
const DEPTH: usize = 12;
const ITEMS: usize = 2_000;

/// The arguments of a step.
pub fn args(args: &Value, ctx: &MaskContext) -> Value {
    let (args, cut) = shown(args, false, ctx);
    if cut.is_empty() { json!({ "args": args }) } else { json!({ "args": args, "argsCut": cut }) }
}

/// What a step gave back. `result` is the engine's `{content, details}` (a saved message has the same shape). `prints`: the text is what a
/// program printed, so of a long one the end matters more than the start. `diff` stands in for a change the engine sends none for (a new file).
pub fn result(result: &Value, is_error: bool, prints: bool, diff: Option<String>, ctx: &MaskContext) -> Value {
    let text = |item: &Value| item.get("text").and_then(Value::as_str).map(|t| json!({"type": "text", "text": t}));
    let content: Vec<Value> = match result.get("content") {
        Some(Value::Array(items)) => items.iter().filter_map(text).collect(),
        Some(Value::String(t)) => vec![json!({"type": "text", "text": t})],
        // Not the engine's shape: shown as it is.
        _ => match result {
            Value::Null => vec![],
            Value::String(t) => vec![json!({"type": "text", "text": t})],
            other => vec![json!({"type": "text", "text": other.to_string()})],
        },
    };
    let mut out = Map::new();
    out.insert("content".into(), content.into());
    let mut details = result.get("details").filter(|d| !d.is_null()).cloned();
    if let Some(diff) = diff {
        let map = details.get_or_insert_with(|| json!({}));
        if let Some(map) = map.as_object_mut() {
            map.entry("diff").or_insert(diff.into());
        }
    }
    if let Some(details) = details {
        out.insert("details".into(), details);
    }
    let (mut out, cut) = shown(&Value::Object(out), prints, ctx);
    out["isError"] = is_error.into();
    if cut.is_empty() { json!({ "result": out }) } else { json!({ "result": out, "resultCut": cut }) }
}

/// What a running step has given back so far. It comes again and again, so only what will be shown is judged: of a long text its start and its
/// end, without its unfinished last word.
pub fn running(partial: &Value, ctx: &MaskContext) -> Value {
    let mut partial = partial.clone();
    // Per text: the line that says what is left out, and how many lines are shown after it.
    let mut ends = Vec::new();
    for item in partial.get_mut("content").and_then(Value::as_array_mut).into_iter().flatten().filter(|item| item.get("text").is_some_and(Value::is_string)) {
        let text = item["text"].as_str().unwrap_or_default();
        let (text, end) = ends_only(finished_words(text));
        ends.push(end);
        item["text"] = text.into_owned().into();
    }
    let mut out = result(&partial, false, true, None, ctx);
    let shown = out.pointer_mut("/result/content").and_then(Value::as_array_mut).into_iter().flatten();
    for (item, end) in shown.zip(ends) {
        if let (Some(Value::String(text)), Some(end)) = (item.get_mut("text"), end) {
            *text = end.without_lead(text);
        }
    }
    out
}

/// How much is judged ahead of the end that is shown: a value can stand on another line than its name.
const LEAD: usize = 4 << 10;

struct End {
    left_out: String,
    lines: usize,
}

impl End {
    /// `text` (masked) without the lines that were only there to be judged.
    fn without_lead(&self, text: &str) -> String {
        let Some(at) = text.find(&self.left_out) else { return text.to_owned() };
        let (start, rest) = text.split_at(at + self.left_out.len());
        // Counted from the end: masking can join lines before it, and then more of the masked text is shown, never less.
        let skip = rest.split_inclusive('\n').count().saturating_sub(self.lines);
        let from: usize = rest.split_inclusive('\n').take(skip).map(str::len).sum();
        format!("{start}\n{}", &rest[from..])
    }
}

/// The start and the end of a text longer than is sent, cut before it is judged, with a [`LEAD`] before the end. All cuts are at line ends, and
/// what follows a cut does not begin inside a private key.
fn ends_only(text: &str) -> (Cow<'_, str>, Option<End>) {
    if text.len() <= TEXT {
        return (text.into(), None);
    }
    let line_after = |at: usize| text[at..].find('\n').map_or(text.len(), |n| at + n + 1);
    // Less than is sent, so that it is not cut a second time.
    let most = TEXT - LEAD - 1024;
    let head = text.floor_char_boundary(most / 4);
    let mut head = text[..head].rfind('\n').unwrap_or(0);
    // The start does not end inside a key either: an open key hides all that follows it.
    if let Some(begin) = open_key(&text[..head]) {
        head = begin;
    }
    let mut tail = line_after(text.ceil_char_boundary(text.len() - (most - most / 4)));
    let mut lead = line_after(text.ceil_char_boundary(tail.saturating_sub(LEAD).max(head))).min(tail);
    if let Some(begin) = open_key(&text[..lead]) {
        lead = text[begin..].find("-----END").map_or(text.len(), |end| line_after(begin + end));
        tail = tail.max(lead);
    }
    let end = End { left_out: more(&text[head..tail]), lines: text[tail..].split_inclusive('\n').count() };
    (format!("{}\n{}\n{}", &text[..head], end.left_out, &text[lead..]).into(), Some(end))
}

/// Where a private key begins that `text` does not end.
fn open_key(text: &str) -> Option<usize> {
    text.rfind("-----BEGIN").filter(|begin| !text[*begin..].contains("-----END"))
}

/// A text that is still arriving, without its unfinished last word: half a key is not yet known for one.
pub fn finished_words(text: &str) -> &str {
    let end = text.rfind(char::is_whitespace).map_or(0, |at| at + text[at..].chars().next().map_or(0, char::len_utf8));
    &text[..end]
}

/// The last few lines of what a program has printed so far, masked as a running step's output is: whole words only, judged with what stands before them.
/// `text` may itself begin at a cut: what stands before the end of a private key whose beginning is cut off is that key.
pub(crate) fn last_lines(text: &str, ctx: &MaskContext) -> Vec<String> {
    const FEW: usize = 6;
    let text = finished_words(text);
    let begin = text.find("-----BEGIN").unwrap_or(text.len());
    let text = text[..begin].rfind("-----END").map_or(text, |end| text[end..].find('\n').map_or("", |n| &text[end + n + 1..]));
    let masked = crate::mask_value::mask_tool_text(text, ctx);
    // A line that is written over again and again (a progress bar) is what stands there now.
    let lines: Vec<&str> = masked.lines().map(|l| l.trim_end().rsplit('\r').next().unwrap_or_default()).collect();
    let end = lines.iter().rposition(|l| !l.is_empty()).map_or(0, |at| at + 1);
    lines[end.saturating_sub(FEW)..end].iter().map(|l| (*l).to_owned()).collect()
}

/// `value` masked and small enough to send, and which of its texts were shortened (JSON pointers): those are for looking at only.
fn shown(value: &Value, prints: bool, ctx: &MaskContext) -> (Value, Vec<String>) {
    let mut value = mask_json(&bounded(value, 0), ctx);
    let mut cut = Vec::new();
    // Long texts give way first, so that a path, a command or a name beside them stays whole.
    let mut most = TEXT;
    loop {
        shorten_texts(&mut value, most, prints, &mut String::new(), &mut cut);
        if size(&value) <= PAYLOAD || most <= SMALLEST {
            break;
        }
        most /= 2;
    }
    let mut left = PAYLOAD;
    drop_items(&mut value, &mut left);
    cut.sort();
    cut.dedup();
    (value, cut)
}

/// `value` small enough to judge: no text over [`JUDGED`], no list over [`ITEMS`], nothing deeper than [`DEPTH`].
fn bounded(value: &Value, depth: usize) -> Value {
    match value {
        Value::Array(_) | Value::Object(_) if depth >= DEPTH => "…".into(),
        Value::String(text) if text.len() > JUDGED => {
            let end = text.floor_char_boundary(JUDGED);
            // At the end of a line; of a text that is one line, at the end of a word.
            let end = text[..end].rfind('\n').or_else(|| text[..end].rfind(char::is_whitespace)).unwrap_or(0);
            format!("{}\n{}", &text[..end], more(&text[end..])).into()
        }
        Value::Array(items) => {
            let mut out: Vec<Value> = items.iter().take(ITEMS).map(|v| bounded(v, depth + 1)).collect();
            if items.len() > ITEMS {
                out.push(format!("… {} more items", items.len() - ITEMS).into());
            }
            out.into()
        }
        Value::Object(map) => map.iter().map(|(k, v)| (k.clone(), bounded(v, depth + 1))).collect::<Map<_, _>>().into(),
        other => other.clone(),
    }
}

/// What a cut leaves out, in words.
fn more(rest: &str) -> String {
    match rest.trim_matches('\n').lines().count() {
        0 | 1 => format!("… {} more characters", rest.chars().count()),
        lines => format!("… {lines} more lines"),
    }
}

/// About how many bytes `value` is as JSON.
pub fn size(value: &Value) -> usize {
    match value {
        Value::String(text) => text.len() + 3,
        Value::Array(items) => 2 + items.iter().map(size).sum::<usize>(),
        Value::Object(map) => 2 + map.iter().map(|(k, v)| k.len() + 4 + size(v)).sum::<usize>(),
        _ => 8,
    }
}

/// Shortens every text over `most` bytes where it stands, and notes where. A text that is itself JSON (a Suite's answer) stays JSON: the texts
/// in it are shortened, not it.
fn shorten_texts(value: &mut Value, most: usize, prints: bool, at: &mut String, cut: &mut Vec<String>) {
    match value {
        Value::String(text) if text.len() > most => {
            let inner = if text.starts_with(['{', '[']) { serde_json::from_str::<Value>(text).ok() } else { None };
            let whole = inner.and_then(|mut inner| {
                shorten_texts(&mut inner, most / 8, prints, &mut String::new(), &mut Vec::new());
                Some(inner.to_string()).filter(|t| t.len() <= most)
            });
            *text = whole.unwrap_or_else(|| shorter(text, most, prints));
            cut.push(at.clone());
        }
        Value::Array(items) => {
            for (n, item) in items.iter_mut().enumerate() {
                let len = at.len();
                at.push_str(&format!("/{n}"));
                shorten_texts(item, most, prints, at, cut);
                at.truncate(len);
            }
        }
        Value::Object(map) => {
            for (key, item) in map.iter_mut() {
                let len = at.len();
                at.push('/');
                at.push_str(&key.replace('~', "~0").replace('/', "~1"));
                shorten_texts(item, most, prints, at, cut);
                at.truncate(len);
            }
        }
        _ => {}
    }
}

/// Data that is too much though its texts are short: lists lose their last items, and say how many.
fn drop_items(value: &mut Value, left: &mut usize) {
    match value {
        Value::Array(items) => {
            let count = items.len();
            for n in 0..count {
                if *left == 0 {
                    items.truncate(n);
                    items.push(format!("… {} more items", count - n).into());
                    return;
                }
                drop_items(&mut items[n], left);
            }
        }
        // What is short comes first: a long list must not cost the name beside it.
        Value::Object(map) => {
            let mut order: Vec<(usize, String)> = map.iter().map(|(k, v)| (size(v), k.clone())).collect();
            order.sort();
            for (_, key) in order {
                if *left == 0 {
                    map.remove(&key);
                    continue;
                }
                *left = left.saturating_sub(key.len() + 4);
                if let Some(item) = map.get_mut(&key) {
                    drop_items(item, left);
                }
            }
        }
        other => *left = left.saturating_sub(size(other)),
    }
}

/// `text` in about `most` bytes, cut where lines end. Of what a program printed: a little of its start, and its end.
fn shorter(text: &str, most: usize, prints: bool) -> String {
    // Where a line ends, unless that would leave out most of what there is room for (one very long line). The text is masked, so any cut is safe.
    let head = text.floor_char_boundary(if prints { most / 4 } else { most });
    let head = text[..head].rfind('\n').filter(|n| *n >= head / 2).unwrap_or(head);
    if !prints {
        return format!("{}\n{}", &text[..head], more(&text[head..]));
    }
    let tail = text.ceil_char_boundary(text.len() - (most - most / 4));
    let tail = text[tail..].find('\n').filter(|n| *n <= (text.len() - tail) / 2).map_or(tail, |n| tail + n + 1);
    format!("{}\n{}\n{}", &text[..head], more(&text[head..tail]), &text[tail..])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ctx() -> MaskContext {
        MaskContext::with_home(std::path::Path::new("/Users/zed_user/proj"), Some("/Users/zed_user"))
    }

    fn text_of(view: &Value) -> &str {
        view["result"]["content"][0]["text"].as_str().unwrap()
    }

    #[test]
    fn a_result_keeps_the_engines_shape_and_fields_without_its_pictures() {
        let raw = json!({"content": [{"type": "text", "text": "read /Users/zed_user/proj/a.rs"}, {"type": "image", "data": "iVBO", "mimeType": "image/png"}], "details": {"exitCode": 2, "async": {"state": "running", "jobId": "bg_1"}, "new": ["/Users/zed_user/x"]}});
        assert_eq!(
            result(&raw, true, false, None, &ctx()),
            json!({"result": {"content": [{"type": "text", "text": "read a.rs"}], "details": {"exitCode": 2, "async": {"state": "running", "jobId": "bg_1"}, "new": ["~/x"]}, "isError": true}})
        );
        assert_eq!(result(&json!({"content": []}), false, false, Some("+a".into()), &ctx()), json!({"result": {"content": [], "details": {"diff": "+a"}, "isError": false}}));
        assert_eq!(result(&json!({"content": [], "details": {"diff": "-b"}}), false, false, Some("+a".into()), &ctx())["result"]["details"]["diff"], "-b");
    }

    #[test]
    fn a_long_text_is_cut_where_a_line_ends_and_says_how_much_is_left_out() {
        let lines: String = (0..20_000).map(|n| format!("line {n}\n")).collect();
        let raw = json!({"content": [{"type": "text", "text": lines}]});
        let view = result(&raw, false, false, None, &ctx());
        let text = text_of(&view);
        let last: usize = text.lines().rev().nth(1).unwrap()[5..].parse().unwrap();
        assert!(text.len() <= TEXT + 40 && text.starts_with("line 0\n"));
        assert!(text.ends_with(&format!("\n… {} more lines", 19_999 - last)), "{}", &text[text.len() - 60..]);
        let printed = result(&raw, false, true, None, &ctx());
        let printed = text_of(&printed);
        assert!(printed.starts_with("line 0\n") && printed.ends_with("line 19999\n") && printed.contains(" more lines\nline "), "{}", &printed[printed.len() - 60..]);
    }

    #[test]
    fn a_payload_is_bounded_in_size_items_and_depth_and_the_rest_is_said() {
        let mut deep = json!("bottom");
        for _ in 0..30 {
            deep = json!([deep]);
        }
        let big: Vec<String> = (0..40).map(|_| "word ".repeat(4_000)).collect();
        let view = args(&json!({"deep": deep, "list": (0..5_000).collect::<Vec<_>>(), "zbig": big, "path": "a/b.rs"}), &ctx());
        let sent = view.to_string();
        assert!(sent.len() < PAYLOAD + PAYLOAD / 8, "{}", sent.len());
        assert!(!sent.contains("bottom") && sent.contains("… 3000 more items"));
        assert_eq!(view["args"]["path"], "a/b.rs");
        assert_eq!(view["args"]["zbig"].as_array().unwrap().len(), 40);
        assert_eq!(view["argsCut"][0], "/zbig/0");
        let many: Vec<String> = (0..1_900).map(|n| format!("{n} {}", "word ".repeat(150))).collect();
        let view = args(&json!({"a_many": many, "path": "a/b.rs"}), &ctx());
        assert!(view.to_string().len() < PAYLOAD + PAYLOAD / 8 && view["args"]["path"] == "a/b.rs");
        assert!(view["args"]["a_many"].as_array().unwrap().last().unwrap().as_str().unwrap().ends_with("more items"));
        assert_eq!(args(&Value::Null, &ctx()), json!({"args": null}));
    }

    #[test]
    fn a_written_file_of_any_size_keeps_its_path_and_says_whether_its_text_is_whole() {
        for (size, whole) in [(1_900, true), (2_100, true), (64 << 10, true), (70_000, false), (500_000, false)] {
            // Three bytes a letter, so every cut falls inside one, and no line ends to cut at.
            for unit in ["\u{0939} ", "x \u{1F600}\n"] {
                let content = unit.repeat(size / unit.len());
                let view = args(&json!({"content": content, "path": "/Users/zed_user/proj/src/long.txt"}), &ctx());
                assert_eq!(view["args"]["path"], "src/long.txt");
                assert_eq!(view["args"]["content"] == json!(content), whole, "{size} {unit:?}");
                assert_eq!(view.get("argsCut").is_none(), whole, "{size}");
                serde_json::from_str::<Value>(&view.to_string()).unwrap();
            }
        }
        let answer = json!({"price": 98.5, "notes": "n ".repeat(60_000)}).to_string();
        let view = result(&json!({"content": [{"type": "text", "text": answer}]}), false, false, None, &ctx());
        let inner: Value = serde_json::from_str(text_of(&view)).expect("an answer in JSON stays JSON");
        assert_eq!((&inner["price"], &view["resultCut"]), (&json!(98.5), &json!(["/content/0/text"])));
    }

    /// A secret whose name, or whose own middle, is where a cut falls.
    #[test]
    fn no_cut_shows_a_secret() {
        for (at, shifts, after) in [(TEXT / 4, vec![4, 14, 31], 25_000), (TEXT, vec![9, 31], 100), (JUDGED, vec![9], 100)] {
            for shift in shifts {
                let filler = "w ".repeat((at - shift) / 2);
                for secret in ["password: plantedvalue1", "{\"password\": {\"a\": \"plantedvalue1\"}}", "ghp_plantedvalue1abcdefghijklmnopqrstu", "-----BEGIN PRIVATE KEY-----\nplantedvalue1\nplantedvalue1\n-----END PRIVATE KEY-----"] {
                    let raw = json!({"content": [{"type": "text", "text": format!("{filler}{secret} end {}", "z ".repeat(after))}]});
                    let view = if at == TEXT / 4 { result(&raw, false, true, None, &ctx()) } else { result(&raw, false, false, None, &ctx()) };
                    assert!(!view.to_string().contains("planted"), "cut at {at}, {shift} before it: {secret}");
                    let live = running(&raw, &ctx()).to_string();
                    assert!(at == JUDGED || !live.contains("planted"), "live, cut at {at}, {shift} before it: {secret}");
                }
            }
        }
    }

    #[test]
    fn one_very_long_line_is_not_lost_behind_a_short_first_one() {
        let long = "word ".repeat(20_000);
        for (text, prints) in [(format!("title\n{long}"), false), (format!("title\n{long}\nlast"), true)] {
            let view = result(&json!({"content": [{"type": "text", "text": text}]}), false, prints, None, &ctx());
            let shown = text_of(&view);
            assert!(shown.len() > TEXT * 3 / 4 && shown.starts_with("title\nword word"), "{} of {}", shown.len(), text.len());
            assert!(!prints || shown.ends_with("word \nlast"));
        }
    }

    /// A key whose middle the end of a running step's text would begin in: what is left of it does not look like a key any more.
    #[test]
    fn the_end_of_a_running_steps_text_does_not_begin_inside_a_private_key() {
        let lines = "planted-line\n".repeat(6_000);
        for text in [format!("start\n-----BEGIN PRIVATE KEY-----\n{lines}-----END PRIVATE KEY-----\nafter\n"), format!("start\n-----BEGIN PRIVATE KEY-----\n{lines}")] {
            let live = running(&json!({"content": [{"type": "text", "text": text}]}), &ctx());
            assert!(!live.to_string().contains("planted"), "{}", text_of(&live).chars().take(200).collect::<String>());
            assert_eq!(text_of(&live).ends_with("after\n"), text.ends_with("after\n"));
        }
    }

    /// A value on another line than its name, where the end that is shown begins between the two.
    #[test]
    fn the_end_of_a_running_steps_text_knows_the_names_on_the_lines_before_it() {
        let shapes = ["password:\n  planted-1\n", "<clientSecret>\n  planted-1\n</clientSecret>\n", "  \"credentials\": {\n    \"user\": \"planted-1\",\n    \"n\": [\n      \"planted-2\"\n    ]\n  },\n", "key: '\napi_key =\n planted-1\n"];
        for shape in shapes {
            // The shape is moved over the place where the end begins, line by line.
            for shift in 0..=shape.lines().count() {
                let after = "a line of text\n".repeat((TEXT - LEAD - 1024) * 3 / 4 / 15 - shift);
                let text = format!("{}{shape}{after}", "a line of text\n".repeat(2_000));
                let live = running(&json!({"content": [{"type": "text", "text": text}]}), &ctx());
                let shown = text_of(&live);
                assert!(!shown.contains("planted"), "{shape:?}, {shift}");
                assert!(shown.starts_with("a line") && shown.ends_with("text\n") && shown.contains(" more lines\n") && shown.len() < TEXT, "{shape:?}, {shift}");
            }
        }
        let text = (0..20_000).map(|n| format!("line {n}\n")).collect::<String>();
        let live = running(&json!({"content": [{"type": "text", "text": text}]}), &ctx());
        let mut lines = text_of(&live).lines().skip_while(|l| l.starts_with("line"));
        let left_out: usize = lines.next().unwrap().split(' ').nth(1).unwrap().parse().unwrap();
        let first: usize = lines.next().unwrap()[5..].parse().unwrap();
        let before = text_of(&live).lines().take_while(|l| l.starts_with("line")).count();
        assert_eq!(before + left_out, first, "nothing is missing and nothing is shown twice");
    }

    /// Prints the cost (run it in a release build); it does not judge it.
    #[test]
    #[ignore = "a measurement"]
    fn cost() {
        for (what, line) in [("a build log", "   Compiling serde v1.0.228 (/Users/zed_user/x/y) 12:30:45 ok\n"), ("JSON lines", "{\"name\": \"a\", \"n\": 12, \"token_count\": 5, \"path\": \"/Users/zed_user/x\"}\n")] {
            let raw = json!({"content": [{"type": "text", "text": line.repeat((1 << 20) / line.len())}]});
            let time = |f: &dyn Fn() -> Value| (0..5).map(|_| { let at = std::time::Instant::now(); f(); at.elapsed() }).min().unwrap();
            eprintln!("COST {what}, 1 MB: ended {:?}, running {:?}", time(&|| result(&raw, false, true, None, &ctx())), time(&|| running(&raw, &ctx())));
        }
    }

    #[test]
    fn a_text_still_arriving_waits_for_the_end_of_its_last_word() {
        let part = |t: &str| running(&json!({"content": [{"type": "text", "text": t}], "details": {"n": 1}}), &ctx())["result"].take();
        assert_eq!(part("a key ghp_pla"), json!({"content": [{"type": "text", "text": "a key "}], "details": {"n": 1}, "isError": false}));
        assert_eq!(part("done\n")["content"][0]["text"], "done\n");
        assert_eq!(part("one")["content"][0]["text"], "");
    }
}
