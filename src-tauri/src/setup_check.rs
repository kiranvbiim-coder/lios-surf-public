//! "Check my setup": plain checks of the things that have to be right for LiOS-Surf to work (the AI, each Suite that is on, the
//! safety layer, free space, the workspace folder), each answered with one plain line: a tick, or a sentence that
//! says what to do. The judging (`evaluate`) is a pure function over what was found, so every failure can be injected in a test; the
//! command only gathers what was found. No line ever carries a path, a program name or a raw error.

use std::{
    net::{TcpStream, ToSocketAddrs},
    path::{Path, PathBuf},
    time::Duration,
};

use lios_engine::{
    Profile,
    doctor::check_module,
};
use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::{projects, settings, state::AppState};

/// One answer: `ok` is the tick; otherwise `text` says what to do.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Line {
    pub id: String,
    pub ok: bool,
    pub text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ModelState {
    NotChosen,
    Reachable,
    Unreachable,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SuiteState {
    Starts,
    DoesNotStart,
    NeedsKey,
    LicenceNotValid,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SuiteProbe {
    pub name: String,
    pub state: SuiteState,
}

/// Everything the checks look at, already found.
#[derive(Debug, Clone)]
pub struct Probes {
    pub model: ModelState,
    /// Only the Suites that are switched on.
    pub suites: Vec<SuiteProbe>,
    pub safety_layer: bool,
    pub free_bytes: Option<u64>,
    pub folder_there: bool,
}

const ONE_GB: u64 = 1_073_741_824;

fn gb(bytes: u64) -> String {
    format!("{:.1} GB", bytes as f64 / ONE_GB as f64)
}

fn line(id: &str, ok: bool, text: impl Into<String>) -> Line {
    Line { id: id.into(), ok, text: text.into() }
}

/// One plain line per check, in the order a person would try to fix them.
pub fn evaluate(p: &Probes) -> Vec<Line> {
    let mut out = Vec::new();
    out.push(match p.model {
        ModelState::Reachable => line("model", true, "Your AI answers."),
        ModelState::NotChosen => line("model", false, "No AI is chosen yet. Open Account and model and choose one."),
        ModelState::Unreachable => line("model", false, "Your AI could not be reached. Check your internet connection, or the address in Account and model, then check again."),
    });
    if p.suites.is_empty() {
        out.push(line("suites", true, "No Suites are on. Add one in Suites when you need it."));
    }
    for s in &p.suites {
        let id = format!("suite:{}", s.name);
        out.push(match s.state {
            SuiteState::Starts => line(&id, true, format!("{} starts.", s.name)),
            SuiteState::DoesNotStart => line(&id, false, format!("{} did not start. Open Suites and use Check on it, or switch it off.", s.name)),
            SuiteState::NeedsKey => line(&id, false, format!("{} needs a key before it can start. Save it in Suites.", s.name)),
            SuiteState::LicenceNotValid => line(&id, false, format!("{} is not running because its licence is not valid. Add a licence file in Suites.", s.name)),
        });
    }
    out.push(if p.safety_layer {
        line("safety", true, "LiOS-Surf's safety layer is in place.")
    } else {
        line("safety", false, "LiOS-Surf's safety layer is missing, so no Suite can start. Reinstall LiOS-Surf.")
    });
    out.push(match p.free_bytes {
        Some(n) if n >= ONE_GB => line("space", true, format!("There is enough space on your computer ({} free).", gb(n))),
        Some(n) => line("space", false, format!("Your computer is almost out of space ({} free). Free some space so nothing is half-saved.", gb(n))),
        None => line("space", false, "LiOS-Surf could not tell how much space is free. Make sure your computer has at least 1 GB free."),
    });
    out.push(if p.folder_there {
        line("folder", true, "Your workspace folder is there.")
    } else {
        line("folder", false, "This workspace's folder is not there any more. Choose another workspace, or put the folder back.")
    });
    out
}

/// `host:port` an endpoint address points at, for a plain "can it be reached" test.
pub fn host_port(base_url: &str) -> Option<(String, u16)> {
    let (scheme, rest) = base_url.split_once("://")?;
    let authority = rest.split(['/', '?', '#']).next()?;
    let default = if scheme == "https" { 443 } else { 80 };
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) if !h.ends_with(']') || h.starts_with('[') => (h.trim_matches(['[', ']']), p.parse().ok()?),
        _ => (authority.trim_matches(['[', ']']), default),
    };
    (!host.is_empty()).then(|| (host.to_owned(), port))
}

