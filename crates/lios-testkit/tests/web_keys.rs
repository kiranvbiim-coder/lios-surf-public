//! What the web page of the settings promises, on the REAL pinned engine: the key of a search service is typed once and used, the services are asked in the order
//! chosen, a switched-off search asks nobody, and the key is in no settings file, no log, no event for the window and in no program's arguments.
//! The service is a stand-in on this computer (`scripts/window/fake-search.mjs`); it needs `node` and `openssl`.

mod common;

use std::{
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
    time::{Duration, Instant},
};

use common::*;
use lios_engine::{
    ConfigStore, EngineProcess, LaunchConfig, ModelRef,
    signin::{Flow, Host, SignInEvent},
};
use serde_json::json;

const KEY: &str = "tvly-CANARY-0123456789-never-shown";

struct Service {
    child: Child,
    dir: PathBuf,
}

impl Service {
    fn start(dir: PathBuf) -> Self {
        let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../scripts/window/fake-search.mjs");
        let mut child = Command::new("node").arg(script).arg(&dir).stdout(Stdio::piped()).spawn().expect("`node` is needed for the stand-in");
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap()).read_line(&mut line).unwrap();
        let port = line.trim().strip_prefix("READY ").expect("the stand-in did not start");
        // SAFETY: the only test of this file, before the engine and its threads begin.
        unsafe {
            std::env::set_var("HTTPS_PROXY", format!("http://127.0.0.1:{port}"));
            std::env::set_var("NODE_EXTRA_CA_CERTS", dir.join("ca.pem"));
        }
        Self { child, dir }
    }
    /// What it was asked since it began.
    fn asked(&self) -> Vec<String> {
        std::fs::read_to_string(self.dir.join("asked.log")).unwrap().lines().map(str::to_owned).collect()
    }
}

impl Drop for Service {
    fn drop(&mut self) {
        // ignored: it may have ended by itself
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

struct Window {
    events: Mutex<Vec<SignInEvent>>,
    dir: PathBuf,
    began: Instant,
}

impl Host for Window {
    fn emit(&self, event: SignInEvent) {
        self.events.lock().unwrap().push(event);
    }
    fn open_page(&self, _: &str) {}
    fn bring_to_front(&self) {}
    fn poke(&self, _: &str) {}
    fn data_dir(&self) -> PathBuf {
        self.dir.clone()
    }
    fn model_chosen(&self) {}
    fn sleep(&self, d: Duration) {
        std::thread::sleep(d);
    }
    fn now_ms(&self) -> u64 {
        self.began.elapsed().as_millis() as u64
    }
}

/// Every file below `dir` that holds the key.
fn holding_the_key(dir: &Path, found: &mut Vec<String>) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        match entry.file_type() {
            Ok(kind) if kind.is_dir() => holding_the_key(&path, found),
            Ok(kind) if kind.is_file() => {
                if std::fs::read(&path).unwrap_or_default().windows(KEY.len()).any(|w| w == KEY.as_bytes()) {
                    found.push(path.file_name().unwrap().to_string_lossy().into_owned());
                }
            }
            _ => {}
        }
    }
}

/// The key as an argument of any program that runs now.
fn in_an_argument() -> bool {
    cfg!(unix) && String::from_utf8_lossy(&Command::new("ps").args(["-axww", "-o", "args="]).output().unwrap().stdout).contains(KEY)
}

fn search(w: &World, words: &str) -> String {
    let turn = w.run(&format!("Please TOOLCALL:call:web_search {}", json!({"query": words})), approve);
    tool_results(&turn).into_iter().map(|(_, _, text)| text).collect::<Vec<_>>().join("\n")
}

/// The searches the second service (the shared stand-in, as a SearXNG) was asked for.
fn second_asked(w: &World) -> usize {
    w.provider.requests().iter().filter(|r| r.path.starts_with("/search")).count()
}

