//! The Tasks and Goal panel (design note Q3): the engine's own todo list and goal, shown as one full snapshot ([`UiEvent::Plan`]).
//!
//! Engine mechanism (omp 19.8.2, `vendor/omp-rpc/src/wire.rs`): the `todo` tool's `tool_execution_end` frame carries `result.details.phases`
//! (`TodoPhase`/`TodoItem`, 3053-3065; status `pending|in_progress|completed|abandoned`, 2875), `goal_updated` (`GoalUpdatedEvent` 4261) and
//! the `goal` command (`GoalCommand` 6889: create/pause/resume/drop). Nothing here decides anything: it only words, masks and attributes.
//! What the pin does NOT have over rpc-ui (plan mode with an approval, `/loop`, `/schedule`) is proved in `docs/design-notes/Q3-plan-loop.md`
//! and is not offered.

use std::collections::HashMap;

use omp_rpc::Goal;
use serde_json::Value;

use crate::{
    display_path::MaskContext,
    mask_stream::mask_text,
    ui_event::{GoalView, PlanStep, PlanView, UiEvent},
};

const TEXT_CHARS: usize = 160;

/// What a tool that started while a task was in progress turned out to be, for the task's Suite name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ToolKind {
    /// A Suite tool: the Suite's display name.
    Suite { name: String },
    Other,
}

#[derive(Debug, Clone)]
struct Task {
    /// The part of the list it stands in.
    phase: String,
    content: String,
    status: String,
    suite: Option<String>,
    failed: bool,
}

#[derive(Default)]
pub(crate) struct Tracker {
    tasks: Vec<Task>,
    goal: Option<Goal>,
    /// A stop ended the work while tasks were still open.
    stopped: bool,
    /// Tool call id -> the content of the task that was in progress when it started.
    calls: HashMap<String, String>,
    last: Option<PlanView>,
    /// The engine's list as it came last, and how many came: a tick looks here whether the AI gave out another list meanwhile.
    phases: Value,
    lists: u64,
}

/// A tick of the person in the Tasks tab: which task, by the words that were shown, its place, its part of the list and how many tasks there were (another
/// list may stand there by now).
#[derive(Debug, Clone, serde::Deserialize)]
pub struct Tick {
    pub at: usize,
    pub of: usize,
    pub phase: String,
    pub text: String,
    pub done: bool,
    /// Something else than ticking; `done` then says nothing.
    #[serde(default)]
    pub change: Option<Change>,
}

/// What the person can do with a task besides ticking it. Each may be done again on a newer list of the AI, so doing it twice is doing it once.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Change {
    /// `text` is a new task, at the end of the list.
    Add,
    /// The AI does this one now; what it was doing waits.
    Start,
    /// Before all others that are still to do.
    First,
    Skip,
    /// To do again.
    Reopen,
    Remove,
}

/// Words of a task as the window shows them: masked, one line, cut.
fn shown(text: &str, ctx: &MaskContext) -> String {
    let masked = mask_text(text, ctx);
    let one: String = masked.split_whitespace().collect::<Vec<_>>().join(" ");
    if one.chars().count() > TEXT_CHARS { one.chars().take(TEXT_CHARS).collect::<String>() + "…" } else { one }
}

