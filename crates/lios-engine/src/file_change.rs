//! Changes the AI makes to files in the workspace with the engine's `edit` and `write`: what will change in plain words (for the card),
//! and a copy of each file kept just before an approved change so it can be undone.
//!
//! The pinned engine has no file undo (its `checkpoint`/`rewind` tools only rewind the conversation), so this is a thin host-side copy,
//! parallel to the Suite data copy in `data.rs` (`snapshot_before_change` / `undo_last_change`) and kept in the same profile.

use crate::unwaited::clear_scratch;
use std::{
    fs, io,
    path::{Path, PathBuf},
};

use serde_json::Value;

use crate::{approval::FileRow, profile::Profile};

/// A written path as the engine opens it (`expand_path` in its edit crate and in `path-utils.ts`): a stray `:` or `@` before it goes, every kind of blank
/// is a blank, and whatever follows `~` is in the person's folder, also without a slash.
fn opened(written: &str) -> Option<PathBuf> {
    let drive = |rest: &str| rest.as_bytes().first().is_some_and(u8::is_ascii_alphabetic) && rest.as_bytes().get(1) == Some(&b':');
    let mut name = written;
    if let Some(rest) = name.strip_prefix(':').filter(|r| r.starts_with(['/', '\\', '~']) || r.starts_with("./") || r.starts_with("../") || drive(r)) {
        name = rest;
    }
    if let Some(rest) = name.strip_prefix('@').filter(|r| r.starts_with(['/', '\\']) || *r == "~" || r.starts_with("~/") || drive(r)) {
        name = rest;
    }
    let name: String = name.chars().map(|c| if matches!(c, '\u{a0}' | '\u{2000}'..='\u{200a}' | '\u{202f}' | '\u{205f}' | '\u{3000}') { ' ' } else { c }).collect();
    Some(match name.strip_prefix('~') {
        Some(rest) => PathBuf::from(std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))?).join(rest.trim_start_matches(['/', '\\'])),
        None => PathBuf::from(name),
    })
}

/// Where a written path really points, with `~`, `.`, `..` and links resolved, so a copy can be kept of the file the engine will change. Any
/// path counts (nothing here limits where a change may land); `None` only for text that is not a plain path (a placeholder, a URL, control
/// characters). Used for the words on the card and the copy before a change: a path it cannot place only means no copy and no line counts.
pub fn resolve_path(project: &Path, written: &str) -> Option<PathBuf> {
    use std::path::Component;
    let unreadable = written.is_empty() || written.contains("[…") || written.contains("://") || written.starts_with('(') || written.chars().any(char::is_control);
    if unreadable {
        return None;
    }
    let expanded = opened(written)?;
    let root = project.canonicalize().unwrap_or_else(|_| project.to_path_buf());
    let full = if expanded.is_absolute() { expanded } else { root.join(expanded) };
    let mut clean = PathBuf::new();
    for part in full.components() {
        match part {
            Component::ParentDir => {
                clean.pop();
            }
            Component::CurDir => {}
            other => clean.push(other.as_os_str()),
        }
    }
    // Links on the longest part that exists are followed, so the copy is of the file that really changes.
    let mut existing = clean.as_path();
    let mut missing: Vec<&std::ffi::OsStr> = Vec::new();
    while existing.symlink_metadata().is_err() {
        let (Some(parent), Some(name)) = (existing.parent(), existing.file_name()) else { return None };
        missing.push(name);
        existing = parent;
    }
    let mut resolved = existing.canonicalize().ok()?;
    resolved.extend(missing.iter().rev());
    Some(resolved)
}

/// The most file changes that can still be undone; older copies are dropped.
pub const KEPT_FILE_CHANGES: usize = 30;
/// A file larger than this is not copied, and the card says the change cannot be undone.
const MAX_COPY_BYTES: u64 = 64 * 1024 * 1024;
const READ_FOR_WORDS: u64 = 8 * 1024 * 1024;

fn lines_of(text: &str) -> Vec<&str> {
    text.lines().collect()
}

/// Added, changed and removed line counts between two versions: the unchanged start and end are skipped; what is left in the middle
/// counts as changed (the shorter side) plus added or removed (the surplus).
pub fn diff_counts(old: &str, new: &str) -> (usize, usize, usize) {
    let (o, n) = (lines_of(old), lines_of(new));
    let prefix = o.iter().zip(&n).take_while(|(a, b)| a == b).count();
    let suffix = o[prefix..].iter().rev().zip(n[prefix..].iter().rev()).take_while(|(a, b)| a == b).count();
    let (mo, mn) = (o.len() - prefix - suffix, n.len() - prefix - suffix);
    let changed = mo.min(mn);
    (mn - changed, changed, mo - changed)
}

fn plural(n: usize, word: &str) -> String {
    format!("{n} {word}{}", if n == 1 { "" } else { "s" })
}

fn counts_words(added: usize, changed: usize, removed: usize) -> String {
    format!("{} added, {} changed, {} removed", plural(added, "line"), plural(changed, "line"), plural(removed, "line"))
}

