//! The support file: one zip a person can send when something is wrong (Settings > Help > Make a support file).
//!
//! It holds the tail of the app's own log, the tail of each Suite's log, the status and version of each Suite, the audit
//! lines the gateway and the host keep, the versions of the app, and the model settings **without the key**. Every text goes
//! through [`clean`] on its way in: keys, tokens, `Bearer` values, email addresses and the home folder (shown as `~`) do not
//! reach the zip. A path of the person's folders and files reads `[path 1]` ([`Paths`]): it can name a client. Of a step of a Suite
//! only which tool, when and whether it worked goes along ([`step`]), never what was asked or answered. It never holds the engine's
//! own chat files (raw reasoning stays in the person's profile), the person's messages, or anything from the password store.
//! Not seen: a name that stands alone in an error line, and what a Suite writes into its own log. The README and the button say so.

use std::{
    fs,
    io::{Cursor, Write},
    path::Path,
    sync::LazyLock,
    time::{SystemTime, UNIX_EPOCH},
};

use regex::Regex;
use serde_json::{Map, Value};
use zip::{CompressionMethod, ZipWriter, write::SimpleFileOptions};

use crate::redact::redact_with_home;

/// The app's own log, in the app's data folder.
pub const HOST_LOG: &str = "host.log";
const HOST_LOG_LIMIT: u64 = 256 * 1024;
const LINES_KEPT: usize = 300;
const LINE_KEPT: usize = 2000;

static EMAIL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}").expect("a built-in pattern"));
/// A web address may carry a key in its query or fragment, or a name and password before the host.
static URL_TAIL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(https?://)(?:[^/\s@"']+@)?([^/\s?#"']+)([^\s?#"']*)(?:[?#][^\s"']*)?"#).expect("a built-in pattern"));

/// A text made safe for the support file.
pub fn clean(text: &str, home: Option<&str>) -> String {
    let text = redact_with_home(text, home);
    // Web addresses first: `user:password@host` is not an email address, and what follows `?` is not for support.
    let text = URL_TAIL.replace_all(&text, "$1$2$3");
    EMAIL.replace_all(&text, "[email]").into_owned()
}

/// Where a path of the person's own may begin: the home folder and other drives.
static PATH_START: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(^|[^A-Za-z0-9/\\~])(~[/\\]|/(?:Users|home|Volumes|media|mnt|private|tmp|var|root|srv|data)/|\\\\[A-Za-z0-9]|[A-Za-z]:[/\\])"#).expect("a built-in pattern"));

/// The paths of one support file, each under a number, so that the same one can be followed through the logs without its name.
#[derive(Default)]
struct Paths(Vec<String>);

impl Paths {
    /// Takes every path out of one line. A name may hold blanks, so a path goes on to the quote it began with, to `: ` (what an error says next) or to the
    /// end of the line: rather a word too many than a client's name. A Suite's own program files stay, they say where it broke.
    fn hide(&mut self, line: &str) -> String {
        let (mut out, mut rest) = (String::new(), line);
        while let Some(found) = PATH_START.captures(rest) {
            let (before, at) = (found.get(1).expect("group 1"), found.get(2).expect("group 2").start());
            let tail = &rest[at..];
            let quote = before.as_str().chars().next().filter(|c| matches!(c, '"' | '\'' | '`'));
            let ends = |i: usize, c: char| {
                let next = tail[i + c.len_utf8()..].chars().next();
                match c {
                    '"' => true,
                    // An apostrophe in a name is no end.
                    '\'' | '`' => quote == Some(c) && !next.is_some_and(char::is_alphanumeric),
                    ':' => quote.is_none() && next.is_none_or(char::is_whitespace),
                    _ => false,
                }
            };
            let end = tail.char_indices().find(|&(i, c)| ends(i, c)).map_or(tail.len(), |(i, _)| i);
            let path = &tail[..end];
            out.push_str(&rest[..at]);
            // Another path further on in it would be the person's.
            if path.replace('\\', "/").contains("com.examplecompany.lios-surf/modules/") && !PATH_START.is_match(&path[1..]) {
                out.push_str(path);
            } else {
                let nth = self.0.iter().position(|p| p == path).unwrap_or_else(|| { self.0.push(path.to_owned()); self.0.len() - 1 });
                out.push_str(&format!("[path {}]", nth + 1));
            }
            rest = &tail[end..];
        }
        out + rest
    }
}

/// Of a line of the record of steps (`audit.rs`) what support needs: when, which tool, whether it worked, how long. A line that can't be read is left out.
fn step(line: &str) -> Option<String> {
    let all: Value = serde_json::from_str(line).ok()?;
    let kept: Map<String, Value> = ["atMs", "module", "server", "tool", "ok", "ms"].iter().filter_map(|key| Some(((*key).to_owned(), all.get(*key)?.clone()))).collect();
    kept.contains_key("tool").then(|| Value::Object(kept).to_string())
}

/// One file of the support file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pub name: String,
    pub text: String,
}