/// The list with that task ticked, or not ticked any more. `None`: it is not in this list, or its words stand there twice and the list is not the one
/// that was shown.
pub(crate) fn ticked(phases: &Value, tick: &Tick, ctx: &MaskContext) -> Option<Value> {
    if tick.change == Some(Change::Add) {
        return added(phases, &tick.text, ctx);
    }
    let mut phases = phases.clone();
    let mut all: Vec<(String, &mut Value)> = Vec::new();
    for phase in phases.as_array_mut()? {
        let name = shown(phase["name"].as_str().unwrap_or_default(), ctx);
        all.extend(phase["tasks"].as_array_mut().into_iter().flatten().map(|task| (name.clone(), task)));
    }
    let same: Vec<usize> = (0..all.len()).filter(|&i| all[i].1["content"].as_str().is_some_and(|c| shown(c, ctx) == tick.text)).collect();
    let at = match same[..] {
        [only] => only,
        _ if same.contains(&tick.at) && all.len() == tick.of && all[tick.at].0 == tick.phase => tick.at,
        // Gone already, also from a list the AI gave out meanwhile: that is what was asked for.
        [] if tick.change == Some(Change::Remove) => return Some(phases),
        _ => return None,
    };
    let open = |status: &Value| matches!(status.as_str(), Some("pending" | "in_progress"));
    match tick.change {
        None => all[at].1["status"] = Value::from(if tick.done { "completed" } else { "pending" }),
        Some(Change::Skip) => all[at].1["status"] = Value::from("abandoned"),
        Some(Change::Reopen) => all[at].1["status"] = Value::from("pending"),
        Some(Change::Start) => {
            for (n, (_, task)) in all.iter_mut().enumerate() {
                if n == at {
                    task["status"] = Value::from("in_progress");
                } else if task["status"] == "in_progress" {
                    task["status"] = Value::from("pending");
                }
            }
        }
        Some(Change::First) => {
            let Some(before) = all.iter().position(|(_, t)| open(&t["status"])).filter(|&before| before < at) else { return Some(phases) };
            let task = taken(&mut phases, at)?;
            // Nothing before `at` has moved, so the place still counts.
            let mut left = before;
            for phase in phases.as_array_mut()?.iter_mut().filter_map(|p| p["tasks"].as_array_mut()) {
                if left < phase.len() {
                    phase.insert(left, task);
                    break;
                }
                left -= phase.len();
            }
            without_empty(&mut phases);
        }
        Some(Change::Remove) => {
            taken(&mut phases, at)?;
            without_empty(&mut phases);
        }
        Some(Change::Add) => {}
    }
    Some(phases)
}

/// The task at that place, taken out of the list.
fn taken(phases: &mut Value, at: usize) -> Option<Value> {
    let mut left = at;
    for tasks in phases.as_array_mut()?.iter_mut().filter_map(|p| p["tasks"].as_array_mut()) {
        if left < tasks.len() {
            return Some(tasks.remove(left));
        }
        left -= tasks.len();
    }
    None
}

/// A part of the list with no task left goes with its last task.
fn without_empty(phases: &mut Value) {
    if let Some(all) = phases.as_array_mut() {
        all.retain(|p| p["tasks"].as_array().is_none_or(|t| !t.is_empty()));
    }
}

/// The list with one more task at its end; one with the same words is not put there twice. `None`: there are no words.
fn added(phases: &Value, text: &str, ctx: &MaskContext) -> Option<Value> {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.is_empty() {
        return None;
    }
    let mut phases = if phases.is_array() { phases.clone() } else { serde_json::json!([]) };
    let all = phases.as_array_mut()?;
    if all.iter().flat_map(|p| p["tasks"].as_array().into_iter().flatten()).any(|t| t["content"].as_str().is_some_and(|c| shown(c, ctx) == shown(&text, ctx))) {
        return Some(phases);
    }
    let task = serde_json::json!({"content": text, "status": "pending"});
    match all.last_mut().and_then(|p| p["tasks"].as_array_mut()) {
        Some(tasks) => tasks.push(task),
        None => all.push(serde_json::json!({"name": "Tasks", "tasks": [task]})),
    }
    Some(phases)
}

