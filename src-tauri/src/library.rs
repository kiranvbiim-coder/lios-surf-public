//! The bundled agent library, host side: tells the engine launch where the shipped folder is. The engine launch checks the folder against its manifest
//! (crates/lios-engine/src/library.rs) and mounts it only when it verifies.

use lios_engine::unwaited::or_log;
use std::path::PathBuf;

use tauri::{AppHandle, Manager};

/// The folder the app ships: the bundled resources in an installed app, the built folder in the source tree for a development run.
fn shipped_dir(app: &AppHandle) -> Option<PathBuf> {
    let installed = app.path().resource_dir().ok().map(|d| d.join("library"));
    let source = cfg!(debug_assertions).then(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../resources/library"));
    installed.into_iter().chain(source).find(|p| p.is_dir())
}

/// Points this app's profile at the shipped library. Called once at start; the engine launch re-checks it every time it starts the engine.
pub fn mount_at_start(app: &AppHandle) {
    let (Ok(data), Some(dir)) = (app.path().app_local_data_dir(), shipped_dir(app)) else { return };
    if let Ok(profile) = lios_engine::Profile::create(&data.join("profile")) {
        or_log("set up the library", lios_engine::library::set_root(&profile, &dir));
    }
}
