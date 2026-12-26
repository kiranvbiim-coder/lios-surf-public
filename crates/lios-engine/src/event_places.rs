//! Every event name the pinned engine can send, and where it goes in the window: drawn, nothing to draw (with the engine source line that says so), or a
//! known difference. A name nobody placed fails the test below, so a new pin cannot bring an event that is dropped without anybody knowing; while the app
//! runs, what is not drawn is counted by name in its log (never what an event says).
//!
//! Line numbers are of the engine's source at 19.8.2, under `packages/coding-agent/src`: EC = `modes/controllers/event-controller.ts`,
//! AM = `ui/transcript/messages/assistant-message.tsx`, RPC = `modes/rpc/rpc-types.ts`.

use std::collections::BTreeMap;

use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Place {
    /// The window shows it (where the engine's own terminal draws it).
    Shown(&'static str),
    /// There is nothing to show, and why.
    Nothing(&'static str),
    /// The engine's terminal, or a program that drives the engine, could show it and the window does not.
    Different(&'static str),
}

/// The place of an event, by its name on the wire. A name inside another is written `outer.inner`: what a `message_update` carries, and what an
/// `extension_ui_request` asks for.
pub fn place(name: &str) -> Option<Place> {
    use Place::{Different, Nothing, Shown};
    Some(match name {
        // ---- The session's own events ----
        "agent_start" => Shown("EC 1859"),
        "agent_end" => Shown("EC 3229; a pause (the engine's agent_pause, EC 3218) arrives under this name with isTerminal false"),
        "turn_start" => Nothing("EC 618: empty handler"),
        "turn_end" => Shown("EC 2398; tokens and cost are taken from it"),
        "message_start" => Nothing("EC 1920: the block is drawn by its first words"),
        "message_update" => Shown("EC 2468; see message_update.*"),
        "message_end" => Shown("EC 2652"),
        "tool_execution_start" => Shown("EC 2858"),
        "tool_execution_update" => Shown("EC 2945"),
        "tool_stream_update" => Different("EC 625: a preview of a change while its call is still being written; the window shows the call's own text as it grows"),
        "tool_execution_end" => Shown("EC 3099"),
        "auto_compaction_start" => Shown("EC 3491"),
        "auto_compaction_end" => Shown("EC 3551"),
        "manual_compaction_start" | "manual_compaction_end" => Shown("EC 638: drawn by the command itself; the event is for hosts like this one"),
        "auto_retry_start" => Shown("EC 3600"),
        "auto_retry_end" => Shown("EC 3656"),
        "cache_warming_start" | "cache_warming_end" => Nothing("EC 645-650: only the footer is refreshed; a billed one is counted"),
        "retry_fallback_applied" => Shown("EC 3738"),
        "retry_fallback_succeeded" => Nothing("EC 652: empty handler"),
        "model_changed" => Shown("EC 658: the footer"),
        "config_warnings_changed" => Shown("modes/interactive-mode.ts 7502: the warnings themselves; the event does not carry them, so the window says that they changed"),
        "advisor_cost_changed" | "advisor_yielded" => Shown("EC 667-675: the footer"),
        "advisor_catchup_start" => Shown("EC 3299"),
        "advisor_catchup_end" => Shown("EC 3322"),
        "ttsr_triggered" => Shown("EC 3747"),
        "todo_reminder" => Shown("EC 3763"),
        "todo_auto_clear" => Shown("EC 3766"),
        "todo_updated" => Different("v19.8.14 wire/events.ts 185: a to-do list changed outside the `todo` tool (by a script, a helper or /todo); the Tasks panel follows only the tool"),
        "irc_message" => Shown("EC 2063"),
        "notice" => Shown("EC 2365"),
        "thinking_level_changed" => Shown("EC 676: the footer"),
        "goal_updated" => Shown("EC 688: empty handler; our goal card follows it"),
        "queue_update" => Shown("EC 693"),
        // ---- What a message_update carries ----
        "message_update.start" => Nothing("AM 445: a message without words draws nothing"),
        "message_update.text_start" | "message_update.text_end" | "message_update.thinking_start" | "message_update.thinking_end" => Nothing("the edge of a block; its words are drawn"),
        "message_update.text_delta" | "message_update.thinking_delta" => Shown("EC 2468"),
        "message_update.image_end" => Shown("AM 637"),
        "message_update.toolcall_start" | "message_update.toolcall_delta" | "message_update.toolcall_end" => Shown("EC 2468"),
        "message_update.done" => Nothing("message_end carries the whole message"),
        "message_update.error" => Nothing("EC 2831: the error is drawn at message_end"),
        // ---- What only a program that drives the engine gets ----
        "ready" => Shown("the chat opens"),
        "prompt_result" => Shown("EC 3656, 2831"),
        "session_settled" => Nothing("RPC 313: only says that nothing can wake the chat any more"),
        "extension_error" => Shown("modes/controllers/extension-ui-controller.ts 1880"),
        "extension_ui_request" => Shown("see extension_ui_request.*"),
        "available_commands_update" => Shown("RPC 267: the list behind \"/\""),
        "subagent_lifecycle" | "subagent_progress" => Shown("the Helpers panel"),
        "subagent_event" => Different("RPC 770: a helper's own chat; the window shows its steps and its last message"),
        "live_phase" | "live_levels" | "live_transcript" => Different("RPC 322-347: the voice button shows only that a call is on, not its words or loudness"),
        "live_end" => Different("RPC 349: a call that ends by itself or fails is not noticed"),
        "dictation_state" | "dictation_transcript" => Different("RPC 353-364: the words appear once the person stops, not while they speak"),
        "dictation_end" => Different("RPC 367: a dictation that ends by itself is not noticed"),
        "dictation_levels" => Different("v19.8.14 wire/frames.ts 122: how loud the microphone hears; the window shows no level"),
        "loop_updated" => Shown("`ui_event::project_raw`: the line over the message box with Pause and Stop (v19.8.14 wire/frames.ts 146)"),
        "btw_delta" | "btw_record" => Shown("RPC 749"),
        "command_output" => Shown("the answer to a slash command"),
        "session_info_update" | "config_update" => Shown("the title and the footer"),
        "rpc_frame_error" => Shown("one line; the engine's terminal has none"),
        // ---- What an extension or the engine asks the window ----
        "extension_ui_request.select" | "extension_ui_request.confirm" | "extension_ui_request.input" | "extension_ui_request.editor" | "extension_ui_request.ask" | "extension_ui_request.form" => Shown("a card"),
        "extension_ui_request.cancel" => Shown("the card goes away"),
        "extension_ui_request.notify" => Shown("a line"),
        "extension_ui_request.setStatus" | "extension_ui_request.setWidget" | "extension_ui_request.setTitle" | "extension_ui_request.set_editor_text" => Shown("beside the message box, and the title"),
        "extension_ui_request.open_url" => Shown("a card with the address"),
        _ => return None,
    })
}

/// The events a chat got and did not draw, by name.
#[derive(Default)]
pub(crate) struct Undrawn(BTreeMap<String, u32>);

impl Undrawn {
    pub fn observe(&mut self, frame: &Value) {
        let text = |pointer: &str| frame.pointer(pointer).and_then(Value::as_str);
        let Some(kind) = text("/type") else { return self.count("without a name") };
        let inner = match kind {
            "message_update" => text("/assistantMessageEvent/type"),
            "extension_ui_request" => text("/method"),
            _ => None,
        };
        let name = inner.map_or_else(|| kind.to_owned(), |inner| format!("{kind}.{inner}"));
        if matches!(place(&name), None | Some(Place::Different(_))) {
            self.name(&name);
        }
        // One line says that something was too large; what it was is for the log.
        if let ("rpc_frame_error", Some(lost)) = (kind, text("/originalType")) {
            self.name(&format!("{kind}.{lost}"));
        }
    }

    /// A frame of this name came in a shape nobody here can read.
    pub fn unread(&mut self, kind: &str) {
        self.name(&format!("unread.{kind}"));
    }

    /// A name is letters; anything else could be somebody's words.
    fn name(&mut self, name: &str) {
        let plain = name.len() <= 60 && name.bytes().all(|b| b.is_ascii_alphabetic() || matches!(b, b'_' | b'.'));
        self.count(if plain { name } else { "with an odd name" });
    }

    fn count(&mut self, name: &str) {
        if let Some(n) = self.0.get_mut(name) {
            *n += 1;
        } else if self.0.len() < 50 {
            // Bounded: an engine gone wrong must not fill the memory with names.
            self.0.insert(name.to_owned(), 1);
        }
    }

    /// The line for the app's log since the last one, if there is anything to say.
    pub fn line(&mut self) -> Option<String> {
        let seen = std::mem::take(&mut self.0);
        (!seen.is_empty()).then(|| format!("events not drawn: {}", seen.iter().map(|(name, n)| format!("{name} {n}")).collect::<Vec<_>>().join(", ")))
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    /// The names the pin's decoder of `ty` knows, in wire.rs (made from the engine's own schema).
    fn names_of(ty: &str) -> Vec<String> {
        let wire = include_str!("../../../vendor/omp-rpc/src/wire.rs");
        let from = wire.find(&format!("\nimpl {ty} {{")).unwrap_or_else(|| panic!("{ty} is not in wire.rs"));
        let body = &wire[from..from + wire[from..].find("decode(value)").expect("its decoder")];
        let mut names = Vec::new();
        for arm in body.split("Some(").skip(1) {
            let arm = &arm[..arm.find(") =>").unwrap_or(0)];
            names.extend(arm.split('|').filter_map(|n| n.trim().strip_prefix('"')?.strip_suffix('"')).map(str::to_owned));
        }
        names
    }

    #[test]
    fn every_event_of_the_pinned_engine_has_a_place() {
        let mut names = names_of("RpcNotification");
        names.extend(names_of("RpcAgentEvent"));
        let inner = [("message_update", names_of("AssistantMessageEvent")), ("extension_ui_request", names_of("ExtensionUiRequest"))];
        for (outer, list) in &inner {
            assert!(list.len() > 10, "{outer}: {list:?}");
            names.extend(list.iter().map(|n| format!("{outer}.{n}")));
        }
        assert!(names.len() > 100, "the names were not read from wire.rs: {names:?}");
        let lost: Vec<&String> = names.iter().filter(|n| place(n).is_none()).collect();
        assert!(lost.is_empty(), "the engine can send these and nobody said where they go: {lost:?}");
    }

    #[test]
    fn what_is_not_drawn_is_counted_by_name_and_nothing_it_says() {
        let mut seen = Undrawn::default();
        for frame in [
            json!({"type": "agent_start"}),
            json!({"type": "tool_stream_update", "update": "planted words"}),
            json!({"type": "tool_stream_update"}),
            json!({"type": "brand_new", "text": "planted words"}),
            json!({"type": "message_update", "assistantMessageEvent": {"type": "video_end", "content": "planted words"}}),
            json!({"type": "message_update", "assistantMessageEvent": {"type": "text_delta", "delta": "planted words"}}),
            json!({"type": "planted words"}),
        ] {
            seen.observe(&frame);
        }
        assert_eq!(seen.line().unwrap(), "events not drawn: brand_new 1, message_update.video_end 1, tool_stream_update 2, with an odd name 1");
        assert_eq!(seen.line(), None, "each is told once");
    }
}
