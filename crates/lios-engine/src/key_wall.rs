//! The key of a person's own endpoint never enters the engine.
//!
//! What runs inside the engine (the code tool, tool servers, extensions) can read everything the engine was started with. So the engine gets an address on
//! this computer and a word that is good for one run; this forwarder takes the request, puts the real key on and sends it to the ONE address the key belongs
//! to. With the word somebody can ask the model while that chat is open, no more: not learn the key, not send it elsewhere, not use it afterwards.
//!
//! The answer goes through piece by piece as it arrives, so streaming, errors, `Retry-After` and limits are the endpoint's own. When the engine hangs up
//! (Stop), the endpoint's connection is cut at once.

use std::{
    collections::HashMap,
    ffi::OsString,
    fmt::Write as _,
    io::{self, BufRead, Read, Write},
    net::{Ipv4Addr, Shutdown, TcpListener, TcpStream, ToSocketAddrs},
    sync::{
        Arc, LazyLock, Mutex, MutexGuard, OnceLock, PoisonError, Weak,
        atomic::{AtomicUsize, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};

use rand_core::RngCore;
use rustls::pki_types::{CertificateDer, ServerName, pem::PemObject};
use url::Url;

use crate::profile::{API_KEY_VARIABLE, Secret};

/// What the engine asks a model server for. Anything else is refused: an address of the same server that repeats what it was sent would give the key away.
const ALLOWED: [&str; 5] = ["chat/completions", "completions", "responses", "embeddings", "models"];
const HEAD_LIMIT: usize = 64 * 1024;
const BODY_LIMIT: usize = 256 * 1024 * 1024;
const AT_ONCE: usize = 64;
/// Connections that have not shown a word yet: any program on this computer can make them, so they have a place and a time of their own.
const AT_THE_DOOR: usize = 128;
const TO_SHOW_A_WORD: Duration = Duration::from_secs(10);
const CONNECT: Duration = Duration::from_secs(30);
/// A connection made ahead is used within this time, or not at all: servers close what is idle.
const SPARE_FOR: Duration = Duration::from_secs(15);
const REDIRECTS: usize = 5;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Where a key belongs, and the key.
struct Target {
    to: Url,
    key: Secret,
    spare: Mutex<Option<(Upstream, Instant)>>,
}

/// What a word opens, and what is under way with it.
struct Opens {
    target: Arc<Target>,
    running: Vec<Weak<Cut>>,
}

struct Wall {
    port: u16,
    passes: Mutex<HashMap<String, Opens>>,
    door: AtomicUsize,
    busy: AtomicUsize,
}

/// One for the whole app: the engine's file of models is shared by all chats, so the address in it has to be the same for all of them.
fn wall() -> io::Result<&'static Arc<Wall>> {
    static WALL: OnceLock<Arc<Wall>> = OnceLock::new();
    static STARTING: Mutex<()> = Mutex::new(());
    if let Some(wall) = WALL.get() {
        return Ok(wall);
    }
    let _one = lock(&STARTING);
    if let Some(wall) = WALL.get() {
        return Ok(wall);
    }
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let wall = Arc::new(Wall { port: listener.local_addr()?.port(), passes: Mutex::default(), door: AtomicUsize::new(0), busy: AtomicUsize::new(0) });
    let own = Arc::clone(&wall);
    thread::Builder::new().name("key-wall".into()).spawn(move || {
        for client in listener.incoming() {
            // A failed accept (out of file handles) passes; asking again at once would only burn the processor.
            let Ok(client) = client else {
                thread::sleep(Duration::from_millis(50));
                continue;
            };
            let wall = Arc::clone(&own);
            // Not started (out of threads): the connection closes, and the engine tries again as for any lost connection.
            drop(thread::Builder::new().name("key-wall-request".into()).spawn(move || {
                let shown = Place::take(&wall.door, AT_THE_DOOR).and_then(|_door| at_the_door(&wall, &client));
                let Some((target, cut, head)) = shown else { return };
                match Place::take(&wall.busy, AT_ONCE) {
                    Some(_place) => serve(&target, client, head, &cut),
                    None => refuse(&client, 503, "Too many requests at once."),
                }
            }));
        }
    })?;
    Ok(WALL.get_or_init(|| wall))
}

/// One of a limited number of places, given back when dropped.
struct Place<'a>(&'a AtomicUsize);

impl<'a> Place<'a> {
    fn take(count: &'a AtomicUsize, most: usize) -> Option<Self> {
        let place = Self(count);
        (count.fetch_add(1, Ordering::SeqCst) < most).then_some(place)
    }
}

impl Drop for Place<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

/// Reads with one end for all of it together: a byte now and then does not keep a place.
struct Until<'a>(&'a TcpStream, Instant);

impl Read for Until<'_> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let left = self.1.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(io::ErrorKind::TimedOut.into());
        }
        self.0.set_read_timeout(Some(left))?;
        self.0.read(buf)
    }
}

fn target_url(base: &str) -> io::Result<Url> {
    let url = Url::parse(base).map_err(|_| io::Error::other("the address of your own endpoint cannot be read"))?;
    let here = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if url.scheme() == "https" && url.host_str().is_some() || url.scheme() == "http" && here { Ok(url) } else { Err(io::Error::other("your own endpoint must be https, or on this computer")) }
}

fn base_path(url: &Url) -> &str {
    url.path().trim_end_matches('/')
}

/// The address the engine is told instead of `base`.
pub fn address(base: &str) -> io::Result<String> {
    let url = target_url(base)?;
    Ok(format!("http://127.0.0.1:{}{}", wall()?.port, base_path(&url)))
}

/// Held as long as the engine it was made for lives. Dropped, its word opens nothing any more, and what is under way with it is cut.
pub(crate) struct Pass(String);

impl Drop for Pass {
    fn drop(&mut self) {
        if let Ok(wall) = wall() {
            let ended = lock(&wall.passes).remove(&self.0);
            for cut in ended.into_iter().flat_map(|o| o.running).filter_map(|c| c.upgrade()) {
                cut.now();
            }
        }
    }
}

