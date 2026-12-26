//! Saved jobs ("Do this every time"): what a finished piece of work was, in plain words the person can change. Instructions, inputs, kinds of steps and what is
//! expected at the end; never a permission, a key or what was said in the old chat. A job gives nothing: a run is an ordinary chat and the gate asks there as always.
//!
//! They stand in `<app data>/jobs/saved-jobs.json`; a backup takes that folder. Written through `safe_file`: a crash leaves the old list or the new one.

use std::{
    io,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};

use crate::{redact::redact, safe_file};

const WHAT: &str = "Your saved jobs";
const MAX_TEXT: usize = 40_000;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct JobInput {
    pub label: String,
    pub value: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SavedJob {
    pub id: String,
    pub title: String,
    pub instructions: String,
    /// The words were written by a chat that had read text from outside ("your team"): every run begins marked. Gone only when the person saves them in the form.
    pub from: Option<String>,
    pub inputs: Vec<JobInput>,
    /// Kinds of steps in plain words ("Reading files"). Words for the AI, no allowance.
    pub tools: Vec<String>,
    pub result: String,
    /// The folder the work was done in; a run starts there.
    pub project_id: String,
    /// Milliseconds.
    pub created_at: u64,
    pub last_run_at: Option<u64>,
    /// The chat of the last run.
    pub last_session_id: Option<String>,
    pub last_failed: bool,
    /// What the last finished run cost, in millionths of a dollar at list price; none where no price was reported.
    pub last_cost_micro: Option<u64>,
    /// "At this time each day": minutes since midnight, local. None: by hand.
    pub daily_at: Option<u16>,
    /// The local day ("2026-12-24") it last ran by its time or was skipped.
    pub timed_day: Option<String>,
    /// Why that time passed without a run.
    pub not_run: Option<String>,
    /// The last run was begun by its time.
    pub ran_by_time: bool,
    /// When the time was set, in milliseconds: nothing before it is due.
    pub timed_from: Option<u64>,
    /// Told from the run log, never kept here: the last run was still going when LiOS closed, and how many times in 14 days its time passed without a run.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub cut_off: bool,
    #[serde(skip_serializing_if = "is_zero")]
    pub missed: u32,
}

fn is_zero(n: &u32) -> bool {
    *n == 0
}

/// One run, or one time that passed without a run. Kept for 14 days in `jobs/job-runs.json`: when and how it ended, never a word or a file of the work.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RunNote {
    pub job: String,
    /// Milliseconds: when it began, or when the missed time was noted.
    pub at: u64,
    /// The local day of its time, for a run begun by its time or not run.
    pub day: Option<String>,
    /// "begun", then "done", "failed", "not run" or "cut off".
    pub end: String,
    /// Why it was not run.
    pub why: Option<String>,
    pub chat: Option<String>,
}

const KEEP_MS: u64 = 14 * 86_400_000;
const MOST_NOTES: usize = 500;
const BEGUN: &str = "begun";
const CUT_OFF: &str = "cut off";
const NOT_RUN: &str = "not run";

fn runs_file(data_dir: &Path) -> PathBuf {
    folder(data_dir).join("job-runs.json")
}

/// The runs of the last 14 days, the oldest first.
pub fn runs(data_dir: &Path) -> Vec<RunNote> {
    safe_file::read(&runs_file(data_dir)).unwrap_or_default()
}

fn note(data_dir: &Path, to: impl FnOnce(&mut Vec<RunNote>)) -> io::Result<()> {
    safe_file::change(&runs_file(data_dir), "The list of your jobs' runs", Vec::<RunNote>::new, |all| {
        to(all);
        let from = now().saturating_sub(KEEP_MS);
        all.retain(|n| n.at >= from);
        all.drain(..all.len().saturating_sub(MOST_NOTES));
    })
}

/// The latest run of this job; times that passed without one are not runs.
fn last_run<'a>(all: &'a mut [RunNote], id: &str) -> Option<&'a mut RunNote> {
    all.iter_mut().rev().find(|n| n.job == id && n.end != NOT_RUN)
}

/// Once, when the program starts: what was begun and never ended was cut off.
pub fn end_begun(data_dir: &Path) -> io::Result<()> {
    if !runs(data_dir).iter().any(|n| n.end == BEGUN) {
        return Ok(());
    }
    note(data_dir, |all| all.iter_mut().filter(|n| n.end == BEGUN).for_each(|n| n.end = CUT_OFF.into()))
}

/// Times that passed without a run. A day already noted for the job is not noted again.
pub fn note_missed(data_dir: &Path, id: &str, days: &[String], why: &str) -> io::Result<()> {
    note(data_dir, |all| {
        for day in days {
            if !all.iter().any(|n| n.job == id && n.end == NOT_RUN && n.day.as_ref() == Some(day)) {
                all.push(RunNote { job: id.into(), at: now(), day: Some(day.clone()), end: NOT_RUN.into(), why: Some(clean(why)), chat: None });
            }
        }
    })
}

