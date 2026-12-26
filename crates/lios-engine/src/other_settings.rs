//! What other AI programs on this computer were told and given, copied over one by one: their instructions, skills, commands and tool servers. Theirs are only
//! read. Nothing comes without the person's press on exactly that thing, and no key comes at all: of a tool server's keys the names go over, the values are
//! typed in again (they live in the computer's password store, see `user_mcp.rs`), and a key that stands in a text is hidden in the copy.

use std::{
    collections::BTreeMap,
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex},
};

use regex::{Captures, Regex};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{
    mcp_servers::{self, McpError},
    profile::Profile,
    redact::{HIDDEN, keys_left_out, plain_value, redact, secret_flag, secret_variable, without_codes, without_keys},
    safe_file, skills_own,
    unwaited::clear_scratch,
    user_mcp,
};

const MAX_TEXT: u64 = 256 * 1024;
/// Claude Code keeps much more than its tool servers in one file.
const MAX_LIST: u64 = 32 * 1024 * 1024;
const MAX_COMMANDS: usize = 1000;

const IS_A_LINK: &str = "It is a link to a place outside of that program's folder, so it is not followed.";
const TOO_BIG: &str = "It is too big to be brought over (256 KB at most).";
const UNREADABLE: &str = "It could not be read.";
const HERE: &str = "Something with that name is already here. It was left as it is.";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Instructions,
    Skill,
    Command,
    Server,
}

/// One thing the other program has.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OtherSetting {
    pub kind: Kind,
    pub name: String,
    /// One line of what it is, with keys hidden.
    pub says: String,
    pub here: bool,
    /// Why it cannot be brought over, in plain words.
    pub blocked: Option<String>,
    /// What it starts: the whole start line of a tool server, the programs that lie in a skill.
    pub runs: Vec<String>,
    /// The names of the keys the person has to type in again.
    pub keys: Vec<String>,
    /// What stays behind and has no field here to type it into again.
    pub left_out: Vec<String>,
    /// It comes switched off.
    pub off: bool,
}

/// What came of one press.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Brought {
    pub name: String,
    pub keys: Vec<String>,
    pub left_out: Vec<String>,
    pub off: bool,
    /// Something in it looked like a key and is hidden in the copy.
    pub hidden: bool,
}

/// Where a program keeps its things.
struct Place {
    id: &'static str,
    name: &'static str,
    home: PathBuf,
    root: PathBuf,
    instructions: &'static str,
    commands: &'static str,
    servers: Vec<PathBuf>,
}

fn places(home: &Path) -> [Place; 3] {
    let place = |id, name, root: &str, instructions, commands, servers: &[&str]| Place { id, name, home: home.to_owned(), root: home.join(root), instructions, commands, servers: servers.iter().map(|f| home.join(f)).collect() };
    [
        place("claude", "Claude Code", ".claude", "CLAUDE.md", "commands", &[".claude.json", ".claude/settings.json"]),
        place("codex", "Codex", ".codex", "AGENTS.md", "prompts", &[".codex/config.toml"]),
        place("terminal", "the AI program in the terminal", ".omp/agent", "AGENTS.md", "commands", &[".omp/agent/mcp.json"]),
    ]
}

/// Which of the programs are there.
pub fn other_settings_programs(home: &Path) -> Vec<&'static str> {
    places(home).iter().filter(|p| p.root.is_dir()).map(|p| p.id).collect()
}

fn place(home: &Path, source: &str) -> Result<Place, String> {
    places(home).into_iter().find(|p| p.id == source).ok_or_else(|| "That program is not known here.".into())
}

impl Place {
    /// Whether a file or folder really lies with the program. A link may lead anywhere, also to what the person never meant to give away.
    fn holds(&self, path: &Path) -> bool {
        let Ok(real) = path.canonicalize() else { return false };
        // Claude Code's list of servers lies beside its folder.
        let beside = path.parent() == Some(self.home.as_path()) && self.home.canonicalize().is_ok_and(|home| real.parent() == Some(home.as_path()) && real.file_name() == path.file_name());
        beside || self.root.canonicalize().is_ok_and(|root| real.starts_with(root))
    }

    /// The text of a file of the program; `None` when there is none.
    fn text(&self, file: &Path, most: u64) -> Result<Option<String>, String> {
        match file.symlink_metadata() {
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err(UNREADABLE.into()),
            Ok(_) if !self.holds(file) => return Err(if file.exists() { IS_A_LINK } else { UNREADABLE }.into()),
            Ok(_) => {}
        }
        let meta = file.metadata().map_err(|_| UNREADABLE)?;
        if !meta.is_file() {
            return Err(UNREADABLE.into());
        }
        if meta.len() > most {
            return Err(TOO_BIG.into());
        }
        skills_own::read_text(file).map(Some).map_err(|_| UNREADABLE.into())
    }

    fn heading(&self) -> String {
        format!("# Brought over from {}", self.name)
    }
}

