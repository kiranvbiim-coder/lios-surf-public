//! Record and replay (docs/design/REPLAY.md): the logs in `tests/replay/` were recorded from the real engine with the scripted model; here each is
//! fed through the pump's own projection and the window events are compared with the golden file next to it, so any change to what the window is
//! sent for a real engine frame shows up as a diff. No engine, no model, no window: it runs in about a second.
//!
//! After a deliberate projection change: `LIOS_BLESS=1 cargo test -p lios-testkit --test replay_logs`, read the diff of `tests/replay/*.ui.jsonl`.

use std::path::{Path, PathBuf};

use lios_engine::{redact::redact_with_home, replay};
use serde_json::Value;

fn dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/replay")
}

struct Entry {
    id: String,
    expects: Vec<String>,
    rows: Vec<String>,
}

fn entries() -> Vec<Entry> {
    let manifest: Value = serde_json::from_str(&std::fs::read_to_string(dir().join("manifest.json")).unwrap()).unwrap();
    let list = |v: &Value, k: &str| v[k].as_array().unwrap_or_else(|| panic!("{k}")).iter().map(|s| s.as_str().unwrap().to_owned()).collect::<Vec<_>>();
    manifest["logs"].as_array().unwrap().iter().map(|e| Entry { id: e["id"].as_str().unwrap().to_owned(), expects: list(e, "expects"), rows: list(e, "rows") }).collect()
}

fn log_of(id: &str) -> String {
    std::fs::read_to_string(dir().join(format!("{id}.jsonl"))).unwrap_or_else(|e| panic!("{id}.jsonl: {e}"))
}

fn lines_of(log: &str) -> Vec<String> {
    replay::replay(log, Path::new("/replay/project")).expect("the log replays").iter().map(|t| serde_json::to_string(&t.line()).unwrap()).collect()
}

/// Whole words, lower-cased (`-`, `_`, `/` and the rest cut words).
fn words(text: &str) -> impl Iterator<Item = String> + '_ {
    text.split(|c: char| !c.is_ascii_alphanumeric()).filter(|w| !w.is_empty()).map(str::to_ascii_lowercase)
}

/// What no window event and no committed log may hold.
fn forbidden(text: &str) -> Vec<&'static str> {
    let mut found = Vec::new();
    if words(text).any(|w| w == "omp") || text.to_ascii_lowercase().contains("oh-my-pi") {
        found.push("the engine's name");
    }
    for (needle, what) in [("/Users/", "a home folder"), ("/home/", "a home folder"), ("/var/folders", "a temp folder"), ("/private/var", "a temp folder"), ("C:\\\\Users", "a home folder")] {
        if text.contains(needle) {
            found.push(what);
        }
    }
    found
}

#[test]
fn every_log_replays_to_its_golden_window_events() {
    let bless = std::env::var_os("LIOS_BLESS").is_some();
    for entry in entries() {
        let lines = lines_of(&log_of(&entry.id));
        let golden = dir().join(format!("{}.ui.jsonl", entry.id));
        let text = lines.join("\n") + "\n";
        if bless {
            std::fs::write(&golden, &text).unwrap();
            continue;
        }
        let want = std::fs::read_to_string(&golden).unwrap_or_else(|_| panic!("{}: no golden file; run with LIOS_BLESS=1 once and review it", entry.id));
        if want != text {
            let (a, b): (Vec<&str>, Vec<&str>) = (want.lines().collect(), text.lines().collect());
            let at = (0..a.len().max(b.len())).find(|i| a.get(*i) != b.get(*i)).unwrap_or(0);
            panic!(
                "{}: the window events changed at event {at} ({} golden, {} now)\n golden: {}\n now:    {}\nIf this is the intended change: LIOS_BLESS=1 cargo test -p lios-testkit --test replay_logs",
                entry.id,
                a.len(),
                b.len(),
                a.get(at).unwrap_or(&"(none)"),
                b.get(at).unwrap_or(&"(none)")
            );
        }
        // And what the replay is for: the events the row group needs are there.
        let kinds: Vec<String> = lines.iter().map(|l| serde_json::from_str::<Value>(l).unwrap()["event"]["kind"].as_str().unwrap().to_owned()).collect();
        for expected in &entry.expects {
            assert!(kinds.contains(expected), "{}: the replay has no {expected} event; it has {kinds:?}", entry.id);
        }
    }
}

#[test]
fn no_window_event_and_no_log_holds_a_secret_a_home_folder_or_the_engines_name() {
    for entry in entries() {
        let log = log_of(&entry.id);
        let shown = lines_of(&log).join("\n");
        for (what, text) in [("the replayed window events", &shown), ("the log itself", &log)] {
            let found = forbidden(text);
            assert!(found.is_empty(), "{}: {what} hold {found:?}", entry.id);
            // The host's own secret rules find nothing left to hide (a log is masked as it is written; the window events as they are made).
            for (n, line) in text.lines().enumerate() {
                let line = without_picture_bytes(line);
                assert_eq!(redact_with_home(&line, Some("/Users/quinn")), line, "{}: {what}, line {}: something that looks like a secret", entry.id, n + 1);
            }
        }
    }
}

