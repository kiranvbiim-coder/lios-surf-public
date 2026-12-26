//! How a turn ends, as omp shows it: what went wrong in the provider's own words, and what the turn took.
//!
//! * The error (omp `modes/controllers/event-controller.ts`, `auto_retry_end`, and `ui/transcript/messages/assistant-message.tsx`): after retries
//!   `Retry failed after 2 attempts: <words>`; a usage limit names the account; otherwise the provider's words alone. A run nobody prompted (a
//!   finished helper woke the chat) has no prompt result, so its error is a line of its own.
//! * The usage (omp `modes/view-model/overlays/usage-row.ts`, `TurnUsageTally`): time from the person's message to the answer's end, the tokens
//!   sent and written (what was read from the cache is not counted) and the cost, over every request of the turn.

use serde_json::Value;

use crate::ui_event::UiEvent;

/// Bits of the engine's `errorId` (`ai/src/error/`): the id is a class of error; the class is a usage limit; the turn was stopped on purpose.
const CLASSED: u64 = 4096;
const USAGE_LIMIT: u64 = 524_288;
const SILENT_ABORT: u64 = 33_554_432;

/// What a finished turn took.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnTook {
    /// Unknown when nobody's message began the turn.
    pub elapsed_ms: Option<u64>,
    pub input: u64,
    pub output: u64,
    pub cost: f64,
}

/// Adds up a turn, live or from a saved chat.
#[derive(Clone, Default)]
pub struct Tally {
    began: Option<f64>,
    /// When the last answer was done, and when the last run was over (a run that is only being tried again is not).
    answered: Option<f64>,
    ended: Option<f64>,
    sums: TurnTook,
}

impl Tally {
    fn run_ended(&mut self) {
        self.ended = self.answered;
    }

    /// A run that began with no message of its own does not count from the last one's.
    fn run_started(&mut self) {
        if self.began.zip(self.ended).is_some_and(|(began, ended)| began < ended) {
            self.began = None;
        }
    }

    /// Takes the next message. The turn's sum comes back with the answer that ends it.
    pub fn message(&mut self, message: &Value) -> Option<TurnTook> {
        let text = |key: &str| message.get(key).and_then(Value::as_str);
        let flag = |key: &str| message.get(key).and_then(Value::as_bool) == Some(true);
        let at = message.get("timestamp").and_then(Value::as_f64);
        match text("role")? {
            "user" if text("attribution") != Some("agent") => self.begin(at),
            "developer" if flag("synthetic") => self.begin(at.filter(|_| flag("userInitiated"))),
            "custom" if matches!(text("customType"), Some("skill-prompt" | "btw-inject" | "collab-prompt")) && text("attribution") == Some("user") => self.begin(at),
            "assistant" => return self.answer(message),
            _ => {}
        }
        None
    }

    fn begin(&mut self, at: Option<f64>) {
        self.began = at;
        self.sums = TurnTook::default();
    }

    fn answer(&mut self, message: &Value) -> Option<TurnTook> {
        let n = |pointer: &str| message.pointer(pointer).and_then(Value::as_f64).unwrap_or(0.0);
        self.sums.input += (n("/usage/input") + n("/usage/cacheWrite") + n("/usage/orchestration/input")) as u64;
        self.sums.output += (n("/usage/output") + n("/usage/orchestration/output")) as u64;
        self.sums.cost += n("/usage/cost/total");
        if message.get("stopReason").and_then(Value::as_str) == Some("toolUse") {
            return None;
        }
        let done = message.get("completedAt").and_then(Value::as_f64);
        self.answered = done.or(self.answered);
        let mut took = std::mem::take(&mut self.sums);
        took.elapsed_ms = self.began.zip(done).map(|(began, done)| done - began).filter(|ms| *ms > 0.0).map(|ms| ms.round() as u64);
        (took.input + took.output > 0 || took.cost > 0.0).then_some(took)
    }
}

struct Failure {
    words: String,
    provider: Option<String>,
    usage_limit: bool,
}

impl Failure {
    fn limit(&self) -> Option<String> {
        let whose = self.provider.as_deref().map_or("Account".to_owned(), |p| format!("{} account", capitalised(p)));
        self.usage_limit.then(|| format!("{whose} usage limit reached"))
    }
}

#[derive(Default)]
pub(crate) struct TurnEnd {
    tally: Tally,
    failure: Option<Failure>,
    /// How often the engine tried before it gave up.
    attempts: Option<i64>,
    /// The run is over and nothing has said its error yet.
    unsaid: bool,
}