/// What the program has, in the order of the page. Reads only.
pub fn look(home: &Path, profile: &Profile, source: &str) -> Result<Vec<OtherSetting>, String> {
    let place = place(home, source)?;
    Ok([Kind::Instructions, Kind::Skill, Kind::Command, Kind::Server].into_iter().flat_map(|kind| list(&place, profile, kind)).collect())
}

fn list(place: &Place, profile: &Profile, kind: Kind) -> Vec<OtherSetting> {
    let mut all: Vec<OtherSetting> = match kind {
        Kind::Instructions => instructions(place, profile).into_iter().collect(),
        Kind::Skill => skills(place, profile).into_iter().map(|(_, skill)| skill).collect(),
        Kind::Command => commands(place, profile).into_iter().map(|(_, command)| command).collect(),
        Kind::Server => servers(place, profile).into_iter().map(|(_, server)| server).collect(),
    };
    all.sort_by_cached_key(|s| s.name.to_lowercase());
    all
}

fn setting(kind: Kind, name: &str, says: String) -> OtherSetting {
    OtherSetting { kind, name: name.to_owned(), says, here: false, blocked: None, runs: Vec::new(), keys: Vec::new(), left_out: Vec::new(), off: false }
}

/// Copies one thing into the profile. `name` is one of [`look`]'s and is looked up again, never used as a path.
pub fn bring(home: &Path, profile: &Profile, source: &str, kind: Kind, name: &str) -> Result<Brought, String> {
    // Two presses at once would both find that nothing is here yet.
    static ONE: Mutex<()> = Mutex::new(());
    let _one = safe_file::hold(&ONE);
    let place = place(home, source)?;
    let found = |s: &OtherSetting| s.name == name;
    let free = |s: OtherSetting| match s.blocked {
        Some(why) => Err(why),
        None if s.here => Err(HERE.to_owned()),
        None => Ok(s),
    };
    const GONE: &str = "That is not there any more.";
    let scratch = profile.root().join("tmp/bring-over");
    clear_scratch(&scratch);
    let brought = match kind {
        Kind::Instructions => {
            free(instructions(&place, profile).filter(found).ok_or(GONE)?)?;
            bring_instructions(&place, profile)
        }
        Kind::Command => {
            let (file, command) = commands(&place, profile).into_iter().find(|(_, s)| found(s)).ok_or(GONE)?;
            free(command)?;
            bring_command(&place, profile, &file)
        }
        Kind::Skill => {
            let (folder, skill) = skills(&place, profile).into_iter().find(|(_, s)| found(s)).ok_or(GONE)?;
            free(skill)?;
            bring_skill(profile, &folder, &scratch)
        }
        Kind::Server => {
            let (plan, server) = servers(&place, profile).into_iter().find(|(_, s)| found(s)).ok_or(GONE)?;
            free(server)?;
            bring_server(profile, name, &plan.ok_or(UNREADABLE)?, &scratch)
        }
    };
    clear_scratch(&scratch);
    brought
}

fn io(e: impl std::fmt::Display) -> String {
    format!("It could not be copied: {}", redact(&e.to_string()))
}

/// The first words of a text, without the marks of a heading.
fn first_words(text: &str) -> String {
    let line = text.lines().map(|l| l.trim().trim_start_matches('#').trim()).find(|l| !l.is_empty() && *l != "---").unwrap_or_default();
    short(line)
}

fn short(line: &str) -> String {
    let shown = redact(line);
    if shown.chars().count() <= 160 { shown } else { shown.chars().take(159).chain(['…']).collect() }
}

// ------------------------------------------------------------------------------------------------ texts without keys

/// Program files, in which a word after `token =` is a name and not the token. Shell and settings files are not among them.
const CODE: [&str; 20] = ["py", "js", "mjs", "cjs", "ts", "tsx", "jsx", "rb", "go", "rs", "java", "kt", "swift", "php", "lua", "r", "c", "h", "cpp", "cs"];