/// The line without the bytes of its pictures: letters and figures at random are no secret, and look like one.
fn without_picture_bytes(line: &str) -> String {
    let mut parts = line.split("\"data\":\"");
    let first = parts.next().unwrap_or_default().to_owned();
    parts.fold(first, |out, part| {
        let bytes = part.find(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '+' | '/' | '='))).unwrap_or(part.len());
        out + "\"data\":\"" + if bytes >= 100 { &part[bytes..] } else { part }
    })
}

/// The log with some streamed reasoning pieces swapped for others (same frame shapes, other words).
fn swap_thinking_deltas(log: &str, swaps: &[(&str, &str)]) -> String {
    log.lines()
        .map(|line| {
            let mut value: Value = serde_json::from_str(line).unwrap();
            if let Some(event) = value.pointer_mut("/frame/assistantMessageEvent") {
                if event["type"] == "thinking_delta" {
                    for (from, to) in swaps {
                        if event["delta"] == *from {
                            event["delta"] = Value::String((*to).to_owned());
                        }
                    }
                }
            }
            value.to_string()
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// A log cannot hold a secret (it is masked as it is written), so the replay's masking is proved by putting secrets into real frames:
/// the shapes are the recorded ones; only some words are swapped. A secret cut over two streamed pieces is the hard case.
#[test]
fn secrets_put_into_real_frames_do_not_reach_the_window() {
    const KEY: &str = "sk-proj-abcdefghijklmnopqrstuvwxyz012345";
    let bash = log_of("bash-step").replace("hello from the step", "Authorization: Bearer tok_ABCDEFGH12345678xyz /Users/zed_user/secretplan/plan.txt omp oh-my-pi");
    let reasoning = swap_thinking_deltas(&log_of("streaming-reasoning"), &[("consider ", "sk-proj-abcdefghijkl"), ("what ", "mnopqrstuvwxyz012345 ")]);
    let form = log_of("ask-form").replace("Which size?", "Which size for sk-proj-abcdefghijklmnopqrstuvwxyz012345 in /Users/zed_user/secretplan/plan.txt?");
    for (name, log) in [("bash-step", bash), ("streaming-reasoning", reasoning), ("ask-form", form)] {
        let shown = lines_of(&log).join("\n");
        for leak in [KEY, "tok_ABCDEFGH12345678xyz", "zed_user", "mnopqrstuvwxyz012345", "sk-proj"] {
            assert!(!shown.contains(leak), "{name}: {leak} reached the window events");
        }
        assert!(forbidden(&shown).is_empty(), "{name}: {:?}", forbidden(&shown));
    }
    // Control: the swap really put the pieces into the frames (else the check above proves nothing).
    assert!(swap_thinking_deltas(&log_of("streaming-reasoning"), &[("consider ", "sk-proj-abcdefghijkl")]).contains(r#""delta":"sk-proj-abcdefghijkl""#));
}

#[test]
fn replaying_twice_gives_the_same_events() {
    for entry in entries() {
        let log = log_of(&entry.id);
        assert_eq!(lines_of(&log), lines_of(&log), "{}", entry.id);
    }
}

/// The mapping in the manifest and the `proof` column of the parity table say the same thing.
#[test]
fn the_parity_table_names_the_replay_that_proves_each_row() {
    let table = std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/design/PARITY-TABLE.md")).unwrap();
    // (section number, first cell, proof cell) for every table row with seven cells.
    let mut section = 0u32;
    let mut rows: Vec<(u32, String, String)> = Vec::new();
    for line in table.lines() {
        if let Some(rest) = line.strip_prefix("## ") {
            section = rest.split('.').next().and_then(|n| n.trim().parse().ok()).unwrap_or(0);
        } else if line.starts_with("| ") {
            let cells: Vec<&str> = line.trim().trim_matches('|').split('|').map(str::trim).collect();
            if cells.len() == 7 {
                rows.push((section, cells[0].to_owned(), cells[5].to_owned()));
            }
        }
    }
    for entry in entries() {
        for spec in &entry.rows {
            let (want_section, name) = match spec.split_once(':') {
                Some((n, rest)) if n.chars().all(|c| c.is_ascii_digit()) => (n.parse::<u32>().ok(), rest),
                _ => (None, spec.as_str()),
            };
            let found: Vec<_> = rows.iter().filter(|(s, first, _)| first == name && want_section.is_none_or(|w| w == *s)).collect();
            assert_eq!(found.len(), 1, "{}: the row `{spec}` must be in the parity table exactly once (found {})", entry.id, found.len());
            let proof = &found[0].2;
            assert!(proof.contains(&format!("replay:{}", entry.id)), "{}: the proof cell of `{spec}` does not name replay:{}: `{proof}`", entry.id, entry.id);
        }
    }
}
