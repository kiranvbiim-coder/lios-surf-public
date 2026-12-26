//! A provider that signs in with a KEY, on the REAL pinned engine: the engine asks for the key with its own question, the app turns that into a
//! "secret box" request (never a browser step), passes what the person typed straight to the engine, and the key appears in no event the
//! window gets and in no file the app writes. Needs the staged engine; LIOS_SKIP_REAL_ENGINE=1 skips knowingly.

use std::{
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

use lios_engine::{
    EndpointConfig, EngineProcess, LaunchConfig, ModelRef, Profile, Secret, host_target,
    signin::{Flow, Host, SignInEvent},
};

const CANARY: &str = "AIzaSyCANARY-never-shown-0123456789";

#[derive(Default)]
struct Rec {
    events: Mutex<Vec<SignInEvent>>,
    dir: PathBuf,
}

impl Host for Rec {
    fn emit(&self, event: SignInEvent) {
        self.events.lock().unwrap().push(event);
    }
    fn open_page(&self, _url: &str) {}
    fn bring_to_front(&self) {}
    fn poke(&self, _url: &str) {}
    fn data_dir(&self) -> PathBuf {
        self.dir.clone()
    }
    fn model_chosen(&self) {}
    fn sleep(&self, d: Duration) {
        std::thread::sleep(d);
    }
    fn now_ms(&self) -> u64 {
        0
    }
}

#[test]
fn a_key_provider_asks_for_its_key_in_a_secret_box_and_the_key_is_never_shown_or_kept_by_the_app() {
    lios_testkit::isolate_home();
    let binary = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.engine").join(host_target()).join(if cfg!(windows) { "omp.exe" } else { "omp" });
    if !binary.exists() {
        assert!(std::env::var_os("LIOS_SKIP_REAL_ENGINE").is_some(), "no staged engine at {}", binary.display());
        return;
    }
    let root = std::env::temp_dir().join(format!("lios-signin-key-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).unwrap();
    let profile = Profile::create(&root.join("profile")).unwrap();
    profile
        .write_endpoint(&EndpointConfig { provider: "lios-signin".into(), model_id: "choose-a-model".into(), model_name: "No model chosen yet".into(), base_url: "http://127.0.0.1:9/v1".into(), context_window: 8000, max_tokens: 100 })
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
    let rec = Arc::new(Rec { dir: data.clone(), ..Default::default() });
    let flow = Arc::new(Flow::default());
    let window_saw = Arc::new(Mutex::new(Vec::<String>::new()));
    let stop = Arc::new(AtomicBool::new(false));
    let pump = {
        let (flow, rec, seen, stop) = (flow.clone(), rec.clone(), window_saw.clone(), stop.clone());
        std::thread::spawn(move || {
            while !stop.load(Ordering::SeqCst) {
                if let Ok(event) = events.recv_timeout(Duration::from_millis(100)) {
                    if !flow.observe(&event, &*rec) {
                        seen.lock().unwrap().push(format!("{event:?}"));
                    }
                }
            }
        })
    };
    let run = {
        let (flow, rec, handle) = (flow.clone(), rec.clone(), handle.clone());
        std::thread::spawn(move || flow.run(&handle, &*rec, "google"))
    };
    let end = Instant::now() + Duration::from_secs(30);
    let title = loop {
        let found = rec.events.lock().unwrap().iter().find_map(|e| if let SignInEvent::Waiting { key_title: Some(t), show_paste: true, device: false, .. } = e { Some(t.clone()) } else { None });
        if let Some(t) = found {
            break t;
        }
        assert!(Instant::now() < end, "the key question never reached the window: {:?}", rec.events.lock().unwrap());
        std::thread::sleep(Duration::from_millis(100));
    };
    assert!(title.to_lowercase().contains("key"), "{title}");
    flow.paste(&handle, CANARY).unwrap();
    let outcome = run.join().unwrap();
    eprintln!("outcome {outcome:?}");
    assert!(handle.login_providers().unwrap().iter().any(|p| p.id == "google" && p.authenticated), "the engine took the key");
    stop.store(true, Ordering::SeqCst);
    pump.join().unwrap();
    for e in rec.events.lock().unwrap().iter() {
        assert!(!format!("{e:?}").contains("CANARY"), "the key is in a sign-in event: {e:?}");
    }
    for s in window_saw.lock().unwrap().iter() {
        assert!(!s.contains("CANARY"), "the key reached the window: {s}");
    }
    for file in std::fs::read_dir(&data).unwrap().flatten() {
        assert!(!std::fs::read_to_string(file.path()).unwrap_or_default().contains("CANARY"), "{} holds the key", file.file_name().to_string_lossy());
    }
    let _ = process.shutdown(Duration::from_secs(15));
    let _ = std::fs::remove_dir_all(&root);
}