/// Ticks in the engine's list. The engine takes a whole list and knows no "only if nothing changed", so a list the AI gave out between reading and
/// setting would be lost: `heard` waits until everything the engine said before now has arrived and gives the AI's newest list with its number, and when
/// another one came the tick is set in that one. Where the task is gone from it, the AI's list stands and the tick falls away. Gives back the list that
/// holds at the end; `None`: nothing is ticked.
pub(crate) fn settle<E>(read: impl FnOnce() -> Result<Value, E>, mut set: impl FnMut(&Value) -> Result<(), E>, mut heard: impl FnMut() -> Result<(u64, Value), E>, tick: impl Fn(&Value) -> Option<Value>) -> Result<Option<Value>, E> {
    let mut number = heard()?.0;
    let Some(mut mine) = tick(&read()?) else { return Ok(None) };
    let mut holds = true;
    set(&mine)?;
    for _ in 0..5 {
        // Another chat was opened, or the engine is too far behind: nothing more is set.
        let Ok((now, theirs)) = heard() else { break };
        if now == number || !theirs.is_array() {
            break;
        }
        number = now;
        let next = tick(&theirs);
        holds = next.is_some();
        let next = next.unwrap_or(theirs);
        if next != mine {
            set(&next)?;
            mine = next;
        }
    }
    Ok(holds.then_some(mine))
}

fn status_word(engine: &str) -> &'static str {
    match engine {
        "in_progress" => "doing",
        "completed" => "done",
        "abandoned" => "skipped",
        _ => "todo",
    }
}

impl Tracker {
    /// The todo list as the `todo` tool or `set_todos` reports it (`phases: [{name, tasks: [{content, status}]}]`).
    pub(crate) fn set_tasks(&mut self, phases: &Value) {
        let mut next = Vec::new();
        for phase in phases.as_array().into_iter().flatten() {
            let part = phase["name"].as_str().unwrap_or_default();
            for item in phase["tasks"].as_array().into_iter().flatten() {
                let content = item["content"].as_str().unwrap_or_default().to_owned();
                let status = status_word(item["status"].as_str().unwrap_or("pending")).to_owned();
                let before = self.tasks.iter().find(|t| t.content == content);
                let (suite, failed) = before.map(|t| (t.suite.clone(), t.failed && status == "doing")).unwrap_or((None, false));
                next.push(Task { phase: part.to_owned(), content, status, suite, failed });
            }
        }
        if next.iter().any(|t| t.status == "doing" || t.status == "todo") {
            self.stopped = false;
        }
        self.tasks = next;
        self.phases = phases.clone();
        self.lists += 1;
    }

    /// The newest list that was given out, and its number.
    pub(crate) fn heard(&self) -> (u64, Value) {
        (self.lists, self.phases.clone())
    }

    /// The engine cleared a finished todo list (`todo_auto_clear`): the tasks go, the goal stays.
    pub(crate) fn clear_tasks(&mut self) {
        self.tasks.clear();
        self.calls.clear();
        self.stopped = false;
        self.phases = Value::Array(Vec::new());
        self.lists += 1;
    }

    /// A chat was opened: nothing of the chat before it is kept. `last` stays, so an unchanged empty panel sends nothing.
    pub(crate) fn reset(&mut self) {
        let last = self.last.take();
        *self = Tracker { last, ..Tracker::default() };
    }

    pub(crate) fn tool_start(&mut self, call_id: &str, kind: ToolKind) {
        let Some(task) = self.tasks.iter_mut().find(|t| t.status == "doing") else { return };
        if self.calls.len() > 64 {
            self.calls.clear();
        }
        self.calls.insert(call_id.to_owned(), task.content.clone());
        match kind {
            ToolKind::Suite { name } => task.suite = Some(name),
            ToolKind::Other => {}
        }
    }

    pub(crate) fn tool_end(&mut self, call_id: &str, is_error: bool) {
        if let Some(content) = self.calls.remove(call_id) {
            if is_error {
                if let Some(task) = self.tasks.iter_mut().find(|t| t.content == content && t.status == "doing") {
                    task.failed = true;
                }
            }
        }
    }

    /// The engine's goal (`None` when it has none or it was dropped). Statuses: `active`, `paused`, `budget-limited`, `complete`.
    pub(crate) fn set_goal(&mut self, goal: Option<Goal>) {
        let was_active = self.goal_active();
        self.goal = goal.filter(|g| g.status.as_str() != "dropped");
        // The engine pauses a goal when a run is aborted: work that was going on has stopped.
        if was_active && self.goal.as_ref().is_some_and(|g| g.status.as_str() == "paused") {
            self.stopped();
        }
    }

