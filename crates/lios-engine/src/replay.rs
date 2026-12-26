//! Replays a recorded engine log (see [`crate::record`]) through the same projection the event pump uses, and returns the window events
//! with the time each one was made. Test builds only (`unverified-engine`).
//!
//! What it runs is the pump's own parts: [`Projector`] (masking and step shape), the helper tracker, the task and goal tracker, the dialog
//! masking, `OpenUrl` and `Notify`. What it leaves out is what needs a live engine or a person's settings: answering approvals by policy
//! (an approval dialog is shown as the engine asked it, with no card), the spend and request limits, the host's own `Usage` tally, and
//! Suite attribution (a Suite tool is a plain tool here). The pump's quiet-moment timers (400 ms for held reasoning, 250 ms for a held helper
//! snapshot) are applied to the recorded times, so the same log always gives the same events.

use std::time::{Duration, Instant};
use std::path::Path;

use omp_rpc::{RpcAgentEvent as A, RpcNotification};
use serde_json::{Value, json};

use crate::{
    chat_policy::ChatControls,
    display_path::MaskContext,
        helpers::Tracker as Helpers,
    plan::{ToolKind, Tracker as Plan},
    projector::Projector,
    ui_event::UiEvent,
};

/// A window event and the recorded time (ms) it was made at.
#[derive(Debug, Clone)]
pub struct Timed {
    pub t: u64,
    pub event: UiEvent,
}

impl Timed {
    /// The line written to a golden or stream file: exactly what the window is sent (audit-only fields are not serialised), with the one
    /// field that is the replaying computer's own clock, a helper's `elapsedMs`, set to 0.
    pub fn line(&self) -> Value {
        let mut event = serde_json::to_value(&self.event).unwrap_or(Value::Null);
        if let Some(helpers) = event.get_mut("helpers").and_then(Value::as_array_mut) {
            for helper in helpers {
                helper["elapsedMs"] = json!(0);
            }
        }
        json!({"t": self.t, "event": event})
    }
}

const HELPER_EVERY_MS: u64 = 250;
const REASONING_QUIET_MS: u64 = 400;

pub struct Replayer {
    ctx: MaskContext,
    projector: Projector,
    began: Instant,
    helpers: Helpers,
    plan: Plan,
    last_t: u64,
    last_helper_snapshot: Option<u64>,
    out: Vec<Timed>,
}

impl Replayer {
    /// `project` is the workspace the log was masked against (any folder name: the log holds no absolute path inside it).
    pub fn new(project: &Path) -> Self {
        Self {
            ctx: MaskContext::new(project),
            projector: Projector::new(project, ChatControls::default()),
            began: Instant::now(),
            helpers: Helpers::new(project, |_| false, |_| None),
            plan: Plan::default(),
            last_t: 0,
            last_helper_snapshot: None,
            out: Vec::new(),
        }
    }

    fn send(&mut self, t: u64, event: UiEvent) {
        self.out.push(Timed { t, event });
    }

    fn helper_snapshot(&mut self, t: u64, force: bool) {
        let due = self.last_helper_snapshot.is_none_or(|last| t.saturating_sub(last) >= HELPER_EVERY_MS);
        // Only the log's own times count: the tracker's pace is this computer's clock, and a slow one would send more than the pump did.
        if !(force || due) {
            return;
        }
        if let Some(snapshot) = self.helpers.snapshot(true) {
            self.last_helper_snapshot = Some(t);
            self.send(t, snapshot);
        }
    }

    /// The quiet moments the pump's timers would have fired before the next frame, at their recorded times.
    fn quiet_until(&mut self, t: u64) {
        if self.projector.has_pending() && t.saturating_sub(self.last_t) >= REASONING_QUIET_MS {
            if let Some(event) = self.projector.flush_silence() {
                self.send(self.last_t + REASONING_QUIET_MS, event);
            }
        }
        if self.helpers.is_dirty() && t.saturating_sub(self.last_t) >= HELPER_EVERY_MS {
            let at = self.last_t + HELPER_EVERY_MS;
            self.helper_snapshot(at, true);
        }
    }