fn reachable(host: &str, port: u16) -> bool {
    (host, port)
        .to_socket_addrs()
        .ok()
        .and_then(|mut a| a.find_map(|addr| TcpStream::connect_timeout(&addr, Duration::from_secs(4)).ok()))
        .is_some()
}

/// Test hook (developer builds only), the same one the Suite directory uses: pretend this many bytes are free.
fn pretend_free_bytes() -> Option<u64> {
    #[cfg(debug_assertions)]
    {
        std::env::var("LIOS_TEST_FREE_BYTES").ok().and_then(|v| v.trim().parse().ok())
    }
    #[cfg(not(debug_assertions))]
    {
        None
    }
}

fn free_bytes(path: &Path) -> Option<u64> {
    if let Some(n) = pretend_free_bytes() {
        return Some(n);
    }
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        let mut probe = path.to_path_buf();
        while !probe.exists() && probe.pop() {}
        let c = std::ffi::CString::new(probe.as_os_str().as_bytes()).ok()?;
        let mut st: libc::statvfs = unsafe { std::mem::zeroed() };
        (unsafe { libc::statvfs(c.as_ptr(), &mut st) } == 0).then(|| st.f_bavail as u64 * st.f_frsize as u64)
    }
    #[cfg(not(unix))]
    {
        let _ = path;
        None
    }
}

fn model_state(data_dir: &Path, running: Option<lios_engine::EngineHandle>, needs_model: bool) -> ModelState {
    let endpoint = settings::load(data_dir).ok().flatten();
    let account = crate::state::load_account_model(data_dir).is_some();
    let chosen = endpoint.is_some() || account || (running.is_some() && !needs_model);
    if !chosen || needs_model {
        return ModelState::NotChosen;
    }
    let ok = match (&endpoint, &running) {
        (Some(e), _) => host_port(&e.base_url).is_some_and(|(h, p)| reachable(&h, p)),
        (None, Some(handle)) => handle.available_models().is_ok_and(|m| !m.is_empty()),
        (None, None) => reachable("1.1.1.1", 443),
    };
    if ok { ModelState::Reachable } else { ModelState::Unreachable }
}

fn gather(data_dir: PathBuf, project_id: Option<String>, model: ModelState) -> Result<Probes, String> {
    let profile = Profile::create(&data_dir.join("profile")).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let scan = profile.sync_modules().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let mut suites: Vec<SuiteProbe> = Vec::new();
    for m in &scan.modules {
        let reports = check_module(m, Some(&profile), Duration::from_secs(45));
        let starts = !reports.is_empty() && reports.iter().all(|r| r.ok);
        suites.push(SuiteProbe { name: m.manifest.name.clone(), state: if starts { SuiteState::Starts } else { SuiteState::DoesNotStart } });
    }
    for (m, _) in &scan.needs_keys {
        suites.push(SuiteProbe { name: m.manifest.name.clone(), state: SuiteState::NeedsKey });
    }
    for (m, _) in &scan.unlicensed {
        suites.push(SuiteProbe { name: m.manifest.name.clone(), state: SuiteState::LicenceNotValid });
    }
    suites.sort_by_key(|s| s.name.to_lowercase());
    let (_folder, folder_there) = match project_id.as_deref() {
        Some(id) => match projects::find(&data_dir, id) {
            Ok(p) => {
                let f = PathBuf::from(&p.path);
                let there = f.is_dir();
                (f, there)
            }
            Err(_) => (profile.project_dir(), false),
        },
        None => {
            let f = profile.project_dir();
            let there = f.is_dir();
            (f, there)
        }
    };
    Ok(Probes {
        model,
        suites,
        safety_layer: lios_engine::modules::gateway_path().is_some(),
        free_bytes: free_bytes(&data_dir),
        folder_there,
    })
}

