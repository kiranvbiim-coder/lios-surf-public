//! Turns engine notifications into window events, with everything the person sees masked first (design note L).
//!
//! * The model's reasoning goes through one [`StreamMasker`] per message before an event is made; it is finished when the
//!   message ends and flushed (as a placeholder, never a half word) after a silence. Reasoning is always shown (masked); the
//!   events are not made at all only when a verified signed policy switches thinking off for a company.
//! * The model's answer goes through its own [`StreamMasker`] the same way (a key it repeats is `[hidden]` however the stream is cut);
//!   it is finished at the end of its block or message, and unlike reasoning it is never given a placeholder after a silence: a
//!   word cut in two by the stream waits for its other half.
//! * Every step is shown in full, as the engine reports it, masked: the tool name, the real command, paths relative to the workspace (home as `~`), secrets hidden, and a capped preview of the result.
//! * What the audit trail needs (`audit_args`, `audit_output`) travels with the event but is never serialised to the window.

use std::{collections::HashMap, path::Path, time::{Duration, Instant}};

use omp_rpc::RpcNotification;
use serde_json::Value;

use crate::{
    answer_source::RunWatch,
    chat_policy::ChatControls,
    display_path::MaskContext,
    mask_stream::{StreamMasker, mask_text},
    mask_value::mask_json,
    ui_event::{OUTPUT_SHORT, UiEvent, prints_progress, project_raw, shorten_ends},
};

/// What the chat says in place of a frame nobody here can read.
pub(crate) const UNREADABLE: &str = "The AI sent something this window cannot show.";
/// Lines of a new file its change shows.
const NEW_FILE_LINES: usize = 200;

fn paths_in(args: &Value) -> Vec<String> {
    let mut paths = Vec::new();
    for key in ["path", "file_path", "filePath", "file", "paths", "files", "dir", "directory", "cwd"] {
        match args.get(key) {
            Some(Value::String(p)) => paths.push(p.clone()),
            Some(Value::Array(items)) => paths.extend(items.iter().filter_map(|i| i.as_str().map(str::to_owned))),
            _ => {}
        }
    }
    paths
}

/// The path and the text of a file-writing call.
pub(crate) fn written_file(name: &str, args: &Value) -> Option<(Option<String>, String)> {
    if name != "write" {
        return None;
    }
    let content = ["content", "text", "file_text"].iter().find_map(|k| args.get(*k).and_then(Value::as_str))?;
    Some((paths_in(args).into_iter().next(), content.to_owned()))
}

/// A file the AI wrote, as an all-added change (the engine sends no diff for a write).
pub(crate) fn new_file_diff(path: Option<&str>, content: &str) -> String {
    let content = crate::mask_value::hide_named_in_text(&content[..content.floor_char_boundary(crate::tool_view::JUDGED)]);
    let lines = content.lines().count();
    let mut out = format!("@@ new file{} @@\n", path.map(|p| format!(" {p}")).unwrap_or_default());
    out.push_str(&content.lines().take(NEW_FILE_LINES).map(|l| format!("+{l}")).collect::<Vec<_>>().join("\n"));
    if lines > NEW_FILE_LINES {
        out.push_str(&format!("\n… ({} more lines)", lines - NEW_FILE_LINES));
    }
    out
}

/// The call's arguments while the model is still writing them: the value being written (the last key in `raw`, the arguments as they
/// arrived) is cut back to its last whole word, so a half-written secret or path never shows. When the order of the keys cannot be
/// told, every string value is cut back.
fn hold_back_tail(args: &mut Value, raw: &str) {
    let Value::Object(map) = args else { return };
    let last = last_key(raw).filter(|k| map.contains_key(k));
    for (key, value) in map.iter_mut() {
        if last.as_ref().is_none_or(|l| l == key) {
            cut_back(value);
        }
    }
}

/// The last key of the outermost object in `raw`, JSON that may stop anywhere: a value or an inner key of the same name is none.
fn last_key(raw: &str) -> Option<String> {
    let (mut depth, mut from, mut escaped) = (0, None, false);
    let (mut text, mut last) = (None, None);
    for (i, c) in raw.char_indices() {
        if let Some(start) = from {
            match c {
                _ if escaped => escaped = false,
                '\\' => escaped = true,
                '"' => (text, from) = (Some(&raw[start..=i]), None),
                _ => {}
            }
            continue;
        }
        match c {
            '"' => from = Some(i),
            '{' | '[' => depth += 1,
            '}' | ']' => depth -= 1,
            ':' if depth == 1 => last = text,
            _ => {}
        }
    }
    serde_json::from_str(last?).ok()
}

/// `{"value": "…"}` whose name the model has not written yet: it may still turn out to be a secret's, so it waits.
fn hold_back_unnamed(value: &mut Value) {
    match value {
        Value::Object(map) => {
            if !["name", "key", "header", "field", "param", "parameter", "variable", "env"].iter().any(|k| map.contains_key(*k)) {
                map.remove("value");
            }
            // A name with nothing after it yet may itself be half a secret.
            map.retain(|_, value| !value.is_null());
            map.values_mut().for_each(hold_back_unnamed);
        }
        Value::Array(items) => items.iter_mut().for_each(hold_back_unnamed),
        _ => {}
    }
}

fn cut_back(value: &mut Value) {
    match value {
        Value::Object(map) => map.values_mut().for_each(cut_back),
        Value::Array(items) => items.iter_mut().for_each(cut_back),
        Value::String(text) => {
            let keep = text.rfind(char::is_whitespace).unwrap_or(0);
            text.truncate(keep);
        }
        _ => {}
    }
}

/// Arguments as text for the live preview: `key: value` lines, a multi-line value (a file's content) laid out as it will be,
/// masked.
fn draft_text(args: &Value, ctx: &MaskContext) -> Option<String> {
    let masked = mask_json(args, ctx);
    let text = match &masked {
        Value::Object(map) => {
            let mut out = String::new();
            // A step's intent (`i`) is about the call, not a part of it; omp never lists it (ui/tools/args.ts 12).
            for (key, value) in map.iter().filter(|(key, _)| *key != "i") {
                match value {
                    Value::String(s) if s.contains('\n') => out.push_str(&format!("{key}:\n{s}\n")),
                    Value::String(s) => out.push_str(&format!("{key}: {s}\n")),
                    other => out.push_str(&format!("{key}: {other}\n")),
                }
            }
            out
        }
        Value::Null => String::new(),
        other => other.to_string(),
    };
    let text = text.trim_end();
    (!text.is_empty()).then(|| text.to_owned())
}

/// Of a long call its start and, more of it, its end: that is where the model writes. The window draws the last 2,048 letters of it (`StepView.tsx`).
fn preview(text: Option<String>) -> Option<String> {
    text.map(|text| shorten_ends(&text, OUTPUT_SHORT))
}

/// How long the next preview of a call waits, from the end of the last one. Each one reads the whole call, so a long call is read less often, but it does not stand still for more
/// than three seconds; only where a reading itself takes long (`took`) it waits longer: at most a fifth of the time goes into reading, or the chat would never catch up with it.
fn preview_pause(written: usize, took: Duration) -> Duration {
    let least = if written > OUTPUT_SHORT { 300 } else { 100 };
    Duration::from_millis((100 + written as u64 / 256).clamp(least, 3_000)).max(took * 4)
}

/// Notifications that end the model's reasoning for a message.
fn ends_reasoning(kind: &str, value: &Value) -> bool {
    match kind {
        "message_end" | "turn_end" | "agent_end" | "tool_execution_start" | "prompt_result" | "session_settled" => true,
        "message_update" => matches!(value.pointer("/assistantMessageEvent/type").and_then(Value::as_str), Some("text_delta" | "toolcall_start" | "image_end")),
        _ => false,
    }
}

/// Whether this notification ends the block of answer text being written: the message ends, a tool starts, or reasoning begins.
fn ends_answer(kind: &str, value: &Value) -> bool {
    match kind {
        "message_end" | "turn_end" | "agent_end" | "tool_execution_start" | "prompt_result" | "session_settled" => true,
        "message_update" => matches!(value.pointer("/assistantMessageEvent/type").and_then(Value::as_str), Some("thinking_delta" | "toolcall_start" | "image_end")),
        _ => false,
    }
}

/// A tool call the model is writing.
struct Draft {
    id: String,
    name: String,
    /// Its arguments as they arrived, JSON that stops somewhere.
    raw: String,
    /// The last preview, when the call was last read, and how long that took.
    sent: Option<String>,
    at: Instant,
    took: Duration,
}