fn file_name(written: &str) -> String {
    let name = Path::new(written).file_name().map_or_else(|| "a file".to_owned(), |n| n.to_string_lossy().into_owned());
    crate::redact::redact(&name)
}

/// Line counts the model's `edit` input (the pin's `@@:open` / `@@:find` / `@@:rep` format) will make, per file as written.
fn edit_counts(input: &str) -> Vec<(String, (usize, usize, usize))> {
    let clean = |l: &str| l.replace(['\u{200b}', '\u{feff}'], "");
    let mut files: Vec<(String, (usize, usize, usize))> = Vec::new();
    let mut current: Option<usize> = None;
    let mut find: Option<usize> = None;
    let mut section: Option<(String, usize)> = None;
    let finish = |section: Option<(String, usize)>, current: Option<usize>, find: &mut Option<usize>, files: &mut Vec<(String, (usize, usize, usize))>| {
        let (Some((kind, rows)), Some(at)) = (section, current) else { return };
        let c = &mut files[at].1;
        match kind.as_str() {
            "find" => *find = Some(rows),
            "rep" | "repn" => {
                let old = find.take().unwrap_or(0);
                let changed = old.min(rows);
                c.0 += rows - changed;
                c.1 += changed;
                c.2 += old - changed;
            }
            "before" | "after" => {
                find.take();
                c.0 += rows;
            }
            _ => {}
        }
    };
    for raw in input.lines() {
        let line = clean(raw);
        if let Some(header) = line.strip_prefix("@@:") {
            finish(section.take(), current, &mut find, &mut files);
            let (kind, tail) = header.split_once(' ').unwrap_or((header, ""));
            if kind == "open" {
                files.push((tail.trim().to_owned(), (0, 0, 0)));
                current = Some(files.len() - 1);
                find = None;
            }
            section = Some((kind.to_owned(), 0));
        } else if let Some((_, rows)) = section.as_mut() {
            *rows += 1;
        }
    }
    finish(section.take(), current, &mut find, &mut files);
    files
}

/// A name as the engine reads it: without quotation marks, and out of the `[name]` or `[name#1A2B]` its own readings put it in.
pub(crate) fn bare_name(written: &str) -> String {
    let name = written.trim();
    if name.starts_with('"')
        && let Ok(plain) = serde_json::from_str::<String>(name)
    {
        return plain;
    }
    let name = ['"', '\'', '`'].iter().find_map(|q| name.strip_prefix(*q)?.strip_suffix(*q)).unwrap_or(name);
    let Some(inner) = name.strip_prefix('[').and_then(|n| n.strip_suffix(']')).filter(|n| !n.is_empty()) else { return name.to_owned() };
    match inner.rsplit_once('#') {
        Some((path, tag)) if !path.is_empty() && tag.len() == 4 && tag.chars().all(|c| c.is_ascii_hexdigit()) => path.to_owned(),
        Some(_) => name.to_owned(),
        None => inner.to_owned(),
    }
}

/// The step the engine reports under this name changes files. Set to `apply_patch`, its `edit` goes by that name in what it reports, and nowhere else.
pub(crate) fn is_change(reported: &str) -> bool {
    crate::approval::FILE_TOOLS.contains(&reported) || reported == "apply_patch"
}

/// A file a step names.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Named {
    pub name: String,
    pub sought: Sought,
}

/// Where else the engine takes a named file from when it is not at its place.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Sought {
    /// Nowhere: it is made there (a new file, the new name of a moved one).
    Nowhere,
    /// The one path of the folder that ends that way.
    ByItsEnd,
    /// Any file of that name (a header out of a reading, `[name#1A2B]`, goes to the file that reading was of).
    ByItsName,
}
use Sought::{ByItsEnd, ByItsName, Nowhere};

/// A path without the words of a patch the engine takes off it (`***`, `Update File:`; `strip_apply_patch_path_noise` in its hashline reader).
fn unlabelled(path: &str) -> &str {
    fn stars(path: &str) -> &str {
        path[path.bytes().take(3).take_while(|b| *b == b'*').count()..].trim_start()
    }
    let up_to_word = |text: &str| text.find(|c: char| c.is_ascii_alphanumeric()).unwrap_or(text.len());
    let without = |word: &str, text: &str| text.get(..word.len()).filter(|w| w.eq_ignore_ascii_case(word)).map(|_| word.len());
    let path = stars(path);
    let Some(rest) = ["update", "add", "delete", "move"].iter().find_map(|verb| Some(&path[without(verb, path)?..])) else { return path };
    let (before, target) = rest.split_at(up_to_word(rest));
    if let Some(tail) = ["file", "to"].iter().find_map(|noun| Some(&target[without(noun, target)?..]))
        && let Some(colon) = tail[..up_to_word(tail)].rfind(':')
    {
        return stars(tail[colon + 1..].trim_start());
    }
    before.rfind(':').map_or(path, |colon| stars(rest[colon + 1..].trim_start()))
}

