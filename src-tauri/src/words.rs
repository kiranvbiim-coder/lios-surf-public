//! A recording into words (docs/M-WORDS.md), by the system's own recogniser: `helpers/words.swift`, a program of its own beside the app. Nothing is
//! downloaded by LiOS; a language the system does not have yet is fetched by it, only by the person's press. No screen action, job or phone reaches this.

use std::{
    fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Mutex, PoisonError, atomic::{AtomicU64, Ordering}, mpsc},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

#[derive(Serialize, Deserialize, Debug, PartialEq)]
pub struct Line {
    /// Seconds from the start of the sound.
    at: f64,
    text: String,
}

#[derive(Serialize, Deserialize)]
pub struct Words {
    language: String,
    /// How long the sound was: still known after the sound is deleted.
    pub(crate) seconds: u64,
    lines: Vec<Line>,
}

#[derive(Serialize, Deserialize, Default)]
pub struct Ways {
    languages: Vec<String>,
    installed: Vec<String>,
}

/// The one helper at work, with the number of its run: making words or fetching a language. `words_stop` and the app's end end it.
static AT_WORK: Mutex<Option<(u64, Child)>> = Mutex::new(None);
static RUNS: AtomicU64 = AtomicU64::new(0);

fn at_work() -> std::sync::MutexGuard<'static, Option<(u64, Child)>> {
    AT_WORK.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Shipped inside the app; a development build may name another. None: this computer has no words of its own.
fn helper() -> Option<PathBuf> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    #[cfg(debug_assertions)]
    if let Some(path) = std::env::var_os("LIOS_WORDS_PATH") {
        return Some(path.into());
    }
    let found = std::env::current_exe().ok()?.parent()?.join("../Resources/helpers/lios-words");
    found.is_file().then_some(found)
}

/// Every line the helper says is one JSON object; only an answer that ends with `done` is whole.
fn read_answer(said: impl IntoIterator<Item = String>) -> Result<Vec<Line>, String> {
    let mut lines = Vec::new();
    for line in said {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(&line) else { continue };
        if let Some(why) = value.get("error").and_then(|v| v.as_str()) {
            return Err(why.to_owned());
        }
        if value.get("done").is_some() {
            return Ok(lines);
        }
        if let Ok(line) = serde_json::from_value::<Line>(value) {
            lines.push(line);
        }
    }
    Err("It did not work. The sound is still there.".to_owned())
}

/// Takes the helper only if it is still this run's: after Stop another run may have begun.
fn take(run: u64) -> Option<Child> {
    let mut slot = at_work();
    if slot.as_ref().is_some_and(|(of, _)| *of == run) { slot.take().map(|(_, child)| child) } else { None }
}

fn end(mut child: Child) {
    let _ = child.kill(); // ignored: it had ended
    let _ = child.wait(); // ignored: the same
}

/// Runs the helper to its end, or ends it after `limit`.
fn run(args: &[&str], limit: Duration) -> Result<Vec<String>, String> {
    run_program(&helper().ok_or("This computer has no words of its own yet.")?, args, limit)
}

fn run_program(program: &Path, args: &[&str], limit: Duration) -> Result<Vec<String>, String> {
    let number = RUNS.fetch_add(1, Ordering::Relaxed);
    let (mut out, done) = {
        let mut slot = at_work();
        if slot.is_some() {
            return Err("Words are already being made. Wait, or press Stop.".to_owned());
        }
        let mut child = Command::new(program).args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::inherit()).spawn().map_err(|e| format!("It could not start: {e}."))?;
        let out = child.stdout.take().ok_or("It could not start.")?;
        *slot = Some((number, child));
        (BufReader::new(out), mpsc::channel::<()>())
    };
    let (finished, ended) = done;
    let watch = std::thread::spawn(move || {
        if ended.recv_timeout(limit) == Err(mpsc::RecvTimeoutError::Timeout) {
            take(number).map(end);
        }
    });
    let mut said = Vec::new();
    let mut line = String::new();
    while out.read_line(&mut line).is_ok_and(|n| n > 0) {
        said.push(std::mem::take(&mut line));
    }
    drop(finished);
    let _ = watch.join(); // ignored: it only waits
    match take(number) {
        Some(mut child) => {
            let _ = child.wait(); // ignored: what it said decides
            Ok(said)
        }
        None => Err("Stopped. The sound is still there.".to_owned()),
    }
}

