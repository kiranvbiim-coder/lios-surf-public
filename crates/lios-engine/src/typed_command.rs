//! What a typed `/command` may do, whatever route it takes (sent, queued, steered, instead). The engine runs a command it can run without a terminal; any
//! other one, and every command given to a running turn, it hands to the model as plain words: a paid message, and for `/secrets add`, `/login` or `/join`
//! a key or a link given away. Such a line stops here.

use std::sync::OnceLock;

use crate::EngineError;

/// One command of the engine's own registry (`engineering/engine-registry.json`, pin `slash-commands/builtin-*.ts`).
#[derive(serde::Deserialize)]
struct Known {
    name: String,
    aliases: Vec<String>,
    /// The app lets the engine run it: the engine can without its terminal (it has a `handle` there) and the app has what it needs to show it.
    runs: bool,
}

/// A command of the engine that the app does not run: neither offered in the list nor sent. Where the engine could now run one (plan, loop, goal at
/// v19.8.14, without a screen here yet; `text-tools`, which lets written-out text run tools), this keeps it as it was.
pub(crate) fn held(name: &str) -> bool {
    known().iter().any(|k| !k.runs && k.name == name)
}

fn known() -> &'static [Known] {
    static LIST: OnceLock<Vec<Known>> = OnceLock::new();
    LIST.get_or_init(|| serde_json::from_str(include_str!("../../../engineering/engine-registry.json")).expect("checked by a test"))
}

/// Where a line is going.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Route {
    /// A message of its own: the engine runs the commands it can.
    Prompt,
    /// Into a turn that runs, or behind it: the engine runs no command there.
    IntoTurn,
}

/// What parts words for the engine: its JavaScript counts the byte order mark as space, Rust's `is_whitespace` does not. A check that splits on less than the
/// engine does lets a command past it.
pub(crate) fn is_space(c: char) -> bool {
    c.is_whitespace() || c == '\u{FEFF}'
}

/// The command a line names, as the engine reads it (pin `utils/src/slash-command.ts`: the name ends at the first space or `:`).
pub(crate) fn name(message: &str) -> Option<&str> {
    message.trim_start_matches(is_space).strip_prefix('/').map(|rest| rest.split(|c: char| is_space(c) || c == ':').next().unwrap_or(""))
}

/// Refuses a line that names a command of the engine and would reach the model as words. `person_has` says whether the person has a command of their own
/// by that name (a file, an extension), which the engine then runs.
pub(crate) fn check(message: &str, route: Route, person_has: impl FnOnce(&str) -> bool) -> Result<(), EngineError> {
    let Some(typed) = name(message) else { return Ok(()) };
    if typed.eq_ignore_ascii_case("lios-suggest") {
        return Err(EngineError::Refused("Nothing was sent: that command is LiOS's own.".to_owned()));
    }
    let Some(command) = known().iter().find(|k| std::iter::once(&k.name).chain(&k.aliases).any(|n| n.eq_ignore_ascii_case(typed))) else { return Ok(()) };
    // The engine then keeps the chat with the other folder, where the list of chats does not look: it would be gone from the list. Until the chats of a second
    // copy stand in the list too, it stays where it is.
    match command.name.as_str() {
        "wt" => return Err(EngineError::Refused(format!("/{typed} is not here yet: a chat that moves into a second copy of the folder would not be in your list any more. Nothing was moved. For work on the side make a branch: More tools, Git, New branch."))),
        "move" => return Err(EngineError::Refused(format!("/{typed} is not here yet: a chat that moves to another folder would not be in your list any more. Nothing was moved. Open that folder in the list of folders, or let the AI work there too: type /add-dir and the folder."))),
        _ => {}
    }
    // These make the engine copy the chat's raw words into memory, past the guard that keeps passwords and keys out of it (before-tool.js).
    if command.name == "memory" {
        let rest = message.trim_start_matches(is_space).get(1 + typed.len()..).unwrap_or("");
        let what = rest.trim_start_matches(|c: char| is_space(c) || c == ':').split(is_space).next().unwrap_or("").to_lowercase();
        if matches!(what.as_str(), "enqueue" | "rebuild" | "sync") {
            return Err(EngineError::Refused(format!("Nothing was done. /{typed} {what} would copy this whole chat into memory, with any password in it. What is worth keeping is remembered by itself.")));
        }
    }
    // A loop ends by a number the person gave. Its `--while` and `--until` run a command with no question, so they are not taken.
    if command.name == "loop" {
        engine_loop(message)?;
    }
    let exact = command.name == typed || command.aliases.iter().any(|a| a == typed);
    if command.runs && exact && route == Route::Prompt {
        return Ok(());
    }
    if !command.runs && exact && person_has(typed) {
        return Ok(());
    }
    let words = if command.runs && !exact {
        format!("Nothing was sent. Commands are written in small letters: /{}.", command.name)
    } else if command.runs {
        format!("/{typed} was not sent: a command runs only while the AI is not working. Wait for the answer or press Stop, then send it again.")
    } else if matches!(command.name.as_str(), "login" | "logout") {
        "Nothing was sent. Sign in and out in Settings, under Accounts.".to_owned()
    } else {
        format!("/{typed} does not work here with those words, so nothing was sent to the AI.")
    };
    Err(EngineError::Refused(words))
}

