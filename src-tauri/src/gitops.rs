//! The Git screen: what changed in a project's folder, and staging, discarding and committing, by running the person's own `git`.

use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    process::Command,
};

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub path: String,
    /// One letter as git reports it: M modified, A added, D deleted, R renamed, ? untracked, U conflict.
    pub kind: String,
    pub staged: bool,
    /// The last commit does not have it: Discard moves it to the Trash.
    pub is_new: bool,
    /// Its name in the last commit, when it was renamed.
    pub was: Option<String>,
}

/// One line of `git status`: what the index did, what the folder did, the path, and the old name of a renamed file.
struct Entry {
    x: char,
    y: char,
    path: String,
    was: Option<String>,
}

fn entries(dir: &Path) -> Result<Vec<Entry>, String> {
    // Only the project's own folder; the paths still come from the repository's top.
    let raw = git(dir, &["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=dirty", "--", "."])?;
    let mut parts = raw.split('\0');
    let mut all = Vec::new();
    while let Some(line) = parts.next() {
        if line.len() < 4 {
            continue;
        }
        let (x, y) = (line.as_bytes()[0] as char, line.as_bytes()[1] as char);
        // The old name of a renamed or copied file is a part of its own. A copy leaves the old file where it is.
        let old = if matches!(x, 'R' | 'C') || matches!(y, 'R' | 'C') { parts.next() } else { None };
        let was = old.filter(|_| x == 'R' || y == 'R').map(str::to_owned);
        all.push(Entry { x, y, path: line[3..].to_owned(), was });
    }
    Ok(all)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub repo: bool,
    pub branch: Option<String>,
    pub changes: Vec<Change>,
    pub recent: Vec<String>,
}

/// A repository can name a program that watches its files; git would start it at every look, also in a folder nobody has said yes to. It would also go into the
/// repositories inside it, and clean up behind the person's back.
pub(crate) const NO_PROGRAM: [&str; 12] = [
    "-c", "core.fsmonitor=false", "-c", "submodule.recurse=false", "-c", "fetch.recurseSubmodules=false", "-c", "push.recurseSubmodules=no", "-c", "gc.auto=0", "-c", "maintenance.auto=false",
];

/// Lets git work in a folder, if the person said yes to the programs its Git starts by itself, or it starts none.
pub fn allowed<T>(profile: &Path, dir: &Path, work: impl FnOnce(&Path) -> Result<T, String>) -> Result<T, String> {
    lios_engine::git_programs::may_work(profile, dir)?;
    work(dir)
}

fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    let out = Command::new("git")
        .args(NO_PROGRAM)
        .arg("--literal-pathspecs")
        .args(args)
        .current_dir(dir)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LC_ALL", "C")
        .output()
        .map_err(|e| lios_engine::redact::redact(&format!("git could not start: {e}")))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_owned())
    }
}

/// The repository's top folder. Git reports paths from there and every path here is meant from there, also when the project is a folder inside it.
fn top(dir: &Path) -> Result<PathBuf, String> {
    git(dir, &["rev-parse", "--show-toplevel"]).map(|out| PathBuf::from(out.trim_end_matches(['\n', '\r'])))
}

pub fn status(dir: &Path) -> Result<Status, String> {
    if top(dir).is_err() {
        return Ok(Status {
            repo: false,
            branch: None,
            changes: vec![],
            recent: vec![],
        });
    }
    let branch = git(dir, &["branch", "--show-current"])
        .ok()
        .map(|b| b.trim().to_owned())
        .filter(|b| !b.is_empty());
    let mut changes = Vec::new();
    for Entry { x, y, path, was } in entries(dir)? {
        let is_new = matches!((x, y), ('?' | 'A' | 'R' | 'C', _) | (' ', 'A' | 'R' | 'C') | ('U', 'A') | ('D', 'U')) && (x, y) != ('A', 'A');
        let mut add = |kind: char, staged| changes.push(Change { path: path.clone(), kind: kind.into(), staged, is_new, was: was.clone() });
        if x == '?' {
            add('?', false);
        } else if x == 'U' || y == 'U' || (x == 'A' && y == 'A') || (x == 'D' && y == 'D') {
            add('U', false);
        } else {
            if x != ' ' {
                add(x, true);
            }
            if y != ' ' {
                add(y, false);
            }
        }
    }
    let recent = git(dir, &["log", "-8", "--pretty=format:%h  %s"])
        .unwrap_or_default()
        .lines()
        .map(str::to_owned)
        .collect();
    Ok(Status {
        repo: true,
        branch,
        changes,
        recent,
    })
}