pub struct Projector {
    ctx: MaskContext,
    controls: ChatControls,
    thinking: Option<(Option<String>, StreamMasker)>,
    /// The answer being written (one masker per message block).
    answer: Option<(Option<String>, StreamMasker)>,
    /// Side questions: a masker per running answer.
    btw: crate::engine_notes::Btw,
    notes: crate::engine_notes::Lifecycle,
    /// What the run has said and whether a Finance Suite tool finished it without error (the footer, see `answer_source`).
    run: RunWatch,
    /// How much of each tool call being written has been sent, and when (the live preview is not sent on every fragment).
    /// The calls being written, by their place in the message.
    drafts: HashMap<u64, Draft>,
    /// The time of a replayed log, instead of now: how much is shown must not depend on how fast it is replayed.
    clock: Option<Instant>,
    /// What each running file write was given (the engine sends no diff for a write; the end of the step shows the new file).
    writes: HashMap<String, (Option<String>, String)>,
    /// The turn's error and what it took.
    turn: crate::turn_end::TurnEnd,
    /// Whether the engine has listed its slash commands (it does at the start; the window reads them itself then).
    commands_listed: bool,
    undrawn: crate::event_places::Undrawn,
    /// The sentences about what could not be shown that were said in this turn: each is said once, the log counts them all.
    said: Vec<String>,
    /// Whether a tool name belongs to a Suite that provides a `finance.*` capability.
    is_finance_tool: Box<dyn Fn(&str) -> bool + Send>,
}

impl Projector {
    pub fn new(project_root: &Path, controls: ChatControls) -> Self {
        Self { ctx: MaskContext::new(project_root), controls, thinking: None, answer: None, btw: Default::default(), notes: Default::default(), run: RunWatch::default(), drafts: HashMap::new(), clock: None, writes: HashMap::new(), turn: Default::default(), commands_listed: false, undrawn: Default::default(), said: Vec::new(), is_finance_tool: Box::new(|_| false) }
    }

    /// How to tell a Finance Suite tool from any other (asked when a tool call ends well). Without it no tool counts as Finance.
    pub fn with_finance_tools(mut self, is_finance_tool: impl Fn(&str) -> bool + Send + 'static) -> Self {
        self.is_finance_tool = Box::new(is_finance_tool);
        self
    }

    /// Whether some reasoning text is being held back (so the caller should call [`Self::flush_silence`] after a quiet moment).
    pub fn has_pending(&self) -> bool {
        self.thinking.as_ref().is_some_and(|(_, m)| m.has_pending())
    }

    /// The stream has been quiet (about 400 ms): shows a placeholder for any held fragment of reasoning.
    pub fn flush_silence(&mut self) -> Option<UiEvent> {
        let (id, masker) = self.thinking.as_mut()?;
        let text = masker.flush_undecided();
        (!text.is_empty()).then(|| UiEvent::ThinkingDelta { message_id: id.clone(), text })
    }

    /// The engine has ended: whatever answer text and reasoning is still held.
    pub fn finish(&mut self) -> Vec<UiEvent> {
        self.log_undrawn();
        self.finish_answer().into_iter().chain(self.finish_thinking()).collect()
    }

    fn finish_answer(&mut self) -> Option<UiEvent> {
        let (id, mut masker) = self.answer.take()?;
        let text = masker.finish();
        (!text.is_empty()).then_some(UiEvent::AssistantDelta { message_id: id, text })
    }

    /// One piece of the answer, masked; the end of a word that is still arriving is held back.
    fn answer_delta(&mut self, id: Option<String>, delta: &str) -> Vec<UiEvent> {
        let mut out = Vec::new();
        if self.answer.as_ref().is_some_and(|(current, _)| *current != id) {
            out.extend(self.finish_answer());
        }
        let (_, masker) = self.answer.get_or_insert_with(|| (id.clone(), StreamMasker::new(self.ctx.clone())));
        let text = masker.push(delta);
        if !text.is_empty() {
            out.push(UiEvent::AssistantDelta { message_id: id, text });
        }
        out
    }

    fn finish_thinking(&mut self) -> Option<UiEvent> {
        let (id, mut masker) = self.thinking.take()?;
        let text = masker.finish();
        (!text.is_empty()).then_some(UiEvent::ThinkingDelta { message_id: id, text })
    }

    /// What came and was not drawn, to the app's log.
    fn log_undrawn(&mut self) {
        if let Some(line) = self.undrawn.line() {
            crate::dialog_audit::write(line);
        }
    }

    /// This sentence as a notice, or nothing when the turn has it already.
    fn once(&mut self, message: &str) -> Option<UiEvent> {
        if self.said.iter().any(|said| said == message) {
            return None;
        }
        self.said.push(message.to_owned());
        Some(UiEvent::Notice { message: message.to_owned() })
    }

    /// From now on it is `time`.
    pub fn set_clock(&mut self, time: Instant) {
        self.clock = Some(time);
    }

    /// The window events for one engine notification.
    pub fn project(&mut self, notification: &RpcNotification) -> Vec<UiEvent> {
        // The list is nearly a megabyte and none of it is used here.
        if matches!(notification, RpcNotification::AvailableCommandsUpdate(_)) {
            return if std::mem::replace(&mut self.commands_listed, true) { vec![UiEvent::CommandsChanged] } else { Vec::new() };
        }
        let Ok(value) = serde_json::to_value(notification) else { return Vec::new() };
        let kind = value.get("type").and_then(Value::as_str).unwrap_or_default().to_owned();
        self.undrawn.observe(&value);
        if kind == "session_settled" {
            self.log_undrawn();
        }
        let out = self.project_value(notification, &kind, value);
        if !out.is_empty() && kind != "ttsr_triggered" {
            self.notes.moved_on();
        }
        out
    }

    fn project_value(&mut self, notification: &RpcNotification, kind: &str, value: Value) -> Vec<UiEvent> {
        let mut out = Vec::new();

        let thinking_delta = (kind == "message_update" && value.pointer("/assistantMessageEvent/type").and_then(Value::as_str) == Some("thinking_delta"))
            .then(|| value.pointer("/assistantMessageEvent/delta").and_then(Value::as_str))
            .flatten();
        if let Some(delta) = thinking_delta {
            if !self.controls.show_thinking() {
                self.thinking = None;
                return out;
            }
            let id = value.get("messageId").and_then(Value::as_str).map(str::to_owned);
            out.extend(self.finish_answer());
            if self.thinking.as_ref().is_some_and(|(current, _)| *current != id) {
                out.extend(self.finish_thinking());
            }
            let (_, masker) = self.thinking.get_or_insert_with(|| (id.clone(), StreamMasker::new(self.ctx.clone())));
            let text = masker.push(delta);
            if !text.is_empty() {
                out.push(UiEvent::ThinkingDelta { message_id: id, text });
            }
            return out;
        }
        if ends_reasoning(kind, &value) {
            out.extend(self.finish_thinking());
        }
        if ends_answer(kind, &value) {
            out.extend(self.finish_answer());
        }
        match kind {
            "message_update" => out.extend(self.draft(&value)),
            "message_end" | "agent_end" => self.drafts.clear(),
            "prompt_result" | "session_settled" => self.said.clear(),
            _ => {}
        }
        self.run.observe(&value, &*self.is_finance_tool);
        if kind == "agent_end" && value.get("isTerminal").and_then(Value::as_bool) != Some(false) {
            out.extend(self.run.finish().map(|text| UiEvent::AnswerFooter { text }));
        }
        if let Some(event) = self.turn.observe(kind, &value) {
            out.extend(self.mask(event, &value));
        }
        match project_raw(notification) {
            Some(UiEvent::AssistantDelta { message_id, text }) => out.extend(self.answer_delta(message_id, &text)),
            Some(UiEvent::Notice { message }) => out.extend(self.once(&message)),
            Some(event) => out.extend(self.mask(event, &value)),
            None => {}
        }
        // Retries, model switches, compaction and side questions, in the engine's own words (engine_notes.rs).
        out.extend(self.notes.project(kind, &value, self.turn.limit(), &self.ctx));
        out.extend(self.btw.project(kind, &value, &self.ctx));
        out
    }

    /// A frame the wire types could not decode, as the window event it still is: a turn's result in a shape this host does not know still ends the
    /// turn in plain words, and a retry the schema cannot hold (its delay is a fraction) is still a retry. Anything else is counted by its name for the app's
    /// log; what was wrong with it (`_why`) can quote the frame, so it goes nowhere.
    pub fn undecodable(&mut self, raw: &Value, _why: &str) -> Vec<UiEvent> {
        self.undrawn.observe(raw);
        match crate::ui_event::prompt_result_from_raw(raw) {
            Some(UiEvent::PromptResult { id, status, settled, error }) => {
                self.said.clear();
                let error = self.turn.words(error).filter(|_| status == "error").map(|e| mask_text(&e, &self.ctx));
                vec![UiEvent::PromptResult { id, status, settled, error }]
            }
            _ => {
                let kind = raw.get("type").and_then(Value::as_str).unwrap_or_default();
                let known = self.notes.project(kind, raw, self.turn.limit(), &self.ctx);
                if known.is_empty() {
                    self.undrawn.unread(kind);
                    self.once(UNREADABLE).into_iter().collect()
                } else {
                    known
                }
            }
        }
    }

