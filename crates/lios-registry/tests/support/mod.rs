//! A tiny HTTP server for the registry tests: serves bytes, honours `Range`, can cut a connection part-way, redirect, or
//! go slowly, and records what it was asked. No network is involved.
#![allow(dead_code)]

use std::{
    collections::HashMap,
    io::{Read, Write},
    net::{Shutdown, TcpListener, TcpStream},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    thread,
    time::Duration,
};

use ed25519_dalek::SigningKey;
use lios_engine::signing::{TrustStore, TrustedKey, hex};
use lios_registry::{Artifact, Index, LicenceInfo, Reaches, SuiteEntry, publish::sign_index};
use sha2::{Digest, Sha256};

pub struct Route {
    pub body: Vec<u8>,
    pub honour_range: bool,
    /// Connections cut part-way: the first N requests get only `cut_after` bytes of the body, then the socket closes.
    pub cuts_left: AtomicUsize,
    pub cut_after: usize,
    pub redirect: Option<String>,
    pub chunk_delay_ms: u64,
    pub status: u16,
}

impl Route {
    pub fn bytes(body: Vec<u8>) -> Route {
        Route { body, honour_range: true, cuts_left: AtomicUsize::new(0), cut_after: 0, redirect: None, chunk_delay_ms: 0, status: 200 }
    }
    pub fn cut_once_after(mut self, bytes: usize) -> Route {
        self.cuts_left = AtomicUsize::new(1);
        self.cut_after = bytes;
        self
    }
    pub fn redirect_to(to: &str) -> Route {
        Route { redirect: Some(to.to_owned()), ..Route::bytes(vec![]) }
    }
}

#[derive(Debug, Clone)]
pub struct Req {
    pub path: String,
    pub range: Option<String>,
}

pub struct Server {
    pub port: u16,
    pub log: Arc<Mutex<Vec<Req>>>,
    routes: Arc<Mutex<HashMap<String, Arc<Route>>>>,
    stop: Arc<AtomicBool>,
}

impl Server {
    pub fn start() -> Server {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let (log, routes, stop) = (Arc::new(Mutex::new(vec![])), Arc::new(Mutex::new(HashMap::new())), Arc::new(AtomicBool::new(false)));
        let (l, r, s) = (log.clone(), routes.clone(), stop.clone());
        thread::spawn(move || {
            for stream in listener.incoming() {
                if s.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(stream) = stream else { continue };
                let (l, r) = (l.clone(), r.clone());
                thread::spawn(move || handle(stream, &l, &r));
            }
        });
        Server { port, log, routes, stop }
    }

    pub fn base(&self) -> String {
        format!("http://127.0.0.1:{}/", self.port)
    }

    pub fn set(&self, path: &str, route: Route) {
        self.routes.lock().unwrap().insert(path.to_owned(), Arc::new(route));
    }

    pub fn requests_for(&self, path: &str) -> Vec<Req> {
        self.log.lock().unwrap().iter().filter(|r| r.path == path).cloned().collect()
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect(("127.0.0.1", self.port));
    }
}

fn handle(mut stream: TcpStream, log: &Mutex<Vec<Req>>, routes: &Mutex<HashMap<String, Arc<Route>>>) {
    let mut head = Vec::new();
    let mut byte = [0u8; 1];
    while !head.ends_with(b"\r\n\r\n") {
        match stream.read(&mut byte) {
            Ok(1) => head.push(byte[0]),
            _ => return,
        }
    }
    let text = String::from_utf8_lossy(&head).into_owned();
    let mut lines = text.lines();
    let path = lines.next().unwrap_or("").split(' ').nth(1).unwrap_or("/").to_owned();
    let range = lines.find_map(|l| l.to_ascii_lowercase().starts_with("range:").then(|| l[6..].trim().to_owned()));
    log.lock().unwrap().push(Req { path: path.clone(), range: range.clone() });
    let Some(route) = routes.lock().unwrap().get(&path).cloned() else {
        let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        return;
    };
    if let Some(to) = &route.redirect {
        let _ = stream.write_all(format!("HTTP/1.1 302 Found\r\nLocation: {to}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes());
        return;
    }
    if route.status != 200 {
        let _ = stream.write_all(format!("HTTP/1.1 {} Oops\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", route.status).as_bytes());
        return;
    }
    let total = route.body.len();
    let start = range
        .as_deref()
        .and_then(|r| r.strip_prefix("bytes="))
        .and_then(|r| r.strip_suffix('-'))
        .and_then(|n| n.parse::<usize>().ok())
        .filter(|_| route.honour_range)
        .unwrap_or(0);
    let header = if start > 0 {
        format!("HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {start}-{}/{total}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", total - 1, total - start)
    } else {
        format!("HTTP/1.1 200 OK\r\nContent-Length: {total}\r\nConnection: close\r\n\r\n")
    };
    if stream.write_all(header.as_bytes()).is_err() {
        return;
    }
    let cut = route.cuts_left.fetch_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1)).is_ok();
    let mut sent = 0usize;
    for chunk in route.body[start..].chunks(16 * 1024) {
        if cut && sent >= route.cut_after {
            let _ = stream.shutdown(Shutdown::Both);
            return;
        }
        let take = if cut { chunk.len().min(route.cut_after - sent) } else { chunk.len() };
        if stream.write_all(&chunk[..take]).is_err() {
            return;
        }
        sent += take;
        if route.chunk_delay_ms > 0 {
            thread::sleep(Duration::from_millis(route.chunk_delay_ms));
        }
    }
    if cut {
        let _ = stream.shutdown(Shutdown::Both);
    }
}

pub fn pseudo_random(len: usize) -> Vec<u8> {
    let mut x: u64 = 0x9E37_79B9_7F4A_7C15;
    (0..len)
        .map(|_| {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            (x >> 24) as u8
        })
        .collect()
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}

pub fn signing_key() -> SigningKey {
    SigningKey::from_bytes(&[9; 32])
}

pub fn trust() -> TrustStore {
    TrustStore::new(vec![TrustedKey { id: "test-key".into(), publisher: "Limuria".into(), public: signing_key().verifying_key().to_bytes() }])
}

pub const NOW: i64 = 1_800_000_000; // 2027-01-15

pub fn entry(id: &str, version: &str, art: Artifact) -> SuiteEntry {
    let mut platforms = std::collections::BTreeMap::new();
    platforms.insert(lios_registry::platform_key(), art);
    SuiteEntry {
        id: id.into(),
        name: format!("Suite {id}"),
        summary: "Does things.".into(),
        version: version.into(),
        min_app_version: "0.1.0".into(),
        licence: LicenceInfo { kind: "free".into(), product: None },
        reaches: Reaches { network: vec![], files: "none".into() },
        packs: vec![],
        platforms,
    }
}

pub fn index(serial: u64, suites: Vec<SuiteEntry>) -> Index {
    Index {
        schema: 1,
        serial,
        key_id: "test-key".into(),
        generated_at: lios_registry::format_timestamp(NOW),
        issued_at: lios_registry::format_timestamp(NOW),
        expires_at: lios_registry::format_timestamp(NOW + 30 * 86_400),
        suites,
    }
}

pub fn serve_index(server: &Server, index: &Index) {
    server.set("/index.json", Route::bytes(sign_index(index, &signing_key())));
}

pub fn artifact_for(path: &str, body: &[u8]) -> Artifact {
    Artifact { url: path.to_owned(), bytes: body.len() as u64, sha256: sha256_hex(body) }
}

pub fn temp(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("lios-registry-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

pub fn files_in(dir: &std::path::Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    names.sort();
    names
}
