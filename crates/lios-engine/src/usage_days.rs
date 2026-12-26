//! What all chats of this app have used, by day, folder and model. The figures are the engine's own, from the files it keeps for each chat: every line is
//! read once, and only the sums are kept (`usage-days.json` in the profile), never a word of a chat. The engine copies the lines of a chat into the new
//! file when a chat is forked or branched, with the same id and time: a line is known by these two, so what was paid once is counted once, also when a
//! file is written anew. A chat that is deleted later has been paid for all the same: what it used stays in the sums of its days, and nothing says any more
//! which folder, model or sign-in it was (Quinn, 24 December 2026). Only the provider stays, or a subscription would be called money that was spent.

use std::{
    collections::{BTreeMap, HashSet},
    fs::File,
    io::{BufRead, BufReader, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::Mutex,
};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::Profile;

const VERSION: u32 = 2;
/// One reading at a time: two at once would both add the same new lines.
static READING: Mutex<()> = Mutex::new(());

/// What was used on one day in one folder with one model of one sign-in.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsedOnDay {
    /// `2026-12-24`, by the clock of this computer.
    pub day: String,
    pub folder: String,
    pub model: String,
    pub provider: String,
    /// The number of the sign-in, where the engine wrote it down.
    pub sign_in: Option<i64>,
    /// Answers.
    pub calls: u64,
    /// What the engine asked a model for by itself: naming a chat, shortening it.
    pub side: u64,
    pub input: u64,
    pub output: u64,
    pub cached: u64,
    /// As the engine wrote it, in millionths of a dollar: the list price, also where a subscription covers it.
    pub micro: u64,
    /// Calls for which the engine wrote no price.
    pub unpriced: u64,
}

#[derive(Default, Serialize, Deserialize)]
struct Known {
    /// How far the file was read, and a mark of what stood just before: the engine writes a chat anew, and shorter, and goes on in it.
    at: u64,
    before: u64,
    folder: String,
    /// What was counted in this file. It goes to the nameless sums of its days when the chat is deleted.
    #[serde(default)]
    days: Vec<UsedOnDay>,
}

#[derive(Default, Serialize, Deserialize)]
struct Book {
    version: u32,
    files: BTreeMap<String, Known>,
    /// The lines that were counted, 16 signs each.
    lines: String,
    /// Of chats that are deleted: without folder, model and sign-in. Up to version 1: of all chats, with them.
    days: Vec<UsedOnDay>,
}

/// FNV-1a: the same on every computer and in every version, which the kept file needs.
fn mark(parts: &[&[u8]]) -> u64 {
    parts.iter().flat_map(|p| p.iter().chain(&[0])).fold(0xcbf2_9ce4_8422_2325, |h, b| (h ^ u64::from(*b)).wrapping_mul(0x100_0000_01b3))
}

/// Seconds since 1970 of a time like `2026-12-24T22:40:00.000Z`.
fn seconds_of(time: &str) -> Option<i64> {
    let number = |from: usize, to: usize| time.get(from..to)?.parse::<i64>().ok();
    let (y, m, d) = (number(0, 4)?, number(5, 7)?, number(8, 10)?);
    // Days since 1 March of year 0 (Hinnant, "chrono-compatible low-level date algorithms").
    let (yy, mm) = if m > 2 { (y, m - 3) } else { (y - 1, m + 9) };
    let days = 365 * yy + yy / 4 - yy / 100 + yy / 400 + (153 * mm + 2) / 5 + d - 1 - 719_468;
    Some(days * 86_400 + number(11, 13)? * 3600 + number(14, 16)? * 60 + number(17, 19)?)
}

/// The day this computer's clock showed at that moment, summer time as it was then.
fn local_day(seconds: i64) -> Option<String> {
    let time = libc::time_t::try_from(seconds).ok()?;
    // SAFETY: both calls read `time` and write `parts`, which are ours, and keep neither.
    let parts = unsafe {
        let mut parts: libc::tm = std::mem::zeroed();
        #[cfg(unix)]
        let known = !libc::localtime_r(&time, &mut parts).is_null();
        #[cfg(windows)]
        let known = libc::localtime_s(&mut parts, &time) == 0;
        known.then_some(parts)?
    };
    Some(format!("{:04}-{:02}-{:02}", parts.tm_year + 1900, parts.tm_mon + 1, parts.tm_mday))
}

