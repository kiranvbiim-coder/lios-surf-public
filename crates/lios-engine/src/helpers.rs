//! Helpers: the engine's own sub-agents (`task` tool; lifecycle and progress frames at subscription level `progress`), shown as one full
//! snapshot ([`UiEvent::Helpers`]) whenever any helper changes. Design note Q sections 4 and 5.
//!
//! Engine mechanism (omp 19.8.2, `vendor/omp-rpc/src/wire.rs`): `SubagentLifecycleEvent` (4581: started/completed/failed/aborted, `id`,
//! `agent`, `description`), `SubagentProgressEvent` (4587: the raw `AgentProgress` record, which really carries `id`, `status`,
//! `durationMs`, `requests`, `cost`, `tokens`, `recentTools[{tool,args,argsKey,isError}]`, `recentOutput`; `lastIntent` when the
//! model gives them), `cancel_subagent` (3677 area, command). Everything else here is wording, masking and counting.
//!
//! What the engine does and does not do in this pin (proved by `crates/lios-testkit/tests/helpers.rs`): a FINISHED helper's money is in the
//! session's own figure and `--max-cost` stops the parent's next request (measured: 2.40 with a 1.20 parent and a 1.20 helper); the engine
//! has no request limit at all; it runs helpers under yolo with no UI, and no tool call of a helper reaches the host's approval handler.
//! Helpers are the engine's own bundled agents (task, scout, reviewer, security-reviewer, sonic) with their own tool lists and the engine's
//! own limits. The host adds the helpers' running requests and money from the progress frames (so a helper still running counts), shows them,
//! and stops them with Pause AI, an ended licence or the person's Stop.

use std::{
    collections::HashMap,
    time::{Duration, Instant},
};

use serde_json::{Map, Value};

use crate::{
    display_path::MaskContext,
    mask_value::mask_tool_text,
    ui_event::{HELPER_RESULT_CHARS, HELPER_STEPS, HelperStep, HelperView, UiEvent},
};

const JOB_CHARS: usize = 120;
const STEP_CHARS: usize = 160;
const INTENT_CHARS: usize = 160;
const RETRY_CHARS: usize = 120;
/// The most often a snapshot is sent for plain progress; a change of state is sent at once.
pub(crate) const SNAPSHOT_EVERY: Duration = Duration::from_millis(250);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Status {
    Working,
    Waiting,
    Done,
    Stopped,
    Failed,
    /// Team mode only: nothing has happened for a long while, also after it was asked once to carry on.
    Stuck,
}

impl Status {
    fn word(self) -> &'static str {
        match self {
            Self::Working => "working",
            Self::Waiting => "waiting",
            Self::Done => "done",
            Self::Stopped => "stopped",
            Self::Failed => "failed",
            Self::Stuck => "stuck",
        }
    }
    fn live(self) -> bool {
        matches!(self, Self::Working | Self::Waiting | Self::Stuck)
    }
}

struct Helper {
    id: String,
    index: i64,
    agent: String,
    job: String,
    status: Status,
    stop_reason: Option<String>,
    /// The engine's display figures of its last progress frame.
    now: Now,
    /// The helper's newest words, only to tell whether it still moves.
    said: String,
    steps: Vec<HelperStep>,
    started: Instant,
    elapsed_ms: u64,
    result: Option<String>,
    requests: u64,
    cost: f64,
    suite_finance_ok: bool,
    /// When something last happened, whether a step is running now, and whether it was already asked to carry on.
    moved: Instant,
    in_step: bool,
    nudged: bool,
}

#[derive(Default, Clone, PartialEq)]
struct Now {
    tool: Option<String>,
    tool_started_at: Option<u64>,
    intent: Option<String>,
    tokens: u64,
    tool_count: u64,
    context_tokens: Option<u64>,
    context_window: Option<u64>,
    model: Option<String>,
    retry: Option<String>,
}

/// What one engine frame changed, for the host's tally.
#[derive(Debug, Default, Clone, Copy, PartialEq)]
pub(crate) struct Observed {
    pub requests: u64,
    pub cost: f64,
    /// The roster or a helper's state changed in a way worth a snapshot now.
    pub urgent: bool,
}

