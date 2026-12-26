//! What the Git of a folder would start by itself: its own settings (`.git/config`) can name programs that git runs at a switch of branches, a commit, a fetch
//! or a plain look at what changed, and so can its hooks. A clone never brings them; a folder that came as a whole (a zip, a stick, a shared drive) does.
//! Read as text here, no git is started. What the person set for all of Git (`~/.gitconfig`) is theirs and is not looked at.
//!
//! The question is one of its own, apart from the one about the folder's own things (`folder_trust`): it comes when the person uses Git here, and a chat opens
//! as ever. A yes holds for exactly these settings, hooks and the files of the folder that they name; what those start in turn is not followed.
//!
//! Not in the list, since the app never lets git use it: `core.fsmonitor` (switched off at every call; but it counts in a submodule, where git starts another git
//! that does not hear of it), an alias (git takes none for its own commands), an editor or a pager (there is no terminal).
//! Not followed: `core.worktree`. A `hooksPath` that is no whole path then begins elsewhere; the setting itself stands on the question.

use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
};

/// The hooks that git runs on this side.
const HOOKS: &[&str] = &[
    "post-checkout", "post-commit", "post-index-change", "post-merge", "post-rewrite", "commit-msg", "pre-auto-gc", "pre-commit", "pre-merge-commit", "pre-push", "pre-rebase", "prepare-commit-msg",
    "reference-transaction",
];
/// Settings can take in other files; a circle of them ends here, as in git.
const DEPTH: usize = 10;

/// A file that makes git start something.
#[derive(Debug, PartialEq, Eq)]
struct Starts {
    file: PathBuf,
    /// The settings that name the programs. Only a change of these is a change: git itself writes the other lines at every new branch. `None`: the file is one.
    names: Option<String>,
    /// Where a name that is no whole path begins.
    from: PathBuf,
}

/// What stands on the question.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Question {
    /// The file, as seen from the folder, and what it lets git start: the settings, or nothing where the file is the program.
    pub programs: Vec<(String, String)>,
    pub fingerprint: String,
}

pub const CHANGED: &str = "Something in this folder changed while you were reading. Look at the list again, then choose.";
const FIRST: &str = "The Git of this folder starts programs of its own. Open Git for this folder, look at them, and say yes if you know them. Until then nothing of its Git is used.";

fn store(profile_root: &Path) -> PathBuf {
    profile_root.join("config/git-choices.json")
}
fn key(project: &Path) -> String {
    project.canonicalize().unwrap_or_else(|_| project.to_path_buf()).to_string_lossy().into_owned()
}

/// `None`: this Git starts nothing of its own, or the person said yes to just this.
pub fn question(profile_root: &Path, project: &Path) -> Option<Question> {
    let found = look(project)?;
    // A list that cannot be read is no yes.
    let yes = crate::safe_file::read::<BTreeMap<String, String>>(&store(profile_root)).unwrap_or_default().remove(&key(project));
    (yes.as_ref() != Some(&found.fingerprint)).then_some(found)
}

/// Before the app lets git work in a folder, also for a mere look at what changed.
pub fn may_work(profile_root: &Path, project: &Path) -> Result<(), String> {
    question(profile_root, project).map_or(Ok(()), |_| Err(FIRST.into()))
}

/// The person's yes to what was shown.
pub fn say_yes(profile_root: &Path, project: &Path, fingerprint: &str) -> Result<(), String> {
    if look(project).is_some_and(|now| now.fingerprint != fingerprint) {
        return Err(CHANGED.into());
    }
    let file = store(profile_root);
    let kept = crate::safe_file::change::<BTreeMap<String, String>>(&file, "what you said about Git in your folders", BTreeMap::new, |all| drop(all.insert(key(project), fingerprint.to_owned())));
    kept.map_err(|e| crate::redact::redact(&format!("Your answer could not be saved: {e}")))
}