/// A mark of the last bytes before `at`.
fn mark_before(file: &mut File, at: u64) -> std::io::Result<u64> {
    let mut last = vec![0; at.min(4096) as usize];
    file.seek(SeekFrom::Start(at - last.len() as u64))?;
    file.read_exact(&mut last)?;
    Ok(mark(&[&last]))
}

fn chats_under(dir: &Path, found: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            chats_under(&path, found);
        } else if path.extension().is_some_and(|e| e == "jsonl") {
            found.push(path);
        }
    }
}

type Day = fn(i64) -> Option<String>;

impl UsedOnDay {
    fn add(&mut self, more: &Self) {
        self.calls += more.calls;
        self.side += more.side;
        self.input += more.input;
        self.output += more.output;
        self.cached += more.cached;
        self.micro += more.micro;
        self.unpriced += more.unpriced;
    }
    fn less(&mut self, gone: &Self) {
        self.calls = self.calls.saturating_sub(gone.calls);
        self.side = self.side.saturating_sub(gone.side);
        self.input = self.input.saturating_sub(gone.input);
        self.output = self.output.saturating_sub(gone.output);
        self.cached = self.cached.saturating_sub(gone.cached);
        self.micro = self.micro.saturating_sub(gone.micro);
        self.unpriced = self.unpriced.saturating_sub(gone.unpriced);
    }
    /// What may stay of a chat that is deleted.
    fn nameless(self) -> Self {
        Self { folder: String::new(), model: String::new(), sign_in: None, ..self }
    }
}

/// Into the sum of the same day, folder, model, provider and sign-in.
fn put(sums: &mut Vec<UsedOnDay>, more: UsedOnDay) {
    let of = |d: &UsedOnDay| (d.day.clone(), d.folder.clone(), d.model.clone(), d.provider.clone(), d.sign_in);
    match sums.iter_mut().find(|d| of(d) == of(&more)) {
        Some(sum) => sum.add(&more),
        None => sums.push(more),
    }
}

/// One answer (`answer`) or one side call, as the engine wrote it down.
fn used_of(said: &Value, usage: &Value, answer: bool, day: String, folder: String) -> UsedOnDay {
    let count = |name: &str| usage[name].as_u64().unwrap_or(0);
    let micro = (usage["cost"]["total"].as_f64().unwrap_or(0.0).max(0.0) * 1e6).round() as u64;
    UsedOnDay {
        day,
        folder,
        model: said["model"].as_str().unwrap_or_default().to_owned(),
        provider: said["provider"].as_str().unwrap_or_default().to_owned(),
        sign_in: said["credentialId"].as_i64(),
        calls: u64::from(answer),
        side: u64::from(!answer),
        input: count("input"),
        output: count("output"),
        cached: count("cacheRead") + count("cacheWrite"),
        micro,
        unpriced: u64::from(micro == 0),
    }
}

/// A run that saves no chat (the AI in shared work) goes into the same sums: the engine's figures only, under `name` in place of a folder, never a word of it.
pub(crate) fn add_run(profile: &Profile, name: &str, answers: &[Value]) -> std::io::Result<()> {
    let _one = READING.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let kept = profile.root().join("usage-days.json");
    let (mut book, ours) = kept_sums(&kept)?;
    // Sums of version 1 are first counted anew by the next reading; a run added before that would be taken for a deleted chat's.
    if !ours || book.version == 1 {
        return Ok(());
    }
    book.version = VERSION;
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |t| t.as_secs() as i64);
    let Some(day) = local_day(now) else { return Ok(()) };
    for said in answers.iter().filter(|m| m["usage"].is_object()) {
        put(&mut book.days, used_of(said, &said["usage"], true, day.clone(), name.to_owned()));
    }
    save(&book, &kept)
}

struct Reader {
    book: Book,
    seen: HashSet<u64>,
    /// The sums of version 1, which did not say from which chat they came: what of them is not found again was of deleted chats.
    before: Option<(HashSet<u64>, Vec<UsedOnDay>)>,
    day: Day,
}

