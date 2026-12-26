//! "Print or save as PDF": a finished chat as one clean page in a window of its own, with the system's print dialog over it. Every system can keep the page as
//! a PDF there, so nothing of ours has to make one. It is the page the export writes, keys and names masked (`session_html`). The window can do nothing: it
//! has none of the app's commands, runs no script and reaches no address.

use std::sync::{Mutex, PoisonError};

use tauri::{AppHandle, Manager, Runtime, UriSchemeContext, WebviewUrl, WebviewWindowBuilder, http};

pub const SCHEME: &str = "page";
pub const LABEL: &str = "print";

/// The page that is shown now.
#[derive(Default)]
pub struct Page(Mutex<Option<String>>);

impl Page {
    fn held(&self) -> std::sync::MutexGuard<'_, Option<String>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Only the window for printing gets it.
fn answer(label: &str, page: Option<String>) -> http::Response<Vec<u8>> {
    let page = page.filter(|_| label == LABEL);
    http::Response::builder()
        .status(if page.is_some() { 200 } else { 404 })
        .header("Content-Type", "text/html; charset=utf-8")
        .header("Cache-Control", "no-store")
        .header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'")
        .body(page.unwrap_or_default().into_bytes())
        .unwrap_or_default()
}

pub fn protocol<R: Runtime>(ctx: UriSchemeContext<'_, R>, _: http::Request<Vec<u8>>) -> http::Response<Vec<u8>> {
    answer(ctx.webview_label(), ctx.app_handle().state::<Page>().held().clone())
}

/// Dark on paper is a black page: the window for printing is light, whatever the computer is set to.
fn for_paper(html: &str) -> String {
    html.replace("prefers-color-scheme:dark", "min-width:99999px").replace("</style>", "@page{margin:18mm}@media print{body{margin:0;max-width:none}pre,.step{break-inside:avoid}}</style>")
}

/// Shows the page and opens the print dialog when it stands. A page shown before goes.
pub fn show(app: &AppHandle, title: &str, html: &str) -> Result<(), String> {
    const FAILED: &str = "The page could not be opened for printing. Export the chat as a web page and print it from your browser.";
    if let Some(old) = app.get_webview_window(LABEL) {
        lios_engine::unwaited::or_log("close the page that was printed before", old.destroy());
    }
    *app.state::<Page>().held() = Some(for_paper(html));
    // Windows and Android write an address of our own kind as http.
    let address = if cfg!(windows) { format!("http://{SCHEME}.localhost/") } else { format!("{SCHEME}://localhost/") };
    let allowed = address.clone();
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::CustomProtocol(address.parse().map_err(|_| FAILED.to_owned())?))
        .title(title)
        .inner_size(820.0, 900.0)
        .on_navigation(move |to| to.as_str().starts_with(&allowed))
        .on_page_load(|window, load| {
            if load.event() == tauri::webview::PageLoadEvent::Finished {
                lios_engine::unwaited::or_log("open the print dialog", window.print());
            }
        })
        .build()
        .map_err(|e| {
            drop(lios_engine::unwaited::or_log("open the page for printing", Err::<(), _>(e)));
            FAILED.to_owned()
        })?;
    let app = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) && app.get_webview_window(LABEL).is_none() {
            *app.state::<Page>().held() = None;
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_window_for_printing_gets_the_page_and_nothing_runs_in_it() {
        let page = || Some("<p>the chat</p>".to_owned());
        let shown = answer(LABEL, page());
        assert_eq!((shown.status().as_u16(), shown.body().as_slice()), (200, b"<p>the chat</p>".as_slice()));
        let rule = shown.headers()["Content-Security-Policy"].to_str().unwrap();
        assert!(rule.starts_with("default-src 'none'") && !rule.contains("script") && !rule.contains("http"), "{rule}");
        for (label, page) in [("main", page()), (LABEL, None)] {
            let none = answer(label, page);
            assert_eq!((none.status().as_u16(), none.body().len()), (404, 0), "{label}");
        }
    }

    /// The very page of the export: what is masked there is masked here.
    #[test]
    fn a_chat_is_printed_masked_and_light() {
        let dir = std::env::temp_dir().join(format!("lios-print-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (chat, key) = (dir.join("a.jsonl"), format!("sk-{}", "a1b2".repeat(8)));
        let lines = [
            serde_json::json!({"type": "session", "id": "a", "cwd": "/work/project"}),
            serde_json::json!({"type": "message", "id": "m1", "parentId": null, "message": {"role": "user", "content": format!("Use {key} for the letter")}}),
        ];
        std::fs::write(&chat, lines.map(|l| format!("{l}\n")).concat()).unwrap();
        let page = for_paper(&lios_engine::session_html::html_transcript(&chat, "Letter", &lios_engine::display_path::MaskContext::new(std::path::Path::new("/work/project"))).unwrap());
        assert!(page.contains("for the letter") && !page.contains(&key), "{page}");
        assert!(page.contains("@page{margin") && !page.contains("prefers-color-scheme:dark"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