    pub(crate) fn goal_active(&self) -> bool {
        self.goal.as_ref().is_some_and(|g| g.status.as_str() == "active")
    }

    /// A stop (Stop, Pause AI, an ended licence) ended the work: open tasks are shown as stopped.
    pub(crate) fn stopped(&mut self) {
        if self.tasks.iter().any(|t| t.status == "todo" || t.status == "doing") {
            self.stopped = true;
        }
    }

    pub(crate) fn view(&self, ctx: &MaskContext) -> PlanView {
        let say = |text: &str| shown(text, ctx);
        let steps: Vec<PlanStep> = self
            .tasks
            .iter()
            .map(|t| PlanStep { text: say(&t.content), phase: say(&t.phase), status: if t.failed { "failed".into() } else { t.status.clone() }, suite: t.suite.clone() })
            .collect();
        let open = steps.iter().any(|s| s.status == "todo" || s.status == "doing");
        let state = if steps.is_empty() && self.goal.is_none() {
            "none"
        } else if open && self.stopped {
            "stopped"
        } else if open {
            "running"
        } else if steps.is_empty() {
            "none"
        } else {
            "done"
        };
        let goal = self.goal.as_ref().map(|g| GoalView {
            text: say(&g.objective),
            status: match g.status.as_str() {
                "budget-limited" => "limit",
                "complete" => "done",
                other => other,
            }
            .to_owned(),
            can_pause: g.status.as_str() == "active",
            can_resume: g.status.as_str() == "paused",
            tokens_used: u64::try_from(g.tokens_used).unwrap_or(0),
            token_budget: g.token_budget.and_then(|most| u64::try_from(most).ok()),
        });
        PlanView { state: state.to_owned(), steps, goal }
    }