/// Whether what the rules took for a key only says where the key comes from (`Bearer $API_KEY`, `<your-token>`, in code `api_key=api_key`). A skill whose
/// examples and programs lost these would no longer work. The whole word has to have that form, so that nothing of a key can pass with it.
fn stands_for_a_key(was: &str, code: bool, before: Option<char>) -> bool {
    static SCHEME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(?i:bearer|basic|token)\s+").expect("a built-in pattern"));
    static PLACE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^(?:\$\([a-z_./-]+|\$\{?[a-z_]*(?:token|key|pass|secret|auth)[a-z_]*\}?|\{\{?\s*[A-Za-z_.]+\s*\}?\}?|<[A-Za-z _-]+>)$").expect("a built-in pattern")
    });
    static NAME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[A-Za-z_][A-Za-z_.]*(?:[(\[].*)?$").expect("a built-in pattern"));
    let value = SCHEME.replace(was.trim(), "");
    value.starts_with(['$', '<']) && plain_value(&value) || PLACE.is_match(&value) || code && !matches!(before, Some('"' | '\'' | '`')) && NAME.is_match(was)
}

/// The text with its keys hidden.
fn hide(text: &str, code: bool) -> String {
    let text = keys_left_out(text);
    let masked = without_keys(&text);
    if masked == text {
        return text;
    }
    // The rules only put `[hidden]` in the place of something: what stands between two of these is found again in the text, and what was hidden lies between.
    let parts: Vec<&str> = masked.split(HIDDEN).collect();
    let (Some(first), Some(last)) = (parts.first(), parts.last()) else { return masked };
    if parts.len() < 2 || !text.starts_with(first) || !text.ends_with(last) {
        return masked;
    }
    let (mut out, mut at) = ((*first).to_owned(), first.len());
    for (n, part) in parts.iter().enumerate().skip(1) {
        let end = if n + 1 == parts.len() { Some(text.len() - part.len()) } else { text.get(at..).and_then(|rest| rest.find(part)).map(|n| at + n) };
        let Some(was) = end.and_then(|end| text.get(at..end)) else { return masked };
        let before = text[..at].chars().next_back();
        match was.split_once('`') {
            _ if stands_for_a_key(was, code, before) => out.push_str(was),
            // The rule for a header takes the whole line, also when the example ends in it.
            Some((example, after)) if stands_for_a_key(example, code, before) => out.push_str(&format!("{example}`{}", hide(after, code))),
            _ => out.push_str(HIDDEN),
        }
        out.push_str(part);
        at += was.len() + part.len();
    }
    out
}

/// Hides the keys in every file of a copied folder. `true`: there were some.
fn hide_in(dir: &Path) -> std::io::Result<bool> {
    let mut hidden = false;
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        if path.is_dir() {
            hidden |= hide_in(&path)?;
            continue;
        }
        let code = path.extension().and_then(|e| e.to_str()).is_some_and(|e| CODE.contains(&e.to_ascii_lowercase().as_str()));
        match String::from_utf8(fs::read(&path)?) {
            Ok(text) => {
                let shown = hide(&text, code);
                if shown != text {
                    fs::write(&path, shown)?;
                    hidden = true;
                }
            }
            // Not a text, or one in an old alphabet: it cannot be changed without harm, so with a key in it it stays out.
            Err(e) => {
                let text = String::from_utf8_lossy(e.as_bytes());
                if keys_left_out(&text) != text {
                    fs::remove_file(&path)?;
                    hidden = true;
                }
            }
        }
    }
    Ok(hidden)
}

// ------------------------------------------------------------------------------------------------ instructions

/// The files a text reads in (`@notes/style.md`) with their full paths: the engine looks for them beside the file they stand in, and that is another one now.
/// The rules are the engine's own (its at-imports): not in code, not inside a word, only files that are there. Gives back which files these are.
fn full_paths(text: &str, beside: &Path, home: &Path) -> (String, Vec<PathBuf>) {
    static AT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(^|[ \t])@([./~A-Za-z0-9_-](?:\\ |[^\s])*)").expect("a built-in pattern"));
    let mut files = Vec::new();
    let mut fence: Option<(char, usize)> = None;
    let mut out = String::with_capacity(text.len());
    for line in text.split_inclusive('\n') {
        let bare = line.trim_start_matches([' ', '\t']);
        let mark = bare.chars().next().filter(|c| matches!(c, '`' | '~')).map(|c| (c, bare.chars().take_while(|x| *x == c).count())).filter(|(_, n)| *n >= 3);
        match (fence, mark) {
            (None, Some(mark)) => fence = Some(mark),
            (Some((c, n)), Some(mark)) if mark.0 == c && mark.1 >= n => fence = None,
            (None, None) => {
                out.push_str(&AT.replace_all(line, |c: &Captures| {
                    let whole = c.get(0).expect("group 0");
                    let before = &line[..whole.start() + c[1].len()];
                    let marks = before.split(|x: char| x != '`').filter(|run| !run.is_empty()).count();
                    let path = c[2].trim_end_matches(['.', ',', ';', ':', '!', '?', ')', ']', '}', '"', '\'']);
                    let said = path.replace("\\ ", " ");
                    let file = said.strip_prefix("~/").map_or_else(|| beside.join(&said), |rest| home.join(rest));
                    if marks % 2 == 1 || !file.is_file() {
                        return whole.as_str().to_owned();
                    }
                    let file: PathBuf = file.components().collect();
                    let full = format!("{}@{}{}", &c[1], file.to_string_lossy().replace(' ', "\\ "), &c[2][path.len()..]);
                    files.push(file);
                    full
                }));
                continue;
            }
            _ => {}
        }
        out.push_str(line);
    }
    (out, files)
}

fn own_instructions(profile: &Profile) -> PathBuf {
    profile.root().join("config/agent/AGENTS.md")
}

/// The text that would be added, and the files it reads in.
fn instructions_text(place: &Place) -> Result<Option<(String, Vec<PathBuf>)>, String> {
    let Some(text) = place.text(&place.root.join(place.instructions), MAX_TEXT)?.filter(|t| !t.trim().is_empty()) else { return Ok(None) };
    // Codex does not read files in this way: there `@name` is a word.
    Ok(Some(if place.id == "codex" { (text, Vec::new()) } else { full_paths(&text, &place.root, &place.home) }))
}