/// What the run log knows, put on the jobs that are handed to the window.
fn told(data_dir: &Path, jobs: &mut [SavedJob]) {
    let mut all = runs(data_dir);
    for job in jobs {
        job.cut_off = last_run(&mut all, &job.id).is_some_and(|n| n.end == CUT_OFF);
        job.missed = all.iter().filter(|n| n.job == job.id && n.end == NOT_RUN).count() as u32;
    }
}

/// The folder a backup copies.
pub fn folder(data_dir: &Path) -> PathBuf {
    data_dir.join("jobs")
}

fn file(data_dir: &Path) -> PathBuf {
    folder(data_dir).join("saved-jobs.json")
}

/// All saved jobs. A list that cannot be read is said and left where it is; the next change keeps it beside the new one.
pub fn list(data_dir: &Path) -> Vec<SavedJob> {
    let mut all: Vec<SavedJob> = safe_file::read(&file(data_dir)).unwrap_or_else(|_| {
        safe_file::say_unreadable(WHAT, "They are kept as they are.");
        Vec::new()
    });
    told(data_dir, &mut all);
    all
}

/// Keys and passwords that stand in a text are hidden before it is written down.
fn clean(text: &str) -> String {
    redact(&text.chars().take(MAX_TEXT).collect::<String>())
}

fn change(data_dir: &Path, to: impl FnOnce(&mut Vec<SavedJob>)) -> io::Result<()> {
    safe_file::change(&file(data_dir), WHAT, Vec::new, to)
}

/// A new job, or the person's changes to one. What is known of its runs stays as it is on disk.
pub fn save(data_dir: &Path, mut job: SavedJob) -> io::Result<SavedJob> {
    if job.id.is_empty() || job.title.trim().is_empty() || job.instructions.trim().is_empty() {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "A saved job needs a name and what to do."));
    }
    let longest = [&job.instructions, &job.result].into_iter().chain(job.inputs.iter().map(|i| &i.value)).map(|t| t.chars().count()).max();
    if longest.is_some_and(|n| n > MAX_TEXT) {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "This is too long to keep as a job, so nothing was saved. Make the text shorter, or put it in a file and name the file."));
    }
    if job.daily_at.is_some_and(|m| m >= 24 * 60) {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "That is not a time of day."));
    }
    job.title = clean(job.title.trim());
    job.instructions = clean(job.instructions.trim());
    job.result = clean(job.result.trim());
    job.from = job.from.as_deref().map(|from| clean(&from.chars().filter(|c| !matches!(c, ']' | '\n')).take(40).collect::<String>()));
    job.tools = job.tools.iter().map(|t| clean(t.trim())).filter(|t| !t.is_empty()).collect();
    for input in &mut job.inputs {
        input.label = clean(input.label.trim());
        input.value = clean(&input.value);
    }
    (job.cut_off, job.missed) = (false, 0);
    let mut saved = job.clone();
    change(data_dir, |all| match all.iter_mut().find(|j| j.id == job.id) {
        Some(was) => {
            job.created_at = was.created_at;
            job.last_run_at = was.last_run_at;
            job.last_session_id = was.last_session_id.take();
            job.last_failed = was.last_failed;
            job.last_cost_micro = was.last_cost_micro;
            job.timed_day = was.timed_day.take();
            job.ran_by_time = was.ran_by_time;
            if job.daily_at == was.daily_at {
                job.timed_from = was.timed_from;
                job.not_run = was.not_run.take();
            } else {
                job.timed_from = job.daily_at.map(|_| now());
                job.not_run = None;
            }
            saved = job.clone();
            *was = job;
        }
        None => {
            job.timed_from = job.daily_at.map(|_| now());
            saved = job.clone();
            all.push(job);
        }
    })?;
    told(data_dir, std::slice::from_mut(&mut saved));
    Ok(saved)
}

/// A run began or ended. A job that was deleted meanwhile is not made again.
pub fn mark_run(data_dir: &Path, id: &str, at: Option<u64>, session_id: Option<String>, failed: bool, cost_micro: Option<u64>, over: bool) -> io::Result<()> {
    let chat = session_id.clone();
    let mut there = false;
    change(data_dir, |all| {
        if let Some(job) = all.iter_mut().find(|j| j.id == id) {
            there = true;
            job.last_run_at = at.or(job.last_run_at);
            job.last_session_id = session_id.or_else(|| job.last_session_id.take());
            job.last_failed = failed;
            job.last_cost_micro = cost_micro.or(job.last_cost_micro);
            if at.is_some() {
                job.ran_by_time = false;
                job.not_run = None;
            }
        }
    })?;
    if !there {
        return Ok(());
    }
    note(data_dir, |all| {
        if let Some(at) = at {
            // A run before it that never ended can no longer be followed.
            if let Some(was) = last_run(all, id).filter(|n| n.end == BEGUN) {
                was.end = CUT_OFF.into();
            }
            all.push(RunNote { job: id.into(), at, end: BEGUN.into(), chat, ..Default::default() });
        } else if let Some(run) = last_run(all, id).filter(|n| n.end == BEGUN || n.end == CUT_OFF) {
            run.chat = chat.or_else(|| run.chat.take());
            if over {
                run.end = if failed { "failed" } else { "done" }.into();
            }
        }
    })
}

