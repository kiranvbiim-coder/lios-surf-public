//! The one-click sign-in against the REAL pinned engine and its REAL loopback listener. A stand-in for the ChatGPT service
//! (`scripts/window/fake-oauth.mjs`) answers the engine's web traffic: the engine is pointed at it with HTTPS_PROXY and told to
//! trust its throwaway authority. The approval a browser would deliver is a plain GET to the listener.
//! Needs the staged engine (`node scripts/stage-engine.mjs`), `node` and `openssl`; LIOS_SKIP_REAL_ENGINE=1 skips knowingly.
//! It uses port 1455 (the engine's fixed return port): run it alone, under the shared build lock.

use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

use lios_engine::{
    EndpointConfig, EngineProcess, LaunchConfig, ModelRef, Profile, Secret, host_target,
    signin::{BUSY, Flow, Host, PROGRESS_LISTENER, PROGRESS_PASTE, SignInEvent, cards, plain_error},
};

fn engine_path() -> Option<PathBuf> {
    let name = if cfg!(windows) { "omp.exe" } else { "omp" };
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.engine").join(host_target()).join(name);
    if path.exists() {
        return Some(path);
    }
    assert!(std::env::var_os("LIOS_SKIP_REAL_ENGINE").is_some(), "no staged engine at {}; run `node scripts/stage-engine.mjs` (or set LIOS_SKIP_REAL_ENGINE=1)", path.display());
    None
}

/// The pinned engine words its two waiting lines the way the app reads them (the app tells "a listener exists" from "paste only"
/// by them). If an engine update rewords either line, this fails and the app must be changed with it.
#[test]
fn the_pinned_engine_still_words_its_waiting_lines_the_way_the_app_reads_them() {
    lios_testkit::isolate_home();
    let Some(binary) = engine_path() else { return };
    let bytes = std::fs::read(binary).unwrap();
    let has = |needle: &str| bytes.windows(needle.len()).any(|w| w == needle.as_bytes());
    assert!(has(PROGRESS_LISTENER), "the engine no longer says {PROGRESS_LISTENER:?}");
    assert!(has(PROGRESS_PASTE), "the engine no longer says {PROGRESS_PASTE:?}");
    assert!(has("Paste the authorization code (or full redirect URL):"), "the engine no longer asks for the code with that sentence");
}

/// The page after a sign-in is a constant of the engine with the engine's name on it (docs/design-notes/O-sign-in.md section 5). `signin-page.js` puts ours in
/// its place, at the listener it knows by `reusePort: false`. An engine update that changes either fails here or in the run below.
#[test]
fn the_pinned_engines_own_page_after_sign_in_is_still_the_one_ours_replaces() {
    lios_testkit::isolate_home();
    let Some(binary) = engine_path() else { return };
    let bytes = std::fs::read(binary).unwrap();
    let wide = |s: &str| -> Vec<u8> { s.encode_utf16().flat_map(|u| u.to_le_bytes()).collect() };
    let has = |needle: &[u8]| bytes.windows(needle.len()).any(|w| w == needle);
    assert!(has(&wide("<span class=\"wordmark\">omp</span>")), "the page no longer carries the engine's mark: ours may not be needed any more, update the note");
    assert!(has(&wide("Please close this tab manually")));
    assert!(has(b"allowPortFallback") && has(b"manualInputOnly"), "the callback server's options changed: re-read section 5 of the note");
    // No setting or variable that swaps the page or moves a built-in provider's return port.
    for name in ["PI_OAUTH_SUCCESS", "OAUTH_SUCCESS_URL", "oauth.successUrl", "oauth.successPage", "oauth.successHtml", "PI_OAUTH_CALLBACK_PORT"] {
        assert!(!has(name.as_bytes()) && !has(&wide(name)), "the engine now mentions {name}: an override may exist, update the note");
    }
}

struct Fake {
    child: Child,
    port: u16,
    dir: PathBuf,
}

