//! One answer that starts five searches and three page reads at the same time, on the REAL pinned engine with a scripted model: one search is slow,
//! one search and one page fail. Each step keeps its own light and its own result, nothing is swapped, and Stop ends all of them.
//!
//! The first run is recorded and replayed like the logs of `record_scenarios.rs`; both files are left in the target folder (`tmp/tool-web-parallel*.jsonl`) and are
//! the ones in `tests/replay/`. The model, the search service and the pages are small ones of this file, because `Provider` answers a search at once and
//! always with the same three results: which result belongs to which question could not be seen.

mod common;

use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use common::*;
use lios_engine::{Profile, UiEvent, replay};
use serde_json::{Value, json};

/// Question and page `n` are named by a word nothing else has, so an answer in the wrong place shows.
const WORDS: [&str; 8] = ["amber", "basalt", "cedar", "dahlia", "ember", "fjord", "garnet", "heather"];
/// The second search takes longer than all the others together; the fourth search and the second page are refused.
const SLOW: usize = 1;
const FAILS: [usize; 2] = [3, 6];
/// In a message: every search and every page takes its time, so all of them run when Stop comes.
const ALL_SLOW: &str = "ALLSLOW";

/// The model, the search service and the pages, at one address.
fn serve() -> String {
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let own = address.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let own = own.clone();
            // ignored: the engine hangs up on what it no longer wants
            std::thread::spawn(move || { let _ = answer(stream, &own); });
        }
    });
    address
}

fn answer(stream: TcpStream, own: &str) -> std::io::Result<()> {
    let (mut out, mut input) = (stream.try_clone()?, BufReader::new(stream));
    let mut first = String::new();
    input.read_line(&mut first)?;
    let mut length = 0;
    loop {
        let mut header = String::new();
        input.read_line(&mut header)?;
        if header.trim().is_empty() { break }
        if let Some((name, value)) = header.split_once(':') && name.eq_ignore_ascii_case("content-length") { length = value.trim().parse().unwrap_or(0) }
    }
    let mut body = vec![0; length];
    input.read_exact(&mut body)?;
    let path = first.split_whitespace().nth(1).unwrap_or_default();
    let mut send = |status: &str, kind: &str, text: &str| write!(out, "HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{text}", text.len());
    if first.starts_with("POST") {
        return send("200 OK", "text/event-stream", &reply(&serde_json::from_slice(&body).unwrap_or_default(), own));
    }
    let Some(n) = WORDS.iter().position(|w| path.contains(w)) else { return send("404 Not Found", "text/plain", "") };
    let word = WORDS[n];
    if path.contains(ALL_SLOW) { std::thread::sleep(Duration::from_secs(25)) } else { std::thread::sleep(Duration::from_millis(if n == SLOW { 4_000 } else { 300 })) }
    if FAILS.contains(&n) { return send("500 Internal Server Error", "text/plain", "refused") }
    if path.starts_with("/search") {
        let results: Vec<Value> = (1..=3).map(|k| json!({"title": format!("{word} result {k}"), "url": format!("https://example.com/{word}/{k}"), "content": format!("What page {k} says about {word}.")})).collect();
        return send("200 OK", "application/json", &json!({"query": word, "number_of_results": 3, "results": results}).to_string());
    }
    send("200 OK", "text/html; charset=utf-8", &format!("<!doctype html><title>The {word} page</title><body><h1>The {word} page</h1><p>All that is known about {word} stands on this page, in one long sentence that a reader can follow.</p></body>"))
}

