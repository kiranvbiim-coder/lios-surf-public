//! Letting the AI work in the person's own Chrome, through the engine's browser relay (a Chrome extension plus a small
//! helper Chrome starts). The relay's folder is shared with any OMP the person already uses: if that one is already set up
//! it is reused and nothing in Chrome is touched; otherwise the engine's own `browser-relay install` is run once.

use std::{
    ffi::OsString,
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

use serde::Serialize;
use serde_json::Value;

use crate::{
    config::ConfigStore,
    error::EngineError,
    profile::{BASE_DIR_NAME, Profile},
};

const ICONS: [(&str, &[u8]); 4] = [
    (
        "icons/omp-16.png",
        include_bytes!("../assets/relay-icons/lios-16.png"),
    ),
    (
        "icons/omp-32.png",
        include_bytes!("../assets/relay-icons/lios-32.png"),
    ),
    (
        "icons/omp-48.png",
        include_bytes!("../assets/relay-icons/lios-48.png"),
    ),
    (
        "icons/omp-128.png",
        include_bytes!("../assets/relay-icons/lios-128.png"),
    ),
];
const SHARED_DIR: &str = ".omp";
const BRAND: &str = "LiOS-Surf";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RelayStatus {
    /// The relay is switched on for the AI (setting `browser.relay`).
    pub enabled: bool,
    /// An extension is registered with the relay.
    pub registered: bool,
    /// Where the extension's files are.
    pub extension_dir: Option<String>,
    /// Chrome is connected right now (a relay helper is running).
    pub connected: bool,
    /// A Chrome-family browser is installed.
    pub chrome_found: bool,
    /// The registered extension is one this app installed and branded, not the person's own OMP's.
    pub ours: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ConnectReport {
    /// Existing relay set up by the person's own OMP was reused; Chrome was not touched.
    pub reused: bool,
    pub message: String,
}

/// Where things are, for the person's home folder `home` and this app's own folder `data`.
pub struct RelayPlaces {
    pub home: PathBuf,
    pub data: PathBuf,
}

impl RelayPlaces {
    pub fn from_environment(data: &Path) -> Self {
        let home = std::env::var_os("HOME")
            .or_else(|| std::env::var_os("USERPROFILE"))
            .map(PathBuf::from)
            .unwrap_or_default();
        Self {
            home,
            data: data.to_path_buf(),
        }
    }
    /// The relay folder the browser helper and the engine share.
    fn shared(&self) -> PathBuf {
        self.home.join(SHARED_DIR).join("browser-relay")
    }
    /// The same folder as this app's engine sees it.
    fn linked(&self) -> PathBuf {
        self.home.join(BASE_DIR_NAME).join("browser-relay")
    }
    fn our_extension_dir(&self) -> PathBuf {
        self.data.join("browser-relay").join("extension")
    }
}

fn relay_error(text: impl Into<String>) -> EngineError {
    EngineError::Setting(text.into())
}

/// Makes the engine's relay folder the shared one, so its helper and discovery files are found.
fn link_shared(places: &RelayPlaces) -> Result<(), EngineError> {
    let (target, link) = (places.shared(), places.linked());
    if link.exists() || link.symlink_metadata().is_ok() {
        return Ok(());
    }
    std::fs::create_dir_all(&target)
        .map_err(|e| relay_error(format!("cannot prepare {}: {e}", target.display())))?;
    std::fs::create_dir_all(link.parent().unwrap()).map_err(|e| relay_error(e.to_string()))?;
    #[cfg(unix)]
    std::os::unix::fs::symlink(&target, &link)
        .map_err(|e| relay_error(format!("cannot link {}: {e}", link.display())))?;
    #[cfg(windows)]
    {
        let status = Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&link)
            .arg(&target)
            .output()
            .map_err(|e| relay_error(e.to_string()))?;
        if !status.status.success() {
            return Err(relay_error("cannot link the browser connection folder"));
        }
    }
    Ok(())
}

fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}

fn registered_dirs(relay_folder: &Path) -> Vec<String> {
    read_json(&relay_folder.join("installs.json"))
        .and_then(|v| v.get("installs").cloned())
        .and_then(|v| v.as_array().cloned())
        .map(|rows| {
            rows.iter()
                .filter_map(|r| r.get("dir").and_then(Value::as_str).map(str::to_owned))
                .collect()
        })
        .unwrap_or_default()
}

