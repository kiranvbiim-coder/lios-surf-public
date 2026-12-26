//! What the REAL pinned engine asks of the internet by itself: nothing. Its public model lists come only with the person's press; their own server is asked all the same.
//! One case in a file of its own: the address all its traffic goes through stands in this program's environment.

mod common;

use common::*;
use lios_engine::ModelRef;
use std::{io::{BufRead, BufReader, Write}, net::TcpListener, sync::{Arc, Mutex}, time::Duration};

#[test]
fn nothing_is_asked_of_the_internet_until_the_person_looks_for_models() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let at = listener.local_addr().unwrap();
    let asked: Arc<Mutex<Vec<String>>> = Arc::default();
    std::thread::spawn({
        let asked = Arc::clone(&asked);
        move || for stream in listener.incoming().flatten() {
            let asked = Arc::clone(&asked);
            std::thread::spawn(move || {
                let mut line = String::new();
                let _ = BufReader::new(&stream).read_line(&mut line);
                asked.lock().unwrap().push(line.trim().to_owned());
                let _ = (&stream).write_all(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            });
        }
    });
    for name in ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"] {
        // SAFETY: the only test of this program, before anything else runs in it.
        unsafe { std::env::set_var(name, format!("http://{at}")) };
    }
    // SAFETY: as above.
    unsafe { std::env::set_var("NO_PROXY", "127.0.0.1,localhost") };
    // Signed in to one of the engine's own cloud services, too: its list is not one of the person's own servers.
    // SAFETY: as above.
    unsafe { std::env::set_var("VENICE_API_KEY", "synthetic-not-a-secret") };
    let Some(w) = world("asks-outside", true, |profile, _, _| {
        // A server of the person's own with models it tells itself.
        let models = profile.root().join("config/agent/models.yml");
        let text = std::fs::read_to_string(&models).unwrap();
        std::fs::write(&models, format!("{}\n  mine:\n    baseUrl: http://{at}\n    api: openai-completions\n    auth: none\n    discovery:\n      type: ollama\n", text.trim_end())).unwrap();
    }) else { return };
    let outside = || asked.lock().unwrap().iter().filter(|l| l.starts_with("CONNECT ") || l.contains("http://")).cloned().collect::<Vec<_>>();
    w.process.handle().open_session(&w.profile.sessions_dir(), Some(&ModelRef { provider: "fixture".into(), id: "lios-fixture".into() }), None).unwrap();
    w.run("Please say hello", approve);
    std::thread::sleep(Duration::from_secs(8));
    assert_eq!(outside(), Vec::<String>::new());
    assert!(asked.lock().unwrap().iter().any(|l| l.starts_with("GET /api/") || l.starts_with("GET /v1/")), "their own server is asked: {:?}", asked.lock().unwrap());

    let _ = lios_engine::asks_outside::look_for_models(&lios_engine::ConfigStore::new(engine().unwrap(), w.profile.clone())); // every service answers 502 here
    assert!(outside().iter().any(|l| l.contains("catalog.stencil.so")), "{:?}", outside());
    w.finish();
}