fn instructions(place: &Place, profile: &Profile) -> Option<OtherSetting> {
    let mut found = setting(Kind::Instructions, place.instructions, String::new());
    match instructions_text(place) {
        Ok(None) => return None,
        Ok(Some((text, files))) => {
            found.says = first_words(&text);
            if !files.is_empty() {
                let names: Vec<String> = files.iter().map(|f| redact(&f.to_string_lossy())).collect();
                found.says = format!("{} It also reads, each time and as they are then: {}.", found.says, names.join(", "));
            }
        }
        Err(why) => found.blocked = Some(why),
    }
    found.here = fs::read_to_string(own_instructions(profile)).is_ok_and(|ours| ours.lines().any(|l| l == place.heading()));
    Some(found)
}

fn bring_instructions(place: &Place, profile: &Profile) -> Result<Brought, String> {
    let (text, _) = instructions_text(place)?.ok_or(UNREADABLE)?;
    let file = own_instructions(profile);
    let ours = match fs::read_to_string(&file) {
        Ok(ours) => ours,
        Err(e) if e.kind() == ErrorKind::NotFound => String::new(),
        Err(e) => return Err(io(e)),
    };
    let shown = hide(&text, false);
    let before = if ours.trim().is_empty() { String::new() } else { format!("{}\n\n", ours.trim_end()) };
    safe_file::write(&file, format!("{before}{}\n\n{}\n", place.heading(), shown.trim_end()).as_bytes()).map_err(io)?;
    Ok(Brought { name: place.instructions.into(), keys: Vec::new(), left_out: Vec::new(), off: false, hidden: shown != text })
}

// ------------------------------------------------------------------------------------------------ commands

fn own_command(profile: &Profile, file: &Path) -> PathBuf {
    profile.root().join("config/agent/commands").join(file.file_name().unwrap_or_default())
}

/// The written commands with their files. One in a folder (`git/commit`) is typed by its last name there, and so it is here.
fn commands(place: &Place, profile: &Profile) -> Vec<(PathBuf, OtherSetting)> {
    let mut files = Vec::new();
    let mut folders = vec![(place.root.join(place.commands), 0)];
    while let Some((folder, deep)) = folders.pop() {
        if !place.holds(&folder) {
            continue;
        }
        for path in fs::read_dir(&folder).into_iter().flatten().flatten().map(|e| e.path()) {
            let hidden = path.file_name().is_none_or(|n| n.to_string_lossy().starts_with('.'));
            if path.is_dir() && !hidden && deep < 3 {
                folders.push((path, deep + 1));
            } else if !hidden && path.extension().is_some_and(|e| e == "md") && files.len() < MAX_COMMANDS {
                files.push(path);
            }
        }
    }
    let base = place.root.join(place.commands);
    files
        .into_iter()
        .map(|file| {
            let name = file.strip_prefix(&base).unwrap_or(&file).with_extension("").to_string_lossy().replace('\\', "/");
            let mut found = setting(Kind::Command, &name, String::new());
            match place.text(&file, MAX_TEXT) {
                Ok(text) => {
                    let text = text.unwrap_or_default();
                    let said = skills_own::front_matter(&text).1;
                    // `description: >` goes on in the lines below it.
                    found.says = if said.is_empty() || said.starts_with(['>', '|']) { first_words(after_front_matter(&text)) } else { short(&said) };
                    if file.file_stem().is_none_or(|n| n.to_string_lossy().contains(char::is_whitespace)) {
                        found.blocked = Some("Its name has a space in it, so it could not be typed as a command.".into());
                    }
                }
                Err(why) => found.blocked = Some(why),
            }
            found.here = own_command(profile, &file).exists();
            (file, found)
        })
        .collect()
}

fn after_front_matter(text: &str) -> &str {
    text.strip_prefix("---").and_then(|rest| rest.split_once("\n---")).map_or(text, |(_, body)| body)
}

fn bring_command(place: &Place, profile: &Profile, file: &Path) -> Result<Brought, String> {
    let text = place.text(file, MAX_TEXT)?.ok_or(UNREADABLE)?;
    let shown = hide(&text, false);
    safe_file::write(&own_command(profile, file), shown.as_bytes()).map_err(io)?;
    Ok(Brought { name: file.file_stem().unwrap_or_default().to_string_lossy().into_owned(), keys: Vec::new(), left_out: Vec::new(), off: false, hidden: shown != text })
}

// ------------------------------------------------------------------------------------------------ skills

/// The programs in a skill's folder, some of them by name.
fn programs(folder: &Path) -> Vec<String> {
    let mut found = Vec::new();
    let mut folders = vec![folder.to_owned()];
    let mut seen = 0;
    while let Some(dir) = folders.pop() {
        for entry in fs::read_dir(&dir).into_iter().flatten().flatten() {
            seen += 1;
            if seen > 500 || found.len() == 5 {
                return found;
            }
            let (path, Ok(kind)) = (entry.path(), entry.file_type()) else { continue };
            if kind.is_dir() {
                folders.push(path);
            } else if kind.is_file() && path.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).is_some_and(|e| CODE.contains(&e.as_str()) || ["sh", "bash", "zsh", "ps1", "bat", "cmd", "exe"].contains(&e.as_str())) {
                found.push(path.strip_prefix(folder).unwrap_or(&path).to_string_lossy().replace('\\', "/"));
            }
        }
    }
    found.sort();
    found
}

