//! A Suite that is an app of its own (`"app"` in module.json): an open-source web app used as it is, behind one thin layer that is the same
//! for every such app. The host here starts it (one copy, this computer only, its own data folder, a bare environment), proves it is
//! closed to everyone without the key before it is shown, carries the window's requests to it, and ends it with LiOS. None of the app's
//! files is changed: what the layer does is in `guard.js` (inside the app's process), `wall.sb` (macOS, around it) and `bridge.js`
//! (in its page, for saving and printing).

use std::{
    collections::BTreeMap,
    fs,
    io::Write,
    net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream, UdpSocket},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Arc, LazyLock, Mutex, OnceLock, PoisonError},
    time::{Duration, Instant},
};

use rand_core::{OsRng, RngCore};
use serde::Deserialize;

const GUARD: &str = include_str!("suite_app/guard.js");
const BRIDGE: &str = include_str!("suite_app/bridge.js");
#[cfg(target_os = "macos")]
const WALL: &str = include_str!("suite_app/wall.sb");

/// Where the page's bridge is served from; no file of an app may stand there.
const BRIDGE_PATH: &str = "/__lios/app-bridge.js";
const START_WITHIN: Duration = Duration::from_secs(30);
/// The most of one answer that is held in memory to be shown.
pub const MOST_ANSWER_BYTES: u64 = 32 * 1024 * 1024;
pub const TOO_LARGE: &str = "This is too large to show here (over 32 MB).";
pub const CLOSED_HERE: &str = "This is closed inside LiOS. LiOS-Surf's own sign-in and settings are the only ones.";
pub const NOT_STARTED: &str = "This app didn't start. Close its tab and open it again.";

/// What a manifest says about its app.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct AppSpec {
    /// The app's server, a file under the Suite's `app/` folder, run by the runtime the engine carries.
    pub start: String,
    /// The environment variable that tells the app where its data lives.
    pub data_env: String,
    /// The file, under the data folder, the app reads its port from.
    pub port_file: String,
    /// Other settings the app is started with.
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    /// Requests that are never passed on (`"POST /api/lock"`: the method, then the start of the path): the app's own sign-in, phone
    /// access and updater. `*` as the method means every one.
    #[serde(default)]
    pub closed: Vec<String>,
    /// Parts of the app's page that are not shown (CSS selectors).
    #[serde(default)]
    pub hide: Vec<String>,
    /// Buttons for what is not included here: the button's words, and the sentence said when it is pressed instead.
    #[serde(default)]
    pub missing: BTreeMap<String, String>,
    /// Where the page shows the name of what is being printed (a CSS selector: the bill's number), for the file it is opened as.
    #[serde(default)]
    pub print_name: Option<String>,
}

/// What is wrong with an `app` block, each naming its field.
pub fn problems(spec: &AppSpec) -> Vec<String> {
    let mut errors = Vec::new();
    for (field, path) in [("start", &spec.start), ("portFile", &spec.port_file)] {
        let plain = !path.is_empty() && Path::new(path).components().all(|c| matches!(c, std::path::Component::Normal(_)));
        if !plain {
            errors.push(format!("app.{field}: '{path}' must be a path inside its folder"));
        }
    }
    let names = std::iter::once(&spec.data_env).chain(spec.env.keys());
    for name in names {
        let shaped = !name.is_empty() && name.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_');
        if !shaped || name.starts_with("LIOS_") || name.starts_with("DYLD_") || name.starts_with("LD_") || name.starts_with("BUN_") || matches!(name.as_str(), "PATH" | "HOME") {
            errors.push(format!("app: '{name}' is not a setting an app may be given"));
        }
    }
    for rule in &spec.closed {
        if !rule.split_once(' ').is_some_and(|(method, path)| !method.is_empty() && path.starts_with('/')) {
            errors.push(format!("app.closed: '{rule}' must be a method and a path (\"POST /api/lock\")"));
        }
    }
    for selector in spec.hide.iter().chain(&spec.print_name) {
        if selector.trim().is_empty() || selector.contains(['{', '}', '<', '\\']) {
            errors.push(format!("app.hide: '{selector}' is not a plain selector"));
        }
    }
    errors
}