/// The eight calls in one message; once they have answered, a sentence.
fn reply(body: &Value, own: &str) -> String {
    let text = |m: &Value| m["content"].as_str().map_or_else(|| m["content"].to_string(), str::to_owned);
    let messages = body["messages"].as_array().cloned().unwrap_or_default();
    let asked = messages.iter().rev().find(|m| m["role"] == "user").map(text).unwrap_or_default();
    let calls = body["tools"].as_array().is_some_and(|t| !t.is_empty()) && messages.last().is_some_and(|m| m["role"] == "user") && asked.contains("LOOKUP");
    let delta = |delta: Value, finish: Value| format!("data: {}\n\n", json!({"id": "c", "object": "chat.completion.chunk", "created": 1, "model": "lios-fixture", "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}));
    if !calls {
        return delta(json!({"role": "assistant", "content": "Amber and garnet agree."}), Value::Null) + &delta(json!({}), json!("stop")) + "data: [DONE]\n\n";
    }
    let slow = if asked.contains(ALL_SLOW) { ALL_SLOW } else { "" };
    let turn = messages.len();
    let calls = WORDS.iter().enumerate().map(|(n, word)| {
        let (name, arguments) = if n < 5 { ("web_search", json!({"query": format!("{word} {slow}").trim()})) } else { ("read", json!({"path": format!("{own}/page{slow}/{word}")})) };
        delta(json!({"role": "assistant", "tool_calls": [{"index": n, "id": format!("call_{turn}_{n}"), "type": "function", "function": {"name": name, "arguments": arguments.to_string()}}]}), Value::Null)
    });
    calls.collect::<String>() + &delta(json!({}), json!("tool_calls")) + "data: [DONE]\n\n"
}

/// The model and the search service of this file instead of the shared ones.
fn point_at(profile: &Profile, address: &str) {
    let models = profile.root().join("config/agent/models.yml");
    let text = std::fs::read_to_string(&models).unwrap();
    let from = text.find("http://").unwrap();
    let to = from + text[from..].find("/v1").unwrap();
    std::fs::write(&models, format!("{}{address}{}", &text[..from], &text[to..])).unwrap();
    std::fs::write(profile.root().join("config/agent/config.yml"), format!("searxng:\n  endpoint: {address}\nproviders:\n  webKeyless: false\n")).unwrap();
}

/// The place in [`WORDS`] a call asks for.
fn asked_for(args: &str) -> usize {
    WORDS.iter().position(|w| args.contains(w)).unwrap_or_else(|| panic!("a call nobody made: {args}"))
}

fn kept(name: &str) -> PathBuf {
    Path::new(env!("CARGO_TARGET_TMPDIR")).join(name)
}

/// What the window is told, step by step, must hold for what the live pump sent and for what the recording gives again.
fn each_step_has_its_own(events: &[Value]) -> Vec<String> {
    let of = |kind: &str| events.iter().enumerate().filter(move |(_, e)| e["kind"] == kind).map(|(at, e)| (at, e.clone())).collect::<Vec<_>>();
    let (starts, ends) = (of("toolStart"), of("toolEnd"));
    let mut red = vec![];
    let order: Vec<usize> = starts.iter().map(|(_, e)| asked_for(&e["view"]["args"].to_string())).collect();
    if order != (0..8).collect::<Vec<_>>() { red.push(format!("the steps start in another order than they were asked for: {order:?}")) }
    if ends.len() != 8 { red.push(format!("{} of 8 steps ended", ends.len())) }
    if let (Some(last), Some(first)) = (starts.last(), ends.first()) && last.0 > first.0 { red.push("a step ended before the last one had started: they do not run at the same time".into()) }
    for (_, start) in &starts {
        let n = asked_for(&start["view"]["args"].to_string());
        let mine: Vec<&Value> = ends.iter().filter(|(_, e)| e["id"] == start["id"]).map(|(_, e)| e).collect();
        let [end] = mine[..] else { red.push(format!("{} ended {} times", WORDS[n], mine.len())); continue };
        let result = end["view"]["result"].to_string();
        for (k, word) in WORDS.iter().enumerate() {
            if k != n && result.contains(word) { red.push(format!("{} holds what belongs to {word}", WORDS[n])) }
        }
        if FAILS.contains(&n) {
            // Of a refused search and of a page that does not open the engine says "no error"; its details say it (src/chat/webSteps.ts, `cameBack`).
            let details = &end["view"]["result"]["details"];
            if end["isError"] != true && details["method"] != "failed" && !details["error"].is_string() { red.push(format!("{} was refused and does not say so: {result}", WORDS[n])) }
        } else {
            if end["isError"] != false { red.push(format!("{} failed: {result}", WORDS[n])) }
            if !result.contains(WORDS[n]) { red.push(format!("{} has not its own result: {result}", WORDS[n])) }
        }
    }
    if ends.last().is_some_and(|(_, e)| starts.iter().find(|(_, s)| s["id"] == e["id"]).is_none_or(|(_, s)| asked_for(&s["view"]["args"].to_string()) != SLOW)) { red.push("the slow search was not the last to end".into()) }
    red
}

#[test]
fn eight_steps_at_once_keep_their_own_light_and_result_and_stop_ends_them_all() {
    if engine().is_none() { return }
    let log = kept("tool-web-parallel.jsonl");
    // SAFETY: the only test of this file, before the engine and its threads begin.
    unsafe { std::env::set_var("LIOS_RECORD_FRAMES", &log) };
    let Some(w) = world("web-parallel", false, |profile, _, _| point_at(profile, &serve())) else { return };
    w.permissions.act_on_its_own(true);
    let turn = w.run("Please LOOKUP these eight at once.", approve);
    let live: Vec<Value> = turn.events.iter().map(|e| serde_json::to_value(e).unwrap()).collect();
    for e in live.iter().filter(|e| matches!(e["kind"].as_str(), Some("toolStart" | "toolEnd"))) { println!("{}", e.to_string().chars().take(420).collect::<String>()) }
    let mut red = each_step_has_its_own(&live);

    // Stop, while all eight run.
    let handle = w.process.handle();
    let running = std::thread::spawn({
        let handle = handle.clone();
        move || handle.prompt(&format!("Please LOOKUP them again, {ALL_SLOW}."), Duration::from_secs(60))
    });
    let mut open: Vec<String> = vec![];
    while open.len() < 8 {
        match w.events.recv_timeout(Duration::from_secs(30)).expect("the eight steps never all ran") {
            UiEvent::ToolStart { id, .. } => open.push(id),
            UiEvent::ToolEnd { name, view, .. } => panic!("{name} ended before Stop: {view:?}"),
            UiEvent::Dialog { id, dialog } => handle.answer_dialog(&id, approve(&dialog)).unwrap(),
            _ => {}
        }
    }
    std::thread::sleep(Duration::from_secs(1));
    let stopped = Instant::now();
    handle.abort().unwrap();
    let outcome = running.join().unwrap().unwrap();
    if outcome.status.as_deref() != Some("aborted") { red.push(format!("Stop: the turn ended as {:?}", outcome.status)) }
    if stopped.elapsed() > Duration::from_secs(8) { red.push(format!("Stop took {:?}", stopped.elapsed())) }
    while let Ok(event) = w.events.recv_timeout(Duration::from_secs(2)) {
        if let UiEvent::ToolEnd { id, is_error, .. } = event {
            println!("after Stop: {id} ended, error {is_error}");
            open.retain(|o| *o != id);
            if !is_error { red.push(format!("a stopped step {id} says it is done")) }
        }
    }
    if !open.is_empty() { red.push(format!("Stop left {} of 8 steps running: {open:?}", open.len())) }
    drop(handle);
    w.finish();

    // The recording says the same.
    std::thread::sleep(Duration::from_millis(500));
    let replayed = replay::replay(&std::fs::read_to_string(&log).unwrap(), Path::new("/replay/project")).unwrap();
    let lines: Vec<Value> = replayed.iter().map(|t| t.line()).collect();
    std::fs::write(kept("tool-web-parallel.ui.jsonl"), lines.iter().map(|l| format!("{l}\n")).collect::<String>()).unwrap();
    let events: Vec<Value> = lines.iter().map(|l| l["event"].clone()).collect();
    let first = events.iter().position(|e| e["kind"] == "promptResult").map_or(0, |at| at + 1);
    red.extend(each_step_has_its_own(&events[..first]).into_iter().map(|r| format!("the recording: {r}")));
    assert!(red.is_empty(), "{red:#?}");
}
