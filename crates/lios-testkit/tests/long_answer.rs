//! A long answer costs what its length costs, not the square of it: the engine sends each piece once (H14).
//! These run the REAL pinned engine against the scripted model.

mod common;

use common::*;
use lios_engine::UiEvent;
use std::time::Instant;

#[test]
fn twice_the_answer_takes_about_twice_the_time_and_arrives_whole() {
    let Some(w) = world("long-answer", false, |_, _, _| {}) else { return };
    let mut took = Vec::new();
    for bytes in [100_000usize, 200_000, 400_000] {
        let begun = Instant::now();
        let turn = w.run(&format!("BIGREPLY:{bytes}:40"), approve);
        took.push(begun.elapsed().as_secs_f64());
        let shown: usize = turn.events.iter().map(|e| if let UiEvent::AssistantDelta { text, .. } = e { text.len() } else { 0 }).sum();
        let ids: std::collections::HashSet<_> = turn.events.iter().filter_map(|e| if let UiEvent::AssistantDelta { message_id, .. } = e { Some(message_id.as_deref()) } else { None }).collect();
        assert!(ids.len() == 1 && !ids.contains(&None), "every piece names its message, the window tells them apart by it: {ids:?}");
        assert!(shown >= bytes, "{shown} of {bytes} bytes came");
        assert_eq!(turn.events.iter().filter(|e| matches!(e, UiEvent::PromptResult { status, .. } if status == "completed")).count(), 1);
    }
    eprintln!("seconds for 100, 200 and 400 KB in pieces of 40 bytes: {took:?}");
    assert!(took[2] < took[1] * 3.0 + 1.0, "the time grows faster than the answer: {took:?}");
    w.finish();
}

/// Bytes this process has read, and its time on the processor in seconds. The engine's pipe is nearly all it reads.
#[cfg(target_os = "linux")]
fn used() -> (u64, f64) {
    let io = std::fs::read_to_string("/proc/self/io").unwrap();
    let read = io.lines().find_map(|l| l.strip_prefix("rchar: ")).unwrap().parse().unwrap();
    let stat = std::fs::read_to_string("/proc/self/stat").unwrap();
    let ticks: Vec<f64> = stat.rsplit_once(") ").unwrap().1.split(' ').skip(11).take(2).map(|t| t.parse().unwrap()).collect();
    (read, (ticks[0] + ticks[1]) / 100.0)
}

#[test]
#[ignore = "a measurement"]
#[cfg(target_os = "linux")]
fn cost_of_an_answer_word_by_word() {
    let Some(w) = world("answer-cost", false, |_, _, _| {}) else { return };
    w.run("hello", approve);
    for words in [2_000usize, 10_000, 40_000] {
        let (read, cpu, begun) = (used().0, used().1, Instant::now());
        let turn = w.run(&format!("BIGREPLY:{}:6", words * 6), approve);
        let ended = turn.events.iter().any(|e| matches!(e, UiEvent::PromptResult { status, .. } if status == "completed"));
        eprintln!("{words} words: {:.1} MB read, {:.2} s processor, {:.1} s in all, whole: {ended}", (used().0 - read) as f64 / 1e6, used().1 - cpu, begun.elapsed().as_secs_f64());
    }
    w.finish();
}
