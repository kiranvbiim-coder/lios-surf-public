//! Opt-in recording of what the engine sent (test builds only; the whole module is behind the `unverified-engine` feature, so a shipping
//! binary cannot record, and the release gate fails a binary that holds [`ENV`]).
//!
//! `LIOS_RECORD_FRAMES=<file>` makes the event pump write every frame it receives, before it is projected, as one JSON line:
//! `{"t": <ms since the pump started>, "kind": "notification", "frame": {...}}` (or `"kind": "undecodable"` with `raw` and `error`).
//! Every string in a frame goes through the host's own masker first ([`Scrubber`]): secrets hidden, the home folder as `~`, the engine
//! name hidden, paths inside the workspace relative to it. Identifiers are renamed `id1`, `id2`, ... (the same name for the same
//! identifier everywhere in the log), so a log is safe to commit and can be replayed by [`crate::replay`].
//!
//! Streamed text (`*_delta`) is masked the way the window masks it: through one [`StreamMasker`] per stream, so a secret split over two
//! deltas is still hidden. What the masker holds back (an unfinished word) goes out as one extra delta frame when the stream ends. The only
//! lossy rule: the engine's slash-command list (about 0.9 MB, never shown) is cut to its first two entries.

use std::{
    collections::HashMap,
    fs::File,
    io::{BufWriter, Write},
    path::Path,
    time::Instant,
};

use omp_rpc::Event;
use serde_json::{Map, Value, json};

use crate::{display_path::MaskContext, mask_stream::{StreamMasker, mask_text}};

/// The environment variable that switches recording on. A distinctive string the release gate looks for (`scripts/ci/gates.mjs`).
pub const ENV: &str = "LIOS_RECORD_FRAMES";

/// Keys whose string value is a discriminator the projector reads; they are copied as they are.
const KEEP: &[&str] = &["type", "toolName", "method", "role", "stopReason", "status", "api", "provider", "model"];

fn is_id_key(key: &str) -> bool {
    key == "id" || key.ends_with("Id") || key == "ids"
}

/// Masks one frame at a time.
pub struct Scrubber {
    ctx: MaskContext,
    /// The machine's temp folder (as written and as resolved), shown as `/tmp`: a test's folders live there and the name is no one's business.
    temp: Vec<String>,
    ids: HashMap<String, String>,
    streams: HashMap<String, (StreamMasker, Value)>,
}

impl Scrubber {
    pub fn new(ctx: MaskContext) -> Self {
        let base = std::env::temp_dir();
        let mut temp: Vec<String> = [Some(base.clone()), base.canonicalize().ok()].into_iter().flatten().map(|p| p.to_string_lossy().trim_end_matches('/').to_owned()).filter(|p| p.len() > 4).collect();
        temp.sort_by_key(|p| std::cmp::Reverse(p.len()));
        temp.dedup();
        Self { ctx, temp, ids: HashMap::new(), streams: HashMap::new() }
    }

    fn rename(&mut self, id: &str) -> String {
        let next = self.ids.len() + 1;
        self.ids.entry(id.to_owned()).or_insert_with(|| format!("id{next}")).clone()
    }

    fn value(&mut self, key: Option<&str>, value: &Value) -> Value {
        match value {
            Value::String(text) => match key {
                Some(k) if is_id_key(k) => Value::String(self.rename(text)),
                Some(k) if KEEP.contains(&k) => Value::String(text.clone()),
                _ => Value::String(self.text(text)),
            },
            Value::Array(items) => Value::Array(items.iter().map(|v| self.value(key.filter(|k| is_id_key(k)), v)).collect()),
            // A picture is no text to mask, and masked it is no picture any more. Anything that is not one is masked like the rest.
            Value::Object(map) if crate::ui_event::picture(value).is_some() => Value::Object(map.clone()),
            Value::Object(map) => Value::Object(map.iter().map(|(k, v)| (k.clone(), self.value(Some(k), v))).collect::<Map<_, _>>()),
            other => other.clone(),
        }
    }

    /// The streamed piece a frame carries: where it sits and a key that names its stream.
    fn delta_of(frame: &Value) -> Option<(String, &'static str)> {
        let inner = frame.get("assistantMessageEvent")?;
        let kind = inner.get("type")?.as_str()?;
        if !kind.ends_with("_delta") || inner.get("delta")?.as_str().is_none() {
            return None;
        }
        let message = frame.get("messageId").and_then(Value::as_str).unwrap_or("");
        let index = inner.get("contentIndex").map(Value::to_string).unwrap_or_default();
        Some((format!("{message}/{kind}/{index}"), "assistantMessageEvent"))
    }

