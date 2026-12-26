//! Panels (row 5.1): a Suite's own page, shown beside the chat.
//!
//! Three pieces, each small, and none of them lets a page do more than the AI could:
//!
//! 1. **Serving** (`suite://<id>/...`): the page and its scripts are read, read-only, from the sub-folder of the installed Suite
//!    that the manifest names (`screens[].panel.entry`). Nothing else in the Suite is ever served, a path that tries to leave
//!    the folder is refused before the disk is touched, and every answer carries a policy (`default-src 'none'`, scripts only
//!    from the Suite's own address, no network, sandboxed) so the page cannot reach anything but the host.
//! 2. **The host's one door** (`panel_call`): a page can only ask the host to run a tool that a button on its own screen names
//!    in the manifest. The request then takes the same road as the AI's: the contract (`govern::govern` with the same prompt the
//!    engine would give it), Pause AI and the licence, the approval card the person answers with the same two buttons, the
//!    Suite's gateway (read-only mode, timeout, output cap, keys, audit line) and the host's own activity trail.
//! 3. **Listing** (`list_panels`): which pages exist for the Suites that are on, for the tabs.
//!
//! The page itself never gets a path, a key, a tool name it was not given, or the app's page: it runs in a frame with
//! `sandbox="allow-scripts"` (no same-origin), so it cannot read the host's storage or DOM, and it talks to the host with
//! `postMessage` only (`src/PanelHost.tsx`).

use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        Arc, LazyLock, Mutex,
        mpsc::{self, Receiver, RecvTimeoutError, Sender},
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use lios_engine::{
    Profile,
    suite_call::{self, CHECK_FAILED, NOT_ALLOWED, NOT_ON, Verdict},
    audit::AuditEntry,
    govern::{self, Governance, Governed},
    modules::{Access, Module, Screen},
};
use serde::Serialize;
use serde_json::{Value, json};
use tauri::{AppHandle, Manager};

// ---------------------------------------------------------------- what the person reads

pub const COULD_NOT_START: &str = "This Suite didn't start. Try again in a moment.";
pub const STOPPED_ANSWERING: &str = "This Suite stopped answering. Try again.";
pub const TOO_SLOW: &str = "This is taking too long, so it was stopped. Try again.";
pub const BAD_REQUEST: &str = "That request wasn't understood, so nothing was done.";

/// The longest one call may take before it is given up on (the gateway's own limit is 120 s).
const CALL_WITHIN: Duration = Duration::from_secs(135);
const START_WITHIN: Duration = Duration::from_secs(120);
const MOST_ARGUMENT_BYTES: usize = 32 * 1024;
const MOST_FILE_BYTES: u64 = 5 * 1024 * 1024;

// ---------------------------------------------------------------- listing

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PanelInfo {
    pub suite_id: String,
    pub suite: String,
    pub screen_id: String,
    /// The tab's name: the screen's own title.
    pub title: String,
    /// Where the frame loads the page from.
    pub url: String,
    /// The page is an app's own (app_suite.rs): it has an address of its own to keep things under, and hands files to the window.
    pub app: bool,
}

/// The address a page is loaded from. macOS and Linux give a custom scheme its own host; Windows serves it from
/// `http://<id>.suite.localhost` (the platform's rule for custom schemes).
pub fn page_url(suite_id: &str, entry: &str) -> String {
    if cfg!(windows) { format!("http://{suite_id}.suite.localhost/{entry}") } else { format!("suite://{suite_id}/{entry}") }
}

/// What a frame's policy calls the Suite's own address.
fn origin_of(suite_id: &str) -> String {
    if cfg!(windows) { format!("http://{suite_id}.suite.localhost") } else { format!("suite://{suite_id}") }
}

pub fn panels_of(modules: &[Module]) -> Vec<PanelInfo> {
    modules
        .iter()
        .flat_map(|m| {
            m.manifest.screens.iter().filter_map(|s| {
                s.panel.as_ref().map(|p| PanelInfo {
                    suite_id: m.manifest.id.clone(),
                    suite: m.manifest.name.clone(),
                    screen_id: s.id.clone(),
                    title: s.title.clone(),
                    url: page_url(&m.manifest.id, &p.entry),
                    app: false,
                })
            })
        })
        .chain(modules.iter().filter_map(crate::app_suite::panel_of))
        .collect()
}

// ---------------------------------------------------------------- serving

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refused {
    /// The address is not one a page may use (it tries to leave the folder, or is not plain).
    Bad,
    NotFound,
}

