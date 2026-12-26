//! A scripted stand-in for the engine's `rpc-ui` startup, used only to provoke failures the real engine will not.
//! `fake-engine --scenario <name> [--pidfile <path>]`. A scenario exits 0 only when the host behaved correctly.

use std::{
    io::{BufRead, Write},
    process::exit,
    thread::sleep,
    time::Duration,
};

use serde_json::{Value, json};

fn send(value: Value) {
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{value}");
    let _ = out.flush();
}

fn ready_v2() -> Value {
    json!({"type": "ready", "protocolVersion": 1, "supportedProtocolVersions": [1, 2], "maxFrameBytes": 1_048_576, "maxReassembledFrameBytes": 67_108_864})
}

fn read_frame(input: &mut (impl BufRead + ?Sized)) -> Option<Value> {
    let mut line = String::new();
    match input.read_line(&mut line) {
        Ok(0) | Err(_) => None,
        Ok(_) => serde_json::from_str(&line).ok(),
    }
}

fn negotiate(input: &mut impl BufRead) {
    let Some(frame) = read_frame(input) else {
        exit(2)
    };
    if frame["type"] != "negotiate_protocol" {
        exit(2);
    }
    send(
        json!({"type": "response", "id": frame["id"], "command": "negotiate_protocol", "success": true, "data": {"protocolVersion": 2}}),
    );
}

fn until_eof(input: &mut impl BufRead) -> ! {
    while read_frame_or_eof(input) {}
    exit(0)
}

fn read_frame_or_eof(input: &mut impl BufRead) -> bool {
    let mut line = String::new();
    !matches!(input.read_line(&mut line), Ok(0) | Err(_))
}

fn expect_cancel(input: &mut impl BufRead, id: &str, code: i32) {
    match read_frame(input) {
        Some(frame)
            if frame["type"] == "extension_ui_response"
                && frame["id"] == id
                && frame["cancelled"] == true => {}
        _ => exit(code),
    }
}

