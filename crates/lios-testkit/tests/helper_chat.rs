//! A helper's own chat on the real engine: what the two ways to it deliver, and what the host makes of the one it uses. The other way (every event of every
//! helper, level `events`) says nothing of what was before, and costs in every chat, looked at or not; the file is asked for only while somebody reads.

mod common;

use std::time::{Duration, Instant};

use common::*;
use lios_engine::{EngineHandle, HistoryEntry, UiEvent};
use serde_json::{Value, json};

/// Made up for this test.
const KEY: &str = "sk-proj-abcdefghijklmnopqrstuvwxyz012345";

/// The AI starts the helper `name`, which takes `steps` one after the other and says back the end of what it was told.
fn start(name: &str, steps: &Value) -> String {
    let told = format!("STEPS:{steps}\nLook up copper with {KEY}");
    format!("STEPS:{}", json!([["task", {"context": "scripted", "tasks": [{"name": name, "solutionSpace": "the web", "task": told}]}]]))
}

/// Everything until the helper `name` is over, with `look` at each of its snapshots.
fn follow(w: &World, name: &str, message: &str, mut look: impl FnMut(&EngineHandle, &lios_engine::HelperView)) -> String {
    let handle = w.process.handle();
    handle.send_with_its_key(message); // the person means it as it is
    let asked = std::thread::spawn({ let (h, m) = (handle.clone(), message.to_owned()); move || h.prompt(&m, Duration::from_secs(90)) });
    let end = Instant::now() + Duration::from_secs(90);
    let mut over = None;
    while over.is_none() {
        assert!(Instant::now() < end, "the helper {name} did not end");
        match w.events.recv_timeout(Duration::from_millis(500)) {
            Ok(UiEvent::Dialog { id, dialog }) => handle.answer_dialog(&id, approve(&dialog)).unwrap(),
            Ok(UiEvent::Helpers { helpers }) => for h in helpers.iter().filter(|h| h.name == name) {
                look(&handle, h);
                if ["done", "stopped", "failed"].contains(&json!(h.status).as_str().unwrap()) { over = Some(h.id.clone()) }
            },
            _ => {}
        }
    }
    asked.join().unwrap().unwrap();
    over.unwrap()
}

/// What the window does with an answer: it stands in the place of everything from its first line on.
fn take(lines: &mut Vec<HistoryEntry>, chat: lios_engine::HelperChat) -> i64 {
    assert_eq!(chat.closed, None);
    lines.truncate(chat.from);
    lines.extend(chat.entries);
    chat.seen
}

fn roles(entries: &[HistoryEntry]) -> Vec<String> {
    entries.iter().map(|e| if e.role == "tool" { e.text.clone() } else { e.role.clone() }).collect()
}

