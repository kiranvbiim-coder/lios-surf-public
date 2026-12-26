//! What the engine says in its own words besides the answer and the steps, drawn as omp draws it and masked like everything else:
//! retries and model switches (`auto_retry_*`, `retry_fallback_*`), compaction (`auto_compaction_*`, `manual_compaction_*`), the extension UI
//! requests that are not dialogs (`notify`, `setStatus`, `setWidget`, `setTitle`, `set_editor_text`) and side questions (`btw_delta`, `btw_record`).
//!
//! Wording is omp's own (`modes/controllers/event-controller.ts`, `session/compaction/labels.ts`, `ui/transcript/messages/notices.tsx`): what is
//! going on now is one row that goes away when it is over (`Retrying (1/3)` with its countdown, `Compacting…`, `Waiting for review by …`), what
//! happened is a line (`Fallback: a -> b`, `Compacted` with its summary, `Rule applied: name`). What omp draws nothing for is not drawn.

use std::collections::HashMap;

use omp_rpc::ExtensionUiRequest as X;
use serde_json::Value;

use crate::{
    display_path::MaskContext,
    mask_stream::{StreamMasker, mask_text},
    ui_event::{Advice, BtwTurnView, BtwView, UiEvent, shorten},
};

const LINE: usize = 400;
const SUMMARY: usize = 6000;
const WIDGET_LINES: usize = 40;
const BTW_ANSWER: usize = 12_000;

fn note(tone: &str, source: &str, text: String, detail: Option<String>) -> UiEvent {
    UiEvent::Note { tone: tone.to_owned(), source: source.to_owned(), text, detail, replaces: false }
}

fn one_line(text: &str, ctx: &MaskContext) -> String {
    let masked = mask_text(text, ctx);
    shorten(masked.lines().next().unwrap_or("").trim(), LINE)
}

/// omp's own list of named things in a line: one is "advisor X", several are "3 advisors: a, b, c +1" (three names at most).
fn named(items: &[String], word: &str) -> Option<String> {
    match items {
        [] => None,
        [one] => Some(format!("{word} {one}")),
        many => {
            let shown = many.iter().take(3).cloned().collect::<Vec<_>>().join(", ");
            let more = if many.len() > 3 { format!(" +{}", many.len() - 3) } else { String::new() };
            Some(format!("{} {word}s: {shown}{more}", many.len()))
        }
    }
}

/// What a message of the engine's `custom` kind says in words: a string, or the text parts of a list.
fn custom_text(message: &Value) -> Option<String> {
    match message.get("content")? {
        Value::String(s) => Some(s.clone()),
        Value::Array(parts) => Some(parts.iter().filter_map(|p| p.get("text").and_then(Value::as_str)).collect::<Vec<_>>().join("\n")),
        _ => None,
    }
}

/// The notes of an AI that reads along, from the message in which they were put into the chat. Without its list the message's own words are the one note.
pub(crate) fn advice(message: &Value, ctx: &MaskContext) -> Option<Vec<Advice>> {
    let is = |key: &str, what: &str| message.get(key).and_then(Value::as_str) == Some(what);
    if !is("role", "custom") || !is("customType", "advisor") || message.get("display").and_then(Value::as_bool) == Some(false) {
        return None;
    }
    let words = |text: &str| Some(shorten(&mask_text(text, ctx), SUMMARY)).filter(|t| !t.trim().is_empty());
    let mut notes: Vec<Advice> = message.pointer("/details/notes").and_then(Value::as_array).into_iter().flatten().filter_map(|n| {
        let severity = n.get("severity").and_then(Value::as_str).filter(|s| ["nit", "concern", "blocker"].contains(s)).map(str::to_owned);
        Some(Advice { text: words(n.get("note")?.as_str()?)?, severity, advisor: n.get("advisor").and_then(Value::as_str).map(|a| one_line(a, ctx)).filter(|a| !a.is_empty()) })
    }).collect();
    if notes.is_empty() {
        notes.extend(custom_text(message).and_then(|t| words(&t)).map(|text| Advice { text, severity: None, advisor: None }));
    }
    (!notes.is_empty()).then_some(notes)
}

/// The names found for peers' addresses, so that each is asked for once.
pub(crate) type Names = std::collections::HashMap<String, Option<(String, Option<String>)>>;

/// An `irc:incoming` message whose sender is another chat: its name, its number and its words.
pub(crate) fn from_another_chat(message: &Value, ctx: &MaskContext, names: &mut Names) -> Option<(String, Option<String>, String)> {
    if message.get("customType").and_then(Value::as_str) != Some("irc:incoming") || message.get("display").and_then(Value::as_bool) == Some(false) {
        return None;
    }
    let details = message.get("details")?;
    let address = details.get("from")?.as_str()?;
    let (from, chat) = names.entry(address.to_owned()).or_insert_with(|| crate::group::peer(address)).clone()?;
    let text = details.get("message").and_then(Value::as_str).map(str::to_owned).or_else(|| custom_text(message))?;
    Some((one_line(&from, ctx), chat, mask_text(&text, ctx)))
}

