//! The live steps of the one helper whose chat is open. The engine sends every helper's events; only the watched one's are translated and masked, as the
//! main chat's are. What each helper is writing and running just now is kept (raw, in memory, one frame each), so that a chat opened in the middle misses none of it.

use std::collections::HashMap;

use serde_json::{Value, json};

use crate::{projector::Projector, ui_event::UiEvent};

#[derive(Default)]
struct Live {
    /// The newest frame of the message being written: it holds the whole message so far.
    message: Option<Value>,
    /// Of each running step: its start, and the newest word of what it printed.
    tools: Vec<(String, Value, Option<Value>)>,
}

#[derive(Default)]
pub(crate) struct HelperWatch {
    live: HashMap<String, Live>,
    watched: Option<(String, Projector)>,
}

/// The web pages one finished step of a helper read or found, for the count under the job's answer: the helpers' own chats are not the chat's.
pub(crate) fn pages(event: &Value) -> Vec<crate::sources::Source> {
    if event["type"] != "tool_execution_end" || event["isError"] == true {
        return Vec::new();
    }
    let details = &event["result"]["details"];
    let web = |url: &Value| url.as_str().filter(|u| u.starts_with("https://") || u.starts_with("http://")).map(str::to_owned);
    let one = |name: Option<&str>, url: String, kind: &str| crate::sources::Source { name: name.map(str::trim).filter(|n| !n.is_empty()).unwrap_or(&url).chars().take(200).collect(), as_of: None, url: Some(url), kind: Some(kind.to_owned()) };
    match event["toolName"].as_str() {
        Some("web_search") => details["response"]["sources"].as_array().into_iter().flatten().filter_map(|s| Some(one(s["title"].as_str(), web(&s["url"])?, "web"))).take(20).collect(),
        Some("read") if !["failed", "blocked"].contains(&details["method"].as_str().unwrap_or_default()) => web(&details["finalUrl"]).or_else(|| web(&details["url"])).map(|url| one(None, url, "page")).into_iter().collect(),
        _ => Vec::new(),
    }
}

impl HelperWatch {
    /// One event of a helper. What the window is to hear of it: nothing, unless that helper is watched.
    pub(crate) fn heard(&mut self, id: &str, event: &Value) -> Vec<UiEvent> {
        let live = self.live.entry(id.to_owned()).or_default();
        let call = || event.get("toolCallId").and_then(Value::as_str).unwrap_or_default();
        match event.get("type").and_then(Value::as_str) {
            Some("message_update") => live.message = Some(event.clone()),
            Some("message_start" | "message_end" | "agent_end") => live.message = None,
            Some("tool_execution_start") => live.tools.push((call().to_owned(), event.clone(), None)),
            Some("tool_execution_update") => {
                if let Some(tool) = live.tools.iter_mut().find(|t| t.0 == call()) {
                    tool.2 = Some(event.clone());
                }
            }
            Some("tool_execution_end") => live.tools.retain(|t| t.0 != call()),
            _ => {}
        }
        match self.watched.as_mut() {
            Some((watched, projector)) if watched == id => shown(projector, id, event),
            _ => Vec::new(),
        }
    }

    /// The helper is over.
    pub(crate) fn ended(&mut self, id: &str) {
        self.live.remove(id);
        self.watched.take_if(|(watched, _)| watched == id);
    }

    /// From now on this helper is watched, or none. What it is in the middle of comes first.
    pub(crate) fn watch(&mut self, id: Option<&str>, projector: impl FnOnce() -> Projector) -> Vec<UiEvent> {
        // Asked again for the one already watched, nothing is said twice.
        if id.is_some() && self.watched.as_ref().map(|(w, _)| w.as_str()) == id {
            return Vec::new();
        }
        self.watched = id.map(|id| (id.to_owned(), projector()));
        let Some((id, projector)) = self.watched.as_mut() else { return Vec::new() };
        let Some(live) = self.live.get(id.as_str()) else { return Vec::new() };
        let mut out = Vec::new();
        for (_, start, update) in &live.tools {
            for event in std::iter::once(start).chain(update) {
                out.extend(shown(projector, id, event));
            }
        }
        for event in live.message.iter().flat_map(so_far) {
            out.extend(shown(projector, id, &event));
        }
        out
    }
}