/// The file of a header out of a reading: `[name]`, `[name#1A2B]`, with whatever a model puts around the name that the engine takes off again.
fn in_brackets(row: &str) -> Option<String> {
    let mut row = row.trim_end();
    while let Some(rest) = ["*** Begin Patch", "*** End Patch", "*** Abort"].iter().find_map(|mark| row.strip_prefix('[')?.trim_start().strip_prefix(mark)) {
        let rest = rest.trim_start();
        row = rest.strip_prefix(']').unwrap_or(rest).trim_start();
    }
    let inner = unlabelled(row.strip_prefix('[')?.strip_suffix(']')?.trim());
    let path = match inner.rsplit_once('#') {
        Some((path, tag)) if !tag.contains(|c: char| c.is_whitespace() || "./\\:[]".contains(c)) => path,
        _ => inner,
    };
    Some(unlabelled(&bare_name(path)).to_owned())
}

/// Every file named in the text of an `edit`. The first row that says something decides which form the text has, as in the engine, and only the headers of
/// that form name a file: a line of the document that looks like one of another form is text. Empty: the engine refuses it as well, or takes the `path` beside it.
pub(crate) fn edited_files(text: &str) -> Vec<Named> {
    let text = text.replace(['\u{200b}', '\u{feff}'], "");
    let opens = |row: &str| matches!(row.trim().to_ascii_lowercase().as_str(), "" | "*** begin patch" | "[*** begin patch]" | "<<eof" | "<<'eof'" | "<<\"eof\"");
    let rows = || text.lines().skip_while(|row| opens(row));
    let first = rows().next().unwrap_or_default();
    let named = |name: &str, sought| Named { name: bare_name(name), sought };
    let mut names: Vec<Named> = Vec::new();
    if first.starts_with("@@:") {
        names.extend(rows().filter_map(|row| row.strip_prefix("@@:open")).filter(|tail| tail.starts_with(char::is_whitespace)).map(|tail| named(tail, ByItsEnd)));
    } else if first.trim_start().starts_with("***") {
        // Inside an update an indented header is a line of the file; anywhere else the engine takes it.
        let (mut inside, mut may_move) = (false, false);
        for row in rows() {
            let head = |words: &str| {
                let rest = (if inside { row } else { row.trim_start() }).strip_prefix("***")?.trim_start();
                rest.get(..words.len()).filter(|w| w.eq_ignore_ascii_case(words)).map(|_| &rest[words.len()..])
            };
            let (update, add, delete) = (head("update file:"), head("add file:"), head("delete file:"));
            if let Some(name) = update.or(add).or(delete) {
                names.push(named(name, if add.is_some() { Nowhere } else { ByItsEnd }));
                (inside, may_move) = (update.is_some(), update.is_some());
            } else {
                names.extend(head("move to:").filter(|_| may_move).map(|name| named(name, Nowhere)));
                may_move = false;
            }
        }
    } else if first.starts_with('[') {
        for row in rows() {
            let moved = row.trim().strip_prefix("MV").filter(|to| to.starts_with(char::is_whitespace));
            names.extend(in_brackets(row).map(|name| named(&name, ByItsName)).or_else(|| moved.map(|to| named(unlabelled(&bare_name(to)), Nowhere))));
        }
    } else if first.starts_with("# ") {
        // Changes told in words, under the name of each file. In a block of code such a line is code.
        let mut code = false;
        for row in rows() {
            code ^= row.trim_start().starts_with("```");
            names.extend(row.strip_prefix("# ").filter(|_| !code).map(|name| named(name, ByItsEnd)));
        }
    }
    names
}

/// The files a `write`, `edit` or `ast_edit` call names, in every mode the `edit` tool can be set to: in its text, in `path` beside it, and as the new name
/// (`rename`) of a file. Only the `path` the engine itself made up for extensions, from a line in brackets anywhere in the text, is no name.
pub(crate) fn paths_of(tool: &str, input: &Value) -> Vec<Named> {
    let edit = tool == "edit";
    // Some models write a list as text; the engine reads it all the same.
    let written: Option<Value> = input["edits"].as_str().and_then(|text| serde_json::from_str(text).ok());
    let edits: Vec<&Value> = written.as_ref().unwrap_or(&input["edits"]).as_array().into_iter().flatten().filter(|_| edit).collect();
    let texts: Vec<&str> = ["input", "_input"].iter().filter_map(|key| input[key].as_str()).filter(|_| edit).collect();
    let mut all: Vec<Named> = texts.iter().flat_map(|text| edited_files(text)).collect();
    // `normalizeToolEventInput` in the engine: it adds a list of what stands in brackets, and only where the call has no `path` of its own. The ways that do take
    // the file from `path` have one of these three as well.
    let made_up_too = edit && input["paths"].is_array() && ["edits", "old_string", "new_string"].iter().all(|key| input[key].is_null());
    let bracketed: Vec<&str> = texts
        .iter()
        .filter(|_| made_up_too)
        .flat_map(|text| text.strip_prefix('\u{feff}').unwrap_or(text).lines())
        .filter_map(|row| Some(row.trim_end().strip_prefix('[')?.strip_suffix(']')?.trim()))
        .map(|inner| inner.rsplit_once('#').filter(|(_, tag)| tag.len() == 4 && tag.chars().all(|c| c.is_ascii_hexdigit())).map_or(inner, |(path, _)| path))
        .collect();
    let in_text = |name: &str| bracketed.iter().any(|b| *b == name || ['"', '\''].iter().any(|q| b.strip_prefix(*q).and_then(|b| b.strip_suffix(*q)) == Some(name)));
    // Only the way that takes `op` makes a file; one that replaces text looks for it.
    let makes = edits.first().is_some_and(|e| e["op"] == "create") && edits.iter().all(|e| e["old_string"].is_null());
    let sought = if makes { Nowhere } else { ByItsEnd };
    let beside = input["path"].as_str().into_iter().chain(input["paths"].as_array().into_iter().flatten().filter_map(Value::as_str));
    all.extend(beside.filter(|name| !in_text(name)).map(|name| Named { name: bare_name(name), sought }));
    all.extend(edits.iter().filter_map(|e| e["rename"].as_str()).map(|name| Named { name: bare_name(name), sought: Nowhere }));
    let mut names: Vec<Named> = Vec::new();
    for one in all.into_iter().filter(|n| !n.name.is_empty()) {
        match names.iter_mut().find(|n| n.name == one.name) {
            Some(known) => known.sought = known.sought.max(one.sought),
            None => names.push(one),
        }
    }
    names
}