/// The line the engine gets for a typed one. A `/loop` line of a person or a page never reaches the engine: the engine reads options (`--until` runs a command)
/// out of a line by its own rules, so it only ever gets one the host wrote from the count and the words.
pub(crate) fn line_for_engine(message: &str) -> std::borrow::Cow<'_, str> {
    match name(message) {
        Some("loop") => engine_loop(message).map_or(message.into(), Into::into),
        _ => message.into(),
    }
}

const LOOP_FORM: &str = "Nothing was sent. Say how many times, up to 100, or for how long, up to 8 hours: /loop 5 or /loop 30m, and then what to do. /loop off ends it.";

/// What a loop is bounded by: a number of runs, or a time (`90s`, `30m`, `2h`), never more than 100 runs or 8 hours. It always has one of the two.
enum Bound {
    Runs(u32),
    Time,
}

fn bound(word: &str) -> Option<Bound> {
    let digits = word.len() - word.trim_start_matches(|c: char| c.is_ascii_digit()).len();
    let (number, unit) = word.split_at(digits);
    let number = number.parse::<u32>().ok().filter(|n| *n > 0)?;
    let seconds = match unit {
        "" => return (number <= 100).then_some(Bound::Runs(number)),
        "s" => 1,
        "m" => 60,
        "h" => 3600,
        _ => return None,
    };
    (number.checked_mul(seconds)? <= 8 * 3600).then_some(Bound::Time)
}