    /// The masked frames for one engine frame: first the held-back remainder of any stream that this frame ends, then the frame.
    pub fn frames(&mut self, frame: &Value) -> Vec<Value> {
        let frame = &crate::mask_value::hide_named(frame);
        let mut out = Vec::new();
        let current = Self::delta_of(frame).map(|(k, _)| k);
        let ended: Vec<String> = self.streams.keys().filter(|k| Some(k.as_str()) != current.as_deref()).cloned().collect();
        for key in ended {
            if let Some((mut masker, template)) = self.streams.remove(&key) {
                let rest = masker.finish();
                if !rest.is_empty() {
                    let mut extra = template;
                    extra["assistantMessageEvent"]["delta"] = Value::String(rest);
                    out.push(extra);
                }
            }
        }
        let mut masked = self.value(None, frame);
        // The one lossy rule: the engine's list of slash commands is about 0.9 MB and nothing in the window is made from it, so a log keeps
        // its first two entries (still a valid frame).
        if masked.get("type").and_then(Value::as_str) == Some("available_commands_update") {
            if let Some(commands) = masked.get_mut("commands").and_then(Value::as_array_mut) {
                commands.truncate(2);
            }
        }
        if let Some(key) = current {
            let delta = frame["assistantMessageEvent"]["delta"].as_str().unwrap_or_default();
            let (masker, template) = self.streams.entry(key).or_insert_with(|| (StreamMasker::new(self.ctx.clone()), Value::Null));
            let shown = masker.push(delta);
            masked["assistantMessageEvent"]["delta"] = Value::String(shown);
            // The frame also carries the message so far; that text is judged whole, as above. Only the delta needs the stream rule.
            *template = masked.clone();
        }
        out.push(masked);
        out
    }

    /// The remainders of every stream still open (the pump has ended).
    pub fn finish(&mut self) -> Vec<Value> {
        let keys: Vec<String> = self.streams.keys().cloned().collect();
        let mut out = Vec::new();
        for key in keys {
            if let Some((mut masker, mut template)) = self.streams.remove(&key) {
                let rest = masker.finish();
                if !rest.is_empty() {
                    template["assistantMessageEvent"]["delta"] = Value::String(rest);
                    out.push(template);
                }
            }
        }
        out
    }

    fn raw(&mut self, raw: &Value) -> Value {
        self.value(None, &crate::mask_value::hide_named(raw))
    }

    fn text(&self, text: &str) -> String {
        let mut masked = mask_text(text, &self.ctx);
        for prefix in &self.temp {
            masked = masked.replace(prefix.as_str(), "/tmp");
        }
        masked
    }
}

/// Writes the log. Created by the pump when [`ENV`] is set.
pub struct FrameRecorder {
    out: BufWriter<File>,
    start: Instant,
    scrubber: Scrubber,
}

impl FrameRecorder {
    /// `Some` when [`ENV`] names a file (created, or truncated: one recording per file).
    pub fn from_env(project: &Path) -> Option<Self> {
        let path = std::env::var_os(ENV).filter(|p| !p.is_empty())?;
        let file = File::create(&path).ok()?;
        let mut recorder = Self { out: BufWriter::new(file), start: Instant::now(), scrubber: Scrubber::new(MaskContext::new(project)) };
        recorder.line(&json!({"t": 0, "kind": "meta", "format": 1, "masked": true}));
        Some(recorder)
    }

    fn line(&mut self, value: &Value) {
        // ignored: a recording is made for a test, which misses the line when it reads it
        let _ = writeln!(self.out, "{value}").and_then(|()| self.out.flush());
    }

    fn at(&self) -> u64 {
        self.start.elapsed().as_millis() as u64
    }

    /// One frame as the pump received it.
    pub fn record(&mut self, event: &Event) {
        let t = self.at();
        match event {
            Event::Notification(notification) => {
                let Ok(frame) = serde_json::to_value(notification) else { return };
                for masked in self.scrubber.frames(&frame) {
                    self.line(&json!({"t": t, "kind": "notification", "frame": masked}));
                }
            }
            Event::Undecodable { raw, error } => {
                let masked = self.scrubber.raw(raw);
                let error = self.scrubber.text(error);
                self.line(&json!({"t": t, "kind": "undecodable", "raw": masked, "error": error}));
            }
            // A response nobody was waiting for: the pump ignores it, so it is not part of what the window can show.
            Event::UnmatchedResponse(_) => {}
        }
    }
}