pub(crate) struct Tracker {
    ctx: MaskContext,
    is_finance: Box<dyn Fn(&str) -> bool + Send>,
    suite_name: Box<dyn Fn(&str) -> Option<String> + Send>,
    helpers: Vec<Helper>,
    dirty: bool,
    last_sent: Option<Instant>,
}

fn one_line(text: &str, chars: usize, ctx: &MaskContext) -> String {
    let masked = mask_tool_text(text, ctx);
    let line = masked.split_whitespace().collect::<Vec<_>>().join(" ");
    shorten_chars(&line, chars)
}

fn shorten_chars(text: &str, chars: usize) -> String {
    if text.chars().count() <= chars {
        return text.to_owned();
    }
    let cut: String = text.chars().take(chars.saturating_sub(1)).collect();
    format!("{cut}\u{2026}")
}

/// The helper's recent words, oldest line first: the engine keeps the newest line at the front (pin `ui/tools/task/rows.ts`, `recentOutputText`).
fn recent_text(value: &Value) -> Option<String> {
    let lines: Vec<&str> = value.as_array()?.iter().rev().filter_map(Value::as_str).collect();
    let text = lines.join("\n").trim().to_owned();
    (!text.is_empty()).then_some(text)
}

/// The engine's own line for a retry (pin `ui/tools/task/rows.ts`): the one it is waiting for, or that it gave up.
fn retry_line(progress: &Map<String, Value>, running: bool, now_ms: u64, ctx: &MaskContext) -> Option<String> {
    let line = |v: &Value| one_line(v.get("errorMessage").and_then(Value::as_str).unwrap_or(""), RETRY_CHARS, ctx);
    let n = |v: &Value, key: &str| v.get(key).and_then(Value::as_u64).unwrap_or(0);
    if let Some(r) = progress.get("retryState").filter(|r| running && r.is_object()) {
        let wait = (n(r, "startedAtMs") + n(r, "delayMs")).saturating_sub(now_ms);
        let wait = if wait == 0 { "now".to_owned() } else { format!("in {}s", wait.div_ceil(1000)) };
        return Some(format!("retrying {}/{} {wait}: {}", n(r, "attempt"), n(r, "maxAttempts"), line(r)));
    }
    let f = progress.get("retryFailure").filter(|f| !running && f.is_object())?;
    let attempts = n(f, "attempt");
    Some(format!("auto-retry gave up after {attempts} {}: {}", if attempts == 1 { "attempt" } else { "attempts" }, line(f)))
}

fn epoch_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

impl Tracker {
    pub fn new(
        project: &std::path::Path,
        is_finance: impl Fn(&str) -> bool + Send + 'static,
        suite_name: impl Fn(&str) -> Option<String> + Send + 'static,
    ) -> Self {
        Self {
            ctx: MaskContext::new(project),
            is_finance: Box::new(is_finance),
            suite_name: Box::new(suite_name),
            helpers: Vec::new(),
            dirty: false,
            last_sent: None,
        }
    }

    /// Helpers at work, and helpers that have ended.
    pub fn counts(&self) -> (usize, usize) {
        let live = self.helpers.iter().filter(|h| h.status.live()).count();
        (live, self.helpers.len() - live)
    }

    /// The names of the helpers that ended with a problem.
    pub fn failed_names(&self) -> Vec<String> {
        self.helpers.iter().filter(|h| h.status == Status::Failed).map(|h| h.id.clone()).collect()
    }

    /// Helpers with no step running, no helper of their own at work and nothing new for `after`: the first time they are to be asked to
    /// carry on (`false`), after as long again they are marked stuck and the person is to be asked (`true`).
    pub fn stalled(&mut self, after: Duration) -> Vec<(String, bool)> {
        let live = self.live_ids();
        let mut out = Vec::new();
        for helper in self.helpers.iter_mut().filter(|h| h.status == Status::Working && !h.in_step && h.moved.elapsed() >= after) {
            let lead_of = format!("{}.", helper.id);
            if live.iter().any(|id| id.starts_with(&lead_of)) {
                continue;
            }
            helper.moved = Instant::now();
            if helper.nudged {
                helper.status = Status::Stuck;
                self.dirty = true;
                out.push((helper.id.clone(), true));
            } else {
                helper.nudged = true;
                out.push((helper.id.clone(), false));
            }
        }
        out
    }

    /// Whether a snapshot is waiting to go out.
    pub fn is_dirty(&self) -> bool {
        self.dirty
    }

