//! The Git screen's other half: branches, and the copy of the repository elsewhere (fetch, pull, push), by running the person's own `git` with what they are
//! signed in to. Nothing is ever forced, nobody is asked for a password in a place no one sees, and no call waits for ever.

use serde::Serialize;
use std::{
    io::Read,
    path::Path,
    process::{Command, Stdio},
    time::{Duration, Instant},
};

const LIMIT: Duration = Duration::from_secs(120);

#[derive(Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Elsewhere {
    /// The name git has for the other copy, and its address without a login in it.
    pub remote: Option<String>,
    pub address: Option<String>,
    /// The branch there that this one goes with.
    pub upstream: Option<String>,
    /// Commits only here, and only there, as far as was looked last.
    pub ahead: u32,
    pub behind: u32,
    pub branches: Vec<String>,
}

fn run(dir: &Path, args: &[&str], limit: Duration) -> Result<String, String> {
    let mut child = Command::new("git")
        .args(crate::gitops::NO_PROGRAM)
        .args(args)
        .current_dir(dir)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        .env("SSH_ASKPASS_REQUIRE", "never")
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| lios_engine::redact::redact(&format!("git could not start: {e}")))?;
    // A helper git started can outlive it and hold the pipe, so what was said is taken, not waited for without end.
    let heard = |pipe: Option<Box<dyn Read + Send>>| {
        let (told, hear) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut text = Vec::new();
            let _ = pipe.map(|mut p| p.read_to_end(&mut text)); // ignored: what was read until then is used
            let _ = told.send(String::from_utf8_lossy(&text).into_owned()); // ignored: nobody waits any more
        });
        hear
    };
    let (out, err) = (heard(child.stdout.take().map(|p| Box::new(p) as _)), heard(child.stderr.take().map(|p| Box::new(p) as _)));
    let start = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| lios_engine::redact::redact(&e.to_string()))? {
            break status;
        }
        if start.elapsed() > limit {
            lios_engine::unwaited::end_child(&mut child);
            return Err("The other side did not answer in two minutes, so it was stopped. Try again.".into());
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    let text = |from: std::sync::mpsc::Receiver<String>| from.recv_timeout(Duration::from_secs(2)).unwrap_or_default();
    if status.success() { Ok(text(out)) } else { Err(text(err).trim().to_owned()) }
}

#[derive(Debug)]
pub struct SecondCopy {
    /// The same place inside the copy as the folder it was made from.
    pub work: std::path::PathBuf,
    pub place: std::path::PathBuf,
    pub branch: String,
    /// Files Git ignores stood in the first one; they did not come along.
    pub left_out: bool,
}

