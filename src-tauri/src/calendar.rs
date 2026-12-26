//! The calendar's secret link and what was last read from it. The link stands in the Keychain and goes nowhere else: not to the window, a chat, a log or a
//! backup. The events are kept in `calendar/`, which a backup leaves out.

use std::{
    fs, io,
    path::PathBuf,
    sync::{Mutex, PoisonError},
    time::{SystemTime, UNIX_EPOCH},
};

use lios_engine::{
    calendar::{self, Entries},
    redact::redact,
    safe_file,
};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

const SERVICE: &str = "com.examplecompany.lios-surf";
const ACCOUNT: &str = "calendar-link";
const EVERY: u64 = 15 * 60;
const BACK: i64 = 31 * 86_400;
const AHEAD: i64 = 183 * 86_400;
/// Held while the link and what was read from it are changed. A read asks the network without it, then looks again whether its link still stands.
static LINK: Mutex<()> = Mutex::new(());

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct State {
    /// The server's name, never the address. None: no calendar.
    pub server: Option<String>,
    /// When it was last read well, in milliseconds.
    pub read_at: Option<u64>,
    /// When it was last tried, in seconds.
    tried_at: u64,
    /// Why the last try failed; what was read before stays.
    pub problem: Option<String>,
    #[serde(flatten)]
    pub entries: Entries,
}

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, ACCOUNT).map_err(|e| redact(&e.to_string()))
}
fn file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("calendar").join("events.json"))
}
fn kept(app: &AppHandle) -> Result<State, String> {
    Ok(safe_file::read(&file(app)?).unwrap_or_default())
}
fn keep(app: &AppHandle, state: &State) -> Result<(), String> {
    safe_file::change(&file(app)?, "the calendar", State::default, |was| *was = state.clone()).map_err(|e: io::Error| format!("The calendar could not be kept: {e}."))
}
fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// Reads the link now. A failed read keeps what was there and says why.
fn read_now(address: &str, zone: &str, mut state: State) -> State {
    let at = i64::try_from(now()).unwrap_or(0);
    state.tried_at = now();
    let read = calendar::link(address).and_then(|url| {
        state.server = url.host_str().map(str::to_owned);
        calendar::read(calendar::fetch(&url)?, at - BACK, at + AHEAD, zone)
    });
    match read {
        Ok(entries) => (state.entries, state.read_at, state.problem) = (entries, Some(state.tried_at * 1000), None),
        Err(why) => state.problem = Some(why),
    }
    state
}

/// A new link. It is kept only when a calendar could be read from it.
#[tauri::command]
pub async fn calendar_set(app: AppHandle, link: String, zone: String) -> Result<State, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let address = calendar::link(&link)?;
        let state = read_now(address.as_str(), &zone, State::default());
        if let Some(why) = state.problem {
            return Err(why);
        }
        let _held = LINK.lock().unwrap_or_else(PoisonError::into_inner);
        entry()?.set_password(address.as_str()).map_err(|e| redact(&e.to_string()))?;
        keep(&app, &state)?;
        Ok(state)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn calendar_remove(app: AppHandle) -> Result<(), String> {
    let _held = LINK.lock().unwrap_or_else(PoisonError::into_inner);
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => {}
        Err(e) => return Err(redact(&e.to_string())),
    }
    forget(&app)
}

fn forget(app: &AppHandle) -> Result<(), String> {
    match fs::remove_file(file(app)?) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(format!("The kept entries could not be removed: {e}.")),
        _ => Ok(()),
    }
}

/// The link as it stands. None stands: what was read from one is cleared.
fn standing(app: &AppHandle) -> Result<Option<String>, String> {
    match entry()?.get_password() {
        Ok(address) => Ok(Some(address)),
        Err(keyring::Error::NoEntry) => forget(app).map(|()| None),
        Err(e) => Err(redact(&e.to_string())),
    }
}

/// What is kept; read again from the link when it is older than 15 minutes, or when the person presses.
#[tauri::command]
pub async fn calendar_read(app: AppHandle, again: bool, zone: String) -> Result<State, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = kept(&app)?;
        // Without events kept there is no calendar, and the Keychain is not asked.
        if state.server.is_none() || (!again && now().saturating_sub(state.tried_at) < EVERY) {
            return Ok(state);
        }
        let Some(address) = standing(&app)? else { return Ok(State::default()) };
        let state = read_now(&address, &zone, state);
        let _held = LINK.lock().unwrap_or_else(PoisonError::into_inner);
        // Removed or changed while this read was on its way: what it read is not kept.
        match standing(&app)? {
            Some(now) if now == address => keep(&app, &state).map(|()| state),
            Some(_) => kept(&app),
            None => Ok(State::default()),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}