    pub fn live_ids(&self) -> Vec<String> {
        self.helpers.iter().filter(|h| h.status.live()).map(|h| h.id.clone()).collect()
    }

    fn slot(&mut self, id: &str, index: i64, agent: &str) -> &mut Helper {
        if let Some(at) = self.helpers.iter().position(|h| h.id == id) {
            return &mut self.helpers[at];
        }
        self.helpers.push(Helper {
            id: id.to_owned(),
            index,
            agent: one_line(agent, 40, &self.ctx),
            job: String::new(),
            status: Status::Working,
            stop_reason: None,
            now: Now::default(),
            said: String::new(),
            steps: Vec::new(),
            started: Instant::now(),
            elapsed_ms: 0,
            result: None,
            requests: 0,
            cost: 0.0,
            suite_finance_ok: false,
            moved: Instant::now(),
            in_step: false,
            nudged: false,
        });
        self.helpers.sort_by_key(|h| h.index);
        let at = self.helpers.iter().position(|h| h.id == id).unwrap_or(0);
        &mut self.helpers[at]
    }

    /// Takes one `subagent_lifecycle` or `subagent_progress` frame (as JSON). `reasons` says why the host stopped a helper, by id
    /// (`"*"` for all), so an aborted helper can say it in words.
    pub fn observe(&mut self, frame: &Value, reasons: &HashMap<String, String>) -> Observed {
        let Some(kind) = frame.get("type").and_then(Value::as_str) else { return Observed::default() };
        let Some(payload) = frame.get("payload") else { return Observed::default() };
        match kind {
            "subagent_lifecycle" => self.lifecycle(payload, reasons),
            "subagent_progress" => self.progress(payload, reasons),
            _ => Observed::default(),
        }
    }

    fn lifecycle(&mut self, payload: &Value, reasons: &HashMap<String, String>) -> Observed {
        let (Some(id), Some(status)) = (payload.get("id").and_then(Value::as_str), payload.get("status").and_then(Value::as_str)) else {
            return Observed::default();
        };
        let index = payload.get("index").and_then(Value::as_i64).unwrap_or(0);
        let agent = payload.get("agent").and_then(Value::as_str).unwrap_or("helper");
        let description = payload.get("description").and_then(Value::as_str).map(str::to_owned);
        let ctx = self.ctx.clone();
        let helper = self.slot(id, index, agent);
        if let Some(text) = description.filter(|t| !t.trim().is_empty()) {
            helper.job = one_line(&text, JOB_CHARS, &ctx);
        }
        Self::settle(helper, status, reasons);
        self.dirty = true;
        Observed { urgent: true, ..Observed::default() }
    }

    fn settle(helper: &mut Helper, status: &str, reasons: &HashMap<String, String>) {
        let reason = || reasons.get(&helper.id).or_else(|| reasons.get("*")).cloned();
        match status {
            // The engine still calls a stuck helper "running"; only new work (below) takes the word back.
            "started" | "running" if helper.status == Status::Stuck => {}
            "started" | "running" => helper.status = Status::Working,
            "pending" => helper.status = Status::Waiting,
            "completed" => helper.status = Status::Done,
            "failed" => helper.status = Status::Failed,
            "aborted" => {
                helper.status = Status::Stopped;
                helper.stop_reason = reason();
            }
            _ => {}
        }
    }