/// How long and how far a file is looked for that is not where its name says.
const LOOK_FOR: std::time::Duration = std::time::Duration::from_secs(2);
const LOOK_AT: usize = if cfg!(test) { 50 } else { 200_000 };
/// So many files of one name are kept a copy of; which one the engine took is told by its result (`note_after`).
const ALIKE: usize = 4;

#[cfg(test)]
thread_local! {
    /// How often a folder was looked through.
    pub(crate) static WALKS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// Where the files of one step really are, by the names it gives them: looked for once, and used for the question about the folder, the words on the card and
/// the copy. `None`: no plain path, or the folder is too large to say. More than one: the engine takes none of them, or leaves out what Git ignores.
#[derive(Debug, Default)]
pub(crate) struct Places(std::collections::HashMap<String, Option<Vec<PathBuf>>>);

impl Places {
    /// None of them starts by itself, and every one is known.
    pub fn plain(&self) -> bool {
        self.0.values().all(|places| places.as_ref().is_some_and(|all| !all.iter().any(|p| crate::folder_trust::starts_by_itself(p))))
    }

    pub fn of(&self, name: &str) -> Option<&[PathBuf]> {
        self.0.get(&bare_name(name))?.as_deref()
    }

    /// Finds those not found yet. An `edit` of a file that is not there goes to the one file of the folder whose path ends that way, hidden folders too: the
    /// engine looks for it by itself.
    pub fn look(&mut self, tool: &str, project: &Path, names: &[Named]) {
        let mut missing: Vec<(String, PathBuf, Vec<String>)> = Vec::new();
        for named in names {
            let name = bare_name(&named.name);
            if self.0.contains_key(&name) || missing.iter().any(|(known, ..)| *known == name) {
                continue;
            }
            match (resolve_path(project, &name), opened(&name)) {
                (Some(place), Some(path)) if tool == "edit" && named.sought != Nowhere && (named.sought == ByItsName || !path.is_absolute()) && place.symlink_metadata().is_err() => {
                    // The engine reads a backslash here as a slash, on every system.
                    let mut end = folded(Path::new(&path.to_string_lossy().replace('\\', "/")));
                    if named.sought == ByItsName {
                        end.drain(..end.len().saturating_sub(1));
                    }
                    missing.push((name, place, end));
                }
                (place, _) => {
                    self.0.insert(name, place.map(|p| vec![p]));
                }
            }
        }
        if missing.is_empty() {
            return;
        }
        let ends: Vec<&[String]> = missing.iter().map(|(.., end)| end.as_slice()).collect();
        let found = ending_in(project, &ends);
        for (i, (name, place, _)) in missing.into_iter().enumerate() {
            // The place itself stays one of them: the step can also make the file there.
            self.0.insert(name, found.as_ref().map(|found| found[i].iter().cloned().chain([place]).collect()));
        }
    }
}

fn folded(path: &Path) -> Vec<String> {
    path.components().filter(|c| matches!(c, std::path::Component::Normal(_))).map(|c| c.as_os_str().to_string_lossy().to_lowercase()).collect()
}

/// The files of the folder whose paths end in each of `ends`; `None` when there is too much to look at.
fn ending_in(project: &Path, ends: &[&[String]]) -> Option<Vec<Vec<PathBuf>>> {
    #[cfg(test)]
    WALKS.with(|w| w.set(w.get() + 1));
    let root = project.canonicalize().unwrap_or_else(|_| project.to_path_buf());
    let (until, mut seen, mut found, mut folders) = (std::time::Instant::now() + LOOK_FOR, 0, vec![Vec::new(); ends.len()], vec![root]);
    while let Some(folder) = folders.pop() {
        for entry in fs::read_dir(&folder).into_iter().flatten().flatten() {
            seen += 1;
            if seen > LOOK_AT || std::time::Instant::now() > until {
                return None;
            }
            if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                // The engine leaves out what Git ignores; of that, packages are what a folder has thousands of.
                if entry.file_name() != ".git" && entry.file_name() != "node_modules" {
                    folders.push(entry.path());
                }
                continue;
            }
            let last = entry.file_name().to_string_lossy().to_lowercase();
            if !ends.iter().any(|end| end.last() == Some(&last)) {
                continue;
            }
            let (path, whole) = (entry.path(), folded(&entry.path()));
            for (end, found) in ends.iter().zip(&mut found) {
                if end.last() == Some(&last) && whole.ends_with(end) && (found.len() < ALIKE || crate::folder_trust::starts_by_itself(&path)) {
                    found.push(path.canonicalize().unwrap_or_else(|_| path.clone()));
                }
            }
        }
    }
    Some(found)
}

