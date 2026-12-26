//! Team mode: a per-chat switch, read once when the engine starts. While it is on:
//!  * helpers may start their own helpers (`task.maxRecursionDepth: 2`; 1 when off);
//!  * the lead is told to say its plan and which files each helper owns;
//!  * every `task` call of the main chat is held on the host's plan card until the person presses Start (the engine asks approval for
//!    `task`, and the host answers it only from that card);
//!  * a small extension on the engine's own `before_subagent_spawn` hook refuses every start the person did not allow: nothing before
//!    Start, never more than the number of helpers the person allows (helpers of helpers included), and no start from a code cell.
//!
//! This is a coordination gate, not a security boundary: the hook's files are ordinary files that a command the model runs could
//! change. What keeps the person in charge of the main chat is the plan card, which only the host can answer.
//!
//! Each engine run has its own folder, so two chats on one profile never read each other's gate. It is removed when the engine ends;
//! folders left by an app that is no longer running are removed at the next Team mode start.

use std::{
    collections::HashSet,
    io,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};

use serde_json::{Value, json};

use crate::ui_event::TeamHelper;

/// The most helpers one Start allows unless the person lowers it.
pub const TEAM_CEILING: u32 = 8;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TeamMode {
    pub ceiling: u32,
    /// A helper with no step running and nothing new for this long is asked once to carry on; after as long again the person is asked.
    pub stuck_after: Duration,
    /// Tests only: the hook file is written unreadable as code.
    #[doc(hidden)]
    pub broken_hook: bool,
}

impl Default for TeamMode {
    fn default() -> Self {
        Self { ceiling: TEAM_CEILING, stuck_after: Duration::from_secs(180), broken_hook: false }
    }
}

/// What the lead is told. An instruction, not the enforcement.
fn lead_rule(ceiling: u32) -> String {
    format!(
        "Team mode is on for this chat: the person wants a team of helpers for jobs with separate parts. First say your plan in plain words (what each helper will do and which files or folders each one owns), then start them with one `task` call. In each helper's instructions add a line `Files: <the files or folders only that helper changes>` (`Files: none` if it only reads); no two helpers may own the same file. Choose how many helpers the job needs, at most {ceiling} in all, helpers that helpers start included. The person sees the plan and must press Start before anything begins; if they ask for a change, make a new plan. A lead helper may start its own helpers within the same total. If a helper fails, start it once more under the same name; if it fails again, tell the person and ask what to do. Helpers are started with the `task` tool only, never from a code cell."
    )
}

pub(crate) const NUDGE: &str = "You have not moved for a while. If something is blocking you, try another way; if you are done, report what you have.";

#[derive(Default)]
struct State {
    most: u32,
    job: u64,
    start: u32,
    limit: u32,
    retried: HashSet<String>,
    /// How many helpers had ended when this job began, and the person's message it belongs to.
    ended_before: usize,
    prompt: u64,
}

pub(crate) struct Run {
    pub mode: TeamMode,
    pub dir: PathBuf,
    gate: PathBuf,
    used: PathBuf,
    state: Mutex<State>,
    /// Helpers at work and helpers that have ended, as the event pump last counted them.
    live: AtomicUsize,
    ended: AtomicUsize,
}

/// What the host does with one `task` call of the main chat.
pub(crate) enum Gate {
    /// The one automatic retry of helpers that failed: allowed without a card.
    Retry,
    /// Not allowed; the words are for the model.
    Refuse(String),
    Card { helpers: Vec<TeamHelper>, most: u32 },
}

/// A new folder for one engine run, named `<this process>-<unique>`; folders whose process has ended are removed first.
fn run_folder(profile_root: &Path) -> io::Result<PathBuf> {
    let all = profile_root.join("config").join("team");
    std::fs::create_dir_all(&all)?;
    for entry in std::fs::read_dir(&all)?.flatten() {
        let owner = entry.file_name().to_str().and_then(|n| n.split('-').next()?.parse::<u32>().ok());
        if owner.is_some_and(ended) {
            std::fs::remove_dir_all(entry.path())?;
        }
    }
    let dir = all.join(format!("{}-{}", std::process::id(), crate::engine::new_session_id()));
    std::fs::create_dir(&dir)?;
    Ok(dir)
}

#[cfg(unix)]
fn ended(pid: u32) -> bool {
    pid != std::process::id() && unsafe { libc::kill(pid as libc::pid_t, 0) } != 0 && io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH)
}

/// Not asked here: an engine that ends removes its own folder, and a leftover one is never read by another run.
#[cfg(not(unix))]
fn ended(_pid: u32) -> bool {
    false
}