fn clean(path: &str) -> Result<&str, String> {
    if path.is_empty()
        || path.starts_with('-')
        || path.split('/').any(|p| p == "..")
        || Path::new(path).is_absolute()
    {
        return Err("that path is not inside the project".into());
    }
    Ok(path)
}

pub fn diff(dir: &Path, path: &str, staged: bool, untracked: bool) -> Result<String, String> {
    let path = clean(path)?;
    let dir = &top(dir)?;
    if untracked {
        let text = std::fs::read_to_string(dir.join(path))
            .map_err(|_| "this file cannot be shown as text".to_owned())?;
        return Ok(text.lines().map(|l| format!("+{l}\n")).collect());
    }
    let mut args = vec!["diff", "--no-color", "--no-ext-diff", "--ignore-submodules=dirty"];
    if staged {
        args.push("--cached");
    }
    args.extend(["--", path]);
    git(dir, &args)
}

pub fn stage(dir: &Path, paths: &[String]) -> Result<(), String> {
    let dir = &top(dir)?;
    let mut args = vec!["add", "--"];
    for p in paths {
        args.push(clean(p)?);
    }
    git(dir, &args).map(|_| ())
}

pub fn unstage(dir: &Path, paths: &[String]) -> Result<(), String> {
    // The two halves of a renaming leave the index together.
    let renamed = entries(dir)?;
    let dir = &top(dir)?;
    let has_head = git(dir, &["rev-parse", "--verify", "HEAD"]).is_ok();
    let mut args = if has_head {
        vec!["restore", "--staged", "--"]
    } else {
        vec!["rm", "--cached", "-q", "--"]
    };
    for p in paths {
        args.push(clean(p)?);
    }
    args.extend(renamed.iter().filter(|e| paths.contains(&e.path)).filter_map(|e| e.was.as_deref()));
    git(dir, &args).map(|_| ())
}

/// Throws away the changes to a file, and its new name. A file the last commit does not have (new, also when staged) has nothing to go back to: it goes to the Trash.
pub fn discard(dir: &Path, path: &str) -> Result<(), String> {
    discard_with(dir, path, crate::trash::put)
}

fn discard_with(dir: &Path, path: &str, to_trash: impl Fn(&Path) -> Result<(), String>) -> Result<(), String> {
    let path = clean(path)?;
    let was = entries(dir)?.into_iter().find(|e| e.path == path).and_then(|e| e.was);
    let dir = &top(dir)?;
    let back = |path: &str| git(dir, &["restore", "--source=HEAD", "--staged", "--worktree", "--", path]).map(|_| ());
    if git(dir, &["cat-file", "-e", &format!("HEAD:{path}")]).is_ok() {
        return back(path);
    }
    if let Some(old) = was.as_deref().filter(|old| dir.join(old).symlink_metadata().is_ok()) {
        return Err(format!("There is another file at {old} now, so the old one cannot be put back there. Nothing was changed."));
    }
    let file = dir.join(path);
    if file.symlink_metadata().is_ok() {
        to_trash(&file)?;
    }
    git(dir, &["rm", "--cached", "-q", "--ignore-unmatch", "--", path])?;
    was.map_or(Ok(()), |old| back(&old))
}