/// `/loop off`, or `/loop <runs or time> <words>` written anew: the person's N runs are the engine's first run and N - 1 more, and one run is the words alone.
/// The words begin with a letter or a digit and not with a unit of time, so the engine can read no option and no duration out of them.
fn engine_loop(message: &str) -> Result<String, EngineError> {
    const UNITS: [&str; 17] = ["s", "sec", "secs", "second", "seconds", "m", "min", "mins", "minute", "minutes", "h", "hr", "hrs", "hour", "hours", "d", "ms"];
    // Also what one side or the other takes for nothing at all: none of it may stand before the words.
    let blank = |c: char| is_space(c) || matches!(c, '\u{180e}' | '\u{200b}' | '\u{2060}');
    let refused = |words: &str| Err(EngineError::Refused(words.to_owned()));
    let line = message.trim_matches(blank);
    if line == "/loop off" {
        return Ok(line.to_owned());
    }
    let Some(rest) = line.strip_prefix("/loop").filter(|rest| rest.starts_with(is_space)) else { return refused(LOOP_FORM) };
    let rest = rest.trim_start_matches(blank);
    let (times, after) = rest.split_at(rest.find(blank).unwrap_or(rest.len()));
    let words = after.trim_start_matches(blank);
    let lower = words.to_lowercase();
    if words.starts_with('-') || lower.contains("--while") || lower.contains("--until") {
        return refused("Nothing was sent. What to repeat can not begin with a dash or hold --while or --until: those would run a command without asking you.");
    }
    let Some(limit) = bound(times).filter(|_| after.starts_with(is_space)) else { return refused(LOOP_FORM) };
    let first = lower.split(is_space).next().unwrap_or("");
    if !words.starts_with(char::is_alphanumeric) || UNITS.contains(&first) {
        return refused(LOOP_FORM);
    }
    Ok(match limit {
        Bound::Runs(1) => words.to_owned(),
        Bound::Runs(runs) => format!("/loop {} {words}", runs - 1),
        Bound::Time => format!("/loop {times} {words}"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_engine_only_gets_a_loop_line_the_host_wrote() {
        assert_eq!(line_for_engine("/loop off"), "/loop off");
        assert_eq!(line_for_engine("/loop 5 tidy the sheet"), "/loop 4 tidy the sheet", "five runs are five runs");
        assert_eq!(line_for_engine("\u{feff} /loop\u{a0}\t2\u{2028}tidy\u{feff}more \u{200b}"), "/loop 1 tidy\u{feff}more");
        assert_eq!(line_for_engine("/loop 1 tidy"), "tidy", "one run is an ordinary message");
        for line in ["/loop 90s tidy", "/loop 30m tidy", "/loop 8h tidy"] {
            assert_eq!(line_for_engine(line), line);
            assert!(!stopped(line, Route::Prompt), "{line}");
        }
        assert_eq!(line_for_engine("plain words"), "plain words");
        for blank in [' ', '\t', '\n', '\u{a0}', '\u{2028}', '\u{feff}', '\u{180e}', '\u{200b}', '\u{2060}', '\u{85}'] {
            for line in [format!("/loop 5 {blank}--until 'rm x' words"), format!("/loop 5 {blank}-x"), format!("/loop 5 s{blank}--while 'rm x' words")] {
                assert!(stopped(&line, Route::Prompt), "{line:?}");
            }
        }
        for line in ["/loop tidy", "/loop 101 x", "/loop 0 x", "/loop 5 tidy --UNTIL=rm", "/loop 90 hours of work", "/loop 9h x", "/loop 481m x", "/loop 0m x", "/loop 1d x", "/loop 10mm x", "/loop 99999999h x", "/loop --until x 5", "/loop:5 x", "/loop 5x y", "/loop 5"] {
            assert!(stopped(line, Route::Prompt), "{line}");
        }
    }

    /// Every place where the host goes by how a line starts, with each mark the engine's JavaScript takes for space.
    #[test]
    fn every_reader_of_a_line_parts_it_where_the_engine_does() {
        for space in ['\u{feff}', '\u{a0}', '\u{2028}', '\t'] {
            let line = |command: &str, rest: &str| format!("{space}/{command}{space}{rest}");
            assert!(stopped(&line("secrets", "add A b"), Route::Prompt), "held commands: {space:?}");
            assert!(stopped(&line("goal", "x"), Route::Prompt), "/goal: {space:?}");
            assert!(stopped(&line("move", "/tmp"), Route::Prompt), "/move: {space:?}");
            assert!(stopped(&line("fast", "on"), Route::IntoTurn), "queued and steered: {space:?}");
            assert_eq!(name(&line("forget-approvals", "")), Some("forget-approvals"), "approvals: {space:?}");
            assert!(crate::session_html::refuse_engine_pages(&line("share", "")).is_err(), "engine pages: {space:?}");
            assert_eq!(line_for_engine(&line("loop", "2 x")), "/loop 1 x", "{space:?}");
        }
    }

    #[test]
    fn a_chat_is_not_copied_into_memory_by_a_typed_command() {
        for line in ["/memory enqueue", "/memory rebuild", "/memory sync", "/memory:Enqueue", "\u{feff}/memory\u{a0} SYNC now"] {
            assert!(stopped(line, Route::Prompt), "{line:?}");
        }
        for line in ["/memory", "/memory view", "/memory stats", "/memory clear"] {
            assert!(!stopped(line, Route::Prompt), "{line:?}");
        }
    }

    fn stopped(line: &str, route: Route) -> bool {
        check(line, route, |_| false).is_err()
    }

    #[test]
    fn a_command_the_engine_cannot_run_here_never_goes_out_as_words() {
        for line in ["/secrets add MAIL hunter2", "/secrets:add MAIL hunter2", "  /login https://x.example/cb?code=1", "/join abc", "/providers", "/rewind 2", "/q", "/Secrets add A b"] {
            assert!(stopped(line, Route::Prompt), "{line}");
            assert!(stopped(line, Route::IntoTurn), "{line}");
        }
        assert!(!stopped("/fast on", Route::Prompt) && stopped("/fast on", Route::IntoTurn), "a running turn runs no command");
        assert!(!stopped("/models x", Route::Prompt) && stopped("/Fast on", Route::Prompt));
        for line in ["/etc/hosts is a file", "/skill:lios-demo go", "look at /secrets", "/", "plain"] {
            assert!(!stopped(line, Route::Prompt) && !stopped(line, Route::IntoTurn), "{line}");
        }
        for line in ["/wt", "/wt ideas", "/worktree ideas", "/move /tmp", "/cd /tmp", "/move"] {
            assert!(check(line, Route::Prompt, |_| true).unwrap_err().to_string().contains("not be in your list"), "{line}");
        }
        assert!(check("/plan my week", Route::Prompt, |name| name == "plan").is_ok(), "the person's own command of that name");
    }
}