/// A peer agent's message (`irc_message`). omp's card is headed `IRC <- from` (incoming), `IRC from -> to` (relayed) or `Pool name -> to`, with the body under it.
fn irc_note(message: &Value, ctx: &MaskContext) -> Option<UiEvent> {
    if message.get("display").and_then(Value::as_bool) == Some(false) {
        return None;
    }
    let details = message.get("details").filter(|d| d.is_object());
    let field = |key: &str| details.and_then(|d| d.get(key)).and_then(Value::as_str).map(|s| one_line(s, ctx)).filter(|s| !s.is_empty()).unwrap_or_else(|| "?".to_owned());
    let head = match message.get("customType").and_then(Value::as_str) {
        Some("irc:incoming") => format!("IRC \u{2190} {}", field("from")),
        Some("irc:relay") => format!("IRC {} \u{2192} {}", field("from"), field("to")),
        Some("irc:workpool") => format!("Pool {} \u{2192} {}", field("pool"), field("to")),
        _ => "IRC".to_owned(),
    };
    // A message of another chat of this app is shown as that chat's, by its name.
    if let Some((from, from_chat, text)) = from_another_chat(message, ctx, &mut Names::new()) {
        return Some(UiEvent::PeerMessage { from, from_chat, text });
    }
    let body = ["message", "body"]
        .iter()
        .find_map(|k| details.and_then(|d| d.get(*k)).and_then(Value::as_str).map(str::to_owned))
        .or_else(|| custom_text(message))
        .map(|b| shorten(&mask_text(&b, ctx), SUMMARY))
        .filter(|b| !b.trim().is_empty());
    Some(note("info", "irc", head, body))
}

/// The engine's reminder to finish the todo list, with the list it sent.
fn todo_reminder_note(value: &Value, ctx: &MaskContext) -> Option<UiEvent> {
    let todos = value.get("todos")?.as_array()?;
    let int = |key: &str| value.get(key).and_then(Value::as_i64).unwrap_or(1);
    let list: Vec<String> = todos.iter().map(|t| format!("\u{2610} {}", one_line(t.get("content").and_then(Value::as_str).unwrap_or(""), ctx))).collect();
    let text = format!("{} incomplete {} - reminder {}/{}", todos.len(), if todos.len() == 1 { "todo" } else { "todos" }, int("attempt"), int("maxAttempts"));
    Some(note("warning", "todo", text, (!list.is_empty()).then(|| list.join("\n"))))
}

/// omp's names for the ways to make room: waiting, running, done.
fn compaction_label(method: Option<&str>) -> [&'static str; 3] {
    match method {
        Some("remote") => ["Server compaction", "Server compacting", "Server compacted"],
        Some("snapcompact") => ["Snapcompact", "Snapcompacting", "Snapcompacted"],
        Some("handoff") => ["Handoff", "Handing off", "Handed off"],
        Some("soft") => ["Soft compaction", "Soft compacting", "Soft compacted"],
        Some("spotlight") => ["Spotlight", "Spotlighting", "Spotlit"],
        Some("shake") => ["Shake", "Shaking", "Shaken"],
        Some("smolscan") => ["Smolscan", "Smolscanning", "Smolscanned"],
        _ => ["Compaction", "Compacting", "Compacted"],
    }
}

/// The outcome of making room as one line, with the summary behind it when it has one. `asked` is the way the person or the engine named.
fn compaction_end(value: &Value, asked: Option<&str>, manual: bool, ctx: &MaskContext) -> Option<UiEvent> {
    let flag = |k: &str| value.get(k).and_then(Value::as_bool).unwrap_or(false);
    let error = value.get("errorMessage").and_then(Value::as_str).map(|e| one_line(e, ctx)).filter(|e| !e.is_empty());
    let result = value.get("result").filter(|r| !r.is_null());
    let method = result.and_then(|r| r.pointer("/details/method")).and_then(Value::as_str).or(asked);
    let [pending, _, done] = compaction_label(method);
    let say = |tone: &str, text: String| Some(note(tone, "compaction", text, None));
    if flag("aborted") {
        return say(if manual { "error" } else { "info" }, format!("{pending} cancelled"));
    }
    if flag("skipped") {
        // By itself the engine says nothing of it; a person who asked is told why.
        return if manual { say("warning", error.unwrap_or_else(|| "Nothing to compact".to_owned())) } else { None };
    }
    match (result, error) {
        (_, Some(error)) if manual => say("error", format!("{pending} failed: {error}")),
        (_, Some(error)) => say("warning", error),
        (Some(result), None) => {
            let summary = result.get("summary").and_then(Value::as_str).or_else(|| result.get("shortSummary").and_then(Value::as_str));
            Some(note("info", "compaction", done.to_owned(), summary.map(|s| shorten(&mask_text(s, ctx), SUMMARY)).filter(|s| !s.trim().is_empty())))
        }
        (None, None) if manual || matches!(method, Some("shake" | "spotlight" | "handoff")) => say("info", done.to_owned()),
        (None, None) => say("warning", format!("{pending} failed; continuing without maintenance")),
    }
}

