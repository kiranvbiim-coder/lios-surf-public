//! The window's own frame, which each system wants differently (tauri.macos/windows/linux.conf.json):
//! macOS keeps its three round buttons over our 40 px bar (y 22 puts their middle at 20: measured in a picture on macOS 27.3, where 20 gave 18), Windows gets three buttons drawn by the page, Linux keeps the frame of its desktop.
//! The page learns everything else (focus, full screen) from Tauri's own window events: src/shell/windowChrome.ts.

use tauri::{Manager, Runtime, window::Color};

/// The colour behind the page: seen before the first drawing and at the edge while the window grows. The same as `--bg-canvas` in src/tokens.css, which
/// is one look whatever the system's own is.
const CANVAS: Color = Color(0x00, 0x00, 0x00, 0xFF);

/// Settings the Linux web view reads from the environment when it starts. Called first in `main`, while this is the only thread.
pub fn before_start() {
    #[cfg(target_os = "linux")]
    {
        use webkit2gtk_nvidia_quirk::{ApplyWorkaroundOptions, apply_workaround_with_options_and_webkit_version};
        // Only on NVIDIA, and only the one setting this session needs; everybody else keeps the fast path. A setting the person made stays.
        apply_workaround_with_options_and_webkit_version(ApplyWorkaroundOptions::default(), tauri::webview_version().ok().as_deref());
        // The desktop's own overlay scroll bars redraw at 60 Hz for four seconds after every scroll of a chat that is being written.
        if std::env::var_os("GTK_OVERLAY_SCROLLING").is_none() {
            // SAFETY: the first statements of `main`; no other thread exists that could read the environment.
            unsafe { std::env::set_var("GTK_OVERLAY_SCROLLING", "0") };
        }
    }
}

/// Windows 11 opens its snap choices over the page's own maximize button (`SNAP_BUTTON` in src/shell/WindowButtons.tsx).
pub fn plugins<R: Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_snap_layout::init().button_id("window-maximize").build());
    builder
}

/// The window only, not the page: on macOS colouring the page would make it see-through first.
pub fn at_start<R: Runtime>(app: &tauri::App<R>) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.as_ref().window().set_background_color(Some(CANVAS)); // ignored: only the edge while it grows looks different
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// One colour in two languages: the window's own ground and the page's.
    #[test]
    fn the_ground_of_the_window_is_the_ground_of_the_page() {
        let tokens = include_str!("../../src/tokens.css");
        let Color(r, g, b, _) = CANVAS;
        assert!(tokens.contains(&format!("--bg-canvas: #{r:02X}{g:02X}{b:02X};")), "tokens.css has another ground");
    }
}
