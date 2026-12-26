//! Long, complex work on the REAL pinned engine with the scripted model (no real model, no window): what a job like "build the page, record a video of it
//! scrolling, save it in the project" needs from the host. A step that runs longer than a minute finishes inside a turn the host does not time out; a
//! running step streams its latest lines; a video saved in the project is served back for the window's player, through the same path guard as Open; and
//! Stop ends a long step. (docs/design/COMPLEX-WORK.md)

mod common;

use std::time::{Duration, Instant};

use common::*;
use lios_engine::{TURN_TIMEOUT, UiEvent, project_path};
use serde_json::json;

fn assert_turn_ok(turn: &Turn) {
    let results = tool_results(turn);
    assert!(!results.is_empty() && results.iter().all(|(_, is_error, _)| !is_error), "{results:?}");
}

/// The host waits as long as the work does: a turn is not given a clock of its own that is shorter than the engine's.
#[test]
fn the_hosts_turn_clock_is_a_day_not_ten_minutes() {
    assert!(TURN_TIMEOUT >= Duration::from_secs(6 * 60 * 60), "{TURN_TIMEOUT:?}");
    assert_eq!(lios_engine::LONG_COMMAND_TIMEOUT, TURN_TIMEOUT);
}

/// Reads the chat's events until the engine says it has nothing left to do (`SessionSettled`), after the answer to the message came. The engine moves a
/// command that runs past a minute into the background and ends the turn; when the job ends it wakes the AI with the result in a turn of its own, which
/// the window shows as ordinary work (the "Working" line with Stop). Returns every event of the run, the wake-up included.
fn until_settled(w: &World, mut events: Vec<UiEvent>, within: Duration) -> Vec<UiEvent> {
    let end = Instant::now() + within;
    while Instant::now() < end && !events.iter().any(|e| matches!(e, UiEvent::SessionSettled)) {
        if let Ok(event) = w.events.recv_timeout(Duration::from_secs(5)) {
            assert!(!matches!(event, UiEvent::Dialog { .. }), "a card appeared in Acting on its own");
            events.push(event);
        }
    }
    events
}

fn first_turn(w: &World, message: &str) -> (Vec<UiEvent>, Option<String>, Instant) {
    let handle = w.process.handle();
    let started = Instant::now();
    let worker = std::thread::spawn({
        let message = message.to_owned();
        move || handle.prompt(&message, TURN_TIMEOUT)
    });
    let mut events = vec![];
    loop {
        let event = w.events.recv_timeout(Duration::from_secs(90)).expect("the turn stalled");
        let done = matches!(event, UiEvent::PromptResult { .. });
        assert!(!matches!(event, UiEvent::Dialog { .. }), "a card appeared in Acting on its own");
        events.push(event);
        if done {
            break;
        }
    }
    (events, worker.join().unwrap().unwrap().status, started)
}