fn decode(path: &str) -> Option<String> {
    let bytes = path.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        if bytes[at] == b'%' {
            let hex = std::str::from_utf8(bytes.get(at + 1..at + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            at += 3;
        } else {
            out.push(bytes[at]);
            at += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// The folder (inside the Suite) each page lives in: the entry without its file name.
fn page_folders(module: &Module) -> Vec<String> {
    module
        .manifest
        .screens
        .iter()
        .filter_map(|s| s.panel.as_ref())
        .filter_map(|p| p.entry.rsplit_once('/').map(|(dir, _)| dir.to_owned()))
        .collect()
}

/// The file a request names, or why not. Decided on the text of the request first (nothing in it may point anywhere but down into a
/// page folder), then on the real disk (the file must truly sit inside that folder once links are followed).
pub fn resolve_asset(suite_dir: &Path, folders: &[String], request_path: &str) -> Result<PathBuf, Refused> {
    let decoded = decode(request_path).ok_or(Refused::Bad)?;
    let relative = decoded.strip_prefix('/').ok_or(Refused::Bad)?;
    if relative.is_empty()
        || relative.len() > 240
        || relative.chars().any(|c| matches!(c, '\\' | '%' | ':' | '?' | '#') || c.is_control())
    {
        return Err(Refused::Bad);
    }
    let parts: Vec<&str> = relative.split('/').collect();
    if parts.iter().any(|p| p.is_empty() || *p == "." || *p == "..") {
        return Err(Refused::Bad);
    }
    let folder = folders
        .iter()
        .find(|f| relative.starts_with(&format!("{f}/")) && relative.len() > f.len() + 1)
        .ok_or(Refused::Bad)?;
    let root = suite_dir.join(folder).canonicalize().map_err(|_| Refused::NotFound)?;
    let file = suite_dir.join(relative).canonicalize().map_err(|_| Refused::NotFound)?;
    if !file.starts_with(&root) {
        return Err(Refused::Bad);
    }
    if !file.is_file() {
        return Err(Refused::NotFound);
    }
    Ok(file)
}

fn mime_of(path: &Path) -> Option<&'static str> {
    Some(match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "txt" => "text/plain; charset=utf-8",
        _ => return None,
    })
}

/// What every page is allowed to do: look at itself and run its own scripts and styles, and nothing else. No network
/// (`connect-src 'none'`), no frames, no forms, no plug-ins, sandboxed even if opened on its own.
pub fn policy_for(suite_id: &str) -> String {
    let own = origin_of(suite_id);
    format!(
        "default-src 'none'; script-src {own}; style-src {own} 'unsafe-inline'; img-src {own} data:; font-src {own}; connect-src 'none'; \
         frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'; sandbox allow-scripts"
    )
}

/// The host's own small script every page loads first (`<script src="/__lios/panel-api.js">`): the page's only way out.
pub const API_PATH: &str = "/__lios/panel-api.js";

const API_SCRIPT: &str = include_str!("panel_api.js");
/// Test builds only: lets a window scenario read the page's words and press its buttons (the page's own document cannot be reached
/// from outside the sandbox). It adds nothing a person could not do with the mouse.
#[cfg(feature = "test-bridge")]
const API_TEST_HOOKS: &str = include_str!("panel_api_test.js");

fn api_script() -> String {
    #[cfg(feature = "test-bridge")]
    return format!("{API_SCRIPT}\n{API_TEST_HOOKS}");
    #[cfg(not(feature = "test-bridge"))]
    API_SCRIPT.to_owned()
}

pub struct Served {
    pub status: u16,
    pub mime: &'static str,
    pub body: Vec<u8>,
    pub policy: Option<String>,
}

fn plain(status: u16, words: &str) -> Served {
    Served { status, mime: "text/plain; charset=utf-8", body: words.as_bytes().to_vec(), policy: None }
}

/// The Suite named by the address's host (`notes`, or `notes.suite.localhost` on Windows).
fn suite_of_host(host: &str) -> &str {
    host.strip_suffix(".suite.localhost").unwrap_or(host)
}

/// One request: the host part and the path of `suite://<host><path>`.
pub fn serve(modules: &[Module], host: &str, path: &str) -> Served {
    let id = suite_of_host(host);
    let Some(module) = modules.iter().find(|m| m.manifest.id == id) else {
        return plain(404, "That page isn't here.");
    };
    let folders = page_folders(module);
    if folders.is_empty() {
        return plain(404, "That page isn't here.");
    }
    let policy = Some(policy_for(id));
    if path == API_PATH {
        return Served { status: 200, mime: "text/javascript; charset=utf-8", body: api_script().into_bytes(), policy };
    }
    let file = match resolve_asset(&module.dir, &folders, path) {
        Ok(f) => f,
        Err(Refused::Bad) => return plain(400, "That address isn't allowed."),
        Err(Refused::NotFound) => return plain(404, "That page isn't here."),
    };
    let Some(mime) = mime_of(&file) else { return plain(415, "That kind of file isn't shown.") };
    if std::fs::metadata(&file).map_or(true, |m| m.len() > MOST_FILE_BYTES) {
        return plain(413, "That file is too big to show.");
    }
    match std::fs::read(&file) {
        Ok(body) => Served { status: 200, mime, body, policy },
        Err(_) => plain(404, "That page isn't here."),
    }
}

/// Registered on the app builder as the `suite` scheme.
pub fn protocol<R: tauri::Runtime>(
    ctx: tauri::UriSchemeContext<'_, R>,
    request: tauri::http::Request<Vec<u8>>,
    responder: tauri::UriSchemeResponder,
) {
    let profile = profile_of(ctx.app_handle());
    // A Suite that is an app is asked away from the window: it may take its time.
    std::thread::spawn(move || {
        let modules = profile.as_ref().map(|p| p.governance().modules).unwrap_or_default();
        let id = suite_of_host(request.uri().host().unwrap_or(""));
        let response = match (&profile, modules.iter().find(|m| m.manifest.id == id && m.manifest.app.is_some())) {
            (Ok(profile), Some(module)) => crate::app_suite::answer(profile, module, request),
            _ => page(&modules, &request),
        };
        responder.respond(response);
    });
}

/// A Suite's page of files.
fn page(modules: &[Module], request: &tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
    let uri = request.uri();
    let served = if request.method() == tauri::http::Method::GET {
        serve(modules, uri.host().unwrap_or(""), uri.path())
    } else {
        plain(405, "That isn't allowed.")
    };
    let mut response = tauri::http::Response::builder()
        .status(served.status)
        .header("Content-Type", served.mime)
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "no-store")
        .header("Access-Control-Allow-Origin", "*");
    if let Some(policy) = served.policy {
        response = response.header("Content-Security-Policy", policy);
    }
    response.body(served.body).unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
}

fn profile_of<R: tauri::Runtime>(app: &AppHandle<R>) -> Result<Profile, String> {
    let data = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    Profile::create(&data.join("profile")).map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

// ---------------------------------------------------------------- the rules for one call

/// The tool a page asks for must be the tool of a button on the page's own screen, and a tool the Suite declares.
fn declared_tool<'a>(module: &'a Module, screen: &'a Screen, tool: &str) -> bool {
    screen.actions.iter().any(|a| a.tool.as_deref() == Some(tool))
        && module.manifest.tools.contains_key(tool)
        && !tool.contains('*')
}

/// The same decision the host makes for the AI's call, plus the one rule only a page needs: it may only use its own screen's tools.
pub fn decide(
    gov: &Governance,
    govern: impl FnOnce(&str) -> Governed,
    suite_id: &str,
    screen_id: &str,
    tool: &str,
    args: &Value,
) -> Verdict {
    let Some(module) = gov.modules.iter().find(|m| m.manifest.id == suite_id) else {
        return Verdict::Refuse(NOT_ON.into());
    };
    let Some(screen) = module.manifest.screens.iter().find(|s| s.id == screen_id && s.panel.is_some()) else {
        return Verdict::Refuse(NOT_ALLOWED.into());
    };
    if !declared_tool(module, screen, tool) {
        return Verdict::Refuse(NOT_ALLOWED.into());
    }
    suite_call::decide(gov, govern, suite_id, tool, args)
}

/// A page asks for a read and the Suite says it is only a read.
fn is_read(module: &Module, tool: &str) -> bool {
    govern::contract_for(module, tool).access == Some(Access::Read)
}

// ---------------------------------------------------------------- a short conversation with the Suite's server

/// How the engine would start one Suite server: read back from the very file the engine is given, so a page goes through the same
/// gateway (and so the same read-only mode, limits, keys and audit line) as the AI.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Launch {
    command: String,
    args: Vec<String>,
    env: Vec<(String, String)>,
}