    fn progress(&mut self, payload: &Value, reasons: &HashMap<String, String>) -> Observed {
        let Some(progress) = payload.get("progress").and_then(Value::as_object) else { return Observed::default() };
        let Some(id) = progress.get("id").and_then(Value::as_str) else { return Observed::default() };
        let index = progress.get("index").and_then(Value::as_i64).or_else(|| payload.get("index").and_then(Value::as_i64)).unwrap_or(0);
        let agent = progress.get("agent").and_then(Value::as_str).or_else(|| payload.get("agent").and_then(Value::as_str)).unwrap_or("helper");
        let job_text = payload.get("assignment").and_then(Value::as_str).or_else(|| progress.get("assignment").and_then(Value::as_str)).map(str::to_owned);
        let ctx = self.ctx.clone();
        if !self.helpers.iter().any(|h| h.id == id) {
            self.slot(id, index, agent);
        }
        let pos = self.helpers.iter().position(|h| h.id == id).unwrap_or(0);
        let is_finance = &self.is_finance;
        let suite_name = &self.suite_name;
        let helper = &mut self.helpers[pos];
        let before = (helper.status, helper.steps.len(), helper.now.clone(), helper.result.clone());
        let said_before = std::mem::take(&mut helper.said);
        if helper.job.is_empty() {
            if let Some(text) = job_text {
                helper.job = one_line(&text, JOB_CHARS, &ctx);
            }
        }
        if let Some(status) = progress.get("status").and_then(Value::as_str) {
            Self::settle(helper, status, reasons);
        }
        if let Some(ms) = progress.get("durationMs").and_then(Value::as_u64) {
            helper.elapsed_ms = ms;
        } else if helper.status.live() {
            helper.elapsed_ms = helper.started.elapsed().as_millis() as u64;
        }
        let requests = progress.get("requests").and_then(Value::as_u64).unwrap_or(helper.requests);
        let cost = progress.get("cost").and_then(Value::as_f64).unwrap_or(helper.cost);
        let seen = Observed { requests: requests.saturating_sub(helper.requests), cost: (cost - helper.cost).max(0.0), urgent: false };
        helper.requests = requests.max(helper.requests);
        helper.cost = cost.max(helper.cost);

        helper.steps = steps_of(progress, &ctx, is_finance, suite_name, &mut helper.suite_finance_ok);
        let num = |key: &str| progress.get(key).and_then(Value::as_u64);
        let text = |key: &str, chars: usize| progress.get(key).and_then(Value::as_str).map(|t| one_line(t, chars, &ctx)).filter(|t| !t.is_empty());
        let running = helper.status.live();
        helper.now = Now {
            tool: text("currentTool", STEP_CHARS),
            tool_started_at: num("currentToolStartMs"),
            intent: text("currentToolIntent", INTENT_CHARS).or_else(|| text("lastIntent", INTENT_CHARS)),
            tokens: num("tokens").unwrap_or(helper.now.tokens),
            tool_count: num("toolCount").unwrap_or(helper.now.tool_count),
            context_tokens: num("contextTokens").or(helper.now.context_tokens),
            context_window: num("contextWindow").or(helper.now.context_window),
            model: text("resolvedModel", STEP_CHARS).or_else(|| helper.now.model.clone()),
            retry: retry_line(progress, running, epoch_ms(), &ctx),
        };
        if let Some(output) = progress.get("recentOutput").and_then(recent_text) {
            if helper.status == Status::Done {
                let mut shown = shorten_chars(&mask_tool_text(&output, &ctx), HELPER_RESULT_CHARS);
                if !helper.suite_finance_ok && crate::answer_source::looks_financial(&shown) {
                    let note = format!("\n{}", crate::answer_source::NOT_BY_FINANCE);
                    let room = HELPER_RESULT_CHARS.saturating_sub(note.chars().count());
                    shown = format!("{}{note}", shorten_chars(&shown, room));
                }
                helper.result = Some(shown);
            }
            helper.said = output;
        }
        let after = (helper.status, helper.steps.len(), helper.now.clone(), helper.result.clone());
        let spoke = helper.said != said_before;
        let changed = before != after || seen.requests > 0;
        let helper = &mut self.helpers[pos];
        helper.in_step = progress.get("currentTool").and_then(Value::as_str).is_some();
        if seen.requests > 0 || before.1 != after.1 || before.3 != after.3 || spoke || before.2.intent != after.2.intent || before.2.tool != after.2.tool {
            helper.moved = Instant::now();
            if helper.status == Status::Stuck {
                helper.status = Status::Working;
            }
        }
        let urgent = before.0 != after.0 || before.1 != after.1;
        // The elapsed time moves while it works, so a live helper always has something new to show.
        self.dirty |= changed || self.helpers[pos].status.live();
        Observed { urgent, ..seen }
    }

    /// Marks every helper still running as stopped for `reason` (after the host cancelled them), so the cards are right at once.
    pub fn mark_stopped(&mut self, reason: &str) {
        for helper in self.helpers.iter_mut().filter(|h| h.status.live()) {
            helper.status = Status::Stopped;
            helper.stop_reason = Some(reason.to_owned());
        }
        self.dirty = true;
    }