/// Puts into an engine's environment what it is to use as its key: a fresh word when the key belongs to an endpoint, the text itself when it is no secret (the
/// stand-in before a model is chosen).
pub(crate) fn hand_over(key: Option<&Secret>, environment: &mut Vec<(OsString, OsString)>) -> io::Result<Option<Pass>> {
    let Some(key) = key else { return Ok(None) };
    let Some(to) = key.belongs_to() else {
        environment.push((API_KEY_VARIABLE.into(), key.expose().into()));
        return Ok(None);
    };
    let to = target_url(to)?;
    let mut bytes = [0u8; 32];
    rand_core::OsRng.fill_bytes(&mut bytes);
    let mut word = String::from("lios-run-");
    for b in bytes {
        let _ = write!(word, "{b:02x}"); // ignored: writing into a String cannot fail
    }
    lock(&wall()?.passes).insert(word.clone(), Opens { target: Arc::new(Target { to, key: key.clone(), spare: Mutex::default() }), running: Vec::new() });
    environment.push((API_KEY_VARIABLE.into(), word.clone().into()));
    around_the_proxy(environment);
    Ok(Some(Pass(word)))
}

/// With a proxy set the engine would ask the proxy for the address on this computer.
fn around_the_proxy(environment: &mut Vec<(OsString, OsString)>) {
    let is = |name: &OsString, words: &[&str]| words.iter().any(|w| name.eq_ignore_ascii_case(w));
    if !environment.iter().any(|(n, v)| is(n, &["HTTP_PROXY", "ALL_PROXY"]) && !v.is_empty()) {
        return;
    }
    let mut found = false;
    for (_, value) in environment.iter_mut().filter(|(n, _)| is(n, &["NO_PROXY"])) {
        found = true;
        if !value.is_empty() {
            value.push(",");
        }
        value.push("127.0.0.1");
    }
    if !found {
        environment.push(("NO_PROXY".into(), "127.0.0.1".into()));
        #[cfg(unix)] // on Windows the two are one name
        environment.push(("no_proxy".into(), "127.0.0.1".into()));
    }
}

// ---- one request ----

struct Head {
    first: String,
    headers: Vec<(String, String)>,
    /// What was read past the head.
    rest: Vec<u8>,
}

impl Head {
    fn get(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }
}

/// `None`: the other side closed before it said anything.
fn read_head(from: &mut impl Read, mut data: Vec<u8>) -> io::Result<Option<Head>> {
    let bad = || io::Error::new(io::ErrorKind::InvalidData, "not an HTTP message");
    let mut chunk = [0u8; 8192];
    let end = loop {
        if let Some(at) = data.windows(4).position(|w| w == b"\r\n\r\n") {
            break at;
        }
        if data.len() > HEAD_LIMIT {
            return Err(bad());
        }
        match from.read(&mut chunk)? {
            0 if data.is_empty() => return Ok(None),
            0 => return Err(io::ErrorKind::UnexpectedEof.into()),
            n => data.extend_from_slice(&chunk[..n]),
        }
    };
    let rest = data.split_off(end + 4);
    // Header values may hold any byte; what is not text is passed on as Latin-1 and written back so.
    let text: String = data[..end].iter().map(|&b| b as char).collect();
    let mut lines = text.split("\r\n");
    let first = lines.next().ok_or_else(bad)?.to_owned();
    let mut headers = Vec::new();
    for line in lines {
        let (name, value) = line.split_once(':').ok_or_else(bad)?;
        if name.is_empty() || name.contains(|c: char| c.is_whitespace() || c.is_control()) || value.contains(['\r', '\n', '\0']) {
            return Err(bad());
        }
        headers.push((name.to_owned(), value.trim().to_owned()));
    }
    Ok(Some(Head { first, headers, rest }))
}

fn bytes_of(latin1: &str) -> Vec<u8> {
    latin1.chars().map(|c| c as u8).collect()
}

fn read_body(client: &mut TcpStream, head: &mut Head) -> io::Result<Vec<u8>> {
    let bad = |why| io::Error::new(io::ErrorKind::InvalidData, why);
    let mut body = std::mem::take(&mut head.rest);
    if head.get("transfer-encoding").is_some() {
        if head.get("content-length").is_some() {
            return Err(bad("two lengths"));
        }
        let mut raw = io::Cursor::new(body).chain(client);
        let mut out = Vec::new();
        loop {
            let mut line = Vec::new();
            let mut byte = [0u8];
            while !line.ends_with(b"\r\n") {
                raw.read_exact(&mut byte)?;
                line.push(byte[0]);
                if line.len() > 1024 {
                    return Err(bad("a chunk without a length"));
                }
            }
            let size = std::str::from_utf8(&line).ok().and_then(|l| usize::from_str_radix(l.split(';').next()?.trim(), 16).ok()).ok_or_else(|| bad("a chunk without a length"))?;
            if size > BODY_LIMIT || out.len() + size > BODY_LIMIT {
                return Err(bad("too large"));
            }
            let at = out.len();
            out.resize(at + size, 0);
            raw.read_exact(&mut out[at..])?;
            let mut end = [0u8; 2];
            raw.read_exact(&mut end)?;
            if &end != b"\r\n" {
                return Err(bad("a chunk of another length"));
            }
            if size == 0 {
                return Ok(out);
            }
        }
    }
    let length: usize = head.get("content-length").map_or(Ok(0), str::parse).map_err(|_| bad("no length"))?;
    if length > BODY_LIMIT {
        return Err(bad("too large"));
    }
    body.truncate(length);
    let have = body.len();
    body.resize(length, 0);
    client.read_exact(&mut body[have..])?;
    Ok(body)
}

fn refuse(mut client: &TcpStream, status: u16, message: &str) {
    let body = serde_json::json!({ "error": { "message": message, "type": "own_endpoint", "code": status } }).to_string();
    let text = format!("HTTP/1.1 {status} Refused\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
    // Whoever asked has gone when this fails: nobody is left to tell.
    let _ = client.write_all(text.as_bytes()).and_then(|()| client.shutdown(Shutdown::Write)); // ignored: whoever asked has gone
}

fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0, |d, (x, y)| d | (x ^ y)) == 0
}