impl Drop for FrameRecorder {
    fn drop(&mut self) {
        let t = self.at();
        for frame in self.scrubber.finish() {
            self.line(&json!({"t": t, "kind": "notification", "frame": frame}));
        }
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use serde_json::json;

    use super::*;

    fn scrubber() -> Scrubber {
        Scrubber::new(MaskContext::with_home(Path::new("/Users/zed_user/proj"), Some("/Users/zed_user")))
    }

    fn delta(id: &str, text: &str) -> Value {
        json!({"type": "message_update", "messageId": id, "assistantMessageEvent": {"type": "text_delta", "contentIndex": 0, "delta": text}})
    }

    #[test]
    fn strings_are_masked_and_discriminators_and_ids_are_kept_usable() {
        let mut s = scrubber();
        let frame = json!({"type": "tool_execution_start", "toolCallId": "call_9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08", "toolName": "read",
            "args": {"path": "/Users/zed_user/proj/src/a.rs", "note": "key sk-proj-abcdefghijklmnopqrstuvwxyz012345 in /Users/zed_user/secretplan/x via omp"}});
        let [out] = s.frames(&frame).try_into().unwrap();
        let text = out.to_string();
        for leak in ["zed_user", "sk-proj", "9f86d081", "omp "] {
            assert!(!text.contains(leak), "{leak}: {text}");
        }
        assert!(text.contains("~/secretplan/x"), "the home folder is shown as ~ and the rest of the path stays as the engine wrote it: {text}");
        assert_eq!(out["type"], "tool_execution_start");
        assert_eq!(out["toolName"], "read");
        assert_eq!(out["args"]["path"], "src/a.rs");
        assert_eq!(out["toolCallId"], "id1");
        let end = s.frames(&json!({"type": "tool_execution_end", "toolCallId": "call_9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"}));
        assert_eq!(end[0]["toolCallId"], "id1", "the same identifier keeps the same name");
    }

    #[test]
    fn a_picture_stays_a_picture_and_words_in_its_place_are_masked() {
        let mut s = scrubber();
        let image = json!({"type": "image", "mimeType": "image/png", "data": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABXvMqOgAAAABJRU5ErkJggg=="});
        assert_eq!(s.frames(&json!({"type": "x", "content": [image]}))[0]["content"][0], image);
        let words = s.frames(&json!({"type": "x", "content": [{"type": "image", "mimeType": "image/png", "data": "in /Users/zed_user/x: sk-proj-abcdefghijklmnopqrstuvwxyz012345"}]}))[0].to_string();
        assert!(!words.contains("zed_user") && !words.contains("sk-proj"), "{words}");
    }

    #[test]
    fn a_secret_under_a_name_is_not_in_a_recorded_log() {
        let mut s = scrubber();
        let frame = json!({"type": "tool_execution_start", "toolCallId": "c", "toolName": "x", "args": {"password": "plantedvalue", "token": 48151623, "env": [{"name": "API_KEY", "value": "plantedvalue"}], "argv": ["--token", "plantedvalue"], "maxTokens": 4096}});
        let text = s.frames(&frame)[0].to_string();
        assert!(!text.contains("plantedvalue") && !text.contains("48151623") && text.contains("4096"), "{text}");
    }

    #[test]
    fn a_secret_split_over_two_deltas_is_hidden_and_nothing_is_lost() {
        let mut s = scrubber();
        let mut shown = String::new();
        for piece in ["the key is sk-proj-abcdefghijkl", "mnopqrstuvwxyz012345 and then words ", "end"] {
            for f in s.frames(&delta("m1", piece)) {
                shown.push_str(f["assistantMessageEvent"]["delta"].as_str().unwrap());
            }
        }
        for f in s.finish() {
            shown.push_str(f["assistantMessageEvent"]["delta"].as_str().unwrap());
        }
        assert!(!shown.contains("sk-proj") && !shown.contains("mnopqrst"), "{shown}");
        assert!(shown.contains("the key is") && shown.contains("and then words") && shown.ends_with("end"), "{shown}");
    }

    #[test]
    fn a_stream_that_ends_is_flushed_before_the_frame_that_ended_it() {
        let mut s = scrubber();
        let first = s.frames(&delta("m1", "last words"));
        let out = s.frames(&json!({"type": "message_end", "messageId": "m1"}));
        assert_eq!(out.len(), 2, "{out:?}");
        let said = |f: &Value| f["assistantMessageEvent"]["delta"].as_str().unwrap().to_owned();
        assert_eq!(said(&first[0]) + &said(&out[0]), "last words", "nothing is lost: the held word comes before the frame that ended the stream");
        assert_eq!(out[1]["type"], "message_end");
    }
}