    /// The live preview of a tool call the model is writing: the arguments so far, masked, at most about ten times a second. The engine sends each
    /// piece once (`toolcall_start` names the call, `toolcall_delta` brings the next piece of its JSON, `toolcall_end` the whole call), so the pieces
    /// are kept here. While a call is open its last value is held back: a half-written key must not show.
    fn draft(&mut self, value: &Value) -> Option<UiEvent> {
        let event = value.get("assistantMessageEvent")?;
        let ty = event.get("type").and_then(Value::as_str)?;
        if !matches!(ty, "toolcall_start" | "toolcall_delta" | "toolcall_end") {
            return None;
        }
        let index = event.get("contentIndex").and_then(Value::as_u64)?;
        let named = |call: &Value| Some((call.get("id")?.as_str()?.to_owned(), call.get("name").and_then(Value::as_str).unwrap_or_default().to_owned()));
        let now = self.clock.unwrap_or_else(Instant::now);
        match ty {
            "toolcall_start" => {
                // Saved streams of an engine asked for whole messages have the call there.
                let call = event.get("block").or_else(|| event.pointer(&format!("/partial/content/{index}")))?;
                let (id, name) = named(call)?;
                // What it already brings is shown at once, as in build 16.
                let mut args = call.get("arguments").cloned().unwrap_or(Value::Null);
                hold_back_tail(&mut args, "");
                hold_back_unnamed(&mut args);
                let shown = preview(draft_text(&args, &self.ctx).filter(|s| !s.trim().is_empty()));
                self.drafts.insert(index, Draft { id: id.clone(), name: name.clone(), raw: String::new(), sent: shown.clone(), at: now, took: Duration::ZERO });
                Some(UiEvent::ToolDraft { id, name, args: shown, done: false })
            }
            "toolcall_delta" => {
                let draft = self.drafts.get_mut(&index)?;
                draft.raw.push_str(event.get("delta").and_then(Value::as_str)?);
                // Nothing is read before it is time to show it.
                if now.duration_since(draft.at) < preview_pause(draft.raw.len(), draft.took) {
                    return None;
                }
                let shown = crate::mask_value::closed(&draft.raw).map(|mut args| {
                    hold_back_tail(&mut args, &draft.raw);
                    hold_back_unnamed(&mut args);
                    // Shorter is also different: what has turned out to be a secret goes from the screen.
                    preview(draft_text(&args, &self.ctx))
                });
                draft.at = self.clock.unwrap_or_else(Instant::now);
                draft.took = draft.at.duration_since(now);
                let shown = shown?;
                if shown == draft.sent {
                    return None;
                }
                draft.sent = shown.clone();
                Some(UiEvent::ToolDraft { id: draft.id.clone(), name: draft.name.clone(), args: shown, done: false })
            }
            _ => {
                self.drafts.remove(&index);
                let call = event.get("toolCall")?;
                let (id, name) = named(call)?;
                Some(UiEvent::ToolDraft { id, name, args: preview(draft_text(call.get("arguments").unwrap_or(&Value::Null), &self.ctx)), done: true })
            }
        }
    }