pub(crate) fn file_of(recording: &Path) -> PathBuf {
    recording.with_extension("words.json")
}

pub(crate) fn kept(recording: &Path) -> Option<Words> {
    serde_json::from_slice(&fs::read(file_of(recording)).ok()?).ok()
}

/// Whole or not at all, and for this person's eyes only.
fn keep(recording: &Path, words: &Words) -> Result<(), String> {
    let file = file_of(recording);
    let part = file.with_extension("part");
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let done = options
        .open(&part)
        .and_then(|mut f| f.write_all(&serde_json::to_vec(words)?).and_then(|()| f.sync_all()))
        .and_then(|()| fs::rename(&part, &file));
    done.map_err(|e| {
        let _ = fs::remove_file(&part); // ignored: the error that stopped it is the one to say
        format!("The words could not be kept: {e}.")
    })
}

#[tauri::command]
pub async fn words_ways() -> Ways {
    tauri::async_runtime::spawn_blocking(|| {
        // Not through `run`: looking must not be refused while words are made.
        let said = helper().and_then(|h| Command::new(h).arg("list").stdin(Stdio::null()).output().ok());
        said.and_then(|o| serde_json::from_slice(&o.stdout).ok()).unwrap_or_default()
    })
    .await
    .unwrap_or_default()
}

/// The person's press on a language the Mac does not have yet: the system fetches it, once.
#[tauri::command]
pub async fn words_get(language: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || read_answer(run(&["get", &language], Duration::from_secs(30 * 60))?).map(drop)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn words_make(app: AppHandle, name: String, language: String) -> Result<(), String> {
    if crate::listen::running() {
        return Err("A recording is running. Stop it first.".to_owned());
    }
    let path = crate::listen::recording(&app, &name)?;
    // 16 kHz, 16 bit, one channel, after a header of 44 bytes.
    let seconds = fs::metadata(&path).map_err(|e| format!("The recording could not be read: {e}."))?.len().saturating_sub(44) / 32_000;
    tauri::async_runtime::spawn_blocking(move || {
        let file = path.to_str().ok_or("The recording's place cannot be named.")?;
        let lines = read_answer(run(&["make", &language, file], Duration::from_secs(600 + seconds))?)?;
        keep(&path, &Words { language, seconds, lines })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn words_read(app: AppHandle, name: String) -> Result<Option<Words>, String> {
    Ok(kept(&crate::listen::recording(&app, &name)?))
}

/// Nothing half is left: words are written only when the answer is whole.
#[tauri::command]
pub fn words_stop() {
    let child = at_work().take();
    child.map(|(_, child)| end(child));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn a_stopped_run_never_takes_the_next_one() {
        let sh = |script: &'static str| std::thread::spawn(move || run_program(Path::new("/bin/sh"), &["-c", script], Duration::from_secs(60)));
        for _ in 0..50 {
            let first = sh("exec sleep 30");
            while at_work().is_none() {
                std::thread::yield_now();
            }
            words_stop();
            let second = sh("echo '{\"done\":true}'; exec sleep 0.02");
            assert!(first.join().unwrap().is_err());
            assert_eq!(read_answer(second.join().unwrap().expect("the second run is its own")).unwrap(), []);
        }
    }

    #[test]
    fn only_a_whole_answer_gives_words() {
        let said = |lines: &[&str]| lines.iter().map(|l| (*l).to_owned()).collect::<Vec<_>>();
        let line = r#"{"at":1.5,"text":"revenue 1418 crore"}"#;
        assert_eq!(read_answer(said(&[line, r#"{"done":true}"#])).unwrap(), [Line { at: 1.5, text: "revenue 1418 crore".into() }]);
        assert!(read_answer(said(&[line])).is_err(), "a helper that died halfway");
        assert_eq!(read_answer(said(&[line, r#"{"error":"That language is not on this Mac yet."}"#])).unwrap_err(), "That language is not on this Mac yet.");
    }
}