/// Whoever shows a word of a running chat, and what he said so far. Everybody else is sent away here.
fn at_the_door(wall: &Wall, client: &TcpStream) -> Option<(Arc<Target>, Arc<Cut>, Head)> {
    let head = read_head(&mut Until(client, Instant::now() + TO_SHOW_A_WORD), Vec::new()).ok()??;
    // A page in a browser that points a name of its own at this computer still says its own name here.
    if head.get("host") != Some(format!("127.0.0.1:{}", wall.port).as_str()) {
        refuse(client, 403, "This address belongs to the app.");
        return None;
    }
    let given = head.get("authorization").and_then(|v| v.strip_prefix("Bearer ")).unwrap_or_default().to_owned();
    // Noted under the same lock in which the word was found: a chat that ends now finds this request.
    let found = lock(&wall.passes).iter_mut().find(|(word, _)| same(word.as_bytes(), given.as_bytes())).map(|(_, opens)| {
        let cut = Arc::new(Cut::default());
        opens.running.retain(|c| c.strong_count() > 0);
        opens.running.push(Arc::downgrade(&cut));
        (Arc::clone(&opens.target), cut)
    });
    if found.is_none() {
        refuse(client, 401, "This chat has ended.");
    }
    found.map(|(target, cut)| (target, cut, head))
}

fn serve(target: &Arc<Target>, mut client: TcpStream, mut head: Head, cut: &Arc<Cut>) {
    let _ = client.set_nodelay(true); // ignored: not set: slower, still right
    let _ = client.set_read_timeout(Some(Duration::from_secs(60))); // ignored: not set: a program that stops in the middle keeps its place
    let mut words = head.first.split(' ');
    let (Some(method), Some(path)) = (words.next().map(str::to_owned), words.next().map(str::to_owned)) else { return };
    let (plain, query) = path.split_once('?').map_or((path.as_str(), None), |(p, q)| (p, Some(q)));
    let asked = plain.strip_prefix(base_path(&target.to)).and_then(|p| p.strip_prefix('/')).filter(|p| ALLOWED.contains(p));
    let (Some(asked), "GET" | "POST") = (asked, method.as_str()) else {
        return refuse(&client, 404, "Your own endpoint is asked for models and answers only.");
    };
    let body = match read_body(&mut client, &mut head) {
        Ok(body) => body,
        Err(e) if e.kind() == io::ErrorKind::InvalidData => return refuse(&client, 400, "The request could not be read."),
        Err(_) => return, // it hung up
    };
    let mut url = target.to.clone();
    url.set_path(&format!("{}/{asked}", base_path(&target.to)));
    url.set_query(query);
    let _ = client.set_read_timeout(None); // ignored: not set: a silent minute would look like Stop
    let Ok(mut watched) = client.try_clone() else { return };
    let watcher = {
        let cut = Arc::clone(cut);
        // Not started: Stop is noticed at the next piece of the answer instead of at once.
        thread::Builder::new().name("key-wall-watch".into()).spawn(move || {
            // One request for one connection: what comes behind it is thrown away, and the end of it is Stop.
            while matches!(watched.read(&mut [0u8; 512]), Ok(1..)) {}
            cut.now();
        })
    };
    if let Err(why) = forward(target, &method, url, &head, &body, &mut client, cut)
        && !cut.done()
    {
        refuse(&client, 502, &format!("Your own endpoint ({}) could not be reached: {why}.", target.to.host_str().unwrap_or_default()));
    }
    cut.now();
    // Ends the watcher too. Fails when the other side is gone already.
    let _ = client.shutdown(Shutdown::Both); // ignored: the other side is gone already
    drop(watcher);
}

/// The endpoint's connection, to be cut from another thread.
#[derive(Default)]
struct Cut(Mutex<(bool, Option<TcpStream>)>);

impl Cut {
    fn now(&self) {
        let mut held = lock(&self.0);
        held.0 = true;
        if let Some(s) = held.1.take() {
            let _ = s.shutdown(Shutdown::Both); // ignored: closed already
        }
    }
    fn done(&self) -> bool {
        lock(&self.0).0
    }
    /// `false`: it was cut before this connection was there.
    fn watch(&self, s: &TcpStream) -> io::Result<bool> {
        let s = s.try_clone()?;
        let mut held = lock(&self.0);
        if held.0 {
            let _ = s.shutdown(Shutdown::Both); // ignored: closed already
            return Ok(false);
        }
        held.1 = Some(s);
        Ok(true)
    }
}

/// `Err` only while nothing was written to the client yet.
fn forward(target: &Arc<Target>, method: &str, mut url: Url, head: &Head, body: &[u8], client: &mut TcpStream, cut: &Cut) -> Result<(), String> {
    let mut left = REDIRECTS;
    loop {
        let request = request_text(method, &url, head, body, &target.key);
        let spare = lock(&target.spare).take().filter(|(_, since)| since.elapsed() < SPARE_FOR).map(|(up, _)| up);
        let ahead = spare.is_some();
        let mut up = match spare {
            Some(up) => up,
            None => Upstream::connect(&url)?,
        };
        let mut answer = ask(&mut up, &request, body, cut);
        // The server had closed the connection made ahead: it never saw the request.
        if ahead && !cut.done() && matches!(answer, Ok(None)) {
            up = Upstream::connect(&url)?;
            answer = ask(&mut up, &request, body, cut);
        }
        if cut.done() {
            return Ok(());
        }
        let answer = answer.map_err(|e| plain(&e))?.ok_or("it closed the connection without an answer")?;
        let status: u16 = answer.first.split(' ').nth(1).and_then(|s| s.parse().ok()).ok_or("it did not answer in HTTP")?;
        // Moved within the same server: followed, as the engine did. To any other place the key does not go; the engine sees the answer as it is.
        if matches!(status, 307 | 308)
            && left > 0
            && let Some(to) = answer.get("location").and_then(|l| url.join(l).ok())
            && to.origin() == target.to.origin()
            && ALLOWED.iter().any(|a| to.path().trim_end_matches('/').ends_with(&format!("/{a}")))
        {
            left -= 1;
            url = to;
            continue;
        }
        {
            // The next step of the chat then does not wait for a new secure connection.
            let target = Arc::clone(target);
            if url.scheme() == "https" {
                // Not started, or not connected: the next request connects by itself.
                drop(thread::Builder::new().name("key-wall-ahead".into()).spawn(move || {
                    if let Ok(up) = Upstream::connect(&target.to) {
                        *lock(&target.spare) = Some((up, Instant::now()));
                    }
                }));
            }
        }
        relay(answer, up, client, &target.key);
        return Ok(());
    }
}