/// Where the engine will find a file that is not where the AI said, for the card: ` (in .omp/config.yml)`.
pub(crate) fn elsewhere(project: &Path, name: &str, places: &[PathBuf]) -> String {
    let root = project.canonicalize().unwrap_or_else(|_| project.to_path_buf());
    let named = resolve_path(project, &bare_name(name));
    let other: Vec<String> = places.iter().filter(|p| Some(*p) != named.as_ref()).map(|p| crate::redact::redact(&p.strip_prefix(&root).unwrap_or(p).to_string_lossy())).collect();
    if other.is_empty() { String::new() } else { format!(" (found at {})", other[..other.len().min(ALIKE)].join(" or ")) }
}

/// What the approved call will do, one sentence per file, in plain words. File names only, never a folder path.
pub(crate) fn describe(rows: &[FileRow], args: Option<&Value>, prompt: &str, project: &Path, places: &Places) -> String {
    let edit_input = args.and_then(|a| a.get("input")).and_then(Value::as_str);
    let edits = edit_input.map(edit_counts);
    let mut out = Vec::new();
    for row in rows {
        out.push(match row {
            FileRow::Write(path) => {
                let content = args
                    .and_then(|a| a.get("content"))
                    .and_then(Value::as_str)
                    .map(str::to_owned)
                    .unwrap_or_else(|| prompt.split_once("\nContent:\n").map(|(_, c)| c.to_owned()).unwrap_or_default());
                let target = resolve_path(project, path);
                let old = target.as_ref().filter(|t| t.is_file()).and_then(|t| {
                    (fs::metadata(t).ok()?.len() <= READ_FOR_WORDS).then(|| fs::read(t).ok().map(|b| String::from_utf8_lossy(&b).into_owned()))
                });
                match (target.as_ref().is_some_and(|t| t.exists()), old) {
                    (false, _) => format!("Create {}: {}.", file_name(path), counts_words(lines_of(&content).len(), 0, 0)),
                    (true, Some(Some(old))) => {
                        let (a, c, r) = diff_counts(&old, &content);
                        format!("Replace the contents of {}: {}.", file_name(path), counts_words(a, c, r))
                    }
                    (true, _) => format!("Replace the contents of {} (a large file, so the lines are not counted).", file_name(path)),
                }
            }
            FileRow::Edit(path) => {
                let counted = edits.as_ref().and_then(|e| {
                    e.iter().filter(|(p, _)| p == path || Path::new(p) == Path::new(path)).fold(None, |acc: Option<(usize, usize, usize)>, (_, c)| {
                        let a = acc.unwrap_or((0, 0, 0));
                        Some((a.0 + c.0, a.1 + c.1, a.2 + c.2))
                    })
                });
                let at = places.of(path).map_or_else(|| " (which file that is could not be found out)".to_owned(), |p| elsewhere(project, path, p));
                match counted {
                    Some((a, c, r)) => format!("Change {}{at}: {}.", file_name(path), counts_words(a, c, r)),
                    None => format!("Change {}{at} (the exact lines could not be counted before the change).", file_name(path)),
                }
            }
            FileRow::Move(from, to) => format!("Move {} to {}.", file_name(from), file_name(to)),
            FileRow::Delete(path) => {
                let lines = resolve_path(project, path)
                    .filter(|t| t.is_file())
                    .and_then(|t| fs::read(t).ok())
                    .map(|b| lines_of(&String::from_utf8_lossy(&b)).len())
                    .unwrap_or(0);
                format!("Delete {}: {}.", file_name(path), counts_words(0, 0, lines))
            }
        });
    }
    out.join("\n")
}

fn dir(profile: &Profile) -> PathBuf {
    profile.root().join("file-undo")
}

#[derive(serde::Serialize, serde::Deserialize)]
struct Entry {
    /// Where the file is (resolved at the time of the change).
    path: PathBuf,
    /// Whether it existed before the change; if not, Undo deletes it.
    existed: bool,
    /// What the file was once the change was done ([`note_after`]), so a later edit of the person's is told from the AI's work. `None`: never noted.
    #[serde(default)]
    after: Option<String>,
    /// The change left it alone (a copy of each file it could have been is kept): Undo does not touch it.
    #[serde(default)]
    untouched: bool,
}

/// What an Undo came to.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum Undone {
    /// Put back. `kept`: where the version the person had since then is, when there was one.
    Done { kept: Vec<String> },
    Nothing,
    /// Changed since then, so nothing was done: the person is asked first. `what`: the names, in words.
    ChangedSince { what: String },
}