    /// One line of a log. Lines that are not engine frames (the meta line) give nothing.
    pub fn feed_line(&mut self, line: &Value) {
        let t = line.get("t").and_then(Value::as_u64).unwrap_or(self.last_t);
        match line.get("kind").and_then(Value::as_str) {
            Some("notification") => {
                let Some(frame) = line.get("frame") else { return };
                self.quiet_until(t);
                match RpcNotification::from_value(frame.clone()) {
                    Ok(notification) => self.notification(t, &notification),
                    Err(_) => self.send(t, UiEvent::Notice { message: crate::projector::UNREADABLE.to_owned() }),
                }
                self.last_t = t;
            }
            Some("undecodable") => {
                self.quiet_until(t);
                let raw = line.get("raw").cloned().unwrap_or(Value::Null);
                let error = line.get("error").and_then(Value::as_str).unwrap_or_default();
                for event in self.projector.undecodable(&raw, error) {
                    self.send(t, event);
                }
                self.last_t = t;
            }
            _ => {}
        }
    }

    fn notification(&mut self, t: u64, notification: &RpcNotification) {
        use omp_rpc::ExtensionUiRequest as X;
        if let RpcNotification::ExtensionUiRequest(request) = notification {
            // The host's own question before a tool runs: the pump answers it itself and the window never hears of it.
            if matches!(request, X::Input(asked) if asked.title == crate::tool_gate::TITLE) {
                return;
            }
            if let Some((id, dialog)) = crate::engine::dialog_for(request, "") {
                let dialog = dialog.masked(&self.ctx);
                self.send(t, UiEvent::Dialog { id, dialog });
            } else if let X::Cancel(cancel) = request {
                self.send(t, UiEvent::DialogClosed { id: cancel.target_id.clone() });
            } else if let X::OpenUrl(open) = request {
                self.send(t, UiEvent::OpenUrl { url: open.url.clone(), instructions: open.instructions.clone() });
            } else if let Some(event) = crate::engine_notes::ui_request_event(request, &self.ctx) {
                self.send(t, event);
            } else if crate::engine::blocking_request(request).is_some() {
                self.send(t, UiEvent::Notice { message: "The assistant asked something this window cannot show yet, so it was skipped.".to_owned() });
            }
            return;
        }
        if let RpcNotification::RpcAgentEvent(agent_event) = notification {
            let touched = match agent_event {
                A::ToolExecutionStart(start) => {
                    let kind = ToolKind::Other;
                    self.plan.tool_start(&start.tool_call_id, kind);
                    true
                }
                A::ToolExecutionEnd(end) => {
                    if end.tool_name == "todo" && end.is_error != Some(true) {
                        if let Some(phases) = end.result.as_ref().and_then(|r| r.get("details")).and_then(|d| d.get("phases")) {
                            self.plan.set_tasks(phases);
                        }
                    }
                    self.plan.tool_end(&end.tool_call_id, end.is_error == Some(true));
                    true
                }
                A::TodoAutoClear(_) => {
                    self.plan.clear_tasks();
                    true
                }
                A::GoalUpdated(update) => {
                    self.plan.set_goal(update.goal.clone());
                    true
                }
                _ => false,
            };
            if touched {
                if let Some(snapshot) = self.plan.snapshot(&self.ctx) {
                    self.send(t, snapshot);
                }
            }
        }
        if matches!(notification, RpcNotification::SubagentLifecycle(_) | RpcNotification::SubagentProgress(_)) {
            if let Ok(frame) = serde_json::to_value(notification) {
                let seen = self.helpers.observe(&frame, &Default::default());
                self.helper_snapshot(t, seen.urgent);
            }
        }
        self.projector.set_clock(self.began + Duration::from_millis(t));
        for event in self.projector.project(notification) {
            let ended_early = matches!(&event, UiEvent::PromptResult { status, .. } if status != "completed");
            self.send(t, event);
            if ended_early {
                self.plan.stopped();
                if let Some(snapshot) = self.plan.snapshot(&self.ctx) {
                    self.send(t, snapshot);
                }
            }
        }
        // The pump's own check at the top of its loop: a snapshot held back by the pace limit goes out when it is due.
        if self.helpers.is_dirty() {
            self.helper_snapshot(t, false);
        }
    }

    /// The engine has ended: what reasoning is still held, then the window's closing event.
    pub fn finish(mut self) -> Vec<Timed> {
        let t = self.last_t;
        for event in self.projector.finish() {
            self.send(t, event);
        }
        self.send(t, UiEvent::Closed);
        self.out
    }