fn look(project: &Path) -> Option<Question> {
    let home = crate::home_dir().and_then(|h| h.canonicalize().ok());
    let root = project.canonicalize().unwrap_or_else(|_| project.to_path_buf());
    let at_home = |dir: &Path| home.as_deref() == Some(dir);
    let all = of(&root, at_home);
    if all.is_empty() {
        return None;
    }
    // All that came with the folder, also for a repository inside it.
    let whole = around(&root, at_home).map_or_else(|| root.clone(), |(top, _)| top);
    let (mut programs, mut marks) = (Vec::new(), String::new());
    for starts in all {
        let mark = |file: &Path| crate::folder_trust::hash_file(file).unwrap_or_else(|e| format!("unreadable {}", e.kind()));
        let shown = crate::display_path::display_path(&starts.file.to_string_lossy(), &root);
        match starts.names {
            None => marks += &format!("{}\0{}\n", starts.file.display(), mark(&starts.file)),
            Some(ref names) => {
                marks += &format!("{}\0{names}\n", starts.file.display());
                // A script of the folder that a setting names: its text counts too.
                let words = names.split(|c: char| c.is_whitespace() || "=!'\";&|()".contains(c)).chain(names.split(['"', '\'', '=', '\n'])); // a name with a space in it too
                for word in words.map(str::trim).filter(|w| !w.is_empty()).collect::<BTreeSet<_>>() {
                    // Not one elsewhere: the folder did not bring it, and a file such a program writes to would ask anew each time.
                    let file = starts.from.join(word);
                    if file.is_file() && file.canonicalize().is_ok_and(|real| real.starts_with(&whole)) {
                        marks += &format!("{}\0{}\n", file.display(), mark(&file));
                    }
                }
            }
        }
        programs.push((shown, crate::redact::redact(&starts.names.unwrap_or_default())));
    }
    Some(Question { programs, fingerprint: crate::folder_trust::hex(marks.as_bytes()) })
}

/// The repository a folder lies in, and where its Git keeps its things.
fn around(root: &Path, is_home: impl Fn(&Path) -> bool) -> Option<(PathBuf, PathBuf)> {
    root.ancestors().take_while(|d| !is_home(d)).find_map(|d| Some((d.to_path_buf(), git_dir(d)?)))
}

/// What the Git around `project` would start. A folder that is the person's home, or lies above it, is never a project's.
fn of(project: &Path, is_home: impl Fn(&Path) -> bool) -> Vec<Starts> {
    let root = project.canonicalize().unwrap_or_else(|_| project.to_path_buf());
    let Some((top, git)) = around(&root, is_home) else { return vec![] };
    let (mut all, mut seen) = (Vec::new(), BTreeSet::new());
    repository(&top, &git, false, DEPTH, &mut seen, &mut all);
    all
}

/// One repository and those inside it. `inside`: git starts a git of its own there, with its settings alone, so what every call of ours switches off is on there.
fn repository(top: &Path, git: &Path, inside: bool, depth: usize, seen: &mut BTreeSet<PathBuf>, all: &mut Vec<Starts>) {
    if depth == 0 || !seen.insert(git.canonicalize().unwrap_or_else(|_| git.to_path_buf())) {
        return;
    }
    let common = fs::read_to_string(git.join("commondir")).map_or_else(|_| git.to_path_buf(), |to| git.join(to.trim_end_matches(['\n', '\r'])));
    // Every place that is named: which one holds can hang on a condition, and none is a reason to leave the others out.
    let mut hooks = BTreeSet::from([common.join("hooks")]);
    for file in [common.join("config"), git.join("config.worktree")] {
        settings(&file, top, inside, DEPTH, seen, all, &mut hooks);
    }
    for hook in hooks.iter().flat_map(|dir| HOOKS.iter().flat_map(|name| [dir.join(name), dir.join(format!("{name}.exe"))])).filter(|f| f.is_file()) {
        all.push(Starts { file: hook, names: None, from: top.to_path_buf() });
    }
    for part in repositories_inside(top, git) {
        if let Some(git) = git_dir(&part) {
            repository(&part, &git, true, depth - 1, seen, all);
        }
    }
}

