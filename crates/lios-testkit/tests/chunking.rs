//! G1.2 transport cases: sizes either side of the advertised frame limit, and every way a chunk sequence can be wrong.
//! The engine is scripted so each case is exact; the real engine's large-reply behaviour is covered in `real_engine.rs`.

use std::{
    path::PathBuf,
    time::{Duration, Instant},
};

use lios_engine::{
    EngineError, EngineProcess, EventReceiver, LaunchConfig, ModelRef, Profile, UiEvent,
};

const MIB: usize = 1024 * 1024;

struct Scratch(PathBuf);

impl Scratch {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("lios-chunk-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn start(name: &str, kind: &str, size: usize) -> (Scratch, EngineProcess, EventReceiver) {
    let scratch = Scratch::new(name);
    let config = LaunchConfig {
        binary: PathBuf::from(env!("CARGO_BIN_EXE_fake-engine")),
        profile: Profile::create(&scratch.0.join("profile")).unwrap(),
        model: Some(ModelRef {
            provider: "fixture".into(),
            id: "lios-fixture".into(),
        }),
        cwd: None,
        api_key: None,
        text_cap_bytes: 64 * MIB,
        ready_timeout: Duration::from_secs(10),
        permissions: Default::default(),
    };
    let args = [
        "--scenario",
        "chunk",
        "--kind",
        kind,
        "--size",
        &size.to_string(),
    ]
    .map(str::to_owned)
    .to_vec();
    let (process, events) =
        EngineProcess::start_unverified(config, args).expect("fake engine starts");
    (scratch, process, events)
}

#[test]
fn events_either_side_of_the_physical_frame_limit_arrive_whole_and_in_order() {
    // 1 MiB - 1 line bytes stays a single physical frame; exactly 1 MiB, 5.5 MiB and 40 MiB must use chunks.
    for (name, kind, size) in [
        ("plain-limit", "plain", MIB - 2),
        ("chunked-min", "valid", MIB),
        ("chunked-5m", "valid", 5 * MIB + MIB / 2),
        ("chunked-40m", "valid", 40 * MIB),
    ] {
        let (_scratch, process, events) = start(name, kind, size);
        let tail_events = usize::from(kind == "valid");
        // Read until the stream goes quiet; every event is delivered whole or not at all.
        let mut deltas = Vec::new();
        while let Ok(event) =
            events.recv_timeout(Duration::from_secs(if deltas.is_empty() { 30 } else { 2 }))
        {
            if let UiEvent::AssistantDelta { text, .. } = event {
                deltas.push(text);
            }
        }
        // The queue merges adjacent deltas of one message, so rebuild the two runs from the characters.
        let text = deltas.concat();
        let marker = text.chars().next().expect("some text arrived");
        // The payload is words of one letter with spaces between them (the window shows answer text word by word and hides one unbroken run of any length).
        let first_run = text.chars().take_while(|&c| c == marker || c == ' ').count();
        let rest = &text[first_run..];
        assert!(
            rest.chars().all(|c| c == 't' || c == ' '),
            "{name}: payload was altered or reordered"
        );
        // Both events share one fixed JSON overhead, so the delta lengths pin the exact serialized sizes.
        if tail_events == 1 {
            let overhead = 2000 - rest.len();
            assert_eq!(
                first_run + overhead,
                size,
                "{name}: the big event lost or gained bytes"
            );
        } else {
            assert!(rest.is_empty());
            assert!(
                first_run < size && size - first_run < 1000,
                "{name}: {first_run}"
            );
        }
        assert!(process.shutdown(Duration::from_secs(10)).clean(), "{name}");
    }
}

#[test]
fn every_malformed_chunk_sequence_closes_the_connection_with_a_reason_and_nothing_hangs() {
    for (name, kind) in [
        ("interleaved", "interleaved"),
        ("gap", "gap"),
        ("nonzero-start", "nonzero-start"),
        ("bad-base64", "bad-base64"),
        ("short", "short"),
        ("overrun", "overrun"),
        ("over-limit", "over-limit"),
    ] {
        let began = Instant::now();
        let (_scratch, process, events) = start(name, kind, 2 * MIB);
        let mut notice = None;
        loop {
            match events.recv_timeout(Duration::from_secs(10)) {
                Ok(UiEvent::Notice { message }) => notice = Some(message),
                Ok(UiEvent::Closed) => break,
                Ok(UiEvent::AssistantDelta { .. }) => {
                    panic!("{name}: broken frames must never deliver text")
                }
                Ok(_) => {}
                Err(error) => panic!("{name}: stream did not end: {error}"),
            }
        }
        assert!(
            began.elapsed() < Duration::from_secs(8),
            "{name}: took {:?}",
            began.elapsed()
        );
        let notice = notice.unwrap_or_else(|| panic!("{name}: the view was never told why"));
        assert!(notice.contains("connection failed"), "{name}: {notice}");
        // Commands now fail fast and visibly instead of waiting out a timeout.
        let asked = Instant::now();
        let error = process
            .handle()
            .prompt("hello", Duration::from_secs(30))
            .unwrap_err();
        assert!(
            asked.elapsed() < Duration::from_secs(2),
            "{name}: prompt waited {:?}",
            asked.elapsed()
        );
        assert!(matches!(error, EngineError::Command(_)), "{name}: {error}");
        // Nothing it asks can be answered any more, so it was ended, not left running.
        let report = process.shutdown(Duration::from_secs(5));
        assert!(!report.forced && report.exit_code != Some(0), "{name}: {report:?}");
    }
}