/// One Suite's status, in the person's words.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SuiteStatus {
    pub id: String,
    pub name: String,
    pub version: String,
    pub status: String,
}

/// Appends one line to the app's own log (cleaned, bounded). The log never holds more than about 512 KB.
pub fn note(data_dir: &Path, line: &str) {
    let path = data_dir.join(HOST_LOG);
    if fs::metadata(&path).is_ok_and(|m| m.len() > HOST_LOG_LIMIT) {
        let _ = fs::rename(&path, path.with_extension("log.1")); // ignored: the log goes on in the same file
    }
    if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(&path) {
        let mut text = clean(&line.replace(['\r', '\n'], " "), home().as_deref());
        text.truncate(text.floor_char_boundary(LINE_KEPT));
        let _ = writeln!(file, "{} {text}", stamp()); // ignored: this is the log; there is nowhere else to say it
    }
}

fn home() -> Option<String> {
    std::env::var("HOME").ok().or_else(|| std::env::var("USERPROFILE").ok()).filter(|h| h.len() > 1)
}

/// `YYYY-MM-DD HH:MM:SS` in UTC.
fn stamp() -> String {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let (y, m, d) = civil(secs / 86_400);
    let day_secs = secs % 86_400;
    format!("{y:04}-{m:02}-{d:02} {:02}:{:02}:{:02}", day_secs / 3600, day_secs % 3600 / 60, day_secs % 60)
}

