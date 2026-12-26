//! The microphone recording (docs/M-MICROPHONE.md): the host holds it. It starts only through a box of the computer's own system, which nothing in the
//! window, no screen action, job or phone can press, and it stops by the limits in `lios_listen`.

// Elsewhere the server only compile-checks: no microphone, so what serves it is not used there.
#![cfg_attr(not(any(target_os = "macos", windows)), allow(unused_imports, dead_code))]

use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, PoisonError, atomic::Ordering, mpsc},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult};
use tauri_plugin_opener::OpenerExt;

const START: &str = "Start recording";
const NO: &str = "Don't record";

/// Only a press on the button that starts it. Escape, the box's X, a box lost or closed any other way: no.
fn agreed_by(result: &MessageDialogResult) -> bool {
    *result == MessageDialogResult::Custom(START.into())
}
const ASK_EVERY: Duration = Duration::from_secs(2);

struct Running {
    name: String,
    began: Instant,
    since: u64,
    length: Duration,
    told: Arc<lios_listen::Told>,
}

static RUNNING: Mutex<Option<Running>> = Mutex::new(None);
/// One start at a time, the box included.
static STARTING: Mutex<()> = Mutex::new(());

fn running_now() -> MutexGuard<'static, Option<Running>> {
    RUNNING.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Quit asks first, and closing the window keeps LiOS, while this is so.
pub fn running() -> bool {
    running_now().is_some()
}

fn folder(app: &AppHandle) -> Result<PathBuf, String> {
    let folder = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("recordings");
    fs::create_dir_all(&folder).map_err(|e| format!("The folder for recordings could not be made: {e}."))?;
    Ok(folder)
}

/// Only a name this module makes, so that no other file is ever played or deleted.
pub(crate) fn recording(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    let stem = name.strip_suffix(".wav").and_then(|n| n.strip_prefix("recording-")).filter(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()));
    if stem.is_none() {
        return Err("There is no such recording.".into());
    }
    if running_now().as_ref().is_some_and(|r| r.name == name) {
        return Err("This one is being recorded. Stop it first.".into());
    }
    Ok(folder(app)?.join(name))
}

/// Stands beside a file while it is written; still there at a later start, the recording was broken off.
fn mark(path: &Path) -> PathBuf {
    path.with_extension("running")
}

fn agreed(app: &AppHandle, minutes: u64) -> bool {
    let answer = app
        .dialog()
        .message(format!(
            "Tell the others that this is recorded.\n\nOnly this computer's microphone is recorded. With headphones, the others are not in it.\n\nIt stops after {minutes} minutes."
        ))
        .title("Start recording?")
        .kind(MessageDialogKind::Warning)
        // "Cancel" stands first, where a key pressed while typing lands. Three buttons, so that Escape and the X have one of their own that is not the start.
        .buttons(MessageDialogButtons::YesNoCancelCustom("Cancel".into(), START.into(), NO.into()))
        .blocking_show_with_result();
    agreed_by(&answer)
}

/// Clears the recording that is its own, never a newer one.
struct End {
    app: AppHandle,
    name: String,
    why: &'static str,
}
impl Drop for End {
    fn drop(&mut self) {
        let mut now = running_now();
        if now.as_ref().is_some_and(|r| r.name == self.name) {
            *now = None;
            drop(now);
            lios_engine::unwaited::or_log("say that the recording ended", self.app.emit("listen-ended", self.why));
        }
    }
}

#[cfg(any(target_os = "macos", windows))]
fn begin(app: AppHandle, name: String, path: PathBuf, told: Arc<lios_listen::Told>, length: Duration) -> Result<(), String> {
    let (ready, opened) = mpsc::channel::<Result<(), String>>();
    std::thread::spawn(move || {
        let made = lios_listen::microphone().and_then(|mic| {
            let wav = lios_listen::Wav::create(&path).map_err(|e| format!("The recording could not be made: {e}."))?;
            fs::write(mark(&path), b"").map_err(|e| format!("The recording could not be made: {e}."))?;
            Ok((mic, wav))
        });
        let ((stream, sound), wav) = match made {
            Ok(made) => made,
            Err(why) => {
                let _ = ready.send(Err(why)); // ignored: the start has gone
                return;
            }
        };
        // Nobody waits for it any more: the person was told that it did not start, so nothing is heard.
        if ready.send(Ok(())).is_err() {
            drop(stream);
            let _ = fs::remove_file(mark(&path)); // ignored: an empty file is listed and can be deleted
            let _ = fs::remove_file(&path); // ignored: the same
            return;
        }
        // However this thread ends, the recording does not stay "running".
        let mut end = End { app, name, why: "It stopped because of a fault. What was recorded until then is there." };
        let free = || crate::backup::free_bytes(&path);
        end.why = lios_listen::run(wav, sound, &told, length, free).words();
        drop(stream);
        let _ = fs::remove_file(mark(&path)); // ignored: it would be called broken off, and can still be played
    });
    opened.recv_timeout(Duration::from_secs(120)).map_err(|_| "The microphone did not answer. Allow it for LiOS-Surf in System Settings, Privacy & Security, Microphone.".to_owned())?
}

#[cfg(not(any(target_os = "macos", windows)))]
fn begin(_: AppHandle, _: String, _: PathBuf, _: Arc<lios_listen::Told>, _: Duration) -> Result<(), String> {
    Err("Recording works on a Mac and on Windows.".into())
}

