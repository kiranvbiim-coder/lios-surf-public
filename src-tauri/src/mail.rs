//! The person's mail account. The app password goes from the field to the Keychain and nowhere else: it is never given back to the window, and no chat, log or
//! backup holds it. The address stands in `mail.json`, which a backup leaves out. These commands are the window's own; the AI cannot call them, so a mail is
//! only ever sent by the person's press on the card that shows it.

use std::{fs, io, path::PathBuf};

use lios_engine::{
    mail::{self, Account, Head, Mail, Outgoing, Waiting},
    redact::redact,
    safe_file,
};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::state::AppState;

/// While the AI of an open chat may use the mouse and the keyboard it could press "Send this mail" itself.
const HANDS: &str = "Not sent: the AI of an open chat may use your mouse and keyboard, so it could press this button itself. Switch that off in that chat (Skills and tools, Mouse and keyboard) or close the chat, then send.";

fn hands(app: &AppHandle) -> bool {
    let state = app.state::<AppState>();
    state.chats().iter().any(|chat| state.handle_for(chat.run).is_ok_and(|h| h.screen_allowed()))
}

/// Why nothing can be sent just now, for the card.
#[tauri::command]
pub fn mail_blocked(app: AppHandle) -> Option<String> {
    hands(&app).then(|| HANDS.to_owned())
}

const SERVICE: &str = "com.examplecompany.lios-surf";
const ACCOUNT: &str = "mail-password";

#[derive(Debug, Default, Serialize, Deserialize)]
pub struct State {
    pub address: Option<String>,
}

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, ACCOUNT).map_err(|e| redact(&e.to_string()))
}

fn file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_local_data_dir().map_err(|e| redact(&e.to_string()))?.join("mail.json"))
}

fn kept(app: &AppHandle) -> Result<State, String> {
    safe_file::read::<State>(&file(app)?).map_or_else(|_| Ok(State::default()), Ok)
}

/// The account as it stands; its password is read from the Keychain for this one request.
fn account(app: &AppHandle) -> Result<Account, String> {
    let address = kept(app)?.address.ok_or("No mail account is connected.")?;
    let password = entry()?.get_password().map_err(|e| match e {
        keyring::Error::NoEntry => "The app password is not in the password store any more. Remove the account and add it again.".to_owned(),
        other => redact(&other.to_string()),
    })?;
    Ok(Account::gmail(&address, &password))
}

async fn off<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| redact(&e.to_string()))?
}

#[tauri::command]
pub fn mail_state(app: AppHandle) -> Result<State, String> {
    kept(&app)
}

/// The account is kept only when both servers took the address and the password.
#[tauri::command]
pub async fn mail_connect(app: AppHandle, address: String, password: String) -> Result<State, String> {
    off(move || {
        let address = address.trim().to_owned();
        // Google shows the 16 letters in groups of four; typed with the spaces it is the same password.
        let password: String = password.chars().filter(|c| !c.is_whitespace()).collect();
        if address.split_once('@').is_none_or(|(name, server)| name.is_empty() || !server.contains('.')) {
            return Err("That is not a mail address.".to_owned());
        }
        if password.len() != 16 || !password.chars().all(|c| c.is_ascii_lowercase()) {
            return Err("An app password of Google has 16 small letters. Your usual password does not work here.".into());
        }
        mail::check(&Account::gmail(&address, &password))?;
        entry()?.set_password(&password).map_err(|e| redact(&e.to_string()))?;
        let state = State { address: Some(address) };
        safe_file::write(&file(&app)?, &serde_json::to_vec_pretty(&state).map_err(|e| redact(&e.to_string()))?).map_err(|e| redact(&e.to_string()))?;
        Ok(state)
    })
    .await
}

/// The key goes out of the password store, and the address with it.
#[tauri::command]
pub async fn mail_remove(app: AppHandle) -> Result<(), String> {
    off(move || {
        match entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => {}
            Err(e) => return Err(redact(&e.to_string())),
        }
        match fs::remove_file(file(&app)?) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(format!("The mail address could not be removed: {e}.")),
            _ => Ok(()),
        }
    })
    .await
}

#[tauri::command]
pub async fn mail_list(app: AppHandle, words: String) -> Result<Vec<Head>, String> {
    off(move || mail::list(&account(&app)?, &words)).await
}

#[tauri::command]
pub async fn mail_read(app: AppHandle, id: String) -> Result<Mail, String> {
    off(move || mail::read(&account(&app)?, &id)).await
}

/// `from` is the address the card showed: another account since then, and nothing goes.
/// The mails of the last 14 days with no answer from the person. Asked only when My day is opened.
#[tauri::command]
pub async fn mail_waiting(app: AppHandle) -> Result<Vec<Waiting>, String> {
    off(move || {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64);
        mail::waiting(&account(&app)?, now)
    })
    .await
}

#[tauri::command]
pub async fn mail_send(app: AppHandle, from: String, mail: Outgoing) -> Result<(), String> {
    if hands(&app) {
        return Err(HANDS.into());
    }
    off(move || {
        let account = account(&app)?;
        if account.address != from {
            return Err("The mail account was changed since this card was shown. Look at the mail again.".into());
        }
        lios_engine::mail::send(&account, &mail)
    })
    .await
}
