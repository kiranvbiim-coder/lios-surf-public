//! The module doctor against scripted MCP servers, and against the real finance servers when they are present.

use std::{fs, path::PathBuf, time::Duration};

use lios_engine::{
    doctor::{ServerReport, TYPED_TOOL_LIMIT, check_module},
    modules::scan,
};

const FAKE: &str = env!("CARGO_BIN_EXE_fake-mcp");

fn check(name: &str, args: &[&str], timeout: Duration) -> ServerReport {
    let root = std::env::temp_dir().join(format!("lios-doctor-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let dir = root.join("m");
    fs::create_dir_all(&dir).unwrap();
    let manifest = serde_json::json!({
        "schema": 1, "id": "m", "name": "M", "version": "1.0.0", "publisher": "P",
        "servers": [{"name": "s", "command": FAKE, "args": args}],
    });
    fs::write(dir.join("module.json"), manifest.to_string()).unwrap();
    let found = scan(&root);
    assert!(found.problems.is_empty(), "{:?}", found.problems);
    let reports = check_module(&found.modules[0], None, timeout);
    let _ = fs::remove_dir_all(root);
    assert_eq!(reports.len(), 1);
    reports.into_iter().next().unwrap()
}

#[test]
fn a_working_server_reports_its_tools_and_timings() {
    let report = check("ok", &["ok", "5"], Duration::from_secs(10));
    assert!(report.ok, "{:?}", report.error);
    assert_eq!(
        report.tools,
        ["tool_0", "tool_1", "tool_2", "tool_3", "tool_4"]
    );
    assert_eq!(report.reported_name.as_deref(), Some("fake-mcp"));
    assert_eq!(report.reported_version.as_deref(), Some("9.9.9"));
    assert!(report.warnings.is_empty(), "{:?}", report.warnings);
    assert!(report.total_ms >= report.start_ms);
}

#[test]
fn a_server_that_cannot_start_says_why_from_its_own_stderr() {
    let report = check("exit", &["exit"], Duration::from_secs(10));
    assert!(!report.ok);
    assert_eq!(report.error.as_deref(), Some("the server exited"));
    assert!(
        report.stderr_tail.contains("missing runtime"),
        "{}",
        report.stderr_tail
    );
}

#[test]
fn a_server_that_never_answers_is_reported_after_the_timeout_not_waited_for_forever() {
    let begun = std::time::Instant::now();
    let report = check("hang", &["hang"], Duration::from_millis(600));
    assert!(!report.ok);
    assert_eq!(report.error.as_deref(), Some("no answer in time"));
    assert!(begun.elapsed() < Duration::from_secs(5));
}

#[test]
fn something_that_is_not_mcp_is_named_as_such() {
    let report = check("garbage", &["garbage"], Duration::from_secs(10));
    assert!(!report.ok);
    assert!(report.error.unwrap().contains("not MCP: this is not json"));
}

#[test]
fn a_missing_program_is_a_clear_error() {
    let root = std::env::temp_dir().join(format!("lios-doctor-missing-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let dir = root.join("m");
    fs::create_dir_all(&dir).unwrap();
    fs::write(
        dir.join("module.json"),
        r#"{"schema":1,"id":"m","name":"M","version":"1.0.0","publisher":"P","servers":[{"name":"s","command":"./bin/not-there"}]}"#,
    )
    .unwrap();
    let found = scan(&root);
    let report = &check_module(&found.modules[0], None, Duration::from_secs(5))[0];
    assert!(!report.ok);
    assert!(
        report
            .error
            .as_ref()
            .unwrap()
            .starts_with("cannot start './bin/not-there'")
    );
    let _ = fs::remove_dir_all(root);
}

#[test]
fn contract_breaches_are_warnings_and_do_not_hide_a_working_server() {
    let many = check("many", &["ok", "13"], Duration::from_secs(10));
    assert!(many.ok && many.tools.len() == 13);
    assert!(
        many.warnings
            .iter()
            .any(|w| w.contains(&format!("more than {TYPED_TOOL_LIMIT}"))),
        "{:?}",
        many.warnings
    );
    let exactly = check("twelve", &["ok", "12"], Duration::from_secs(10));
    assert!(exactly.ok && exactly.warnings.is_empty());
    let bad = check("bad", &["badnames"], Duration::from_secs(10));
    assert!(bad.ok);
    let joined = bad.warnings.join("\n");
    assert!(joined.contains("'ok_tool' is listed twice"), "{joined}");
    assert!(joined.contains("must be 1-40 letters"), "{joined}");
    assert!(
        joined.contains("tool 'no description' has no description"),
        "{joined}"
    );
}

/// The shipped finance servers pass the doctor. Opt-in like the other finance test: `LIOS_FINANCE_DIR=<lios-finance>`.
#[test]
fn the_real_finance_servers_pass_the_doctor() {
    let Some(dir) = std::env::var_os("LIOS_FINANCE_DIR").map(PathBuf::from) else {
        eprintln!("LIOS_FINANCE_DIR not set: finance doctor check skipped on purpose");
        return;
    };
    let python = dir.join(if cfg!(windows) {
        ".venv/Scripts/python.exe"
    } else {
        ".venv/bin/python"
    });
    let data = dir.join(if cfg!(windows) {
        "data-server/dist/lios-finance-data.exe"
    } else {
        "data-server/dist/lios-finance-data"
    });
    let root = std::env::temp_dir().join(format!("lios-doctor-fin-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let folder = root.join("finance");
    fs::create_dir_all(&folder).unwrap();
    let manifest = serde_json::json!({
        "schema": 1, "id": "finance", "name": "F", "version": "0.1.0", "publisher": "P",
        "servers": [
            {"name": "calc", "command": python, "args": [dir.join("mcp_server/server.py")]},
            {"name": "data", "command": data},
        ],
    });
    fs::write(folder.join("module.json"), manifest.to_string()).unwrap();
    let found = scan(&root);
    assert!(found.problems.is_empty(), "{:?}", found.problems);
    let reports = check_module(&found.modules[0], None, Duration::from_secs(60));
    for report in &reports {
        assert!(
            report.ok,
            "{}: {:?} {}",
            report.server, report.error, report.stderr_tail
        );
        assert!(
            report.warnings.is_empty(),
            "{}: {:?}",
            report.server,
            report.warnings
        );
    }
    assert_eq!(reports[0].tools.len(), 12);
    assert_eq!(reports[1].tools.len(), 9);
    let _ = fs::remove_dir_all(root);
}