impl Fake {
    fn start(dir: &Path) -> Option<Fake> {
        let script = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../scripts/window/fake-oauth.mjs");
        let mut child = Command::new("node").arg(script).arg(dir).stdout(Stdio::piped()).stderr(Stdio::inherit()).spawn().ok()?;
        let mut line = String::new();
        BufReader::new(child.stdout.take()?).read_line(&mut line).ok()?;
        let port = line.trim().strip_prefix("READY ")?.parse().ok()?;
        Some(Fake { child, port, dir: dir.to_owned() })
    }
}

impl Drop for Fake {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Default)]
struct Rec {
    events: Mutex<Vec<SignInEvent>>,
    pages: Mutex<Vec<String>>,
    dir: PathBuf,
    time: Option<Instant>,
}

impl Host for Rec {
    fn emit(&self, event: SignInEvent) {
        self.events.lock().unwrap().push(event);
    }
    fn open_page(&self, url: &str) {
        self.pages.lock().unwrap().push(url.into());
    }
    fn bring_to_front(&self) {}
    fn poke(&self, url: &str) {
        lios_engine::signin::poke_loopback(url);
    }
    fn data_dir(&self) -> PathBuf {
        self.dir.clone()
    }
    fn model_chosen(&self) {}
    fn sleep(&self, d: Duration) {
        std::thread::sleep(d);
    }
    fn now_ms(&self) -> u64 {
        self.time.map(|t| t.elapsed().as_millis() as u64).unwrap_or(0)
    }
}

/// Whether the engine's name stands in a text as a word of its own ("complete" does not name it).
fn names_the_engine(text: &str) -> bool {
    let words: Vec<String> = text.split(|c: char| !c.is_ascii_alphanumeric()).filter(|w| !w.is_empty()).map(str::to_lowercase).collect();
    words.iter().any(|w| w == "omp" || w == "ohmypi") || words.windows(3).any(|w| w == ["oh", "my", "pi"])
}

/// Comes back to the engine's listener as a browser does, and reads the page the person would see.
fn http_get(port: u16, path: &str) -> u16 {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).expect("the return address is not listening");
    write!(stream, "GET {path} HTTP/1.0\r\nHost: localhost:{port}\r\n\r\n").unwrap();
    let mut text = String::new();
    let _ = stream.read_to_string(&mut text);
    let status = text.split_whitespace().nth(1).and_then(|c| c.parse().ok()).unwrap_or(0);
    let page = text.split_once("\r\n\r\n").expect("a page").1;
    assert!(!names_the_engine(&text), "the browser shows the engine's name:\n{text}");
    let sentence = if status == 200 && !path.contains("error=") { "You are signed in. You can close this page and go back to LiOS-Surf." } else { "Sign-in did not work. Go back to LiOS-Surf and try again." };
    assert!(page.contains(sentence), "{path}:\n{page}");
    let query = path.split_once('?').unwrap().1;
    for (_, value) in url::form_urlencoded::parse(query.as_bytes()) {
        assert!(!page.contains(&*value), "the page prints {value:?} of the address");
    }
    assert!(!page.contains("http") && !page.contains("src=") && !page.contains("url("), "the page loads something: {page}");
    status
}

fn listening() -> bool {
    TcpStream::connect_timeout(&"127.0.0.1:1455".parse().unwrap(), Duration::from_millis(300)).is_ok()
}