/// False: the person said no.
#[tauri::command]
pub async fn listen_start(app: AppHandle, minutes: u64) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _one = STARTING.try_lock().map_err(|_| "A recording is being started.".to_owned())?;
        if running() {
            return Err("A recording is running already.".into());
        }
        let folder = folder(&app)?;
        if crate::backup::free_bytes(&folder).is_some_and(|free| free < lios_listen::LEAST_FREE) {
            return Err("The disk is nearly full: less than 2 GB is free. Nothing was recorded.".into());
        }
        let minutes = minutes.clamp(1, lios_listen::LONGEST.as_secs() / 60);
        // Without the permission the system gives silence and no error.
        if crate::microphone::request() == crate::microphone::Access::Denied {
            return Err("LiOS-Surf may not use the microphone. Allow it in System Settings, Privacy & Security, Microphone. Nothing was recorded.".into());
        }
        if !agreed(&app, minutes) {
            return Ok(false);
        }
        let since = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
        let name = format!("recording-{since}.wav");
        let (told, length) = (Arc::new(lios_listen::Told::default()), Duration::from_secs(minutes * 60));
        let began = Instant::now();
        *running_now() = Some(Running { name: name.clone(), began, since, length, told: told.clone() });
        if let Err(why) = begin(app.clone(), name.clone(), folder.join(&name), told, length) {
            *running_now() = None;
            return Err(why);
        }
        // The window is asked whether it still answers; it needs no clock of its own for that.
        std::thread::spawn(move || {
            while running_now().as_ref().is_some_and(|r| r.name == name) {
                lios_engine::unwaited::or_log("ask whether the window answers", app.emit("listen-ask", ()));
                std::thread::sleep(ASK_EVERY);
            }
        });
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn listen_stop() {
    if let Some(r) = running_now().as_ref() {
        r.told.stop.store(1, Ordering::SeqCst);
    }
}

/// The person's press on "30 more minutes".
#[tauri::command]
pub fn listen_more() {
    if let Some(r) = running_now().as_mut() {
        r.told.more.fetch_add(1, Ordering::SeqCst);
        r.length = (r.length + lios_listen::MORE).min(lios_listen::LONGEST);
    }
}

#[tauri::command]
pub fn listen_alive() -> Heard {
    let running = running_now();
    let Some(r) = running.as_ref() else { return Heard::default() };
    r.told.answered.store(r.began.elapsed().as_millis() as u64, Ordering::SeqCst);
    Heard { silent: r.told.silent.load(Ordering::SeqCst) != 0, level: r.told.level.load(Ordering::SeqCst) }
}

/// Whether sound is coming in, for the bar.
#[derive(Default, Serialize)]
pub struct Heard {
    silent: bool,
    /// The loudest of the last moments, 0 to 100.
    level: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Now {
    since: u64,
    length_ms: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Kept {
    name: String,
    made: u64,
    bytes: u64,
    /// LiOS ended while it was being recorded.
    broken: bool,
    /// Its words are kept beside it.
    words: bool,
    /// Only when the sound is deleted and the words are kept: how long it was.
    seconds: Option<u64>,
}

#[derive(Serialize)]
pub struct State {
    running: Option<Now>,
    kept: Vec<Kept>,
}

#[tauri::command]
pub fn listen_state(app: AppHandle) -> Result<State, String> {
    let folder = folder(&app)?;
    let (running, name) = running_now().as_ref().map(|r| (Now { since: r.since, length_ms: r.length.as_millis() as u64 }, r.name.clone())).unzip();
    let files: Vec<_> = fs::read_dir(&folder).map_err(|e| format!("The recordings could not be listed: {e}."))?.filter_map(Result::ok).filter_map(|entry| entry.file_name().into_string().ok().map(|file| (file, entry))).collect();
    let made = |file: &str, end: &str| file.strip_prefix("recording-")?.strip_suffix(end)?.parse::<u64>().ok();
    let mut kept: Vec<Kept> = files
        .iter()
        .filter_map(|(file, entry)| {
            if let Some(made) = made(file, ".wav") {
                let path = entry.path();
                return (name.as_deref() != Some(file.as_str())).then(|| Kept { made, bytes: entry.metadata().map_or(0, |m| m.len()), broken: mark(&path).exists(), words: crate::words::file_of(&path).exists(), seconds: None, name: file.clone() });
            }
            // Words whose sound is deleted stand under the recording's name.
            let made = made(file, ".words.json")?;
            let sound = folder.join(format!("recording-{made}.wav"));
            (!sound.exists()).then(|| Kept { made, bytes: 0, broken: false, words: true, seconds: crate::words::kept(&sound).map(|w| w.seconds), name: format!("recording-{made}.wav") })
        })
        .collect();
    kept.sort_by_key(|k| std::cmp::Reverse(k.made));
    Ok(State { running, kept })
}

/// Final: nothing goes to the bin. `keep_words`: only the sound goes.
#[tauri::command]
pub fn listen_delete(app: AppHandle, name: String, keep_words: bool) -> Result<(), String> {
    let path = recording(&app, &name)?;
    let gone = |file: PathBuf| match fs::remove_file(file) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("The recording could not be deleted: {e}.")),
        _ => Ok(()),
    };
    gone(path.clone())?;
    gone(mark(&path))?; // there is none but after a broken one
    if keep_words { Ok(()) } else { gone(crate::words::file_of(&path)) }
}

#[tauri::command]
pub fn listen_play(app: AppHandle, name: String) -> Result<(), String> {
    let path = recording(&app, &name)?;
    app.opener().open_path(path.to_string_lossy(), None::<&str>).map_err(|e| format!("It could not be played: {e}."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_press_on_start_starts_a_recording() {
        assert!(agreed_by(&MessageDialogResult::Custom(START.into())));
        for other in [MessageDialogResult::Cancel, MessageDialogResult::Ok, MessageDialogResult::Yes, MessageDialogResult::No, MessageDialogResult::Custom(NO.into()), MessageDialogResult::Custom("Cancel".into()), MessageDialogResult::Custom(String::new())] {
            assert!(!agreed_by(&other), "{other:?}");
        }
    }
}