impl TurnEnd {
    /// Follows one engine notification; the events are raw (the projector masks them).
    pub fn observe(&mut self, kind: &str, value: &Value) -> Option<UiEvent> {
        match kind {
            "agent_start" => {
                self.tally.run_started();
                let late = self.unsaid.then(|| self.late_error()).flatten();
                (self.failure, self.attempts, self.unsaid) = (None, None, false);
                late
            }
            "message_start" if value.pointer("/message/role").and_then(Value::as_str) != Some("assistant") => {
                self.tally.message(value.get("message")?);
                None
            }
            "message_end" if value.pointer("/message/role").and_then(Value::as_str) == Some("assistant") => {
                let message = value.get("message")?;
                self.failure = failure_of(message);
                self.tally.message(message).map(|took| UiEvent::TurnTook { took })
            }
            "auto_retry_end" => {
                let failed = value.get("success").and_then(Value::as_bool) != Some(true);
                self.attempts = value.get("attempt").and_then(Value::as_i64).filter(|n| failed && *n > 0);
                None
            }
            "agent_end" => {
                let over = value.get("isTerminal").and_then(Value::as_bool) != Some(false);
                if over {
                    self.tally.run_ended();
                }
                self.unsaid = over && self.failure.is_some();
                None
            }
            "session_settled" => self.unsaid.then(|| self.late_error()).flatten(),
            _ => None,
        }
    }

    fn late_error(&mut self) -> Option<UiEvent> {
        self.unsaid = false;
        self.words(None).map(|text| UiEvent::Note { tone: "error".into(), source: "error".into(), text, detail: None, replaces: false })
    }

    /// The error of a turn that failed, given what its result says; saying it settles it.
    pub fn words(&mut self, result: Option<String>) -> Option<String> {
        self.unsaid = false;
        let (failure, attempts) = (self.failure.take(), self.attempts.take());
        let words = result.or_else(|| failure.as_ref().map(|f| f.words.clone()));
        if let Some(n) = attempts {
            return Some(format!("Retry failed after {n} attempts: {}", words.as_deref().unwrap_or("Unknown error")));
        }
        let words = words?;
        Some(match failure.and_then(|f| f.limit()) {
            Some(limit) => format!("{limit}: {words}"),
            None => words,
        })
    }

    /// Whose usage limit the last request ran into, when that is why it failed.
    pub fn limit(&self) -> Option<String> {
        self.failure.as_ref().and_then(Failure::limit)
    }
}

fn failure_of(message: &Value) -> Option<Failure> {
    if message.get("stopReason").and_then(Value::as_str) != Some("error") {
        return None;
    }
    let id = message.get("errorId").and_then(Value::as_f64).unwrap_or(0.0) as u64;
    let has = |bit: u64| id & CLASSED != 0 && id & bit != 0;
    let words = message.get("errorMessage").and_then(Value::as_str).filter(|m| !m.trim().is_empty())?;
    (!has(SILENT_ABORT)).then(|| Failure { words: words.to_owned(), provider: message.get("provider").and_then(Value::as_str).map(str::to_owned), usage_limit: has(USAGE_LIMIT) })
}

pub(crate) fn capitalised(name: &str) -> String {
    let mut chars = name.chars();
    chars.next().map(|c| c.to_uppercase().collect::<String>() + chars.as_str()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn answer(stop: &str, done: u64, cost: f64) -> Value {
        json!({"role": "assistant", "stopReason": stop, "completedAt": done, "usage": {"input": 100, "output": 20, "cacheRead": 5000, "cacheWrite": 30, "cost": {"total": cost}}})
    }

    #[test]
    fn a_turn_is_timed_from_the_persons_message_and_sums_its_requests_without_what_the_cache_held() {
        let mut t = Tally::default();
        assert_eq!(t.message(&json!({"role": "user", "timestamp": 1_000})), None);
        assert_eq!(t.message(&answer("toolUse", 3_000, 0.25)), None);
        assert_eq!(t.message(&json!({"role": "user", "attribution": "agent", "timestamp": 3_500})), None);
        assert_eq!(t.message(&answer("stop", 7_200, 0.5)), Some(TurnTook { elapsed_ms: Some(6_200), input: 260, output: 40, cost: 0.75 }));
        // A finished helper wakes the chat: nobody's message began this run, so it has sums and no time.
        t.run_ended();
        t.run_started();
        assert_eq!(t.message(&answer("stop", 9_000, 0.0)), Some(TurnTook { elapsed_ms: None, input: 130, output: 20, cost: 0.0 }));
        assert_eq!(t.message(&json!({"role": "assistant", "stopReason": "error", "completedAt": 9_500})), None, "a request that failed took nothing");
    }
}