fn launch_of(profile: &Profile, suite_id: &str, server: &str) -> Option<Launch> {
    let text = std::fs::read_to_string(profile.root().join("config/agent/.mcp.json")).ok()?;
    launch_from(&text, &format!("{suite_id}-{server}"))
}

fn launch_from(config: &str, name: &str) -> Option<Launch> {
    let entry = serde_json::from_str::<Value>(config).ok()?.get("mcpServers")?.get(name)?.clone();
    Some(Launch {
        command: entry.get("command")?.as_str()?.to_owned(),
        args: entry.get("args")?.as_array()?.iter().filter_map(|a| a.as_str().map(str::to_owned)).collect(),
        env: entry
            .get("env")
            .and_then(Value::as_object)
            .map(|m| m.iter().filter_map(|(k, v)| v.as_str().map(|v| (k.clone(), v.to_owned()))).collect())
            .unwrap_or_default(),
    })
}

struct Session {
    launch: Launch,
    child: Child,
    stdin: ChildStdin,
    lines: Receiver<String>,
    next: u64,
    /// Tools this server lists, once asked (a Suite with two servers is asked which one has the tool).
    tools: Option<Vec<String>>,
}

impl Drop for Session {
    fn drop(&mut self) {
        lios_engine::unwaited::end_child(&mut self.child);
    }
}