/// Runs the checks for the open workspace and answers one plain line each.
#[tauri::command]
pub async fn check_my_setup(app: AppHandle, state: State<'_, AppState>, project_id: Option<String>) -> Result<Vec<Line>, String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let (running, needs_model) = (state.handle().ok(), state.needs_model());
    let model = {
        let dir = data_dir.clone();
        tauri::async_runtime::spawn_blocking(move || model_state(&dir, running, needs_model))
            .await
            .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
    };
    tauri::async_runtime::spawn_blocking(move || gather(data_dir, project_id, model).map(|p| evaluate(&p)))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn healthy() -> Probes {
        Probes {
            model: ModelState::Reachable,
            suites: vec![SuiteProbe { name: "Notes".into(), state: SuiteState::Starts }],
            safety_layer: true,
            free_bytes: Some(40 * ONE_GB),
            folder_there: true,
        }
    }
    fn failing(lines: &[Line]) -> Vec<&str> {
        lines.iter().filter(|l| !l.ok).map(|l| l.id.as_str()).collect()
    }

    #[test]
    fn a_healthy_setup_is_all_ticks() {
        let lines = evaluate(&healthy());
        assert!(failing(&lines).is_empty(), "{lines:?}");
        // The model, the one Suite, the safety layer, space and the folder. The "instructions" tick went with the host instruction list (R5: the engine loads its own rules; the host no longer lists them).
        assert_eq!(lines.len(), 5);
    }

    #[test]
    fn each_injected_failure_fails_only_its_own_line_and_says_what_to_do() {
        let cases: Vec<(&str, Box<dyn Fn(&mut Probes)>, &str)> = vec![
            ("model", Box::new(|p| p.model = ModelState::NotChosen), "Open Account and model"),
            ("model", Box::new(|p| p.model = ModelState::Unreachable), "could not be reached"),
            ("suite:Notes", Box::new(|p| p.suites[0].state = SuiteState::DoesNotStart), "did not start"),
            ("suite:Notes", Box::new(|p| p.suites[0].state = SuiteState::NeedsKey), "needs a key"),
            ("suite:Notes", Box::new(|p| p.suites[0].state = SuiteState::LicenceNotValid), "licence is not valid"),
            ("safety", Box::new(|p| p.safety_layer = false), "Reinstall LiOS-Surf"),
            ("space", Box::new(|p| p.free_bytes = Some(300 * 1024 * 1024)), "almost out of space"),
            ("space", Box::new(|p| p.free_bytes = None), "could not tell"),
            ("folder", Box::new(|p| p.folder_there = false), "not there any more"),
        ];
        for (id, inject, words) in cases {
            let mut p = healthy();
            inject(&mut p);
            let lines = evaluate(&p);
            assert_eq!(failing(&lines), vec![id], "{words}: {lines:?}");
            let bad = lines.iter().find(|l| !l.ok).unwrap();
            assert!(bad.text.contains(words), "{} should contain {words}", bad.text);
        }
    }

    #[test]
    fn exactly_one_gigabyte_is_enough_and_one_byte_less_is_not() {
        let mut p = healthy();
        p.free_bytes = Some(ONE_GB);
        assert!(failing(&evaluate(&p)).is_empty());
        p.free_bytes = Some(ONE_GB - 1);
        assert_eq!(failing(&evaluate(&p)), vec!["space"]);
    }

    #[test]
    fn every_suite_that_is_on_gets_its_own_line_and_none_on_says_so() {
        let mut p = healthy();
        p.suites.push(SuiteProbe { name: "Finance".into(), state: SuiteState::DoesNotStart });
        let lines = evaluate(&p);
        assert_eq!(failing(&lines), vec!["suite:Finance"]);
        assert!(lines.iter().any(|l| l.id == "suite:Notes" && l.ok));
        p.suites.clear();
        let lines = evaluate(&p);
        assert!(lines.iter().any(|l| l.id == "suites" && l.ok && l.text.starts_with("No Suites are on")));
    }

    #[test]
    fn no_line_ever_carries_a_path_a_program_name_or_a_raw_error() {
        let mut p = healthy();
        p.model = ModelState::Unreachable;
        p.safety_layer = false;
        p.free_bytes = Some(1);
        p.folder_there = false;
        p.suites[0].state = SuiteState::DoesNotStart;
        for l in evaluate(&p).iter().chain(evaluate(&healthy()).iter()) {
            for bad in ["/", "\\", "engine", "module", "gateway", "error", "{", "_"] {
                assert!(!l.text.to_lowercase().contains(bad), "{:?} contains {bad}", l.text);
            }
        }
    }

    #[test]
    fn an_endpoint_address_gives_the_host_and_port_to_try() {
        assert_eq!(host_port("https://api.example.com/v1"), Some(("api.example.com".into(), 443)));
        assert_eq!(host_port("http://127.0.0.1:11434/v1"), Some(("127.0.0.1".into(), 11434)));
        assert_eq!(host_port("http://localhost/v1"), Some(("localhost".into(), 80)));
        assert_eq!(host_port("not an address"), None);
    }
}