/// The sums as they were kept, and whether they may be written. A file that is broken is put aside and the counting starts again; one of a newer version of
/// the app is left as it is; one that cannot be read now is an error, or the sums of deleted chats would be gone.
fn kept_sums(kept: &Path) -> std::io::Result<(Book, bool)> {
    let text = match std::fs::read(kept) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok((Book::default(), true)),
        Err(e) => return Err(e),
    };
    if serde_json::from_slice::<Value>(&text).is_ok_and(|v| v["version"].as_u64().is_some_and(|v| v > u64::from(VERSION))) {
        return Ok((Book::default(), false));
    }
    if let Ok(book) = serde_json::from_slice::<Book>(&text) {
        return Ok((book, true));
    }
    let aside = crate::safe_file::keep_aside(kept)?;
    crate::safe_file::say(format!("The sums of what your chats have used could not be read, so they were counted again. The old file is kept as {}.", aside.file_name().unwrap_or_default().to_string_lossy()));
    Ok((Book::default(), true))
}

impl Reader {
    fn new(mut book: Book, day: Day) -> Self {
        let old = book.version == 1;
        book.version = VERSION;
        let seen = (0..book.lines.len() / 16).filter_map(|n| u64::from_str_radix(book.lines.get(n * 16..n * 16 + 16)?, 16).ok()).collect();
        if old {
            let mut left = Vec::new();
            for day in std::mem::take(&mut book.days) {
                put(&mut left, day.nameless());
            }
            return Self { book: Book { version: VERSION, ..Book::default() }, seen: HashSet::new(), before: Some((seen, left)), day };
        }
        Self { book, seen, before: None, day }
    }

    /// Chats that are not there any more. One that only lies in another folder now is the same chat: its file keeps its name.
    fn gone(&mut self, root: &Path, files: &[(PathBuf, String)]) -> bool {
        let here: HashSet<&str> = files.iter().map(|(_, name)| name.as_str()).collect();
        // Only what is known not to be there: a folder that can't be read now has lost nothing.
        let gone: Vec<String> = self.book.files.keys().filter(|name| !here.contains(name.as_str()) && root.join(name).try_exists().is_ok_and(|is| !is)).cloned().collect();
        for name in &gone {
            let Some(known) = self.book.files.remove(name) else { continue };
            // Everything below the folder: a helper's file has only the helper's name, and lies under its chat's.
            let below = |name: &str| name.split_once('/').map(|(_, rest)| rest.to_owned());
            match files.iter().find(|(_, new)| below(new).is_some() && below(new) == below(name) && !self.book.files.contains_key(new)) {
                Some((_, moved)) => drop(self.book.files.insert(moved.clone(), known)),
                None => known.days.into_iter().for_each(|day| put(&mut self.book.days, day.nameless())),
            }
        }
        !gone.is_empty()
    }

    /// Reads on in one file. `false`: nothing was new.
    fn read_on(&mut self, path: &Path, name: &str, folder: &str) -> std::io::Result<bool> {
        let mut file = File::open(path)?;
        let len = file.metadata()?.len();
        let known = self.book.files.get(name);
        let mut at = 0;
        // Written anew since: read from its start, what was counted is known by its lines.
        if let Some(k) = known.filter(|k| k.at <= len)
            && mark_before(&mut file, k.at)? == k.before
        {
            if len == k.at {
                return Ok(false);
            }
            at = k.at;
        }
        let mut folder = known.map_or(folder, |k| &k.folder).to_owned();
        let mut days = known.map(|k| k.days.clone()).unwrap_or_default();
        file.seek(SeekFrom::Start(at))?;
        let mut lines = BufReader::new(file);
        let mut line = Vec::new();
        loop {
            line.clear();
            let read = lines.read_until(b'\n', &mut line)?;
            // The last line may still be being written.
            if line.last() != Some(&b'\n') {
                break;
            }
            at += read as u64;
            let has = |word: &[u8]| line.windows(word.len()).any(|w| w == word);
            if has(b"\"usage\"") || (folder.is_empty() && has(b"\"cwd\"")) {
                self.take(&line, &mut folder, &mut days);
            }
        }
        let before = mark_before(&mut lines.into_inner(), at)?;
        self.book.files.insert(name.to_owned(), Known { at, before, folder, days });
        Ok(true)
    }