fn skills(place: &Place, profile: &Profile) -> Vec<(PathBuf, OtherSetting)> {
    let base = place.root.join("skills");
    if !place.holds(&base) {
        return Vec::new();
    }
    let ours = skills_own::user_dir(profile.root());
    let mut all = Vec::new();
    for folder in fs::read_dir(&base).into_iter().flatten().flatten().map(|e| e.path()) {
        let name = folder.file_name().unwrap_or_default().to_string_lossy().into_owned();
        // One with a dot in front is the program's own.
        if name.starts_with('.') || !folder.join("SKILL.md").is_file() {
            continue;
        }
        let mut found = setting(Kind::Skill, &name, String::new());
        // The copy leaves links out, and without this file it would be no skill.
        let link = folder.join("SKILL.md").symlink_metadata().is_ok_and(|m| m.is_symlink());
        let text = if link { Err(IS_A_LINK.to_owned()) } else { place.text(&folder.join("SKILL.md"), MAX_TEXT) };
        match text {
            Ok(text) => {
                let text = text.unwrap_or_default();
                let (own, says) = skills_own::front_matter(&text);
                let own = own.unwrap_or(name);
                found.says = if says.starts_with(['>', '|']) { first_words(after_front_matter(&text)) } else { short(&says) };
                found.here = ours.join(&own).exists();
                found.runs = programs(&folder);
                found.blocked = if !skills_own::valid_name(&own) {
                    Some(skills_own::SkillError::BadName.to_string())
                } else {
                    says.is_empty().then(|| "It does not say what it is for, so the AI would never use it.".to_owned())
                };
            }
            Err(why) => found.blocked = Some(why),
        }
        all.push((folder, found));
    }
    all
}

/// Copied aside, cleaned of keys there, and moved in when it is whole.
fn bring_skill(profile: &Profile, folder: &Path, scratch: &Path) -> Result<Brought, String> {
    let name = skills_own::add_from_folder(scratch, folder).map_err(|e| e.to_string())?;
    let hidden = hide_in(&scratch.join(&name)).map_err(io)?;
    let to = skills_own::user_dir(profile.root()).join(&name);
    if to.exists() {
        return Err(HERE.into());
    }
    fs::create_dir_all(skills_own::user_dir(profile.root())).map_err(io)?;
    fs::rename(scratch.join(&name), to).map_err(io)?;
    Ok(Brought { name, keys: Vec::new(), left_out: Vec::new(), off: false, hidden })
}

// ------------------------------------------------------------------------------------------------ tool servers

/// A tool server as it would be written here: no key in it, only the names of keys.
#[derive(Debug, Default)]
struct Plan {
    command: String,
    args: Vec<String>,
    env: BTreeMap<String, String>,
    keys: Vec<String>,
    url: Option<String>,
    sse: bool,
    cwd: Option<String>,
    left_out: Vec<String>,
    off: bool,
}

/// `${NAME}` that is still open.
fn asks_elsewhere(text: &str) -> bool {
    text.contains("${")
}

/// Fills in what is no secret: the home folder, and the value that is written beside a name for when it is not set.
fn settled(text: &str, home: &Path) -> String {
    static OPEN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\$\{([^}:]+)(?::-([^}]*))?\}").expect("a built-in pattern"));
    OPEN.replace_all(text, |c: &Captures| match c.get(2) {
        _ if &c[1] == "HOME" => home.to_string_lossy().into_owned(),
        Some(value) if !names_a_key(&c[1]) && !looks_like_a_key(value.as_str()) => value.as_str().to_owned(),
        _ => c[0].to_owned(),
    })
    .into_owned()
}

/// Wider than the rules for text: a name that is taken for a key's costs the person one more field to fill, a key that is taken for a setting is given away.
fn names_a_key(name: &str) -> bool {
    let upper = name.to_ascii_uppercase();
    secret_variable(name) || user_mcp::secret_looking_name(name) || ["PASS", "PWD", "DSN", "COOKIE", "SESSION", "WEBHOOK", "LICENSE", "LICENCE", "SIGNATURE"].iter().any(|w| upper.contains(w))
}

/// A run of letters and digits as no word has it. A folder may have such a name, so a path is not judged by it.
fn is_random(text: &str) -> bool {
    text.split(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '+' | '='))).any(|part| {
        let any = |test: fn(&u8) -> bool| part.as_bytes().iter().any(test);
        let (upper, lower) = (any(u8::is_ascii_uppercase), any(u8::is_ascii_lowercase));
        any(u8::is_ascii_digit) && (part.len() >= 16 && upper && lower || part.len() >= 20 && (upper || lower))
    }) || text.len() >= 36 && text.split('-').map(str::len).eq([8, 4, 4, 4, 12]) && text.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
}