/// `provider/model:high` without how much it thinks.
fn plain_model(selector: &str) -> &str {
    match selector.rsplit_once(':') {
        Some((model, "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "auto")) => model,
        _ => selector,
    }
}

/// "is at its limit", with until when if the provider's own words carry it (as `@<milliseconds since 1970>`; the window says the time of day).
fn limit_words(reason: &str) -> String {
    let lower = reason.to_lowercase();
    let wait = ["retry-after-ms", "retry-after"].iter().find_map(|name| {
        let rest = lower.split_once(name)?.1.trim_start_matches([' ', '=', ':', '"']);
        let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
        let n: u64 = digits.parse().ok()?;
        n.checked_mul(if name.ends_with("ms") { 1 } else { 1000 }).filter(|ms| (1..=60 * 86_400_000).contains(ms))
    });
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
    wait.map_or_else(|| "is at its limit".to_owned(), |ms| format!("is at its limit until @{}", now + ms))
}

/// What is going on now; `None` when it is over.
fn working(key: &str, text: Option<String>) -> UiEvent {
    UiEvent::Working { key: key.to_owned(), text, reason: None, wait_ms: None }
}

/// The engine's own lifecycle notifications as rows and lines.
#[derive(Default)]
pub(crate) struct Lifecycle {
    /// How the person asked to make room (its end does not say).
    asked: Option<String>,
    /// The rules of the last line, while nothing has come after it: omp adds later ones to it.
    rules: Vec<Value>,
    /// The account behind the last answer of each provider, by the engine's number.
    accounts: HashMap<String, i64>,
    /// The model a fallback left, until an answer comes from it again.
    left: Option<String>,
}

impl Lifecycle {
    /// Something else was drawn: the next rules get a line of their own.
    pub fn moved_on(&mut self) {
        self.rules.clear();
    }

    /// `limit` names whose usage limit it was, when the failure behind a retry was one.
    pub fn project(&mut self, kind: &str, value: &Value, limit: Option<String>, ctx: &MaskContext) -> Vec<UiEvent> {
        let str_of = |k: &str| value.get(k).and_then(Value::as_str);
        let int_of = |k: &str| value.get(k).and_then(Value::as_i64);
        let one: Option<UiEvent> = match kind {
            "auto_retry_start" => Some(UiEvent::Working {
                key: "retry".into(),
                text: Some(format!("Retrying ({}/{})", int_of("attempt").unwrap_or(1), int_of("maxAttempts").unwrap_or(1))),
                reason: limit.or_else(|| str_of("errorMessage").map(str::to_owned)).map(|r| one_line(&r, ctx)).filter(|r| !r.is_empty()),
                wait_ms: value.get("delayMs").and_then(Value::as_f64).filter(|ms| *ms > 0.0).map(|ms| ms.round() as u64),
            }),
            // Why it failed is the turn's own error line (turn_end.rs); that it worked needs no words.
            "auto_retry_end" => Some(working("retry", None)),
            // The model changes under the person's feet. The window puts the models' names for their ids and the time of day for `@<ms>`; it also reads the name beside the message box again.
            "retry_fallback_applied" => str_of("from").zip(str_of("to")).map(|(from, to)| {
                self.left.get_or_insert_with(|| from.to_owned());
                let what = if limit.is_some() { limit_words(str_of("reason").unwrap_or_default()) } else { "can't answer now".to_owned() };
                let why = str_of("reason").map(|r| one_line(r, ctx)).filter(|r| !r.is_empty());
                note("info", "model", format!("{} {what}. {} goes on.", one_line(plain_model(from), ctx), one_line(plain_model(to), ctx)), why)
            }),
            "auto_compaction_start" => {
                let because = match str_of("reason") {
                    Some("overflow") => "Context overflow detected, ",
                    Some("incomplete") => "Response incomplete, ",
                    Some("idle") => "Idle: ",
                    _ => "",
                };
                Some(working("compaction", Some(format!("{because}{}\u{2026}", compaction_label(str_of("action"))[1]))))
            }
            "manual_compaction_start" => {
                self.asked = str_of("mode").map(str::to_owned);
                Some(working("compaction", Some(format!("{}\u{2026}", compaction_label(self.asked.as_deref())[1]))))
            }
            "auto_compaction_end" => return [Some(working("compaction", None)), compaction_end(value, str_of("action"), false, ctx)].into_iter().flatten().collect(),
            "manual_compaction_end" => {
                let asked = self.asked.take();
                return [Some(working("compaction", None)), compaction_end(value, asked.as_deref(), true, ctx)].into_iter().flatten().collect();
            }
            // omp's working line while the main loop waits for advisors; its end puts the previous working line back.
            "advisor_catchup_start" => {
                let names: Vec<String> = value.get("advisors").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(|n| one_line(n, ctx)).collect()).unwrap_or_default();
                Some(working("advisor", Some(named(&names, "advisor").map_or_else(|| "Waiting for advisor review".to_owned(), |n| format!("Waiting for review by {n}")))))
            }
            "advisor_catchup_end" => Some(working("advisor", None)),
            "ttsr_triggered" => self.rules(value.get("rules").and_then(Value::as_array), ctx),
            "todo_reminder" => todo_reminder_note(value, ctx),
            "irc_message" => value.get("message").and_then(|m| irc_note(m, ctx)),
            "message_end" if let Some(notes) = value.get("message").and_then(|m| advice(m, ctx)) => return vec![UiEvent::Advice { notes }],
            "message_start" | "message_end" => return self.answered_by(value.get("message"), ctx),
            _ => None,
        };
        one.into_iter().collect()
    }

    /// The engine goes on with another account, or returns to the model a fallback left, without a notification of its own: only the answer
    /// names them. Both are said, never which account (the number means nothing to a person and the name is for the Account window).
    fn answered_by(&mut self, message: Option<&Value>, ctx: &MaskContext) -> Vec<UiEvent> {
        let mut out = Vec::new();
        let Some(message) = message.filter(|m| m.get("role").and_then(Value::as_str) == Some("assistant")) else { return out };
        let Some(provider) = message.get("provider").and_then(Value::as_str) else { return out };
        if let Some(model) = message.get("model").and_then(Value::as_str) {
            let now = format!("{provider}/{model}");
            // The first one may be named with a thinking level behind it (`provider/model:high`).
            if self.left.as_deref().is_some_and(|left| left.strip_prefix(&now).is_some_and(|rest| rest.is_empty() || rest.starts_with(':'))) {
                self.left = None;
                out.push(note("info", "model", format!("{} answers again.", one_line(&now, ctx)), None));
            }
        }
        if let Some(account) = message.get("credentialId").and_then(Value::as_i64) {
            if self.accounts.insert(provider.to_owned(), account).is_some_and(|before| before != account) {
                let name = crate::signin::plain_name(provider, &crate::turn_end::capitalised(provider));
                let why = "This happens when the account before it is at its limit or was refused, when it has less left, or when you chose another one.";
                out.push(note("info", "account", format!("Went on with another of your {name} accounts"), Some(why.to_owned())));
            }
        }
        out
    }

    /// Rules the engine injected after the stream matched them, one line for all that follow each other.
    fn rules(&mut self, added: Option<&Vec<Value>>, ctx: &MaskContext) -> Option<UiEvent> {
        let name = |rule: &Value| rule.get("name").and_then(Value::as_str).unwrap_or_default().to_owned();
        let more = !self.rules.is_empty();
        for rule in added? {
            if !name(rule).is_empty() && !self.rules.iter().any(|known| name(known) == name(rule)) {
                self.rules.push(rule.clone());
            }
        }
        let names: Vec<String> = self.rules.iter().map(|r| one_line(&name(r), ctx)).collect();
        let text = match &names[..] {
            [] => return None,
            [one] => format!("Rule applied: {one}"),
            many => format!("{} rules applied: {}", many.len(), many.join(", ")),
        };
        let body: Vec<String> = self
            .rules
            .iter()
            .zip(&names)
            .filter_map(|(rule, name)| {
                let says = ["description", "content"].iter().find_map(|k| rule.get(*k).and_then(Value::as_str).map(str::trim).filter(|t| !t.is_empty()))?;
                let says = mask_text(says, ctx);
                Some(if names.len() == 1 { says } else { format!("{name}: {says}") })
            })
            .collect();
        let detail = (!body.is_empty()).then(|| shorten(&body.join("\n"), SUMMARY));
        Some(UiEvent::Note { tone: "warning".into(), source: "rule".into(), text, detail, replaces: more })
    }
}

/// A UI request that is not a dialog, as a window event.
pub(crate) fn ui_request_event(request: &X, ctx: &MaskContext) -> Option<UiEvent> {
    Some(match request {
        X::Notify(n) => UiEvent::Progress { message: shorten(&mask_text(&n.message, ctx), SUMMARY), level: n.notify_type.map(|t| t.as_str().to_owned()) },
        X::SetStatus(s) if s.status_key == crate::tool_gate::RUNNING => {
            let jobs: Vec<serde_json::Value> = serde_json::from_str(s.status_text.as_deref().unwrap_or("[]")).ok()?;
            UiEvent::Running {
                commands: jobs.iter().filter_map(|j| Some(crate::ui_event::RunningCommand { id: j["id"].as_str()?.to_owned(), command: shorten(&mask_text(j["command"].as_str()?, ctx), LINE) })).collect(),
            }
        }
        X::SetStatus(s) if s.status_key == crate::tool_gate::LAST_LINES => {
            let said: serde_json::Value = serde_json::from_str(s.status_text.as_deref()?).ok()?;
            UiEvent::RunningLines { id: said["id"].as_str()?.to_owned(), lines: crate::tool_view::last_lines(said["text"].as_str()?, ctx).iter().map(|l| shorten(l, LINE)).collect() }
        }
        // For the host's log alone: what is sent first is large, and what makes it so (list-budget.js).
        X::SetStatus(s) if s.status_key == "lios:first-size" => {
            crate::dialog_audit::large_first(s.status_text.as_deref().unwrap_or_default());
            return None;
        }
        X::SetStatus(s) => UiEvent::Status { key: s.status_key.clone(), text: s.status_text.as_deref().map(|t| shorten(&mask_text(t, ctx), LINE)).filter(|t| !t.is_empty()) },
        X::SetWidget(w) => UiEvent::Widget {
            key: w.widget_key.clone(),
            lines: w.widget_lines.as_ref().map(|lines| lines.iter().take(WIDGET_LINES).map(|l| shorten(&mask_text(l, ctx), LINE)).collect()),
            placement: w.widget_placement.map_or("aboveEditor", |p| p.as_str()).to_owned(),
        },
        X::SetTitle(t) => UiEvent::Title { text: shorten(&mask_text(&t.title, ctx), LINE) },
        X::SetEditorText(t) => UiEvent::EditorText { text: shorten(&mask_text(&t.text, ctx), SUMMARY) },
        _ => return None,
    })
}

fn turn_view(question: &Value, answer: &Value, status: &Value, error: &Value, ctx: &MaskContext) -> BtwTurnView {
    BtwTurnView {
        question: shorten(&mask_text(question.as_str().unwrap_or(""), ctx), LINE * 4),
        answer: shorten(&mask_text(answer.as_str().unwrap_or(""), ctx), BTW_ANSWER),
        status: status.as_str().unwrap_or("complete").to_owned(),
        error: error.as_str().map(|e| one_line(e, ctx)),
    }
}

/// Side questions: one masker per running answer, so a secret cut over two deltas stays hidden.
#[derive(Default)]
pub(crate) struct Btw {
    streams: HashMap<String, StreamMasker>,
}

impl Btw {
    pub(crate) fn project(&mut self, kind: &str, value: &Value, ctx: &MaskContext) -> Option<UiEvent> {
        match kind {
            "btw_delta" => {
                let id = value.get("recordId")?.as_str()?.to_owned();
                let masker = self.streams.entry(id.clone()).or_insert_with(|| StreamMasker::new(ctx.clone()));
                let text = masker.push(value.get("delta")?.as_str()?);
                (!text.is_empty()).then_some(UiEvent::BtwDelta { record_id: id, text })
            }
            "btw_record" => {
                let record = value.get("record")?;
                let id = record.get("id")?.as_str()?.to_owned();
                // The snapshot holds the whole answer (masked as a whole below), so the deltas' held-back tail is dropped.
                self.streams.remove(&id);
                let turn = |r: &Value| turn_view(r.get("question").unwrap_or(&Value::Null), r.get("answer").unwrap_or(&Value::Null), r.get("status").unwrap_or(&Value::Null), r.get("error").unwrap_or(&Value::Null), ctx);
                let first = turn(record);
                let follow_ups = record.get("followUps").and_then(Value::as_array).map(|a| a.iter().map(turn).collect()).unwrap_or_default();
                Some(UiEvent::Btw { record: BtwView { id, first, follow_ups, inject: value.get("inject").and_then(Value::as_str).map(|i| shorten(&mask_text(i, ctx), LINE * 4)) } })
            }
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use serde_json::json;

    use super::*;

    fn ctx() -> MaskContext {
        MaskContext::with_home(Path::new("/Users/zed_user/proj"), Some("/Users/zed_user"))
    }

    fn text_of(e: &UiEvent) -> String {
        match e {
            UiEvent::Note { text, .. } => text.clone(),
            other => panic!("{other:?}"),
        }
    }

    /// The last lines of a command as the hook hands them over.
    fn last_lines(text: &str) -> Vec<String> {
        let said = json!({"type": "extension_ui_request", "id": "1", "method": "setStatus", "statusKey": crate::tool_gate::LAST_LINES, "statusText": json!({"id": "bg_1", "text": text}).to_string()});
        match ui_request_event(&serde_json::from_value(said).unwrap(), &ctx()) {
            Some(UiEvent::RunningLines { id, lines }) if id == "bg_1" => lines,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn the_last_lines_of_a_command_are_few_and_masked() {
        assert_eq!(last_lines("1\n2\n3\n4\n5\n6\n7\n8\n\n"), ["3", "4", "5", "6", "7", "8"]);
        assert_eq!(last_lines(""), [""; 0]);
        let key = format!("ghp_{}", "aB3dE6gH9jK2mN5pQ8rS1tU4vW7xY0zA1bC2");
        let shown = last_lines(&format!("pushing to /Users/zed_user/proj/a.txt\ntoken {key}\npassword: planted\nsending {key}"));
        assert!(shown[0].contains("a.txt") && shown.len() == 4, "{shown:?}");
        let all = shown.join("\n");
        assert!(!all.contains("ghp_") && !all.contains("planted") && !all.contains("zed_user") && all.contains("[hidden]"), "{all}");
        // A key that has only half arrived is not known for one yet.
        assert_eq!(last_lines(&format!("sending {}", &key[..12])), ["sending"]);
        // The name stands above the few lines, the value in them.
        assert!(!last_lines("-----BEGIN PRIVATE KEY-----\nplanted1\nplanted2\nplanted3\nplanted4\nplanted5\nplanted6\nplanted7\nplanted8\n").join("").contains("planted"));
        // The beginning of a key was cut off.
        assert_eq!(last_lines("planted1\nplanted2\n-----END PRIVATE KEY-----\nsaved\n"), ["saved"]);
        // A progress bar is what stands there now.
        assert_eq!(last_lines("10 %\r50 %\r90 %\r\n"), ["90 %"]);
    }

    /// What `kind` comes out as in a fresh chat.
    fn after(kind: &str, frame: Value) -> Vec<UiEvent> {
        Lifecycle::default().project(kind, &frame, None, &ctx())
    }

    /// The one line of an event that draws one.
    fn line(kind: &str, frame: Value) -> UiEvent {
        let mut out = after(kind, frame);
        assert!(out.len() == 1, "{kind}: {out:?}");
        out.remove(0)
    }

    /// `(row's words, line)` after an event of making room.
    fn room(kind: &str, frame: Value) -> (Option<String>, Option<String>) {
        let mut out = after(kind, frame).into_iter();
        let Some(UiEvent::Working { key, text, .. }) = out.next() else { panic!("{kind}") };
        assert_eq!(key, "compaction");
        (text, out.next().map(|e| text_of(&e)))
    }

    #[test]
    fn a_retry_is_a_row_that_goes_away_and_a_model_switch_a_line() {
        let frame = json!({"attempt": 1, "maxAttempts": 3, "delayMs": 2000.5, "errorMessage": "503 overloaded sk-proj-abcdefghijklmnopqrstuvwxyz012345\nsecond line"});
        match line("auto_retry_start", frame.clone()) {
            UiEvent::Working { key, text, reason, wait_ms } => {
                assert_eq!((key.as_str(), text.as_deref(), reason.as_deref(), wait_ms), ("retry", Some("Retrying (1/3)"), Some("503 overloaded [hidden]"), Some(2001)));
            }
            other => panic!("{other:?}"),
        }
        let limited = Lifecycle::default().project("auto_retry_start", &frame, Some("Openai account usage limit reached".into()), &ctx());
        assert!(matches!(&limited[..], [UiEvent::Working { reason: Some(r), .. }] if r == "Openai account usage limit reached"), "{limited:?}");
        for end in [json!({"success": false, "attempt": 3, "finalError": "gave up"}), json!({"success": true, "attempt": 2})] {
            assert!(matches!(line("auto_retry_end", end), UiEvent::Working { text: None, .. }), "the turn's error line says why");
        }
        let switched = line("retry_fallback_applied", json!({"from": "a/one", "to": "a/two", "role": "default", "reason": "rate limit"}));
        assert_eq!(text_of(&switched), "a/one can't answer now. a/two goes on.");
        assert!(matches!(&switched, UiEvent::Note { source, tone, detail: Some(why), .. } if source == "model" && tone == "info" && why == "rate limit"));
        let limited = |reason: &str| text_of(&Lifecycle::default().project("retry_fallback_applied", &json!({"from": "a/one:high", "to": "b/two", "reason": reason}), Some("limit".into()), &ctx())[0]);
        assert_eq!(limited("Request failed: usage limit"), "a/one is at its limit. b/two goes on.");
        let timed = limited("Request failed: usage limit retry-after-ms=60000");
        let at: u128 = timed.split_once('@').unwrap().1.split_once('.').unwrap().0.parse().unwrap();
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis();
        assert!(at > now + 50_000 && at <= now + 60_000, "{timed}");
    }

    fn answer(provider: &str, model: &str, account: Option<i64>) -> Value {
        json!({"message": {"role": "assistant", "provider": provider, "model": model, "credentialId": account}})
    }

    fn lines(notes: &mut Lifecycle, kind: &str, frame: &Value) -> Vec<String> {
        notes.project(kind, frame, None, &ctx()).iter().map(text_of).collect()
    }

    /// The engine changes the account without saying so; the number on the answer is all there is.
    #[test]
    fn another_account_of_the_same_provider_is_said_once_and_never_by_number() {
        let mut notes = Lifecycle::default();
        assert!(lines(&mut notes, "message_start", &answer("anthropic", "a", None)).is_empty(), "no number yet");
        assert!(lines(&mut notes, "message_end", &answer("anthropic", "a", Some(41))).is_empty(), "the first account is no change");
        assert!(lines(&mut notes, "message_end", &answer("openai-codex", "b", Some(7))).is_empty(), "another provider is another model's business");
        let said = notes.project("message_end", &answer("anthropic", "a", Some(42)), None, &ctx());
        assert_eq!(said.iter().map(text_of).collect::<Vec<_>>(), ["Went on with another of your Claude accounts"]);
        assert!(!format!("{said:?}").contains("42"));
        assert!(lines(&mut notes, "message_end", &answer("anthropic", "a", Some(42))).is_empty(), "said once");
        assert!(lines(&mut notes, "message_end", &json!({"message": {"role": "user", "provider": "anthropic", "credentialId": 43}})).is_empty());
    }

    #[test]
    fn the_return_to_the_first_model_is_said_once() {
        let mut notes = Lifecycle::default();
        assert!(lines(&mut notes, "message_end", &answer("a", "one", None)).is_empty());
        lines(&mut notes, "retry_fallback_applied", &json!({"from": "a/one:high", "to": "b/two", "role": "default"}));
        lines(&mut notes, "retry_fallback_applied", &json!({"from": "b/two", "to": "c/three", "role": "default"}));
        assert!(lines(&mut notes, "message_end", &answer("c", "three", None)).is_empty());
        assert!(lines(&mut notes, "message_end", &answer("a", "one-more", None)).is_empty(), "a longer name is another model");
        assert_eq!(lines(&mut notes, "message_end", &answer("a", "one", None)), ["a/one answers again."]);
        assert!(lines(&mut notes, "message_end", &answer("a", "one", None)).is_empty());
    }

    #[test]
    fn what_omp_draws_nothing_for_is_not_drawn() {
        for kind in ["turn_start", "goal_updated", "todo_auto_clear", "cache_warming_start", "cache_warming_end", "advisor_cost_changed", "advisor_yielded", "thinking_level_changed", "retry_fallback_succeeded"] {
            let out = after(kind, json!({"attempt": 1, "model": "m", "outcome": "error", "todos": [], "usage": {"cost": {"total": 1.0}}}));
            assert!(out.is_empty(), "{kind}: {out:?}");
        }
    }

    #[test]
    fn making_room_is_a_row_while_it_runs() {
        let start = |frame| room("auto_compaction_start", frame).0.unwrap();
        assert_eq!(start(json!({"reason": "threshold", "action": "context-full"})), "Compacting\u{2026}");
        assert_eq!(start(json!({"reason": "overflow", "action": "context-full"})), "Context overflow detected, Compacting\u{2026}");
        assert_eq!(start(json!({"reason": "incomplete", "action": "handoff"})), "Response incomplete, Handing off\u{2026}");
        assert_eq!(start(json!({"reason": "idle", "action": "shake"})), "Idle: Shaking\u{2026}");
        assert_eq!(room("manual_compaction_start", json!({})), (Some("Compacting\u{2026}".into()), None), "the person asked for it and must see it");
    }

    #[test]
    fn making_room_says_how_it_ended_and_keeps_its_summary_for_a_click() {
        let end = |frame| room("manual_compaction_end", frame);
        let done = after("manual_compaction_end", json!({"aborted": false, "result": {"summary": "We talked about /Users/zed_user/secretplan.", "tokensBefore": 12345, "firstKeptEntryId": "e1"}}));
        assert_eq!(text_of(&done[1]), "Compacted");
        let summary = detail_of(&done[1]).unwrap();
        assert!(!summary.contains("zed_user") && summary.contains("We talked about"), "{summary}");
        assert_eq!(end(json!({"aborted": true})), (None, Some("Compaction cancelled".into())));
        assert_eq!(end(json!({"aborted": false, "skipped": true, "errorMessage": "Nothing to compact (session too small)"})).1.unwrap(), "Nothing to compact (session too small)");
        assert_eq!(end(json!({"aborted": false, "errorMessage": "boom"})).1.unwrap(), "Compaction failed: boom");
        let auto = |frame| {
            let (row, line) = room("auto_compaction_end", frame);
            assert_eq!(row, None);
            line
        };
        let result = json!({"summary": "s", "tokensBefore": 900, "firstKeptEntryId": "e"});
        assert_eq!(auto(json!({"aborted": false, "willRetry": true, "action": "context-full", "result": result})).unwrap(), "Compacted");
        assert_eq!(auto(json!({"aborted": false, "action": "context-full", "result": {"summary": "s", "details": {"method": "remote"}}})).unwrap(), "Server compacted");
        assert_eq!(auto(json!({"aborted": false, "skipped": true, "errorMessage": "session too small", "action": "context-full"})), None);
        assert_eq!(auto(json!({"aborted": false, "errorMessage": "boom", "action": "context-full"})).unwrap(), "boom");
        assert_eq!(auto(json!({"aborted": true, "action": "handoff"})).unwrap(), "Handoff cancelled");
        assert_eq!(auto(json!({"aborted": false, "action": "shake"})).unwrap(), "Shaken");
        assert_eq!(auto(json!({"aborted": false, "action": "context-full"})).unwrap(), "Compaction failed; continuing without maintenance");
        let mut asked = Lifecycle::default();
        asked.project("manual_compaction_start", &json!({"mode": "snapcompact"}), None, &ctx());
        assert_eq!(text_of(&asked.project("manual_compaction_end", &json!({"aborted": true}), None, &ctx())[1]), "Snapcompact cancelled");
    }

    fn detail_of(e: &UiEvent) -> Option<String> {
        match e {
            UiEvent::Note { detail, .. } => detail.clone(),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn rules_the_engine_injected_are_one_line_while_nothing_comes_between_them() {
        let mut notes = Lifecycle::default();
        let mut on = |rules: Value| notes.project("ttsr_triggered", &json!({"rules": rules}), None, &ctx());
        let one = on(json!([{"name": "no-todo-markers", "path": "/Users/zed_user/proj/.omp/rules/a.md", "content": "Do not leave TODO markers. sk-proj-abcdefghijklmnopqrstuvwxyz012345"}])).remove(0);
        assert_eq!(text_of(&one), "Rule applied: no-todo-markers");
        assert!(matches!(&one, UiEvent::Note { replaces: false, .. }));
        let d = detail_of(&one).unwrap();
        assert!(d.starts_with("Do not leave TODO markers.") && !d.contains("sk-proj") && !d.contains("zed_user"), "{d}");
        let two = on(json!([{"name": "no-todo-markers", "content": "x"}, {"name": "b", "description": "second", "content": "long"}])).remove(0);
        assert_eq!(text_of(&two), "2 rules applied: no-todo-markers, b");
        assert!(matches!(&two, UiEvent::Note { replaces: true, .. }) && detail_of(&two).unwrap().ends_with("\nb: second"));
        notes.moved_on();
        let later = notes.project("ttsr_triggered", &json!({"rules": [{"name": "c", "content": "x"}]}), None, &ctx()).remove(0);
        assert!(text_of(&later) == "Rule applied: c" && matches!(&later, UiEvent::Note { replaces: false, .. }));
    }

    #[test]
    fn a_todo_reminder_counts_the_list_it_was_sent_and_the_reminders() {
        let one = line("todo_reminder", json!({"attempt": 1, "maxAttempts": 3, "todos": [{"content": "write the new file", "status": "in_progress"}]}));
        assert_eq!(text_of(&one), "1 incomplete todo - reminder 1/3");
        let two = line("todo_reminder", json!({"attempt": 2, "maxAttempts": 3, "todos": [{"content": "a", "status": "pending"}, {"content": "b", "status": "pending"}]}));
        assert_eq!((text_of(&two).as_str(), detail_of(&two).unwrap().as_str()), ("2 incomplete todos - reminder 2/3", "\u{2610} a\n\u{2610} b"));
    }

    #[test]
    fn what_an_advisor_told_the_ai_is_shown_live_and_in_a_reopened_chat() {
        let message = json!({"role": "custom", "customType": "advisor", "display": true, "content": "<advice>all</advice>", "details": {"notes": [
            {"note": "The total leaves out March.", "severity": "blocker", "advisor": "figures", "turn": 2}, {"note": "Say the date.", "severity": "odd"}, {"note": " "}]}});
        let want = [
            Advice { text: "The total leaves out March.".into(), severity: Some("blocker".into()), advisor: Some("figures".into()) },
            Advice { text: "Say the date.".into(), severity: None, advisor: None },
        ];
        let UiEvent::Advice { notes } = line("message_end", json!({"message": message})) else { panic!() };
        assert_eq!(notes, want);
        assert!(after("message_start", json!({"message": message})).is_empty(), "said once");
        let shown = crate::engine::history_from(&[message], &ctx());
        assert_eq!((shown[0].role.as_str(), &shown[0].view), ("advice", &Some(json!({"notes": want}))));
        assert!(matches!(line("message_end", json!({"message": {"role": "custom", "customType": "advisor", "content": "Look again."}})), UiEvent::Advice { notes } if notes[0].text == "Look again."));
        assert!(after("message_end", json!({"message": {"role": "custom", "customType": "advisor", "display": false, "content": "x"}})).is_empty());
        assert!(after("message_end", json!({"message": {"role": "custom", "customType": "other", "content": "x"}})).is_empty());
    }

    #[test]
    fn waiting_for_advisors_is_a_row_that_goes_away() {
        let row = |kind: &str, frame| match line(kind, frame) {
            UiEvent::Working { key, text, .. } if key == "advisor" => text,
            other => panic!("{other:?}"),
        };
        assert_eq!(row("advisor_catchup_start", json!({"advisors": []})).unwrap(), "Waiting for advisor review");
        assert_eq!(row("advisor_catchup_start", json!({"advisors": ["security"]})).unwrap(), "Waiting for review by advisor security");
        assert_eq!(row("advisor_catchup_start", json!({"advisors": ["a", "b", "c", "d"]})).unwrap(), "Waiting for review by 4 advisors: a, b, c +1");
        assert_eq!(row("advisor_catchup_end", json!({})), None);
    }

    #[test]
    fn a_peer_agents_message_is_omps_irc_card_masked() {
        let incoming = line("irc_message", json!({"message": {"role": "custom", "customType": "irc:incoming", "display": true, "content": "x", "details": {"from": "0-Helper", "message": "found it in /Users/zed_user/proj/a.rs"}}}));
        assert_eq!(text_of(&incoming), "IRC \u{2190} 0-Helper");
        assert_eq!(detail_of(&incoming).unwrap(), "found it in a.rs");
        let relay = line("irc_message", json!({"message": {"role": "custom", "customType": "irc:relay", "display": true, "content": "[IRC] hi", "details": {"from": "a", "to": "b", "body": "hi"}}}));
        assert_eq!(text_of(&relay), "IRC a \u{2192} b");
        assert!(after("irc_message", json!({"message": {"customType": "irc:incoming", "display": false, "details": {"from": "a"}}})).is_empty(), "a hidden message stays hidden");
    }

    #[test]
    fn a_secret_cut_over_two_side_answer_deltas_is_hidden() {
        let c = ctx();
        let mut btw = Btw::default();
        let mut shown = String::new();
        for piece in ["the key is sk-proj-abcdefghijkl", "mnopqrstuvwxyz012345 and more "] {
            if let Some(UiEvent::BtwDelta { text, .. }) = btw.project("btw_delta", &json!({"recordId": "r1", "delta": piece}), &c) {
                shown.push_str(&text);
            }
        }
        assert!(!shown.contains("sk-proj") && !shown.contains("mnopqr"), "{shown}");
    }
}