    fn take(&mut self, line: &[u8], folder: &mut String, days: &mut Vec<UsedOnDay>) {
        // A line that is broken says nothing that could be counted; the ones after it do.
        let Ok(entry) = serde_json::from_slice::<Value>(line) else { return };
        let (said, usage, answer) = match entry["type"].as_str() {
            Some("session") => {
                if folder.is_empty() {
                    *folder = entry["cwd"].as_str().unwrap_or_default().to_owned();
                }
                return;
            }
            Some("message") if entry["message"]["role"] == "assistant" => (&entry["message"], &entry["message"]["usage"], true),
            Some("model_usage") => (&entry, &entry["usage"], false),
            _ => return,
        };
        let (id, time) = (entry["id"].as_str().unwrap_or_default(), entry["timestamp"].as_str().unwrap_or_default());
        let Some(day) = seconds_of(time).and_then(self.day).filter(|_| usage.is_object()) else { return };
        let mark = if id.is_empty() { mark(&[line]) } else { mark(&[id.as_bytes(), time.as_bytes()]) };
        if !self.seen.insert(mark) {
            return;
        }
        self.book.lines.push_str(&format!("{mark:016x}"));
        let used = used_of(said, usage, answer, day, folder.clone());
        if let Some((lines, left)) = &mut self.before
            && lines.contains(&mark)
            && let Some(sum) = left.iter_mut().find(|d| d.day == used.day && d.provider == used.provider)
        {
            sum.less(&used);
        }
        put(days, used);
    }
}

/// A chat that is brought in from another program was not paid for here: its answers are noted as counted, and add nothing to the sums. To be called before the
/// file stands among the chats.
pub(crate) fn not_ours(profile: &Profile, chat: &Path) -> std::io::Result<()> {
    let _one = READING.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let kept = profile.root().join("usage-days.json");
    let (book, ours) = kept_sums(&kept)?;
    if !ours {
        return Ok(());
    }
    let mut reader = Reader::new(book, |_| Some(String::new()));
    // Counted as seen, and what it used goes nowhere.
    let mut nowhere = Vec::new();
    let mut folder = String::new();
    for line in BufReader::new(File::open(chat)?).split(b'\n') {
        let mut line = line?;
        line.push(b'\n');
        reader.take(&line, &mut folder, &mut nowhere);
    }
    save(&reader.book, &kept)
}

fn save(book: &Book, kept: &Path) -> std::io::Result<()> {
    let fresh = kept.with_extension(format!("{}.new", std::process::id()));
    std::fs::write(&fresh, serde_json::to_vec(book)?)?;
    std::fs::rename(&fresh, kept)
}

/// The sums of all chats of this profile, newest day first.
pub fn usage_days(profile: &Profile) -> std::io::Result<Vec<UsedOnDay>> {
    sums(profile, local_day)
}