fn request_text(method: &str, url: &Url, head: &Head, body: &[u8], key: &Secret) -> Vec<u8> {
    let host = url.port().map_or_else(|| url.host_str().unwrap_or_default().to_owned(), |p| format!("{}:{p}", url.host_str().unwrap_or_default()));
    let query = url.query().map(|q| format!("?{q}")).unwrap_or_default();
    let mut text = format!("{method} {}{query} HTTP/1.1\r\nHost: {host}\r\nAuthorization: Bearer {}\r\nAccept-Encoding: identity\r\nConnection: close\r\n", url.path(), key.expose()).into_bytes();
    if method != "GET" || !body.is_empty() {
        text.extend(format!("Content-Length: {}\r\n", body.len()).into_bytes());
    }
    // Some servers take the way or the kind of a request from these instead: past what is allowed here, with the real key on.
    const LEADS_ELSEWHERE: [&str; 6] = ["proxy-", "x-http-method", "x-method-override", "x-original-", "x-rewrite-", "x-forwarded-"];
    const OURS: [&str; 12] = ["host", "authorization", "accept-encoding", "connection", "content-length", "transfer-encoding", "keep-alive", "te", "trailer", "upgrade", "expect", "cookie"];
    for (name, value) in &head.headers {
        let small = name.to_ascii_lowercase();
        if !OURS.contains(&small.as_str()) && !LEADS_ELSEWHERE.iter().any(|l| small.starts_with(l)) {
            text.extend(bytes_of(&format!("{name}: {value}\r\n")));
        }
    }
    text.extend(b"\r\n");
    text
}

fn ask(up: &mut Upstream, request: &[u8], body: &[u8], cut: &Cut) -> io::Result<Option<Head>> {
    if !cut.watch(up.socket())? {
        return Ok(None);
    }
    // A server that has closed says so at the reading.
    let sent = up.write_all(request).and_then(|()| up.write_all(body)).and_then(|()| up.flush());
    let mut data = Vec::new();
    loop {
        match read_head(up, data) {
            Ok(Some(head)) if head.first.split(' ').nth(1).is_some_and(|s| s.starts_with('1')) => data = head.rest,
            Ok(None) | Err(_) if sent.is_err() => return Ok(None),
            Err(e) if matches!(e.kind(), io::ErrorKind::ConnectionReset | io::ErrorKind::BrokenPipe) => return Ok(None),
            other => return other,
        }
    }
}

fn relay(answer: Head, mut up: Upstream, client: &mut TcpStream, key: &Secret) {
    let mut scrub = Scrub::new(key);
    let mut text = format!("{}\r\n", answer.first);
    for (name, value) in &answer.headers {
        if !["connection", "keep-alive", "proxy-connection"].iter().any(|o| name.eq_ignore_ascii_case(o)) {
            let _ = write!(text, "{name}: {value}\r\n"); // ignored: writing into a String cannot fail
        }
    }
    text.push_str("Connection: close\r\n\r\n");
    let mut out = scrub.clean(&bytes_of(&text));
    out.append(&mut scrub.held);
    if answer.get("transfer-encoding").is_some_and(|t| t.to_ascii_lowercase().contains("chunked")) {
        if client.write_all(&out).is_ok() {
            relay_chunks(answer.rest, up, client, &mut scrub);
        }
        return;
    }
    out.extend(scrub.clean(&answer.rest));
    let mut chunk = vec![0u8; 16 * 1024];
    loop {
        if client.write_all(&out).is_err() {
            return; // it hung up
        }
        match up.read(&mut chunk) {
            Ok(n) if n > 0 => out = scrub.clean(&chunk[..n]),
            // The end, or the connection broke: the engine sees by the length that something is missing, as without us.
            _ => break,
        }
    }
    let _ = client.write_all(&scrub.held); // ignored: it hung up
}

/// The same for an answer in chunks. They are taken apart and made anew: a key that lies across the border of two would pass otherwise.
fn relay_chunks(rest: Vec<u8>, up: Upstream, client: &mut TcpStream, scrub: &mut Scrub) {
    let mut from = io::BufReader::with_capacity(16 * 1024, io::Cursor::new(rest).chain(up));
    let mut say = |piece: &[u8]| -> io::Result<()> {
        if piece.is_empty() {
            return Ok(());
        }
        let mut one = format!("{:x}\r\n", piece.len()).into_bytes();
        one.extend_from_slice(piece);
        one.extend_from_slice(b"\r\n");
        client.write_all(&one)
    };
    let mut all = || -> io::Result<()> {
        loop {
            let mut line = Vec::new();
            from.by_ref().take(1024).read_until(b'\n', &mut line)?;
            let size = std::str::from_utf8(&line).ok().and_then(|l| u64::from_str_radix(l.split(';').next()?.trim(), 16).ok()).ok_or(io::ErrorKind::InvalidData)?;
            if size == 0 {
                say(&std::mem::take(&mut scrub.held))?;
                return Ok(());
            }
            let mut left = size;
            while left > 0 {
                let have = from.fill_buf()?;
                if have.is_empty() {
                    return Err(io::ErrorKind::UnexpectedEof.into());
                }
                let n = have.len().min(usize::try_from(left).unwrap_or(usize::MAX));
                say(&scrub.clean(&have[..n]))?;
                from.consume(n);
                left -= n as u64;
            }
            from.read_exact(&mut [0u8; 2])?;
        }
    };
    // Broken off: without the last chunk the engine sees that something is missing, as without us.
    if all().is_ok() {
        let _ = client.write_all(b"0\r\n\r\n"); // ignored: it hung up
    }
}

/// An endpoint that repeats the key in what it says (some do in "wrong key" errors) would hand it to the engine. Stars of the same length, so that every length
/// that was announced stays true.
struct Scrub {
    key: Vec<u8>,
    held: Vec<u8>,
}

