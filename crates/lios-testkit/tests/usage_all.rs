//! The sums over all chats, on the REAL pinned engine: a fork copies the lines of a chat into a new file, and what was paid once stays counted once.

mod common;

use common::*;
use lios_engine::usage_days;

/// Lines in all chat files that are an answer, copies too.
fn lines(dir: &std::path::Path) -> usize {
    std::fs::read_dir(dir).unwrap().flatten().map(|e| e.path()).map(|p| if p.is_dir() { lines(&p) } else { std::fs::read_to_string(&p).unwrap_or_default().lines().filter(|l| l.contains("\"role\":\"assistant\"") && l.contains("\"usage\"")).count() }).sum()
}

#[test]
fn a_fork_counts_nothing_twice() {
    let Some(w) = world("usage-all", false, |_, _, _| {}) else { return };
    let calls = || usage_days(&w.profile).unwrap().iter().map(|d| d.calls).sum::<u64>();
    w.run("one", approve);
    w.run("two", approve);
    let before = calls();
    assert!(before >= 2, "{before}");
    let first = lines(&w.profile.sessions_dir());
    w.process.handle().command("fork", serde_json::json!({})).unwrap();
    w.run("three", approve);
    let (copied, all) = (lines(&w.profile.sessions_dir()), usage_days(&w.profile).unwrap());
    eprintln!("LINES {first} then {copied}, COUNTED {before} then {all:?}");
    assert!(copied >= 2 * first + 1, "the fork copied nothing, so this proves nothing: {first} then {copied}");
    assert_eq!(calls(), before + 1);
    assert!(all.iter().all(|d| !d.folder.is_empty() && !d.model.is_empty() && !d.folder.contains('/')), "{all:?}");
    w.finish();
}
