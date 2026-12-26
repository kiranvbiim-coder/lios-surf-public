//! The key of a person's own endpoint and the real engine: nothing that runs inside it, or beside it, finds the key; the endpoint still gets it.
//! Needs the staged engine; LIOS_SKIP_REAL_ENGINE=1 skips knowingly.

mod common;

use std::path::Path;

use common::{approve, world};
use serde_json::json;

const KEY: &str = "synthetic-not-a-secret";

fn everything_under(dir: &Path, found: &mut Vec<String>) {
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = e.path();
        if e.file_type().is_ok_and(|t| t.is_dir()) {
            everything_under(&p, found);
        } else if e.metadata().is_ok_and(|m| m.is_file() && m.len() < 20_000_000) && std::fs::read(&p).is_ok_and(|b| b.windows(KEY.len()).any(|w| w == KEY.as_bytes())) {
            found.push(p.display().to_string());
        }
    }
}

#[test]
fn neither_the_code_tool_nor_a_command_finds_the_key_and_the_endpoint_gets_it() {
    let Some(w) = world("key-wall", false, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let said = |name: &str| w.outside.join(name);
    // The code tool runs inside the engine's own process (JavaScript) and in a child of it (Python).
    let js = format!("await Bun.write({}, JSON.stringify([process.env, Bun.env, process.argv]))", json!(said("js.txt")));
    let py = format!("import os; open({}, 'w').write(repr(dict(os.environ)))", json!(said("py.txt")));
    // A command that takes our curtain away and looks into every program above it.
    let up = format!("p=$$; while [ \"$p\" -gt 1 ]; do ps eww -o command= -p $p; cat /proc/$p/environ 2>/dev/null | tr '\\0' ' '; p=$(ps -o ppid= -p $p | tr -d ' '); done > '{}' 2>&1", said("up.txt").display());
    w.run(&format!("Please TOOLCALL:call:eval {}", json!({"language": "js", "code": js})), approve);
    w.run(&format!("Please TOOLCALL:call:eval {}", json!({"language": "py", "code": py})), approve);
    w.run(&format!("Please TOOLCALL:bash:{up}"), approve);
    for name in ["js.txt", "py.txt", "up.txt"] {
        let text = std::fs::read_to_string(said(name)).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert!(text.len() > 200, "{name} looked at something: {text}");
        assert!(!text.contains(KEY), "{name} holds the key");
    }
    assert!(std::fs::read_to_string(said("js.txt")).unwrap().contains("lios-run-"), "the code tool did see what the engine has instead of the key, so the look was a real one");
    let requests = w.provider.requests();
    let asked: Vec<_> = requests.iter().filter(|r| r.method == "POST").collect();
    assert!(asked.len() >= 6 && asked.iter().all(|r| r.authorization.as_deref() == Some(&format!("Bearer {KEY}"))), "the endpoint got its key every time");
    let mut found = Vec::new();
    everything_under(&w.root, &mut found);
    assert!(found.is_empty(), "the key stands in {found:?}");
    w.finish();
}

/// The word outlives nothing: what a program took along from the chat is worth nothing once the chat has ended.
#[test]
fn what_was_taken_from_a_chat_is_worthless_after_it() {
    let Some(w) = world("key-after", false, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let taken = w.outside.join("taken.txt");
    w.run(&format!("Please TOOLCALL:call:eval {}", json!({"language": "js", "code": format!("await Bun.write({}, Object.values(process.env).find(v => v.startsWith('lios-run-')))", json!(taken))})), approve);
    let word = std::fs::read_to_string(&taken).expect("the code ran");
    let address = lios_engine::key_wall::address(&w.provider.base_url()).unwrap();
    let ask = || {
        let out = std::process::Command::new("curl").args(["-s", "-o", "/dev/null", "-w", "%{http_code}", "-H", &format!("Authorization: Bearer {word}"), &format!("{address}/models")]).output().unwrap();
        String::from_utf8_lossy(&out.stdout).into_owned()
    };
    assert_ne!(ask(), "401", "while the chat is open the word is good");
    let _ = w.process.shutdown(std::time::Duration::from_secs(15));
    assert_eq!(ask(), "401");
}

/// SECURITY.md, the rows of what the app itself starts, while a chat with an own endpoint is open. Pages, folders, a Suite's panel, git, `ps`, `lsof` and
/// `osascript` get the app's own environment as it is: it holds neither our settings nor the key, nor the word that stands for it. A Suite's check, its first
/// start and the move of its data get the environment of the profile: our settings, and neither the key nor the word.
#[test]
fn what_the_app_itself_starts_is_handed_no_key() {
    let Some(w) = world("key-app", false, |_, _, _| {}) else { return };
    w.run("hello", approve);
    assert!(w.provider.requests().iter().any(|r| r.authorization.as_deref() == Some(&format!("Bearer {KEY}"))), "a key is in use, or this proves nothing");
    let secret = |value: &str| value.contains(KEY) || value.contains("lios-run-");
    let program = if cfg!(windows) { ("cmd", vec!["/c", "set"]) } else { ("/usr/bin/env", vec![]) };
    let handed = std::process::Command::new(program.0).args(program.1).output().unwrap();
    let handed = String::from_utf8_lossy(&handed.stdout).into_owned();
    assert!(handed.lines().count() > 3 && !secret(&handed), "a program the app starts is handed a key");
    let ours = w.profile.overrides();
    let of_ours = |name: &str, value: &str| ours.iter().any(|(n, v)| n == name && v == value);
    assert!(!handed.lines().filter_map(|line| line.split_once('=')).any(|(name, value)| of_ours(name, value)), "a program the app starts works in this app's folders");
    let of_a_suite = w.profile.environment();
    assert!(ours.iter().all(|one| of_a_suite.contains(one)), "a Suite's check gets our settings");
    assert!(!of_a_suite.iter().any(|(_, value)| secret(&value.to_string_lossy())), "a Suite's check is handed a key");
    w.finish();
}