impl Scrub {
    /// A key of a few letters ("none", "ollama") is no secret, and its letters are in every answer.
    const SHORTEST: usize = 12;

    fn new(key: &Secret) -> Self {
        let key = key.expose().as_bytes();
        Self { key: if key.len() >= Self::SHORTEST { key.to_vec() } else { Vec::new() }, held: Vec::new() }
    }

    fn clean(&mut self, piece: &[u8]) -> Vec<u8> {
        if self.key.is_empty() {
            return piece.to_vec();
        }
        let mut all = std::mem::take(&mut self.held);
        all.extend_from_slice(piece);
        let n = self.key.len();
        let mut at = 0;
        while at + n <= all.len() {
            if all[at..at + n] == self.key[..] {
                all[at..at + n].fill(b'*');
                at += n;
            } else {
                at += 1;
            }
        }
        // The beginning of the key at the very end waits for the next piece.
        let keep = (1..n.min(all.len() + 1)).rev().find(|&k| all.ends_with(&self.key[..k])).unwrap_or(0);
        self.held = all.split_off(all.len() - keep);
        all
    }
}

// ---- the endpoint's side ----

enum Upstream {
    Plain(TcpStream),
    Secure(Box<rustls::StreamOwned<rustls::ClientConnection, TcpStream>>),
}

impl Upstream {
    fn socket(&self) -> &TcpStream {
        match self {
            Self::Plain(s) => s,
            Self::Secure(s) => &s.sock,
        }
    }

    fn connect(url: &Url) -> Result<Self, String> {
        let host = url.host_str().ok_or("its address has no name")?.to_owned();
        let port = url.port_or_known_default().ok_or("its address has no port")?;
        if url.scheme() == "http" {
            return dial(host.trim_matches(['[', ']']), port).map(Self::Plain);
        }
        let env = |names: [&str; 2]| names.into_iter().find_map(|n| std::env::var(n).ok().filter(|v| !v.is_empty()));
        let proxy = env(["https_proxy", "HTTPS_PROXY"]).filter(|_| !env(["no_proxy", "NO_PROXY"]).is_some_and(|n| not_through_proxy(&n, &host, port)));
        let mut socket = match proxy {
            Some(proxy) => through(&proxy, &host, port)?,
            None => dial(host.trim_matches(['[', ']']), port)?,
        };
        let name = ServerName::try_from(host.trim_matches(['[', ']']).to_owned()).map_err(|_| "its name cannot be used for a secure connection")?;
        let mut tls = rustls::ClientConnection::new(SECURE.clone()?, name).map_err(|e| e.to_string())?;
        let _ = socket.set_read_timeout(Some(CONNECT)); // ignored: not set: a dead server is noticed later
        while tls.is_handshaking() {
            tls.complete_io(&mut socket).map_err(|e| plain(&e))?;
        }
        let _ = socket.set_read_timeout(None); // ignored: it was set a moment ago
        Ok(Self::Secure(Box::new(rustls::StreamOwned::new(tls, socket))))
    }
}

impl Read for Upstream {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        match self {
            Self::Plain(s) => s.read(buf),
            // Many servers close without the closing word; HTTP's own lengths tell whether something is missing.
            Self::Secure(s) => s.read(buf).or_else(|e| if e.kind() == io::ErrorKind::UnexpectedEof { Ok(0) } else { Err(e) }),
        }
    }
}

impl Write for Upstream {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        match self {
            Self::Plain(s) => s.write(buf),
            Self::Secure(s) => s.write(buf),
        }
    }
    fn flush(&mut self) -> io::Result<()> {
        match self {
            Self::Plain(s) => s.flush(),
            Self::Secure(s) => s.flush(),
        }
    }
}

/// The certificates every browser trusts, and those the person added for programs like the engine (`NODE_EXTRA_CA_CERTS`).
static SECURE: LazyLock<Result<Arc<rustls::ClientConfig>, String>> = LazyLock::new(|| {
    let mut roots = rustls::RootCertStore { roots: webpki_roots::TLS_SERVER_ROOTS.to_vec() };
    if let Some(file) = std::env::var_os("NODE_EXTRA_CA_CERTS").filter(|f| !f.is_empty()) {
        match CertificateDer::pem_file_iter(&file) {
            Ok(certificates) => {
                roots.add_parsable_certificates(certificates.flatten());
            }
            Err(e) => eprintln!("NODE_EXTRA_CA_CERTS could not be read: {e}"),
        }
    }
    let config = rustls::ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .with_root_certificates(roots)
        .with_no_client_auth();
    Ok(Arc::new(config))
});

fn plain(e: &io::Error) -> String {
    if let Some(tls) = e.get_ref().and_then(|e| e.downcast_ref::<rustls::Error>()) {
        return match tls {
            rustls::Error::InvalidCertificate(_) => "its certificate is not trusted by this computer (a company's own can be added with NODE_EXTRA_CA_CERTS)".into(),
            _ => "no secure connection could be made".into(),
        };
    }
    match e.kind() {
        io::ErrorKind::ConnectionRefused => "nothing answers there".into(),
        io::ErrorKind::TimedOut | io::ErrorKind::WouldBlock => "it did not answer in time".into(),
        io::ErrorKind::InvalidData => "it did not answer in HTTP".into(),
        _ => "the connection broke".into(),
    }
}