/// The time of `day` was dealt with: the run was begun (`not_run` none, told after `mark_run`), or it was not and why.
pub fn mark_timed(data_dir: &Path, id: &str, day: String, not_run: Option<String>) -> io::Result<()> {
    let (of_day, why) = (day.clone(), not_run.as_deref().map(clean));
    change(data_dir, |all| {
        if let Some(job) = all.iter_mut().find(|j| j.id == id) {
            job.timed_day = Some(day);
            job.ran_by_time = not_run.is_none();
            // So that the night's sum counts only what this run reports.
            match not_run {
                None => job.last_cost_micro = None,
                Some(_) => job.last_failed = false,
            }
            job.not_run = not_run;
        }
    })?;
    note(data_dir, |all| {
        let begun = last_run(all, id).filter(|n| n.end == BEGUN);
        match why {
            // Told right after the run was begun: this run is the one of that day.
            None => begun.into_iter().for_each(|n| n.day = Some(of_day.clone())),
            // Begun for this day and it never went: the same note says so.
            Some(why) => match begun.filter(|n| n.day.as_ref() == Some(&of_day)) {
                Some(n) => (n.end, n.why) = (NOT_RUN.into(), Some(why)),
                None => {
                    if !all.iter().any(|n| n.job == id && n.end == NOT_RUN && n.day.as_ref() == Some(&of_day)) {
                        all.push(RunNote { job: id.into(), at: now(), day: Some(of_day), end: NOT_RUN.into(), why: Some(why), chat: None });
                    }
                }
            },
        }
    })
}

fn night_file(data_dir: &Path) -> PathBuf {
    folder(data_dir).join("night-stop.json")
}

/// "Stop for the night after $", in cents, for all jobs run by their time.
pub fn night_stop(data_dir: &Path) -> io::Result<Option<u32>> {
    safe_file::read(&night_file(data_dir)).map_err(|_| io::Error::other("Your stop for the night could not be read, so no job with a time is begun."))
}

pub fn set_night_stop(data_dir: &Path, cents: Option<u32>) -> io::Result<()> {
    safe_file::change(&night_file(data_dir), "Your stop for the night", || None, |was| *was = cents)
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

pub fn delete(data_dir: &Path, id: &str) -> io::Result<()> {
    change(data_dir, |all| all.retain(|j| j.id != id))?;
    note(data_dir, |all| all.retain(|n| n.job != id))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_saved_job_survives_a_change_a_run_and_a_damaged_list() {
        let dir = std::env::temp_dir().join(format!("lios-jobs-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let job = SavedJob { id: "a".into(), title: "Report".into(), instructions: "Write it".into(), ..Default::default() };
        save(&dir, job.clone()).unwrap();
        mark_run(&dir, "a", Some(5), Some("s".into()), false, None, false).unwrap();
        save(&dir, SavedJob { title: "Weekly report".into(), ..job.clone() }).unwrap();
        let all = list(&dir);
        assert_eq!((all.len(), all[0].title.as_str(), all[0].last_run_at), (1, "Weekly report", Some(5)), "a change keeps what is known of the runs");
        std::fs::write(file(&dir), "[{").unwrap();
        save(&dir, SavedJob { id: "b".into(), ..job }).unwrap();
        assert!(folder(&dir).join("saved-jobs (could not be read).json").exists(), "what could not be read is kept");
        assert_eq!(list(&dir).len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_run_that_never_ended_was_cut_off_and_one_that_ended_was_not() {
        let dir = std::env::temp_dir().join(format!("lios-job-runs-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        for id in ["a", "b"] {
            save(&dir, SavedJob { id: id.into(), title: "Report".into(), instructions: "Write it".into(), ..Default::default() }).unwrap();
            mark_run(&dir, id, Some(now()), None, false, None, false).unwrap();
            mark_run(&dir, id, None, Some(format!("chat-{id}")), false, None, false).unwrap();
        }
        mark_run(&dir, "b", None, None, false, None, true).unwrap();
        assert!(!list(&dir).iter().any(|j| j.cut_off), "a run that goes on is not cut off");
        end_begun(&dir).unwrap();
        let all = list(&dir);
        assert_eq!((all[0].cut_off, all[1].cut_off), (true, false));
        assert_eq!(runs(&dir).iter().map(|n| (n.end.as_str(), n.chat.as_deref())).collect::<Vec<_>>(), [(CUT_OFF, Some("chat-a")), ("done", Some("chat-b"))]);
        note_missed(&dir, "a", &["2026-01-01".into(), "2026-01-02".into()], "asleep").unwrap();
        mark_timed(&dir, "a", "2026-01-03".into(), Some("asleep".into())).unwrap();
        note_missed(&dir, "a", &["2026-01-02".into()], "asleep").unwrap();
        assert_eq!((list(&dir)[0].missed, list(&dir)[0].cut_off), (3, true), "each day once, and a missed time is not a run");
        assert!(!std::fs::read_to_string(file(&dir)).unwrap().contains("cutOff"), "told, not kept with the job");
        delete(&dir, "a").unwrap();
        assert!(runs(&dir).iter().all(|n| n.job == "b"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