fn live_helpers(relay_folder: &Path) -> usize {
    let Ok(entries) = std::fs::read_dir(relay_folder.join("endpoints")) else {
        return 0;
    };
    entries
        .flatten()
        .filter(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let Some(pid) = name.split('-').next().and_then(|p| p.parse::<u32>().ok()) else {
                return false;
            };
            process_alive(pid)
        })
        .count()
}

#[cfg(unix)]
fn process_alive(pid: u32) -> bool {
    // SAFETY: signal 0 only checks that the process exists.
    unsafe { libc::kill(pid as libc::pid_t, 0) == 0 }
}
#[cfg(not(unix))]
fn process_alive(_pid: u32) -> bool {
    true
}

fn chrome_installed(home: &Path) -> bool {
    let candidates: Vec<PathBuf> = vec![
        PathBuf::from("/Applications/Google Chrome.app"),
        home.join("Applications/Google Chrome.app"),
        PathBuf::from("/usr/bin/google-chrome"),
        PathBuf::from("/usr/bin/google-chrome-stable"),
        PathBuf::from(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
        PathBuf::from(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
        home.join(r"AppData\Local\Google\Chrome\Application\chrome.exe"),
    ];
    candidates.iter().any(|p| p.exists())
}

/// Gives the staged extension this app's name and icon (nothing else about it changes).
pub fn brand_extension(dir: &Path) -> Result<(), EngineError> {
    let manifest_path = dir.join("manifest.json");
    let mut manifest: Value = read_json(&manifest_path)
        .ok_or_else(|| relay_error("the extension's manifest is missing"))?;
    manifest["name"] = BRAND.into();
    manifest["description"] =
        "Lets the AI in LiOS-Surf work in the Chrome tabs you share, while you watch or stop it."
            .into();
    if let Some(action) = manifest.get_mut("action") {
        action["default_title"] = BRAND.into();
    }
    std::fs::write(
        &manifest_path,
        serde_json::to_string_pretty(&manifest).unwrap_or_default(),
    )
    .map_err(|e| relay_error(e.to_string()))?;
    for (name, bytes) in ICONS {
        let target = dir.join(name);
        if target.parent().is_some_and(Path::exists) {
            std::fs::write(&target, bytes).map_err(|e| relay_error(e.to_string()))?;
        }
    }
    for (file, from, to) in [
        ("panel.html", "<title>omp</title>", "<title>LiOS-Surf</title>"),
        (
            "offscreen.html",
            "<title>omp GIF export</title>",
            "<title>LiOS-Surf GIF export</title>",
        ),
    ] {
        let path = dir.join(file);
        if let Ok(text) = std::fs::read_to_string(&path) {
            std::fs::write(&path, text.replace(from, to)).map_err(|_| relay_error("the browser add-on could not be given its name"))?;
        }
    }
    Ok(())
}

fn is_branded(dir: &Path) -> bool {
    read_json(&dir.join("manifest.json"))
        .and_then(|m| m.get("name").and_then(Value::as_str).map(|n| n == BRAND))
        .unwrap_or(false)
}

/// Current state, and puts the brand back on this app's own extension if an engine sync had replaced it.
pub fn status(store: &ConfigStore, places: &RelayPlaces) -> RelayStatus {
    let folder = if places.linked().exists() {
        places.linked()
    } else {
        places.shared()
    };
    let dirs = registered_dirs(&folder);
    let ours_dir = places.our_extension_dir();
    let ours_real = std::fs::canonicalize(&ours_dir).unwrap_or_else(|_| ours_dir.clone());
    let ours = dirs
        .iter()
        .any(|d| std::fs::canonicalize(d).unwrap_or_else(|_| PathBuf::from(d)) == ours_real);
    if ours && ours_dir.join("manifest.json").exists() && !is_branded(&ours_dir) {
        crate::unwaited::or_log("give the browser add-on its name", brand_extension(&ours_dir));
    }
    let enabled = store
        .overrides()
        .ok()
        .and_then(|o| o.get("browser.relay").and_then(Value::as_bool))
        .unwrap_or(false);
    RelayStatus {
        enabled,
        registered: !dirs.is_empty(),
        extension_dir: dirs.first().cloned(),
        connected: live_helpers(&folder) > 0,
        chrome_found: chrome_installed(&places.home),
        ours,
    }
}

fn run_engine(
    binary: &Path,
    profile: &Profile,
    home: &Path,
    args: &[&str],
    timeout: Duration,
) -> Result<String, EngineError> {
    let mut environment = profile.environment();
    for name in ["HOME", "USERPROFILE"] {
        environment.retain(|(n, _)| n != name);
        environment.push((OsString::from(name), home.as_os_str().to_owned()));
    }
    let mut child = Command::new(binary)
        .args(args)
        .env_clear()
        .envs(environment)
        .current_dir(profile.project_dir())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(EngineError::Spawn)?;
    let drain = |pipe: Option<Box<dyn Read + Send>>| {
        std::thread::spawn(move || {
            let mut text = String::new();
            if let Some(mut pipe) = pipe {
                let _ = pipe.read_to_string(&mut text); // ignored: what was read until then is used, and how the program ended is asked below
            }
            text
        })
    };
    let out = drain(
        child
            .stdout
            .take()
            .map(|p| Box::new(p) as Box<dyn Read + Send>),
    );
    let err = drain(
        child
            .stderr
            .take()
            .map(|p| Box::new(p) as Box<dyn Read + Send>),
    );
    let start = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(EngineError::Spawn)? {
            break status;
        }
        if start.elapsed() > timeout {
            crate::unwaited::end_child(&mut child);
            return Err(relay_error("the browser setup did not finish in time"));
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    let (stdout, stderr) = (
        out.join().unwrap_or_default(),
        err.join().unwrap_or_default(),
    );
    if status.success() {
        Ok(format!("{stdout}{stderr}"))
    } else {
        Err(relay_error(format!("{stderr}{stdout}").trim().to_owned()))
    }
}

/// Switches the relay on. With `touch_chrome` the engine registers the extension in Chrome (restarting it); without it
/// only the files are staged and the manual steps are returned (used by tests).
pub fn connect(
    binary: &Path,
    profile: &Profile,
    store: &ConfigStore,
    places: &RelayPlaces,
    touch_chrome: bool,
) -> Result<ConnectReport, EngineError> {
    link_shared(places)?;
    let existing = registered_dirs(&places.shared());
    let report = if !existing.is_empty() {
        ConnectReport {
            reused: true,
            message: "Your Chrome is already set up for this. Nothing in Chrome was changed."
                .into(),
        }
    } else {
        let dir = places.our_extension_dir();
        let dir_text = dir.to_string_lossy().into_owned();
        let mut args = vec!["browser-relay", "install", "--dir", dir_text.as_str()];
        if !touch_chrome {
            args.push("--no-chrome");
        }
        let output = run_engine(
            binary,
            profile,
            &places.home,
            &args,
            Duration::from_secs(180),
        )?;
        brand_extension(&dir)?;
        ConnectReport {
            reused: false,
            message: crate::relay::tidy(&output),
        }
    };
    store.set("browser.relay", &Value::Bool(true))?;
    Ok(report)
}

/// Turns the AI's use of Chrome off. The extension stays installed.
pub fn disconnect(store: &ConfigStore) -> Result<(), EngineError> {
    store.set("browser.relay", &Value::Bool(false))
}

/// Restarts Chrome without its "started debugging this browser" bar.
pub fn hide_debug_bar(
    binary: &Path,
    profile: &Profile,
    places: &RelayPlaces,
) -> Result<String, EngineError> {
    run_engine(
        binary,
        profile,
        &places.home,
        &["browser-relay", "chill"],
        Duration::from_secs(60),
    )
    .map(|o| tidy(&o))
}

/// The engine's own wording, with its product name replaced.
pub fn tidy(text: &str) -> String {
    text.replace("the omp extension", "the LiOS-Surf extension")
        .replace("omp extension", "LiOS-Surf extension")
        .replace("omp updates", "LiOS-Surf updates")
        .replace("`omp config set browser.relay true`", "the Browser switch")
}