/// All addresses of a name, each a moment after the one before: a network whose IPv6 leads nowhere then costs a moment instead of half a minute.
fn dial(host: &str, port: u16) -> Result<TcpStream, String> {
    const NOT_FOUND: &str = "its name was not found; is the internet on?";
    let all: Vec<_> = (host, port).to_socket_addrs().map_err(|_| NOT_FOUND.to_owned())?.collect();
    let (six, four): (Vec<_>, Vec<_>) = all.into_iter().partition(std::net::SocketAddr::is_ipv6);
    let longest = six.len().max(four.len());
    let turns = (0..longest).flat_map(|i| [six.get(i).copied(), four.get(i).copied()]).flatten();
    let (tell, told) = mpsc::channel();
    let mut waiting = 0;
    let mut why = NOT_FOUND.to_owned();
    let mut take = |answer: io::Result<TcpStream>| match answer {
        Ok(s) => {
            let _ = s.set_nodelay(true); // ignored: not set: slower, still right
            Some(s)
        }
        Err(e) => {
            why = plain(&e);
            None
        }
    };
    for one in turns {
        let tell = tell.clone();
        thread::Builder::new()
            .name("key-wall-dial".into())
            .spawn(move || {
                let _ = tell.send(TcpStream::connect_timeout(&one, CONNECT)); // ignored: another address was faster
            })
            .map_err(|e| plain(&e))?;
        waiting += 1;
        if let Ok(answer) = told.recv_timeout(Duration::from_millis(250)) {
            waiting -= 1;
            if let Some(s) = take(answer) {
                return Ok(s);
            }
        }
    }
    for _ in 0..waiting {
        if let Ok(answer) = told.recv()
            && let Some(s) = take(answer)
        {
            return Ok(s);
        }
    }
    Err(why)
}

fn not_through_proxy(list: &str, host: &str, port: u16) -> bool {
    list.split([',', ' ']).map(|e| e.trim().trim_start_matches("*.").trim_start_matches('.')).filter(|e| !e.is_empty()).any(|e| {
        let (name, only) = e.rsplit_once(':').filter(|(n, _)| !n.contains(':')).map_or((e, None), |(n, p)| (n, p.parse::<u16>().ok()));
        e == "*" || only.is_none_or(|p| p == port) && (host.eq_ignore_ascii_case(name) || host.to_ascii_lowercase().ends_with(&format!(".{}", name.to_ascii_lowercase())))
    })
}

fn through(proxy: &str, host: &str, port: u16) -> Result<TcpStream, String> {
    let url = Url::parse(proxy).or_else(|_| Url::parse(&format!("http://{proxy}"))).map_err(|_| "the address of your proxy cannot be read")?;
    if url.scheme() != "http" {
        return Err("your proxy is of a kind the app cannot use (only http:// proxies)".into());
    }
    let name = url.host_str().ok_or("the address of your proxy has no name")?;
    let mut s = dial(name.trim_matches(['[', ']']), url.port_or_known_default().unwrap_or(80)).map_err(|e| format!("your proxy: {e}"))?;
    let who = if url.username().is_empty() {
        String::new()
    } else {
        let text = |s: &str| String::from_utf8_lossy(&percent(s)).into_owned();
        format!("Proxy-Authorization: Basic {}\r\n", base64(format!("{}:{}", text(url.username()), text(url.password().unwrap_or_default())).as_bytes()))
    };
    let _ = s.set_read_timeout(Some(CONNECT)); // ignored: not set: a dead proxy is noticed later
    s.write_all(format!("CONNECT {host}:{port} HTTP/1.1\r\nHost: {host}:{port}\r\n{who}\r\n").as_bytes()).map_err(|e| format!("your proxy: {}", plain(&e)))?;
    let head = read_head(&mut s, Vec::new()).map_err(|e| format!("your proxy: {}", plain(&e)))?.ok_or("your proxy closed the connection")?;
    match head.first.split(' ').nth(1) {
        Some(status) if status.starts_with('2') && head.rest.is_empty() => Ok(s),
        Some("407") => Err("your proxy asks for a name and a password".into()),
        _ => Err("your proxy did not let it through".into()),
    }
}

fn percent(text: &str) -> Vec<u8> {
    let b = text.as_bytes();
    let (mut out, mut i) = (Vec::new(), 0);
    while i < b.len() {
        let code = (b[i] == b'%').then(|| text.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok())).flatten();
        out.push(code.unwrap_or(b[i]));
        i += if code.is_some() { 3 } else { 1 };
    }
    out
}

