// The attack on the key wall (20.4), by a session that did not write it. Taken into `key_wall::tests` by include!, for its helpers.

fn host_of(address: &str) -> String {
    let url = Url::parse(address).unwrap();
    format!("127.0.0.1:{}", url.port().unwrap())
}

/// Any program of this computer can open connections and say nothing.
#[test]
fn attack_silent_strangers_do_not_shut_the_chats_out() {
    let (base, _told) = server(ok);
    let (_pass, word, address) = pass_for(&base, KEY);
    let silent: Vec<_> = (0..AT_ONCE).map(|_| TcpStream::connect(host_of(&address)).unwrap()).collect();
    thread::sleep(Duration::from_millis(500));
    let answer = say(&address, "/v1/chat/completions", &word, "", "{}");
    drop(silent);
    assert!(answer.starts_with("HTTP/1.1 200"), "{answer}");
}

/// The key cut in two by the server's own chunks, as a server that streams its error text would do.
#[test]
fn attack_a_key_cut_by_a_chunk_boundary_is_starred() {
    let (base, _told) = server(|_, s| {
        let (a, b) = KEY.split_at(9);
        write!(s, "HTTP/1.1 401 No\r\nTransfer-Encoding: chunked\r\n\r\n{:x}\r\n{a}\r\n{:x}\r\n{b}\r\n0\r\n\r\n", a.len(), b.len()).unwrap();
    });
    let (_pass, word, address) = pass_for(&base, KEY);
    let answer = say(&address, "/v1/chat/completions", &word, "", "{}");
    let mut rest = answer.split_once("\r\n\r\n").unwrap().1;
    let mut body = String::new();
    while let Some((size, after)) = rest.split_once("\r\n") {
        let n = usize::from_str_radix(size, 16).unwrap();
        if n == 0 {
            break;
        }
        body.push_str(&after[..n]);
        rest = &after[n + 2..];
    }
    assert!(!body.is_empty() && !body.contains(KEY), "the engine reads: {body}");
}

/// Headers with which some servers let a request say that it is another one.
#[test]
fn attack_a_header_cannot_name_another_path_or_method() {
    let (base, told) = server(ok);
    let (_pass, word, address) = pass_for(&base, KEY);
    say(&address, "/v1/models", &word, "X-Original-URL: /v1/echo\r\nX-Rewrite-URL: /v1/echo\r\nX-HTTP-Method-Override: DELETE\r\n", "");
    let got = told.recv().unwrap().to_ascii_lowercase();
    assert!(!got.contains("x-original-url") && !got.contains("x-rewrite-url") && !got.contains("method-override"), "{got}");
}

/// `serve` reads one request; a byte more must not hide that the engine has gone.
#[test]
fn attack_stop_is_noticed_also_after_a_byte_too_many() {
    let (tell, told) = mpsc::channel();
    let tell = Mutex::new(tell);
    let (base, asked) = server(move |_, s| {
        s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let began = Instant::now();
        let end = s.read(&mut [0u8; 8]);
        tell.lock().unwrap().send((began.elapsed(), matches!(end, Ok(0)))).unwrap();
    });
    let (_pass, word, address) = pass_for(&base, KEY);
    let host = host_of(&address);
    let mut s = TcpStream::connect(&host).unwrap();
    write!(s, "POST /v1/chat/completions HTTP/1.1\r\nHost: {host}\r\nAuthorization: Bearer {word}\r\nContent-Length: 0\r\n\r\n").unwrap();
    asked.recv().unwrap();
    s.write_all(b"\r\n").unwrap();
    thread::sleep(Duration::from_millis(300));
    drop(s);
    let (after, closed) = told.recv().unwrap();
    assert!(closed && after < Duration::from_secs(2), "closed: {closed}, after {after:?}");
}

/// A program that outlives the chat keeps a request open that it made while the word was good.
#[test]
fn attack_an_open_request_ends_with_the_chat() {
    let (base, asked) = server(|_, s| {
        let _ = s.write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n"); // ignored: a test, the next line judges
        for _ in 0..30 {
            if s.write_all(b"2\r\nhi\r\n").is_err() {
                return;
            }
            thread::sleep(Duration::from_millis(100));
        }
    });
    let (pass, word, address) = pass_for(&base, KEY);
    let host = host_of(&address);
    let mut s = TcpStream::connect(&host).unwrap();
    write!(s, "POST /v1/chat/completions HTTP/1.1\r\nHost: {host}\r\nAuthorization: Bearer {word}\r\nContent-Length: 0\r\n\r\n").unwrap();
    asked.recv().unwrap();
    drop(pass);
    let ended = Instant::now();
    let _ = s.read_to_end(&mut Vec::new()); // ignored: a test, the next line judges
    assert!(ended.elapsed() < Duration::from_secs(1), "it went on for {:?} after the chat had ended", ended.elapsed());
}