/// A second copy of the repository beside the first, on a new branch, with what is not committed yet: the engine's `/wt`. Answers the folder in it that goes
/// with `dir`.
pub fn second_copy(dir: &Path, wanted: &str) -> Result<SecondCopy, String> {
    let top = std::path::PathBuf::from(local(dir, &["rev-parse", "--show-toplevel"]).map_err(|_| "This folder has no Git, so there can be no second copy of it. Nothing was made.".to_owned())?);
    local(dir, &["rev-parse", "--verify", "HEAD"]).map_err(|_| "Nothing was ever committed here, so there is nothing to make a copy of. Commit once, then try again.".to_owned())?;
    let taken = |name: &str| local(dir, &["show-ref", "--verify", "--quiet", &format!("refs/heads/{name}")]).is_ok();
    let branch = if wanted.is_empty() { (1..).map(|n| format!("copy-{n}")).find(|n| !taken(n)).unwrap_or_default() } else { wanted.to_owned() };
    if branch.starts_with('-') || local(dir, &["check-ref-format", "--branch", &branch]).is_err() {
        return Err("That cannot be the name of a branch. Use letters, numbers and dashes. Nothing was made.".into());
    }
    if taken(&branch) {
        return Err(format!("There is a branch {branch} already. Choose another name. Nothing was made."));
    }
    let name = format!("{}-{}", top.file_name().unwrap_or_default().to_string_lossy(), branch.replace(['/', '\\', ':'], "-"));
    let place = top.with_file_name(&name);
    if place.exists() {
        return Err(format!("There is a folder {name} beside this one already. Choose another name. Nothing was made."));
    }
    let to = place.to_string_lossy().into_owned();
    // Kept as a commit nobody sees: with it, whether it is added or not, every change comes along.
    let loose = local(dir, &["-c", "user.name=LiOS", "-c", "user.email=lios@localhost", "stash", "create"]).map_err(|e| plain(&e))?;
    let made = (|| {
        local(dir, &["-c", "core.hooksPath=/dev/null", "worktree", "add", "-b", &branch, &to, "HEAD"])?;
        if !loose.is_empty() {
            local(&place, &["stash", "apply", "--quiet", &loose])?;
        }
        for file in run(&top, &["ls-files", "--others", "--exclude-standard", "-z"], LIMIT)?.split('\0').filter(|f| !f.is_empty()) {
            let (from, to) = (top.join(file), place.join(file));
            if from.is_file() {
                to.parent().map_or(Ok(()), std::fs::create_dir_all).and_then(|()| std::fs::copy(&from, &to).map(drop)).map_err(|e| e.to_string())?;
            }
        }
        Ok::<_, String>(())
    })();
    if let Err(e) = made {
        undo_copy(dir, &place, &branch);
        return Err(plain(&e));
    }
    let inside = dir.canonicalize().ok().zip(top.canonicalize().ok()).and_then(|(d, t)| d.strip_prefix(t).ok().map(Path::to_path_buf)).unwrap_or_default();
    // Said to the person: what Git was told to leave out stays behind, passwords in `.env` and installed packages mostly.
    let left_out = run(&top, &["ls-files", "--others", "--ignored", "--exclude-standard", "--directory"], LIMIT).is_ok_and(|out| !out.trim().is_empty());
    Ok(SecondCopy { work: place.join(inside), place, branch, left_out })
}

/// Takes back a copy that was only just made here. The branch had nothing of its own yet.
pub fn undo_copy(dir: &Path, place: &Path, branch: &str) {
    for args in [vec!["worktree", "remove", "--force", &*place.to_string_lossy()], vec!["branch", "-D", branch]] {
        lios_engine::unwaited::or_log("take a second copy back", local(dir, &args));
    }
}

fn local(dir: &Path, args: &[&str]) -> Result<String, String> {
    run(dir, args, LIMIT).map(|out| out.trim().to_owned())
}

/// An address without the login that may stand in it.
fn without_login(address: &str) -> String {
    match address.split_once("://") {
        Some((kind, rest)) => {
            let (host, path) = rest.split_once('/').map_or((rest, None), |(h, p)| (h, Some(p)));
            let host = host.rsplit_once('@').map_or(host, |(_, h)| h);
            path.map_or_else(|| format!("{kind}://{host}"), |p| format!("{kind}://{host}/{p}"))
        }
        None => address.to_owned(),
    }
}

/// What went wrong with the other side, in words for a person who does not read git's.
fn plain(git: &str) -> String {
    let says = |words: &[&str]| words.iter().any(|w| git.contains(w));
    let known = if says(&["could not read Username", "could not read Password", "terminal prompts disabled", "Authentication failed", "Permission denied (publickey", "Host key verification failed", "HTTP 401", "HTTP 403", "error: 403"]) {
        "Git on this computer is not signed in to that address, or may not write there. Nothing was sent or changed."
    } else if says(&["Could not resolve host", "unable to access", "Could not read from remote repository", "Connection refused", "Connection timed out", "does not appear to be a git repository"]) {
        "The other copy was not reached. Look whether you are online and whether its address is right. Nothing was changed."
    } else if says(&["Not possible to fast-forward", "divergent branches", "Need to specify how to reconcile"]) {
        "Both sides have new commits. Ask the AI to bring them together. Nothing was changed."
    } else if says(&["(fetch first)", "(non-fast-forward)", "tip of your current branch is behind"]) {
        "The other copy has commits you do not have yet. Get them first, then send. Nothing was sent."
    } else if says(&["would be overwritten"]) {
        "This would overwrite something you have not committed. Commit it first, or put it back. Nothing was changed."
    } else {
        let said: Vec<String> = git.lines().map(|l| l.split_whitespace().map(without_login).collect::<Vec<_>>().join(" ")).filter(|l| !l.is_empty()).take(4).collect();
        return if said.is_empty() { "Git did not do it and did not say why.".into() } else { lios_engine::redact::redact(&said.join(" ")) };
    };
    known.into()
}