/// Writes the hook into this run's own folder and returns the launch flags and the running state. Nothing is allowed until the
/// person presses Start in this run.
pub(crate) fn launch(profile_root: &Path, mode: TeamMode) -> io::Result<(Vec<String>, Run)> {
    let dir = run_folder(profile_root)?;
    let (gate, used, loaded) = (dir.join("gate.json"), dir.join("used"), dir.join(LOADED));
    let hook = dir.join("team-gate.js");
    let quoted = |p: &Path| Value::String(p.to_string_lossy().into_owned()).to_string();
    let code = HOOK.replace("__GATE__", &quoted(&gate)).replace("__USED__", &quoted(&used)).replace("__LOADED__", &quoted(&loaded));
    std::fs::write(&hook, if mode.broken_hook { "export default function (".to_owned() } else { code })?;
    let args = vec![
        "--extension".to_owned(),
        hook.to_string_lossy().into_owned(),
        "--append-system-prompt".to_owned(),
        lead_rule(mode.ceiling),
    ];
    let state = State { most: mode.ceiling, ..State::default() };
    Ok((args, Run { mode, dir, gate, used, state: Mutex::new(state), live: AtomicUsize::new(0), ended: AtomicUsize::new(0) }))
}

/// The file the hook writes once it is in place. Without it the engine did not load the hook.
pub(crate) const LOADED: &str = "loaded";

const HOOK: &str = r#"import { readFileSync, appendFileSync, writeFileSync } from "node:fs";
const GATE = __GATE__;
const USED = __USED__;
const read = (path) => { try { return readFileSync(path, "utf8"); } catch { return ""; } };
export default function teamGate(pi) {
  const decide = (event, ctx) => {
    const no = (reason) => ({ block: true, reason });
    if (event.invocationKind !== "task") return no("In Team mode helpers are started with the task tool only.");
    let gate;
    try { gate = JSON.parse(read(GATE)); } catch { return no("No helper starts before the person presses Start on the plan."); }
    const sub = ctx?.agent?.kind === "sub";
    const mine = read(USED).split("\n").filter((line) => line.startsWith(`${gate.job} `));
    const same = mine.filter((line) => line.endsWith(sub ? "sub" : "main")).length;
    if (!sub && same >= gate.start) return no("The person did not press Start for this helper.");
    if (mine.length >= gate.limit || (sub && same >= gate.limit - gate.start))
      return no(`The person allows at most ${gate.limit} helpers for this job and all of them are taken. Do the rest yourself.`);
    appendFileSync(USED, `${gate.job} ${sub ? "sub" : "main"}\n`);
  };
  pi.on("before_subagent_spawn", (event, ctx) => {
    try { return decide(event, ctx); } catch { return { block: true, reason: "The helper could not be checked, so it was not started." }; }
  });
  writeFileSync(__LOADED__, "");
}
"#;

/// The helpers one `task` call asks for, in the model's own words (masked by the caller with the rest of the card).
pub(crate) fn helpers_of(args: &Value) -> Vec<TeamHelper> {
    let items: Vec<&Value> = match args.get("tasks").and_then(Value::as_array) {
        Some(tasks) => tasks.iter().collect(),
        None => vec![args],
    };
    items
        .iter()
        .enumerate()
        .map(|(at, item)| {
            let text = item.get("task").and_then(Value::as_str).unwrap_or("");
            let (mut job, mut files) = (None, None);
            for line in text.lines() {
                let (before, owned) = match line.to_ascii_lowercase().find("files:") {
                    Some(i) => (&line[..i], Some(line[i + "files:".len()..].trim())),
                    None => (line, None),
                };
                if job.is_none() && !before.trim().is_empty() {
                    job = Some(before.trim().to_owned());
                }
                if files.is_none() {
                    files = owned.filter(|o| !o.is_empty()).map(str::to_owned);
                }
            }
            let word = |key: &str| item.get(key).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned);
            TeamHelper {
                name: word("name").unwrap_or_else(|| format!("Helper {}", at + 1)),
                kind: word("agent").unwrap_or_else(|| "task".to_owned()),
                job: job.unwrap_or_default(),
                files,
            }
        })
        .collect()
}

pub(crate) enum Answer {
    /// Allow the held call.
    Start,
    /// Refuse the held call and tell the model why.
    Refuse(String),
    /// Refuse it and stop the turn.
    Cancel,
}

impl Run {
    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub fn note(&self, live: usize, ended: usize) {
        self.live.store(live, Ordering::SeqCst);
        self.ended.store(ended, Ordering::SeqCst);
    }

    pub fn gate(&self, args: &Value, failed: &[String]) -> Gate {
        let helpers = helpers_of(args);
        let n = helpers.len() as u32;
        let mut state = self.lock();
        if n > 0 && state.job > 0 && helpers.iter().all(|h| failed.contains(&h.name) && !state.retried.contains(&h.name)) {
            state.retried.extend(helpers.iter().map(|h| h.name.clone()));
            state.start += n;
            state.limit += n;
            return match self.write(&state) {
                Ok(()) => Gate::Retry,
                Err(e) => Gate::Refuse(format!("The helpers could not be started again: {e}")),
            };
        }
        if n > state.most {
            return Gate::Refuse(too_many(state.most));
        }
        Gate::Card { helpers, most: state.most }
    }