fn looks_like_a_key(text: &str) -> bool {
    let path = text.starts_with(['/', '~', '.']) || text.as_bytes().get(1..3).is_some_and(|b| b == b":\\" || b == b":/");
    without_codes(text) != text || !path && is_random(text)
}

fn is_secret(text: &str) -> bool {
    asks_elsewhere(text) || looks_like_a_key(text)
}

/// The start line without the keys that stand in it. A program in a container is given its settings as `-e NAME=value`: there the name alone is enough, the
/// value comes from the server's own keys.
fn clean_args(plan: &mut Plan, args: &[String]) {
    let container = Path::new(&plan.command).file_stem().is_some_and(|p| p == "docker" || p == "podman");
    let mut args = args.iter().peekable();
    while let Some(arg) = args.next() {
        let next = args.peek().map(|n| n.as_str());
        if container && matches!(arg.as_str(), "-e" | "--env") && let Some(name) = next.filter(|n| !n.contains('=') && names_a_key(n)) {
            plan.keys.push(name.to_owned());
        }
        if container && matches!(arg.as_str(), "-e" | "--env") && let Some((name, value)) = next.and_then(|n| n.split_once('=')) {
            plan.args.push(arg.clone());
            if names_a_key(name) || is_secret(value) {
                plan.args.push(name.to_owned());
                plan.keys.push(name.to_owned());
            } else {
                plan.args.push(format!("{name}={value}"));
            }
            args.next();
            continue;
        }
        let header = |value: &str| matches!(arg.as_str(), "-H" | "--header") && value.split_once(':').is_some_and(|(name, _)| names_a_key(name));
        if let Some((name, value)) = arg.split_once('=') {
            if secret_flag(name) || !name.starts_with('-') && names_a_key(name) || is_secret(value) || is_secret(arg) {
                plan.left_out.push(format!("what stands behind {} in its start line", redact(name)));
                continue;
            }
        } else if arg.starts_with('-') && let Some(value) = next && (secret_flag(arg) || header(value) || is_secret(value) || without_codes(&format!("{arg} {value}")) != format!("{arg} {value}")) {
            plan.left_out.push(format!("what stands behind {} in its start line", redact(arg)));
            args.next();
            continue;
        } else if is_secret(arg) {
            plan.left_out.push("a part of its start line".into());
            continue;
        }
        plan.args.push(arg.clone());
    }
}

/// The address without a login, a key or a code in it.
fn clean_address(plan: &mut Plan, address: &str) -> Result<String, String> {
    let bad = || McpError::BadAddress.to_string();
    let (base, query) = address.split_once('?').unwrap_or((address, ""));
    let (scheme, rest) = base.split('#').next().and_then(|b| b.split_once("://")).ok_or_else(bad)?;
    let (host, path) = rest.split_once('/').map_or((rest, None), |(host, path)| (host, Some(path)));
    let place = host.rsplit('@').next().unwrap_or(host);
    if place != host {
        plan.left_out.push("the login in its address".into());
    }
    if place.is_empty() || is_secret(place) {
        return Err("Its address is itself a key, so it stays where it is. You can add it yourself under Tool servers.".into());
    }
    let mut out = format!("{scheme}://{place}");
    if let Some(path) = path {
        let parts: Vec<&str> = path.split('/').collect();
        let kept: Vec<&str> = parts.iter().copied().filter(|p| !(asks_elsewhere(p) || is_random(p) || looks_like_a_key(p))).collect();
        if kept.len() < parts.len() {
            plan.left_out.push("a key in its address".into());
        }
        out = format!("{out}/{}", kept.join("/"));
    }
    let mut asked = Vec::new();
    for part in query.split('#').next().unwrap_or("").split('&').filter(|p| !p.is_empty()) {
        let (name, value) = part.split_once('=').unwrap_or((part, ""));
        if names_a_key(name) || is_secret(value) || is_secret(name) {
            plan.left_out.push(if is_secret(name) { "a key in its address".into() } else { format!("{name} in its address") });
        } else {
            asked.push(part);
        }
    }
    if !asked.is_empty() {
        out = format!("{out}?{}", asked.join("&"));
    }
    if without_codes(&out) != out { Err("Its address is itself a key, so it stays where it is. You can add it yourself under Tool servers.".into()) } else { Ok(out) }
}