/// Whether a request is one the layer never passes on. The path is compared as the app would read it: decoded, lower case, single slashes.
pub fn is_closed(spec: &AppSpec, method: &str, path_and_query: &str) -> bool {
    let path = path_and_query.split(['?', '#']).next().unwrap_or("");
    let path = plain_path(path);
    spec.closed.iter().any(|rule| {
        rule.split_once(' ').is_some_and(|(m, prefix)| (m == "*" || m.eq_ignore_ascii_case(method)) && path.starts_with(&plain_path(prefix)))
    })
}

fn plain_path(path: &str) -> String {
    let bytes = path.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let mut b = bytes[i];
        if b == b'%'
            && let Some(hex) = path.get(i + 1..i + 3)
            && let Ok(v) = u8::from_str_radix(hex, 16)
        {
            b = v;
            i += 2;
        }
        i += 1;
        let b = if b == b'\\' { b'/' } else { b.to_ascii_lowercase() };
        if !(b == b'/' && out.last() == Some(&b'/')) {
            out.push(b);
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// What an app's page may do: everything with its own address and nothing anywhere else.
pub const PAGE_POLICY: &str = "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' blob: 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' data: blob:; form-action 'self'; object-src 'none'; base-uri 'self'";

/// The bridge as this app's page gets it.
fn bridge_for(spec: &AppSpec) -> String {
    let hide = serde_json::to_string(&spec.hide).unwrap_or_else(|_| "[]".into());
    let missing = serde_json::to_string(&spec.missing).unwrap_or_else(|_| "{}".into());
    let print_name = serde_json::to_string(&spec.print_name).unwrap_or_else(|_| "null".into());
    format!("const __LIOS_HIDE = {hide};\nconst __LIOS_MISSING = {missing};\nconst __LIOS_PRINT_NAME = {print_name};\n{BRIDGE}")
}

/// The page with the bridge as its first script.
fn with_bridge(page: Vec<u8>) -> Vec<u8> {
    let tag = format!("<script src=\"{BRIDGE_PATH}\"></script>").into_bytes();
    let lower = page.to_ascii_lowercase();
    let at = lower
        .windows(5)
        .position(|w| w == b"<head")
        .and_then(|start| lower[start..].iter().position(|&b| b == b'>').map(|end| start + end + 1))
        .unwrap_or(0);
    let mut out = Vec::with_capacity(page.len() + tag.len());
    out.extend_from_slice(&page[..at]);
    out.extend_from_slice(&tag);
    out.extend_from_slice(&page[at..]);
    out
}

/// One answer for the window.
pub struct Reply {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

fn words(status: u16, text: &str) -> Reply {
    Reply { status, headers: vec![("Content-Type".into(), "text/plain; charset=utf-8".into())], body: text.as_bytes().to_vec() }
}

/// A running app. It ends when this is dropped.
pub struct App {
    child: Mutex<Child>,
    port: u16,
    key: String,
    spec: AppSpec,
    dir: PathBuf,
    /// The file the AI's door reads the port and key from; gone with the app.
    door: PathBuf,
}

impl Drop for App {
    fn drop(&mut self) {
        let mut child = self.child.lock().unwrap_or_else(PoisonError::into_inner);
        crate::unwaited::or_log("end a Suite's app", child.kill());
        crate::unwaited::or_log("collect a Suite's app", child.wait());
        crate::unwaited::clear_scratch(&self.door);
    }
}

/// Starts the app and answers only when it is proven closed: it answers with the key, answers 403 without it, and is not reachable from
/// the network. Anything else ends it (fail closed). `runtime` is the engine program.
pub fn start(runtime: &Path, suite_dir: &Path, data_dir: &Path, spec: &AppSpec) -> Result<App, String> {
    let fail = |what: &str, e: std::io::Error| format!("{what}: {e}");
    let app_dir = fs::canonicalize(suite_dir.join("app")).map_err(|e| fail("The app's files are missing", e))?;
    let runtime = fs::canonicalize(runtime).map_err(|e| fail("The engine is missing", e))?;
    fs::create_dir_all(data_dir).map_err(|e| fail("The data folder could not be made", e))?;
    let data = fs::canonicalize(data_dir).map_err(|e| fail("The data folder could not be read", e))?;
    // The layer's own files stand beside the data, not in it: putting an earlier copy of the data back must not bring back an old key.
    let layer = layer_folder(&data).ok_or("The data folder has no place beside it")?;
    for folder in [&layer, &layer.join("home"), &layer.join("tmp")] {
        fs::create_dir_all(folder).map_err(|e| fail("The data folder could not be made", e))?;
    }
    let guard = layer.join("guard.js");
    fs::write(&guard, GUARD).map_err(|e| fail("The guard could not be written", e))?;

    let port = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).and_then(|l| l.local_addr()).map_err(|e| fail("No free port", e))?.port();
    let port_file = data.join(&spec.port_file);
    if let Some(parent) = port_file.parent() {
        fs::create_dir_all(parent).map_err(|e| fail("The data folder could not be made", e))?;
    }
    fs::write(&port_file, port.to_string()).map_err(|e| fail("The port could not be written", e))?;

    let mut raw = [0u8; 32];
    OsRng.fill_bytes(&mut raw);
    let key: String = raw.iter().map(|b| format!("{b:02x}")).collect();

    let mut command = walled(&runtime, &app_dir, &data, &layer)?;
    crate::unwaited::clear_scratch(&layer.join("door.json"));
    let log = fs::File::create(layer.join("app.log")).map_err(|e| fail("The log could not be made", e))?;
    let errors = log.try_clone().map_err(|e| fail("The log could not be made", e))?;
    command
        .arg("--preload")
        .arg(&guard)
        .arg(&spec.start)
        .current_dir(&app_dir)
        .env_clear()
        .envs(&spec.env)
        .env(&spec.data_env, &data)
        .env("BUN_BE_BUN", "1")
        .env("LIOS_ENDS_WITH_STDIN", "1")
        .env("HOME", layer.join("home"))
        .env("TMPDIR", layer.join("tmp"))
        .env("LANG", "en_US.UTF-8")
        .stdin(Stdio::piped())
        .stdout(log)
        .stderr(errors);
    // Windows will not start a program that does not know where Windows is.
    for name in ["SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "PATHEXT"] {
        if let Some(value) = std::env::var_os(name) {
            command.env(name, value);
        }
    }
    if cfg!(windows) {
        command.env("USERPROFILE", layer.join("home")).env("TEMP", layer.join("tmp")).env("TMP", layer.join("tmp"));
    }
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // no console window
    let mut child = command.spawn().map_err(|e| fail("The app could not be started", e))?;
    // The key goes down a pipe: it stands in no command line, variable or file.
    let sent = child.stdin.as_mut().map(|pipe| pipe.write_all(format!("{key}\n").as_bytes()).and_then(|()| pipe.flush()));
    let app = App { child: Mutex::new(child), port, key, spec: spec.clone(), dir: suite_dir.to_path_buf(), door: layer.join("door.json") };
    if !matches!(sent, Some(Ok(()))) {
        return Err("The app could not be given its key".into());
    }
    app.prove_closed()?;
    // For the AI's door (door.js, started by the gateway): where the app is and its key, readable by this account only.
    let door = serde_json::json!({ "port": app.port, "key": app.key }).to_string();
    crate::safe_file::write(&app.door, door.as_bytes()).map_err(|e| fail("The app's door could not be written", e))?;
    Ok(app)
}

/// The command in a manifest that means "the JavaScript runtime the engine carries".
pub const RUNTIME_COMMAND: &str = "lios-runtime";

static RUNTIME: OnceLock<PathBuf> = OnceLock::new();

/// Said once by the program that knows where the engine is, before the Suites are read.
pub fn set_runtime(engine: PathBuf) {
    drop(RUNTIME.set(engine));
}

pub(crate) fn runtime() -> Option<&'static Path> {
    RUNTIME.get().map(PathBuf::as_path)
}

/// `<module-data>/.run/<id>` for the data folder `<module-data>/<id>`.
fn layer_folder(data: &Path) -> Option<PathBuf> {
    Some(data.parent()?.join(".run").join(data.file_name()?))
}

/// The command that starts the runtime, inside the system's wall where there is one.
#[cfg(target_os = "macos")]
fn walled(runtime: &Path, app: &Path, data: &Path, layer: &Path) -> Result<Command, String> {
    let wall = layer.join("wall.sb");
    fs::write(&wall, WALL).map_err(|e| format!("The wall could not be written: {e}"))?;
    let home = std::env::var_os("HOME").and_then(|h| fs::canonicalize(h).ok()).ok_or("The home folder is not known")?;
    let mut command = Command::new("/usr/bin/sandbox-exec");
    for (name, path) in [("ENGINE", runtime), ("APP", app), ("DATA", data), ("LAYER", layer), ("HOME", home.as_path())] {
        let mut set = std::ffi::OsString::from(format!("{name}="));
        set.push(path);
        command.arg("-D").arg(set);
    }
    command.arg("-f").arg(wall).arg(runtime);
    Ok(command)
}

#[cfg(not(target_os = "macos"))]
fn walled(runtime: &Path, _app: &Path, _data: &Path, _layer: &Path) -> Result<Command, String> {
    Ok(Command::new(runtime))
}

impl App {
    fn alive(&self) -> bool {
        matches!(self.child.lock().unwrap_or_else(PoisonError::into_inner).try_wait(), Ok(None))
    }

    /// The status of `GET /`, with or without the key.
    fn knock(&self, keyed: bool) -> Option<u16> {
        let mut request = agent(Duration::from_secs(5)).get(format!("http://127.0.0.1:{}/", self.port));
        if keyed {
            request = request.header("x-lios-key", &self.key);
        }
        request.call().ok().map(|r| r.status().as_u16())
    }

    fn prove_closed(&self) -> Result<(), String> {
        let started = Instant::now();
        // First without the key: it is sent only to a port that has refused a request without one, while our own app is running.
        let refused = loop {
            if let Some(status) = self.knock(false) {
                break status;
            }
            if !self.alive() || started.elapsed() > START_WITHIN {
                return Err("The app ended or did not answer while starting".into());
            }
            std::thread::sleep(Duration::from_millis(120));
        };
        if refused != 403 || !self.alive() {
            return Err("The app answers without the key, so it is not shown".into());
        }
        let status = self.knock(true);
        if status != Some(200) {
            return Err(format!("The app answered {status:?} instead of its page"));
        }
        if outward_address().is_some_and(|ip| TcpStream::connect_timeout(&SocketAddr::new(ip, self.port), Duration::from_millis(500)).is_ok()) {
            return Err("The app can be reached from the network, so it is not shown".into());
        }
        Ok(())
    }

    /// Carries one request of the window to the app.
    pub fn forward(&self, method: &str, path_and_query: &str, headers: &[(String, String)], body: Vec<u8>) -> Reply {
        if path_and_query.split('?').next() == Some(BRIDGE_PATH) {
            return Reply { status: 200, headers: vec![("Content-Type".into(), "text/javascript; charset=utf-8".into())], body: bridge_for(&self.spec).into_bytes() };
        }
        if is_closed(&self.spec, method, path_and_query) {
            return words(403, CLOSED_HERE);
        }
        // An app that has ended no longer holds its port: whoever does now is not handed the key.
        if !self.alive() {
            return words(502, NOT_STARTED);
        }
        // A worker of the app's own would answer in its place and keep old pages after an update.
        if headers.iter().any(|(k, _)| k.eq_ignore_ascii_case("service-worker")) {
            return words(404, CLOSED_HERE);
        }
        let mut request = ureq::http::Request::builder().method(method).uri(format!("http://127.0.0.1:{}{path_and_query}", self.port));
        for (name, value) in headers {
            let mine = ["host", "origin", "referer", "connection", "content-length", "accept-encoding", "x-lios-key"];
            if !mine.iter().any(|m| name.eq_ignore_ascii_case(m)) {
                request = request.header(name, value);
            }
        }
        request = request.header("x-lios-key", &self.key);
        let agent = agent(Duration::from_secs(180));
        let sent = if body.is_empty() {
            request.body(()).map_err(ureq::Error::from).and_then(|r| agent.run(r))
        } else {
            request.body(body).map_err(ureq::Error::from).and_then(|r| agent.run(r))
        };
        let Ok(answer) = sent else { return words(502, NOT_STARTED) };
        let status = answer.status().as_u16();
        let mut out: Vec<(String, String)> = answer
            .headers()
            .iter()
            .filter(|(name, _)| !["content-length", "content-encoding", "transfer-encoding", "connection", "content-security-policy"].contains(&name.as_str()))
            .filter_map(|(name, value)| Some((name.as_str().to_owned(), value.to_str().ok()?.to_owned())))
            .collect();
        out.push(("Content-Security-Policy".into(), PAGE_POLICY.into()));
        let page = out.iter().any(|(k, v)| k.eq_ignore_ascii_case("content-type") && v.starts_with("text/html"));
        match answer.into_body().with_config().limit(MOST_ANSWER_BYTES).read_to_vec() {
            Ok(body) => Reply { status, headers: out, body: if page { with_bridge(body) } else { body } },
            Err(ureq::Error::BodyExceedsLimit(_)) => words(502, TOO_LARGE),
            Err(_) => words(502, NOT_STARTED),
        }
    }
}

/// A client for this computer only: no proxy, no following elsewhere, every answer taken as it is.
fn agent(within: Duration) -> ureq::Agent {
    ureq::Agent::new_with_config(
        ureq::Agent::config_builder()
            .proxy(None)
            .max_redirects(0)
            .max_redirects_will_error(false)
            .http_status_as_error(false)
            .timeout_global(Some(within))
            .build(),
    )
}

/// The address other devices would use to reach this computer, when it is on a network. Nothing is sent to find it.
fn outward_address() -> Option<std::net::IpAddr> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("192.0.2.1:9").ok()?;
    let ip = socket.local_addr().ok()?.ip();
    (!ip.is_loopback() && !ip.is_unspecified()).then_some(ip)
}

