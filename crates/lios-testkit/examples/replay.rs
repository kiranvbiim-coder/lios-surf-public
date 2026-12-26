//! Replays a recorded engine log through the same projection the event pump uses and prints the window events, one JSON per line:
//! `{"t": <recorded ms>, "event": {...}}`. Usage: `cargo run -p lios-testkit --example replay -- <log.jsonl> [<out.jsonl>]`. Never shipped.

use std::{io::Write, path::Path, process::ExitCode};

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(log) = args.first() else {
        eprintln!("usage: replay <log.jsonl> [<out.jsonl>]");
        return ExitCode::from(2);
    };
    let text = match std::fs::read_to_string(log) {
        Ok(text) => text,
        Err(error) => {
            eprintln!("cannot read {log}: {error}");
            return ExitCode::from(2);
        }
    };
    // The folder the log was masked against: nothing in a log is an absolute path inside it, so any name does.
    let events = match lios_engine::replay::replay(&text, Path::new("/replay/project")) {
        Ok(events) => events,
        Err(error) => {
            eprintln!("{log}: {error}");
            return ExitCode::from(1);
        }
    };
    let mut out: Box<dyn Write> = match args.get(1) {
        Some(path) => Box::new(std::fs::File::create(path).expect("cannot create the output file")),
        None => Box::new(std::io::stdout().lock()),
    };
    for event in events {
        let _ = writeln!(out, "{}", event.line());
    }
    ExitCode::SUCCESS
}