#[test]
fn a_typed_key_is_used_the_order_holds_and_the_key_stays_in_the_sign_in_store() {
    if engine().is_none() { return }
    let service = Service::start(std::env::temp_dir().join(format!("lios-web-keys-service-{}", std::process::id())));
    let Some(w) = world("web-keys", false, |_, _, _| {}) else { return };
    let (handle, flow) = (w.process.handle(), Flow::default());
    let window = Window { events: Mutex::default(), dir: w.root.join("app-data"), began: Instant::now() };
    std::fs::create_dir_all(&window.dir).unwrap();

    // The key, by the hidden box.
    let mut in_arguments = false;
    std::thread::scope(|scope| {
        let run = scope.spawn(|| flow.run(&handle, &window, "tavily"));
        let mut sent = false;
        while !run.is_finished() {
            if let Ok(event) = w.events.recv_timeout(Duration::from_millis(50)) && !flow.observe(&event, &window) {
                w.log.borrow_mut().push(event);
            }
            if !sent && window.events.lock().unwrap().iter().any(|e| matches!(e, SignInEvent::Waiting { key_title: Some(_), show_paste: true, .. })) {
                flow.paste(&handle, KEY).unwrap();
                sent = true;
            }
            in_arguments |= sent && in_an_argument();
            assert!(window.began.elapsed() < Duration::from_secs(60), "the key was never taken: {:?}", window.events.lock().unwrap());
        }
        run.join().unwrap().unwrap();
    });
    assert!(matches!(window.events.lock().unwrap().last(), Some(SignInEvent::Connected { model: None, .. })), "{:?}", window.events.lock().unwrap());

    // The order, as the page writes it.
    let store = ConfigStore::new(engine().unwrap(), w.profile.clone());
    let order = |first: &str, then: &str| {
        store.set("retry.fallbackChains", &json!({"web": [then]})).unwrap();
        store.set("modelRoles", &json!({"web": first})).unwrap();
        // The open chat reads its settings again when the file has changed, a moment later.
        std::thread::sleep(Duration::from_secs(4));
    };
    store.set("searxng.endpoint", &json!(w.provider.base_url().trim_end_matches("/v1"))).unwrap();
    store.set("providers.webKeyless", &json!(false)).unwrap();
    order("web/tavily", "web/searxng");
    let mut red = vec![];
    let found = search(&w, "zinc price");
    if service.asked() != [format!("Bearer {KEY} | zinc price")] || second_asked(&w) != 0 || !found.contains("From Tavily") {
        red.push(format!("the first service was not asked alone, with the key: {} asked, second {}, {found}", service.asked().len(), second_asked(&w)));
    }
    search(&w, "refused tin price");
    if service.asked().len() < 2 || second_asked(&w) != 1 { red.push(format!("the second was not asked after the first refused: {} and {}", service.asked().len(), second_asked(&w))) }
    order("web/searxng", "web/tavily");
    let before = service.asked().len();
    search(&w, "lead price");
    if service.asked().len() != before || second_asked(&w) != 2 { red.push(format!("the new order does not hold: {} new, second {}", service.asked().len() - before, second_asked(&w))) }

    // Off: nobody is asked. Which tools there are is settled when a chat starts, and the app starts an engine for each chat.
    store.set("web_search.enabled", &json!(false)).unwrap();
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let (next, _events) = EngineProcess::start(LaunchConfig {
        binary: engine().unwrap(),
        profile: w.profile.clone(),
        cwd: Some(w.project.clone()),
        model: Some(model.clone()),
        api_key: Some(w.key()),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: w.permissions.clone(),
    })
    .unwrap();
    next.handle().open_session(&w.profile.sessions_dir(), Some(&model), None).unwrap();
    let (tavily, second, requests) = (service.asked().len(), second_asked(&w), w.provider.requests().len());
    let ended = next.handle().prompt(&format!("Please TOOLCALL:call:web_search {}", json!({"query": "gold price"})), Duration::from_secs(60));
    println!("off, the turn ends: {ended:?}");
    if service.asked().len() != tavily || second_asked(&w) != second { red.push("a search that is off still asked a service".into()) }
    let offered: Vec<String> = w.provider.requests()[requests..].iter().filter(|r| r.body["tools"].as_array().is_some_and(|t| !t.is_empty())).map(|r| r.body["tools"].to_string()).collect();
    if offered.is_empty() { red.push("the model was never asked with its tools".into()) }
    if offered.iter().any(|t| t.contains("\"web_search\"")) { red.push("a search that is off is offered to the model".into()) }
    let _ = next.shutdown(Duration::from_secs(15)); // ignored: how it ends is not what is looked at here

    // Where the key is.
    if in_arguments { red.push("the key was an argument of a program".into()) }
    if format!("{:?}{:?}", window.events.lock().unwrap(), w.log.borrow()).contains("CANARY") { red.push("the key is in an event for the window".into()) }
    if serde_json::to_string(&store.overrides().unwrap()).unwrap().contains("CANARY") { red.push("the key is in the settings".into()) }
    let mut files = vec![];
    holding_the_key(&w.root, &mut files);
    println!("files with the key: {files:?}");
    if files.iter().any(|f| !f.starts_with("agent.db")) { red.push(format!("the key is in a file that is not the sign-in store: {files:?}")) }
    drop(handle);
    w.finish();
    let _ = std::fs::remove_dir_all(&service.dir); // ignored: a folder for temporary files
    assert!(red.is_empty(), "{red:#?}");
}
