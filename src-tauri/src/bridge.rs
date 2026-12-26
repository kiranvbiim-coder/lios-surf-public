//! Test bridge: lets a script drive the real app window. Compiled only with the `test-bridge` feature and started only
//! when `LIOS_TEST_BRIDGE=1` is set, so a distributed build contains none of it.
//!
//! Transport: loopback TCP, not HTTP (a web page cannot speak it), with a random 128-bit token kept in a 0600 file inside the
//! throwaway data folder; and it refuses to start unless that folder is under the system temp directory.
//! Protocol: one JSON object per line over the socket, each carrying the token from `bridge.json` (written
//! into the app's data folder at start): `{"token":..,"op":"eval","js":"<function body that returns a value>"}` runs in
//! the window and answers `{"ok":true,"value":..}`; `{"op":"screenshot","path":..}` saves the screen (macOS
//! `screencapture`); `{"op":"ping"}`.

use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Write},
    net::{TcpListener, TcpStream},
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
        mpsc,
    },
    time::Duration,
};

use rand_core::{OsRng, RngCore};
use serde_json::{Value, json};
use tauri::{AppHandle, Manager, State};

#[derive(Default)]
pub struct Pending {
    next: AtomicU64,
    waiting: Mutex<HashMap<u64, mpsc::Sender<(bool, String)>>>,
}

/// Called by the page when a script finishes.
#[tauri::command]
pub fn bridge_result(pending: State<'_, Pending>, id: u64, ok: bool, value: String) {
    if let Some(tx) = pending.waiting.lock().unwrap().remove(&id) {
        let _ = tx.send((ok, value)); // ignored: the script's time was up and nobody waits any more
    }
}

pub fn start(app: &AppHandle) -> Result<(), String> {
    if std::env::var_os("LIOS_TEST_BRIDGE").is_none() {
        return Ok(());
    }
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let port = listener.local_addr().map_err(|e| lios_engine::redact::redact(&e.to_string()))?.port();
    let mut raw = [0u8; 16];
    OsRng.fill_bytes(&mut raw);
    let token: String = raw.iter().map(|b| format!("{b:02x}")).collect();
    let data = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    // A throwaway data folder by construction: the bridge refuses to run against anyone's real app data.
    let temp = std::env::temp_dir()
        .canonicalize()
        .unwrap_or_else(|_| std::env::temp_dir());
    std::fs::create_dir_all(&data).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let real = data.canonicalize().unwrap_or_else(|_| data.clone());
    if !is_throwaway(&real, &temp) {
        return Err(format!(
            "the test bridge only runs with a data folder under {} (launch with HOME=<a temporary folder>); {} is not",
            temp.display(),
            real.display()
        ));
    }
    std::fs::write(
        data.join("bridge.json"),
        json!({"port": port, "token": token, "pid": std::process::id()}).to_string(),
    )
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(
            data.join("bridge.json"),
            std::fs::Permissions::from_mode(0o600),
        )
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let (app, token) = (app.clone(), token.clone());
            std::thread::spawn(move || serve(stream, &app, &token));
        }
    });
    Ok(())
}

fn serve(stream: TcpStream, app: &AppHandle, token: &str) {
    let Ok(read) = stream.try_clone() else { return };
    let mut write = stream;
    for line in BufReader::new(read).lines().map_while(Result::ok) {
        let reply = match serde_json::from_str::<Value>(&line) {
            Ok(req) if req["token"] == token => handle(app, &req),
            Ok(_) => json!({"ok": false, "value": "bad token"}),
            Err(e) => json!({"ok": false, "value": format!("not json: {e}")}),
        };
        if writeln!(write, "{reply}").is_err() {
            return;
        }
    }
}

fn handle(app: &AppHandle, req: &Value) -> Value {
    match req["op"].as_str().unwrap_or("") {
        "ping" => json!({"ok": true, "value": "pong"}),
        "screenshot" => {
            let Some(path) = req["path"].as_str() else {
                return json!({"ok": false, "value": "path is required"});
            };
            // Only this app's window (by its window number, so other windows on top never show), never the screen.
            let Some(window) = app.get_webview_window("main") else {
                return json!({"ok": false, "value": "no main window"});
            };
            let Some(number) = window_number(&window) else {
                return json!({"ok": false, "value": "window capture is only built for macOS so far"});
            };
            let status = std::process::Command::new("screencapture")
                .args(["-x", "-o", "-l", &number.to_string(), path])
                .status();
            json!({"ok": status.map(|s| s.success()).unwrap_or(false), "value": path})
        }
        "eval" => {
            let Some(js) = req["js"].as_str() else {
                return json!({"ok": false, "value": "js is required"});
            };
            let timeout = Duration::from_millis(req["timeoutMs"].as_u64().unwrap_or(30_000));
            let pending = app.state::<Pending>();
            let id = pending.next.fetch_add(1, Ordering::SeqCst);
            let (tx, rx) = mpsc::channel();
            pending.waiting.lock().unwrap().insert(id, tx);
            let wrapped = format!(
                "(async()=>{{try{{const v=await (async()=>{{{js}\n}})();window.__TAURI_INTERNALS__.invoke('bridge_result',{{id:{id},ok:true,value:JSON.stringify(v===undefined?null:v)}})}}catch(e){{window.__TAURI_INTERNALS__.invoke('bridge_result',{{id:{id},ok:false,value:String(e&&e.stack||e)}})}}}})()"
            );
            let Some(window) = app.get_webview_window("main") else {
                return json!({"ok": false, "value": "no main window"});
            };
            if let Err(e) = window.eval(wrapped) {
                return json!({"ok": false, "value": e.to_string()});
            }
            match rx.recv_timeout(timeout) {
                Ok((ok, value)) => {
                    let parsed = if ok {
                        serde_json::from_str(&value).unwrap_or(Value::String(value))
                    } else {
                        Value::String(value)
                    };
                    json!({"ok": ok, "value": parsed})
                }
                Err(_) => {
                    pending.waiting.lock().unwrap().remove(&id);
                    json!({"ok": false, "value": "timed out waiting for the page"})
                }
            }
        }
        other => json!({"ok": false, "value": format!("unknown op {other}")}),
    }
}

/// The bridge may only run against a data folder inside the system temp directory.
fn is_throwaway(data: &std::path::Path, temp: &std::path::Path) -> bool {
    data.starts_with(temp)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn only_a_folder_inside_the_temp_directory_counts_as_throwaway() {
        let temp = Path::new("/var/folders/ab/T");
        assert!(is_throwaway(
            Path::new("/var/folders/ab/T/lios-win/Library/Application Support/x"),
            temp
        ));
        assert!(!is_throwaway(
            Path::new("/Users/quinn/Library/Application Support/com.examplecompany.lios-surf"),
            temp
        ));
        assert!(
            !is_throwaway(Path::new("/var/folders/ab/T-evil/x"), temp),
            "a sibling with the same prefix is not inside"
        );
    }
}

#[cfg(target_os = "macos")]
fn window_number(window: &tauri::WebviewWindow) -> Option<isize> {
    use objc2::{msg_send, runtime::AnyObject};
    let ptr = window.ns_window().ok()? as *mut AnyObject;
    if ptr.is_null() {
        return None;
    }
    // SAFETY: `ns_window` returns the live NSWindow of this webview window; `windowNumber` is a plain getter.
    Some(unsafe { msg_send![&*ptr, windowNumber] })
}

#[cfg(not(target_os = "macos"))]
fn window_number(_window: &tauri::WebviewWindow) -> Option<isize> {
    None
}
