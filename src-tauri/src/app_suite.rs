//! The window's side of a Suite that is an app of its own (`lios_engine::suite_app` starts it and carries requests to it): the tab, the
//! requests of its page, and what a page inside a frame cannot do itself - saving a file, showing or printing one, opening an address.

use std::path::{Path, PathBuf};

use lios_engine::{Profile, modules::Module, suite_app};
use tauri::{AppHandle, Manager, http, ipc::InvokeBody};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tauri_plugin_opener::OpenerExt;

use crate::panels::{PanelInfo, page_url};

/// The kinds of file opened with the system's own viewer. Anything else is only ever saved where the person says: opening a file can run it.
const SHOWN: &[&str] = &["pdf", "png", "jpg", "jpeg"];
const MOST_HANDED: usize = 64 * 1024 * 1024;
const NOT_UNDERSTOOD: &str = "The app asked for something that isn't understood, so nothing was done.";

/// The one tab an app Suite has: its own page.
pub fn panel_of(module: &Module) -> Option<PanelInfo> {
    module.manifest.app.as_ref()?;
    Some(PanelInfo {
        suite_id: module.manifest.id.clone(),
        suite: module.manifest.name.clone(),
        screen_id: "app".into(),
        title: module.manifest.name.clone(),
        url: page_url(&module.manifest.id, ""),
        app: true,
    })
}

fn running(profile: &Profile, module: &Module) -> Result<std::sync::Arc<suite_app::App>, String> {
    let spec = module.manifest.app.as_ref().ok_or("This Suite has no app")?;
    let id = &module.manifest.id;
    let engine = crate::state::engine_binary()?;
    suite_app::running(id, &engine, &module.dir, &profile.module_data_dir(id), spec).map_err(|why| {
        lios_engine::unwaited::or_log(&format!("start the app of {id}"), Err::<(), _>(why.clone()));
        why
    })
}

/// Starts the apps of the Suites that are on, so their AI actions work before a tab is opened, and ends those of the others.
pub fn keep_up(profile: &Profile, modules: &[Module]) {
    let apps: Vec<Module> = modules.iter().filter(|m| m.manifest.app.is_some()).cloned().collect();
    suite_app::keep_only(&apps.iter().map(|m| m.manifest.id.as_str()).collect::<Vec<_>>());
    let profile = profile.clone();
    if !apps.is_empty() {
        std::thread::spawn(move || {
            for module in apps {
                drop(running(&profile, &module)); // a failure is logged, and said when the tab is opened
            }
        });
    }
}

/// One request of an app's page.
pub fn answer(profile: &Profile, module: &Module, request: http::Request<Vec<u8>>) -> http::Response<Vec<u8>> {
    let (head, body) = request.into_parts();
    let reply = match running(profile, module) {
        Ok(app) => {
            let headers: Vec<(String, String)> =
                head.headers.iter().filter_map(|(k, v)| Some((k.as_str().to_owned(), v.to_str().ok()?.to_owned()))).collect();
            let path = head.uri.path_and_query().map_or("/", |p| p.as_str());
            app.forward(head.method.as_str(), path, &headers, body)
        }
        Err(_) => suite_app::Reply {
            status: 502,
            headers: vec![("Content-Type".into(), "text/plain; charset=utf-8".into())],
            body: suite_app::NOT_STARTED.as_bytes().to_vec(),
        },
    };
    let mut response = http::Response::builder().status(reply.status).header("X-Content-Type-Options", "nosniff");
    for (name, value) in reply.headers {
        response = response.header(name, value);
    }
    response.body(reply.body).unwrap_or_else(|_| http::Response::new(Vec::new()))
}

/// A plain file name from whatever the page called it.
fn file_name(asked: &str) -> String {
    let name: String = asked
        .chars()
        .filter(|c| !c.is_control() && !"/\\:*?\"<>|".contains(*c))
        .take(120)
        .collect();
    let name = name.trim().trim_start_matches('.').to_owned();
    if name.is_empty() { "file".into() } else { name }
}