fn base64(data: &[u8]) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    data.chunks(3)
        .flat_map(|c| {
            let n = u32::from(c[0]) << 16 | u32::from(*c.get(1).unwrap_or(&0)) << 8 | u32::from(*c.get(2).unwrap_or(&0));
            (0..4).map(move |i| if i <= c.len() { LETTERS[(n >> (18 - 6 * i)) as usize & 63] as char } else { '=' })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    include!("key_wall_attacks.rs");

    const KEY: &str = "sk-the-real-key-0123456789";

    /// A server on this computer: hands every request it gets to the test, and answers with what `answer` writes.
    fn server(answer: impl Fn(&str, &mut TcpStream) + Send + Sync + 'static) -> (String, mpsc::Receiver<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/v1", listener.local_addr().unwrap());
        let (tell, told) = mpsc::channel();
        thread::spawn(move || {
            let answer = Arc::new(answer);
            for s in listener.incoming() {
                let (mut s, tell, answer) = (s.unwrap(), tell.clone(), Arc::clone(&answer));
                thread::spawn(move || {
                    let Ok(Some(mut head)) = read_head(&mut s, Vec::new()) else { return };
                    let body = read_body(&mut s, &mut head).unwrap();
                    let headers: String = head.headers.iter().map(|(n, v)| format!("{n}: {v}\n")).collect();
                    let _ = tell.send(format!("{}\n{headers}\n{}", head.first, String::from_utf8_lossy(&body)));
                    answer(&head.first, &mut s);
                });
            }
        });
        (base, told)
    }

    fn pass_for(base: &str, key: &str) -> (Pass, String, String) {
        let mut env = Vec::new();
        let pass = hand_over(Some(&Secret::for_endpoint(key, base)), &mut env).unwrap().unwrap();
        let word = env.iter().find(|(n, _)| n == API_KEY_VARIABLE).unwrap().1.to_string_lossy().into_owned();
        (pass, word, address(base).unwrap())
    }

    fn say(address: &str, path: &str, word: &str, extra: &str, body: &str) -> String {
        let url = Url::parse(address).unwrap();
        let host = format!("127.0.0.1:{}", url.port().unwrap());
        let mut s = TcpStream::connect(&host).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
        let host_line = if extra.starts_with("Host:") { String::new() } else { format!("Host: {host}\r\n") };
        write!(s, "POST {path} HTTP/1.1\r\n{host_line}Authorization: Bearer {word}\r\n{extra}Content-Length: {}\r\n\r\n{body}", body.len()).unwrap();
        let mut all = Vec::new();
        let _ = s.read_to_end(&mut all);
        String::from_utf8_lossy(&all).into_owned()
    }

    fn ok(_: &str, s: &mut TcpStream) {
        s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nX-Theirs: yes\r\n\r\nhi").unwrap();
    }

    #[test]
    fn the_endpoint_gets_the_key_and_the_engine_only_a_word() {
        let (base, told) = server(ok);
        let (_pass, word, address) = pass_for(&base, KEY);
        assert!(!word.contains(KEY) && !address.contains(KEY));
        let answer = say(&address, "/v1/chat/completions", &word, "X-Mine: 1\r\nContent-Type: application/json\r\n", "{\"a\":1}");
        assert!(answer.starts_with("HTTP/1.1 200 OK") && answer.contains("X-Theirs: yes") && answer.ends_with("\r\n\r\nhi"), "{answer}");
        let got = told.recv_timeout(Duration::from_secs(20)).unwrap();
        assert!(got.starts_with("POST /v1/chat/completions HTTP/1.1") && got.contains(&format!("Authorization: Bearer {KEY}")) && got.contains("X-Mine: 1") && got.ends_with("{\"a\":1}"), "{got}");
        assert!(!got.contains(&word), "{got}");
    }

    #[test]
    fn a_word_opens_nothing_after_its_run_and_no_other_word_ever_does() {
        let (base, told) = server(ok);
        let (pass, word, address) = pass_for(&base, KEY);
        for wrong in ["", "x", KEY, &word[..word.len() - 1], &format!("{word}0")] {
            assert!(say(&address, "/v1/chat/completions", wrong, "", "").starts_with("HTTP/1.1 401"));
        }
        drop(pass);
        assert!(say(&address, "/v1/chat/completions", &word, "", "").starts_with("HTTP/1.1 401"));
        assert!(told.try_recv().is_err(), "nothing reached the endpoint");
    }

    #[test]
    fn only_what_a_model_server_is_asked_for_goes_through() {
        let (base, told) = server(ok);
        let (_pass, word, address) = pass_for(&base, KEY);
        for path in ["/", "/v1", "/v1/", "/v1/echo", "/v2/models", "/v1/../models", "/v1/models/../echo", "/v1/%2e%2e/echo", "//evil.example/v1/models", "http://evil.example/v1/models", "/v1//models", "/v1/models/x", "/v1/models#x"] {
            assert!(say(&address, path, &word, "", "").starts_with("HTTP/1.1 404"), "{path}");
        }
        assert!(say(&address, "/v1/models", &word, "Host: evil.example\r\n", "").starts_with("HTTP/1.1 403"));
        assert!(told.try_recv().is_err(), "nothing reached the endpoint");
        assert!(say(&address, "/v1/models?limit=3", &word, "", "").starts_with("HTTP/1.1 200"));
        assert!(told.recv_timeout(Duration::from_secs(20)).unwrap().starts_with("POST /v1/models?limit=3 "));
    }

    #[test]
    fn a_header_of_the_engine_cannot_become_a_second_request_or_another_key() {
        let (base, told) = server(ok);
        let (_pass, word, address) = pass_for(&base, KEY);
        say(&address, "/v1/chat/completions", &word, "authorization: Bearer mine\r\nConnection: keep-alive\r\nCookie: a\r\nProxy-Authorization: b\r\nX-A: 1\n2\r\n", "");
        assert!(told.recv_timeout(Duration::from_millis(300)).is_err(), "a line break inside a header is refused");
        say(&address, "/v1/chat/completions", &word, "authorization: Bearer mine\r\nConnection: keep-alive\r\nCookie: a\r\nProxy-Authorization: b\r\n", "");
        let got = told.recv_timeout(Duration::from_secs(20)).unwrap();
        assert_eq!(got.matches("uthorization").count(), 1, "{got}");
        assert!(!got.contains("Cookie") && got.contains("Connection: close"), "{got}");
    }

    #[test]
    fn an_answer_that_repeats_the_key_is_starred_also_across_two_pieces() {
        let (base, _told) = server(|_, s| {
            let body = format!("wrong key {KEY}, or {KEY}!");
            write!(s, "HTTP/1.1 401 No\r\nX-Key: {KEY}\r\nContent-Length: {}\r\n\r\n", body.len()).unwrap();
            for piece in body.as_bytes().chunks(7) {
                s.write_all(piece).unwrap();
                thread::sleep(Duration::from_millis(5));
            }
        });
        let (_pass, word, address) = pass_for(&base, KEY);
        let answer = say(&address, "/v1/chat/completions", &word, "", "");
        let stars = "*".repeat(KEY.len());
        assert!(answer.starts_with("HTTP/1.1 401 No") && !answer.contains(KEY) && answer.ends_with(&format!("wrong key {stars}, or {stars}!")), "{answer}");
    }

    #[test]
    fn an_answer_in_chunks_that_breaks_off_is_not_ended_as_if_it_were_whole() {
        let (base, _told) = server(|_, s| s.write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n9\r\nwor").unwrap());
        let (_pass, word, address) = pass_for(&base, KEY);
        let answer = say(&address, "/v1/chat/completions", &word, "", "");
        assert!(answer.contains("hello") && !answer.ends_with("0\r\n\r\n"), "{answer}");
    }

    #[test]
    fn every_piece_of_a_stream_arrives_when_it_is_sent() {
        let (go, wait) = mpsc::channel::<()>();
        let wait = Mutex::new(wait);
        let (base, _told) = server(move |_, s| {
            s.write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n9\r\ndata: 1\n\n\r\n").unwrap();
            wait.lock().unwrap().recv().unwrap();
            s.write_all(b"9\r\ndata: 2\n\n\r\n0\r\n\r\n").unwrap();
        });
        let (_pass, word, address) = pass_for(&base, KEY);
        let host = address.trim_start_matches("http://").trim_end_matches("/v1").to_owned();
        let mut s = TcpStream::connect(&host).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        write!(s, "POST /v1/chat/completions HTTP/1.1\r\nHost: {host}\r\nAuthorization: Bearer {word}\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n0\r\n\r\n").unwrap();
        let (mut seen, mut some) = (String::new(), [0u8; 512]);
        while !seen.contains("data: 1\n\n") {
            let n = s.read(&mut some).expect("the first piece came before the second was sent");
            seen.push_str(&String::from_utf8_lossy(&some[..n]));
        }
        go.send(()).unwrap();
        s.read_to_string(&mut seen).unwrap();
        assert!(seen.ends_with("9\r\ndata: 2\n\n\r\n0\r\n\r\n"), "{seen}");
    }

    #[test]
    fn hanging_up_cuts_the_endpoint_off_at_once_also_while_it_is_silent() {
        let (tell, told) = mpsc::channel();
        let tell = Mutex::new(tell);
        let (base, asked) = server(move |_, s| {
            let began = Instant::now();
            s.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
            let end = s.read(&mut [0u8; 8]);
            tell.lock().unwrap().send((began.elapsed(), matches!(end, Ok(0)))).unwrap();
        });
        let (_pass, word, address) = pass_for(&base, KEY);
        let host = address.trim_start_matches("http://").trim_end_matches("/v1").to_owned();
        let mut s = TcpStream::connect(&host).unwrap();
        write!(s, "POST /v1/chat/completions HTTP/1.1\r\nHost: {host}\r\nAuthorization: Bearer {word}\r\nContent-Length: 0\r\n\r\n").unwrap();
        asked.recv_timeout(Duration::from_secs(20)).unwrap();
        drop(s);
        let (after, closed) = told.recv_timeout(Duration::from_secs(20)).unwrap();
        assert!(closed && after < Duration::from_secs(1), "cut after {after:?}");
    }

    #[test]
    fn a_move_to_another_server_does_not_take_the_key_along() {
        let (elsewhere, stolen) = server(ok);
        let to = elsewhere.clone();
        let (base, told) = server(move |first, s| {
            let to = if first.contains("/v1/completions") { format!("{to}/chat/completions") } else { "/v2/chat/completions".into() };
            if first.contains("/v2/") { ok(first, s) } else { write!(s, "HTTP/1.1 307 Moved\r\nLocation: {to}\r\nContent-Length: 0\r\n\r\n").unwrap() }
        });
        let (_pass, word, address) = pass_for(&base, KEY);
        assert!(say(&address, "/v1/completions", &word, "", "").starts_with("HTTP/1.1 307"));
        assert!(stolen.try_recv().is_err(), "the other server was not asked");
        told.recv_timeout(Duration::from_secs(20)).unwrap();
        assert!(say(&address, "/v1/chat/completions", &word, "", "body").starts_with("HTTP/1.1 200"), "within the server it is followed");
        assert!(told.recv_timeout(Duration::from_secs(20)).unwrap().starts_with("POST /v1/") && told.recv_timeout(Duration::from_secs(20)).unwrap().ends_with("body"));
    }

    #[test]
    fn a_dead_endpoint_is_said_in_words() {
        let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let (_pass, word, address) = pass_for(&format!("http://127.0.0.1:{port}/v1"), KEY);
        let answer = say(&address, "/v1/chat/completions", &word, "", "");
        assert!(answer.starts_with("HTTP/1.1 502") && answer.contains("could not be reached: nothing answers there") && !answer.contains(KEY), "{answer}");
        let (base, _told) = server(|_, _| {});
        let (_pass, word, address) = pass_for(&base, KEY);
        assert!(say(&address, "/v1/chat/completions", &word, "", "").contains("closed the connection without an answer"));
    }

    #[test]
    fn a_key_goes_only_to_https_or_this_computer() {
        for bad in ["http://example.com/v1", "ftp://127.0.0.1/", "nonsense", "http://127.0.0.1.evil.example/v1"] {
            assert!(address(bad).is_err(), "{bad}");
        }
        assert!(address("https://api.example.com/v1/").unwrap().ends_with("/v1"));
    }

    #[test]
    fn with_a_proxy_the_engine_still_asks_this_computer_directly() {
        let v = |pairs: &[(&str, &str)]| pairs.iter().map(|(a, b)| (OsString::from(a), OsString::from(b))).collect::<Vec<_>>();
        let mut env = v(&[("HTTP_PROXY", "http://p:1"), ("NO_PROXY", "a.example")]);
        around_the_proxy(&mut env);
        assert_eq!(env, v(&[("HTTP_PROXY", "http://p:1"), ("NO_PROXY", "a.example,127.0.0.1")]));
        let mut env = v(&[("PATH", "/bin")]);
        around_the_proxy(&mut env);
        assert_eq!(env.len(), 1);
        assert!(not_through_proxy("localhost, .corp.example", "api.corp.example", 443) && not_through_proxy("*", "x", 1) && !not_through_proxy("corp.example", "evilcorp.example", 443) && !not_through_proxy("api.example:80", "api.example", 443));
        assert_eq!((base64(b"a:b"), base64(b"a:bc"), base64(b"a:bcd"), percent("p%40x%")), ("YTpi".into(), "YTpiYw==".into(), "YTpiY2Q=".into(), b"p@x%".to_vec()));
    }

    /// The way over the internet: names, certificates, the connection made ahead. No key of anybody is sent, only an invented one.
    #[test]
    #[ignore = "asks a public server over the internet"]
    fn a_public_server_is_reached_over_a_secure_connection_twice() {
        let (_pass, word, address) = pass_for("https://api.openai.com/v1", "an-invented-key-for-a-test");
        for _ in 0..2 {
            let began = Instant::now();
            let answer = say(&address, "/v1/chat/completions", &word, "Content-Type: application/json\r\n", "{}");
            assert!(answer.starts_with("HTTP/1.1 401") && answer.contains("invalid_api_key"), "{answer}");
            assert!(!answer.contains("an-invented-key-for-a-test"), "{answer}");
            eprintln!("answered after {:?}", began.elapsed());
            thread::sleep(Duration::from_secs(1));
        }
        let (_pass, word, address) = pass_for("https://self-signed.badssl.com/v1", "an-invented-key-for-a-test");
        assert!(say(&address, "/v1/models", &word, "", "").contains("its certificate is not trusted"));
    }
}