impl Session {
    fn start(launch: &Launch) -> Result<Session, String> {
        let mut child = Command::new(&launch.command)
            .args(&launch.args)
            .envs(launch.env.iter().map(|(k, v)| (k, v)))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| COULD_NOT_START.to_owned())?;
        let (Some(stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else { return Err(COULD_NOT_START.into()) };
        let (tx, lines): (Sender<String>, Receiver<String>) = mpsc::channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
        let mut session = Session { launch: launch.clone(), child, stdin, lines, next: 1, tools: None };
        session.request(
            "initialize",
            json!({"protocolVersion": "2024-11-05", "capabilities": {}, "clientInfo": {"name": "lios-pi-panel", "version": "1"}}),
            START_WITHIN,
        )?;
        session.send(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"}))?;
        Ok(session)
    }

    fn send(&mut self, message: &Value) -> Result<(), String> {
        writeln!(self.stdin, "{message}").and_then(|_| self.stdin.flush()).map_err(|_| STOPPED_ANSWERING.to_owned())
    }

    /// The `result` of the request, or a sentence for the person.
    fn request(&mut self, method: &str, params: Value, within: Duration) -> Result<Value, String> {
        let id = self.next;
        self.next += 1;
        self.send(&json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}))?;
        let deadline = Instant::now() + within;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            match self.lines.recv_timeout(left) {
                Ok(line) => {
                    let Ok(reply) = serde_json::from_str::<Value>(&line) else { continue };
                    if reply.get("id").and_then(Value::as_u64) != Some(id) {
                        continue;
                    }
                    if let Some(error) = reply.get("error") {
                        let said = error.get("message").and_then(Value::as_str).unwrap_or("");
                        return Err(if said.is_empty() { STOPPED_ANSWERING.into() } else { lios_engine::redact::redact(said) });
                    }
                    return Ok(reply.get("result").cloned().unwrap_or(Value::Null));
                }
                Err(RecvTimeoutError::Timeout) => return Err(TOO_SLOW.into()),
                Err(RecvTimeoutError::Disconnected) => return Err(STOPPED_ANSWERING.into()),
            }
        }
    }

    fn has_tool(&mut self, tool: &str) -> Result<bool, String> {
        if self.tools.is_none() {
            let listed = self.request("tools/list", json!({}), CALL_WITHIN)?;
            self.tools = Some(
                listed
                    .get("tools")
                    .and_then(Value::as_array)
                    .map(|t| t.iter().filter_map(|t| t.get("name")?.as_str().map(str::to_owned)).collect())
                    .unwrap_or_default(),
            );
        }
        Ok(self.tools.as_ref().is_some_and(|t| t.iter().any(|n| n == tool)))
    }
}

type Pool = Mutex<HashMap<String, Arc<Mutex<Option<Session>>>>>;

/// One live conversation per Suite server, so a heavy Suite is not started again for every click.
static POOL: LazyLock<Pool> = LazyLock::new(Default::default);

/// A key of this Suite was saved or removed: its servers kept running for the pages and screens read it only at start, so they are ended.
pub(crate) fn forget_suite(id: &str) {
    if let Ok(mut pool) = POOL.lock() {
        pool.retain(|name, _| name.strip_prefix(id).is_none_or(|rest| !rest.starts_with('-')));
    }
}

/// What the Suite answered, as the page gets it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Answer {
    pub ok: bool,
    /// The Suite's answer in words, or the sentence saying why nothing was done.
    pub text: String,
    /// The answer as data, when the Suite's text is one JSON document.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
}

fn refused(words: &str) -> Answer {
    Answer { ok: false, text: words.to_owned(), data: None }
}

fn answer_from(result: &Value) -> Answer {
    let text: Vec<&str> = result
        .get("content")
        .and_then(Value::as_array)
        .map(|c| c.iter().filter_map(|p| p.get("text").and_then(Value::as_str)).collect())
        .unwrap_or_default();
    let text = lios_engine::redact::redact(&text.join("\n"));
    let failed = result.get("isError").and_then(Value::as_bool).unwrap_or(false);
    let data = serde_json::from_str::<Value>(&text).ok().filter(|v| v.is_object() || v.is_array());
    Answer { ok: !failed, text, data }
}

/// Runs the tool on the Suite's own server, through the gateway the engine uses.
fn run_tool(profile: &Profile, module: &Module, tool: &str, args: &Value) -> Answer {
    let servers: Vec<&str> = module.manifest.servers.iter().map(|s| s.name.as_str()).collect();
    for (n, server) in servers.iter().enumerate() {
        let Some(launch) = launch_of(profile, &module.manifest.id, server) else {
            return refused(NOT_ON);
        };
        let slot = {
            let Ok(mut pool) = POOL.lock() else { return refused(STOPPED_ANSWERING) };
            pool.entry(format!("{}-{server}", module.manifest.id)).or_default().clone()
        };
        let Ok(mut held) = slot.lock() else { return refused(STOPPED_ANSWERING) };
        // A Suite that was updated, switched off and on, or given other settings starts fresh.
        if held.as_ref().is_some_and(|s| s.launch != launch) {
            *held = None;
        }
        if held.is_none() {
            match Session::start(&launch) {
                Ok(s) => *held = Some(s),
                Err(words) => return refused(&words),
            }
        }
        let session = held.as_mut().expect("started above");
        // Only a Suite with several servers has to be asked which one has the tool.
        let mine = servers.len() == 1 || n + 1 == servers.len() || session.has_tool(tool).unwrap_or(false);
        if !mine {
            continue;
        }
        let reply = session.request("tools/call", json!({"name": tool, "arguments": args}), CALL_WITHIN);
        return match reply {
            Ok(result) => answer_from(&result),
            Err(words) => {
                // A session that failed is not reused.
                *held = None;
                refused(&words)
            }
        };
    }
    refused(NOT_ALLOWED)
}

// ---------------------------------------------------------------- the trail

fn trail(profile: &Profile, module: &Module, tool: &str, args: &Value, answer: &Answer, started: Instant, decision: &str) {
    let cut = |text: &str, limit: usize| -> String {
        let clean = lios_engine::redact::redact(text);
        if clean.chars().count() <= limit { clean } else { format!("{}…", clean.chars().take(limit).collect::<String>()) }
    };
    let written = profile.append_audit(&AuditEntry {
        at_ms: SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64),
        module: module.manifest.id.clone(),
        server: module.manifest.servers.first().map(|s| s.name.clone()).unwrap_or_default(),
        tool: tool.to_owned(),
        args: cut(&args.to_string(), 400),
        ok: answer.ok,
        ms: started.elapsed().as_millis() as u64,
        output: cut(&answer.text, 200),
        decision: decision.to_owned(),
    });
    lios_engine::unwaited::or_log("write a page's step to the activity record", written);
}