/// A file made by an app's page: `save` asks where; `open` and `print-file` show it in the system's viewer (where it is printed);
/// `print` shows a paper the page wrote, with the print dialog over it. Answers a sentence for the person, or nothing.
#[tauri::command]
pub async fn app_hand(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let header = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or("").to_owned();
    let kind = header("lios-kind");
    let decoded: String = url::form_urlencoded::parse(format!("n={}", header("lios-name")).as_bytes())
        .find(|(k, _)| k == "n")
        .map(|(_, v)| v.into_owned())
        .unwrap_or_default();
    let InvokeBody::Raw(bytes) = request.body() else { return Err(NOT_UNDERSTOOD.into()) };
    if bytes.len() > MOST_HANDED {
        return Err("This file is too large (over 64 MB).".into());
    }
    let bytes = bytes.clone();
    let title = header("lios-title");
    tauri::async_runtime::spawn_blocking(move || hand(&app, &kind, &decoded, &title, bytes)).await.map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

fn hand(app: &AppHandle, kind: &str, asked: &str, title: &str, bytes: Vec<u8>) -> Result<String, String> {
    let failed = |e: std::io::Error| format!("The file could not be written: {e}.");
    let pdf = bytes.starts_with(b"%PDF-");
    let mut name = file_name(if asked.is_empty() { title } else { asked });
    if Path::new(&name).extension().is_none() && pdf {
        name.push_str(".pdf");
    }
    match kind {
        "print" => {
            let page = String::from_utf8(bytes).map_err(|_| NOT_UNDERSTOOD.to_owned())?;
            crate::print_page::show(app, title, &page).map(|()| String::new())
        }
        "save" => {
            let Some(chosen) = app.dialog().file().set_file_name(&name).blocking_save_file() else { return Ok(String::new()) };
            let path = chosen.into_path().map_err(|e| e.to_string())?;
            std::fs::write(&path, bytes).map_err(failed)?;
            Ok(format!("Saved as {}.", path.file_name().unwrap_or_default().to_string_lossy()))
        }
        "open" | "print-file" => {
            let extension = Path::new(&name).extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
            if !SHOWN.contains(&extension.as_str()) || (extension == "pdf" && !pdf) {
                return hand(app, "save", &name, title, bytes);
            }
            let path = shown_folder(app)?.join(&name);
            std::fs::write(&path, bytes).map_err(failed)?;
            app.opener().open_path(path.to_string_lossy(), None::<&str>).map_err(|e| format!("It could not be opened: {e}."))?;
            Ok(if kind == "print-file" { "It is open in your PDF viewer. Print it from there.".into() } else { String::new() })
        }
        _ => Err(NOT_UNDERSTOOD.into()),
    }
}

/// Files handed to the system's viewer stay only until the next start: a bill is not left lying in a cache.
pub fn clear_shown(app: &AppHandle) {
    if let Ok(cache) = app.path().app_cache_dir() {
        let folder = cache.join("handed");
        if folder.exists() {
            lios_engine::unwaited::or_log("clear the files shown last time", std::fs::remove_dir_all(folder));
        }
    }
}

fn shown_folder(app: &AppHandle) -> Result<PathBuf, String> {
    let folder = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("handed");
    std::fs::create_dir_all(&folder).map_err(|e| format!("The file could not be written: {e}."))?;
    Ok(folder)
}

/// An address an app's page wants to open. The person sees it and says yes: an address can carry words out.
#[tauri::command]
pub async fn app_link(app: AppHandle, address: String) -> Result<(), String> {
    let known = ["https://", "http://", "mailto:", "tel:", "whatsapp://"].iter().any(|s| address.starts_with(s));
    if !known || address.len() > 4000 || address.chars().any(char::is_control) {
        return Err(NOT_UNDERSTOOD.into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let shown: String = if address.chars().count() > 300 { address.chars().take(300).chain(['…']).collect() } else { address.clone() };
        let yes = app
            .dialog()
            .message(shown)
            .title("Open this outside LiOS-Surf?")
            .buttons(MessageDialogButtons::OkCancelCustom("Open".into(), "Cancel".into()))
            .blocking_show();
        if !yes {
            return Ok(());
        }
        app.opener().open_url(address, None::<&str>).map_err(|e| format!("It could not be opened: {e}."))
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_name_from_the_page_never_leaves_the_folder_or_hides() {
        assert_eq!(super::file_name("../../.zshrc"), "zshrc");
        assert_eq!(super::file_name("a/b\\c:d\n.pdf"), "abcd.pdf");
        assert_eq!(super::file_name("..."), "file");
    }
}