    /// The snapshot to send, or `None` when nothing changed since the last one sent.
    pub(crate) fn snapshot(&mut self, ctx: &MaskContext) -> Option<UiEvent> {
        let view = self.view(ctx);
        let nothing_yet = self.last.is_none() && view.steps.is_empty() && view.goal.is_none();
        if nothing_yet || self.last.as_ref() == Some(&view) {
            return None;
        }
        self.last = Some(view.clone());
        Some(UiEvent::Plan { plan: view })
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use serde_json::json;

    use super::*;

    fn ctx() -> MaskContext {
        MaskContext::new(Path::new("/work/p"))
    }

    fn goal(objective: &str, status: &str) -> Option<Goal> {
        serde_json::from_value(json!({"id": "g", "objective": objective, "status": status, "tokensUsed": 0, "timeUsedSeconds": 0, "createdAt": 0, "updatedAt": 0})).unwrap()
    }

    fn phases(rows: &[(&str, &str)]) -> Value {
        json!([{"name": "P", "tasks": rows.iter().map(|(c, s)| json!({"content": c, "status": s})).collect::<Vec<_>>()}])
    }

    #[test]
    fn a_tick_finds_its_task_by_its_words_and_changes_nothing_else() {
        let list = phases(&[("a", "completed"), ("b", "in_progress"), ("b", "pending"), ("c", "pending")]);
        let tick = |at, of, phase: &str, text: &str, done| ticked(&list, &Tick { at, of, phase: phase.into(), text: text.into(), done, change: None }, &ctx());
        let status = |v: &Value| v[0]["tasks"].as_array().unwrap().iter().map(|t| t["status"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
        assert_eq!(status(&tick(2, 4, "P", "b", true).unwrap()), ["completed", "in_progress", "completed", "pending"]);
        assert_eq!(status(&tick(0, 4, "P", "a", false).unwrap()), ["pending", "in_progress", "pending", "pending"]);
        assert_eq!(status(&tick(9, 1, "Q", "c", true).unwrap()), ["completed", "in_progress", "pending", "completed"], "it moved, and is still the only one of its words");
        assert!(tick(3, 4, "P", "b", true).is_none(), "two have these words and neither stands there");
        assert!(tick(1, 3, "P", "b", true).is_none(), "two have these words and one came in front: which one was meant is not known");
        assert!(tick(1, 4, "Q", "b", true).is_none(), "two have these words and another part of the list stands there");
        assert!(tick(0, 4, "P", "gone", true).is_none());
    }

    /// The list was cleared, or another chat was opened, while a task is ticked: an old list is not put back.
    #[test]
    fn a_list_that_was_cleared_meanwhile_stays_empty_and_another_chat_is_left_alone() {
        let mut t = Tracker::default();
        t.set_tasks(&phases(&[("a", "pending")]));
        let before = t.heard();
        t.clear_tasks();
        let after = t.heard();
        assert_ne!(before.0, after.0);
        assert_eq!(after.1, json!([]));
        let sets = std::cell::RefCell::new(Vec::new());
        let step = |second: (u64, Value)| {
            sets.borrow_mut().clear();
            let mut times = 0;
            settle::<()>(|| Ok(before.1.clone()), |list| { sets.borrow_mut().push(list.clone()); Ok(()) }, || { times += 1; Ok(if times == 1 { before.clone() } else { second.clone() }) }, |list| ticked(list, &Tick { at: 0, of: 1, phase: "P".into(), text: "a".into(), done: true, change: None }, &ctx())).unwrap()
        };
        assert_eq!(step(after.clone()), None);
        assert_eq!(sets.borrow().last(), Some(&json!([])));
        step((0, Value::Null));
        assert_eq!(sets.borrow().len(), 1, "nothing is set in the other chat");
        let late = settle(|| Ok(before.1.clone()), |_| panic!("set without knowing what the AI said"), || Err("behind"), |_| None);
        assert_eq!(late, Err("behind"));
    }

    /// The AI gives out another list after the engine's was read and before the tick was set: both hold in the end.
    #[test]
    fn a_list_the_ai_gives_out_while_a_task_is_ticked_is_not_lost() {
        let run = |ai: Value, text: &str| {
            let engine = std::cell::RefCell::new(phases(&[("a", "in_progress"), ("b", "pending")]));
            let given = std::cell::Cell::new(0u64);
            let mut sets = 0;
            let tick = Tick { at: 0, of: 2, phase: "P".into(), text: text.into(), done: true, change: None };
            let end = settle::<()>(|| Ok(engine.borrow().clone()), |list| { sets += 1; if sets == 1 { given.set(1); } *engine.borrow_mut() = list.clone(); Ok(()) }, || Ok((given.get(), ai.clone())), |list| ticked(list, &tick, &ctx())).unwrap();
            assert!(end.is_none() || end.as_ref() == Some(&*engine.borrow()), "what is told is what the engine has");
            engine.into_inner()
        };
        let both = run(phases(&[("a", "in_progress"), ("b", "completed"), ("c", "pending")]), "a");
        assert_eq!(both, phases(&[("a", "completed"), ("b", "completed"), ("c", "pending")]));
        let without_it = phases(&[("x", "pending")]);
        assert_eq!(run(without_it.clone(), "a"), without_it, "the AI took the task out: its list stands");
    }

    #[test]
    fn an_auto_cleared_todo_list_leaves_the_panel_but_keeps_the_goal() {
        let mut t = Tracker::default();
        t.set_goal(goal("ship it", "active"));
        t.set_tasks(&phases(&[("a", "completed"), ("b", "completed")]));
        let Some(UiEvent::Plan { plan }) = t.snapshot(&ctx()) else { panic!("first snapshot") };
        assert_eq!((plan.state.as_str(), plan.steps.len()), ("done", 2));
        t.clear_tasks();
        let Some(UiEvent::Plan { plan }) = t.snapshot(&ctx()) else { panic!("a snapshot after the clear") };
        assert_eq!((plan.state.as_str(), plan.steps.len(), plan.goal.is_some()), ("none", 0, true));
        assert!(t.snapshot(&ctx()).is_none(), "nothing changed since");
    }

    #[test]
    fn the_engines_statuses_become_plain_step_words_and_the_state_follows_the_open_tasks() {
        let mut t = Tracker::default();
        assert_eq!(t.view(&ctx()).state, "none");
        t.set_tasks(&phases(&[("a", "completed"), ("b", "in_progress"), ("c", "pending"), ("d", "abandoned")]));
        let v = t.view(&ctx());
        assert_eq!(v.steps.iter().map(|s| s.status.as_str()).collect::<Vec<_>>(), ["done", "doing", "todo", "skipped"]);
        assert_eq!(v.state, "running");
        t.set_tasks(&phases(&[("a", "completed"), ("d", "abandoned")]));
        assert_eq!(t.view(&ctx()).state, "done");
    }

    #[test]
    fn a_failed_tool_marks_the_step_failed_until_its_status_changes_and_a_suite_step_names_its_suite() {
        let mut t = Tracker::default();
        t.set_tasks(&phases(&[("Save the note", "in_progress")]));
        t.tool_start("c1", ToolKind::Suite { name: "Notes".into() });
        let v = t.view(&ctx());
        assert_eq!(v.steps[0].suite.as_deref(), Some("Notes"));
        t.tool_end("c1", true);
        assert_eq!(t.view(&ctx()).steps[0].status, "failed");
        t.set_tasks(&phases(&[("Save the note", "completed")]));
        assert_eq!(t.view(&ctx()).steps[0].status, "done");
    }

    #[test]
    fn opening_a_chat_drops_the_chat_before_it() {
        let mut t = Tracker::default();
        t.set_tasks(&phases(&[("a", "in_progress")]));
        t.set_goal(goal("Rename", "active"));
        assert!(t.snapshot(&ctx()).is_some());
        t.reset();
        let v = t.view(&ctx());
        assert_eq!((v.state.as_str(), v.steps.len(), v.goal.is_none()), ("none", 0, true));
        assert!(matches!(t.snapshot(&ctx()), Some(UiEvent::Plan { .. })), "the emptied panel is sent once");
    }

    #[test]
    fn a_stop_shows_open_tasks_as_stopped_and_new_work_clears_it() {
        let mut t = Tracker::default();
        t.set_tasks(&phases(&[("a", "in_progress"), ("b", "pending")]));
        t.stopped();
        assert_eq!(t.view(&ctx()).state, "stopped");
        t.set_tasks(&phases(&[("a", "in_progress"), ("b", "pending"), ("c", "pending")]));
        assert_eq!(t.view(&ctx()).state, "running");
    }

    #[test]
    fn goal_words_buttons_and_a_dropped_goal() {
        let mut t = Tracker::default();
        t.set_goal(goal("Rename the files", "active"));
        let g = t.view(&ctx()).goal.unwrap();
        assert_eq!((g.status.as_str(), g.can_pause, g.can_resume), ("active", true, false));
        t.set_goal(goal("Rename the files", "budget-limited"));
        assert_eq!(t.view(&ctx()).goal.unwrap().status, "limit");
        t.set_goal(goal("Rename the files", "paused"));
        assert!(t.view(&ctx()).goal.unwrap().can_resume);
        t.set_goal(goal("Rename the files", "dropped"));
        assert!(t.view(&ctx()).goal.is_none());
    }

    #[test]
    fn texts_are_masked_one_line_and_a_snapshot_is_sent_only_when_something_changed() {
        let mut t = Tracker::default();
        t.set_tasks(&phases(&[("Read /Users/zed/secret/plan.txt\nthen sk-live-abcdef1234567890", "pending")]));
        let Some(UiEvent::Plan { plan }) = t.snapshot(&ctx()) else { panic!("first snapshot") };
        assert!(!plan.steps[0].text.contains("sk-live") && !plan.steps[0].text.contains("/Users/zed") && !plan.steps[0].text.contains('\n'), "{plan:?}");
        assert!(t.snapshot(&ctx()).is_none());
    }
}