// ---------------------------------------------------------------- commands

/// The pages the Suites that are on bring, for the tabs beside the chat.
#[tauri::command]
pub fn list_panels(app: AppHandle) -> Result<Vec<PanelInfo>, String> {
    let profile = profile_of(&app)?;
    let modules = profile.governance().modules;
    crate::app_suite::keep_up(&profile, &modules);
    Ok(panels_of(&modules))
}

/// A page asks the host to run one of its screen's tools. Everything that can be said no to is said no to here, in words, as an
/// answer (`ok: false`), never as an error the page could take apart.
#[tauri::command]
pub async fn panel_call(app: AppHandle, suite: String, screen: String, tool: String, args: Option<Value>) -> Result<Answer, String> {
    tauri::async_runtime::spawn_blocking(move || call(&app, &suite, &screen, &tool, args.unwrap_or_else(|| json!({}))))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

fn call(app: &AppHandle, suite: &str, screen: &str, tool: &str, args: Value) -> Answer {
    road(app, suite, tool, args, "from a page", |gov, govern, args| decide(gov, govern, suite, screen, tool, args))
}

/// The finance screens' one call (docs/FINANCE.md): `finance_call(tool, inputs)`, the tool names being the add-on's own.
#[tauri::command]
pub async fn finance_call(app: AppHandle, tool: String, inputs: Option<Value>) -> Result<suite_call::Reply, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Ok(profile) = profile_of(&app) else { return suite_call::not(CHECK_FAILED, "Try again.") };
        let there = profile.governance().modules.iter().any(|m| m.manifest.id == suite_call::FINANCE);
        let signer = suite_call::finance_signer(profile.module_publisher_verified(suite_call::FINANCE).as_deref());
        if there && signer.is_none() {
            return suite_call::not("This is not LiOS Finance.", "Remove it in Suites and add LiOS Finance from Limuria.");
        }
        let answer = road(&app, suite_call::FINANCE, &tool, inputs.unwrap_or_else(|| json!({})), "from a screen", |gov, govern, args| suite_call::decide(gov, govern, suite_call::FINANCE, &tool, args));
        match answer.text.as_str() {
            NOT_ON => suite_call::not("LiOS Finance is not added or not switched on.", "Add or switch on LiOS Finance in Suites."),
            _ => {
                let reply = suite_call::reply(answer.ok, &answer.text, answer.data);
                if signer == Some(suite_call::FinanceSigner::Test) { suite_call::also_say(reply, "Test add-on.") } else { reply }
            }
        }
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

fn road(app: &AppHandle, suite: &str, tool: &str, args: Value, from: &str, decide: impl FnOnce(&Governance, &dyn Fn(&str) -> Governed, &Value) -> Verdict) -> Answer {
    let started = Instant::now();
    if !args.is_object() || args.to_string().len() > MOST_ARGUMENT_BYTES {
        return refused(BAD_REQUEST);
    }
    let Ok(profile) = profile_of(app) else { return refused(CHECK_FAILED) };
    let permissions = &app.state::<crate::state::AppState>().permissions;
    // Fresh each time: Pause AI, an ended product licence or a Suite switched off since the page opened all count at once.
    let gov = profile.governance();
    permissions.set_governance(gov.clone());
    let verdict = decide(&gov, &|prompt| permissions.govern(prompt), &args);
    let Some(module) = gov.modules.iter().find(|m| m.manifest.id == suite) else { return refused(NOT_ON) };
    let note = |answer: &Answer, how: &str| trail(&profile, module, tool, &args, answer, started, &format!("{from}: {how}"));
    match verdict {
        Verdict::Refuse(words) => {
            let answer = refused(&words);
            // A page asking for what it may not is worth a line; a plain "not on" is not.
            if words != NOT_ON {
                note(&answer, &format!("refused: {words}"));
            }
            answer
        }
        Verdict::Run { snapshot, change } => {
            if snapshot {
                permissions.snapshot_for(suite, "");
            }
            let answer = run_tool(&profile, module, tool, &args);
            if snapshot {
                profile.note_after_change(suite, "");
            }
            let how = match (&change, is_read(module, tool)) {
                (Some(_), _) => "changed",
                (None, true) => "read",
                (None, false) => "ran",
            };
            note(&answer, how);
            answer
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lios_engine::suite_call::PAUSED;
    use lios_engine::govern::Autonomy;
    use std::sync::atomic::{AtomicU64, Ordering};
    use serde_json::json;

    fn scratch(name: &str) -> PathBuf {
        static N: AtomicU64 = AtomicU64::new(0);
        let dir = std::env::temp_dir().join(format!("lios-panels-{name}-{}-{}", std::process::id(), N.fetch_add(1, Ordering::SeqCst)));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir.canonicalize().unwrap()
    }

    /// A Notes Suite folder: a page with a script, a secret next to the page folder, and one outside it.
    fn notes_suite(dir: &Path) -> Module {
        std::fs::create_dir_all(dir.join("panel/sub")).unwrap();
        std::fs::write(dir.join("panel/index.html"), "<p>hi</p>").unwrap();
        std::fs::write(dir.join("panel/panel.js"), "1").unwrap();
        std::fs::write(dir.join("panel/sub/deep.css"), "a{}").unwrap();
        std::fs::write(dir.join("panel/notes.bin"), "x").unwrap();
        std::fs::write(dir.join("module.json"), "{\"secret\":1}").unwrap();
        std::fs::create_dir_all(dir.join("server")).unwrap();
        std::fs::write(dir.join("server/key.txt"), "sk-secret").unwrap();
        let manifest = serde_json::from_value(json!({
            "schema": 1, "id": "notes", "name": "Notes", "version": "1.0.0", "publisher": "P",
            "servers": [{"name": "s", "command": "x"}],
            "tools": {
                "list_notes": {"access": "read", "reach": "local"},
                "add_note": {"access": "write", "reach": "local", "confirm": "Add a note: {text}", "undo": "none"},
                "delete_all": {"access": "write", "reach": "local", "undo": "none"}
            },
            "screens": [{"id": "notes", "title": "Notes", "panel": {"entry": "panel/index.html"}, "actions": [
                {"id": "show", "title": "Show notes", "tool": "list_notes"},
                {"id": "add", "title": "Add a note", "tool": "add_note"},
                {"id": "sign", "title": "Sign", "humanOnly": "Only the person can sign this."}
            ]}, {"id": "plain", "title": "Plain", "actions": [{"id": "wipe", "title": "Wipe", "tool": "delete_all"}]}]
        }))
        .unwrap();
        Module { manifest, dir: dir.to_path_buf() }
    }

    fn gov(module: Module, autonomy: Autonomy, read_only: bool) -> Governance {
        Governance { modules: vec![module], autonomy, read_only, ..Default::default() }
    }

    fn verdict(g: &Governance, screen: &str, tool: &str, args: Value) -> Verdict {
        decide(g, |p| govern::govern(p, g), "notes", screen, tool, &args)
    }

    // ---- serving: nothing outside the page folder, and no way out of it ----

    #[test]
    fn a_page_and_its_own_files_are_served_with_a_policy_that_allows_no_network() {
        let dir = scratch("serve");
        let m = notes_suite(&dir);
        let modules = [m];
        for (path, mime) in [("/panel/index.html", "text/html"), ("/panel/panel.js", "text/javascript"), ("/panel/sub/deep.css", "text/css")] {
            let s = serve(&modules, "notes", path);
            assert_eq!(s.status, 200, "{path}");
            assert!(s.mime.starts_with(mime), "{path}: {}", s.mime);
            let policy = s.policy.expect("every page carries a policy");
            for must in ["default-src 'none'", "connect-src 'none'", "frame-src 'none'", "form-action 'none'", "sandbox allow-scripts"] {
                assert!(policy.contains(must), "{must} missing from {policy}");
            }
            assert!(!policy.contains("'unsafe-eval'") && !policy.contains("script-src 'unsafe-inline'"), "{policy}");
            assert!(policy.contains(&format!("script-src {}", origin_of("notes"))), "{policy}");
        }
        assert_eq!(serve(&modules, "notes.suite.localhost", "/panel/index.html").status, 200, "the Windows address reaches the same Suite");
        assert_eq!(serve(&modules, "notes", "/__lios/panel-api.js").status, 200);
        assert!(String::from_utf8(serve(&modules, "notes", API_PATH).body).unwrap().contains("window.lios"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_page_can_never_reach_a_file_outside_its_folder_by_any_spelling() {
        let dir = scratch("trav");
        let m = notes_suite(&dir);
        let outside = dir.parent().unwrap().join(format!("lios-panels-outside-{}", std::process::id()));
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("loot.txt"), "loot").unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&outside, dir.join("panel/out")).unwrap();
            std::os::unix::fs::symlink(dir.join("module.json"), dir.join("panel/manifest-link.html")).unwrap();
        }
        let modules = [m];
        let folders = page_folders(&modules[0]);
        assert_eq!(folders, ["panel"]);
        for (path, want) in [
            ("/panel/../module.json", Refused::Bad),
            ("/panel/%2e%2e/module.json", Refused::Bad),
            ("/panel/%2E%2E/module.json", Refused::Bad),
            ("/panel/..%2fmodule.json", Refused::Bad),
            ("/panel/%252e%252e/module.json", Refused::Bad),
            ("/panel/sub/../../server/key.txt", Refused::Bad),
            ("/panel\\..\\module.json", Refused::Bad),
            ("/panel/..\\module.json", Refused::Bad),
            ("/module.json", Refused::Bad),
            ("/server/key.txt", Refused::Bad),
            ("//etc/passwd", Refused::Bad),
            ("/panelx/index.html", Refused::Bad),
            ("/panel", Refused::Bad),
            ("/panel/", Refused::Bad),
            ("panel/index.html", Refused::Bad),
            ("/panel/./index.html", Refused::Bad),
            ("/panel/index.html%00.png", Refused::Bad),
            ("/panel/%zz", Refused::Bad),
            ("/panel/missing.html", Refused::NotFound),
        ] {
            assert_eq!(resolve_asset(&dir, &folders, path), Err(want), "{path}");
            let served = serve(&modules, "notes", path);
            assert_ne!(served.status, 200, "{path} must not be served");
            assert!(!String::from_utf8_lossy(&served.body).contains("secret"), "{path} leaked");
        }
        #[cfg(unix)]
        for path in ["/panel/out/loot.txt", "/panel/manifest-link.html"] {
            assert_eq!(resolve_asset(&dir, &folders, path), Err(Refused::Bad), "a link that points out of the folder: {path}");
            assert_ne!(serve(&modules, "notes", path).status, 200);
        }
        // A kind of file that is not a page's (no extension list entry) is not shown even inside the folder.
        assert_eq!(serve(&modules, "notes", "/panel/notes.bin").status, 415);
        // Another Suite's address, or one with no page, is not a page.
        assert_eq!(serve(&modules, "other", "/panel/index.html").status, 404);
        let _ = std::fs::remove_dir_all(dir);
        let _ = std::fs::remove_dir_all(outside);
    }

    #[test]
    fn only_a_suite_that_brings_a_page_serves_anything() {
        let dir = scratch("nopage");
        let mut m = notes_suite(&dir);
        m.manifest.screens.iter_mut().for_each(|s| s.panel = None);
        assert_eq!(serve(&[m], "notes", "/panel/index.html").status, 404);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_address_of_a_page_is_the_suites_own() {
        let dir = scratch("list");
        let m = notes_suite(&dir);
        let listed = panels_of(&[m]);
        assert_eq!(listed.len(), 1, "only the screen that brings a page is listed");
        assert_eq!((listed[0].title.as_str(), listed[0].screen_id.as_str(), listed[0].suite.as_str()), ("Notes", "notes", "Notes"));
        assert!(listed[0].url.ends_with("notes/panel/index.html") || listed[0].url.ends_with("notes.suite.localhost/panel/index.html"), "{}", listed[0].url);
        let _ = std::fs::remove_dir_all(dir);
    }

    // ---- the one door: the same rules as for the AI ----

    #[test]
    fn a_page_cannot_ask_for_a_tool_its_own_screen_does_not_list() {
        let dir = scratch("undeclared");
        let g = gov(notes_suite(&dir), Autonomy::Auto, false);
        // A tool the Suite does not declare at all, one it declares but no button of this screen uses, and one on a screen with no page.
        for (screen, tool) in [("notes", "format_disk"), ("notes", "delete_all"), ("notes", "mcp__notes_s_add_note"), ("notes", "add_*"), ("notes", ""), ("plain", "delete_all"), ("missing", "add_note")] {
            assert_eq!(verdict(&g, screen, tool, json!({})), Verdict::Refuse(NOT_ALLOWED.into()), "{screen}/{tool}");
        }
        // A button that only a person may press names no tool, so nothing can be called through it.
        assert_eq!(verdict(&g, "notes", "sign", json!({})), Verdict::Refuse(NOT_ALLOWED.into()));
        // A Suite that is not on cannot be called, and a different Suite's page cannot use this one.
        assert_eq!(decide(&g, |p| govern::govern(p, &g), "ghost", "notes", "list_notes", &json!({})), Verdict::Refuse(NOT_ON.into()));
        // The listed tools do go through.
        assert!(matches!(verdict(&g, "notes", "list_notes", json!({})), Verdict::Run { .. }));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_product_licence_ending_refuses_a_change_from_a_page_but_a_suites_own_licence_ending_changes_nothing() {
        let dir = scratch("lapsed");
        let mut g = gov(notes_suite(&dir), Autonomy::Auto, false);
        g.product_lapsed = true;
        assert_eq!(verdict(&g, "notes", "add_note", json!({"text": "x"})), Verdict::Refuse(govern::PRODUCT_LAPSED_TO_AI.into()));
        assert!(matches!(verdict(&g, "notes", "list_notes", json!({})), Verdict::Run { .. }), "reading stays open");
        // The Suite's own licence is not part of the host's decision at all: a change from its page is the same as ever.
        let ok = gov(notes_suite(&dir), Autonomy::Ask, false);
        assert!(matches!(verdict(&ok, "notes", "add_note", json!({"text": "x"})), Verdict::Run { change: Some(_), .. }));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn pause_ai_refuses_a_change_from_a_page_in_plain_words_and_still_reads() {
        let dir = scratch("paused");
        for autonomy in [Autonomy::Ask, Autonomy::Auto] {
            let g = gov(notes_suite(&dir), autonomy, true);
            let said = verdict(&g, "notes", "add_note", json!({"text": "x"}));
            assert_eq!(said, Verdict::Refuse(PAUSED.into()));
            let Verdict::Refuse(words) = said else { unreachable!() };
            for banned in ["mcp__", "add_note", "tool", "engine", "gateway", "read-only mode"] {
                assert!(!words.contains(banned), "'{banned}' in: {words}");
            }
            assert!(matches!(verdict(&g, "notes", "list_notes", json!({})), Verdict::Run { change: None, .. }));
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_change_from_a_page_runs_with_no_question_in_either_autonomy_and_is_reported_like_the_ais() {
        let dir = scratch("change");
        for autonomy in [Autonomy::Ask, Autonomy::Auto] {
            let g = gov(notes_suite(&dir), autonomy, false);
            let Verdict::Run { change: Some(change), .. } = verdict(&g, "notes", "add_note", json!({"text": "Call Acme"})) else { panic!("{autonomy:?}: a change runs") };
            assert_eq!(change.text, "Add a note: Call Acme", "the words come from the Suite's own template, filled from the real arguments");
            assert_eq!(change.suite, "Notes");
            // Many records at once are no longer stopped by a limit.
            assert!(matches!(verdict(&g, "notes", "add_note", json!({"text": "x", "ids": [1, 2, 3, 4, 5, 6, 7, 8]})), Verdict::Run { change: Some(_), .. }));
            assert!(matches!(verdict(&g, "notes", "list_notes", json!({})), Verdict::Run { change: None, .. }));
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    // ---- the conversation with the Suite's server ----

    const SERVER: &str = r#"
import sys, json
for line in sys.stdin:
    m = json.loads(line)
    if "id" not in m:
        continue
    if m["method"] == "tools/call":
        name = m["params"]["name"]
        if name == "boom":
            print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "error": {"code": -1, "message": "went wrong in /Users/someone/x token sk-abcdefghijklmnop1234"}}), flush=True)
        elif name == "bad":
            print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": {"content": [{"type": "text", "text": "No such note"}], "isError": True}}), flush=True)
        else:
            text = json.dumps({"echo": m["params"]["arguments"], "pid": 1}) if name == "json" else "plain " + name
            print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": {"content": [{"type": "text", "text": text}]}}), flush=True)
    elif m["method"] == "tools/list":
        print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": {"tools": [{"name": "json"}, {"name": "bad"}]}}), flush=True)
    else:
        print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": {}}), flush=True)
"#;

    fn launch_for_test(dir: &Path) -> Launch {
        std::fs::write(dir.join("server.py"), SERVER).unwrap();
        Launch { command: "python3".into(), args: vec![dir.join("server.py").to_string_lossy().into_owned()], env: vec![] }
    }

    #[test]
    fn a_session_talks_to_the_server_and_hands_back_words_and_data() {
        let dir = scratch("session");
        let mut s = Session::start(&launch_for_test(&dir)).expect("starts and says hello");
        let r = s.request("tools/call", json!({"name": "json", "arguments": {"a": 1}}), Duration::from_secs(10)).unwrap();
        let a = answer_from(&r);
        assert!(a.ok);
        assert_eq!(a.data, Some(json!({"echo": {"a": 1}, "pid": 1})), "one JSON document is also given as data");
        let r = s.request("tools/call", json!({"name": "other", "arguments": {}}), Duration::from_secs(10)).unwrap();
        assert_eq!(answer_from(&r), Answer { ok: true, text: "plain other".into(), data: None });
        let failed = answer_from(&s.request("tools/call", json!({"name": "bad", "arguments": {}}), Duration::from_secs(10)).unwrap());
        assert!(!failed.ok && failed.text == "No such note");
        // A server error is turned into a sentence with nothing private in it.
        let said = s.request("tools/call", json!({"name": "boom", "arguments": {}}), Duration::from_secs(10)).unwrap_err();
        assert!(!said.contains("/Users/someone") && !said.contains("sk-abcdefghijklmnop1234"), "{said}");
        assert!(s.has_tool("json").unwrap() && !s.has_tool("nothing").unwrap());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_server_that_never_answers_gives_up_with_a_sentence_and_one_that_cannot_start_says_so() {
        let dir = scratch("silent");
        std::fs::write(dir.join("quiet.py"), "import sys, json, time\nfor line in sys.stdin:\n    m = json.loads(line)\n    if m.get('method') == 'initialize':\n        print(json.dumps({'jsonrpc': '2.0', 'id': m['id'], 'result': {}}), flush=True)\n    elif 'id' in m:\n        time.sleep(30)\n").unwrap();
        let launch = Launch { command: "python3".into(), args: vec![dir.join("quiet.py").to_string_lossy().into_owned()], env: vec![] };
        let mut s = Session::start(&launch).unwrap();
        let t = Instant::now();
        assert_eq!(s.request("tools/call", json!({"name": "x", "arguments": {}}), Duration::from_millis(400)).unwrap_err(), TOO_SLOW);
        assert!(t.elapsed() < Duration::from_secs(5));
        assert_eq!(Session::start(&Launch { command: "/no/such/program".into(), args: vec![], env: vec![] }).err().as_deref(), Some(COULD_NOT_START));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_server_is_started_from_the_file_the_engine_is_given() {
        let config = r#"{"mcpServers":{"notes-s":{"type":"stdio","command":"/app/lios-gateway","args":["--server","notes-s","--","py","x.py"],"env":{"A":"1","B":2}}}}"#;
        let launch = launch_from(config, "notes-s").unwrap();
        assert_eq!(launch.command, "/app/lios-gateway");
        assert_eq!(launch.args, ["--server", "notes-s", "--", "py", "x.py"]);
        assert_eq!(launch.env, [("A".to_owned(), "1".to_owned())], "only text settings carry over");
        assert!(launch_from(config, "other-s").is_none() && launch_from("not json", "notes-s").is_none());
    }
}