/// Year, month, day of a day count since 1970 (the standard civil-from-days conversion).
fn civil(days: u64) -> (i64, u32, u32) {
    let z = days as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// The name of the file the support file is saved as (`LiOS-Surf-support-2026-12-20-101500.zip`).
pub fn file_name() -> String {
    let s = stamp();
    format!("LiOS-Surf-support-{}-{}.zip", &s[..10], s[11..].replace(':', ""))
}

fn tail(path: &Path, home: Option<&str>, paths: &mut Paths) -> Option<String> {
    Some(cleaned(&fs::read_to_string(path).ok()?, home, paths))
}

/// The last lines of a text, each made safe.
fn cleaned(text: &str, home: Option<&str>, paths: &mut Paths) -> String {
    let lines: Vec<&str> = text.lines().collect();
    let from = lines.len().saturating_sub(LINES_KEPT);
    let mut out = String::new();
    for line in &lines[from..] {
        let mut cleaned = paths.hide(&clean(line, home));
        cleaned.truncate(cleaned.char_indices().nth(LINE_KEPT).map_or(cleaned.len(), |(i, _)| i));
        out.push_str(&cleaned);
        out.push('\n');
    }
    out
}

/// A name that is safe inside the zip: no folders, no dots at the start.
fn safe(name: &str) -> String {
    let s: String = name.chars().map(|c| if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.') { c } else { '_' }).collect();
    s.trim_start_matches('.').replace("..", "_")
}

/// What goes into the support file. `data_dir` is the app's data folder (the log, the settings, the gateway and audit folders under it).
pub fn collect(data_dir: &Path, version: &str, suites: &[SuiteStatus], home: Option<&str>) -> Vec<Entry> {
    let mut paths = Paths::default();
    let mut out = vec![Entry {
        name: "README.txt".into(),
        text: "This file was made by LiOS-Surf for support. It holds the end of the app's log, each Suite's status and log, which tool of a Suite the AI used, when and whether it worked, the versions, and the model settings without the key.\nIt does not hold your chats, your files, or what a Suite was asked and answered. Keys and email addresses are taken out where LiOS-Surf knows their form. The paths of your folders and files read [path 1], [path 2].\nAn error line, or a Suite's own log, can still name a file or a person. Look through it before you send it.\n".into(),
    }];
    out.push(Entry {
        name: "versions.txt".into(),
        text: cleaned(&format!("LiOS-Surf {version}\nSystem {} {}\n", std::env::consts::OS, std::env::consts::ARCH), home, &mut paths),
    });
    let mut status = String::new();
    for s in suites {
        status.push_str(&cleaned(&format!("{} ({}) version {}: {}\n", s.name, s.id, s.version, s.status), home, &mut paths));
    }
    out.push(Entry { name: "suites.txt".into(), text: if status.is_empty() { "No Suites are installed.\n".into() } else { status } });
    // The model settings, without the key (the key lives only in the password store; the file never has it, and the clean-up is a second guard).
    if let Some(text) = tail(&data_dir.join("settings.json"), home, &mut paths) {
        out.push(Entry { name: "settings.txt".into(), text });
    }
    for file in [HOST_LOG, "host.log.1"] {
        if let Some(text) = tail(&data_dir.join(file), home, &mut paths) {
            out.push(Entry { name: format!("app-log/{file}"), text });
        }
    }
    // Each Suite's gateway folder: its log and its audit lines (tool name, outcome, duration).
    let gateway = data_dir.join("gateway");
    if let Ok(entries) = fs::read_dir(&gateway) {
        let mut dirs: Vec<_> = entries.flatten().filter(|e| e.path().is_dir()).collect();
        dirs.sort_by_key(|e| e.file_name());
        for dir in dirs {
            let id = safe(&dir.file_name().to_string_lossy());
            if let Some(text) = tail(&dir.path().join("gateway-audit.jsonl"), home, &mut paths) {
                out.push(Entry { name: format!("gateway-audit/{id}.jsonl"), text });
            }
            if let Ok(logs) = fs::read_dir(dir.path().join("logs")) {
                let mut logs: Vec<_> = logs.flatten().collect();
                logs.sort_by_key(|e| e.file_name());
                for log in logs {
                    if let Some(text) = tail(&log.path(), home, &mut paths) {
                        out.push(Entry { name: format!("suite-logs/{id}-{}", safe(&log.file_name().to_string_lossy())), text });
                    }
                }
            }
        }
    }
    // The host's own record of what the AI did through Suites, without what was asked and answered.
    if let Ok(entries) = fs::read_dir(data_dir.join("module-audit")) {
        let mut files: Vec<_> = entries.flatten().collect();
        files.sort_by_key(|e| e.file_name());
        for file in files {
            if let Ok(text) = fs::read_to_string(file.path()) {
                let steps: Vec<String> = text.lines().filter_map(step).collect();
                let text = cleaned(&steps.join("\n"), home, &mut paths);
                out.push(Entry { name: format!("audit/{}", safe(&file.file_name().to_string_lossy())), text });
            }
        }
    }
    out
}

/// The zip, in memory.
pub fn zip(entries: &[Entry]) -> std::io::Result<Vec<u8>> {
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    for e in entries {
        writer.start_file(e.name.as_str(), options).map_err(std::io::Error::other)?;
        writer.write_all(e.text.as_bytes())?;
    }
    Ok(writer.finish().map_err(std::io::Error::other)?.into_inner())
}

#[cfg(test)]
mod tests {
    use std::io::Read;

    use super::*;

    const KEY: &str = "sk-canary0123456789abcdefABCDEF";
    const BEARER: &str = "abcDEF123456789xyzCANARY";
    const EMAIL_CANARY: &str = "zed.user@example.com";
    const HOME: &str = "/Users/zed_user";
    const PASSWORD: &str = "hunter2hunter2";

    fn planted() -> String {
        // Two lines: a header line is hidden to its end, so the other things must be on a line of their own to be seen being cleaned.
        format!("{KEY} Authorization: Bearer {BEARER}\nmail {EMAIL_CANARY} at {HOME}/secret-project/notes.txt password={PASSWORD} https://user:pw99@example.com/data?api_key=zzz999#frag")
    }

    fn scratch(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("lios-support-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn unzip(bytes: &[u8]) -> Vec<(String, String)> {
        let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
        (0..archive.len())
            .map(|i| {
                let mut file = archive.by_index(i).unwrap();
                let mut text = String::new();
                file.read_to_string(&mut text).unwrap();
                (file.name().to_owned(), text)
            })
            .collect()
    }

    fn assert_clean(text: &str, whence: &str) {
        for canary in [KEY, BEARER, EMAIL_CANARY, HOME, PASSWORD, "pw99", "zzz999", "frag"] {
            assert!(!text.contains(canary), "{canary} survived in {whence}: {text}");
        }
    }

    #[test]
    fn a_key_a_token_an_email_and_the_home_folder_planted_everywhere_never_reach_the_zip() {
        let d = scratch("canary");
        let planted = planted();
        let json_lines: String = planted.lines().map(|l| format!("{{\"outcome\":\"{l}\"}}\n")).collect();
        let line = planted.replace('\n', " | ");
        fs::write(d.join(HOST_LOG), format!("{planted}\n")).unwrap();
        fs::write(d.join("settings.json"), format!(r#"{{"endpoint":{{"baseUrl":"https://api.example.com/v1?key={KEY}","modelId":"m","displayName":"{EMAIL_CANARY}"}},"apiKey":"{KEY}"}}"#)).unwrap();
        fs::create_dir_all(d.join("gateway/notes/logs")).unwrap();
        fs::write(d.join("gateway/notes/logs/server.log"), format!("{planted}\n")).unwrap();
        fs::write(d.join("gateway/notes/gateway-audit.jsonl"), &json_lines).unwrap();
        fs::create_dir_all(d.join("module-audit")).unwrap();
        let steps: String = planted.lines().map(|l| format!("{}\n", serde_json::json!({"atMs": 5, "module": "notes", "server": "s", "tool": "put", "args": l, "ok": true, "ms": 7, "output": l, "decision": l}))).collect();
        fs::write(d.join("module-audit/notes.jsonl"), &steps).unwrap();
        let suites = [SuiteStatus { id: "notes".into(), name: "Notes".into(), version: "1.2.0".into(), status: format!("needs a key; {line}") }];
        let entries = collect(&d, &format!("0.1.0 {line}"), &suites, Some(HOME));
        let files = unzip(&zip(&entries).unwrap());
        // Every kind of file is really in the zip (so the test cannot pass by leaving things out).
        for want in ["README.txt", "versions.txt", "suites.txt", "settings.txt", "app-log/host.log", "gateway-audit/notes.jsonl", "suite-logs/notes-server.log", "audit/notes.jsonl"] {
            assert!(files.iter().any(|(n, _)| n == want), "{want} is missing from {:?}", files.iter().map(|f| &f.0).collect::<Vec<_>>());
        }
        for (name, text) in &files {
            assert_clean(text, name);
        }
        // What is useful stays.
        let all: String = files.iter().map(|f| f.1.as_str()).collect();
        assert!(all.contains("Notes (notes) version 1.2.0: needs a key"), "{all}");
        assert!(all.contains("mail [email] at [path 1]") && !all.contains("secret-project"), "the email and the path are hidden: {all}");
        assert!(all.contains(r#"{"atMs":5,"module":"notes","ms":7,"ok":true,"server":"s","tool":"put"}"#), "which tool, when, and whether it worked: {all}");
        assert!(all.contains("api.example.com/v1"), "the settings keep the address without its key: {all}");
    }

    /// What the button and the README promise.
    #[test]
    fn a_clients_name_in_a_path_or_in_a_question_to_a_suite_and_a_chat_title_with_a_key_never_reach_the_zip() {
        let d = scratch("client");
        let title = format!("Letter to Meyer {KEY}");
        // Where these things really stand: the chat's own file, the list of folders, and what our program notes when something fails.
        fs::create_dir_all(d.join("profile/sessions/p1")).unwrap();
        fs::write(d.join("profile/sessions/p1/2026-12-20T10-00-00-000Z_c1.jsonl"), format!("{}\n", serde_json::json!({"type": "title", "title": title}))).unwrap();
        fs::write(d.join("projects.json"), format!(r#"[{{"id":"p1","name":"Meyer & Sons","path":"{HOME}/Clients/Meyer & Sons"}}]"#)).unwrap();
        for line in [
            format!("could not clear away {HOME}/Clients/Meyer & Sons/draft 1.docx: No such file or directory (os error 2)"),
            format!("could not keep this step: unable to open '{HOME}/Clients/Meyer's papers/a.txt': denied"),
            format!(r#"could not read "/Volumes/Office: old/Meyer/b.pdf" (os error 13)"#),
            r"could not read D:\Clients\Meyer\c.xlsx: Access is denied".to_owned(),
            r"could not read \\office\Meyer\c.xlsx: Access is denied".to_owned(),
            format!("again {HOME}/Clients/Meyer & Sons/draft 1.docx: busy"),
            format!("copied {HOME}/Library/Application Support/com.examplecompany.lios-surf/modules/notes/x to {HOME}/Clients/Meyer"),
            format!(r#"File "{HOME}/Library/Application Support/com.examplecompany.lios-surf/modules/notes/server.py", line 3"#),
        ] {
            note(&d, &line);
        }
        fs::create_dir_all(d.join("module-audit")).unwrap();
        let entry = crate::audit::AuditEntry { at_ms: 1, module: "notes".into(), server: "s".into(), tool: "search".into(), args: r#"{"client":"Meyer & Sons"}"#.into(), ok: false, ms: 9, output: "Meyer owes 300".into(), decision: "refused: Meyer".into() };
        fs::write(d.join("module-audit/notes.jsonl"), format!("{}\nMeyer, a broken line\n", serde_json::to_string(&entry).unwrap())).unwrap();
        let files = unzip(&zip(&collect(&d, "1", &[], Some(HOME))).unwrap());
        for (name, text) in &files {
            assert!(!text.contains("Meyer") && !text.contains(KEY) && !text.contains("Letter to"), "{name}: {text}");
        }
        let of = |want: &str| files.iter().find(|(name, _)| name == want).unwrap().1.clone();
        let log = of("app-log/host.log");
        for kept in ["could not clear away [path 1]: No such file or directory", "unable to open '[path 2]': denied", r#""[path 3]" (os error 13)"#, "[path 4]: Access is denied", "[path 5]: Access is denied", "again [path 1]: busy", "modules/notes/server.py\", line 3"] {
            assert!(log.contains(kept), "{kept}: {log}");
        }
        assert!(of("audit/notes.jsonl").contains(r#""ok":false,"server":"s","tool":"search""#), "{}", of("audit/notes.jsonl"));
        let _ = fs::remove_dir_all(d);
    }

    #[test]
    fn the_app_log_cleans_each_line_as_it_is_written_and_stays_bounded() {
        let d = scratch("note");
        note(&d, &planted());
        note(&d, "second\nline with a newline");
        let text = fs::read_to_string(d.join(HOST_LOG)).unwrap();
        assert_clean(&text, "host.log");
        assert_eq!(text.lines().count(), 2, "a newline in a line does not make two lines");
        fs::write(d.join(HOST_LOG), "x".repeat(300 * 1024)).unwrap();
        note(&d, "after");
        assert!(d.join("host.log.1").exists());
        assert!(fs::metadata(d.join(HOST_LOG)).unwrap().len() < 1000);
    }

    #[test]
    fn only_the_last_lines_of_a_long_log_are_kept_and_a_folder_name_cannot_climb_out_of_the_zip() {
        let d = scratch("tail");
        let body: String = (0..1000).map(|i| format!("line {i}\n")).collect();
        fs::write(d.join(HOST_LOG), body).unwrap();
        fs::create_dir_all(d.join("gateway/..%2f..%2fevil/logs")).unwrap();
        fs::write(d.join("gateway/..%2f..%2fevil/logs/a b.log"), "x\n").unwrap();
        let entries = collect(&d, "1", &[], None);
        let log = entries.iter().find(|e| e.name == "app-log/host.log").unwrap();
        assert_eq!(log.text.lines().count(), LINES_KEPT);
        assert!(log.text.contains("line 999") && !log.text.contains("line 100\n"));
        for e in &entries {
            assert!(!e.name.contains("..") && !e.name.starts_with('/'), "{}", e.name);
        }
    }

    #[test]
    fn the_file_name_has_a_date_and_no_path() {
        let name = file_name();
        assert!(Regex::new(r"^LiOS-Surf-support-\d{4}-\d{2}-\d{2}-\d{6}\.zip$").unwrap().is_match(&name), "{name}");
        assert_eq!(civil(0), (1970, 1, 1));
        assert_eq!(civil(20_454), (2026, 1, 1));
    }

    #[test]
    fn a_long_line_is_cut_between_two_letters_never_inside_one() {
        let dir = std::env::temp_dir().join(format!("lios-support-cut-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for before in 0..3 {
            note(&dir, &format!("{}{}", "a ".repeat(LINE_KEPT / 2 - 3) + &"b".repeat(before), "₹ ".repeat(20)));
        }
        let log = std::fs::read_to_string(dir.join(HOST_LOG)).unwrap();
        assert_eq!(log.lines().filter(|l| l.contains('₹')).count(), 3, "{log}");
        let _ = std::fs::remove_dir_all(dir);
    }
}
