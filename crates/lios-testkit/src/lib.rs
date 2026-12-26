//! Test support: a synthetic OpenAI-compatible model endpoint on loopback. Not part of any shipped build.

mod home;
mod provider;

pub use home::{daemon_pid, isolate_home};

pub use provider::{Provider, Recorded, ReplyHold, answers_a_tool_result, is_helper_request, large_reply, CHAT_NAME, asks_for_a_title};

/// Whether the engine shut down as it should when its input ended. On the Windows runners the stock engine
/// intermittently exits with code 1 after tool use within about 150 ms, not forced and with empty stderr; everywhere
/// else it exits 0. That one shape is accepted on Windows only (see docs/G1-EVIDENCE.md).
pub fn shut_down_cleanly(
    clean: bool,
    exit_code: Option<i32>,
    forced: bool,
    stderr_tail: &str,
) -> bool {
    clean || (cfg!(windows) && exit_code == Some(1) && !forced && stderr_tail.is_empty())
}

/// [`shut_down_cleanly`] for a [`lios_engine`] report, as a macro so this crate needs no dependency on the engine.
#[macro_export]
macro_rules! shut_down_cleanly_report {
    ($report:expr) => {{
        let r = &$report;
        $crate::shut_down_cleanly(r.clean(), r.exit_code, r.forced, &r.stderr_tail)
    }};
}

/// The end of every log the engine wrote in this profile: what it still waited for when it did not end in time.
pub fn engine_logs(profile: &std::path::Path) -> String {
    fn all(dir: &std::path::Path, found: &mut Vec<std::path::PathBuf>) {
        for path in std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()) {
            if path.is_dir() {
                all(&path, found);
            } else if path.extension().is_some_and(|e| e == "log") {
                found.push(path);
            }
        }
    }
    let mut found = Vec::new();
    all(profile, &mut found);
    found.iter().map(|path| {
        let text = String::from_utf8_lossy(&std::fs::read(path).unwrap_or_default()).into_owned();
        let lines: Vec<&str> = text.lines().collect();
        format!("--- {}\n{}\n", path.display(), lines[lines.len().saturating_sub(40)..].join("\n"))
    }).collect()
}

/// Files under `dir` that carry macOS's download mark (`com.apple.quarantine`), which makes Gatekeeper vet a file the first
/// time it is opened or loaded ("Apple could not verify it is free of malware"). Empty on other systems. A file a browser
/// saved has it; a file our own process creates must not.
pub fn quarantined_files(dir: &std::path::Path) -> Vec<String> {
    if !cfg!(target_os = "macos") {
        return Vec::new();
    }
    let out = std::process::Command::new("xattr").arg("-rl").arg(dir).output().expect("xattr runs");
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter(|l| l.contains("com.apple.quarantine"))
        .map(|l| l.split(": com.apple.quarantine").next().unwrap_or(l).to_owned())
        .collect()
}

/// Marks a file as downloaded by a browser (what a Suite zip saved from the internet looks like on macOS).
pub fn mark_as_downloaded(file: &std::path::Path) {
    if cfg!(target_os = "macos") {
        let status = std::process::Command::new("xattr")
            .args(["-w", "com.apple.quarantine", "0083;5fd00000;Safari;00000000-0000-0000-0000-000000000000"])
            .arg(file)
            .status()
            .expect("xattr runs");
        assert!(status.success());
    }
}

/// Stops a test that would run a PREBUILT program older than its sources (`cargo test -p lios-testkit` does not rebuild `lios-files` or
/// `lios-gateway`, so a stale binary would let a guard test pass or fail against yesterday's code). Panics with what to run.
pub fn assert_program_is_fresh(program: &str, sources: &[&str]) {
    let exe = std::env::current_exe().expect("test exe");
    let dir = exe.parent().and_then(|d| d.parent()).expect("target/debug");
    let built = dir.join(format!("{program}{}", std::env::consts::EXE_SUFFIX));
    let built_at = std::fs::metadata(&built)
        .and_then(|m| m.modified())
        .unwrap_or_else(|_| panic!("{} is not built: run `cargo build -p lios-gateway` first", built.display()));
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut newest = std::time::SystemTime::UNIX_EPOCH;
    let mut stack: Vec<std::path::PathBuf> = sources.iter().map(|s| root.join(s)).collect();
    while let Some(path) = stack.pop() {
        let Ok(meta) = std::fs::metadata(&path) else { continue };
        if meta.is_dir() {
            if let Ok(entries) = std::fs::read_dir(&path) { stack.extend(entries.flatten().map(|e| e.path())); }
        } else if path.extension().is_some_and(|e| e == "rs") {
            if let Ok(t) = meta.modified() { newest = newest.max(t); }
        }
    }
    assert!(built_at >= newest, "{program} is older than its sources: run `cargo build -p lios-gateway` first (cargo test -p lios-testkit does not rebuild it)");
}

/// The text of a step's result as the window gets it, and the change it made (an event's `view`).
pub fn step_text(view: &Option<serde_json::Value>) -> String {
    let Some(result) = view.as_ref().and_then(|v| v.get("result")) else { return String::new() };
    let content = result.get("content").and_then(serde_json::Value::as_array).into_iter().flatten();
    content.filter_map(|part| part.get("text").and_then(serde_json::Value::as_str)).collect::<Vec<_>>().join("\n")
}

/// The change a step made, as a unified diff.
pub fn step_diff(view: &Option<serde_json::Value>) -> Option<String> {
    view.as_ref()?.pointer("/result/details/diff")?.as_str().map(str::to_owned)
}

/// A step's arguments as the window gets them.
pub fn step_args(view: &Option<serde_json::Value>) -> Option<serde_json::Value> {
    view.as_ref()?.get("args").cloned()
}