#[test]
fn a_helpers_own_chat_is_read_while_it_works_and_after_masked_as_the_main_one() {
    let log = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join("helper-chat.frames.jsonl");
    // The only test of this file: nothing else reads the environment at the same time.
    unsafe { std::env::set_var("LIOS_RECORD_FRAMES", &log) };
    // The web of this test: its searches and its page.
    let web = lios_testkit::Provider::start().unwrap();
    let web_at = web.base_url().replace("/v1", "");
    let Some(w) = world("helper-chat", true, |profile, _, _| {
        std::fs::write(profile.root().join("config/agent/config.yml"), format!("searxng:\n  endpoint: {web_at}\nproviders:\n  webKeyless: false\n")).unwrap();
    }) else { return };
    w.permissions.act_on_its_own(true);
    let page = format!("{web_at}/page");
    let steps = json!([["web_search", {"query": "copper price"}], ["read", {"path": page}], ["bash", {"command": format!("sleep 2; echo {KEY}")}]]);

    // While it works its chat grows, and only what is new is an answer.
    let (mut seen, mut lines, mut while_it_works, mut went_on) = (0, Vec::new(), Vec::new(), false);
    let id = follow(&w, "First", &start("First", &steps), |h, _| {
        if let Some(chat) = h.helper_chat("First", seen).unwrap() {
            assert!(chat.seen > seen);
            went_on |= chat.from > 0;
            seen = take(&mut lines, chat);
            while_it_works.push(lines.len());
        }
    });
    assert!(while_it_works.len() >= 2 && while_it_works.is_sorted(), "{while_it_works:?}");
    let handle = w.process.handle();
    if let Some(rest) = handle.helper_chat(&id, seen).unwrap() { take(&mut lines, rest); }
    let chat = handle.helper_chat(&id, 0).unwrap().unwrap();
    assert!(went_on, "it was read from its beginning each time");
    assert_eq!(lines, chat.entries, "read piece by piece it is the same chat");
    assert_eq!(roles(&chat.entries), ["user", "web_search", "read", "bash", "assistant"]);
    assert_eq!(handle.helper_chat(&id, chat.seen).unwrap(), None, "nothing new is no answer");
    let first = &chat.entries[0].text;
    assert!(first.starts_with("STEPS:") && first.contains("Look up copper with [hidden]"), "what it was asked, without the engine's words: {first}");
    let window = serde_json::to_string(&chat).unwrap();
    assert!(!window.contains(KEY) && !window.contains("sk-proj"), "the planted key reached the window");
    let search = chat.entries[1].view.as_ref().unwrap();
    assert_eq!(search["result"]["details"]["response"]["sources"].as_array().unwrap().len(), 3, "the pages it found: {search}");
    assert!(chat.entries[4].text.contains("[hidden]"), "its answer: {}", chat.entries[4].text);
    // The same file, unmasked, does have the key: the test above can fail.
    assert!(handle.command("get_subagent_messages", json!({"subagentId": id})).unwrap().to_string().contains(KEY));

    // One that is stopped keeps what it did; one nobody knows is gone.
    let mut stopped = false;
    let id = follow(&w, "Second", &start("Second", &json!([["web_search", {"query": "zinc price"}], ["bash", {"command": "sleep 60"}]])), |h, view| {
        if !stopped && view.tool.as_deref() == Some("bash") { stopped = true; h.stop_helper(&view.id).unwrap(); }
    });
    let entries = handle.helper_chat(&id, 0).unwrap().unwrap().entries;
    assert_eq!(roles(&entries)[..3], ["user", "web_search", "bash"], "{entries:?}");
    let gone = handle.helper_chat("nobody", 0).unwrap_err().to_string();
    assert!(gone.contains("no longer there") && !gone.contains("subagent"), "{gone}");

    // A long one: what a look costs while it works, and what it costs to read all of it, as every look did before.
    for n in 0..60 {
        let line = |k: usize| format!("{n:02} {k:04} the quick brown fox jumps over the lazy dog, {}\n", n * k);
        std::fs::write(w.project.join(format!("part{n:02}.txt")), (0..800).map(line).collect::<String>()).unwrap();
    }
    let reads: Vec<Value> = (0..60).map(|n| json!(["read", {"path": format!("part{n:02}.txt")}])).collect();
    let (mut seen, mut lines, mut looks) = (0, Vec::new(), Vec::<(Duration, usize)>::new());
    let mut look = |h: &EngineHandle, id: &str| {
        let asked = Instant::now();
        let answer = h.helper_chat(id, seen).unwrap();
        let took = asked.elapsed();
        if let Some(chat) = answer {
            looks.push((took, serde_json::to_string(&chat).unwrap().len()));
            seen = take(&mut lines, chat);
        }
    };
    let id = follow(&w, "Long", &start("Long", &json!(reads)), |h, view| look(h, &view.id));
    look(&handle, &id);
    let asked = Instant::now();
    let whole = handle.helper_chat(&id, 0).unwrap().unwrap();
    let (took, size) = (asked.elapsed(), serde_json::to_string(&whole).unwrap().len());
    assert_eq!(roles(&lines), roles(&whole.entries));
    assert_eq!(roles(&lines).iter().filter(|r| *r == "read").count(), 60);
    looks.sort();
    let (middle, slowest, largest) = (looks[looks.len() / 2].0, looks.last().unwrap().0, looks.iter().map(|l| l.1).max().unwrap());
    println!("a helper of {size} bytes in the window, {} in its file: all of it {took:?}; {} looks while it worked: middle {middle:?}, slowest {slowest:?}, largest {largest} bytes", whole.seen, looks.len());
    assert!(size > 2_000_000 && looks.len() > 5 && middle * 4 < took, "{size} bytes, {} looks, {middle:?} against {took:?}", looks.len());

    // While the long one is being read, another helper's chat opens at once, and it is the one that goes on from its place.
    std::thread::scope(|scope| {
        let slow = scope.spawn(|| handle.helper_chat(&id, 0).unwrap());
        std::thread::sleep(took / 10);
        let other = handle.helper_chat("First", 0).unwrap().unwrap();
        assert!(!slow.is_finished(), "another helper's chat waited until the long one was read");
        assert_eq!(roles(&other.entries).len(), 5);
        assert_eq!(slow.join().unwrap().unwrap().entries.len(), whole.entries.len());
        assert_eq!(handle.helper_chat("First", other.seen).unwrap(), None);
    });

    // What watching a helper live rests on (`watch_helper`): the engine sends every helper's events to the host, which passes on only the watched one's.
    let before = std::fs::read_to_string(&log).unwrap().len();
    follow(&w, "Third", &start("Third", &steps), |_, _| {});
    w.finish();
    let frames = std::fs::read_to_string(&log).unwrap();
    let events: Vec<&str> = frames[before..].lines().filter(|l| l.contains("\"subagent_event\"")).collect();
    println!("level events: {} frames, {} bytes for one helper of 3 steps, looked at or not", events.len(), events.iter().map(|l| l.len()).sum::<usize>());
    assert!(events.len() > 20, "{}", events.len());
}