fn branch(dir: &Path) -> Result<String, String> {
    local(dir, &["branch", "--show-current"]).ok().filter(|b| !b.is_empty()).ok_or_else(|| "No branch is chosen here now, so nothing was sent or fetched. Choose a branch first.".to_owned())
}

/// The other copy this branch goes with, or the only one there is.
fn remote_of(dir: &Path, branch: &str) -> Option<String> {
    local(dir, &["config", "--get", &format!("branch.{branch}.remote")]).ok().filter(|r| !r.is_empty() && r != ".").or_else(|| {
        let all = local(dir, &["remote"]).ok()?;
        let names: Vec<&str> = all.lines().collect();
        names.iter().find(|n| **n == "origin").or_else(|| names.first().filter(|_| names.len() == 1)).map(|n| (*n).to_owned())
    })
}

/// The name of the branch over there, when this one goes with one. A branch can also go with another one of this same copy (its remote is `.`): that name
/// says nothing about the other side, and sending there would put these commits on a branch nobody was told of.
fn merge_of(dir: &Path, branch: &str) -> Option<String> {
    local(dir, &["config", "--get", &format!("branch.{branch}.remote")]).ok().filter(|r| !r.is_empty() && r != ".")?;
    local(dir, &["config", "--get", &format!("branch.{branch}.merge")]).ok().and_then(|m| m.strip_prefix("refs/heads/").map(str::to_owned))
}

/// What is known without asking the other side.
pub fn elsewhere(dir: &Path) -> Result<Elsewhere, String> {
    let branches = local(dir, &["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads"])?.lines().take(200).map(str::to_owned).collect();
    let Ok(now) = branch(dir) else { return Ok(Elsewhere { branches, ..Elsewhere::default() }) };
    let remote = remote_of(dir, &now);
    let address = remote.as_deref().and_then(|r| local(dir, &["remote", "get-url", r]).ok()).map(|a| without_login(&a));
    let upstream = merge_of(dir, &now).and_then(|_| local(dir, &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]).ok()).filter(|u| !u.is_empty());
    let (ahead, behind) = match &upstream {
        Some(_) => {
            let count = local(dir, &["rev-list", "--left-right", "--count", "HEAD...@{upstream}"]).unwrap_or_default();
            let mut two = count.split_whitespace().map(|n| n.parse().unwrap_or(0));
            (two.next().unwrap_or(0), two.next().unwrap_or(0))
        }
        // Not sent yet: everything the other side was never seen to have.
        None => (local(dir, &["rev-list", "--count", "HEAD", "--not", "--remotes"]).ok().and_then(|n| n.parse().ok()).unwrap_or(0), 0),
    };
    Ok(Elsewhere { remote, address, upstream, ahead, behind, branches })
}

const NO_OTHER: &str = "This folder has no copy elsewhere yet. Ask the AI to connect it to one.";

/// Asks the other side what is new. No file of the person changes.
pub fn look(dir: &Path) -> Result<(), String> {
    let remote = remote_of(dir, &branch(dir)?).ok_or(NO_OTHER)?;
    run(dir, &["fetch", "--quiet", "--", &remote], LIMIT).map(drop).map_err(|e| plain(&e))
}

/// Takes over what is new there, when nothing new is only here.
pub fn get(dir: &Path) -> Result<(), String> {
    let now = branch(dir)?;
    remote_of(dir, &now).ok_or(NO_OTHER)?;
    merge_of(dir, &now).ok_or("This branch is not sent yet, so there is nothing to get for it.")?;
    look(dir)?;
    run(dir, &["merge", "--ff-only", "--quiet", "@{upstream}"], LIMIT).map(drop).map_err(|e| plain(&e))
}