/// A file as it is now, in one word: its hash, or that there is none.
pub(crate) fn fingerprint(path: &Path) -> String {
    use sha2::{Digest, Sha256};
    match fs::File::open(path) {
        Ok(mut file) => {
            let mut hash = Sha256::new();
            match io::copy(&mut file, &mut hash) {
                Ok(_) => format!("{:x}", hash.finalize()),
                Err(_) => "unreadable".into(),
            }
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => "none".into(),
        Err(_) => "unreadable".into(),
    }
}

/// A free name beside `path` for the person's own version: `report (your version).txt`.
fn kept_name(path: &Path) -> PathBuf {
    let stem = path.file_stem().unwrap_or_default().to_string_lossy().into_owned();
    let ext = path.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    (1..)
        .map(|n| path.with_file_name(if n == 1 { format!("{stem} (your version){ext}") } else { format!("{stem} (your version {n}){ext}") }))
        .find(|p| p.symlink_metadata().is_err())
        .expect("a free name")
}

#[derive(serde::Serialize, serde::Deserialize)]
struct Manifest {
    call_id: String,
    entries: Vec<Entry>,
}

fn safe_name(call_id: &str) -> String {
    call_id.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '_' }).take(64).collect()
}

fn snapshots(profile: &Profile) -> Vec<PathBuf> {
    let mut all: Vec<PathBuf> = fs::read_dir(dir(profile)).into_iter().flatten().filter_map(Result::ok).map(|e| e.path()).filter(|p| p.is_dir()).collect();
    all.sort();
    all
}

fn manifest(snapshot: &Path) -> Option<Manifest> {
    serde_json::from_slice(&fs::read(snapshot.join("manifest.json")).ok()?).ok()
}

fn write_manifest(snapshot: &Path, manifest: &Manifest) -> io::Result<()> {
    crate::safe_file::write(&snapshot.join("manifest.json"), &serde_json::to_vec(manifest).map_err(io::Error::other)?)
}

/// The files the engine says it changed, from the result of an `edit` or a `write`.
fn changed_files(result: &Value) -> Vec<PathBuf> {
    let details = &result["details"];
    // Of a moved file `path` is where it went and `sourcePath` where it was.
    let each = details["perFileResults"].as_array().into_iter().flatten().flat_map(|r| [&r["path"], &r["sourcePath"]]);
    [&details["path"], &details["sourcePath"], &details["resolvedPath"]]
        .into_iter()
        .chain(each)
        .filter_map(Value::as_str)
        .map(Path::new)
        .filter(|p| p.is_absolute())
        .map(|p| p.canonicalize().or_else(|e| Ok::<_, io::Error>(p.parent().ok_or(e)?.canonicalize()?.join(p.file_name().unwrap_or_default()))).unwrap_or_else(|_| p.to_path_buf()))
        .collect()
}

/// The call has ended: notes what each of its files is now. Without this note Undo asks before it touches the file. `true`: it changed a file there is no
/// copy of, so the whole change has no Undo any more (one that puts back a part and says "done" would be a lie).
pub(crate) fn note_after(profile: &Profile, call_id: &str, result: &Value) -> bool {
    if let Some((folder, mut m)) = find(profile, call_id) {
        let changed = changed_files(result);
        if changed.iter().any(|p| !m.entries.iter().any(|e| e.path == *p)) {
            clear_scratch(&folder);
            return true;
        }
        for (i, entry) in m.entries.iter_mut().enumerate() {
            let now = fingerprint(&entry.path);
            entry.untouched = now == if entry.existed { fingerprint(&folder.join(format!("b{i}"))) } else { "none".into() };
            // What the engine does not name, somebody else changed meanwhile.
            entry.untouched |= !changed.is_empty() && !changed.contains(&entry.path);
            entry.after = Some(now);
        }
        // None of them is another file now: the change went elsewhere, or there was none. An Undo that says "done" would be a lie.
        if m.entries.iter().all(|e| e.untouched) {
            clear_scratch(&folder);
            return false;
        }
        // Without it Undo takes the person's later work for part of the change.
        crate::unwaited::or_log("note what the files are after a change", write_manifest(&folder, &m));
    }
    false
}

fn copyable(found: &fs::Metadata) -> bool {
    found.is_file() && found.len() <= MAX_COPY_BYTES
}

/// Whether Undo can be promised for one named file, which can be any of `places`: one of those that are there can be copied (a folder or a very large file
/// cannot), or none is there yet. Should the engine then take one that was not copied, the person is told (`note_after`).
pub(crate) fn can_copy(places: &[PathBuf]) -> bool {
    let mut there = places.iter().filter_map(|p| p.symlink_metadata().ok()).peekable();
    there.peek().is_none() || there.any(|m| copyable(&m))
}