    /// The events made so far, taken out.
    pub fn take(&mut self) -> Vec<Timed> {
        std::mem::take(&mut self.out)
    }
}

/// Replays a whole log (its text: one JSON per line).
pub fn replay(log: &str, project: &Path) -> Result<Vec<Timed>, String> {
    let mut replayer = Replayer::new(project);
    for (n, line) in log.lines().enumerate().filter(|(_, l)| !l.trim().is_empty()) {
        let value: Value = serde_json::from_str(line).map_err(|e| format!("line {}: {e}", n + 1))?;
        replayer.feed_line(&value);
    }
    Ok(replayer.finish())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn log(lines: &[Value]) -> String {
        lines.iter().map(|l| l.to_string()).collect::<Vec<_>>().join("\n")
    }

    #[test]
    fn a_tool_step_replays_to_window_events_at_its_recorded_times() {
        let text = log(&[
            json!({"t": 0, "kind": "meta", "format": 1}),
            json!({"t": 5, "kind": "notification", "frame": {"type": "tool_execution_start", "toolCallId": "id1", "toolName": "bash", "args": {"command": "echo hi"}}}),
            json!({"t": 9, "kind": "notification", "frame": {"type": "tool_execution_end", "toolCallId": "id1", "toolName": "bash", "isError": false,
                "result": {"content": [{"type": "text", "text": "hi"}]}}}),
        ]);
        let events = replay(&text, Path::new("/work/p")).unwrap();
        let kinds: Vec<&str> = events.iter().map(|e| match &e.event { UiEvent::ToolStart { .. } => "toolStart", UiEvent::ToolEnd { .. } => "toolEnd", UiEvent::Closed => "closed", _ => "other" }).collect();
        assert_eq!(kinds, ["toolStart", "toolEnd", "closed"], "{events:?}");
        assert_eq!(events[0].t, 5);
    }

    /// What the window is sent for these frames, as JSON.
    fn seen(frames: &[Value]) -> Vec<Value> {
        let lines: Vec<Value> = frames.iter().map(|frame| json!({"t": 0, "kind": "notification", "frame": frame})).collect();
        replay(&log(&lines), Path::new("/work/p")).unwrap().iter().map(|e| serde_json::to_value(&e.event).unwrap()).collect()
    }

    #[test]
    fn a_question_with_a_clock_brings_its_time_and_an_editor_says_that_enter_sends() {
        let ask = |method: &str, more: Value| {
            let mut frame = json!({"type": "extension_ui_request", "id": method, "method": method, "title": "Which?"});
            frame.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
            frame
        };
        let events = seen(&[
            ask("select", json!({"options": ["a", "b"], "timeout": 1500})),
            ask("confirm", json!({"message": "Really?", "timeout": 2500})),
            ask("input", json!({"timeout": 3500})),
            ask("input", json!({})),
            ask("editor", json!({"promptStyle": true})),
            ask("editor", json!({})),
        ]);
        let of = |i: usize, field: &str| events[i]["dialog"][field].clone();
        assert_eq!([0, 1, 2, 3].map(|i| of(i, "timeoutMs")), [json!(1500), json!(2500), json!(3500), Value::Null], "{events:?}");
        assert_eq!([4, 5].map(|i| of(i, "enterSends")), [json!(true), Value::Null], "{events:?}");
    }

    #[test]
    fn the_goal_brings_what_it_has_used_and_what_it_may_use() {
        let goal = |more: Value| {
            let mut goal = json!({"id": "g", "objective": "Tidy the notes", "status": "active", "tokensUsed": 1200, "timeUsedSeconds": 3, "createdAt": 1, "updatedAt": 2});
            goal.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
            json!({"type": "goal_updated", "goal": goal})
        };
        let events = seen(&[goal(json!({"tokenBudget": 5000})), goal(json!({"tokenBudget": 5000, "tokensUsed": 1900})), goal(json!({}))]);
        let of = |i: usize| (events[i]["plan"]["goal"]["tokensUsed"].clone(), events[i]["plan"]["goal"]["tokenBudget"].clone());
        assert_eq!([0, 1, 2].map(of), [(json!(1200), json!(5000)), (json!(1900), json!(5000)), (json!(1200), Value::Null)], "{events:?}");
    }
}