    /// The words the card's own buttons send, and no others.
    pub(crate) fn is_answer(value: &str) -> bool {
        value == "start"
            || value.strip_prefix("start:").is_some_and(|n| n.bytes().all(|b| b.is_ascii_digit()) && n.parse::<u32>().is_ok_and(|n| n > 0))
            || value.strip_prefix("change:").is_some_and(|words| !words.trim().is_empty())
    }

    /// The person's answer to the card for `asked` helpers: `start`, `start:<limit>`, `change:<words>`; anything else cancels.
    /// `prompt` counts the person's messages. One Start's limit covers every helper of a team, so while helpers allowed by an earlier
    /// Start are still at work or yet to start, a new Start adds to that job and must fit beside them.
    pub fn answer(&self, value: Option<&str>, asked: u32, prompt: u64) -> Answer {
        let Some(value) = value else { return Answer::Cancel };
        if let Some(change) = value.strip_prefix("change:") {
            return Answer::Refuse(format!("The person asked for a change to the plan before anything starts: {}\nMake a new plan and call `task` again.", change.trim()));
        }
        let mut state = self.lock();
        let limit = match value.strip_prefix("start:") {
            Some(number) => match number.parse::<u32>() {
                Ok(n) => n.clamp(1, state.most),
                Err(_) => return Answer::Cancel,
            },
            None if value == "start" => state.most,
            None => return Answer::Cancel,
        };
        state.most = limit;
        if asked > limit {
            return Answer::Refuse(too_many(limit));
        }
        let subs = std::fs::read_to_string(&self.used)
            .unwrap_or_default()
            .lines()
            .filter(|line| *line == format!("{} sub", state.job))
            .count() as u32;
        let (live, ended) = (self.live.load(Ordering::SeqCst), self.ended.load(Ordering::SeqCst));
        // A start that was allowed but never ran (a refused or failed call) is forgotten with the next message, once nothing is at work.
        let open = state.job > 0 && ended.saturating_sub(state.ended_before) < (state.start + subs) as usize && (prompt == state.prompt || live > 0);
        if open {
            if state.start + subs + asked > limit {
                return Answer::Refuse(too_many(limit));
            }
            state.start += asked;
        } else {
            state.job += 1;
            state.start = asked;
            state.ended_before = ended;
            state.retried.clear();
        }
        state.limit = limit;
        state.prompt = prompt;
        match self.write(&state) {
            Ok(()) => Answer::Start,
            Err(e) => Answer::Refuse(format!("The helpers could not be started: {e}")),
        }
    }

    fn write(&self, state: &State) -> io::Result<()> {
        std::fs::write(&self.gate, json!({"job": state.job, "start": state.start, "limit": state.limit}).to_string())
    }
}

fn too_many(most: u32) -> String {
    format!("The person allows at most {most} helpers. Nothing was started. Make a new plan with {most} or fewer and call `task` again.")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_card_reads_each_helpers_job_and_owned_files() {
        let got = helpers_of(&json!({"tasks": [
            {"name": "Parser", "agent": "scout", "task": "Read the notes.\nFiles: notes/a.md, notes/b.md\nReport."},
            {"task": "Write it up. Files: out.md"},
            {"name": "Look", "task": "just look"},
        ]}));
        assert_eq!((got[0].name.as_str(), got[0].kind.as_str(), got[0].job.as_str(), got[0].files.as_deref()), ("Parser", "scout", "Read the notes.", Some("notes/a.md, notes/b.md")));
        assert_eq!((got[1].name.as_str(), got[1].job.as_str(), got[1].files.as_deref()), ("Helper 2", "Write it up.", Some("out.md")));
        assert_eq!(got[2].files, None);
    }

    #[test]
    fn a_lowered_limit_stays_lowered_and_one_failed_helper_is_retried_once_without_a_card() {
        let root = std::env::temp_dir().join(format!("lios-team-{}", std::process::id()));
        let (_, run) = launch(&root, TeamMode::default()).unwrap();
        let two = json!({"tasks": [{"name": "a", "task": "x"}, {"name": "b", "task": "y"}]});
        let failed = vec!["a".to_owned()];
        // Nothing started yet, so there is nothing to retry.
        assert!(matches!(run.gate(&json!({"name": "a", "task": "x"}), &failed), Gate::Card { most: TEAM_CEILING, .. }));
        assert!(matches!(run.answer(Some("start:1"), 2, 1), Answer::Refuse(m) if m.contains("at most 1")));
        assert!(matches!(run.gate(&two, &[]), Gate::Refuse(_)), "more than the person allows never reaches a card");
        assert!(matches!(run.answer(Some("start:8"), 1, 1), Answer::Start), "a raise is clamped to what was lowered");
        assert_eq!(run.lock().most, 1);
        assert!(matches!(run.gate(&json!({"name": "a", "task": "x"}), &failed), Gate::Retry));
        assert!(matches!(run.gate(&json!({"name": "a", "task": "x"}), &failed), Gate::Card { .. }), "the second time the person is asked");
        assert!(matches!(run.answer(None, 1, 1), Answer::Cancel));
        let _ = std::fs::remove_dir_all(root);
    }
}
