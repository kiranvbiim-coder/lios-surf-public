//! LiOS-Surf updating itself (F57), by Tauri's own updater, whose files are signed with a key only the publisher holds (docs/RELEASE.md). Off until a
//! build is made with that key's public half and the address the signed list stands at: LIOS_UPDATE_PUBKEY and LIOS_UPDATE_URL at build time.
//! Without both there is no updater in the running program and no request is made.

use std::sync::{Mutex, PoisonError};

use tauri::AppHandle;
use tauri_plugin_updater::UpdaterExt as _;

const SET_UP: Option<(&str, &str)> = match (option_env!("LIOS_UPDATE_PUBKEY"), option_env!("LIOS_UPDATE_URL")) {
    (Some(key), Some(address)) => Some((key, address)),
    _ => None,
};

const OFF: &str = "Updates are not set up in this build.";
/// The new version as fetched, its signature checked, until the person's press puts it in place.
static HELD: Mutex<Option<(tauri_plugin_updater::Update, Vec<u8>)>> = Mutex::new(None);

pub fn plugin(app: &AppHandle) -> tauri::Result<()> {
    match SET_UP {
        Some((key, _)) => app.plugin(tauri_plugin_updater::Builder::new().pubkey(key).build()),
        None => Ok(()),
    }
}

async fn found(app: &AppHandle) -> Result<Option<tauri_plugin_updater::Update>, String> {
    let (_, address) = SET_UP.ok_or(OFF)?;
    let address = address.parse().map_err(|_| "The address for updates cannot be read.")?;
    let updater = app.updater_builder().endpoints(vec![address]).and_then(|b| b.build()).map_err(say)?;
    updater.check().await.map_err(say)
}

fn say(error: impl std::fmt::Display) -> String {
    lios_engine::redact::redact(&error.to_string())
}

#[tauri::command]
pub fn updates_set_up() -> bool {
    SET_UP.is_some()
}

/// The version that can be had, when there is a newer one. Asked on the person's press, and once a day where updates are set up (src/updateRun.ts).
#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<Option<String>, String> {
    Ok(found(&app).await?.map(|update| update.version))
}

/// Fetches it and checks its signature; nothing is replaced yet.
#[tauri::command]
pub async fn fetch_update(app: AppHandle) -> Result<(), String> {
    let update = found(&app).await?.ok_or("There is no newer version.")?;
    let bytes = update.download(|_, _| {}, || {}).await.map_err(say)?;
    *HELD.lock().unwrap_or_else(PoisonError::into_inner) = Some((update, bytes));
    Ok(())
}

/// Puts what was fetched in the app's place, unless a chat works: it would be ended. The window asks about an unsaved paper, then opens again.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    if let Some(why) = crate::background::in_the_way(&app) {
        return Err(why.into());
    }
    let (update, bytes) = HELD.lock().unwrap_or_else(PoisonError::into_inner).take().ok_or("Fetch the new version first.")?;
    tauri::async_runtime::spawn_blocking(move || update.install(bytes).map_err(say)).await.map_err(say)?
}

#[cfg(test)]
mod tests {
    use std::io::{Read as _, Write as _};

    use tauri_plugin_updater::UpdaterExt as _;

    /// What `scripts/release/update-list.mjs` made with a throw-away key, served on this computer and asked for by the updater itself: the right file
    /// is taken, a changed one refused. Its folder (`src-tauri/.update-test`: latest.json, the packed app, key.pub) is made for one run and removed:
    /// `node scripts/release/update-list.mjs --app <made-up.app> --base http://127.0.0.1:47391 --out src-tauri/.update-test`, the public key beside it.
    #[test]
    #[ignore = "needs a list made with a throw-away key"]
    fn the_signed_list_is_taken_and_a_changed_file_is_refused() {
        let folder = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(".update-test");
        let read = |name: &str| std::fs::read(folder.join(name)).unwrap();
        let list = read("latest.json");
        let app_name = serde_json::from_slice::<serde_json::Value>(&list).unwrap()["platforms"]["darwin-aarch64"]["url"].as_str().unwrap().rsplit('/').next().unwrap().to_owned();
        let packed = read(&app_name);
        let key = String::from_utf8(read("key.pub")).unwrap().trim().to_owned();
        let changed = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let server = std::net::TcpListener::bind("127.0.0.1:47391").unwrap();
        std::thread::spawn({
            let (list, packed, changed) = (list, packed.clone(), changed.clone());
            move || {
                for mut to in server.incoming().flatten() {
                    let mut asked = [0; 2048];
                    let n = to.read(&mut asked).unwrap_or(0);
                    let mut body = if String::from_utf8_lossy(&asked[..n]).contains("latest.json") { list.clone() } else { packed.clone() };
                    if changed.load(std::sync::atomic::Ordering::SeqCst) && body.len() == packed.len() {
                        let at = body.len() / 2;
                        body[at] ^= 1;
                    }
                    let _ = write!(to, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                    let _ = to.write_all(&body);
                }
            }
        });
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.config_mut().plugins.0.insert("updater".into(), serde_json::json!({ "pubkey": "", "dangerousInsecureTransportProtocol": true }));
        context.package_info_mut().version = "0.1.2400".parse().unwrap();
        let app = tauri::test::mock_builder().plugin(tauri_plugin_updater::Builder::new().pubkey(key).build()).build(context).unwrap();
        let fetch = || tauri::async_runtime::block_on(async {
            let updater = app.updater_builder().target("darwin-aarch64").endpoints(vec!["http://127.0.0.1:47391/latest.json".parse().unwrap()]).unwrap().build().unwrap();
            let update = updater.check().await.unwrap().expect("a newer version is in the list");
            update.download(|_, _| {}, || {}).await.map(|bytes| bytes.len())
        });
        assert_eq!(fetch().expect("the right file is taken"), packed.len());
        changed.store(true, std::sync::atomic::Ordering::SeqCst);
        let refused = fetch().expect_err("a file that is not the signed one");
        println!("refused: {refused}");
    }
}