/// The message as far as it is, as one piece for each block of thought or answer.
fn so_far(frame: &Value) -> Vec<Value> {
    let content = frame.pointer("/message/content").and_then(Value::as_array);
    content
        .into_iter()
        .flatten()
        .enumerate()
        .filter_map(|(index, block)| {
            let (kind, key) = match block.get("type").and_then(Value::as_str)? {
                "thinking" => ("thinking_delta", "thinking"),
                "text" => ("text_delta", "text"),
                _ => return None,
            };
            let mut piece = frame.clone();
            piece["assistantMessageEvent"] = json!({"type": kind, "contentIndex": index, "delta": block.get(key)?});
            Some(piece)
        })
        .collect()
}

fn shown(projector: &mut Projector, id: &str, event: &Value) -> Vec<UiEvent> {
    let Ok(notification) = omp_rpc::RpcNotification::from_value(event.clone()) else { return Vec::new() };
    projector
        .project(&notification)
        .into_iter()
        // Its own lines only: what a helper's turn says of the chat's state is not the chat's.
        .filter(|e| matches!(e, UiEvent::AssistantDelta { .. } | UiEvent::ThinkingDelta { .. } | UiEvent::ToolStart { .. } | UiEvent::ToolUpdate { .. } | UiEvent::ToolEnd { .. } | UiEvent::ToolDraft { .. }))
        .map(|event| UiEvent::HelperEvent { id: id.to_owned(), event: Box::new(event) })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(events: &[UiEvent]) -> String {
        serde_json::to_string(events).unwrap()
    }

    fn update(text: &str, delta: &str) -> Value {
        json!({"type": "message_update", "messageId": "m1",
            "message": {"role": "assistant", "content": [{"type": "text", "text": text}], "api": "x", "provider": "p", "model": "m", "stopReason": "stop", "timestamp": 0,
                "usage": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 0, "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}}},
            "assistantMessageEvent": {"type": "text_delta", "contentIndex": 0, "delta": delta}})
    }

    #[test]
    fn a_helper_opened_in_the_middle_misses_nothing_and_shows_no_key() {
        let projector = || Projector::new(std::path::Path::new("/work/proj"), crate::chat_policy::ChatControls::default());
        let mut watch = HelperWatch::default();
        assert!(watch.heard("H", &json!({"type": "tool_execution_start", "toolCallId": "c1", "toolName": "bash", "args": {"command": "make"}})).is_empty(), "not watched");
        watch.heard("H", &json!({"type": "tool_execution_update", "toolCallId": "c1", "toolName": "bash", "args": {}, "partialResult": {"content": [{"type": "text", "text": "PRINTED-BEFORE\nlast"}]}}));
        watch.heard("H", &update("The key is sk-proj-abcdefghijklmnopqrstuvwxyz012345 and ", "and "));
        let opened = words(&watch.watch(Some("H"), projector));
        assert!(opened.contains("PRINTED-BEFORE") && opened.contains("The key is") && !opened.contains("sk-proj-abc"), "{opened}");
        assert!(watch.watch(Some("H"), projector).is_empty(), "asked again, nothing comes twice");
        let more = words(&watch.heard("H", &update("The key is … more ", "more ")));
        assert!(more.contains("more") && !more.contains("The key"), "{more}");
        assert!(watch.watch(None, projector).is_empty());
        assert!(watch.heard("H", &update("x ", "x ")).is_empty(), "closed, so nothing");
        // Closed and opened again at once, in that order.
        watch.watch(None, projector);
        assert!(!watch.watch(Some("H"), projector).is_empty());
        watch.ended("H");
        assert!(watch.heard("H", &update("y ", "y ")).is_empty(), "a helper that is over is watched no more");
    }
}
