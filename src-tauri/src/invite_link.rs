//! An invitation pressed as a link (`lios-surf:join#lios1.…`): only the app opens it, never a web page (docs/POST-OFFICE.md 4.1). It fills the box of the
//! join screen and nothing else: the person still writes their name and presses.
//! The scheme is registered on a Mac only (tauri.macos.conf.json): elsewhere a pressed link would start a second LiOS on the same data.

use std::sync::{Mutex, PoisonError};

use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_deep_link::DeepLinkExt;

const MARK: &str = "lios-surf:join#lios1.";

/// The link that waits for the window to take it.
#[derive(Default)]
pub struct Waiting(Mutex<Option<String>>);

/// Anybody can make a link: only the one shape an invitation has goes on.
fn invitation(url: &str) -> Option<&str> {
    let code = url.strip_prefix(MARK)?;
    (!code.is_empty() && code.len() < 20_000 && code.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')).then_some(url)
}

pub fn listen(app: &AppHandle) {
    let to = app.clone();
    app.deep_link().on_open_url(move |event| {
        let Some(link) = event.urls().iter().find_map(|url| invitation(url.as_str()).map(str::to_owned)) else { return };
        *to.state::<Waiting>().0.lock().unwrap_or_else(PoisonError::into_inner) = Some(link);
        if let Some(window) = to.get_webview_window("main") {
            lios_engine::unwaited::or_log("bring the window to an invitation", window.show().and_then(|()| window.set_focus()));
        }
        lios_engine::unwaited::or_log("say that an invitation came", to.emit("invite-link", ()));
    });
}

#[tauri::command]
pub fn take_invite_link(waiting: tauri::State<'_, Waiting>) -> Option<String> {
    waiting.0.lock().unwrap_or_else(PoisonError::into_inner).take()
}
