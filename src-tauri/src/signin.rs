//! One-click sign-in (design note O): the decisions live in `lios_engine::signin` (tested with a scripted engine, a fake
//! clock and the real engine); this file is the window side: the events, the browser, the front of the screen, and the commands.

use lios_engine::unwaited::or_log;
use std::{path::PathBuf, time::Duration};

use lios_engine::signin::{Card, Flow, Host, SignInEvent, Switched, cards, is_model_unavailable};
use lios_engine::UiEvent;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::state::AppState;

struct RealHost {
    app: AppHandle,
}

impl Host for RealHost {
    fn emit(&self, event: SignInEvent) {
        let _ = self.app.emit("signin", event); // ignored: the window has gone, and nobody is there to read it
    }
    fn open_page(&self, url: &str) {
        // A test build keeps the page for the test to read instead of opening a browser on someone's computer. This code is
        // not compiled into a shipping build (checked by scripts/check-release-clean.sh).
        #[cfg(feature = "test-bridge")]
        if std::env::var_os("LIOS_TEST_BRIDGE").is_some() {
            let _ = std::fs::write(self.data_dir().join("signin-url.txt"), url); // ignored: test builds only; the test misses the file
            return;
        }
        or_log("open the sign-in page in the browser", open_in_browser(&self.app, url));
    }
    fn bring_to_front(&self) {
        if let Some(window) = self.app.get_webview_window("main") {
            // ignored, all three: the person is signed in either way and finds the window themselves
            let _ = window.show();
            let _ = window.unminimize(); // ignored: as above
            let _ = window.set_focus(); // ignored: as above
        }
    }
    fn poke(&self, url: &str) {
        lios_engine::signin::poke_loopback(url);
    }
    fn data_dir(&self) -> PathBuf {
        self.app.path().app_local_data_dir().unwrap_or_default()
    }
    fn model_chosen(&self) {
        self.app.state::<AppState>().model_chosen();
    }
    fn sleep(&self, d: Duration) {
        std::thread::sleep(d);
    }
    fn now_ms(&self) -> u64 {
        use std::sync::OnceLock;
        static START: OnceLock<std::time::Instant> = OnceLock::new();
        START.get_or_init(std::time::Instant::now).elapsed().as_millis() as u64
    }
}

fn open_in_browser(app: &AppHandle, url: &str) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let parsed = url::Url::parse(url).map_err(|e| e.to_string())?;
    if parsed.scheme() != "https" {
        return Err("only https sign-in pages are opened".into());
    }
    app.opener().open_url(parsed.as_str(), None::<&str>).map_err(|e| e.to_string())
}

/// Lets the event thread hand sign-in events to the flow first. True: the window must not see the event.
pub fn observe(app: &AppHandle, event: &UiEvent) -> bool {
    app.state::<Flow>().observe(event, &RealHost { app: app.clone() })
}

fn say(e: impl ToString) -> String {
    lios_engine::redact::redact(&e.to_string())
}

/// The sign-in cards, plainly named.
#[tauri::command]
pub async fn account_cards(state: State<'_, AppState>) -> Result<Vec<Card>, String> {
    let handle = state.handle()?;
    tauri::async_runtime::spawn_blocking(move || {
        let list = handle.login_providers().map_err(say)?;
        let credential = |id: &str| handle.account_label(id).ok().flatten().is_some();
        Ok(cards(&list, &credential))
    })
    .await
    .map_err(say)?
}

fn root(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(crate::modules::profile(app)?.root().to_path_buf())
}

/// What the person agreed to and which AI companies are switched off.
#[tauri::command]
pub fn signin_terms(app: AppHandle) -> Result<lios_engine::signins::Signins, String> {
    lios_engine::signins::read(&root(&app)?).map_err(say)
}

#[tauri::command]
pub fn signin_agree(app: AppHandle, provider_id: String, words: u32) -> Result<(), String> {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    lios_engine::signins::agree(&root(&app)?, &provider_id, words, now).map_err(say)
}

#[tauri::command]
pub fn signin_switch(app: AppHandle, provider_id: String, on: bool) -> Result<(), String> {
    lios_engine::signins::switch(&root(&app)?, &provider_id, on).map_err(say)
}

/// Signs in. Returns when it is over: `Ok` when connected, cancelled or signed in without a usable model, `Err` with plain
/// words when it failed. The window follows the `signin` events, not this return value.
#[tauri::command]
pub async fn account_login(app: AppHandle, provider_id: String) -> Result<(), String> {
    let terms = lios_engine::signins::read(&root(&app)?).map_err(say)?;
    if let Some(company) = lios_engine::signins::switched_off(&terms, &provider_id) {
        return Err(lios_engine::signins::refusal(company));
    }
    let handle = app.state::<AppState>().handle()?;
    tauri::async_runtime::spawn_blocking(move || app.state::<Flow>().run(&handle, &RealHost { app: app.clone() }, &provider_id))
        .await
        .map_err(say)?
}

#[tauri::command]
pub async fn account_cancel(app: AppHandle) -> Result<(), String> {
    let handle = app.state::<AppState>().handle()?;
    tauri::async_runtime::spawn_blocking(move || app.state::<Flow>().cancel(&handle, &RealHost { app: app.clone() })).await.map_err(say)
}

#[tauri::command]
pub async fn account_paste(app: AppHandle, code: String) -> Result<(), String> {
    let handle = app.state::<AppState>().handle()?;
    tauri::async_runtime::spawn_blocking(move || app.state::<Flow>().paste(&handle, &code)).await.map_err(say)?
}

/// The first message was refused because the account cannot use the chosen model: switch to the next best one, once.
#[tauri::command]
pub async fn model_fallback(app: AppHandle) -> Result<Option<Switched>, String> {
    let handle = app.state::<AppState>().handle()?;
    tauri::async_runtime::spawn_blocking(move || {
        let data_dir = app.path().app_local_data_dir().map_err(say)?;
        Ok(app.state::<Flow>().switch_to_next(&handle, &data_dir))
    })
    .await
    .map_err(say)?
}

/// Whether an error text means "that model is not available to this account". One definition, shared with the window.
#[tauri::command]
pub fn model_error_is_unavailable(error: String) -> bool {
    is_model_unavailable(&error)
}