/// Keeps a copy of each file as it is now, labelled with the call that is about to change them. One that cannot be copied is left out and does not cost the
/// others their copy.
pub(crate) fn snapshot(profile: &Profile, call_id: &str, resolved: &[PathBuf]) -> io::Result<()> {
    let root = dir(profile);
    fs::create_dir_all(&root)?;
    let mut at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    let mut folder = root.join(format!("{at:020}-{}", safe_name(call_id)));
    while folder.exists() {
        at += 1;
        folder = root.join(format!("{at:020}-{}", safe_name(call_id)));
    }
    fs::create_dir_all(&folder)?;
    let outcome = (|| {
        let mut entries: Vec<Entry> = Vec::new();
        let mut left_out = None;
        for path in resolved {
            let there = path.symlink_metadata().ok();
            if let Some(found) = &there {
                let copy = folder.join(format!("b{}", entries.len()));
                let copied = if copyable(found) { fs::copy(path, &copy) } else { Err(io::Error::other("a file cannot be copied")) };
                if let Err(e) = copied {
                    let _ = fs::remove_file(copy); // ignored: half a copy in our own folder, which goes with the step
                    left_out = Some(e);
                    continue;
                }
            }
            entries.push(Entry { path: path.clone(), existed: there.is_some(), after: None, untouched: false });
        }
        if let Some(e) = left_out.filter(|_| !entries.iter().any(|e| e.existed)) {
            return Err(e);
        }
        let manifest = Manifest { call_id: call_id.to_owned(), entries };
        write_manifest(&folder, &manifest)
    })();
    if outcome.is_err() {
        clear_scratch(&folder);
        return outcome;
    }
    let mut all = snapshots(profile);
    while all.len() > KEPT_FILE_CHANGES {
        clear_scratch(&all.remove(0));
    }
    Ok(())
}

fn find(profile: &Profile, call_id: &str) -> Option<(PathBuf, Manifest)> {
    snapshots(profile).into_iter().rev().find_map(|p| manifest(&p).filter(|m| m.call_id == call_id).map(|m| (p, m)))
}

/// Forgets the copy kept for a call that did not run.
pub(crate) fn forget(profile: &Profile, call_id: &str) {
    if let Some((folder, _)) = find(profile, call_id) {
        clear_scratch(&folder);
    }
}

impl Profile {
    /// Whether the file changes made by this call can still be taken back.
    pub fn can_undo_file_change(&self, call_id: &str) -> bool {
        find(self, call_id).is_some()
    }