/// The folders that this repository counts as repositories of their own (submodules), from its list of files; `.gitmodules` need not name them.
fn repositories_inside(top: &Path, git: &Path) -> Vec<PathBuf> {
    // The kind of such an entry as it stands in the list. Nearly no folder has one, and then no git is asked.
    const LINK: [u8; 4] = [0, 0, 0xE0, 0];
    if !fs::read(git.join("index")).is_ok_and(|list| list.windows(4).any(|w| w == LINK)) {
        return vec![];
    }
    let Some(program) = crate::history::git_path() else { return vec![] };
    let listed = std::process::Command::new(program).args(["-c", "core.fsmonitor=false", "ls-files", "--stage", "-z"]).current_dir(top).env("LC_ALL", "C").output();
    let listed = listed.map(|out| String::from_utf8_lossy(&out.stdout).into_owned()).unwrap_or_default();
    listed.split('\0').filter(|line| line.starts_with("160000 ")).filter_map(|line| Some(top.join(line.split_once('\t')?.1))).collect()
}

/// As git finds it: `.git`, the file of that name that says where it is, or a folder that is a repository itself.
fn git_dir(dir: &Path) -> Option<PathBuf> {
    let own = dir.join(".git");
    if own.is_dir() {
        return Some(own);
    }
    if let Ok(text) = fs::read_to_string(&own) {
        return text.strip_prefix("gitdir:").map(|to| dir.join(to.trim()));
    }
    (dir.join("HEAD").exists() && dir.join("objects").is_dir() && dir.join("refs").is_dir()).then(|| dir.to_path_buf())
}

fn settings(file: &Path, top: &Path, inside: bool, depth: usize, seen: &mut BTreeSet<PathBuf>, all: &mut Vec<Starts>, hooks: &mut BTreeSet<PathBuf>) {
    let Ok(bytes) = fs::read(file) else { return };
    if depth == 0 || !seen.insert(file.canonicalize().unwrap_or_else(|_| file.to_path_buf())) {
        return;
    }
    let mut names = Vec::new();
    for (key, value) in read(&String::from_utf8_lossy(&bytes)) {
        let (section, name) = (key.split('.').next().unwrap_or_default(), key.rsplit('.').next().unwrap_or_default());
        if matches!(section, "include" | "includeif") && name == "path" {
            // Whatever it is bound to: what does not hold today can hold after the next switch of branches.
            settings(&place(&value, file.parent().unwrap_or(top)), top, inside, depth - 1, seen, all, hooks);
        } else if starts_a_program(section, name, &value) || (inside && key == "core.fsmonitor" && !is_yes_or_no(&value)) {
            if key == "core.hookspath" {
                hooks.insert(place(&value, top));
            }
            names.push(format!("{key}={value}"));
        }
    }
    if !names.is_empty() {
        all.push(Starts { file: file.to_path_buf(), names: Some(names.join("\n")), from: top.to_path_buf() });
    }
}

fn place(value: &str, from: &Path) -> PathBuf {
    match value.strip_prefix("~/") {
        Some(rest) => crate::home_dir().unwrap_or_default().join(rest),
        None => from.join(value),
    }
}

fn starts_a_program(section: &str, name: &str, value: &str) -> bool {
    let value = value.trim();
    !value.is_empty()
        && match (section, name) {
            ("filter", "clean" | "smudge" | "process") | ("merge", "driver") | ("diff", "external" | "command" | "textconv") => true,
            ("core", "hookspath" | "sshcommand" | "askpass" | "gitproxy" | "alternaterefscommand") => true,
            ("gpg", "program" | "defaultkeycommand") | ("remote", "uploadpack" | "receivepack" | "vcs") => true,
            ("credential", "helper") => !is_a_helper_of_git(value),
            ("gc", "recentobjectshook") => true,
            ("submodule", "update") => value.starts_with('!'),
            ("hook", "command") => true,
            // Lets an address name a program.
            ("protocol", "allow") => value != "never",
            _ => false,
        }
}