fn sums(profile: &Profile, day: Day) -> std::io::Result<Vec<UsedOnDay>> {
    let _one = READING.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let (root, kept) = (profile.sessions_dir(), profile.root().join("usage-days.json"));
    let mut files = Vec::new();
    chats_under(&root, &mut files);
    // By their names, which begin with the time: the chat that was forked is read before its copy. A helper's file comes after its chat's.
    let place = |path: &Path| {
        let parts: Vec<String> = path.strip_prefix(&root).unwrap_or(path).components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect();
        let chat = parts.get(1).map(|name| name.trim_end_matches(".jsonl").to_owned()).unwrap_or_default();
        (chat, parts.len(), parts.join("/"))
    };
    files.sort_by_cached_key(|path| place(path));
    let (book, ours) = kept_sums(&kept)?;
    let mut reader = Reader::new(book, day);
    let files: Vec<(PathBuf, String)> = files.into_iter().map(|path| { let name = place(&path).2; (path, name) }).collect();
    let mut new = root.is_dir() && reader.gone(&root, &files);
    let mut chat_folder = (String::new(), String::new());
    for (path, name) in files {
        let chat = place(&path).0;
        if chat_folder.0 != chat {
            chat_folder = (chat, String::new());
        }
        match reader.read_on(&path, &name, &chat_folder.1) {
            Ok(more) => new |= more,
            // One file that cannot be read is left out until it can.
            Err(e) => drop(crate::unwaited::or_log("read what a chat has used", Err::<(), _>(e))),
        }
        if chat_folder.1.is_empty() {
            chat_folder.1 = reader.book.files.get(&name).map(|k| k.folder.clone()).unwrap_or_default();
        }
    }
    if let Some((_, left)) = reader.before.take() {
        new = true;
        left.into_iter().filter(|d| d.calls + d.side > 0).for_each(|day| put(&mut reader.book.days, day));
    }
    let mut days = reader.book.days.clone();
    reader.book.files.values().flat_map(|k| &k.days).for_each(|day| put(&mut days, day.clone()));
    days.sort_by(|a, b| (&a.day, &a.folder, &a.model, &a.provider, a.sign_in).cmp(&(&b.day, &b.folder, &b.model, &b.provider, b.sign_in)));
    if new && ours {
        save(&reader.book, &kept)?;
    }
    days.reverse();
    // The window gets names of folders, not where they lie; two of one name are told apart by the folder they are in.
    let paths: HashSet<String> = days.iter().map(|d| d.folder.clone()).collect();
    let last = |path: &str, from_end: usize| Path::new(path).components().rev().nth(from_end).map(|c| c.as_os_str().to_string_lossy().into_owned()).unwrap_or_default();
    for day in &mut days {
        let name = last(&day.folder, 0);
        let twice = paths.iter().filter(|p| last(p, 0) == name).count() > 1;
        day.folder = if twice { format!("{name} (in {})", last(&day.folder, 1)) } else { name };
    }
    Ok(days)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn answer(id: &str, time: &str, cost: f64) -> String {
        format!("{}\n", serde_json::json!({"type": "message", "id": id, "timestamp": time, "message": {"role": "assistant", "provider": "p", "model": "m", "content": [{"type": "text", "text": "SECRET WORDS"}], "usage": {"input": 10, "output": 2, "cacheRead": 5, "cacheWrite": 0, "totalTokens": 17, "cost": {"total": cost}}}}))
    }

    fn head(folder: &str) -> String {
        format!("{}\n", serde_json::json!({"type": "session", "id": "s", "cwd": folder}))
    }

    fn world(name: &str) -> (Profile, PathBuf) {
        let root = std::env::temp_dir().join(format!("lios-usage-days-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root); // ignored: usually there is none
        let profile = Profile::create(&root).unwrap();
        std::fs::create_dir_all(profile.sessions_dir().join("a")).unwrap();
        (profile, root)
    }

    const T: &str = "2026-12-24T10:00:00.000Z";

    fn utc(seconds: i64) -> Option<String> {
        moved(seconds, |_| 0)
    }

    /// The day by a clock that is `ahead` seconds before UTC at that moment: the date whose midnight begins it.
    fn moved(seconds: i64, ahead: fn(i64) -> i64) -> Option<String> {
        let days = (seconds + ahead(seconds)).div_euclid(86_400);
        (0..200_000).find_map(|n| {
            let text = format!("{:04}-{:02}-{:02}", 2024 + n / 372, n / 31 % 12 + 1, n % 31 + 1);
            (seconds_of(&format!("{text}T00:00:00.000Z"))? == days * 86_400).then_some(text)
        })
    }

    #[test]
    fn a_time_is_read_and_its_day_is_the_one_the_clock_showed_then() {
        assert_eq!(seconds_of("1970-01-02T00:00:01.000Z"), Some(86_401));
        assert_eq!(seconds_of("2026-12-24T10:00:00.000Z"), Some(1_798_106_400));
        assert_eq!(seconds_of("2028-02-29T00:00:00.000Z").unwrap() + 86_400, seconds_of("2028-03-01T00:00:00.000Z").unwrap());
        assert_eq!(seconds_of("yesterday"), None);
        // The clock of the computer the test runs on, in winter and in summer, against its own `date`.
        for time in ["2026-01-15T22:30:00.000Z", "2026-07-15T22:30:00.000Z", "2026-07-15T23:30:00.000Z"] {
            let seconds = seconds_of(time).unwrap();
            let said = [vec!["-d".to_owned(), format!("@{seconds}")], vec!["-r".to_owned(), seconds.to_string()]].into_iter().find_map(|how| {
                let out = std::process::Command::new("date").args(how).arg("+%Y-%m-%d").output().ok()?;
                out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_owned())
            });
            if let Some(said) = said {
                eprintln!("DAY {time} {said}");
                assert_eq!(local_day(seconds).unwrap(), said, "{time}");
            }
        }
    }

    #[test]
    fn a_day_goes_by_the_clock_of_that_day_and_not_of_today() {
        fn clock(seconds: i64) -> Option<String> {
            moved(seconds, |at| if (seconds_of("2026-03-29T01:00:00.000Z").unwrap()..seconds_of("2026-10-25T01:00:00.000Z").unwrap()).contains(&at) { 7200 } else { 3600 })
        }
        let (profile, root) = world("clock");
        std::fs::write(profile.sessions_dir().join("a/1.jsonl"), head("/w/n") + &answer("1", "2026-07-15T22:30:00.000Z", 0.5) + &answer("2", "2026-01-15T22:30:00.000Z", 0.5)).unwrap();
        assert_eq!(sums(&profile, clock).unwrap().into_iter().map(|d| d.day).collect::<Vec<_>>(), ["2026-07-16", "2026-01-15"]);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn every_answer_is_counted_once_through_forks_new_files_and_broken_lines() {
        let (profile, root) = world("once");
        let chat = profile.sessions_dir().join("a/2026-12-24T10-00_one.jsonl");
        let first = head("/w/notes") + &answer("1", T, 0.5) + "{\"type\":\"message\", broken \"usage\"\n" + &answer("2", T, 0.0);
        std::fs::write(&chat, &first).unwrap();
        // A helper's file has its own header, and belongs to the folder of its chat.
        std::fs::create_dir_all(chat.with_extension("")).unwrap();
        std::fs::write(chat.with_extension("").join("helper.jsonl"), head("/tmp/somewhere") + &answer("h", T, 0.25)).unwrap();
        let add = |days: &[UsedOnDay]| (days.iter().map(|d| d.calls).sum::<u64>(), days.iter().map(|d| d.micro).sum::<u64>());
        let days = sums(&profile, utc).unwrap();
        assert_eq!(days, [UsedOnDay { day: "2026-12-24".into(), folder: "notes".into(), model: "m".into(), provider: "p".into(), sign_in: None, side: 0, calls: 3, input: 30, output: 6, cached: 15, micro: 750_000, unpriced: 1 }]);
        assert_eq!(add(&sums(&profile, utc).unwrap()), (3, 750_000), "read again, nothing is new");
        // A fork: all lines of the chat under a new header, and one answer more. Half a line at the end waits.
        let more = answer("3", "2026-12-25T10:00:00.000Z", 1.0);
        let fork = profile.sessions_dir().join("a/2026-12-25T10-00_two.jsonl");
        std::fs::write(&fork, first.clone() + &more + "{\"type\":\"message\",\"id\":\"4\"").unwrap();
        let days = sums(&profile, utc).unwrap();
        assert_eq!((add(&days), days[0].day.as_str(), days[0].calls), ((4, 1_750_000), "2026-12-25", 1), "newest first, the copies are not counted");
        // The file is written anew, shorter; then a chat is deleted. What was paid stays paid, once.
        std::fs::write(&fork, head("/w/notes") + &more).unwrap();
        std::fs::remove_file(&chat).unwrap();
        assert_eq!(add(&sums(&profile, utc).unwrap()), (4, 1_750_000));
        std::fs::OpenOptions::new().append(true).open(&fork).unwrap().write_all(answer("5", T, 0.25).as_bytes()).unwrap();
        assert_eq!(add(&sums(&profile, utc).unwrap()), (5, 2_000_000));
        let kept = std::fs::read_to_string(profile.root().join("usage-days.json")).unwrap();
        assert!(!kept.contains("SECRET"), "words of a chat are kept: {kept}");
        std::fs::remove_dir_all(root).unwrap();
    }

    /// The engine writes a chat anew without old results and goes on in it: by the next look the file is as long as it was, or longer.
    #[test]
    fn a_chat_written_smaller_that_grew_again_is_read_from_its_start() {
        for longer in [false, true] {
            let (profile, root) = world(if longer { "longer" } else { "as-long" });
            let chat = profile.sessions_dir().join("a/1.jsonl");
            let result = |n: usize| format!("{}\n", serde_json::json!({"type": "message", "id": "r", "timestamp": T, "message": {"role": "toolResult", "content": "x".repeat(n)}}));
            let (one, two) = (answer("1", T, 0.5), answer("2", T, 0.25));
            std::fs::write(&chat, head("/w/notes") + &result(10_000) + &one).unwrap();
            assert_eq!(sums(&profile, utc).unwrap()[0].calls, 1);
            let rest = 10_000 - two.len() + if longer { 7 } else { 0 };
            std::fs::write(&chat, head("/w/notes") + &one + &two + &result(rest)).unwrap();
            let used = sums(&profile, utc).unwrap();
            assert_eq!((used[0].calls, used[0].micro), (2, 750_000), "longer: {longer}");
            std::fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn a_deleted_chat_leaves_only_the_total_of_its_day_and_one_that_moved_is_not_deleted() {
        let (profile, root) = world("deleted");
        let (keep, gone) = (profile.sessions_dir().join("a/1.jsonl"), profile.sessions_dir().join("a/2.jsonl"));
        std::fs::write(&keep, head("/w/notes") + &answer("1", T, 0.5)).unwrap();
        std::fs::write(&gone, head("/w/secret-client") + &answer("2", T, 0.25).replace("\"model\":\"m\"", "\"model\":\"other\"")).unwrap();
        assert_eq!(sums(&profile, utc).unwrap().len(), 2);
        std::fs::create_dir_all(profile.sessions_dir().join("b")).unwrap();
        std::fs::rename(&keep, profile.sessions_dir().join("b/1.jsonl")).unwrap();
        std::fs::remove_file(&gone).unwrap();
        for _ in 0..2 {
            let used: Vec<_> = sums(&profile, utc).unwrap().into_iter().map(|d| (d.folder, d.model, d.provider, d.calls, d.micro)).collect();
            let of = |folder: &str, model: &str, micro| (folder.to_owned(), model.to_owned(), "p".to_owned(), 1, micro);
            assert_eq!(used, [of("notes", "m", 500_000), of("", "", 250_000)]);
        }
        let kept = std::fs::read_to_string(profile.root().join("usage-days.json")).unwrap();
        assert!(!kept.contains("secret-client") && !kept.contains("other") && !kept.contains("2.jsonl"), "{kept}");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_helper_of_another_chat_with_the_same_name_does_not_take_over_what_a_deleted_one_used() {
        let (profile, root) = world("helpers");
        let of = |chat: &str| profile.sessions_dir().join("a").join(chat);
        for (chat, folder, id) in [("1", "/w/secret-client", "1"), ("2", "/w/notes", "2")] {
            std::fs::write(of(&format!("{chat}.jsonl")), head(folder)).unwrap();
            if chat == "1" {
                std::fs::create_dir(of(chat)).unwrap();
                std::fs::write(of(chat).join("Explore.jsonl"), answer(id, T, 0.5)).unwrap();
            }
        }
        sums(&profile, utc).unwrap();
        // One chat goes, and in the same reading the other has a new helper of that name.
        std::fs::remove_file(of("1.jsonl")).unwrap();
        std::fs::remove_dir_all(of("1")).unwrap();
        std::fs::create_dir(of("2")).unwrap();
        std::fs::write(of("2").join("Explore.jsonl"), answer("3", T, 0.25)).unwrap();
        let used: Vec<_> = sums(&profile, utc).unwrap().into_iter().map(|d| (d.folder, d.calls, d.micro)).collect();
        assert_eq!(used, [("notes".to_owned(), 1, 250_000), (String::new(), 1, 500_000)]);
        std::fs::remove_dir_all(root).unwrap();
    }

    /// Version 1 kept one sum for all chats of a folder: what the chats that are there do not explain was of deleted ones.
    #[test]
    fn sums_of_the_version_before_lose_the_names_of_chats_that_were_deleted_then() {
        let (profile, root) = world("before");
        std::fs::write(profile.sessions_dir().join("a/1.jsonl"), head("/w/notes") + &answer("1", T, 0.5) + &answer("3", T, 1.0)).unwrap();
        let line = |id: &str| format!("{:016x}", mark(&[id.as_bytes(), T.as_bytes()]));
        let sum = |folder: &str| serde_json::json!({"day": "2026-12-24", "folder": folder, "model": "m", "provider": "p", "signIn": null, "calls": 1, "side": 0, "input": 10, "output": 2, "cached": 5, "micro": 500_000, "unpriced": 0});
        // Answer 3 came after the last reading by the version before.
        let book = serde_json::json!({"version": 1, "files": {"a/1.jsonl": {"at": 1, "before": 1, "folder": "/w/notes"}, "a/2.jsonl": {"at": 1, "before": 1, "folder": "/w/secret-client"}}, "lines": line("1") + &line("2"), "days": [sum("/w/notes"), sum("/w/secret-client")]});
        std::fs::write(profile.root().join("usage-days.json"), book.to_string()).unwrap();
        let used: Vec<_> = sums(&profile, utc).unwrap().into_iter().map(|d| (d.folder, d.calls, d.micro)).collect();
        assert_eq!(used, [("notes".to_owned(), 2, 1_500_000), (String::new(), 1, 500_000)]);
        assert!(!std::fs::read_to_string(profile.root().join("usage-days.json")).unwrap().contains("secret-client"));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn sign_ins_stay_apart_and_naming_a_chat_is_no_answer() {
        let (profile, root) = world("who");
        let by = |id: &str, sign_in: i64| answer(id, T, 0.5).replace("\"provider\":\"p\"", &format!("\"provider\":\"p\",\"credentialId\":{sign_in}"));
        let title = format!("{}\n", serde_json::json!({"type": "model_usage", "id": "t", "timestamp": T, "purpose": "title", "provider": "p", "model": "m", "usage": {"input": 1, "output": 1, "cost": {"total": 0.25}}}));
        std::fs::write(profile.sessions_dir().join("a/1.jsonl"), head("/w/n") + &by("1", 7) + &by("2", 8) + &title).unwrap();
        let mut used: Vec<_> = sums(&profile, utc).unwrap().into_iter().map(|d| (d.provider, d.sign_in, d.calls, d.side, d.micro)).collect();
        used.sort();
        assert_eq!(used, [("p".to_owned(), None, 0, 1, 250_000), ("p".to_owned(), Some(7), 1, 0, 500_000), ("p".to_owned(), Some(8), 1, 0, 500_000)]);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn sums_of_a_newer_version_are_left_alone_and_what_cannot_be_read_now_is_not_replaced() {
        let (profile, root) = world("newer");
        let kept = profile.root().join("usage-days.json");
        std::fs::write(profile.sessions_dir().join("a/1.jsonl"), head("/w/n") + &answer("1", T, 0.5)).unwrap();
        std::fs::write(&kept, "{\"version\":99,\"days\":{}}").unwrap();
        assert_eq!(sums(&profile, utc).unwrap()[0].calls, 1);
        assert_eq!(std::fs::read_to_string(&kept).unwrap(), "{\"version\":99,\"days\":{}}");
        std::fs::remove_file(&kept).unwrap();
        std::fs::create_dir(&kept).unwrap(); // there, and not to be read
        assert!(sums(&profile, utc).is_err());
        assert!(kept.is_dir());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn two_folders_of_one_name_are_told_apart_and_a_kept_file_that_broke_is_built_anew() {
        let (profile, root) = world("names");
        std::fs::write(profile.sessions_dir().join("a/1.jsonl"), head("/w/one/notes") + &answer("1", T, 0.5)).unwrap();
        std::fs::write(profile.sessions_dir().join("a/2.jsonl"), head("/w/two/notes") + &answer("2", T, 0.5)).unwrap();
        std::fs::write(profile.root().join("usage-days.json"), "{\"version\":1,").unwrap();
        let mut names: Vec<String> = sums(&profile, utc).unwrap().into_iter().map(|d| d.folder).collect();
        names.sort();
        assert_eq!(names, ["notes (in one)", "notes (in two)"]);
        assert_eq!(std::fs::read_to_string(profile.root().join("usage-days (could not be read).json")).unwrap(), "{\"version\":1,", "the broken one is kept");
        std::fs::remove_dir_all(root).unwrap();
    }
}