    /// The full snapshot, if one is due (`force` sends a pending one now).
    pub fn snapshot(&mut self, force: bool) -> Option<UiEvent> {
        if !self.dirty {
            return None;
        }
        if !force && self.last_sent.is_some_and(|t| t.elapsed() < SNAPSHOT_EVERY) {
            return None;
        }
        self.dirty = false;
        self.last_sent = Some(Instant::now());
        Some(UiEvent::Helpers { helpers: self.helpers.iter().map(|h| h.view(one_line(&h.id, 80, &self.ctx))).collect() })
    }
}

impl Helper {
    fn view(&self, name: String) -> HelperView {
        let live = self.status.live();
        HelperView {
            id: self.id.clone(),
            name,
            agent: self.agent.clone(),
            job: if self.job.is_empty() { self.agent.clone() } else { self.job.clone() },
            status: self.status.word().to_owned(),
            stop_reason: self.stop_reason.clone(),
            tool: self.now.tool.clone().filter(|_| live),
            tool_started_at: self.now.tool_started_at.filter(|_| live && self.now.tool.is_some()),
            intent: self.now.intent.clone(),
            tokens: self.now.tokens,
            cost: self.cost,
            tool_count: self.now.tool_count,
            context_tokens: self.now.context_tokens,
            context_window: self.now.context_window,
            model: self.now.model.clone(),
            retry: self.now.retry.clone(),
            steps: self.steps.clone(),
            elapsed_ms: self.elapsed_ms,
            result: self.result.clone(),
            can_stop: live,
        }
    }
}

/// Newest first (as the engine keeps `recentTools`), at most [`HELPER_STEPS`]: the step the helper is on, then the ones it finished. Each step reads as the engine reports it: the tool's name and what it works on, masked.
fn steps_of(
    progress: &Map<String, Value>,
    ctx: &MaskContext,
    is_finance: &dyn Fn(&str) -> bool,
    suite_name: &dyn Fn(&str) -> Option<String>,
    finance_ok: &mut bool,
) -> Vec<HelperStep> {
    let step = |tool: &str, arg: Option<&str>, failed: bool| {
        let on = arg.map(|a| one_line(a, STEP_CHARS, ctx)).filter(|a| !a.is_empty());
        HelperStep { text: on.map_or_else(|| tool.to_owned(), |on| format!("{tool} {on}")), suite: suite_name(tool), failed }
    };
    let mut out = Vec::new();
    if let Some(current) = progress.get("currentTool").and_then(Value::as_str) {
        let arg = progress.get("currentToolArgs").and_then(Value::as_str);
        out.push(step(current, arg, false));
    }
    if let Some(done) = progress.get("recentTools").and_then(Value::as_array) {
        for entry in done {
            let Some(tool) = entry.get("tool").and_then(Value::as_str) else { continue };
            let failed = entry.get("isError").and_then(Value::as_bool).unwrap_or(false);
            if !failed && is_finance(tool) {
                *finance_ok = true;
            }
            out.push(step(tool, entry.get("args").and_then(Value::as_str), failed));
        }
    }
    out.truncate(HELPER_STEPS);
    out
}

/// Why helpers were stopped, in the words the card shows.
pub const REASON_PAUSED: &str = "AI is paused";
pub const REASON_LICENCE: &str = "The licence has ended";
pub(crate) const REASON_LIMIT: &str = "The usage limit was reached";
pub const REASON_PERSON: &str = "You stopped it";

/// Why every running helper must stop right now, if it must: Pause AI, or the product licence has ended.
pub(crate) fn stop_reason(permissions: &crate::approval::Permissions) -> Option<&'static str> {
    let gov = permissions.governance();
    if gov.product_is_lapsed() {
        Some(REASON_LICENCE)
    } else if gov.read_only {
        Some(REASON_PAUSED)
    } else {
        None
    }
}