/// Reads one entry of a program's list. `Err`: why it cannot be brought over.
fn plan(entry: &Value, home: &Path) -> Result<Plan, String> {
    let words = |key: &str| -> Vec<String> { entry[key].as_array().into_iter().flatten().filter_map(Value::as_str).map(|s| settled(s, home)).collect() };
    let mut plan = Plan { off: entry["enabled"] == false || entry["disabled"] == true, ..Plan::default() };
    if let Some(address) = entry["url"].as_str() {
        let address = clean_address(&mut plan, &settled(address, home))?;
        plan.url = Some(address);
        plan.sse = entry["type"] == "sse";
        let headers = ["headers", "http_headers", "env_http_headers"].iter().filter_map(|k| entry[*k].as_object()).flat_map(|all| all.keys().cloned());
        let signed = entry["bearer_token_env_var"].is_string().then(|| "Authorization".to_owned());
        for name in headers.chain(signed).filter(|n| !["accept", "content-type", "user-agent"].contains(&n.to_ascii_lowercase().as_str())) {
            plan.left_out.push(format!("what it sends as {}", redact(&name)));
        }
        plan.off |= !plan.left_out.is_empty();
        if entry["auth"].is_object() || entry["oauth"].is_object() {
            plan.left_out.push("that you are signed in to it there".into());
        }
        return Ok(plan);
    }
    plan.command = settled(entry["command"].as_str().unwrap_or_default(), home);
    if plan.command.trim().is_empty() {
        return Err("It does not say which program it starts.".into());
    }
    if is_secret(&plan.command) {
        return Err("The program it starts is not named in a way that can be used here.".into());
    }
    clean_args(&mut plan, &words("args"));
    for (name, value) in entry["env"].as_object().into_iter().flatten() {
        let value = match value {
            Value::String(value) => settled(value, home),
            Value::Bool(_) | Value::Number(_) => value.to_string(),
            _ => continue,
        };
        // The engine runs what stands behind a `!` to get the value.
        if value.starts_with('!') || names_a_key(name) || is_secret(&value) || value.contains('\n') {
            plan.keys.push(name.clone());
        } else {
            plan.env.insert(name.clone(), value);
        }
    }
    // Codex passes these on from the terminal it was started in.
    plan.keys.extend(entry["env_vars"].as_array().into_iter().flatten().filter_map(|v| v.as_str().or(v["name"].as_str())).map(str::to_owned));
    plan.keys.sort();
    plan.keys.dedup();
    plan.env.retain(|name, _| !plan.keys.contains(name));
    match entry["cwd"].as_str().map(|folder| settled(folder, home)) {
        Some(folder) if is_secret(&folder) => plan.left_out.push("the folder it starts in".into()),
        folder => plan.cwd = folder,
    }
    plan.off |= !plan.left_out.is_empty();
    user_mcp::check_program(&plan.command, &plan.args, &plan.env, &plan.keys)?;
    let line = start_line(&plan);
    if without_codes(&line) != line {
        return Err("Its start line has something in it that looks like a key, so it stays where it is. You can add it yourself under Tool servers.".into());
    }
    Ok(plan)
}

/// What is started, as one would type it.
fn start_line(plan: &Plan) -> String {
    let word = |w: &String| if w.is_empty() || w.contains(char::is_whitespace) { format!("\"{w}\"") } else { w.clone() };
    plan.env.iter().map(|(name, value)| format!("{name}={}", word(value))).chain([word(&plan.command)]).chain(plan.args.iter().map(word)).collect::<Vec<_>>().join(" ")
}

/// The entries of one list, in the one form [`plan`] reads.
fn entries(place: &Place, file: &Path) -> Result<Vec<(String, Value)>, String> {
    let Some(text) = place.text(file, MAX_LIST)?.filter(|t| !t.trim().is_empty()) else { return Ok(Vec::new()) };
    let toml = file.extension().is_some_and(|e| e == "toml");
    let all: Value = if toml { toml::from_str(&text).ok() } else { serde_json::from_str(&text).ok() }.ok_or("This list of tool servers could not be read.")?;
    let servers = &all[if toml { "mcp_servers" } else { "mcpServers" }];
    Ok(servers.as_object().into_iter().flatten().map(|(name, entry)| (name.clone(), entry.clone())).collect())
}

fn servers(place: &Place, profile: &Profile) -> Vec<(Option<Plan>, OtherSetting)> {
    let ours = mcp_servers::user_file(profile.root());
    let mut all: Vec<(Option<Plan>, OtherSetting)> = Vec::new();
    for file in &place.servers {
        let list = match entries(place, file) {
            Ok(list) => list,
            Err(why) => {
                let mut found = setting(Kind::Server, &file.file_name().unwrap_or_default().to_string_lossy(), String::new());
                found.blocked = Some(why);
                all.push((None, found));
                continue;
            }
        };
        for (name, entry) in list {
            if all.iter().any(|(_, s)| s.name == name) {
                continue;
            }
            let mut found = setting(Kind::Server, &name, String::new());
            found.here = user_mcp::entry_of(&ours, &name).is_some();
            let plan = if mcp_servers::valid_name(&name) { plan(&entry, &place.home) } else { Err(McpError::BadName.to_string()) };
            match plan {
                Ok(plan) => {
                    found.says = plan.url.as_deref().map_or_else(|| "A program on this computer".to_owned(), redact);
                    found.runs = if plan.url.is_none() { vec![redact(&start_line(&plan))] } else { Vec::new() };
                    (found.keys, found.left_out, found.off) = (plan.keys.clone(), plan.left_out.clone(), plan.off);
                    all.push((Some(plan), found));
                }
                Err(why) => {
                    found.blocked = Some(redact(&why));
                    all.push((None, found));
                }
            }
        }
    }
    all
}