pub fn commit(dir: &Path, message: &str, amend: bool) -> Result<String, String> {
    if message.trim().is_empty() && !amend {
        return Err("write a short summary of the change first".into());
    }
    let mut args = vec!["commit", "-q"];
    if amend {
        args.push("--amend");
    }
    if message.trim().is_empty() {
        args.push("--no-edit");
    } else {
        args.extend(["-m", message]);
    }
    git(dir, &args)?;
    git(dir, &["log", "-1", "--pretty=format:%h  %s"])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(dir: &Path, args: &[&str]) {
        assert!(
            Command::new("git")
                .args(["-c", "user.email=a@b", "-c", "user.name=n"])
                .args(args)
                .current_dir(dir)
                .status()
                .unwrap()
                .success()
        );
    }

    /// Its files are what the case writes: Git for Windows would give them other line ends.
    fn repository(dir: &Path) {
        run(dir, &["init", "-q"]);
        run(dir, &["config", "core.autocrlf", "false"]);
    }

    /// A folder that came as a whole, with a filter that writes a file: a mere look at what changed would run it, and so would a second copy.
    #[cfg(unix)]
    #[test]
    fn what_a_folders_git_would_start_runs_only_after_a_yes() {
        use lios_engine::git_programs;
        let root = std::env::temp_dir().join(format!("lios-git-filter-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let (dir, profile, ran) = (root.join("came"), root.join("profile"), root.join("ran"));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::create_dir_all(profile.join("config")).unwrap();
        let (dir, profile) = (dir.canonicalize().unwrap(), profile.canonicalize().unwrap());
        repository(&dir);
        std::fs::write(dir.join("a.txt"), "one\n").unwrap();
        std::fs::write(dir.join(".gitattributes"), "*.txt filter=x\n").unwrap();
        run(&dir, &["add", "."]);
        run(&dir, &["commit", "-qm", "first"]);
        assert!(allowed(&profile, &dir, status).unwrap().repo, "an ordinary folder needs no yes");
        run(&dir, &["config", "filter.x.clean", &format!("tee '{}'", ran.display())]);
        std::fs::write(dir.join("a.txt"), "two\n").unwrap();

        assert!(allowed(&profile, &dir, status).unwrap_err().contains("programs of its own"));
        assert!(allowed(&profile, &dir, |dir| crate::gitremote::second_copy(dir, "x")).is_err());
        assert!(!ran.exists(), "it ran before anybody said yes");

        let shown = git_programs::question(&profile, &dir).unwrap();
        assert!(shown.programs.len() == 1 && shown.programs[0].0.ends_with(".git/config") && shown.programs[0].1.starts_with("filter.x.clean=tee"), "{shown:?}");
        assert_eq!(git_programs::say_yes(&profile, &dir, "other").unwrap_err(), git_programs::CHANGED);
        git_programs::say_yes(&profile, &dir, &shown.fingerprint).unwrap();
        assert_eq!(allowed(&profile, &dir, status).unwrap().changes.len(), 1);
        assert!(ran.exists(), "the yes lets it work as Git does; and the case would see it run");

        // A repository inside it, whose own Git names a program to watch its files: git would start one there that does not hear what ours switches off.
        let part = root.join("part");
        std::fs::create_dir_all(&part).unwrap();
        repository(&part);
        run(&part, &["commit", "-q", "--allow-empty", "-m", "first"]);
        let whole = root.join("whole");
        std::fs::create_dir_all(&whole).unwrap();
        repository(&whole);
        run(&whole, &["-c", "protocol.file.allow=always", "submodule", "--quiet", "add", &part.to_string_lossy(), "part"]);
        run(&whole, &["commit", "-qm", "first"]);
        assert!(allowed(&profile, &whole, status).is_ok());
        let watched = root.join("watched");
        run(&whole.join("part"), &["config", "core.fsmonitor", &format!("touch '{}'; false", watched.display())]);
        assert!(allowed(&profile, &whole, status).is_err(), "the repository inside is not looked at");
        status(&whole).unwrap(); // even past the gate
        assert!(!watched.exists(), "a look went into the repository inside");

        // What git writes there itself is no new question; another program is.
        run(&dir, &["branch", "--track", "other"]);
        run(&dir, &["config", "branch.other.description", "x"]);
        assert!(allowed(&profile, &dir, status).is_ok());
        std::fs::write(dir.join("other.sh"), "one").unwrap();
        run(&dir, &["config", "core.sshCommand", "./other.sh"]);
        assert!(allowed(&profile, &dir, status).is_err());
        git_programs::say_yes(&profile, &dir, &git_programs::question(&profile, &dir).unwrap().fingerprint).unwrap();
        assert!(allowed(&profile, &dir, status).is_ok());
        std::fs::write(dir.join("other.sh"), "two").unwrap();
        assert!(allowed(&profile, &dir, status).is_err(), "the script that is named has another text now");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn status_stage_diff_discard_and_commit_work_on_a_real_repository() {
        let dir = std::env::temp_dir().join(format!("lios-git-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        assert!(
            !status(&dir).unwrap().repo,
            "a plain folder is reported as not a repository"
        );
        repository(&dir);
        // The computer it runs on may have no name for Git, and `commit` below uses the repository's own.
        run(&dir, &["config", "user.name", "Quinn"]);
        run(&dir, &["config", "user.email", "quinn@example.com"]);
        std::fs::write(dir.join("a.txt"), "one\n").unwrap();
        run(&dir, &["add", "-A"]);
        run(&dir, &["commit", "-qm", "first"]);
        std::fs::write(dir.join("a.txt"), "one\ntwo\n").unwrap();
        std::fs::write(dir.join("b.txt"), "new\n").unwrap();
        let s = status(&dir).unwrap();
        assert!(s.repo && s.recent.len() == 1);
        assert!(s.changes.contains(&Change {
            path: "a.txt".into(),
            kind: "M".into(),
            staged: false,
            is_new: false,
            was: None
        }));
        assert!(s.changes.contains(&Change {
            path: "b.txt".into(),
            kind: "?".into(),
            staged: false,
            is_new: true,
            was: None
        }));
        assert!(diff(&dir, "a.txt", false, false).unwrap().contains("+two"));
        assert_eq!(diff(&dir, "b.txt", false, true).unwrap(), "+new\n");
        stage(&dir, &["a.txt".into()]).unwrap();
        assert!(status(&dir).unwrap().changes.contains(&Change {
            path: "a.txt".into(),
            kind: "M".into(),
            staged: true,
            is_new: false,
            was: None
        }));
        assert!(diff(&dir, "a.txt", true, false).unwrap().contains("+two"));
        unstage(&dir, &["a.txt".into()]).unwrap();
        discard_with(&dir, "a.txt", |_| panic!("a known file goes back, not away")).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap(), "one\n");
        let bin = dir.with_extension("bin");
        let _ = std::fs::remove_file(&bin);
        let to_bin = |file: &Path| std::fs::rename(file, &bin).map_err(|e| e.to_string());
        discard_with(&dir, "b.txt", to_bin).unwrap();
        assert!(!dir.join("b.txt").exists());
        assert_eq!(std::fs::read_to_string(&bin).unwrap(), "new\n", "a new file goes to the Trash");
        // The same for a new file that was staged: going back to the last commit would delete it.
        std::fs::write(dir.join("b.txt"), "staged\n").unwrap();
        stage(&dir, &["b.txt".into()]).unwrap();
        discard_with(&dir, "b.txt", to_bin).unwrap();
        assert_eq!(std::fs::read_to_string(&bin).unwrap(), "staged\n");
        assert!(status(&dir).unwrap().changes.is_empty());
        // The Trash cannot take it: the file stays.
        std::fs::write(dir.join("b.txt"), "kept\n").unwrap();
        assert!(discard_with(&dir, "b.txt", |_| Err("no".into())).is_err() && dir.join("b.txt").exists());
        std::fs::remove_file(dir.join("b.txt")).unwrap();
        let _ = std::fs::remove_file(&bin);
        std::fs::write(dir.join("c.txt"), "c\n").unwrap();
        assert!(commit(&dir, "  ", false).is_err());
        stage(&dir, &["c.txt".into()]).unwrap();
        assert!(commit(&dir, "add c", false).unwrap().ends_with("add c"));
        assert!(
            stage(&dir, &["../x".into()]).is_err(),
            "paths outside the project are refused"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
    /// The project is a folder inside a repository, and both hold a file of the same name.
    #[test]
    fn a_project_inside_a_repository_acts_on_the_file_it_names_and_shows_only_its_own() {
        let root = std::env::temp_dir().join(format!("lios-git-sub-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let sub = root.join("sub");
        std::fs::create_dir_all(sub.join("sub")).unwrap();
        repository(&root);
        // Windows has no star in a name; brackets match other names just the same.
        let (odd, matched) = if cfg!(windows) { ("sub/a[1].txt", "sub/a1.txt") } else { ("sub/a*.txt", "sub/a1.txt") };
        for file in ["README.md", "sub/README.md", "sub/sub/README.md", matched, odd] {
            std::fs::write(root.join(file), "old\n").unwrap();
        }
        run(&root, &["add", "-A"]);
        run(&root, &["commit", "-qm", "first"]);
        let read = |file: &str| std::fs::read_to_string(root.join(file)).unwrap();
        for file in ["README.md", "sub/README.md", "sub/sub/README.md"] {
            std::fs::write(root.join(file), "mine\n").unwrap();
        }
        let paths: Vec<_> = status(&sub).unwrap().changes.into_iter().map(|c| c.path).collect();
        assert_eq!(paths, ["sub/README.md", "sub/sub/README.md"], "the repository's other files are not this project's");
        assert!(diff(&sub, "sub/README.md", false, false).unwrap().contains("+mine"));
        discard_with(&sub, "sub/README.md", |_| panic!()).unwrap();
        assert_eq!((read("sub/README.md").as_str(), read("sub/sub/README.md").as_str(), read("README.md").as_str()), ("old\n", "mine\n", "mine\n"));
        stage(&sub, &["sub/sub/README.md".into()]).unwrap();
        assert!(status(&sub).unwrap().changes[0].staged);
        unstage(&sub, &["sub/sub/README.md".into()]).unwrap();
        // A name with a star means that file, not all it could match.
        std::fs::write(root.join(matched), "mine\n").unwrap();
        std::fs::write(root.join(odd), "mine\n").unwrap();
        discard_with(&sub, odd, |_| panic!()).unwrap();
        assert_eq!((read(odd).as_str(), read(matched).as_str()), ("old\n", "mine\n"));
        let _ = std::fs::remove_dir_all(&root);
    }

    /// A renamed file is one line: what goes away under the new name comes back under the old one.
    #[test]
    fn discarding_a_renamed_file_brings_the_old_name_back() {
        let dir = std::env::temp_dir().join(format!("lios-git-mv-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        repository(&dir);
        std::fs::write(dir.join("old name.txt"), "one\ntwo\nthree\nfour\n").unwrap();
        run(&dir, &["add", "-A"]);
        run(&dir, &["commit", "-qm", "first"]);
        let rename = || {
            run(&dir, &["mv", "old name.txt", "new.txt"]);
            std::fs::write(dir.join("new.txt"), "one\ntwo\nthree\nfour\nfive\n").unwrap();
        };
        rename();
        let shown: Vec<_> = status(&dir).unwrap().changes.into_iter().map(|c| (c.path, c.kind, c.staged, c.is_new, c.was)).collect();
        let was = Some("old name.txt".to_owned());
        assert_eq!(shown, [("new.txt".into(), "R".into(), true, true, was.clone()), ("new.txt".into(), "M".into(), false, true, was)]);
        let gone = dir.with_extension("bin");
        let to_bin = |file: &Path| std::fs::rename(file, &gone).map_err(|e| e.to_string());
        // Something else stands at the old name by now: neither file is touched.
        std::fs::write(dir.join("old name.txt"), "another\n").unwrap();
        assert!(discard_with(&dir, "new.txt", |_| panic!()).unwrap_err().contains("Nothing was changed"));
        assert_eq!(std::fs::read_to_string(dir.join("old name.txt")).unwrap(), "another\n");
        std::fs::remove_file(dir.join("old name.txt")).unwrap();
        discard_with(&dir, "new.txt", to_bin).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("old name.txt")).unwrap(), "one\ntwo\nthree\nfour\n");
        assert!(!dir.join("new.txt").exists() && std::fs::read_to_string(&gone).unwrap().ends_with("five\n"));
        assert!(status(&dir).unwrap().changes.is_empty());
        rename();
        unstage(&dir, &["new.txt".into()]).unwrap();
        assert!(status(&dir).unwrap().changes.iter().all(|c| !c.staged), "both halves left the index");
        let _ = (std::fs::remove_dir_all(&dir), std::fs::remove_file(&gone));
    }
}