/// What the host does when the engine asks to start helpers (the `task` tool's approval).
pub(crate) enum StartGate {
    Refuse(&'static str),
    Approve,
    Ask,
}

pub(crate) fn start_gate(permissions: &crate::approval::Permissions) -> StartGate {
    match stop_reason(permissions) {
        Some(REASON_LICENCE) => return StartGate::Refuse("Your licence has ended, so no helper was started."),
        Some(_) => return StartGate::Refuse("The AI is paused, so no helper was started."),
        None => {}
    }
    if permissions.effective_mode() == crate::approval::PermissionMode::Plan {
        return StartGate::Refuse("This chat is read-only, so no helper was started.");
    }
    if permissions.effective_mode() == crate::approval::PermissionMode::Auto { StartGate::Approve } else { StartGate::Ask }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn tracker() -> Tracker {
        Tracker::new(std::path::Path::new("/work"), |_| false, |_| None)
    }

    fn progress(requests: u64, cost: f64, status: &str) -> Value {
        json!({"type": "subagent_progress", "payload": {"index": 0, "agent": "task", "agentSource": "user", "task": "t", "assignment": "look",
            "progress": {"id": "h1", "index": 0, "agent": "task", "status": status, "requests": requests, "cost": cost, "durationMs": 10}}})
    }

    /// The host's request and dollar tallies take each helper's figures as the DIFFERENCE since its last frame, so a repeated frame or an
    /// out-of-date one never counts twice and the totals the engine reports (which are running totals per helper) add up exactly.
    #[test]
    fn a_helpers_running_totals_are_counted_once() {
        let mut t = tracker();
        let none = HashMap::new();
        let (mut requests, mut cost) = (0, 0.0);
        for (r, c, status) in [(1, 0.5, "running"), (1, 0.5, "running"), (3, 1.25, "running"), (2, 1.0, "running"), (3, 1.25, "completed")] {
            let seen = t.observe(&progress(r, c, status), &none);
            requests += seen.requests;
            cost += seen.cost;
        }
        assert_eq!(requests, 3);
        assert!((cost - 1.25).abs() < 1e-9, "{cost}");
    }

    #[test]
    fn two_helpers_are_counted_separately_and_a_stop_reason_names_each_card() {
        let mut t = tracker();
        let mut other = progress(4, 2.0, "running");
        other["payload"]["progress"]["id"] = json!("h2");
        other["payload"]["progress"]["index"] = json!(1);
        let none = HashMap::new();
        let a = t.observe(&progress(2, 1.0, "running"), &none);
        let b = t.observe(&other, &none);
        assert_eq!((a.requests, b.requests), (2, 4));
        let mut reasons = HashMap::new();
        reasons.insert("*".to_owned(), REASON_PAUSED.to_owned());
        t.observe(&json!({"type": "subagent_lifecycle", "payload": {"id": "h1", "agent": "task", "agentSource": "user", "status": "aborted", "index": 0}}), &reasons);
        let Some(UiEvent::Helpers { helpers }) = t.snapshot(true) else { panic!("a snapshot was due") };
        let first = helpers.iter().find(|h| h.id == "h1").unwrap();
        assert_eq!((first.status.as_str(), first.stop_reason.as_deref()), ("stopped", Some("AI is paused")));
        assert_eq!(helpers.iter().find(|h| h.id == "h2").unwrap().status, "working");
    }

    #[test]
    fn a_helpers_steps_read_as_the_engine_words_them_the_tool_and_what_it_works_on_masked() {
        let ctx = MaskContext::new(std::path::Path::new("/work"));
        let progress = json!({
            "currentTool": "read", "currentToolArgs": "/work/notes.txt",
            "recentTools": [{"tool": "bash", "args": "curl -H 'X-Api-Key: planted99value' https://example.com", "isError": false}, {"tool": "grep", "args": "TODO", "isError": true}, {"tool": "ls"}]
        });
        let mut ok = false;
        let steps = steps_of(progress.as_object().unwrap(), &ctx, &|_| false, &|_| None, &mut ok);
        let texts: Vec<_> = steps.iter().map(|s| s.text.as_str()).collect();
        assert_eq!(texts[0], "read notes.txt");
        assert!(texts[1].starts_with("bash curl -H 'X-Api-Key: [hidden]") && !texts[1].contains("planted99value"), "{texts:?}");
        assert!(texts[2] == "grep TODO" && steps[2].failed && texts[3] == "ls", "the engine's order, newest first: {texts:?}");
    }

    #[test]
    fn a_helpers_step_hides_a_secret_named_in_its_arguments() {
        let ctx = MaskContext::new(std::path::Path::new("/work"));
        for args in [r#"{"password": {"now": "plantedvalue"}}"#, r#"{"name":"API_KEY","value":"plantedvalue"}"#, r#"["--token","plantedvalue"]"#, r#"{"cookie":"plantedvalue"}"#] {
            let progress = json!({"currentTool": "mcp__a_b", "currentToolArgs": args, "recentTools": [{"tool": "x", "args": args}]});
            let steps = steps_of(progress.as_object().unwrap(), &ctx, &|_| false, &|_| None, &mut false);
            assert_eq!(steps.len(), 2);
            assert!(steps.iter().all(|s| !s.text.contains("plantedvalue")), "{args}: {steps:?}");
        }
    }

    /// The same for the helper's job, its intent, the engine's line about a retry and the helper's answer: a word pattern cannot tell this value from any other.
    #[test]
    fn a_helpers_words_hide_a_secret_named_in_them() {
        let mut t = tracker();
        let none = HashMap::new();
        let said = r#"{"password": "plantedvalue", "rows": 3}"#;
        let mut frame = progress(1, 0.0, "running");
        let p = &mut frame["payload"]["progress"];
        for (k, v) in [("lastIntent", json!(said)), ("retryState", json!({"attempt": 1, "maxAttempts": 3, "errorMessage": said}))] { p[k] = v; }
        frame["payload"]["assignment"] = json!(said);
        t.observe(&frame, &none);
        let Some(UiEvent::Helpers { helpers }) = t.snapshot(true) else { panic!("a snapshot was due") };
        let h = &helpers[0];
        for (field, text) in [("job", Some(h.job.as_str())), ("intent", h.intent.as_deref()), ("retry", h.retry.as_deref())] {
            assert!(text.is_some_and(|t| t.contains("[hidden]") && t.contains("rows") && !t.contains("plantedvalue")), "{field}: {text:?}");
        }
        let p = &mut frame["payload"]["progress"];
        p["status"] = json!("completed");
        p["recentOutput"] = json!([said]);
        t.observe(&frame, &none);
        let Some(UiEvent::Helpers { helpers }) = t.snapshot(true) else { panic!("a snapshot was due") };
        assert!(helpers[0].result.as_deref().is_some_and(|t| t.contains("[hidden]") && t.contains("rows") && !t.contains("plantedvalue")), "{:?}", helpers[0].result);
    }

    /// The window shows a helper by the engine's own name and figures, its words in the order it said them, and the engine's line about a retry.
    #[test]
    fn a_helper_carries_its_name_its_figures_and_its_words_in_order() {
        let mut t = tracker();
        let none = HashMap::new();
        let mut frame = progress(1, 0.004, "running");
        let p = &mut frame["payload"]["progress"];
        p["id"] = json!("CountA");
        for (k, v) in [("currentTool", json!("read")), ("lastIntent", json!("Counting the lines")), ("tokens", json!(12_300)), ("toolCount", json!(4)), ("contextTokens", json!(9_000)), ("contextWindow", json!(200_000)), ("resolvedModel", json!("anthropic/claude")),
            ("retryState", json!({"attempt": 1, "maxAttempts": 3, "delayMs": 0, "startedAtMs": 0, "errorMessage": "overloaded with key sk-proj-abcdefghijklmnopqrstuvwxyz012345"}))] { p[k] = v; }
        t.observe(&frame, &none);
        let Some(UiEvent::Helpers { helpers }) = t.snapshot(true) else { panic!("a snapshot was due") };
        let h = &helpers[0];
        assert_eq!((h.name.as_str(), h.tool.as_deref(), h.intent.as_deref(), h.tokens, h.tool_count, h.context_window), ("CountA", Some("read"), Some("Counting the lines"), 12_300, 4, Some(200_000)));
        assert_eq!(h.retry.as_deref(), Some("retrying 1/3 now: overloaded with key [hidden]"));
        assert!((h.cost - 0.004).abs() < 1e-9 && h.model.as_deref() == Some("anthropic/claude"), "{h:?}");
        frame["payload"]["progress"]["status"] = json!("completed");
        frame["payload"]["progress"]["recentOutput"] = json!(["last line", "first line"]);
        t.observe(&frame, &none);
        let Some(UiEvent::Helpers { helpers }) = t.snapshot(true) else { panic!("a snapshot was due") };
        assert_eq!(helpers[0].result.as_deref(), Some("first line\nlast line"));
        assert_eq!((helpers[0].tool.as_deref(), helpers[0].status.as_str(), helpers[0].stop_reason.as_deref()), (None, "done", None));
    }
}