/// Written aside first, so that the server stands in the engine's list at once as it is meant to be: switched off when a part of it stayed behind.
fn bring_server(profile: &Profile, name: &str, plan: &Plan, scratch: &Path) -> Result<Brought, String> {
    let aside = scratch.join("mcp.json");
    match &plan.url {
        Some(url) => mcp_servers::add_web(&aside, name, url).map_err(|e| e.to_string())?,
        None => user_mcp::add_program_with_keys(profile, &aside, name, &plan.command, &plan.args, &plan.env, &plan.keys)?,
    }
    let mut entry = user_mcp::entry_of(&aside, name).ok_or(UNREADABLE)?;
    if plan.sse {
        entry["type"] = json!("sse");
    }
    if let Some(folder) = &plan.cwd {
        entry["cwd"] = json!(folder);
    }
    if plan.off {
        entry["enabled"] = json!(false);
    }
    let ours = mcp_servers::user_file(profile.root());
    let mut root = mcp_servers::read(&ours).map_err(|e| e.to_string())?;
    let servers = mcp_servers::servers_mut(&mut root);
    if servers.contains_key(name) {
        return Err(HERE.into());
    }
    servers.insert(name.to_owned(), entry);
    mcp_servers::write(&ours, root).map_err(|e| e.to_string())?;
    Ok(Brought { name: name.to_owned(), keys: plan.keys.clone(), left_out: plan.left_out.clone(), off: plan.off, hidden: false })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_in_a_text_goes_and_what_only_names_one_stays() {
        for stays in ["curl -H \"Authorization: Bearer $INVOICE_KEY\" https://a.example/x", "Send `Authorization: Bearer <your-token>` with it.", "password: ${DB_PASSWORD}", "TOKEN=$(gcloud auth print-access-token)", "Read notes/a.md."] {
            assert_eq!(hide(stays, false), stays);
        }
        for (text, key) in [("password: hunter2zed", "hunter2zed"), ("Authorization: Bearer abcdefgh12345678", "abcdefgh1"), ("PASSWORD=${X:-hunter2zed}", "hunter2zed"), ("a $API_KEY and api_key=hunter2zed, token: $API_TOKEN", "hunter2zed"), ("password:\n  hunter2zed", "hunter2zed"), ("Use `Authorization: Bearer $KEY` with password=hunter2zed", "hunter2zed")] {
            assert!(!hide(text, false).contains(key), "{text} -> {}", hide(text, false));
        }
        // In a program a word without quotes is a name.
        assert_eq!(hide("client(api_key=api_key, token=load_token(\"x\"))", true), "client(api_key=api_key, token=load_token(\"x\"))");
        assert_eq!(hide("client(api_key=api_key)", false), "client(api_key=[hidden])");
        assert_eq!(hide("API_KEY = \"hunter\"\nclient(api_key=API_KEY)", true), "API_KEY = \"[hidden]\"\nclient(api_key=API_KEY)");
        assert!(!hide("password = hunter2zed", true).contains("hunter2zed"));
    }

    #[test]
    fn a_file_that_is_read_in_is_named_with_its_full_path() {
        let home = std::env::temp_dir().join(format!("lios-at-files-{}", std::process::id()));
        let root = home.join(".claude");
        fs::create_dir_all(root.join("my notes")).unwrap();
        fs::write(root.join("my notes/a.md"), "x").unwrap();
        fs::write(home.join("tone.md"), "x").unwrap();
        let text = "See @my\\ notes/a.md, @./tone.md and @~/tone.md.\nNot `@~/tone.md`, kim@~/tone.md or @types/node.\n```\n@~/tone.md\n```\n(@~/tone.md)\n@~/tone.md";
        let (full, files) = full_paths(text, &root, &home);
        let (a, tone) = (root.join("my notes").join("a.md"), home.join("tone.md")); // Windows writes both strokes its own way
        let (said, tone_said) = (a.to_string_lossy().replace(' ', "\\ "), tone.to_string_lossy().replace(' ', "\\ "));
        assert_eq!(full, format!("See @{said}, @./tone.md and @{tone_said}.\nNot `@~/tone.md`, kim@~/tone.md or @types/node.\n```\n@~/tone.md\n```\n(@~/tone.md)\n@{tone_said}"));
        assert_eq!(files, [a, tone.clone(), tone]);
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn an_address_loses_its_login_and_its_keys_and_keeps_the_rest() {
        let clean = |address: &str| {
            let mut plan = Plan::default();
            let address = clean_address(&mut plan, address);
            (address, plan.left_out)
        };
        assert_eq!(clean("https://a.example/mcp?region=eu#x"), (Ok("https://a.example/mcp?region=eu".into()), vec![]));
        assert_eq!(clean("https://kim:word@a.example:8080/mcp?region=eu&key=abc").0.unwrap(), "https://a.example:8080/mcp?region=eu");
        let (address, left) = clean("https://a.example/s/aB3dE6gH9jK2mN5pQ8rS/mcp");
        assert_eq!((address.unwrap().as_str(), left.len()), ("https://a.example/s/mcp", 1));
        assert!(clean("https://${HOST}/mcp").0.is_err() && clean("nonsense").0.is_err());
    }
}