/// An engine with its own spend cap, as the real one has: each prompt is one model call that reports its cost and completes, and a prompt
/// that starts at or past the cap is refused with no model call (`prompt_result` with status `error` and an error code).
/// `--cost <usd>` per call (default 1.2), `--cap <usd>` (none = no cap), `--code <refusal code>` (default `cost_cap`), `--message <refusal
/// text>`, `--log <file>`: one line per prompt, `ran` or `refused`.
fn cost_scenario(input: &mut impl BufRead, value: &dyn Fn(&str) -> Option<String>) -> ! {
    let number = |flag: &str| value(flag).and_then(|v| v.parse::<f64>().ok());
    let (cost, cap) = (number("--cost").unwrap_or(1.2), number("--cap"));
    let code = value("--code").unwrap_or_else(|| "cost_cap".to_owned());
    let message = value("--message").unwrap_or_else(|| "Cost cap reached: this session spent its cap, so the next model request was not sent.".to_owned());
    let log = |line: &str| {
        if let Some(path) = value("--log") {
            if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
                let _ = writeln!(file, "{line}");
            }
        }
    };
    send(ready_v2());
    negotiate(input);
    let mut spent = 0.0;
    while let Some(frame) = read_frame(input) {
        let command = frame["type"].as_str().unwrap_or_default().to_owned();
        if frame["id"].is_null() {
            continue;
        }
        let agent_invoked = command == "prompt";
        send(json!({"type": "response", "id": frame["id"], "command": command, "success": true, "data": if agent_invoked { json!({"agentInvoked": true}) } else { json!({}) }}));
        if !agent_invoked {
            continue;
        }
        if cap.is_some_and(|cap| spent >= cap) {
            log("refused");
            send(json!({"type": "prompt_result", "id": frame["id"], "agentInvoked": true, "status": "error", "sessionSettled": true,
                "error": {"message": message, "retryable": false, "code": code}}));
            continue;
        }
        log("ran");
        spent += cost;
        send(json!({"type": "turn_end", "toolResults": [], "message": {"role": "assistant", "content": [{"type": "text", "text": "ok"}],
            "api": "openai-completions", "provider": "fixture", "model": "lios-fixture",
            "usage": {"input": 1200, "output": 10, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 1210,
                "cost": {"input": cost, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": cost}},
            "stopReason": "stop", "timestamp": 0}}));
        send(json!({"type": "prompt_result", "id": frame["id"], "agentInvoked": true, "status": "completed", "sessionSettled": true}));
    }
    exit(0)
}

/// The usage limit with a helper in the chat, in the two orders the real engine produces by a few tens of milliseconds (it delivers the finished
/// helper's notice to the parent either inside the run the person started or after it). Each prompt that is not the first behaves like the
/// `cost` scenario. `--order inside|after`, `--cap <usd>` (the engine's own, counting the parent's and the helper's money), `--log <file>`.
///
/// First prompt, `inside`: agent_start, a tool-calling turn that costs nothing, the helper starts and finishes ($1.20, reported in its progress
/// frames), the parent's answer ($1.20), then the helper's notice would send a third request: the engine refuses it (`cost_cap`) and the run ends
/// there. First prompt, `after`: the same, but the run ends `completed` first and the helper's money arrives in frames after it.
fn helper_run_scenario(input: &mut impl BufRead, value: &dyn Fn(&str) -> Option<String>) -> ! {
    let after = value("--order").as_deref() == Some("after");
    let cap = value("--cap").and_then(|v| v.parse::<f64>().ok());
    let log = |line: &str| {
        if let Some(path) = value("--log") {
            if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
                let _ = writeln!(file, "{line}");
            }
        }
    };
    let turn_end = |cost: f64| {
        send(json!({"type": "turn_end", "toolResults": [], "message": {"role": "assistant", "content": [{"type": "text", "text": "ok"}],
            "api": "openai-completions", "provider": "fixture", "model": "lios-fixture",
            "usage": {"input": 1200, "output": 10, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 1210,
                "cost": {"input": cost, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": cost}},
            "stopReason": "stop", "timestamp": 0}}));
    };
    // A finished helper's money comes in its progress frame, sent before its lifecycle frame: the card shows "done" only after the host has
    // counted the money, so a test that waits for the card sees every figure.
    let helper_frames = |status: &str, cost: f64, requests: u64| {
        let progress = json!({"type": "subagent_progress", "payload": {"index": 0, "agent": "task", "agentSource": "bundled", "task": "counter", "assignment": "do the work",
            "progress": {"id": "counter", "index": 0, "agent": "task", "status": status, "requests": requests, "cost": cost, "durationMs": 280}}});
        let lifecycle = json!({"type": "subagent_lifecycle", "payload": {"id": "counter", "index": 0, "agent": "task", "agentSource": "bundled", "status": status, "description": "do the work"}});
        if status == "completed" {
            send(progress);
            send(lifecycle);
        } else {
            send(lifecycle);
            send(progress);
        }
    };
    send(ready_v2());
    negotiate(input);
    let (mut spent, mut first) = (0.0, true);
    while let Some(frame) = read_frame(input) {
        let command = frame["type"].as_str().unwrap_or_default().to_owned();
        if frame["id"].is_null() {
            continue;
        }
        let agent_invoked = command == "prompt";
        send(json!({"type": "response", "id": frame["id"], "command": command, "success": true, "data": if agent_invoked { json!({"agentInvoked": true}) } else { json!({}) }}));
        if !agent_invoked {
            continue;
        }
        let refused = json!({"type": "prompt_result", "id": frame["id"], "agentInvoked": true, "status": "error", "sessionSettled": true,
            "error": {"message": "Cost cap reached: this session spent its cap, so the next model request was not sent.", "retryable": false, "code": "cost_cap"}});
        if !first {
            if cap.is_some_and(|cap| spent >= cap) {
                log("refused");
                send(refused);
                continue;
            }
            log("ran");
            spent += 1.2;
            turn_end(1.2);
            send(json!({"type": "prompt_result", "id": frame["id"], "agentInvoked": true, "status": "completed", "sessionSettled": true}));
            continue;
        }
        first = false;
        log("ran");
        send(json!({"type": "agent_start"}));
        send(json!({"type": "turn_start"}));
        turn_end(0.0);
        helper_frames("started", 0.0, 0);
        if !after {
            helper_frames("completed", 1.2, 1);
            spent += 1.2;
        }
        send(json!({"type": "turn_start"}));
        turn_end(1.2);
        spent += 1.2;
        send(json!({"type": "agent_end", "messages": []}));
        if after {
            send(json!({"type": "prompt_result", "id": frame["id"], "agentInvoked": true, "status": "completed", "sessionSettled": false}));
            // The helper answers a moment after the run ended: its money reaches the host in frames of their own.
            helper_frames("completed", 1.2, 1);
            spent += 1.2;
        } else {
            send(refused);
        }
    }
    exit(0)
}

/// One finished model request that cost this many dollars.
fn turn_of(cost: f64) -> Value {
    json!({"type": "turn_end", "toolResults": [], "message": {"role": "assistant", "content": [{"type": "text", "text": "ok"}],
        "api": "openai-completions", "provider": "fixture", "model": "lios-fixture",
        "usage": {"input": 1200, "output": 10, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 1210,
            "cost": {"input": cost, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": cost}},
        "stopReason": "stop", "timestamp": 0}})
}

/// A file that grows as long as this program runs.
fn beat(path: &str) -> ! {
    let mut file = std::fs::File::create(path).unwrap();
    loop {
        file.write_all(b".").unwrap();
        sleep(Duration::from_millis(20));
    }
}

const CHUNK_PAYLOAD: usize = 256 * 1024;

fn b64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for group in bytes.chunks(3) {
        let bits = group
            .iter()
            .enumerate()
            .fold(0u32, |bits, (i, &b)| bits | u32::from(b) << (16 - 8 * i));
        for i in 0..4 {
            out.push(if i <= group.len() {
                ALPHABET[(bits >> (18 - 6 * i) & 0x3f) as usize] as char
            } else {
                '='
            });
        }
    }
    out
}

/// `len` bytes of `marker` in words of 200 with a space between and at the end: the window shows answer text word by word (a longer unbroken run is a blob and is hidden), so a payload meant to arrive whole must be made of words.
fn words_of(marker: char, len: usize) -> String {
    (0..len).map(|i| if (len - 1 - i) % 201 == 0 { ' ' } else { marker }).collect() // it ends with a space, so two payloads never join into one long word
}

/// A text-delta notification whose serialized form is exactly `target` bytes long.
fn delta_event_of_len(target: usize, marker: char) -> String {
    let build = |pad: usize| {
        json!({"type": "message_update", "messageId": "m1",
            "message": {"role": "assistant", "content": [], "api": "openai-completions", "provider": "p", "model": "m",
                "usage": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 0,
                    "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}},
                "stopReason": "stop", "timestamp": 0},
            "assistantMessageEvent": {"type": "text_delta", "contentIndex": 0, "delta": words_of(marker, pad)}})
        .to_string()
    };
    let overhead = build(0).len();
    let text = build(target - overhead);
    assert_eq!(text.len(), target);
    text
}

fn send_raw_line(line: &str) {
    let mut out = std::io::stdout().lock();
    let _ = out.write_all(line.as_bytes());
    let _ = out.write_all(b"\n");
    let _ = out.flush();
}

fn chunk_frame(id: &str, index: usize, count: usize, byte_length: usize, data: &str) -> Value {
    json!({"type": "rpc_chunk", "chunkId": id, "index": index, "count": count, "byteLength": byte_length, "data": data})
}

fn send_chunked(logical: &str) {
    let bytes = logical.as_bytes();
    let count = bytes.len().div_ceil(CHUNK_PAYLOAD);
    for (index, part) in bytes.chunks(CHUNK_PAYLOAD).enumerate() {
        send(chunk_frame("c1", index, count, bytes.len(), &b64(part)));
    }
}

/// Emits one logical event in the way named by `kind`. Valid kinds must arrive intact; the others violate the transport.
fn emit_chunk_scenario(kind: &str, size: usize) {
    match kind {
        "plain" => send_raw_line(&delta_event_of_len(size, 'p')),
        "valid" => {
            send_chunked(&delta_event_of_len(size, 'v'));
            send_raw_line(&delta_event_of_len(2000, 't'));
        }
        "interleaved" => {
            let logical = delta_event_of_len(size, 'i');
            let bytes = logical.as_bytes();
            let count = bytes.len().div_ceil(CHUNK_PAYLOAD);
            send(chunk_frame(
                "c1",
                0,
                count,
                bytes.len(),
                &b64(&bytes[..CHUNK_PAYLOAD]),
            ));
            send_raw_line(&delta_event_of_len(2000, 'x'));
            send(chunk_frame(
                "c1",
                1,
                count,
                bytes.len(),
                &b64(&bytes[CHUNK_PAYLOAD..2 * CHUNK_PAYLOAD]),
            ));
        }
        "gap" => {
            let logical = delta_event_of_len(size, 'g');
            let bytes = logical.as_bytes();
            let count = bytes.len().div_ceil(CHUNK_PAYLOAD);
            send(chunk_frame(
                "c1",
                0,
                count,
                bytes.len(),
                &b64(&bytes[..CHUNK_PAYLOAD]),
            ));
            send(chunk_frame(
                "c1",
                2,
                count,
                bytes.len(),
                &b64(&bytes[2 * CHUNK_PAYLOAD..3 * CHUNK_PAYLOAD]),
            ));
        }
        "nonzero-start" => {
            let logical = delta_event_of_len(size, 'n');
            let bytes = logical.as_bytes();
            let count = bytes.len().div_ceil(CHUNK_PAYLOAD);
            send(chunk_frame(
                "c1",
                1,
                count,
                bytes.len(),
                &b64(&bytes[CHUNK_PAYLOAD..2 * CHUNK_PAYLOAD]),
            ));
        }
        "bad-base64" => {
            let count = size.div_ceil(CHUNK_PAYLOAD);
            send(chunk_frame("c1", 0, count, size, "!!!!"));
        }
        // Declares more bytes than the chunks carry.
        "short" => {
            let logical = delta_event_of_len(size, 's');
            let bytes = logical.as_bytes();
            let count = bytes.len().div_ceil(CHUNK_PAYLOAD);
            for (index, part) in bytes.chunks(CHUNK_PAYLOAD).enumerate() {
                send(chunk_frame(
                    "c1",
                    index,
                    count,
                    bytes.len() + 1000,
                    &b64(part),
                ));
            }
        }
        // Declares fewer bytes than the chunks carry.
        "overrun" => {
            let logical = delta_event_of_len(size, 'o');
            let bytes = logical.as_bytes();
            let count = bytes.len().div_ceil(CHUNK_PAYLOAD);
            for (index, part) in bytes.chunks(CHUNK_PAYLOAD).enumerate() {
                send(chunk_frame(
                    "c1",
                    index,
                    count,
                    bytes.len() - 1000,
                    &b64(part),
                ));
            }
        }
        // Declares a logical frame past the advertised 64 MiB limit.
        "over-limit" => {
            let limit: usize = 64 * 1024 * 1024 + 1;
            send(chunk_frame(
                "c1",
                0,
                limit.div_ceil(CHUNK_PAYLOAD),
                limit,
                &b64(&vec![b'a'; CHUNK_PAYLOAD]),
            ));
        }
        other => {
            eprintln!("unknown chunk kind {other}");
            exit(64);
        }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let value = |flag: &str| {
        args.iter()
            .position(|arg| arg == flag)
            .and_then(|index| args.get(index + 1))
            .cloned()
    };
    if let Some(path) = value("--pidfile") {
        let _ = std::fs::write(path, std::process::id().to_string());
    }
    let stdin = std::io::stdin();
    let mut input = stdin.lock();
    match value("--scenario").as_deref() {
        // Advertises no protocol v2: the host must refuse it.
        Some("v1-only") => {
            send(json!({"type": "ready"}));
            until_eof(&mut input);
        }
        Some("garbage") => {
            println!("this is not a json frame");
            let _ = std::io::stdout().flush();
            until_eof(&mut input);
        }
        Some("eof") => exit(0),
        // Never becomes ready.
        Some("silent") => loop {
            sleep(Duration::from_secs(60));
        },
        // Never says which helpers run; notes when it is told to stop.
        Some("helpers-unanswered") => {
            send(ready_v2());
            negotiate(&mut input);
            while let Some(frame) = read_frame(&mut input) {
                match frame["type"].as_str() {
                    Some("get_subagents") => {}
                    Some("abort") => {
                        std::fs::write(value("--root").expect("--root"), "stopped").unwrap();
                        send(json!({"type": "response", "id": frame["id"], "command": "abort", "success": true}));
                    }
                    Some(command) => send(json!({"type": "response", "id": frame["id"], "command": command, "success": true})),
                    None => {}
                }
            }
        }
        // Takes no more input from the first quiet moment on, but goes on running and notes that it does (`--root`: a file that grows). `--then`: what it
        // sends after that: `question` (may it write a file), `turn` (its next request). `--stubborn`: it does not end when it is asked to.
        #[cfg(unix)]
        Some("deaf") => {
            send(ready_v2());
            negotiate(&mut input);
            // What the app says to every engine at its start: only then it goes deaf. One less, and that command is what breaks, before the stop these tests are about.
            let mut told = [("set_event_filter", false), ("set_subagent_subscription", false), ("set_ask_dialog", false)];
            while told.iter().any(|(_, heard)| !heard) {
                let Some(frame) = read_frame(&mut input) else { exit(3) };
                for (name, heard) in &mut told { *heard |= frame["type"] == *name; }
                send(json!({"type": "response", "id": frame["id"], "command": frame["type"], "success": true, "data": {}}));
            }
            unsafe {
                if value("--stubborn").is_some() {
                    libc::signal(libc::SIGTERM, libc::SIG_IGN);
                }
                libc::close(0);
            }
            match value("--then").as_deref() {
                Some("question") => send(json!({"type": "extension_ui_request", "id": "a1", "method": "select", "title": "Allow tool: write\nPath: notes.txt\nContent:\nhi",
                    "options": ["Approve", "Deny"], "approval": true, "toolCallId": "call-1"})),
                Some("turn") => {
                    send(turn_of(0.0));
                    send(json!({"type": "turn_start"}));
                }
                // A turn that cost two dollars, and the next begins.
                Some("money") => {
                    send(turn_of(2.0));
                    send(json!({"type": "turn_start"}));
                }
                // The chat's own turn cost nothing; a helper that is running has spent two dollars.
                Some("helper") => {
                    send(json!({"type": "agent_start"}));
                    send(json!({"type": "subagent_lifecycle", "payload": {"id": "counter", "index": 0, "agent": "task", "agentSource": "bundled", "status": "started", "description": "do the work"}}));
                    send(json!({"type": "subagent_progress", "payload": {"index": 0, "agent": "task", "agentSource": "bundled", "task": "counter", "assignment": "do the work",
                        "progress": {"id": "counter", "index": 0, "agent": "task", "status": "running", "requests": 1, "cost": 2.0, "durationMs": 280}}}));
                }
                _ => {}
            }
            beat(&value("--root").expect("--root"));
        }
        // Reads everything and never answers a stop (`--then stop`: it does). As the real one it reads on only after a `compact`, which takes it 12 s.
        Some("takes-no-stop") => {
            send(ready_v2());
            negotiate(&mut input);
            let root = value("--root").expect("--root");
            std::thread::spawn(move || beat(&root));
            while let Some(frame) = read_frame(&mut input) {
                if frame["type"] == "compact" {
                    sleep(Duration::from_secs(12));
                }
                if frame["type"] != "abort" || value("--then").as_deref() == Some("stop") {
                    let data = if frame["type"] == "get_subagents" { json!({"subagents": []}) } else { json!({}) };
                    send(json!({"type": "response", "id": frame["id"], "command": frame["type"], "success": true, "data": data}));
                }
            }
        }
        // For the second look at build 17 (tests/stop_lost.rs). `--root`: a file that grows as long as this runs. `--log`: every line it was sent. `--send`: a file of
        // lines it says once it has started. `--slow`: the command it answers only after a second and a half. `--deaf-to`: commands beginning so are never
        // answered. `--takes-one`: only the first of these is answered. `--says-no`: this one is refused. `--starts-at`, `--falls-at`: at this command a turn
        // begins, or the program exits with 1. `--reads-no-more`: it leaves its input open and takes nothing from it. `--child`: a program in its group that does not end when asked to.
        #[cfg(unix)]
        Some("second-look") => {
            if value("--ignore-end").is_some() {
                unsafe { libc::signal(libc::SIGTERM, libc::SIG_IGN) };
                beat(&value("--root").expect("--root"));
            }
            send(ready_v2());
            negotiate(&mut input);
            if let Some(path) = value("--child") {
                let me = std::env::current_exe().unwrap();
                let mut child = std::process::Command::new(me);
                child.args(["--scenario", "second-look", "--ignore-end", "yes", "--root", &path]);
                child.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn().unwrap();
            }
            let root = value("--root").expect("--root");
            std::thread::spawn(move || beat(&root));
            let mut log = std::fs::File::create(value("--log").expect("--log")).unwrap();
            let answer = |frame: &Value| {
                let command = frame["type"].as_str().unwrap_or_default();
                let data = match command {
                    "get_available_commands" => json!({"commands": [{"name": "plan", "source": "file"}]}),
                    "prompt" => json!({"agentInvoked": true}),
                    "cancel_subagent" => json!({"cancelled": true}),
                    _ => json!({}),
                };
                json!({"type": "response", "id": frame["id"], "command": command, "success": true, "data": data})
            };
            let (mut seen, mut taken) = (0, false);
            while let Some(frame) = read_frame(&mut input) {
                writeln!(log, "{frame}").unwrap();
                let command = frame["type"].as_str().unwrap_or_default().to_owned();
                let again = value("--takes-one").as_deref() == Some(&command) && std::mem::replace(&mut taken, true);
                if frame["type"] != "extension_ui_response" && !again && !value("--deaf-to").is_some_and(|p| command.starts_with(&p)) {
                    let words = if value("--says-no").as_deref() == Some(&command) {
                        json!({"type": "response", "id": frame["id"], "command": command, "success": false, "error": "nothing is running"})
                    } else {
                        answer(&frame)
                    };
                    if value("--slow").as_deref() == Some(&command) {
                        std::thread::spawn(move || {
                            sleep(Duration::from_millis(1500));
                            send(words);
                        });
                    } else {
                        send(words);
                    }
                }
                if value("--starts-at").as_deref() == Some(&command) {
                    send(json!({"type": "agent_start"}));
                }
                if value("--falls-at").as_deref() == Some(&command) {
                    std::process::exit(1);
                }
                seen += 1;
                if seen == 2 {
                    for line in value("--send").map(|p| std::fs::read_to_string(p).unwrap()).unwrap_or_default().lines() {
                        send(serde_json::from_str(line).unwrap());
                    }
                    while value("--reads-no-more").is_some() {
                        sleep(Duration::from_secs(1));
                    }
                }
            }
        }
        // A blocking dialog before `ready`, which only the host's early responder can answer.
        Some("dialog-before-ready") => {
            send(
                json!({"type": "extension_ui_request", "id": "d1", "method": "select", "title": "Trust this project?", "options": ["Yes", "No"]}),
            );
            expect_cancel(&mut input, "d1", 3);
            send(ready_v2());
            negotiate(&mut input);
            until_eof(&mut input);
        }
        // Dialogs after `ready`: the host answers the approvals its policy covers and passes the rest to the person.
        Some("dialogs") => {
            let root = value("--root").expect("--root");
            send(ready_v2());
            negotiate(&mut input);
            let approval = |id: &str, title: String| {
                json!({"type": "extension_ui_request", "id": id, "method": "select", "title": title,
                    "options": ["Approve", "Approve for this session", "Deny"], "approval": true, "toolCallId": format!("call-{id}")})
            };
            let expect = |input: &mut dyn BufRead, id: &str, want: Value, code: i32| {
                match std::iter::from_fn(|| read_frame(input))
                    // The host may send its own housekeeping commands meanwhile; only dialog replies matter here.
                    .find(|frame| {
                        frame["type"] == "extension_ui_response" || frame["type"] == "ready"
                    }) {
                    Some(frame)
                        if frame["type"] == "extension_ui_response"
                            && frame["id"] == id
                            && want
                                .as_object()
                                .unwrap()
                                .iter()
                                .all(|(k, v)| &frame[k] == v) => {}
                    other => {
                        eprintln!("dialog {id}: wanted {want}, got {other:?}");
                        exit(code)
                    }
                }
            };
            // 1. A write inside the project: asked like any other change while asking before changes (R4: no tool is judged by its path).
            send(approval(
                "a1",
                format!("Allow tool: write\nPath: {root}/notes.txt\nContent:\nhi"),
            ));
            expect(&mut input, "a1", json!({"value": "Approve"}), 10);
            // 2. A write outside the project goes to the person too, who denies it.
            send(approval(
                "a2",
                "Allow tool: write\nPath: /etc/hosts\nContent:\nhi".into(),
            ));
            expect(&mut input, "a2", json!({"value": "Deny"}), 11);
            // 3. A command always goes to the person, who approves it.
            send(approval("a3", "Allow tool: bash\nCommand: ls".into()));
            expect(&mut input, "a3", json!({"value": "Approve"}), 12);
            // 4-6. Ordinary dialogs.
            send(
                json!({"type": "extension_ui_request", "id": "c1", "method": "confirm", "title": "Continue?", "message": "Really?"}),
            );
            expect(&mut input, "c1", json!({"confirmed": true}), 13);
            send(
                json!({"type": "extension_ui_request", "id": "i1", "method": "input", "title": "Name?", "secret": true}),
            );
            expect(&mut input, "i1", json!({"cancelled": true}), 14);
            send(
                json!({"type": "extension_ui_request", "id": "s1", "method": "select", "title": "Pick", "options": ["x", "y"]}),
            );
            expect(&mut input, "s1", json!({"value": "y"}), 15);
            // 6b. A form (the `ask` tool): answered with submitted data.
            send(
                json!({"type": "extension_ui_request", "id": "f1", "method": "form", "html": "<form><input name=\"color\"></form>"}),
            );
            expect(&mut input, "f1", json!({"data": {"color": "red"}}), 17);
            // 7. A dialog type the host cannot show yet is cancelled, not left hanging.
            send(
                json!({"type": "extension_ui_request", "id": "k1", "method": "ask", "questions": []}),
            );
            expect(&mut input, "k1", json!({"cancelled": true}), 16);
            until_eof(&mut input);
        }
        // Every kind of question the engine asks, answered one by one: the exact reply of each is checked.
        Some("dialog-kinds") => {
            send(ready_v2());
            negotiate(&mut input);
            // The host opts in to the engine's own questions at start-up.
            let mut opted_in = false;
            for _ in 0..8 {
                let Some(frame) = read_frame(&mut input) else { break };
                if frame["type"] == "set_ask_dialog" && frame["enabled"] == true {
                    send(json!({"type": "response", "id": frame["id"], "command": "set_ask_dialog", "success": true, "data": {"enabled": true}}));
                    opted_in = true;
                    break;
                }
            }
            if !opted_in {
                eprintln!("the host never sent set_ask_dialog");
                exit(29)
            }
            let expect = |input: &mut dyn BufRead, id: &str, want: Value, code: i32| {
                match std::iter::from_fn(|| read_frame(input)).find(|frame| frame["type"] == "extension_ui_response") {
                    Some(frame) if frame["id"] == id && want.as_object().unwrap().iter().all(|(k, v)| &frame[k] == v) => {}
                    other => {
                        eprintln!("dialog {id}: wanted {want}, got {other:?}");
                        exit(code)
                    }
                }
            };
            // A checkbox list: a press toggles; the engine asks again with the new ticks; the last option is the action.
            let checkbox = |id: &str, checked: Value| {
                json!({"type": "extension_ui_request", "id": id, "method": "select", "title": "Pick /Users/quinn/Documents/plan.txt files",
                    "options": ["Alpha", "Beta", "Done selecting"], "optionDetails": [{"description": "the first, token=sk-live-abcdef1234567890"}, {"description": "the second"}],
                    "selectionMarker": "checkbox", "checkedIndices": checked, "markableCount": 2})
            };
            send(checkbox("k1", json!([0])));
            expect(&mut input, "k1", json!({"value": "Beta"}), 20);
            send(checkbox("k2", json!([0, 1])));
            expect(&mut input, "k2", json!({"value": "Done selecting"}), 21);
            // A radio list that starts on its second option, dismissed.
            send(json!({"type": "extension_ui_request", "id": "r1", "method": "select", "title": "Which?", "options": ["One", "Two"],
                "selectionMarker": "radio", "initialIndex": 1, "markableCount": 2}));
            expect(&mut input, "r1", json!({"cancelled": true}), 22);
            // A confirmation answered no; another dismissed.
            send(json!({"type": "extension_ui_request", "id": "c1", "method": "confirm", "title": "Delete it?", "message": "This cannot be undone."}));
            expect(&mut input, "c1", json!({"confirmed": false}), 23);
            send(json!({"type": "extension_ui_request", "id": "c2", "method": "confirm", "title": "Again?", "message": "Sure?"}));
            expect(&mut input, "c2", json!({"cancelled": true}), 24);
            // A text answer with a hint; a secret one dismissed.
            send(json!({"type": "extension_ui_request", "id": "i1", "method": "input", "title": "Name?", "placeholder": "your name"}));
            expect(&mut input, "i1", json!({"value": "Quinn"}), 25);
            send(json!({"type": "extension_ui_request", "id": "i2", "method": "input", "title": "Token?", "secret": true}));
            expect(&mut input, "i2", json!({"cancelled": true}), 26);
            // The editor: a text that starts filled in, edited; and dismissed.
            send(json!({"type": "extension_ui_request", "id": "e1", "method": "editor", "title": "Edit the note", "prefill": "first draft"}));
            expect(&mut input, "e1", json!({"value": "second draft"}), 27);
            send(json!({"type": "extension_ui_request", "id": "e2", "method": "editor", "title": "Edit again", "prefill": "x"}));
            expect(&mut input, "e2", json!({"cancelled": true}), 28);
            // The engine's own questions: one single choice with a recommendation, one multiple choice, free text beside both.
            send(json!({"type": "extension_ui_request", "id": "q1", "method": "ask", "timeout": 30000, "questions": [
                {"id": "size", "question": "Which size for /Users/quinn/Documents/plan.txt?", "header": "Size", "multi": false, "recommended": 1,
                 "options": [{"label": "Small", "description": "fast"}, {"label": "Large", "description": "slow, key sk-live-abcdef1234567890", "preview": "20 rows"}]},
                {"id": "extras", "question": "Which extras?", "multi": true, "options": [{"label": "Chart"}, {"label": "Table"}]}]}));
            expect(&mut input, "q1", json!({"answers": [
                {"id": "size", "selectedOptions": ["Large"]}, {"id": "extras", "selectedOptions": ["Chart", "Table"], "customInput": "and a legend"}]}), 30);
            send(json!({"type": "extension_ui_request", "id": "q2", "method": "ask", "questions": [{"id": "a", "question": "Sure?", "multi": false, "options": [{"label": "Yes"}]}]}));
            expect(&mut input, "q2", json!({"cancelled": true}), 31);
            until_eof(&mut input);
        }
        // Asks what the file `--asks` holds (one frame a line; `{"wait": ms}` is a pause) and writes down every answer it is given (`--told`).
        Some("asks") => {
            send(ready_v2());
            negotiate(&mut input);
            while let Some(frame) = read_frame(&mut input) {
                if frame["type"] == "set_ask_dialog" {
                    send(json!({"type": "response", "id": frame["id"], "command": "set_ask_dialog", "success": true, "data": {"enabled": true}}));
                    break;
                }
            }
            for line in std::fs::read_to_string(value("--asks").expect("--asks")).unwrap().lines() {
                let frame: Value = serde_json::from_str(line).unwrap();
                match frame["wait"].as_u64() {
                    Some(ms) => sleep(Duration::from_millis(ms)),
                    None => send(frame),
                }
            }
            let told = value("--told").expect("--told");
            while let Some(frame) = read_frame(&mut input) {
                if frame["type"] == "extension_ui_response" {
                    let old = std::fs::read_to_string(&told).unwrap_or_default();
                    std::fs::write(&told, format!("{old}{frame}\n")).unwrap();
                }
            }
        }
        // Ignores EOF on stdin: the host must escalate and report the stop as forced.
        Some("ignores-eof") => {
            send(ready_v2());
            negotiate(&mut input);
            loop {
                sleep(Duration::from_secs(60));
            }
        }
        // Exits as told and leaves a program behind that holds one of its pipes (`--holds stdout|stderr`).
        Some("leaves-a-program") => {
            send(ready_v2());
            negotiate(&mut input);
            eprintln!("last words");
            let mut left = std::process::Command::new("sleep");
            left.arg("20").stdin(std::process::Stdio::null());
            if value("--holds").as_deref() == Some("stdout") { left.stderr(std::process::Stdio::null()) } else { left.stdout(std::process::Stdio::null()) };
            left.spawn().unwrap();
            until_eof(&mut input);
        }
        Some("cost") => cost_scenario(&mut input, &value),
        Some("helper-run") => helper_run_scenario(&mut input, &value),
        // Emits one event (or a broken chunk sequence) right after startup, then waits for EOF.
        Some("chunk") => {
            send(ready_v2());
            negotiate(&mut input);
            let kind = value("--kind").unwrap_or_default();
            let size = value("--size")
                .and_then(|v| v.parse().ok())
                .unwrap_or(2_000_000);
            emit_chunk_scenario(&kind, size);
            until_eof(&mut input);
        }
        other => {
            eprintln!("unknown scenario {other:?}");
            exit(64);
        }
    }
}