#[test]
fn a_command_that_runs_over_a_minute_keeps_working_and_leaves_its_file() {
    let Some(w) = world("complex-bash", true, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let (events, status, started) = first_turn(&w, "Please TOOLCALL:bash:sleep 65; echo made > long.txt");
    assert_eq!(status.as_deref(), Some("completed"), "the host did not give up on the turn");
    assert!(started.elapsed() > Duration::from_secs(55), "the step really ran about a minute before the engine moved it to the background: {:?}", started.elapsed());
    let events = until_settled(&w, events, Duration::from_secs(60));
    assert!(events.iter().any(|e| matches!(e, UiEvent::SessionSettled)), "the run settled once the job ended");
    assert_eq!(std::fs::read_to_string(w.project.join("long.txt")).unwrap_or_default().trim(), "made", "the command finished its work");
    let starts = events.iter().filter(|e| matches!(e, UiEvent::AgentStart)).count();
    assert!(starts >= 2, "the job's result woke the AI in a turn of its own ({starts} turns started)");
    w.finish();
}

/// A code cell is where the engine's browser (and its screen recording) lives: a cell given a longer limit than the 30 seconds it has by default runs to its end.
#[test]
fn a_code_cell_given_more_time_runs_over_a_minute_and_writes_its_file() {
    let Some(w) = world("complex-eval", true, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let (events, status, _) = first_turn(&w, r#"Please TOOLCALL:call:eval {"language":"js","code":"await new Promise(r => setTimeout(r, 65000)); await write('cell.txt', 'made')","timeout":120}"#);
    assert_eq!(status.as_deref(), Some("completed"));
    let events = until_settled(&w, events, Duration::from_secs(60));
    let ends: Vec<_> = events.iter().filter_map(|e| match e { UiEvent::ToolEnd { name, is_error, view, .. } => Some((name.clone(), *is_error, lios_testkit::step_text(view))), _ => None }).collect();
    assert_eq!(std::fs::read_to_string(w.project.join("cell.txt")).unwrap_or_default().trim(), "made", "{ends:?}");
    w.finish();
}

/// The message box's `!` command used to be given 30 seconds by the host (the host reported it failed while the engine went on): it now waits for the command.
#[test]
fn a_command_from_the_message_box_is_not_cut_off_at_thirty_seconds() {
    let Some(w) = world("complex-user-bash", true, |_, _, _| {}) else { return };
    let handle = w.process.handle();
    let started = Instant::now();
    let result = handle.command("bash", json!({"command": "sleep 34; echo after > user.txt; echo finished"})).expect("the command answered, not a timeout");
    assert!(started.elapsed() > Duration::from_secs(33));
    assert_eq!(result["exitCode"], 0, "{result}");
    assert!(result["output"].as_str().unwrap().contains("finished"), "{result}");
    assert_eq!(std::fs::read_to_string(w.project.join("user.txt")).unwrap().trim(), "after");
    w.finish();
}

/// A running step shows what the command is printing now, and Stop ends it. The pictures of it in the window are the end of the output, not the start.
#[test]
fn a_running_step_streams_its_latest_lines_and_stop_ends_it() {
    let Some(w) = world("complex-progress", true, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let handle = w.process.handle();
    let running = std::thread::spawn({
        let handle = handle.clone();
        move || handle.prompt("Please TOOLCALL:bash:for i in $(seq 1 60); do echo tick $i; sleep 1; done; echo late > late.txt", TURN_TIMEOUT)
    });
    let mut latest = String::new();
    let deadline = Instant::now() + Duration::from_secs(40);
    while Instant::now() < deadline && !latest.contains("tick 8") {
        if let UiEvent::ToolUpdate { view, .. } = w.events.recv_timeout(Duration::from_secs(30)).expect("no output") {
            latest = lios_testkit::step_text(&view);
        }
    }
    assert!(latest.contains("tick 8"), "the running step's output follows the command: {latest:?}");
    let stopped_at = Instant::now();
    handle.abort().unwrap();
    let outcome = running.join().unwrap().unwrap();
    assert_eq!(outcome.status.as_deref(), Some("aborted"));
    assert!(stopped_at.elapsed() < Duration::from_secs(10), "Stop took {:?}", stopped_at.elapsed());
    std::thread::sleep(Duration::from_secs(2));
    assert!(!w.project.join("late.txt").exists(), "the stopped command went on to finish its work");
    drop(handle);
    w.finish();
}

/// The result of "record a video of the page": a video saved in the project is described and served back for play, by the same guard as Open, and nothing
/// outside the project is.
#[test]
fn a_video_a_turn_saves_in_the_project_is_served_back_for_play_and_nothing_outside_is() {
    let Some(w) = world("complex-video", true, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    // A real (tiny) recording when ffmpeg is on this machine, else a file with an mp4 header: the host only cares that it is a video file in the project.
    let make = if std::process::Command::new("ffmpeg").arg("-version").output().is_ok() {
        "mkdir -p out && ffmpeg -loglevel error -y -f lavfi -i testsrc=duration=1:size=64x64:rate=5 -pix_fmt yuv420p out/tour.mp4 && echo Saved to out/tour.mp4"
    } else {
        "mkdir -p out && printf '\\000\\000\\000\\030ftypmp42' > out/tour.mp4 && echo Saved to out/tour.mp4"
    };
    let turn = w.run(&format!("Please TOOLCALL:bash:{make}"), |_| panic!("a card appeared in Acting on its own"));
    assert_turn_ok(&turn);
    let results = tool_results(&turn);
    assert!(results.iter().any(|(_, _, text)| text.contains("Saved to out/tour.mp4")), "the step's text names the file the window will look for: {results:?}");
    let forbidden = vec![w.profile.root().to_path_buf()];
    let info = project_path::media_info(&w.project, "out/tour.mp4", &forbidden).expect("the video is described");
    assert_eq!(info.kind, project_path::MediaKind::Video);
    assert!(info.playable && info.size > 0);
    let (mime, bytes) = project_path::video_bytes(&w.project, "out/tour.mp4", &forbidden).expect("the video is served");
    assert_eq!(mime, "video/mp4");
    assert_eq!(bytes, std::fs::read(w.project.join("out/tour.mp4")).unwrap(), "the bytes the player gets are the file's");
    let full = w.project.join("out/tour.mp4");
    assert!(project_path::video_bytes(&w.project, full.to_str().unwrap(), &forbidden).is_ok(), "by its full path as well");
    // Not outside the project, not in the engine's own profile.
    std::fs::write(w.outside.join("other.mp4"), b"secret").unwrap();
    std::fs::write(w.profile.root().join("leak.mp4"), b"secret").unwrap();
    for bad in [w.outside.join("other.mp4").to_string_lossy().into_owned(), "../outside/other.mp4".to_owned(), w.profile.root().join("leak.mp4").to_string_lossy().into_owned()] {
        assert!(project_path::video_bytes(&w.project, &bad, &forbidden).is_err(), "{bad}");
        assert!(project_path::media_info(&w.project, &bad, &forbidden).is_err(), "{bad}");
    }
    w.finish();
}

/// The whole job the owner asked for, minus the model: the engine's own browser opens a page that is in the project, scrolls it while recording, and saves
/// an .mp4 in the project; the step's text names the file, and the host describes it and serves it back for the player. Needs ffmpeg (the engine encodes
/// the recording with it); the engine's own headless browser needs no screen-recording permission from macOS.
#[test]
fn the_engines_own_browser_records_a_scrolling_page_into_the_project_and_the_host_serves_it() {
    if std::process::Command::new("ffmpeg").arg("-version").output().is_err() {
        eprintln!("ffmpeg is not on this machine's PATH: the recording half of this test is skipped");
        return;
    }
    let Some(w) = world("complex-record", true, |_, project, _| {
        let sections: String = (0..60).map(|i| format!("<section style='height:300px;background:hsl({},70%,60%)'><h2>Section {i}</h2></section>", i * 6)).collect();
        std::fs::write(project.join("index.html"), format!("<html><body style='margin:0'>{sections}</body></html>")).unwrap();
    }) else { return };
    w.permissions.act_on_its_own(true);
    let code = "const tab = await browser.open({name:'t', url:'file://' + process.cwd() + '/index.html', app:'own'}); await tab.recordStart('out/tour.mp4'); \
                for (let i = 0; i < 10; i++) { await tab.scroll(0, 600); await new Promise(r => setTimeout(r, 300)); } \
                const r = await tab.recordStop(); log(JSON.stringify(r)); await tab.close();";
    let call = json!({"language": "js", "code": code, "timeout": 100});
    let (events, status, _) = first_turn(&w, &format!("Please TOOLCALL:call:eval {call}"));
    assert_eq!(status.as_deref(), Some("completed"));
    let events = until_settled(&w, events, Duration::from_secs(30));
    let shown = events
        .iter()
        .filter_map(|e| match e { UiEvent::ToolEnd { is_error, view, .. } => Some((*is_error, lios_testkit::step_text(view))), _ => None })
        .next_back()
        .expect("the cell ended");
    assert!(!shown.0 && shown.1.contains("tour.mp4"), "the step's text names the saved file: {shown:?}");
    // The path as the window shows it (relative to the project, or with the project's own folder) is what the host is asked about.
    let named = shown.1.split(|c: char| c == '"' || c.is_whitespace()).find(|t| t.ends_with("out/tour.mp4")).expect("a path in the text").to_owned();
    let forbidden = vec![w.profile.root().to_path_buf()];
    let info = project_path::media_info(&w.project, &named, &forbidden).unwrap_or_else(|e| panic!("{named}: {e}"));
    assert_eq!((info.kind, info.playable), (project_path::MediaKind::Video, true));
    assert!(info.size > 10_000, "a real recording, not an empty file: {} bytes", info.size);
    let (mime, bytes) = project_path::video_bytes(&w.project, &named, &forbidden).unwrap();
    assert_eq!(mime, "video/mp4");
    assert_eq!(&bytes[4..8], b"ftyp", "an mp4 the player can read");
    w.finish();
}