/// Sends the commits of this branch. `expected`: how many the person was told would go; when it is another number now nothing is sent. The names on both
/// sides are written out, so no setting of the repository can make it a forced one or send other branches.
pub fn send(dir: &Path, expected: u32) -> Result<(), String> {
    let now = branch(dir)?;
    let remote = remote_of(dir, &now).ok_or(NO_OTHER)?;
    if elsewhere(dir)?.ahead != expected {
        return Err("There are other commits now than when you were asked. Look again, then send.".into());
    }
    let there = merge_of(dir, &now).unwrap_or_else(|| now.clone());
    run(dir, &["push", "--quiet", "--no-force", "--set-upstream", "--", &remote, &format!("refs/heads/{now}:refs/heads/{there}")], LIMIT).map(drop).map_err(|e| plain(&e))
}

/// Goes to another branch, or makes one from where this one stands. Changes that are not committed are never carried to a branch that exists.
pub fn change_branch(dir: &Path, name: &str, new: bool) -> Result<(), String> {
    let name = name.trim();
    if name.starts_with('-') || local(dir, &["check-ref-format", "--branch", name]).is_err() || name.contains("@{") {
        return Err("A branch cannot have this name. Use letters, numbers and -.".into());
    }
    let there = local(dir, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{name}")]).is_ok();
    match (new, there) {
        (true, true) => return Err(format!("There is a branch {name} already.")),
        (false, false) => return Err(format!("The branch {name} is not there any more.")),
        (false, true) if !local(dir, &["status", "--porcelain", "--untracked-files=no", "--ignore-submodules=dirty"])?.is_empty() => {
            return Err("Some changes are not committed. Commit them or put them back first, so they do not end up on the other branch. Nothing was changed.".into());
        }
        _ => {}
    }
    let args = if new { vec!["switch", "--quiet", "--create", name] } else { vec!["switch", "--quiet", "--no-guess", name] };
    run(dir, &args, LIMIT).map(drop).map_err(|e| plain(&e))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn git(dir: &Path, args: &[&str]) -> String {
        let out = Command::new("git").args(["-c", "user.name=T", "-c", "user.email=t@example.test"]).args(args).current_dir(dir).env("LC_ALL", "C").output().unwrap();
        assert!(out.status.success(), "{args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_owned()
    }
    fn commit(dir: &Path, file: &str, text: &str) {
        std::fs::write(dir.join(file), text).unwrap();
        git(dir, &["add", "."]);
        git(dir, &["commit", "-q", "-m", &format!("{file}: {text}")]);
    }
    /// Another copy, mine, and that of a second person.
    fn three(name: &str) -> (PathBuf, PathBuf, PathBuf) {
        let root = std::env::temp_dir().join(format!("lios-gitremote-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("mine")).unwrap();
        let (there, mine, other) = (root.join("there.git"), root.join("mine"), root.join("other"));
        git(&root, &["init", "-q", "--bare", "-b", "main", "there.git"]);
        git(&mine, &["init", "-q", "-b", "main"]);
        commit(&mine, "a.txt", "one");
        git(&mine, &["remote", "add", "origin", there.to_str().unwrap()]);
        (there, mine, other)
    }

    #[test]
    fn a_second_copy_has_every_change_and_the_first_stays_as_it_was() {
        let (_, mine, _) = three("copy");
        std::fs::create_dir_all(mine.join("part")).unwrap();
        commit(&mine, "part/b.txt", "two");
        std::fs::write(mine.join("a.txt"), "changed").unwrap();
        std::fs::write(mine.join("new, not added.txt"), "loose").unwrap();
        let before = git(&mine, &["status", "--porcelain"]);

        std::fs::write(mine.join(".git/info/exclude"), "secret.env\n").unwrap();
        std::fs::write(mine.join("secret.env"), "x").unwrap();
        let made = second_copy(&mine.join("part"), "ideas/first").unwrap();
        let copy = &made.work;
        assert!(copy.ends_with("mine-ideas-first/part"), "{}", copy.display());
        let top = copy.parent().unwrap();
        assert!(made.left_out && !top.join("secret.env").exists());
        assert_eq!(["a.txt", "part/b.txt", "new, not added.txt"].map(|f| std::fs::read_to_string(top.join(f)).unwrap()), ["changed", "two", "loose"]);
        assert_eq!((git(top, &["branch", "--show-current"]).as_str(), git(&mine, &["branch", "--show-current"]).as_str()), ("ideas/first", "main"));
        assert_eq!((git(&mine, &["status", "--porcelain"]), git(&mine, &["stash", "list"])), (before, String::new()));

        for (name, says) in [("ideas/first", "branch"), ("-f", "cannot be the name"), ("a b", "cannot be the name")] {
            assert!(second_copy(&mine, name).unwrap_err().contains(says), "{name}");
        }
        let other = second_copy(&mine, "").unwrap();
        assert!(other.work.ends_with("mine-copy-1"));
        undo_copy(&mine, &other.place, &other.branch);
        assert!(!other.place.exists() && !git(&mine, &["branch"]).contains("copy-1"), "taken back whole");
        std::fs::create_dir_all(mine.with_file_name("mine-taken")).unwrap();
        assert!(second_copy(&mine, "taken").unwrap_err().contains("a folder"));
        assert!(!git(&mine, &["branch"]).contains("taken"), "a branch is left of what was not made");
        let bare = mine.with_file_name("no-git");
        std::fs::create_dir_all(&bare).unwrap();
        assert!(second_copy(&bare, "x").unwrap_err().contains("no Git"));
    }

    #[test]
    fn commits_are_sent_and_fetched_and_never_forced() {
        let (there, mine, other) = three("all");
        let now = elsewhere(&mine).unwrap();
        assert!(now.remote.as_deref() == Some("origin") && now.upstream.is_none() && (now.ahead, now.behind) == (1, 0), "{now:?}");
        assert!(get(&mine).unwrap_err().contains("not sent yet"));
        assert!(send(&mine, 5).unwrap_err().contains("other commits now"));
        assert_eq!(git(&there, &["branch"]), "", "something was sent though the number was another");
        send(&mine, 1).unwrap();
        assert_eq!((elsewhere(&mine).unwrap().upstream.as_deref(), elsewhere(&mine).unwrap().ahead), (Some("origin/main"), 0));

        git(there.parent().unwrap(), &["clone", "-q", there.to_str().unwrap(), "other"]);
        commit(&other, "b.txt", "two");
        git(&other, &["push", "-q"]);
        assert_eq!(elsewhere(&mine).unwrap().behind, 0, "it is not known before it is asked");
        look(&mine).unwrap();
        assert!(elsewhere(&mine).unwrap().behind == 1 && !mine.join("b.txt").exists(), "looking changes no file");
        get(&mine).unwrap();
        assert!(mine.join("b.txt").exists());

        // Both have something new: neither is overwritten, whatever the repository's settings say.
        commit(&other, "c.txt", "three");
        git(&other, &["push", "-q"]);
        commit(&mine, "d.txt", "four");
        git(&mine, &["config", "remote.origin.push", "+refs/heads/*:refs/heads/*"]);
        git(&mine, &["config", "push.default", "matching"]);
        let tip = git(&there, &["rev-parse", "main"]);
        let said = send(&mine, 1).unwrap_err();
        assert!(said.contains("Get them first"), "{said}");
        assert_eq!(git(&there, &["rev-parse", "main"]), tip, "the other person's commit was overwritten");
        let said = get(&mine).unwrap_err();
        assert!(said.contains("Both sides"), "{said}");
        assert!(mine.join("d.txt").exists() && !mine.join("c.txt").exists());
        let _ = std::fs::remove_dir_all(there.parent().unwrap());
    }

    #[test]
    fn branches_are_made_and_changed_and_loose_changes_stay() {
        let (there, mine, _) = three("branches");
        change_branch(&mine, "letters", true).unwrap();
        commit(&mine, "a.txt", "on letters");
        assert_eq!(git(&mine, &["branch", "--show-current"]), "letters");
        std::fs::write(mine.join("a.txt"), "loose").unwrap();
        assert!(change_branch(&mine, "main", false).unwrap_err().contains("not committed"));
        assert_eq!(std::fs::read_to_string(mine.join("a.txt")).unwrap(), "loose");
        git(&mine, &["checkout", "-q", "--", "a.txt"]);
        change_branch(&mine, "main", false).unwrap();
        assert_eq!(std::fs::read_to_string(mine.join("a.txt")).unwrap(), "one");
        let mut all = elsewhere(&mine).unwrap().branches;
        all.sort();
        assert_eq!(all, ["letters", "main"]);
        for (name, new) in [("letters", true), ("nobody", false), ("--force", true), ("a b", true), ("x..y", true), ("", true), ("@{-1}", false)] {
            assert!(change_branch(&mine, name, new).is_err(), "{name}");
        }
        assert_eq!(git(&mine, &["branch", "--show-current"]), "main");
        let _ = std::fs::remove_dir_all(there.parent().unwrap());
    }

    /// A branch that was made to follow another one of the same copy: its commits never end up on that one over there.
    #[test]
    fn a_branch_that_follows_one_beside_it_is_sent_under_its_own_name() {
        let (there, mine, _) = three("beside");
        send(&mine, 1).unwrap();
        let main = git(&there, &["rev-parse", "main"]);
        git(&mine, &["switch", "-q", "-c", "ideas", "--track", "main"]);
        commit(&mine, "b.txt", "two");
        let now = elsewhere(&mine).unwrap();
        assert!(now.upstream.is_none() && now.ahead == 1, "{now:?}");
        assert!(get(&mine).unwrap_err().contains("not sent yet"));
        send(&mine, 1).unwrap();
        assert_eq!(git(&there, &["rev-parse", "main"]), main, "it was put on main over there");
        assert_eq!(git(&there, &["rev-parse", "ideas"]), git(&mine, &["rev-parse", "HEAD"]));
        assert_eq!(elsewhere(&mine).unwrap().upstream.as_deref(), Some("origin/ideas"));
        let _ = std::fs::remove_dir_all(there.parent().unwrap());
    }

    /// Looking at a folder starts no program its own settings name.
    #[cfg(unix)]
    #[test]
    fn looking_at_a_repository_starts_nothing_of_it() {
        use std::os::unix::fs::PermissionsExt;
        let (there, mine, _) = three("watcher");
        let (program, ran) = (there.parent().unwrap().join("watch.sh"), there.parent().unwrap().join("ran"));
        std::fs::write(&program, format!("#!/bin/sh\ntouch '{}'\n", ran.display())).unwrap();
        std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
        git(&mine, &["config", "core.fsmonitor", program.to_str().unwrap()]);
        crate::gitops::status(&mine).unwrap();
        elsewhere(&mine).unwrap();
        change_branch(&mine, "ideas", true).unwrap();
        assert!(!ran.exists(), "a program of the folder ran");
        let _ = std::fs::remove_dir_all(there.parent().unwrap());
    }

    #[test]
    fn an_address_that_does_not_answer_is_said_in_words_and_no_login_is_shown() {
        let (there, mine, _) = three("away");
        git(&mine, &["remote", "set-url", "origin", "https://kim:planted-password@127.0.0.1:1/x.git"]);
        let now = elsewhere(&mine).unwrap();
        assert_eq!(now.address.as_deref(), Some("https://127.0.0.1:1/x.git"));
        for said in [look(&mine).unwrap_err(), send(&mine, 1).unwrap_err()] {
            assert!(said.contains("not reached") && !said.contains("planted"), "{said}");
        }
        assert_eq!(without_login("git@github.com:a/b.git"), "git@github.com:a/b.git");
        let odd = plain("fatal: odd thing at https://kim:planted-password@h/x");
        assert!(odd.contains("https://h/x") && !odd.contains("planted"), "{odd}");
        assert!(plain("fatal: could not read Username for 'https://github.com': terminal prompts disabled").contains("not signed in"));
        git(&mine, &["remote", "remove", "origin"]);
        assert_eq!(look(&mine).unwrap_err(), NO_OTHER);
        let _ = std::fs::remove_dir_all(there.parent().unwrap());
    }
}