    /// Puts every file the call changed back as it was (a file the call created is deleted). A file that is no longer what the call left is the person's
    /// own later work: without `sure` nothing is touched and the answer says so; with it that version is kept beside the file. `Err` says in plain words why not.
    pub fn undo_file_change(&self, call_id: &str, sure: bool) -> Result<Undone, String> {
        let Some((folder, m)) = find(self, call_id) else { return Ok(Undone::Nothing) };
        for later in snapshots(self).into_iter().filter(|p| *p > folder) {
            if let Some(next) = manifest(&later) {
                if next.entries.iter().filter(|e| !e.untouched).any(|e| m.entries.iter().any(|mine| !mine.untouched && mine.path == e.path)) {
                    return Err("A later change to the same file has to be undone first.".into());
                }
            }
        }
        let own: Vec<&Entry> = m.entries.iter().filter(|e| !e.untouched && e.path.symlink_metadata().is_ok() && e.after.as_ref() != Some(&fingerprint(&e.path))).collect();
        if !own.is_empty() && !sure {
            let what = own.iter().map(|e| file_name(&e.path.to_string_lossy())).collect::<Vec<_>>().join(", ");
            return Ok(Undone::ChangedSince { what });
        }
        let say = |e: io::Error| format!("Could not put the file back: {}", crate::redact::redact(&e.to_string()));
        let mut kept = Vec::new();
        for e in &own {
            let aside = kept_name(&e.path);
            fs::copy(&e.path, &aside).map_err(say)?;
            kept.push(file_name(&aside.to_string_lossy()));
        }
        for (i, e) in m.entries.iter().enumerate().rev().filter(|(_, e)| !e.untouched) {
            if e.existed {
                let temporary = e.path.with_extension("lios-undo.tmp");
                fs::copy(folder.join(format!("b{i}")), &temporary).map_err(say)?;
                fs::rename(&temporary, &e.path).map_err(say)?;
            } else if e.path.symlink_metadata().is_ok() {
                fs::remove_file(&e.path).map_err(say)?;
            }
        }
        clear_scratch(&folder);
        Ok(Undone::Done { kept })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_separate_added_changed_and_removed_lines() {
        assert_eq!(diff_counts("a\nb\nc\n", "a\nB\nc\n"), (0, 1, 0));
        assert_eq!(diff_counts("a\nb\n", "a\nb\nc\nd\n"), (2, 0, 0));
        assert_eq!(diff_counts("a\nb\nc\n", "a\n"), (0, 0, 2));
        assert_eq!(diff_counts("x\n", "x\n"), (0, 0, 0));
    }

    #[test]
    fn an_edit_is_counted_from_its_find_and_replace_rows() {
        // The model may write a zero-width mark inside a header; it is ignored.
        let input = "@@\u{200b}:open a.txt\n@@:find\none\ntwo\n@@:rep\nONE\n@@:find\nz\n@@:rep\n@@:find\nq\n@@:after\nnew1\nnew2\n";
        assert_eq!(edit_counts(input), vec![("a.txt".to_owned(), (2, 1, 2))]);
    }

    /// The AI writes, the person goes on in the same file, and then presses Undo.
    #[test]
    fn undo_never_throws_away_what_the_person_did_after_the_ai() {
        let root = std::env::temp_dir().join(format!("lios-undo-own-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let profile = Profile::create(&root.join("profile")).unwrap();
        let (old, new) = (root.join("plan.txt"), root.join("made.txt"));
        fs::write(&old, "before\n").unwrap();
        let resolved = [old.clone(), new.clone()];
        snapshot(&profile, "call", &resolved).unwrap();
        fs::write(&old, "by the AI\n").unwrap();
        fs::write(&new, "by the AI\n").unwrap();
        note_after(&profile, "call", &Value::Null);
        fs::write(&old, "by the AI\nand by me\n").unwrap();
        fs::write(&new, "all mine now\n").unwrap();
        assert_eq!(profile.undo_file_change("call", false), Ok(Undone::ChangedSince { what: "plan.txt, made.txt".into() }));
        assert_eq!(fs::read_to_string(&old).unwrap(), "by the AI\nand by me\n", "asked first, nothing touched");
        assert_eq!(fs::read_to_string(&new).unwrap(), "all mine now\n");
        assert_eq!(profile.undo_file_change("call", true), Ok(Undone::Done { kept: vec!["plan (your version).txt".into(), "made (your version).txt".into()] }));
        assert_eq!(fs::read_to_string(&old).unwrap(), "before\n");
        assert!(!new.exists());
        assert_eq!(fs::read_to_string(root.join("plan (your version).txt")).unwrap(), "by the AI\nand by me\n");
        assert_eq!(fs::read_to_string(root.join("made (your version).txt")).unwrap(), "all mine now\n");
        // Untouched since: no question.
        snapshot(&profile, "two", &[old.clone()]).unwrap();
        fs::write(&old, "again\n").unwrap();
        note_after(&profile, "two", &Value::Null);
        assert_eq!(profile.undo_file_change("two", false), Ok(Undone::Done { kept: vec![] }));
        assert_eq!(fs::read_to_string(&old).unwrap(), "before\n");
        let _ = fs::remove_dir_all(&root);
    }

    fn undo_world(name: &str) -> (PathBuf, Profile) {
        let root = std::env::temp_dir().join(format!("lios-undo-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let profile = Profile::create(&root.join("profile")).unwrap();
        (root.canonicalize().unwrap(), profile)
    }

    /// Several files of one name: one that cannot be copied does not cost the others their Undo, and when it was that one the person is told.
    #[test]
    fn w06_one_that_cannot_be_copied_leaves_the_others_their_undo() {
        let (root, profile) = undo_world("one-of-them");
        let (small, large) = (root.join("a/plan.txt"), root.join("b/plan.txt"));
        for file in [&small, &large] {
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, "before\n").unwrap();
        }
        fs::File::options().write(true).open(&large).unwrap().set_len(MAX_COPY_BYTES + 1).unwrap();
        fs::create_dir_all(root.join("c/plan.txt")).unwrap();
        let all = [large.clone(), root.join("c/plan.txt"), small.clone()];
        assert!(can_copy(&all));
        snapshot(&profile, "small", &all).unwrap();
        fs::write(&small, "by the AI\n").unwrap();
        assert!(!note_after(&profile, "small", &serde_json::json!({"details": {"path": small}})));
        assert_eq!(profile.undo_file_change("small", false), Ok(Undone::Done { kept: vec![] }));
        assert_eq!(fs::read_to_string(&small).unwrap(), "before\n");
        snapshot(&profile, "large", &all).unwrap();
        assert!(note_after(&profile, "large", &serde_json::json!({"details": {"path": large}})), "the person is told");
        assert!(!profile.can_undo_file_change("large"));
        // Alone it is no change with an Undo, and a place where nothing is yet does not make it one.
        assert!(!can_copy(&[large.clone(), root.join("plan.txt")]) && snapshot(&profile, "alone", &[large.clone(), root.join("plan.txt")]).is_err());
        let _ = fs::remove_dir_all(&root);
    }

    /// The engine names where a moved file went; where it was belongs to the change as well.
    #[test]
    fn a_moved_file_goes_back_whole() {
        let (root, profile) = undo_world("moved");
        let (from, to) = (root.join("from.txt"), root.join("to.txt"));
        fs::write(&from, "before\n").unwrap();
        snapshot(&profile, "move", &[from.clone(), to.clone()]).unwrap();
        fs::rename(&from, &to).unwrap();
        assert!(!note_after(&profile, "move", &serde_json::json!({"details": {"path": to, "move": to, "sourcePath": from}})));
        assert_eq!(profile.undo_file_change("move", false), Ok(Undone::Done { kept: vec![] }));
        assert_eq!((fs::read_to_string(&from).ok().as_deref(), to.exists()), (Some("before\n"), false));
        let _ = fs::remove_dir_all(&root);
    }
}