// ---------------------------------------------------------------- one copy per app

type Slot = Arc<Mutex<Option<Arc<App>>>>;

static RUNNING: LazyLock<Mutex<BTreeMap<String, Slot>>> = LazyLock::new(Default::default);

fn slot(id: &str) -> Slot {
    RUNNING.lock().unwrap_or_else(PoisonError::into_inner).entry(id.to_owned()).or_default().clone()
}

/// The one running copy of a Suite's app, started now if none runs (or the one that ran has ended, or the Suite was replaced).
pub fn running(id: &str, runtime: &Path, suite_dir: &Path, data_dir: &Path, spec: &AppSpec) -> Result<Arc<App>, String> {
    let slot = slot(id);
    let mut held = slot.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some(app) = held.as_ref()
        && app.alive()
        && app.dir == suite_dir
        && &app.spec == spec
    {
        return Ok(app.clone());
    }
    *held = None;
    let app = Arc::new(start(runtime, suite_dir, data_dir, spec)?);
    *held = Some(app.clone());
    Ok(app)
}

/// Ends the apps of Suites that are not in `keep` (switched off or removed).
pub fn keep_only(keep: &[&str]) {
    let gone: Vec<Slot> = {
        let mut all = RUNNING.lock().unwrap_or_else(PoisonError::into_inner);
        let ids: Vec<String> = all.keys().filter(|id| !keep.contains(&id.as_str())).cloned().collect();
        ids.iter().filter_map(|id| all.remove(id)).collect()
    };
    for slot in gone {
        *slot.lock().unwrap_or_else(PoisonError::into_inner) = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec() -> AppSpec {
        AppSpec {
            start: "server.js".into(),
            data_env: "APP_HOME".into(),
            port_file: "data/port.txt".into(),
            closed: vec!["POST /api/lock".into(), "* /api/phone-access".into()],
            ..AppSpec::default()
        }
    }

    #[test]
    fn the_apps_own_sign_in_cannot_be_reached_by_writing_the_address_another_way() {
        let spec = spec();
        for path in ["/api/lock/set", "/API/Lock/set", "//api//lock/set?x=1", "/api/%6Cock/set", "/api\\lock/set"] {
            assert!(is_closed(&spec, "POST", path), "{path}");
        }
        assert!(is_closed(&spec, "GET", "/api/phone-access"));
        assert!(!is_closed(&spec, "GET", "/api/lock"), "reading whether a lock is set stays open");
        assert!(!is_closed(&spec, "POST", "/api/bills"));
    }

    #[test]
    fn an_app_block_that_leaves_its_folder_or_takes_the_apps_own_names_is_refused() {
        assert!(problems(&spec()).is_empty());
        for bad in [
            AppSpec { start: "../server.js".into(), ..spec() },
            AppSpec { port_file: "/etc/port".into(), ..spec() },
            AppSpec { data_env: "PATH".into(), ..spec() },
            AppSpec { env: BTreeMap::from([("BUN_OPTIONS".into(), "x".into())]), ..spec() },
            AppSpec { closed: vec!["/api/lock".into()], ..spec() },
            AppSpec { hide: vec!["a{}<script>".into()], ..spec() },
        ] {
            assert!(!problems(&bad).is_empty(), "{bad:?}");
        }
    }

    #[test]
    fn the_bridge_is_the_first_script_of_a_page() {
        let out = with_bridge(b"<!doctype html><HTML><Head lang=x><script src=a.js></script>".to_vec());
        assert!(out.starts_with(b"<!doctype html><HTML><Head lang=x><script src=\"/__lios/app-bridge.js\"></script><script src=a.js>"));
    }

    #[test]
    fn the_bills_suite_is_a_valid_and_conforming_suite() {
        let manifest: crate::modules::Manifest = serde_json::from_str(include_str!("../../../suites/bills/module.json")).unwrap();
        let folder = Path::new("/suites/bills");
        assert_eq!(crate::modules::validate(&manifest, folder, "1.0.0"), Vec::<String>::new());
        let failed: Vec<String> = crate::modules::conformance(&manifest, folder).into_iter().flat_map(|r| r.failures).collect();
        assert_eq!(failed, Vec::<String>::new());
        let actions: std::collections::BTreeMap<String, serde_json::Value> = serde_json::from_str(include_str!("../../../suites/bills/actions.json")).unwrap();
        assert!(actions.keys().eq(manifest.tools.keys()), "the door offers exactly what the manifest declares");
    }

    /// A real app, the real runtime: started, proven closed, reached through the layer, gone when dropped. Needs `LIOS_ENGINE_PATH`.
    #[test]
    fn a_real_app_is_closed_without_the_key_and_ends_when_dropped() {
        let Some(runtime) = std::env::var_os("LIOS_ENGINE_PATH") else { return };
        let dir = std::env::temp_dir().join(format!("lios-suite-app-{}", std::process::id()));
        fs::create_dir_all(dir.join("suite/app")).unwrap();
        fs::write(
            dir.join("suite/app/server.js"),
            "const fs=require('fs');const port=Number(fs.readFileSync(process.env.APP_HOME+'/data/port.txt'));\
             require('http').createServer((q,s)=>{s.setHeader('content-type','text/html');s.end('<head></head>hello '+(q.headers['x-lios-key']??'no-key-seen'))}).listen(port,'0.0.0.0');",
        )
        .unwrap();
        let app = start(Path::new(&runtime), &dir.join("suite"), &dir.join("data"), &spec()).expect("starts");
        let port = app.port;
        let page = app.forward("GET", "/", &[], Vec::new());
        assert_eq!(page.status, 200);
        let text = String::from_utf8(page.body).unwrap();
        assert!(text.contains("app-bridge.js") && text.contains("no-key-seen"), "the app never sees the key: {text}");
        assert_eq!(app.knock(false), Some(403));
        assert_eq!(app.forward("POST", "/api/lock/set", &[], b"{}".to_vec()).status, 403);
        drop(app);
        assert!(TcpStream::connect((Ipv4Addr::LOCALHOST, port)).is_err(), "nothing listens after the end");
        crate::unwaited::or_log("remove the trial folder", fs::remove_dir_all(dir));
    }
}