    fn mask(&mut self, event: UiEvent, value: &Value) -> Option<UiEvent> {
        Some(match event {
            UiEvent::ToolStart { id, name, intent, audit_args, .. } => {
                let args = value.get("args").cloned().unwrap_or(Value::Null);
                if let Some(file) = written_file(&name, &args) {
                    self.writes.insert(id.clone(), file);
                }
                let view = Some(crate::tool_view::args(&args, &self.ctx));
                UiEvent::ToolStart { view, intent: intent.map(|i| mask_text(&i, &self.ctx)), audit_args, id, name }
            }
            UiEvent::ToolUpdate { id, .. } => {
                let view = value.get("partialResult").map(|partial| crate::tool_view::running(partial, &self.ctx));
                UiEvent::ToolUpdate { view, id }
            }
            UiEvent::ToolEnd { id, name, is_error, sources, audit_output, images, .. } => {
                let has_diff = value.pointer("/result/details/diff").and_then(Value::as_str).is_some_and(|d| !d.is_empty());
                let written = self.writes.remove(&id).filter(|_| !is_error && !has_diff);
                let made = written.map(|(path, content)| new_file_diff(path.as_deref(), &content));
                let view = value.get("result").map(|r| crate::tool_view::result(r, is_error, prints_progress(&name), made, &self.ctx));
                UiEvent::ToolEnd {
                    view,
                    id,
                    name,
                    is_error,
                    sources: crate::sources::masked(sources, &self.ctx),
                    audit_output,
                    images,
                }
            }
            UiEvent::PromptResult { id, status, settled, error } => {
                let error = if status == "error" { self.turn.words(error) } else { self.turn.words(None).and(error) };
                UiEvent::PromptResult { id, status, settled, error: error.map(|e| mask_text(&e, &self.ctx)) }
            }
            UiEvent::Note { tone, source, text, detail, replaces } => UiEvent::Note { tone, source, text: mask_text(&text, &self.ctx), detail, replaces },
            UiEvent::SessionChanged { model, thinking_level, title, refresh } => {
                UiEvent::SessionChanged { model, thinking_level, title: title.map(|t| mask_text(&t, &self.ctx)), refresh }
            }
            UiEvent::Progress { message, level } => UiEvent::Progress { message: mask_text(&message, &self.ctx), level },
            // What a command prints (/export, /dirs, /add-dir, /session…): paths show relative to the workspace or with home as `~`, secrets are hidden.
            UiEvent::CommandOutput { text } => UiEvent::CommandOutput { text: mask_text(&text, &self.ctx) },
            other => other,
        })
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use serde_json::json;

    use super::*;
    use crate::chat_policy::{AdminPolicy, AdminState, effective};

    const ROOT: &str = "/Users/zed_user/proj";

    fn controls(thinking: bool) -> ChatControls {
        ChatControls::new(&effective(&AdminState::Valid(AdminPolicy { thinking: Some(if thinking { crate::chat_policy::ThinkingSwitch::On } else { crate::chat_policy::ThinkingSwitch::Off }), ..AdminPolicy::default() })))
    }

    fn projector(thinking: bool) -> Projector {
        Projector::new(Path::new(ROOT), controls(thinking))
    }

    fn n(value: Value) -> RpcNotification {
        RpcNotification::from_value(value).expect("a notification")
    }

    fn message(kind: &str, id: &str, delta: &str) -> RpcNotification {
        message_at(kind, id, delta, 0)
    }

    fn message_at(kind: &str, id: &str, delta: &str, index: u64) -> RpcNotification {
        n(json!({
            "type": "message_update", "messageId": id,
            "message": {"role": "assistant", "content": [], "api": "x", "provider": "p", "model": "m",
                "usage": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 0,
                    "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}},
                "stopReason": "stop", "timestamp": 0},
            "assistantMessageEvent": {"type": kind, "contentIndex": index, "delta": delta}
        }))
    }

    fn start(id: &str, name: &str, args: Value) -> RpcNotification {
        n(json!({"type": "tool_execution_start", "toolCallId": id, "toolName": name, "args": args}))
    }

    fn end(id: &str, name: &str, is_error: bool, text: &str) -> RpcNotification {
        n(json!({"type": "tool_execution_end", "toolCallId": id, "toolName": name, "isError": is_error,
            "result": {"content": [{"type": "text", "text": text}]}}))
    }

    fn thinking_text(events: &[UiEvent]) -> String {
        events
            .iter()
            .filter_map(|e| match e {
                UiEvent::ThinkingDelta { text, .. } => Some(text.as_str()),
                _ => None,
            })
            .collect()
    }

    fn answer_text(events: &[UiEvent]) -> String {
        events.iter().filter_map(|e| if let UiEvent::AssistantDelta { text, .. } = e { Some(text.as_str()) } else { None }).collect()
    }

    /// The model repeating a key the person typed (the F35 pattern: `sk-LIOSPLANT`, a tag, 18 hex digits) shows `[hidden]`, however the stream cuts it.
    #[test]
    fn an_answer_that_repeats_a_planted_key_is_masked_whatever_the_chunks() {
        let secret = "sk-LIOSPLANTP0123456789abcdef0123";
        let answer = format!("You asked me to repeat it: {secret}. Done.");
        for cut in (0..answer.len()).filter(|c| answer.is_char_boundary(*c)) {
            let mut p = projector(true);
            let mut all = p.project(&message("text_delta", "m1", &answer[..cut]));
            for e in &all {
                assert!(!answer_text(std::slice::from_ref(e)).contains("LIOSPLANT"), "cut {cut}: {e:?}");
            }
            let more = p.project(&message("text_delta", "m1", &answer[cut..]));
            for e in &more {
                assert!(!answer_text(std::slice::from_ref(e)).contains("LIOSPLANT"), "cut {cut}: {e:?}");
            }
            all.extend(more);
            all.extend(p.project(&n(json!({"type": "message_end", "message": {"role": "assistant", "content": []}}))));
            assert_eq!(answer_text(&all), "You asked me to repeat it: [hidden]. Done.", "cut {cut}");
            assert!(!p.has_pending());
        }
        // One character at a time, and the text still held when the run ends is shown by finish().
        let mut p = projector(true);
        let mut all = Vec::new();
        for c in answer.chars() {
            all.extend(p.project(&message("text_delta", "m1", &c.to_string())));
        }
        all.extend(p.finish());
        assert_eq!(answer_text(&all), "You asked me to repeat it: [hidden]. Done.");
    }

    /// Plain answers lose nothing: the same words and the same line breaks, a code block included, and a path shows as the window shows paths.
    #[test]
    fn an_ordinary_answer_keeps_its_words_and_line_breaks() {
        let mut p = projector(true);
        let text = "Here it is:\n\n```\nprint(1 + 2)\n```\n\nFile: /Users/zed_user/proj/src/a.rs has 3 lines.";
        let mut all = p.project(&message("text_delta", "m1", &text[..17]));
        all.extend(p.project(&message("text_delta", "m1", &text[17..])));
        all.extend(p.project(&n(json!({"type": "turn_end", "message": {"role": "assistant", "content": [], "usage": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 0, "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}}, "stopReason": "stop", "timestamp": 0}, "toolResults": []}))));
        all.extend(p.finish());
        assert_eq!(answer_text(&all), "Here it is:\n\n```\nprint(1 + 2)\n```\n\nFile: src/a.rs has 3 lines.");
    }

    /// Text held at the end of a block is shown before the next block's first word, and in the message's own order with reasoning.
    #[test]
    fn answer_text_ends_before_the_next_block_starts() {
        let mut p = projector(true);
        let mut all = Vec::new();
        all.extend(p.project(&message_at("text_delta", "m1", "Reading the fil", 0)));
        all.extend(p.project(&message_at("thinking_delta", "m1", "now think ", 1)));
        all.extend(p.project(&message_at("text_delta", "m1", "then answer", 2)));
        all.extend(p.finish());
        let order: Vec<&str> = all.iter().filter_map(|e| match e { UiEvent::ThinkingDelta { .. } => Some("thinking"), UiEvent::AssistantDelta { .. } => Some("text"), _ => None }).collect();
        let mut collapsed = order.clone();
        collapsed.dedup();
        assert_eq!(collapsed, vec!["text", "thinking", "text"], "{all:?}");
        assert_eq!(answer_text(&all), "Reading the filthen answer");
    }

    #[test]
    fn what_a_command_prints_is_masked_paths_keys_and_the_home_folder() {
        let mut p = projector(true);
        let out = p.project(&n(json!({"type": "command_output", "text": "Session exported to: /Users/zed_user/proj/out/omp-session-2026.html\nWorkspace directories: /Users/zed_user/proj (working directory), /Users/zed_user/other\nkey sk-LIOSPLANTC0123456789abcdef0123"})));
        let [UiEvent::CommandOutput { text }] = out.as_slice() else { panic!("{out:?}") };
        for hidden in ["/Users", "zed_user", "LIOSPLANT"] {
            assert!(!text.contains(hidden), "{hidden:?} in {text:?}");
        }
        assert!(text.contains("out/omp-session-2026.html") && text.contains("key [hidden]"), "{text:?}");
    }

    #[test]
    fn reasoning_split_inside_a_path_a_key_and_the_product_name_is_masked_before_any_event_exists() {
        let mut p = projector(true);
        let pieces = ["Let me open /Users/zed_user/Doc", "uments/tax.pdf and use sk-proj-abcdefghij", "klmnopqrstuvwxyz012345 with omp. Also ", "mcp__finance_calc_bond_pr", "ice now."];
        let mut shown = String::new();
        let mut all = Vec::new();
        for piece in pieces {
            let events = p.project(&message("thinking_delta", "m1", piece));
            for e in &events {
                let UiEvent::ThinkingDelta { text, .. } = e else { panic!("{e:?}") };
                for secret in ["zed_user", "sk-proj", "abcdefghij", "klmnopqr", "omp"] {
                    assert!(!text.contains(secret), "{secret:?} in {text:?}");
                }
            }
            all.extend(events);
        }
        all.extend(p.project(&n(json!({"type": "message_end", "message": {"role": "assistant", "content": []}}))));
        shown.push_str(&thinking_text(&all));
        assert_eq!(shown, "Let me open ~/Documents/tax.pdf and use [hidden] with LiOS. Also mcp__finance_calc_bond_price now.");
        assert!(!p.has_pending());
    }

    /// Thinking is always on: a projector built from the default controls (no switch, no policy) streams reasoning, and
    /// everything it streams is masked, including a bearer token, a key with its value and a path split across deltas.
    #[test]
    fn default_controls_stream_reasoning_and_the_masker_hides_a_token_a_password_and_a_path_across_deltas() {
        let mut p = Projector::new(Path::new(ROOT), ChatControls::default());
        let pieces = ["I will call the API with Authorization: Bea", "rer tok_ABCDEFGH12345678xyz\nand password: hunt", "er2secret, then read /Users/zed_user/Doc", "uments/tax.pdf. Done."];
        let mut all = Vec::new();
        for piece in pieces {
            all.extend(p.project(&message("thinking_delta", "m1", piece)));
        }
        all.extend(p.project(&n(json!({"type": "message_end", "message": {"role": "assistant", "content": []}}))));
        let shown = thinking_text(&all);
        assert!(shown.starts_with("I will call the API with "), "reasoning is shown by default: {shown:?}");
        assert!(shown.ends_with("Done."), "{shown:?}");
        for secret in ["tok_ABCDEFGH", "hunter2secret", "zed_user"] {
            assert!(!shown.contains(secret), "{secret:?} in {shown:?}");
        }
        assert!(shown.contains("[hidden]"), "{shown:?}");
    }

    #[test]
    fn a_quiet_moment_shows_a_placeholder_for_the_held_word_never_the_word() {
        let mut p = projector(true);
        let first = p.project(&message("thinking_delta", "m1", "checking /Users/zed_us"));
        assert_eq!(thinking_text(&first), "checking ");
        assert!(p.has_pending());
        let flushed = p.flush_silence().expect("a placeholder");
        assert_eq!(flushed, UiEvent::ThinkingDelta { message_id: Some("m1".into()), text: "[hidden]".into() });
        let rest = p.project(&message("thinking_delta", "m1", "er/secret.txt done"));
        assert_eq!(thinking_text(&rest), " ");
        assert!(p.flush_silence().is_some(), "the word `done` is still held until it is whole");
        assert_eq!(p.flush_silence(), None);
    }

    #[test]
    fn a_new_message_finishes_the_old_ones_reasoning_under_the_old_id() {
        let mut p = projector(true);
        let mut events = p.project(&message("thinking_delta", "m1", "first thought"));
        events.extend(p.project(&message("thinking_delta", "m2", "second")));
        events.extend(p.project(&message("text_delta", "m2", "Answer")));
        let ids: Vec<_> = events
            .iter()
            .filter_map(|e| match e {
                UiEvent::ThinkingDelta { message_id, text } => Some((message_id.clone().unwrap(), text.clone())),
                _ => None,
            })
            .collect();
        assert_eq!(ids, vec![("m1".to_owned(), "first ".to_owned()), ("m1".to_owned(), "thought".to_owned()), ("m2".to_owned(), "second".to_owned())]);
    }

    #[test]
    fn with_thinking_off_no_reasoning_event_is_made_at_all() {
        let mut p = projector(false);
        assert!(p.project(&message("thinking_delta", "m1", "secret /Users/zed_user/x thoughts ")).is_empty());
        assert!(p.project(&n(json!({"type": "message_end", "message": {"role": "assistant", "content": []}}))).is_empty());
        assert!(!p.has_pending());
        // Switching it on applies from the next event.
        let controls = controls(false);
        let mut p = Projector::new(Path::new(ROOT), controls.clone());
        controls.set(&effective(&AdminState::None));
        assert!(!p.project(&message("thinking_delta", "m1", "hello ")).is_empty());
    }

    /// The engine streams a message's blocks one after another and numbers them (`contentIndex`): block 0 is finished before block 1 starts.
    /// The window shows them in the order they arrive, so that order must be the content order, for any mix of reasoning and text.
    #[test]
    fn blocks_of_one_message_come_out_in_content_index_order() {
        let mut p = projector(true);
        let mut events = Vec::new();
        for (kind, index, delta) in [
            ("thinking_delta", 0, "plan the work "), ("thinking_delta", 0, "carefully now"),
            ("text_delta", 1, "First I will "), ("text_delta", 1, "read it."),
            ("thinking_delta", 2, "now check the figures "), ("thinking_delta", 2, "once more"),
            ("text_delta", 3, "Done."),
        ] {
            events.extend(p.project(&message_at(kind, "m1", delta, index)));
        }
        events.extend(p.flush_silence());
        events.extend(p.finish());
        let order: Vec<&str> = events
            .iter()
            .filter_map(|e| match e {
                UiEvent::ThinkingDelta { .. } => Some("thinking"),
                UiEvent::AssistantDelta { .. } => Some("text"),
                _ => None,
            })
            .collect();
        let mut collapsed = order.clone();
        collapsed.dedup();
        assert_eq!(collapsed, vec!["thinking", "text", "thinking", "text"], "{events:?}");
        let said: String = events.iter().filter_map(|e| if let UiEvent::AssistantDelta { text, .. } = e { Some(text.as_str()) } else { None }).collect();
        assert_eq!(said, "First I will read it.Done.");
    }

    /// `agent_end.messages` can be megabytes (the engine sends such frames in chunks). The window never rebuilds the transcript from it:
    /// the frame ends the run and nothing else, and none of its words reach the window.
    #[test]
    fn a_huge_agent_end_ends_the_run_and_replays_nothing() {
        let big: Vec<Value> = (0..200).map(|i| json!({"role": "assistant", "content": [{"type": "text", "text": format!("earlier answer {i} {}", "x".repeat(15_000))}]})).collect();
        let frame = n(json!({"type": "agent_end", "messages": big}));
        let mut p = projector(true);
        let events = p.project(&frame);
        assert_eq!(events, vec![UiEvent::AgentEnd], "only the end of the run");
    }

    #[test]
    fn an_answer_with_figures_and_no_finance_step_gets_a_footer_before_the_run_ends_and_a_finance_step_removes_it() {
        let answer = "The enterprise value is 1,821.44, from a discount rate of 9%.";
        let run = |tool: &str| {
            let mut p = projector(false).with_finance_tools(|name| name == "mcp__finance_calc_dcf_sensitivity");
            let mut events = p.project(&n(json!({"type": "agent_start"})));
            events.extend(p.project(&start("c1", tool, json!({}))));
            events.extend(p.project(&end("c1", tool, false, "{}")));
            events.extend(p.project(&message("text_delta", "m1", answer)));
            events.extend(p.project(&n(json!({"type": "agent_end", "messages": []}))));
            events
        };
        let shell = run("bash");
        let at = shell.iter().position(|e| matches!(e, UiEvent::AnswerFooter { .. })).expect("a footer");
        assert_eq!(shell[at], UiEvent::AnswerFooter { text: crate::answer_source::NOT_BY_FINANCE.to_owned() });
        assert_eq!(shell.get(at + 1), Some(&UiEvent::AgentEnd), "the footer comes just before the end of the run");
        assert!(!run("mcp__finance_calc_dcf_sensitivity").iter().any(|e| matches!(e, UiEvent::AnswerFooter { .. })));
    }

    #[test]
    fn a_command_is_shown_with_its_masked_result_and_the_audit_keeps_what_it_needs_but_the_window_never_gets_it() {
        let mut p = projector(true);
        let command = "cd /Users/zed_user/proj && curl -H 'Authorization: Bearer sk-abc' https://api.example.com/v1?token=1 -o /Users/zed_user/out.json";
        let events = p.project(&start("c1", "bash", json!({"command": command})));
        let UiEvent::ToolStart { name, audit_args, .. } = &events[0] else { panic!("{events:?}") };
        assert_eq!(name, "bash");
        let args = args_of(&events);
        let shown = args["command"].as_str().unwrap();
        assert!(shown.contains("curl -H 'Authorization: [hidden]' https://api.example.com/v1?token=") && shown.contains(" -o "), "{shown}");
        assert!(!shown.contains("Bearer") && !shown.contains("sk-abc") && !shown.contains("zed_user"), "{shown}");
        assert!(audit_args.as_ref().is_some_and(|a| a.contains("Bearer sk-abc")), "the audit trail gets the engine's text (and hides secrets itself)");
        let wire = serde_json::to_string(&events[0]).unwrap();
        assert!(!wire.contains("Bearer") && !wire.contains("zed_user") && !wire.contains("auditArgs") && !wire.contains("audit_args"), "{wire}");
        let done = p.project(&end("c1", "bash", false, "stdout with /Users/zed_user/secret and key sk-proj-abcdefghijklmnopqrstuvwxyz012345"));
        let UiEvent::ToolEnd { audit_output, .. } = &done[0] else { panic!("{done:?}") };
        let output = text_of(&done);
        assert!(output.starts_with("stdout with ") && !output.contains("zed_user") && !output.contains("sk-proj"), "{output}");
        assert!(audit_output.is_some());
        let wire = serde_json::to_string(&done[0]).unwrap();
        assert!(!wire.contains("zed_user") && !wire.contains("sk-proj") && !wire.contains("auditOutput"), "{wire}");
    }

    /// The text of a step's result as the window gets it.
    fn text_of(events: &[UiEvent]) -> String {
        let (UiEvent::ToolUpdate { view, .. } | UiEvent::ToolEnd { view, .. }) = &events[0] else { panic!("{events:?}") };
        view.as_ref().and_then(|v| v.pointer("/result/content/0/text")).and_then(Value::as_str).unwrap_or_default().to_owned()
    }

    fn args_of(events: &[UiEvent]) -> Value {
        let UiEvent::ToolStart { view, .. } = &events[0] else { panic!("{events:?}") };
        view.as_ref().map(|v| v["args"].clone()).unwrap_or_default()
    }

    #[test]
    fn a_steps_intent_and_path_are_masked_and_a_failure_keeps_the_engines_words() {
        let mut p = projector(true);
        let events = p.project(&n(json!({"type": "tool_execution_start", "toolCallId": "e1", "toolName": "edit", "intent": "Fix /Users/zed_user/proj/a.txt", "args": {"path": "/Users/zed_user/proj/a.txt"}})));
        let UiEvent::ToolStart { intent, .. } = &events[0] else { panic!("{events:?}") };
        assert_eq!((intent.as_deref(), args_of(&events)), (Some("Fix a.txt"), json!({"path": "a.txt"})));
        let done = p.project(&end("e1", "edit", true, "Security scans require a stored OAuth account for openai-codex"));
        assert!(matches!(&done[0], UiEvent::ToolEnd { is_error: true, .. }));
        assert_eq!(text_of(&done), "Security scans require a stored OAuth account for openai-codex");
    }

    #[test]
    fn a_result_is_masked_and_whole() {
        let mut p = projector(true);
        let _ = p.project(&start("r1", "read", json!({"path": "/Users/zed_user/proj/a.txt"})));
        let body: String = (1..=300).map(|i| format!("line {i} /Users/zed_user/secret{i}\n")).collect();
        let output = text_of(&p.project(&end("r1", "read", false, &body)));
        assert!(!output.contains("zed_user") && output.contains("~/secret1") && output.lines().count() == 300, "{output}");
    }

    #[test]
    fn a_suite_result_that_is_one_long_json_line_stays_readable_json_with_its_secrets_masked() {
        let mut p = projector(true);
        let _ = p.project(&start("s1", "mcp__finance_calc_bond_price", json!({})));
        // As the finance Suite really answers: one line, no spaces, far longer than a word, a path in one value.
        let body = format!(
            "{{\"cleanPricePct\":99.99999999999999,\"modifiedDuration\":7.7217349291848105,\"dayCountUsed\":\"30/360\",\"source\":\"/Users/zed_user/data.csv\",\"more\":[{}]}}",
            (1..40).map(|i| format!("{{\"year\":{i},\"flow\":5.0}}")).collect::<Vec<_>>().join(",")
        );
        assert!(body.len() > 400 && !body.contains('\n'));
        // The real answer is that line, then the same result pretty-printed in a fence.
        let answer = format!("{body}\n```json\n{{\n  \"result\": {{\n    \"source\": \"/Users/zed_user/data.csv\",\n    \"cleanPricePct\": 100\n  }}\n}}\n```");
        let done = p.project(&end("s1", "mcp__finance_calc_bond_price", false, &answer));
        let output = text_of(&done);
        let first = output.lines().next().unwrap();
        assert!(output.contains("```json") && output.contains("\"cleanPricePct\": 100"), "the readable part is kept: {output}");
        let parsed: Value = serde_json::from_str(first).unwrap_or_else(|e| panic!("first line is not JSON ({e}): {output}"));
        assert!((parsed["cleanPricePct"].as_f64().unwrap() - 99.99999999999999).abs() < 1e-9, "{output}");
        assert!((parsed["modifiedDuration"].as_f64().unwrap() - 7.7217349291848105).abs() < 1e-9, "{output}");
        assert!(!output.contains("zed_user"), "{output}");
        // A plain-text read is masked as text, not turned into JSON.
        let _ = p.project(&start("r2", "read", json!({"path": "a.json"})));
        let done = p.project(&end("r2", "read", false, "{\"a\":\n 1}\n"));
        assert_eq!(text_of(&done).trim_end(), "{\"a\":\n 1}");
    }

    #[test]
    fn a_command_is_shown_as_the_engine_ran_it_with_only_secrets_hidden_whatever_the_program() {
        let mut p = projector(true);
        let command = "./deploy.sh --env prod --token tok_ABCDEF123456 -u bob:hunter2pw && API_KEY=sk-proj-abcdefghijklmnopqrstuvwxyz012345 myprog run https://user:s3cretpw@example.com/x -H 'X-Api-Key: planted99value' --password=hunter2xyz";
        let events = p.project(&start("c1", "bash", json!({"command": command})));
        let args = args_of(&events);
        let shown = args["command"].as_str().unwrap();
        assert!(shown.contains("./deploy.sh --env prod --token") && shown.contains("myprog run https://") && shown.contains("@example.com/x"), "{shown}");
        for secret in ["tok_ABCDEF", "hunter2pw", "bob:", "sk-proj", "s3cretpw", "planted99value", "hunter2xyz"] {
            assert!(!shown.contains(secret), "{secret} in {shown}");
        }
        let wire = serde_json::to_string(&events[0]).unwrap();
        assert!(!wire.contains("tok_ABCDEF") && !wire.contains("s3cretpw"), "{wire}");
    }

    fn writes(event: Value) -> RpcNotification {
        n(json!({"type": "message_update", "messageId": "m1", "message": {"role": "assistant"}, "assistantMessageEvent": event}))
    }

    fn call_begins(id: &str, name: &str) -> RpcNotification {
        writes(json!({"type": "toolcall_start", "contentIndex": 0, "block": {"type": "toolCall", "id": id, "name": name, "arguments": {}}}))
    }

    fn call_goes_on(delta: &str) -> RpcNotification {
        writes(json!({"type": "toolcall_delta", "contentIndex": 0, "delta": delta}))
    }

    fn call_ends(id: &str, name: &str, args: Value) -> RpcNotification {
        writes(json!({"type": "toolcall_end", "contentIndex": 0, "toolCall": {"type": "toolCall", "id": id, "name": name, "arguments": args}}))
    }

    #[test]
    fn a_tool_call_being_written_shows_its_arguments_live_masked_with_the_half_written_value_held_back() {
        let mut p = projector(true);
        let draft = |events: &[UiEvent]| events.iter().find_map(|e| match e {
            UiEvent::ToolDraft { id, name, args, done } => Some((id.clone(), name.clone(), args.clone(), *done)),
            _ => None,
        });
        let first = p.project(&call_begins("call_9", "write"));
        assert_eq!(draft(&first), Some(("call_9".into(), "write".into(), None, false)));
        // Throttled: the next fragment right away sends nothing.
        std::thread::sleep(std::time::Duration::from_millis(120));
        // Cut inside a word, inside a secret, inside an escape: the pieces are put together here.
        assert!(p.project(&call_goes_on(r#"{"path":"/Users/zed_user/proj/no"#)).iter().all(|e| !format!("{e:?}").contains("zed_user")));
        std::thread::sleep(std::time::Duration::from_millis(120));
        let part = p.project(&call_goes_on(r#"tes.txt","content":"Deploy with sk-proj-abcdefghijklmnopqrstuvwxyz0123 then wor"#));
        let (_, _, args, done) = draft(&part).expect("a preview");
        let args = args.unwrap();
        assert!(!done && args.contains("Deploy with") && args.contains("path: notes.txt"), "{args}");
        assert!(!args.contains("sk-proj") && !args.contains("zed_user") && !args.contains("wor"), "the secret is masked and the half-written word is held back: {args}");
        assert!(p.project(&call_goes_on("k\\")).is_empty(), "throttled");
        let end = p.project(&call_ends("call_9", "write", json!({"path": "/Users/zed_user/proj/notes.txt", "content": "line one\nline two"})));
        let (_, _, args, done) = draft(&end).expect("the finished call");
        assert!(done && args.unwrap().contains("content:\nline one\nline two"));
        // Nothing of this goes to the audit or carries a raw secret.
        assert!(!serde_json::to_string(&part).unwrap().contains("sk-proj"));
    }

    #[test]
    fn a_failed_turns_words_are_shown_verbatim_with_only_secrets_and_the_engine_name_masked_and_a_pause_gets_no_footer() {
        let mut p = projector(true);
        let result = p.project(&n(json!({"type": "prompt_result", "id": "1", "agentInvoked": true, "status": "error", "sessionSettled": true,
            "error": {"message": "omp could not reach https://api.example.com with key sk-proj-abcdefghijklmnopqrstuvwxyz012345: HTTP 401 Unauthorized", "retryable": false}})));
        let UiEvent::PromptResult { error, .. } = &result[0] else { panic!("{result:?}") };
        let error = error.as_deref().unwrap();
        assert_eq!(error, "LiOS could not reach https://api.example.com with key [hidden]: HTTP 401 Unauthorized");
        // A run that paused without ending shows no footer and is not an end.
        let mut p = projector(false).with_finance_tools(|_| false);
        p.project(&n(json!({"type": "agent_start"})));
        p.project(&message("text_delta", "m1", "The enterprise value is 1,821.44, from a discount rate of 9%."));
        let paused = p.project(&n(json!({"type": "agent_end", "messages": [], "isTerminal": false, "awaitingAsyncWork": true})));
        // The last word of the answer was held until the run paused; it is shown then, before the pause, and no footer comes with it.
        assert_eq!(paused, vec![UiEvent::AssistantDelta { message_id: Some("m1".into()), text: "9%.".into() }, UiEvent::AgentYielded { awaiting_background_work: true }]);
    }

    // ---- secrets under a name, in a pair, as a key, in an argument list (each case planted alone, so one failing does not hide the rest)

    /// `(what is planted, the arguments)`: none of the planted values may be in what the window is sent.
    fn planted() -> Vec<(&'static str, Value)> {
        let mut all: Vec<(&'static str, Value)> = [
            "password", "Password", "PASSWD", "pwd", "secret", "token", "api_key", "apiKey", "API-KEY", "accessToken", "refresh_token", "auth-token", "clientSecret", "private_key", "privateKey", "Authorization", "cookie",
            "Set-Cookie", "db_password", "OPENAI_API_KEY", "x-api-key", "passphrase", "credentials",
        ]
        .into_iter()
        .map(|name| (name, json!({ name: "plantedvalue" })))
        .collect();
        all.extend([
            ("a number", json!({"password": 48151623})),
            ("a nested object", json!({"secret": {"inner": "plantedvalue", "n": 48151623}})),
            ("a nested list", json!({"config": {"tokens": 5, "token": ["plantedvalue", ["plantedvalue"]]}})),
            ("a key that is a secret", json!({"files": {"sk-proj-abcdefghijklmnopqrstuvwxyz012345": 1}})),
            ("a key that is a home path", json!({"fileMatches": {"/Users/zed_user/secretplan/a.rs": 2}})),
            ("a flag then its value", json!({"argv": ["login", "--token", "plantedvalue"]})),
            ("a login flag", json!({"argv": ["curl", "-u", "bob:plantedvalue"]})),
            ("a name and value pair", json!({"env": [{"name": "API_KEY", "value": "plantedvalue"}]})),
            ("a key and value pair", json!({"key": "password", "value": "plantedvalue"})),
            ("a list of header pairs", json!({"headers": [["Accept", "text/html"], ["Authorization", "plantedvalue"]]})),
            ("JSON inside a string", json!({"body": "{\"password\": {\"now\": \"plantedvalue\"}}"})),
        ]);
        all
    }

    fn leaks(shown: &str) -> bool {
        ["plantedvalue", "48151623", "sk-proj", "zed_user"].iter().any(|s| shown.contains(s))
    }

    #[test]
    fn a_secret_under_a_name_in_a_pair_or_as_a_key_is_hidden_in_a_steps_arguments() {
        let bad: Vec<_> = planted()
            .into_iter()
            .filter_map(|(what, args)| {
                let mut p = projector(true);
                let shown = serde_json::to_string(&p.project(&start("c1", "mcp__x_y_z", args))).unwrap();
                leaks(&shown).then(|| format!("{what}: {shown}"))
            })
            .collect();
        assert!(bad.is_empty(), "{} of {} leak:\n{}", bad.len(), planted().len(), bad.join("\n"));
    }

    #[test]
    fn the_same_in_a_result_whatever_the_tool() {
        let mut bad = Vec::new();
        for (what, body) in planted() {
            for tool in ["mcp__finance_calc_x", "read", "bash", "eval"] {
                for text in [body.to_string(), serde_json::to_string_pretty(&body).unwrap(), format!("{body}\n```json\n{}\n```", serde_json::to_string_pretty(&body).unwrap())] {
                    let mut p = projector(true);
                    p.project(&start("c1", tool, json!({})));
                    let mut shown = serde_json::to_string(&p.project(&end("c1", tool, false, &text))).unwrap();
                    shown.push_str(&serde_json::to_string(&p.project(&n(json!({"type": "tool_execution_update", "toolCallId": "c1", "toolName": tool, "partialResult": {"content": [{"type": "text", "text": text}]}})))).unwrap());
                    if leaks(&shown) {
                        bad.push(format!("{tool}, {what}: {shown}"));
                    }
                }
            }
        }
        assert!(bad.is_empty(), "{} leak:\n{}", bad.len(), bad.join("\n"));
    }

    #[test]
    fn the_same_while_the_model_is_still_writing_the_call() {
        let bad: Vec<_> = planted()
            .into_iter()
            .filter_map(|(what, args)| {
                let mut p = projector(true);
                let shown = serde_json::to_string(&p.project(&call_ends("c1", "mcp__x_y_z", args))).unwrap();
                leaks(&shown).then(|| format!("{what}: {shown}"))
            })
            .collect();
        assert!(bad.is_empty(), "{} leak:\n{}", bad.len(), bad.join("\n"));
    }

    #[test]
    fn a_value_waits_for_its_name_while_the_call_is_being_written() {
        let mut p = projector(true);
        let shown = |events: Vec<UiEvent>| serde_json::to_string(&events).unwrap();
        p.project(&call_begins("c1", "x"));
        std::thread::sleep(std::time::Duration::from_millis(120));
        let half = shown(p.project(&call_goes_on(r#"{"q": "seen", "env": [{"value": "plantedvalue and"}], "z": "q"#)));
        assert!(half.contains("seen") && !half.contains("plantedvalue"), "{half}");
        assert_eq!(p.project(&call_ends("c2", "read", json!({"i": "Checking the price", "path": "notes.txt"}))).iter().find_map(|e| match e {
            UiEvent::ToolDraft { args, .. } => args.clone(),
            _ => None,
        }).as_deref(), Some("path: notes.txt"), "the step's intent is not one of its arguments");
        assert!(!shown(p.project(&call_ends("c1", "x", json!({"env": [{"value": "plantedvalue", "name": "API_KEY"}]})))).contains("plantedvalue"));
        assert!(shown(p.project(&call_ends("c1", "x", json!({"env": [{"value": "shown"}]})))).contains("shown"));
    }

    /// Every planted secret, its call cut after every byte: what is shown on the way holds none of it.
    #[test]
    fn a_call_cut_anywhere_shows_no_secret() {
        for (what, args) in planted() {
            let raw = args.to_string();
            for cut in (1..=raw.len()).filter(|cut| raw.is_char_boundary(*cut)) {
                let Some(mut args) = crate::mask_value::closed(&raw[..cut]) else { continue };
                hold_back_tail(&mut args, &raw[..cut]);
                hold_back_unnamed(&mut args);
                let shown = draft_text(&args, &projector(true).ctx).unwrap_or_default();
                assert!(!leaks(&shown), "{what}, cut at {cut}: {shown}");
            }
        }
    }

    /// A key inside a file being written is known for one only when its name comes after it: from then on it is gone from the screen, though the text got shorter.
    #[test]
    fn a_value_that_turns_out_to_be_a_key_goes_from_the_preview() {
        let mut p = projector(true);
        let begun = Instant::now();
        p.set_clock(begun);
        p.project(&call_begins("c1", "write"));
        let mut screen = String::new();
        let key = "plantedvalue".repeat(12);
        for (n, piece) in [r#"{"path":"keys.json","content":"{\"value\": \""#.to_owned(), key, r#"\", \"more\": 1"#.to_owned(), r#", \"name\": \"API_KEY\"} "#.to_owned()].iter().enumerate() {
            p.set_clock(begun + Duration::from_secs(n as u64 + 1));
            for event in p.project(&call_goes_on(piece)) {
                let UiEvent::ToolDraft { args, .. } = event else { panic!("{event:?}") };
                screen = args.unwrap_or_default();
            }
        }
        assert!(screen.contains("API_KEY") && !screen.contains("plantedvalue"), "{screen}");
    }

    /// The value being written is held back to its last whole word, whatever other values or inner keys are called.
    #[test]
    fn half_a_word_never_shows_though_a_value_or_an_inner_key_is_called_as_an_argument() {
        for raw in [r#"{"mode":"content","path":"x","content":"seen half-wri"#, r#"{"path":"x","opts":{"path":"seen half-wri"#, r#"{"path":"x","content" : "a \"path\": b, seen half-wri"#] {
            let mut args = crate::mask_value::closed(raw).unwrap();
            hold_back_tail(&mut args, raw);
            assert!(!args.to_string().contains("half-wri"), "{raw}: {args}");
            assert!(args["path"] == "x", "what is finished stays: {raw}: {args}");
        }
    }

    /// A person watches a long file being written: the preview goes on with it to the end instead of standing still once it is full.
    #[test]
    fn the_preview_of_a_long_file_follows_the_newest_line() {
        let mut p = projector(true);
        let begun = Instant::now();
        p.set_clock(begun);
        p.project(&call_begins("c1", "write"));
        p.project(&call_goes_on(r#"{"path":"long.txt","content":""#));
        let mut last = String::new();
        for n in 1..=2_000u64 {
            p.set_clock(begun + Duration::from_millis(n * 50));
            for event in p.project(&call_goes_on(&format!("line number {n}\\n"))) {
                let UiEvent::ToolDraft { args: Some(args), .. } = event else { panic!("{event:?}") };
                assert!(args.len() < OUTPUT_SHORT + 100, "{}", args.len());
                last = args;
            }
        }
        let newest: u64 = last.lines().rev().find_map(|l| l.strip_prefix("line number ")?.parse().ok()).unwrap_or_else(|| panic!("no line at the end: {last}"));
        assert!(newest > 1_980, "the preview stands still at line {newest} of 2000");
        assert!(last.contains("line number 1\n"), "and the start of the call stays: {last}");
    }

    #[test]
    fn what_cannot_be_read_or_was_too_large_is_said_in_plain_words_that_quote_nothing() {
        let mut p = projector(true);
        let odd = p.undecodable(&json!({"type": "tool_execution_end", "toolCallId": 7, "result": "planted words"}), "invalid type: string \"planted words\", expected a map");
        let large = p.project(&n(json!({"type": "rpc_frame_error", "originalType": "tool_execution_end", "error": "RPC frame exceeded the transport limit"})));
        for (events, words) in [(odd, "The AI sent something this window cannot show."), (large, "Something the AI sent was too large to show here.")] {
            assert!(matches!(&events[..], [UiEvent::Notice { message }] if message == words), "{events:?}");
        }
        // Each is said once in a turn, and counted every time.
        let mut again = |p: &mut Projector| p.undecodable(&json!({"type": "tool_execution_end", "toolCallId": 7}), "").len();
        assert_eq!(again(&mut p), 0);
        p.project(&n(json!({"type": "prompt_result", "id": "1", "agentInvoked": true, "status": "completed", "sessionSettled": false})));
        assert_eq!((again(&mut p), again(&mut p)), (1, 0), "and in the next turn again");
        // What the engine or an add-on says twice is said twice.
        let same = n(json!({"type": "notice", "level": "warning", "source": "memory", "message": "The memory is full"}));
        assert_eq!((p.project(&same).len(), p.project(&same).len()), (1, 1));
        assert_eq!(p.undrawn.line().as_deref(), Some("events not drawn: rpc_frame_error.tool_execution_end 1, unread.tool_execution_end 4"));
    }

    /// A file of 4 MB in pieces of 40 bytes: the work grows with the file, not with its square.
    #[test]
    fn a_large_file_being_written_costs_no_more_per_piece_at_its_end() {
        let mut p = projector(true);
        p.project(&call_begins("c1", "write"));
        p.project(&call_goes_on(r#"{"path":"big.txt","content":""#));
        let begun = std::time::Instant::now();
        for _ in 0..100_000 {
            p.project(&call_goes_on("forty more letters of a very long file. "));
        }
        assert!(begun.elapsed() < std::time::Duration::from_secs(20), "{:?}", begun.elapsed());
    }

    /// On a slow computer one reading of a long call takes longer than the pause between two: then every piece that came was read at once and the chat stood still for good (24 Dec 2026).
    #[test]
    fn a_reading_that_takes_long_is_followed_by_a_longer_pause() {
        let seconds = Duration::from_secs;
        assert_eq!(preview_pause(4 << 20, seconds(5)), seconds(20));
        assert_eq!(preview_pause(4 << 20, Duration::from_millis(200)), seconds(3), "a quick one changes nothing");
        assert_eq!(preview_pause(100, Duration::ZERO), Duration::from_millis(100));
    }

    /// A JSON file of a megabyte, full of brackets and names of keys, written as fast as a quick model writes: how often it is read, not how long a computer needs for it.
    #[test]
    fn a_large_json_file_being_written_is_read_a_limited_number_of_times() {
        let mut p = projector(true);
        let begun = Instant::now();
        p.set_clock(begun);
        p.project(&call_begins("c1", "write"));
        p.project(&call_goes_on(r#"{"path":"big.json","content":"["#));
        let piece = r#"{\"key\": [1, [2, {\"a\": 3}]], \"sort_key\": \"x\"}, "#;
        // 8,000 letters a second.
        let (mut written, mut read, mut shown, mut last) = (0usize, 0usize, 0usize, Duration::ZERO);
        while written < 1 << 20 {
            written += piece.len();
            let now = Duration::from_millis(written as u64 / 8);
            p.set_clock(begun + now);
            if !p.project(&call_goes_on(piece)).is_empty() {
                assert!(now - last <= Duration::from_millis(3_100), "it stood still for {:?}", now - last);
                (shown, read, last) = (shown + 1, read + written, now);
            }
        }
        assert!((40..=120).contains(&shown), "{shown} previews in {last:?}");
        assert!(read < 60 * written, "{read} letters read for {written}");
    }

    #[test]
    fn counts_plain_words_and_file_names_are_left_alone() {
        let plain = json!({"maxTokens": 4096, "total_tokens": 91, "inputTokens": 12, "outputTokens": 13, "token_count": 14, "tokens": 15, "tokenLimit": 16, "key": "alpha", "keywords": "beta", "tokenizer": "gamma", "sort_key": "delta",
            "path": "src/token.rs", "name": "password.md", "value": "epsilon", "argv": ["--max-tokens", "4097", "--port", "8080"], "cleanPricePct": 98.5, "author": "zeta", "hasPassword": true});
        let mut p = projector(true);
        let shown = serde_json::to_string(&p.project(&start("c1", "mcp__x_y_z", plain.clone()))).unwrap();
        p.project(&start("c2", "mcp__x_y_z", json!({})));
        let result = serde_json::to_string(&p.project(&end("c2", "mcp__x_y_z", false, &plain.to_string()))).unwrap();
        for keep in ["4096", "91", "12", "13", "14", "15", "16", "alpha", "beta", "gamma", "delta", "src/token.rs", "password.md", "epsilon", "4097", "8080", "98.5", "zeta"] {
            assert!(shown.contains(keep), "{keep} was hidden in the arguments: {shown}");
            assert!(result.contains(keep), "{keep} was hidden in the result: {result}");
        }
        assert!(!shown.contains("[hidden]") && !result.contains("[hidden]"), "{shown} {result}");
    }

    fn failed_message(text: &str, provider: &str, error_id: u64) -> RpcNotification {
        n(json!({"type": "message_end", "messageId": "m1", "message": {"role": "assistant", "content": [], "api": "x", "provider": provider, "model": "m",
            "usage": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 0, "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}},
            "stopReason": "error", "errorMessage": text, "errorId": error_id, "timestamp": 0}}))
    }

    fn failed_result(text: &str) -> RpcNotification {
        n(json!({"type": "prompt_result", "id": "1", "agentInvoked": true, "status": "error", "sessionSettled": true,
            "error": {"message": text, "retryable": true, "provider": "openai-codex", "model": "m"}}))
    }

    /// Every sentence about a failure the window is sent, in order (the turn's own error and error notes).
    fn failures(events: &[UiEvent]) -> Vec<String> {
        events
            .iter()
            .filter_map(|e| match e {
                UiEvent::PromptResult { status, error, .. } if status == "error" => error.clone(),
                UiEvent::Note { tone, text, .. } if tone == "error" => Some(text.clone()),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn a_turn_that_gave_up_retrying_says_how_often_it_tried_and_the_providers_words_once() {
        let words = "503 overloaded, key sk-proj-abcdefghijklmnopqrstuvwxyz012345";
        let mut p = projector(true);
        let mut all = p.project(&n(json!({"type": "agent_start"})));
        all.extend(p.project(&failed_message(words, "openai-codex", 135168)));
        all.extend(p.project(&n(json!({"type": "auto_retry_end", "success": false, "attempt": 2, "finalError": words}))));
        all.extend(p.project(&n(json!({"type": "agent_end", "messages": [], "isTerminal": true}))));
        all.extend(p.project(&failed_result(words)));
        all.extend(p.project(&n(json!({"type": "session_settled"}))));
        assert_eq!(failures(&all), vec!["Retry failed after 2 attempts: 503 overloaded, key [hidden]"], "{all:?}");
        // The next turn that fails without a retry does not inherit the count.
        let mut next = p.project(&n(json!({"type": "agent_start"})));
        next.extend(p.project(&failed_message("400 bad request", "openai-codex", 4096)));
        next.extend(p.project(&failed_result("400 bad request")));
        assert_eq!(failures(&next), vec!["400 bad request"]);
    }

    #[test]
    fn a_usage_limit_is_named_with_its_account_and_keeps_the_providers_own_words() {
        let words = "You have hit your ChatGPT usage limit (plus plan). Try again in ~173 min.";
        let mut p = projector(true);
        let mut all = p.project(&failed_message(words, "openai-codex", 4096 | 524_288));
        all.extend(p.project(&n(json!({"type": "agent_end", "messages": [], "isTerminal": true}))));
        all.extend(p.project(&failed_result(words)));
        assert_eq!(failures(&all), vec![format!("Openai-codex account usage limit reached: {words}")]);
    }

    /// A run nobody prompted (a finished helper woke the chat) has no prompt result: its error arrives on its last message only.
    #[test]
    fn a_run_without_a_prompt_that_fails_still_says_why_once() {
        let mut p = projector(true);
        let mut all = p.project(&n(json!({"type": "agent_start"})));
        all.extend(p.project(&failed_message("omp: 401 Unauthorized at /Users/zed_user/x", "anthropic", 4096)));
        all.extend(p.project(&n(json!({"type": "agent_end", "messages": [], "isTerminal": true}))));
        all.extend(p.project(&n(json!({"type": "session_settled"}))));
        all.extend(p.project(&n(json!({"type": "session_settled"}))));
        assert_eq!(failures(&all), vec!["LiOS: 401 Unauthorized at ~/x"], "{all:?}");
    }

    #[test]
    fn a_failed_turn_whose_result_carries_no_words_uses_the_messages_own_and_a_provider_error_about_cost_is_not_the_limit() {
        let mut p = projector(true);
        let mut all = p.project(&failed_message("402 this model costs more credits than you have", "openrouter", 4096));
        all.extend(p.project(&n(json!({"type": "prompt_result", "id": "1", "agentInvoked": true, "status": "error", "sessionSettled": true}))));
        assert_eq!(failures(&all), vec!["402 this model costs more credits than you have"]);
        let result = p.project(&failed_result("402 this model costs more credits than you have"));
        assert!(matches!(&result[0], UiEvent::PromptResult { status, error: Some(_), .. } if status == "error"), "the provider said it, not the spend limit: {result:?}");
    }
}