/// Only the name of one of git's own helpers (`store`, `osxkeychain`, `manager`) with plain words behind it. Git gives the whole line to a shell, so any other
/// letter can start something.
fn is_a_helper_of_git(value: &str) -> bool {
    let plain = |c: char| c.is_ascii_alphanumeric() || "-_.".contains(c);
    let (name, rest) = value.split_once(' ').unwrap_or((value, ""));
    name.chars().all(plain) && rest.chars().all(|c| plain(c) || " =/~:,@".contains(c))
}

fn is_yes_or_no(value: &str) -> bool {
    matches!(value.trim().to_ascii_lowercase().as_str(), "" | "true" | "false" | "yes" | "no" | "on" | "off" | "1" | "0")
}

/// The settings of a file in git's form, `section.name` or `section.what.name`, section and name in small letters. What git would refuse is read as far as it goes.
fn read(text: &str) -> Vec<(String, String)> {
    let (mut all, mut section) = (Vec::new(), String::new());
    let text = text.trim_start_matches('\u{feff}').replace("\r\n", "\n");
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            c if c.is_whitespace() => {}
            '#' | ';' => while chars.next().is_some_and(|c| c != '\n') {},
            '[' => {
                let (mut name, mut what, mut quoted) = (String::new(), None::<String>, false);
                while let Some(c) = chars.next() {
                    match c {
                        '\\' if quoted => what.get_or_insert_default().extend(chars.next()),
                        '"' => {
                            quoted = !quoted;
                            what.get_or_insert_default();
                        }
                        ']' | '\n' if !quoted => break,
                        c if quoted => what.get_or_insert_default().push(c),
                        c if c.is_whitespace() => {}
                        c => name.push(c.to_ascii_lowercase()),
                    }
                }
                section = what.map_or(name.clone(), |what| format!("{name}.{what}"));
            }
            first => {
                let mut name = first.to_ascii_lowercase().to_string();
                let mut set = first == '=';
                while !set && let Some(c) = chars.next_if(|c| *c != '\n') {
                    if c == '=' { set = true } else if !c.is_whitespace() { name.push(c.to_ascii_lowercase()) }
                }
                let (mut value, mut quoted) = (String::new(), false);
                while set && let Some(c) = chars.next() {
                    match c {
                        '\\' => match chars.next() {
                            Some('\n') | None => {}
                            Some('n') => value.push('\n'),
                            Some('t') => value.push('\t'),
                            Some(c) => value.push(c),
                        },
                        '"' => quoted = !quoted,
                        '\n' => break,
                        '#' | ';' if !quoted => {
                            while chars.next().is_some_and(|c| c != '\n') {}
                            break;
                        }
                        c => value.push(c),
                    }
                }
                all.push((format!("{section}.{name}"), value.trim().to_owned()));
            }
        }
    }
    all
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repository(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("lios-git-programs-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join(".git/hooks")).unwrap();
        dir.canonicalize().unwrap()
    }
    fn names(dir: &Path) -> Vec<String> {
        of(dir, |_| false).into_iter().map(|s| s.names.unwrap_or_else(|| s.file.file_name().unwrap().to_string_lossy().into_owned())).collect()
    }

    #[test]
    fn an_ordinary_repository_starts_nothing() {
        let dir = repository("plain");
        let text = "[core]\n\trepositoryformatversion = 0\n\tfsmonitor = true\n\teditor = code --wait\n[remote \"origin\"]\n\turl = https://example.test/a.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[branch \"main\"]\n\tremote = origin\n\tmerge = refs/heads/main\n[credential]\n\thelper = osxkeychain\n\thelper = store --file ~/.git-keys\n\thelper = cache --timeout=3600\n[user]\n\tname = A # sshCommand = x\n[alias]\n\tst = status\n";
        fs::write(dir.join(".git/config"), text).unwrap();
        fs::write(dir.join(".git/hooks/pre-commit.sample"), "x").unwrap();
        assert_eq!(names(&dir), Vec::<String>::new());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn every_way_to_name_a_program_is_seen_however_it_is_written() {
        let dir = repository("doors");
        for (text, want) in [
            ("[filter \"x\"]\n\tclean = ./a.sh\n", "filter.x.clean=./a.sh"),
            ("[FILTER \"a ] b\"] Process=\"./a.sh\" one\n", "filter.a ] b.process=./a.sh one"),
            ("[core]\nsshCommand = ./a \\\n  b ; note\n", "core.sshcommand=./a   b"),
            ("[credential \"https://example.test\"]\n\thelper = !./a.sh\n", "credential.https://example.test.helper=!./a.sh"),
            ("[credential]\n\thelper = /tmp/a\n", "credential.helper=/tmp/a"),
            ("[credential]\n\thelper = \"store; ./a.sh\"\n", "credential.helper=store; ./a.sh"),
            ("[credential]\n\thelper = x $(./a.sh)\n", "credential.helper=x $(./a.sh)"),
            ("[credential]\n\thelper = ./a.sh\n", "credential.helper=./a.sh"),
            ("[gc]\n\trecentObjectsHook = ./a.sh\n", "gc.recentobjectshook=./a.sh"),
            ("[merge \"m\"]\n\tdriver = ./a.sh %A\n", "merge.m.driver=./a.sh %A"),
            ("[diff \"d\"]\r\n\ttextconv = ./a.sh\r\n", "diff.d.textconv=./a.sh"),
            ("[diff]\n\texternal = ./a.sh", "diff.external=./a.sh"),
            ("[gpg \"ssh\"]\n\tprogram = ./a.sh\n", "gpg.ssh.program=./a.sh"),
            ("[remote \"origin\"]\n\tuploadpack = ./a.sh\n", "remote.origin.uploadpack=./a.sh"),
            ("[protocol \"ext\"]\n\tallow = always\n", "protocol.ext.allow=always"),
        ] {
            fs::write(dir.join(".git/config"), text).unwrap();
            assert_eq!(names(&dir), [want], "{text}");
        }
        // Taken in from another file, also one that takes the first one in again; and from a folder inside.
        fs::write(dir.join(".git/config"), "[includeIf \"onbranch:other\"]\n\tpath = more\n").unwrap();
        fs::write(dir.join(".git/more"), "[include]\n\tpath = config\n[core]\n\tsshCommand = x\n").unwrap();
        fs::create_dir_all(dir.join("part/of it")).unwrap();
        assert_eq!(names(&dir.join("part/of it")), ["core.sshcommand=x"]);
        assert!(of(&dir.join("part"), |d| d == dir).is_empty(), "the person's own folder");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn hooks_are_found_where_git_looks_for_them_also_from_a_second_copy_and_a_bare_repository() {
        let dir = repository("hooks");
        fs::write(dir.join(".git/hooks/pre-commit"), "x").unwrap();
        assert_eq!(names(&dir), ["pre-commit"]);
        fs::write(dir.join(".git/config"), "[core]\n\thooksPath = own\n").unwrap();
        fs::create_dir_all(dir.join("own")).unwrap();
        fs::write(dir.join("own/post-checkout"), "x").unwrap();
        assert_eq!(names(&dir), ["core.hookspath=own", "pre-commit", "post-checkout"], "every place that is named, and the usual one");
        let copy = dir.join("copy");
        fs::create_dir_all(dir.join(".git/worktrees/copy")).unwrap();
        fs::write(dir.join(".git/worktrees/copy/commondir"), "../..\n").unwrap();
        fs::create_dir_all(&copy).unwrap();
        fs::write(copy.join(".git"), format!("gitdir: {}\n", dir.join(".git/worktrees/copy").display())).unwrap();
        assert_eq!(names(&copy)[0], "core.hookspath=own");
        let bare = dir.join("bare");
        for part in ["objects", "refs"] {
            fs::create_dir_all(bare.join(part)).unwrap();
        }
        fs::write(bare.join("HEAD"), "ref: refs/heads/main\n").unwrap();
        fs::write(bare.join("config"), "[core]\n\tsshCommand = x\n").unwrap();
        assert_eq!(names(&bare), ["core.sshcommand=x"]);
        let _ = fs::remove_dir_all(&dir);
    }
}