fn wait_for(what: &str, secs: u64, mut ok: impl FnMut() -> bool) {
    let t0 = Instant::now();
    while !ok() {
        assert!(t0.elapsed() < Duration::from_secs(secs), "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn state_of(url: &str) -> String {
    url::Url::parse(url).unwrap().query_pairs().find(|(k, _)| k == "state").unwrap().1.into_owned()
}

fn last_waiting(rec: &Rec) -> Option<SignInEvent> {
    rec.events.lock().unwrap().iter().rev().find(|e| matches!(e, SignInEvent::Waiting { .. })).cloned()
}

fn outcome(rec: &Rec) -> SignInEvent {
    rec.events.lock().unwrap().iter().rev().find(|e| !matches!(e, SignInEvent::Waiting { .. })).cloned().expect("an outcome")
}

#[test]
fn one_click_sign_in_on_the_real_engine_happy_path_cancel_double_click_busy_port_and_refusals() {
    lios_testkit::isolate_home();
    let Some(binary) = engine_path() else { return };
    let root = std::env::temp_dir().join(format!("lios-signin-real-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).unwrap();
    let fake = Fake::start(&root.join("fake")).expect("`node` and `openssl` are needed to run the stand-in for the sign-in service");
    // The engine inherits this process's environment.
    unsafe {
        std::env::set_var("HTTPS_PROXY", format!("http://127.0.0.1:{}", fake.port));
        std::env::set_var("NODE_EXTRA_CA_CERTS", fake.dir.join("ca.pem"));
    }
    let profile = Profile::create(&root.join("profile")).unwrap();
    profile
        .write_endpoint(&EndpointConfig { provider: "lios-signin".into(), model_id: "choose-a-model".into(), model_name: "No model chosen yet".into(), base_url: "http://127.0.0.1:9/v1".into(), context_window: 8_000, max_tokens: 1_000 })
        .unwrap();
    let sessions = profile.sessions_dir();
    let stand_in = ModelRef { provider: "lios-signin".into(), id: "choose-a-model".into() };
    let (process, events) = EngineProcess::start(LaunchConfig {
        binary,
        profile,
        model: Some(stand_in.clone()),
        cwd: None,
        api_key: Some(Secret::new("stand-in-not-a-secret")),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: Default::default(),
    })
    .unwrap();
    let handle = process.handle();
    handle.open_session(&sessions, Some(&stand_in), None).unwrap();

    let data = root.join("data");
    std::fs::create_dir_all(&data).unwrap();
    let rec = Arc::new(Rec { dir: data.clone(), time: Some(Instant::now()), ..Default::default() });
    let flow = Arc::new(Flow::default());
    // The event thread, as in the app: sign-in events go to the flow first, the rest to the window (here: counted).
    let passed_through = Arc::new(Mutex::new(Vec::<String>::new()));
    let stop = Arc::new(AtomicBool::new(false));
    let pump = {
        let (flow, rec, seen, stop) = (flow.clone(), rec.clone(), passed_through.clone(), stop.clone());
        std::thread::spawn(move || {
            while !stop.load(Ordering::SeqCst) {
                match events.recv_timeout(Duration::from_millis(100)) {
                    Ok(event) => {
                        if !flow.observe(&event, &*rec) {
                            seen.lock().unwrap().push(format!("{event:?}"));
                        }
                    }
                    Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                    Err(_) => break,
                }
            }
        })
    };
    let sign_in = || {
        let (flow, rec, handle) = (flow.clone(), rec.clone(), handle.clone());
        std::thread::spawn(move || flow.run(&handle, &*rec, "openai-codex"))
    };
    let page = |n: usize| {
        wait_for("the sign-in page", 20, || rec.pages.lock().unwrap().len() >= n);
        rec.pages.lock().unwrap()[n - 1].clone()
    };
    let approve = |url: &str, code: &str| http_get(1455, &format!("/auth/callback?code={code}&state={}", state_of(url)));
    let mut real_errors: Vec<String> = Vec::new();
    for card in cards(&handle.login_providers().unwrap(), &|_| false) {
        assert!(!names_the_engine(&card.title), "{}", card.title);
    }

    // (a) happy path: one approval, connected, model chosen, nothing pasted, nothing left listening.
    let run = sign_in();
    let url = page(1);
    assert_eq!(url::Url::parse(&url).unwrap().host_str(), Some("auth.openai.com"));
    wait_for("the paste prompt to be held back behind the link", 10, || matches!(last_waiting(&rec), Some(SignInEvent::Waiting { paste_ready: true, .. })));
    let Some(SignInEvent::Waiting { show_paste, .. }) = last_waiting(&rec) else { unreachable!() };
    assert!(!show_paste, "the paste box must not be shown first when the listener is waiting");
    assert!(listening(), "the engine's listener is up");
    assert_eq!(approve(&url, "fakegood"), 200);
    run.join().unwrap().unwrap();
    assert!(!names_the_engine(&url) && url.contains("&originator=lios_pi"), "the address the browser opens names the engine: {url}");
    let SignInEvent::Connected { account, model, path, seconds, .. } = outcome(&rec) else { panic!("not connected: {:?}", outcome(&rec)) };
    assert_eq!(account.as_deref(), Some("test.person@example.test"));
    let model = model.expect("a default model was chosen");
    assert!(!model.name.is_empty() && model.provider == "openai-codex", "{model:?}");
    assert_eq!(path, "loopback");
    assert!(seconds < 20.0, "{seconds}");
    let written = std::fs::read_to_string(data.join("signin-path.txt")).unwrap();
    assert!(written.starts_with("path=loopback\n") && written.contains(&format!("model={}", model.name)), "{written}");
    wait_for("the listener to close after connecting", 2, || !listening());
    assert!(passed_through.lock().unwrap().iter().all(|e| !e.contains("OpenUrl") && !e.contains("Input")), "the window saw the engine's own sign-in events: {:?}", passed_through.lock().unwrap());
    eprintln!("connected as {:?}, model {:?}, path {path}, {seconds:.1}s", account, model.name);

    // (a2) a second person at the same provider: both are signed in; one is signed out, the other stays; a sign-in that is cancelled touches neither.
    let labels = || { let mut all: Vec<String> = handle.accounts("openai-codex").unwrap().into_iter().map(|a| a.label.split(" (").next().unwrap().to_owned()).collect(); all.sort(); all };
    rec.pages.lock().unwrap().clear();
    let run = sign_in();
    let url = page(1);
    assert_eq!(approve(&url, "secondgood"), 200);
    run.join().unwrap().unwrap();
    assert_eq!(labels(), ["second.person@example.test", "test.person@example.test"]);
    rec.pages.lock().unwrap().clear();
    let run = sign_in();
    let _ = page(1);
    flow.cancel(&handle, &*rec);
    run.join().unwrap().unwrap();
    assert_eq!(labels().len(), 2, "a cancelled sign-in signs nobody out");
    let first = handle.accounts("openai-codex").unwrap().into_iter().find(|a| a.label.starts_with("test.")).unwrap();
    handle.logout_account("openai-codex", first.id).unwrap();
    assert_eq!(labels(), ["second.person@example.test"], "only the one that was named");

    // (b) cancel: the port closes within 2 s and a second sign-in works.
    handle.logout_all("openai-codex").unwrap();
    rec.pages.lock().unwrap().clear();
    let run = sign_in();
    let _ = page(1);
    wait_for("the listener", 5, listening);
    flow.cancel(&handle, &*rec);
    wait_for("the listener to close after Cancel", 2, || !listening());
    run.join().unwrap().unwrap();
    assert_eq!(outcome(&rec), SignInEvent::Cancelled);
    assert!(!flow.is_signing_in(), "a stale pending sign-in is left");
    rec.pages.lock().unwrap().clear();
    let run = sign_in();
    let url = page(1);
    assert_eq!(approve(&url, "fakegood"), 200);
    run.join().unwrap().unwrap();
    assert!(matches!(outcome(&rec), SignInEvent::Connected { .. }), "{:?}", outcome(&rec));

    // (c) double click: the second call is refused, nothing second opens, then Cancel ends the first.
    handle.logout_all("openai-codex").unwrap();
    rec.pages.lock().unwrap().clear();
    let run = sign_in();
    let _ = page(1);
    assert_eq!(flow.run(&handle, &*rec, "openai-codex").unwrap_err(), BUSY);
    std::thread::sleep(Duration::from_millis(500));
    assert_eq!(rec.pages.lock().unwrap().len(), 1, "a second sign-in page was opened");
    flow.cancel(&handle, &*rec);
    run.join().unwrap().unwrap();
    wait_for("the listener to close", 2, || !listening());

    // (e) refusals: a mismatched state is turned away and the wait goes on; "no" in the browser ends it in plain words;
    // a refused code is told plainly; every real error text the engine gave is kept for the plain-words table.
    rec.pages.lock().unwrap().clear();
    let run = sign_in();
    let url = page(1);
    assert_eq!(http_get(1455, "/auth/callback?code=fakegood&state=not-the-state"), 500, "a mismatched state must be refused");
    std::thread::sleep(Duration::from_millis(300));
    assert!(!run.is_finished(), "a mismatched state must not end the sign-in");
    assert_eq!(http_get(1455, &format!("/auth/callback?error=access_denied&state={}", state_of(&url))), 200);
    assert!(run.join().unwrap().is_err());
    let SignInEvent::Failed { message } = outcome(&rec) else { panic!("{:?}", outcome(&rec)) };
    assert!(message.contains("cancelled"), "{message}");
    real_errors.push(std::fs::read_to_string(data.join("host.log")).unwrap_or_default());
    rec.pages.lock().unwrap().clear();
    let run = sign_in();
    let url = page(1);
    assert_eq!(approve(&url, "badcode"), 200);
    assert!(run.join().unwrap().is_err());
    let SignInEvent::Failed { message } = outcome(&rec) else { panic!("{:?}", outcome(&rec)) };
    assert!(message.contains("could not be finished"), "{message}");
    real_errors.push(std::fs::read_to_string(data.join("host.log")).unwrap_or_default());
    wait_for("the listener to close after a refusal", 2, || !listening());
    eprintln!("REAL ERRORS (app log):\n{}", real_errors.last().unwrap());
    assert!(plain_error("x").contains("Try again"));

    // (d1) the usual return port is taken by something else: the engine moves to its second registered port by itself and the
    // sign-in still completes with one approval.
    let taken = |ports: &[&str]| -> Vec<TcpListener> { ports.iter().filter_map(|a| TcpListener::bind(a).ok()).collect() };
    let busy = taken(&["127.0.0.1:1455", "[::1]:1455"]);
    assert!(!busy.is_empty(), "could not occupy the port");
    rec.pages.lock().unwrap().clear();
    let run = sign_in();
    let url = page(1);
    let redirect = url::Url::parse(&url).unwrap().query_pairs().find(|(k, _)| k == "redirect_uri").unwrap().1.into_owned();
    assert!(redirect.contains(":1457/"), "the engine did not move to its second registered port: {redirect}");
    assert_eq!(http_get(1457, &format!("/auth/callback?code=fakegood&state={}", state_of(&url))), 200);
    run.join().unwrap().unwrap();
    assert!(matches!(outcome(&rec), SignInEvent::Connected { ref path, .. } if path == "loopback"), "{:?}", outcome(&rec));
    drop(busy);
    handle.logout_all("openai-codex").unwrap();

    // (d2) both ports are taken: the device sign-in takes over by itself, in plain words, with the code to type.
    let busy = taken(&["127.0.0.1:1455", "[::1]:1455", "127.0.0.1:1457", "[::1]:1457"]);
    assert!(busy.len() >= 2, "could not occupy the ports");
    rec.pages.lock().unwrap().clear();
    rec.events.lock().unwrap().clear();
    let run = sign_in();
    wait_for("the device page", 30, || !rec.pages.lock().unwrap().is_empty());
    assert!(rec.pages.lock().unwrap()[0].contains("device"), "{:?}", rec.pages.lock().unwrap());
    run.join().unwrap().unwrap();
    let SignInEvent::Connected { path, .. } = outcome(&rec) else { panic!("{:?}", outcome(&rec)) };
    assert_eq!(path, "device");
    assert!(rec.events.lock().unwrap().iter().any(|e| matches!(e, SignInEvent::Waiting { device: true, instructions: Some(i), .. } if i.contains("ABCD-1234"))), "the code to type was never shown: {:?}", rec.events.lock().unwrap());
    drop(busy);
    wait_for("nothing is left listening", 2, || !listening());

    stop.store(true, Ordering::SeqCst);
    pump.join().unwrap();
    drop(handle);
    assert!(lios_testkit::shut_down_cleanly_report!(process.shutdown(Duration::from_secs(15))));
    let _ = std::fs::remove_dir_all(root);
}
