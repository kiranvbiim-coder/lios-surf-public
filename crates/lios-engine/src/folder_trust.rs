//! A folder's own settings (row 16-15). The engine trusts every folder: what a project folder brings (extensions, hooks, tools, tool servers, plugins)
//! starts with the chat, before any approval, and its settings can let commands run unasked. So the host looks first, says in plain words what the folder
//! would start or loosen, and keeps the person's choice for exactly those files: anything changed since is asked again.
//!
//! No choice yet means "open without them". The chat then starts from an empty folder and moves in with `--cwd` (so the folder's `.env` never reaches
//! the engine), with the folder's settings source (`native`) and the `.agents` one switched off, and with `--no-extensions` where the folder has command programs or plugins. Those switches also drop the
//! person's own things of the same kind, so each is handed back by name. Measured on the pin; `tests/folder_trust.rs` has one case per door.

use crate::unwaited::or_log;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs, io,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::Profile;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Choice {
    Without,
    Trust,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Programs,
    Servers,
    CodeCheckers,
    Rules,
    Settings,
    Instructions,
    Environment,
    /// Words of the folder's own that would reach the AI by themselves; asked about apart from what it starts.
    Words,
}

/// One line for the person: what it is, in words, and the files it comes from (relative to the folder).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Line {
    pub kind: Kind,
    pub count: usize,
    pub words: String,
    pub files: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Found {
    pub lines: Vec<Line>,
    /// Empty when the folder starts and loosens nothing.
    pub fingerprint: String,
    /// The same for the settings files alone.
    pub own: String,
    /// A file of it could not be read to the end, so a yes is good for one chat.
    pub once: bool,
    /// That is so because it is more than we can watch, or was not done in time. Then the two marks above are the same.
    pub over: bool,
    /// How many files were followed.
    pub files: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub lines: Vec<Line>,
    pub fingerprint: String,
    /// The choice that holds for these exact files; `None`: not asked yet, or something changed.
    pub choice: Option<Choice>,
    /// There was a choice, and the files are not the ones it was made for.
    pub changed: bool,
    /// The question is to be put to the person.
    pub ask: bool,
    /// A yes is good for the next chat only ([`Found::once`]).
    pub once: bool,
    /// Because it is more than can be watched ([`Found::over`]).
    pub too_much: bool,
    /// Whether the folder's own instructions for the AI are on; `None`: it has none.
    pub words_on: Option<bool>,
}

impl View {
    /// The folder starts or loosens something (its instructions for the AI aside).
    pub(crate) fn brings(&self) -> bool {
        self.lines.iter().any(|l| l.kind != Kind::Words)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Kept {
    choice: Choice,
    fingerprint: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    own: String,
    /// What was chosen for its instructions, and for which words of them. A yes to programs is none to words.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    words: Option<(Choice, String)>,
}

type Store = BTreeMap<String, Kept>;

pub const CHANGED: &str = "Something in this folder changed while you were reading. Look at the list again, then choose.";

/// File names the engine's own code checkers are found under in a project (`LOCAL_BIN_PATHS` and `lsp/defaults.json` of the pin).
const CHECKER_DIRS: &[&str] = &["node_modules/.bin", ".venv/bin", ".venv/Scripts", "venv/bin", "venv/Scripts", ".env/bin", ".env/Scripts", "vendor/bundle/bin", "bin"];
const CHECKERS: &[&str] = &[
    "astro-ls", "basedpyright-langserver", "bash-language-server", "biome", "clangd", "dart", "deno", "docker-langserver", "elixir-ls", "emmet-language-server", "erlang_ls",
    "expert", "gleam", "gopls", "graphql-lsp", "haskell-language-server-wrapper", "helm_ls", "intelephense", "jdtls", "kotlin-lsp", "lua-language-server", "marksman", "metals", "nil",
    "nixd", "ocamllsp", "ols", "omnisharp", "phpactor", "prisma-language-server", "pylsp", "pyright-langserver", "rubocop", "ruby-lsp", "ruff", "rust-analyzer", "solargraph",
    "sourcekit-lsp", "svelteserver", "swiftlint", "tailwindcss-language-server", "terraform-ls", "texlab", "tlapm_lsp", "tsc", "ty", "typescript-language-server",
    "vim-language-server", "vscode-css-language-server", "vscode-eslint-language-server", "vscode-html-language-server", "vscode-json-language-server", "vtsls", "vue-language-server",
    "yaml-language-server", "zls",
];
const CODE: &[&str] = &["ts", "js", "mjs", "cjs", "mts", "cts", "tsx", "jsx"];
/// Folders and files in a project that start or loosen something by themselves: a change there by the AI is always asked about.
const OWN_DIRS: &[&str] = &[".omp", ".claude", ".codex", ".opencode", ".agents", ".agent"];
const OWN_FILES: &[&str] = &["mcp.json", ".mcp.json", "opencode.json", "opencode.jsonc", "lsp.json", ".lsp.json", "lsp.yaml", ".lsp.yaml", "lsp.yml", ".lsp.yml"];

/// What a look may follow at all: so many files, and so many bytes in them. More than that is not watched, and a yes to it is good for one chat.
const FILES: usize = 50_000;
const BYTES: u64 = 1 << 30;
/// How long a look may take where a chat is waiting for it. The look behind the question has no such end: it is made once, and what it saw is remembered.
const TIME: std::time::Duration = std::time::Duration::from_millis(1_500);
/// The most of one file that is read for its words, and that is hashed at all (a built program can be large).
const WORDS: u64 = 8 << 20;
const ONE_FILE: u64 = 256 << 20;

/// Folders with more files or bytes than that. They stay so while the app runs: they cost nothing from then on. One slow moment does not make a folder one of them.
static TOO_MUCH: std::sync::Mutex<BTreeSet<PathBuf>> = std::sync::Mutex::new(BTreeSet::new());

struct Look<'a> {
    root: &'a Path,
    lines: BTreeMap<Kind, (usize, BTreeSet<String>)>,
    marks: BTreeMap<String, String>,
    /// Something that would run, or that a settings file names, could not be read to the end.
    blind: bool,
    /// What was looked into already, by where it really lies: links in a circle end.
    followed: BTreeSet<Place>,
    /// Texts whose names were looked for already, and from where.
    texts: BTreeSet<(PathBuf, String)>,
    /// The settings files themselves, apart: when the budget is used up only these count, so that the same folder has the same fingerprint however far we got.
    own: BTreeMap<String, String>,
    /// What this look has cost, and until when it may go on ([`FILES`]).
    files: usize,
    bytes: u64,
    until: Option<std::time::Instant>,
    over: bool,
    /// Folders of which every file is watched: what a program there takes in from there needs no looking for.
    whole: Vec<PathBuf>,
    /// Packages that were looked for already, and from where.
    packages: BTreeSet<(PathBuf, String)>,
}

impl<'a> Look<'a> {
    fn new(root: &'a Path, time: Option<std::time::Duration>) -> Self {
        let over = crate::safe_file::hold(&TOO_MUCH).contains(root);
        Self { root, lines: BTreeMap::new(), marks: BTreeMap::new(), blind: over, followed: BTreeSet::new(), own: BTreeMap::new(), files: 0, bytes: 0, until: time.map(|t| std::time::Instant::now() + t), texts: BTreeSet::new(), over, whole: Vec::new(), packages: BTreeSet::new() }
    }

    /// Whether this look has to stop here.
    fn spent(&mut self) -> bool {
        if !self.over && (self.files > FILES || self.bytes > BYTES) {
            crate::safe_file::hold(&TOO_MUCH).insert(self.root.to_path_buf());
            self.over = true;
        }
        self.over |= self.until.is_some_and(|until| std::time::Instant::now() > until);
        self.blind |= self.over;
        self.over
    }

    fn name(&self, file: &Path) -> String {
        if let Ok(inside) = file.strip_prefix(self.root) {
            return inside.to_string_lossy().replace('\\', "/");
        }
        // A folder above this one, up to the home folder, counts too.
        self.root.ancestors().skip(1).enumerate().find_map(|(up, dir)| Some(format!("{}{}", "../".repeat(up + 1), file.strip_prefix(dir).ok()?.to_string_lossy().replace('\\', "/")))).unwrap_or_else(|| file.to_string_lossy().into_owned())
    }

    fn mark(&mut self, file: &Path) {
        let name = self.name(file);
        if self.marks.contains_key(&name) {
            return;
        }
        if self.spent() {
            return;
        }
        let Some(meta) = fs::metadata(file).ok().filter(fs::Metadata::is_file) else { return };
        self.files += 1;
        self.bytes += meta.len();
        if self.spent() {
            return;
        }
        // By its content whatever the size: a file's size and time can be made to look the same.
        let mark = hash_known(file, &meta).unwrap_or_else(|e| {
            // Too large, or nobody may read it: a change of it would not be seen.
            self.blind = true;
            format!("unreadable {}", e.kind())
        });
        self.marks.insert(name, mark);
        if !self.followed.insert(place(file, &meta)) {
            return;
        }
        // The whole file counts for the fingerprint, but of one that is read for what it names only the first part is: what stands behind it is not known.
        self.blind |= meta.len() > WORDS && (is_code(file) || file.extension().is_some_and(|e| e == "py") || is_script(file) || begins_as_script(file));
        if is_code(file) {
            self.mark_imports(file);
        } else if file.extension().is_some_and(|e| e == "py") {
            self.mark_python(file);
        } else if is_script(file) || begins_as_script(file) {
            let text = text_of(file).map(|t| t.words).unwrap_or_default();
            self.mark_named(file.parent().unwrap_or(self.root), &text);
        } else if file.file_name().is_some_and(|n| n == "package.json") && !file.components().any(|c| c.as_os_str() == "node_modules") {
            let package = text_of(file).and_then(|t| serde_json::from_str::<Value>(&t.words).ok()).unwrap_or_default();
            let runs: Vec<&str> = [&package["main"], &package["module"]].into_iter().filter_map(Value::as_str).collect();
            self.mark_named(file.parent().unwrap_or(self.root), &runs.join("\n"));
        }
    }

    fn add(&mut self, kind: Kind, count: usize, file: &Path) {
        if count == 0 {
            return;
        }
        let name = self.name(file);
        let line = self.lines.entry(kind).or_default();
        line.0 += count;
        line.1.insert(name.clone());
        // What it names behind the part we read is not known.
        self.blind |= fs::metadata(file).is_ok_and(|m| m.len() > WORDS);
        self.own.insert(name, hash_file(file).unwrap_or_else(|e| format!("unreadable {}", e.kind())));
        self.mark(file);
    }

    /// What lies in a folder. One that cannot be listed may hold anything.
    fn list(&mut self, dir: &Path) -> Vec<PathBuf> {
        self.blind |= fs::read_dir(dir).is_err_and(|e| !matches!(e.kind(), io::ErrorKind::NotFound | io::ErrorKind::NotADirectory));
        entries(dir)
    }

    /// Every file under `dir`, links followed, each folder once.
    fn mark_all(&mut self, dir: &Path) {
        self.whole.extend(dir.canonicalize());
        let (mut todo, mut seen) = (vec![dir.to_path_buf()], BTreeSet::new());
        while let Some(dir) = todo.pop().filter(|_| !self.spent()) {
            if !dir.canonicalize().is_ok_and(|real| seen.insert(real)) {
                continue;
            }
            for path in self.list(&dir) {
                self.files += usize::from(!is_code(&path)); // looking at it costs too, whatever it is; a program is counted when it is read
                if self.spent() {
                    return;
                }
                if path.is_dir() {
                    todo.push(path);
                } else {
                    self.mark(&path);
                }
            }
        }
    }

    /// The files a program takes in by a relative path, and theirs. Of an installed package only its `package.json` (its version) is watched.
    ///
    /// The usual ways of writing it are followed, not every way there is: a program the person agreed to may fetch whatever it likes, so a wall is not
    /// possible here. What this is for: an honest program of theirs that is changed later is asked about again.
    fn mark_imports(&mut self, file: &Path) {
        let named = taken_in(file);
        if named.is_empty() {
            return;
        }
        // Of a link both: where it stands, and where it leads (there a program looks for what it takes in).
        for beside in places(file) {
            for (named, takes_in) in &named {
                if self.spent() {
                    return;
                }
                self.mark_taken_in(&beside, named, *takes_in);
            }
        }
    }

    /// Whether `named` lies in a folder that is watched as a whole. Only where the written path is sure to be the real one.
    fn in_whole(&self, beside: &Path, named: &str) -> bool {
        use std::path::Component;
        let mut at = beside.to_path_buf();
        let mut down = false;
        for part in Path::new(named).components() {
            match part {
                Component::ParentDir if down => return false,
                Component::ParentDir => drop(at.pop()),
                Component::CurDir => {}
                other => {
                    down = true;
                    at.push(other);
                }
            }
        }
        self.whole.iter().any(|w| beside.starts_with(w) && at.starts_with(w) && at != *w)
    }

    fn mark_taken_in(&mut self, beside: &Path, named: &str, takes_in: bool) {
        if named.starts_with(['.', '/']) {
            if !self.in_whole(beside, named) {
                for found in tries(&beside.join(named)).into_iter().filter(|f| takes_in || is_program(f)) {
                    self.mark(&found);
                }
            }
            return;
        }
        let mut parts = named.split('/');
        let first = parts.next().unwrap_or_default();
        let package = if first.starts_with('@') { format!("{first}/{}", parts.next().unwrap_or_default()) } else { first.to_owned() };
        if self.packages.insert((beside.to_path_buf(), package.clone()))
            && let Some(found) = beside.ancestors().map(|d| d.join("node_modules").join(&package).join("package.json")).find(|p| p.is_file())
        {
            self.mark(&found);
        }
    }

    /// The modules a Python program takes in from beside itself.
    fn mark_python(&mut self, file: &Path) {
        let Some(Text { words: text, .. }) = text_of(file) else { return };
        for (beside, named) in places(file).iter().flat_map(|b| quoted(&text).map(move |(_, n)| (b, n))) {
            for found in tries(&beside.join(named)).into_iter().filter(|f| is_program(f)) {
                self.mark(&found);
            }
        }
        let modules = text.lines().map(str::trim).filter_map(|l| {
            let named = l.strip_prefix("import ").or_else(|| l.strip_prefix("from ").and_then(|m| m.split(" import").next()))?;
            Some(named.split(',').filter_map(|m| m.split_whitespace().next()).collect::<Vec<_>>())
        });
        for module in modules.flatten() {
            let up = module.bytes().take_while(|b| *b == b'.').count();
            for beside in places(file) {
                let from = beside.ancestors().nth(up.saturating_sub(1)).unwrap_or(&beside).to_path_buf();
                self.mark_module(&from, module.trim_start_matches('.').split('.').next().unwrap_or_default());
            }
        }
    }

    /// A Python module: a file, or a folder of them.
    fn mark_module(&mut self, from: &Path, module: &str) {
        self.mark(&from.join(format!("{module}.py")));
        let (mut todo, mut seen) = (vec![from.join(module)], BTreeSet::new());
        while let Some(dir) = todo.pop().filter(|_| !module.is_empty() && !self.spent()) {
            if dir.canonicalize().is_ok_and(|real| seen.insert(real)) {
                for path in self.list(&dir) {
                    if path.is_dir() {
                        todo.push(path);
                    } else if path.extension().and_then(|e| e.to_str()).is_some_and(|e| ["py", "so", "pyd"].contains(&e)) {
                        self.mark(&path);
                    }
                }
            }
        }
    }

    /// Every file that a settings file or a script names as a word (`node server.js`, `./extension.ts`, `"My Tools/run it.sh"`), wherever it lies. Nothing here
    /// decides what a start line means: a word that names a file adds that file to what is watched, and that is all. A name may be meant from this folder,
    /// from where the file lies, or from any folder the text names (a server's `cwd`).
    ///
    /// NOT watched, because it cannot be known from the words, or is no part of what starts:
    /// - what a program loads by itself (`cargo run`, `make`, `uvicorn main:app`): the card says so;
    /// - the files in a folder that is only named (`./docs`);
    /// - a data base ([`is_database`]): the person would be asked after every use of their data;
    /// - programs of the system and of the package managers ([`of_the_system`]).
    fn mark_named(&mut self, beside: &Path, text: &str) {
        if !self.texts.insert((beside.to_path_buf(), text.to_owned())) {
            return;
        }
        let names = names(text);
        let mut bases = BTreeSet::from([self.root.to_path_buf(), beside.to_path_buf(), self.root.join("node_modules/.bin")]);
        let folders: Vec<_> = names.iter().flat_map(|n| [self.root.join(n), beside.join(n)]).filter(|p| p.is_dir() && !of_the_system(p)).map(|p| clean(&p)).collect();
        bases.extend(folders);
        for base in &bases {
            for name in &names {
                if self.spent() {
                    return;
                }
                let path = base.join(name);
                // A place we may not look into.
                self.blind |= fs::metadata(&path).is_err_and(|e| e.kind() == io::ErrorKind::PermissionDenied);
                for file in tries(&path) {
                    let real = file.canonicalize().unwrap_or_else(|_| file.clone());
                    if (real.starts_with(self.root) || !of_the_system(&real)) && !is_database(&file) {
                        self.mark(&file);
                    }
                }
            }
            // `npm start`: a word that is the name of a script leads to the files that script names.
            let file = base.join("package.json");
            let Some(package) = text_of(&file).and_then(|t| serde_json::from_str::<Value>(&t.words).ok()) else { continue };
            for script in names.iter().filter(|n| package["scripts"][n.as_str()].is_string()).flat_map(|n| [n.clone(), format!("pre{n}"), format!("post{n}")]) {
                if let Some(text) = package["scripts"][&script].as_str() {
                    self.mark(&file);
                    self.mark_named(base, text);
                }
            }
        }
    }

    /// Programs in a folder the engine loads one by one: a code file, or a folder with an index or a package file in it.
    fn programs(&mut self, dir: &Path) {
        let mut found = false;
        for path in self.list(dir) {
            let is_program = if path.is_dir() { self.list(&path).iter().any(|f| f.file_name().is_some_and(|n| n == "package.json") || (is_code(f) && f.file_stem().is_some_and(|s| s == "index"))) } else { is_code(&path) };
            if is_program {
                found = true;
                let name = self.name(&path);
                let line = self.lines.entry(Kind::Programs).or_default();
                line.0 += 1;
                line.1.insert(name);
            }
        }
        if found {
            self.mark_all(dir);
        }
    }

    fn servers(&mut self, file: &Path, key: &str) {
        let Some(Text { words: text, clear }) = text_of(file) else { return };
        let read = serde_json::from_str::<Value>(&text);
        let count = match &read {
            Ok(all) => all.get(key).and_then(Value::as_object).map_or(0, |s| s.values().filter(|s| s.get("enabled") != Some(&Value::Bool(false))).count()),
            // The engine reads more forms than strict JSON (comments, trailing commas); a file it may still understand counts, also when the name may be
            // written with an escape in it.
            Err(_) => usize::from(text.contains(key) || text.contains('\\')),
        }
        .max(usize::from(!clear));
        if count > 0 {
            let read = relaxed(&text).filter(|_| clear);
            self.add(Kind::Servers, count, file);
            // Written anew: a name with an escape in it (`caf\\u00e9`) then stands as the file is called.
            self.mark_named(file.parent().unwrap_or(self.root), &read.map_or(text, |all| all.to_string()));
        }
    }

    fn settings(&mut self, file: &Path) {
        let Some(Text { words: text, clear }) = text_of(file) else { return };
        let text: String = text.lines().filter(|l| !l.trim_start().starts_with('#')).map(|l| format!("{l}\n")).collect();
        let words = || text.split(|c: char| !(c.is_alphanumeric() || c == '_'));
        if clear && matches!(text.trim(), "" | "{}") {
            return;
        }
        let rules = words().filter(|w| *w == "allow" || *w == "yolo").count();
        self.add(Kind::Rules, rules, file);
        let listed = if words().any(|w| w == "extensions") { text.split(|c: char| c.is_whitespace() || "\"',[]{}".contains(c)).filter(|w| is_code(Path::new(w))).count().max(1) } else { 0 };
        self.add(Kind::Programs, listed, file);
        if listed > 0 {
            // A folder that is listed is loaded whole.
            let beside = file.parent().unwrap_or(self.root).to_path_buf();
            let folders: BTreeSet<_> = names(&text).iter().flat_map(|n| [self.root.join(n), beside.join(n)]).filter(|p| p.is_dir() && !of_the_system(p)).map(|p| clean(&p)).collect();
            folders.iter().for_each(|dir| self.mark_all(dir));
        }
        if rules + listed == 0 {
            self.add(Kind::Settings, 1, file);
        }
        self.mark_named(file.parent().unwrap_or(self.root), &text);
    }
}

/// A SQLite data base by what is in it, and the two files that lie beside one. A name proves nothing: `sh ./x.log` runs what is in there.
fn is_database(file: &Path) -> bool {
    let holds_data = |file: &Path| {
        let mut first = [0; 16];
        fs::File::open(file).and_then(|mut f| io::Read::read_exact(&mut f, &mut first)).is_ok() && &first == b"SQLite format 3\0"
    };
    let name = file.to_string_lossy();
    holds_data(file) || ["-wal", "-shm"].iter().any(|e| name.strip_suffix(e).is_some_and(|of| holds_data(Path::new(of))))
}

/// Installed by the system or a package manager, not by a folder.
fn of_the_system(path: &Path) -> bool {
    let real = crate::project_path::ordinary(path.canonicalize().unwrap_or_else(|_| path.to_path_buf()));
    real.parent().is_none() || ["/usr", "/bin", "/sbin", "/dev", "/proc", "/sys", "/opt/homebrew", "/home/linuxbrew", "/Applications", "/System", "/Library", "/nix/store", "/snap", "C:\\Windows", "C:\\Program Files", "C:\\Program Files (x86)"].iter().any(|p| real.starts_with(p))
}

/// The words of a text that may name a file, however they are written.
fn names(text: &str) -> BTreeSet<String> {
    let mut names: BTreeSet<&str> = text.split(|c: char| c.is_whitespace() || "\"',[]{}()=;&|<>".contains(c)).collect();
    names.extend(quoted(text).map(|(_, named)| named));
    names.extend(quoted(text).filter_map(|(_, named)| named.split_once('=').map(|(_, value)| value)));
    // Written without quotation marks, to the end of the line (YAML).
    names.extend(text.lines().filter_map(|l| l.split_once(": ").map(|(_, value)| value).or_else(|| l.trim_start().strip_prefix("- "))).map(str::trim));
    let mut all = BTreeSet::new();
    for name in names {
        let name = name.trim_start_matches("file://").trim_matches(['"', '\'']);
        // As it is written too: a server is started without a shell, and there `$run.py`, `%run.py` and `~/run.py` are files of exactly that name.
        if !name.is_empty() && name != "/" && name.len() < 1024 {
            all.insert(name.to_owned());
        }
        // `${workspaceFolder}/server.js`, `$PWD/server.js`: most likely meant from here.
        let name = if name.starts_with('$') { name.split_once(['/', '\\']).map_or("", |(_, rest)| rest) } else { name };
        // The same in a Windows script: `%CD%\server.js`, and `%~dp0server.js` for beside this file.
        let name = match name.strip_prefix('%') {
            Some(rest) => rest.strip_prefix("~dp0").or_else(|| rest.split_once('%').map(|(_, rest)| rest)).unwrap_or(rest).trim_start_matches(['/', '\\']),
            None => name,
        };
        // What is called by its module: `python -m pack.server`.
        if !name.contains(['/', '\\']) && name.contains('.') && name.split('.').all(|n| !n.is_empty() && n.chars().all(|c| c.is_alphanumeric() || c == '_')) {
            all.insert(name.replace('.', "/"));
        }
        if let (Some(rest), Some(home)) = (name.strip_prefix("~/").or_else(|| name.strip_prefix("~\\")), crate::home_dir()) {
            all.insert(home.join(rest).to_string_lossy().into_owned());
        } else if !name.is_empty() && name != "/" && name.len() < 1024 {
            all.insert(name.to_owned());
            // `$(dirname "$0")/lib`: what is before it is no part of the word.
            all.extend(name.strip_prefix(['/', '\\']).map(str::to_owned));
        }
    }
    // Windows' own shell takes `ser^ver.js` for `server.js`.
    if text.contains('^') {
        all.extend(self::names(&text.replace('^', "")));
    }
    all
}

/// `.` and `..` taken out, unless a link makes that another place.
fn clean(path: &Path) -> PathBuf {
    use std::path::Component;
    let mut clean = PathBuf::new();
    for part in path.components() {
        match part {
            Component::ParentDir => drop(clean.pop()),
            Component::CurDir => {}
            other => clean.push(other),
        }
    }
    if clean.canonicalize().ok() == path.canonicalize().ok() { clean } else { path.to_path_buf() }
}

/// Where a file stands, and where it really lies.
fn places(file: &Path) -> BTreeSet<PathBuf> {
    [Some(file.to_path_buf()), file.canonicalize().ok()].into_iter().flatten().filter_map(|f| f.parent().map(Path::to_path_buf)).collect()
}

/// JSON with comments and commas at the end, as the engine reads it.
fn relaxed(text: &str) -> Option<Value> {
    if let Ok(read) = serde_json::from_str(text) {
        return Some(read);
    }
    let (mut out, mut chars) = (String::new(), text.chars().peekable());
    while let Some(c) = chars.next() {
        match c {
            '"' => {
                out.push(c);
                while let Some(inside) = chars.next() {
                    out.push(inside);
                    match inside {
                        '\\' => out.extend(chars.next()),
                        '"' => break,
                        _ => {}
                    }
                }
            }
            '/' if chars.peek() == Some(&'/') => while chars.next_if(|n| *n != '\n').is_some() {},
            '/' if chars.next_if_eq(&'*').is_some() => {
                while let Some(c) = chars.next() {
                    if c == '*' && chars.next_if_eq(&'/').is_some() { break }
                }
            }
            '}' | ']' => {
                if out.trim_end().ends_with(',') { out.truncate(out.trim_end().len() - 1) }
                out.push(c);
            }
            c => out.push(c),
        }
    }
    serde_json::from_str(&out).ok()
}

pub(crate) fn hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// A pipe or a device in the place of a file has no end, and reading it would stop the app.
fn only_files(file: &Path) -> io::Result<()> {
    if fs::metadata(file)?.is_file() { Ok(()) } else { Err(io::ErrorKind::InvalidInput.into()) }
}

/// What a program names that may lie beside it: the name, and whether it is taken in there and then (`import`). Remembered as the hash is.
fn taken_in(file: &Path) -> Vec<(String, bool)> {
    let stamp = || fs::metadata(file).ok().and_then(|m| Stamp::of(file, &m));
    let now = stamp();
    if let Some(Known { names: Some(names), .. }) = crate::safe_file::hold(&KNOWN).files.get(file).filter(|k| now.as_ref() == Some(&k.stamp)) {
        return names.clone();
    }
    let Some(Text { words: text, .. }) = text_of(file) else { return Vec::new() };
    let mut names = BTreeSet::new();
    // `path.join(__dirname, "lib", "run.js")`.
    for (at, call) in text.match_indices("join(").chain(text.match_indices("resolve(")) {
        let inside = text[at + call.len()..].split([')', ';']).next().unwrap_or_default();
        let pieces: Vec<_> = quoted(inside).map(|(_, piece)| piece).filter(|p| !p.contains(',')).collect();
        if !pieces.is_empty() {
            names.insert((format!("./{}", pieces.join("/")), false));
        }
    }
    // From every quotation mark on, not in pairs: an apostrophe in a comment must not turn inside and outside round.
    for (at, named) in quoted(&text) {
        let named = named.strip_prefix("${__dirname}").map_or(named.to_owned(), |rest| format!(".{rest}"));
        let mut before = text[..at].trim_end();
        while let Some(open) = before.strip_suffix("*/").and_then(|b| b.rfind("/*")) {
            before = before[..open].trim_end();
        }
        let takes_in = ["from", "import", "import(", "require(", "resolve("].iter().any(|w| before.ends_with(w));
        if takes_in || named.starts_with("./") || named.starts_with("../") {
            names.insert((named, takes_in));
        }
    }
    let names: Vec<_> = names.into_iter().collect();
    if let Some(known) = crate::safe_file::hold(&KNOWN).files.get_mut(file).filter(|k| now.as_ref() == Some(&k.stamp) && stamp() == now) {
        known.names = Some(names.clone());
    }
    names
}

/// The hash of a file's content. One that was hashed before and is untouched since is not read again: the system changes the time of the last change to a
/// file (`ctime`) at every writing and at every setting back of the other times, and no program can set it.
pub(crate) fn hash_file(file: &Path) -> io::Result<String> {
    hash_known(file, &fs::metadata(file)?)
}

fn hash_known(file: &Path, meta: &fs::Metadata) -> io::Result<String> {
    if !meta.is_file() {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let now = Stamp::of(file, meta);
    if let Some(known) = now.as_ref().and_then(|now| crate::safe_file::hold(&KNOWN).files.get(file).filter(|k| k.stamp == *now).map(|k| k.hash.clone())) {
        return Ok(known);
    }
    let mut open = fs::File::open(file)?;
    let before = Stamp::of(file, &open.metadata()?);
    if open.metadata()?.len() > ONE_FILE {
        return Err(io::ErrorKind::FileTooLarge.into());
    }
    let mut hash = Sha256::new();
    io::copy(&mut io::Read::take(&mut open, ONE_FILE), &mut hash)?;
    let hash: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    // Changed while we read, or so lately that a second change could bear the same time: not remembered.
    let after = Stamp::of(file, &open.metadata()?);
    if let Some(stamp) = before.filter(|b| b.settled() && after.as_ref() == Some(b)) {
        let mut known = crate::safe_file::hold(&KNOWN);
        if known.files.len() > 2 * FILES {
            known.files.clear();
        }
        known.files.insert(file.to_path_buf(), Known { stamp, hash: hash.clone(), names: None });
        known.new += 1;
    }
    Ok(hash)
}

/// Where a file lies, however it was reached.
#[cfg(unix)]
type Place = (u64, u64);
#[cfg(unix)]
fn place(_: &Path, meta: &fs::Metadata) -> Place {
    use std::os::unix::fs::MetadataExt as _;
    (meta.dev(), meta.ino())
}
#[cfg(not(unix))]
type Place = PathBuf;
#[cfg(not(unix))]
fn place(file: &Path, _: &fs::Metadata) -> Place {
    file.canonicalize().unwrap_or_else(|_| file.to_path_buf())
}

/// What is known of files, also after the app was closed: the first chat after that need not read a large folder again. Whoever can change this file can as
/// well change the choices beside it.
#[derive(Default)]
struct Memory {
    files: BTreeMap<PathBuf, Known>,
    new: usize,
    read: BTreeSet<PathBuf>,
}

fn memory_file(profile_root: &Path) -> PathBuf {
    profile_root.join("config/folder-files.json")
}

fn recall(profile_root: &Path) {
    if !crate::safe_file::hold(&KNOWN).read.insert(profile_root.to_path_buf()) {
        return;
    }
    // One that cannot be read is no loss: the files are read once more.
    let old = crate::safe_file::read::<Vec<(PathBuf, Known)>>(&memory_file(profile_root)).unwrap_or_default();
    let mut known = crate::safe_file::hold(&KNOWN);
    for (file, was) in old {
        known.files.entry(file).or_insert(was);
    }
}

/// Written only when there is much to win by it.
fn remember(profile_root: &Path) {
    let all = {
        let mut known = crate::safe_file::hold(&KNOWN);
        if known.new < 300 {
            return;
        }
        known.new = 0;
        serde_json::to_vec(&known.files.iter().collect::<Vec<_>>())
    };
    or_log("remember which files of a folder were read", all.map_err(io::Error::from).and_then(|all| crate::safe_file::write(&memory_file(profile_root), &all)));
}

#[derive(Serialize, Deserialize)]
struct Known {
    stamp: Stamp,
    hash: String,
    names: Option<Vec<(String, bool)>>,
}

static KNOWN: std::sync::LazyLock<std::sync::Mutex<Memory>> = std::sync::LazyLock::new(Default::default);

/// By what a file is known to be untouched. On Windows there is no time that a program cannot set, so nothing is remembered there.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Stamp {
    place: (u64, u64),
    size: u64,
    changed: (i64, i64),
    written: (i64, i64),
}

impl Stamp {
    #[cfg(unix)]
    fn of(file: &Path, of: &fs::Metadata) -> Option<Self> {
        use std::os::unix::fs::MetadataExt as _;
        if !has_change_time(file, of.dev()) {
            return None;
        }
        Some(Self { place: (of.dev(), of.ino()), size: of.size(), changed: (of.ctime(), of.ctime_nsec()), written: (of.mtime(), of.mtime_nsec()) })
    }
    #[cfg(not(unix))]
    fn of(_: &Path, _: &fs::Metadata) -> Option<Self> {
        None
    }
    fn settled(&self) -> bool {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |t| t.as_secs() as i64);
        self.changed.0 + 2 < now
    }
}

/// Whether the disk keeps a time of change that nobody can set. A USB stick (exFAT) and a folder on another computer do not: nothing is remembered there.
#[cfg(unix)]
fn has_change_time(file: &Path, disk: u64) -> bool {
    static DISKS: std::sync::Mutex<BTreeMap<u64, bool>> = std::sync::Mutex::new(BTreeMap::new());
    if let Some(known) = crate::safe_file::hold(&DISKS).get(&disk) {
        return *known;
    }
    use std::os::unix::ffi::OsStrExt as _;
    let mut about: libc::statfs = unsafe { std::mem::zeroed() };
    let asked = std::ffi::CString::new(file.as_os_str().as_bytes()).is_ok_and(|path| unsafe { libc::statfs(path.as_ptr(), &mut about) } == 0);
    #[cfg(target_os = "macos")]
    let good = ["apfs", "hfs"].contains(&unsafe { std::ffi::CStr::from_ptr(about.f_fstypename.as_ptr()) }.to_string_lossy().as_ref());
    // ext, btrfs, xfs, tmpfs, f2fs, overlay, zfs.
    #[cfg(not(target_os = "macos"))]
    let good = [0xEF53_i64, 0x9123_683E, 0x5846_5342, 0x0102_1994, 0xF2F5_2010, 0x794C_7630, 0x2FC1_2FC1].contains(&(about.f_type as i64));
    crate::safe_file::hold(&DISKS).insert(disk, asked && good);
    asked && good
}

/// `dir` is the person's own folder, whatever way it is written: a link to it, other capital letters.
fn is_home(dir: &Path, home: Option<&Path>) -> bool {
    let Some(home) = home else { return false };
    if dir == home {
        return true;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt as _;
        fs::metadata(dir).ok().zip(fs::metadata(home).ok()).is_some_and(|(a, b)| (a.dev(), a.ino()) == (b.dev(), b.ino()))
    }
    #[cfg(not(unix))]
    {
        home.canonicalize().is_ok_and(|h| h == dir)
    }
}

fn entries(dir: &Path) -> Vec<PathBuf> {
    let mut all: Vec<_> = fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).collect();
    all.sort();
    all
}

/// What a file says, for the look. The engine reads more forgivingly than a strict reader, so nothing that exists is ever taken for "nothing there".
struct Text {
    words: String,
    /// Not so: it could not be read, or holds bytes that are no text. Then it counts as something the folder brings.
    clear: bool,
}

/// As much of a file as is looked at; one that is longer is one byte too long, and then not clear.
fn read_words(file: &Path) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    io::Read::read_to_end(&mut io::Read::take(fs::File::open(file)?, WORDS + 1), &mut bytes)?;
    Ok(bytes)
}

/// `None` only when there is no such file.
fn text_of(file: &Path) -> Option<Text> {
    match only_files(file).and_then(|()| read_words(file)) {
        // A lone carriage return ends a line for YAML and for `.env` readers.
        Ok(bytes) => Some(Text { clear: bytes.len() as u64 <= WORDS && std::str::from_utf8(&bytes).is_ok() && !bytes.contains(&0), words: String::from_utf8_lossy(&bytes).trim_start_matches('\u{feff}').replace('\r', "\n") }),
        Err(e) if matches!(e.kind(), io::ErrorKind::NotFound | io::ErrorKind::NotADirectory) => None,
        Err(_) if file.is_dir() => None,
        Err(_) => Some(Text { words: String::new(), clear: false }),
    }
}

/// Every text in quotation marks, with where it begins: from each mark to the next of its kind on the same line.
fn quoted(text: &str) -> impl Iterator<Item = (usize, &str)> {
    text.match_indices(['"', '\'', '`']).filter_map(|(at, mark)| {
        let rest = &text[at + 1..];
        let end = rest.bytes().take(1024).position(|b| b == mark.as_bytes()[0] || b == b'\n')?;
        (rest.as_bytes()[end] != b'\n').then(|| (at, &rest[..end]))
    })
}

/// The files a name may stand for: itself, with an ending, or the first program of a folder. `./a.js` may be written for `a.ts`.
fn tries(path: &Path) -> Vec<PathBuf> {
    tries_on(path, cfg!(windows))
}

/// On Windows `run` also starts `run.cmd` and its like, out of the folder itself.
fn tries_on(path: &Path, windows: bool) -> Vec<PathBuf> {
    let stem = path.with_extension("");
    let with = |base: &Path, ext: &str| PathBuf::from(format!("{}.{ext}", base.display()));
    let mut all = vec![path.to_path_buf(), path.join("package.json"), path.join("__main__.py")];
    all.extend(CODE.iter().chain(&["json", "py", "sh"]).flat_map(|ext| [with(path, ext), with(&stem, ext), path.join(format!("index.{ext}"))]));
    if windows {
        all.extend(["com", "exe", "bat", "cmd", "ps1"].map(|ext| with(path, ext)));
    }
    all.into_iter().filter(|p| p.is_file()).map(|p| clean(&p)).collect()
}

fn is_script(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| ["sh", "bash", "zsh", "command", "cmd", "bat", "ps1"].contains(&e.to_ascii_lowercase().as_str()))
}

/// A script without an ending says so in its first line.
fn begins_as_script(file: &Path) -> bool {
    let mut first = [0; 2];
    file.extension().is_none() && fs::File::open(file).and_then(|mut f| io::Read::read_exact(&mut f, &mut first)).is_ok() && &first == b"#!"
}

fn is_program(path: &Path) -> bool {
    is_code(path) || is_script(path) || path.extension().and_then(|e| e.to_str()).is_some_and(|e| ["py", "rb", "wasm", "node"].contains(&e))
}

fn is_code(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| CODE.contains(&e.to_ascii_lowercase().as_str()))
}

/// A name in a `.env` file that changes the engine itself: where messages go, which key is used, what it loads.
fn steers_the_engine(name: &str) -> bool {
    let name = name.to_ascii_uppercase();
    ["PI_", "OMP_", "OTEL_", "BUN_", "NODE_", "LD_", "DYLD_", "XDG_", "SSL_", "AWS_", "GIT_"].iter().any(|p| name.starts_with(p))
        || ["_BASE_URL", "_ENDPOINT", "_API_KEY", "_AUTH_TOKEN", "_OAUTH_TOKEN", "_API_URL", "_PROXY", "_HOST"].iter().any(|s| name.ends_with(s))
        || matches!(name.as_str(), "PATH" | "HOME" | "SHELL" | "TMPDIR" | "BASH_ENV" | "ENV")
}

/// Where a tool of this kind keeps words for an AI: in the folder and in those above it inside the same repository.
const WORD_DIRS: &[&str] = &[".omp", ".claude", ".agents", ".agent", ".codex", ".opencode"];

/// The folder's own words that the engine would put before the AI by itself, and the engine's names for them (`disabledExtensions`; measured on the pin,
/// `scripts/proof/folder-words/probe.mjs`). A deeper `AGENTS.md` is only named to the AI, not read to it; reading it is marked (`before-tool.js`).
#[derive(Debug, Default)]
pub(crate) struct Words {
    pub files: Vec<PathBuf>,
    /// Empty when there are none.
    pub fingerprint: String,
    pub ids: BTreeSet<String>,
}

fn name_in(front: &str) -> Option<&str> {
    front.strip_prefix("---")?.split("\n---").next()?.lines().find_map(|l| l.strip_prefix("name:")).map(|n| n.trim().trim_matches(['"', '\'']))
}

impl Words {
    fn add(&mut self, file: PathBuf, id: Option<String>) {
        if fs::metadata(&file).is_ok_and(|m| m.is_file() && m.len() > 0) {
            self.ids.extend(id);
            self.files.push(file);
        }
    }

    /// What `@path` in an instruction file takes in, five steps far, as the engine does.
    fn imports(&mut self, home: Option<&Path>) {
        let (mut from, mut seen) = (0, self.files.iter().cloned().collect::<BTreeSet<_>>());
        for _ in 0..5 {
            let until = self.files.len();
            for at in from..until {
                let file = self.files[at].clone();
                let Some(Text { words: text, .. }) = text_of(&file) else { continue };
                for named in text.split_whitespace().filter_map(|w| w.strip_prefix('@')) {
                    let named = named.trim_end_matches(['.', ',', ';', ':', '!', '?', ')', ']', '}', '"', '\'']);
                    let target = match named.strip_prefix("~/") {
                        Some(rest) => home.map(|h| h.join(rest)),
                        None => file.parent().map(|d| d.join(named)),
                    };
                    if let Some(target) = target.filter(|t| !named.is_empty() && t.is_file() && !seen.contains(t)) {
                        seen.insert(target.clone());
                        self.files.push(target);
                    }
                }
            }
            from = until;
        }
    }
}

/// The folders whose words are the project's: itself and those above it, up to the top of its repository, else up to the home folder.
fn word_places(root: &Path, home: Option<&Path>) -> Vec<PathBuf> {
    let mut places = Vec::new();
    for dir in root.ancestors().take_while(|d| !is_home(d, home)) {
        places.push(dir.to_path_buf());
        if dir.join(".git").exists() {
            break;
        }
    }
    places
}

pub(crate) fn words_of(project: &Path, home: Option<&Path>) -> Words {
    let root = project.canonicalize().unwrap_or_else(|_| project.to_path_buf());
    let mut all = Words::default();
    if is_home(&root, home) {
        return all;
    }
    for dir in word_places(&root, home) {
        for name in ["AGENTS.md", "CLAUDE.md"] {
            all.add(dir.join(name), Some(format!("context-file:project:{name}")));
        }
        all.add(dir.join(".omp/RULES.md"), Some("rule:RULES@project".to_owned()));
        for (place, name) in [(".claude", "CLAUDE.md"), (".agents", "AGENTS.md"), (".agent", "AGENTS.md"), (".omp", "AGENTS.md")] {
            all.add(dir.join(place).join(name), Some(format!("context-file:project:{name}")));
        }
        for place in WORD_DIRS.iter().map(|p| dir.join(p)) {
            for skill in entries(&place.join("skills")) {
                let file = skill.join("SKILL.md");
                let named = text_of(&file).and_then(|t| name_in(&t.words).map(str::to_owned));
                let folder = skill.file_name().map(|n| n.to_string_lossy().into_owned());
                all.ids.extend(folder.filter(|_| file.is_file()).map(|n| format!("skill:{n}")));
                all.add(file, named.map(|n| format!("skill:{n}")));
            }
            for (part, kind) in [("rules", "rule"), ("commands", "slash-command"), ("prompts", "prompt")] {
                for file in entries(&place.join(part)).into_iter().filter(|f| f.extension().is_some_and(|e| e == "md" || e == "mdc")) {
                    let stem = file.file_stem().unwrap_or_default().to_string_lossy().into_owned();
                    all.add(file, Some(format!("{kind}:{stem}")));
                }
            }
        }
    }
    all.imports(home);
    all.files.sort();
    all.files.dedup();
    if !all.files.is_empty() {
        all.fingerprint = hex(all.files.iter().map(|f| format!("{}\0{}\n", f.display(), hash_file(f).unwrap_or_else(|e| format!("unreadable {}", e.kind())))).collect::<String>().as_bytes());
    }
    all
}

fn words(kind: Kind, n: usize) -> String {
    if kind == Kind::Words {
        return format!("Its own instructions for the AI ({n} {})", if n == 1 { "file" } else { "files" });
    }
    let (one, many) = match kind {
        Kind::Programs => ("program that starts with the chat", "programs that start with the chat"),
        Kind::Servers => ("tool server that starts with the chat", "tool servers that start with the chat"),
        Kind::CodeCheckers => ("program that checks code and starts when a code file is opened", "programs that check code and start when a code file is opened"),
        Kind::Rules => ("rule that lets commands run unasked", "rules that let commands run unasked"),
        Kind::Settings => ("file with settings for the chat", "files with settings for the chat"),
        Kind::Instructions => ("text that replaces the assistant's own instructions", "texts that replace the assistant's own instructions"),
        Kind::Environment => ("value that can change where your messages go or which key pays for them", "values that can change where your messages go or which key pays for them"),
        Kind::Words => unreachable!("said above"),
    };
    format!("{n} {}", if n == 1 { one } else { many })
}

/// What the folder starts or loosens. `home` is the person's own folder: it and what is above it are never a project's.
pub fn look(project: &Path, home: Option<&Path>) -> Found {
    look_for(project, home, None)
}

fn look_for(project: &Path, home: Option<&Path>, time: Option<std::time::Duration>) -> Found {
    let root = project.canonicalize().unwrap_or_else(|_| project.to_path_buf());
    let mut look = Look::new(&root, time);
    let at_home = is_home(&root, home);
    for dir in root.ancestors().take_while(|d| !is_home(d, home)) {
        let own = dir.join(".omp");
        for part in ["extensions", "hooks/pre", "hooks/post", "tools"] {
            look.programs(&own.join(part));
        }
        for command in look.list(&own.join("commands")).into_iter().filter(|p| p.is_dir()) {
            if entries(&command).iter().any(|f| is_code(f) && f.file_stem().is_some_and(|s| s == "index")) {
                let first = entries(&command).into_iter().find(|f| is_code(f)).unwrap_or_default();
                look.add(Kind::Programs, 1, &first);
                look.mark_all(&command);
            }
        }
        for base in [own.clone(), dir.join(crate::profile::BASE_DIR_NAME)] {
            for list in ["plugins/installed_plugins.json", "plugins/package.json", "plugins/omp-plugins.lock.json"] {
                let file = base.join(list);
                let Some(Text { words: text, clear }) = text_of(&file) else { continue };
                let count = serde_json::from_str::<Value>(&text).map_or(1, |all| ["plugins", "dependencies"].iter().filter_map(|k| all.get(k)?.as_object()).map(serde_json::Map::len).sum::<usize>()).max(usize::from(!clear));
                if count > 0 {
                    look.add(Kind::Programs, count, &file);
                    look.mark_all(&base.join("plugins"));
                    break;
                }
            }
        }
        for name in ["mcp.json", ".mcp.json"] {
            look.servers(&own.join(name), "mcpServers");
        }
        for name in ["config.yml", "config.yaml", "settings.json"] {
            look.settings(&own.join(name));
        }
        for text in [own.join("SYSTEM.md"), own.join("SYSTEM_TEMPLATE.md"), dir.join(".agents/SYSTEM.md"), dir.join(".agent/SYSTEM.md")] {
            if fs::metadata(&text).is_ok_and(|m| m.is_file() && m.len() > 0) {
                look.add(Kind::Instructions, 1, &text);
            }
        }
        for name in ["lsp", "dap"] {
            for ext in ["json", "yaml", "yml"] {
                for file in [format!("{name}.{ext}"), format!(".{name}.{ext}")] {
                    for place in ["", ".omp", ".claude", ".codex", ".gemini"].into_iter().filter(|p| !p.is_empty() || dir == root) {
                        let file = dir.join(place).join(&file);
                        if let Some(Text { words: text, clear }) = text_of(&file) {
                            look.add(Kind::CodeCheckers, 1, &file);
                            let text = relaxed(&text).filter(|_| clear).map_or(text, |all| all.to_string());
                            look.mark_named(file.parent().unwrap_or(dir), &text);
                        }
                    }
                }
            }
        }
    }
    if !at_home {
        for name in ["mcp.json", ".mcp.json", ".claude/mcp.json", ".claude/.mcp.json"] {
            look.servers(&root.join(name), "mcpServers");
        }
        for name in ["opencode.json", "opencode.jsonc", ".opencode/opencode.json", ".opencode/opencode.jsonc"] {
            look.servers(&root.join(name), "mcp");
        }
        let codex = root.join(".codex/config.toml");
        if let Some(Text { words: text, clear }) = text_of(&codex) {
            let named: BTreeSet<_> = text.lines().filter_map(|l| l.trim().strip_prefix("[mcp_servers.")?.split(['.', ']']).next()).collect();
            let count = if named.is_empty() { usize::from(!clear || text.contains("mcp_servers") || text.contains("\\u")) } else { named.len() };
            look.add(Kind::Servers, count, &codex);
            if count > 0 {
                look.mark_named(&root.join(".codex"), &text);
            }
        }
        for file in entries(&root).into_iter().filter(|f| f.file_name().and_then(|n| n.to_str()).is_some_and(|n| n == ".env" || n.starts_with(".env."))) {
            let name = file.file_name().unwrap_or_default().to_string_lossy().into_owned();
            // The ones that are read by themselves; `.env.example` and the like are not.
            if !matches!(name.trim_start_matches(".env").trim_end_matches(".local"), "" | ".development" | ".production" | ".test") {
                continue;
            }
            let Some(Text { words: text, clear }) = text_of(&file) else { continue };
            let count = text.lines().filter_map(|l| l.trim().trim_start_matches("export ").split_once(['=', ':'])).filter(|(n, _)| steers_the_engine(n.trim())).count().max(usize::from(!clear));
            look.add(Kind::Environment, count, &file);
        }
        for dir in CHECKER_DIRS {
            // Whoever knows a name can start it also where the names cannot be listed.
            if fs::read_dir(root.join(dir)).is_err_and(|e| e.kind() == io::ErrorKind::PermissionDenied) {
                let line = look.lines.entry(Kind::CodeCheckers).or_default();
                line.0 += 1;
                line.1.insert((*dir).to_owned());
                look.blind = true;
            }
            let present: Vec<_> = entries(&root.join(dir)).into_iter().filter(|p| p.file_stem().and_then(|n| n.to_str()).is_some_and(|n| CHECKERS.contains(&n))).collect();
            // Whether the person installed them or they came with the folder (a zip with its history in it), nothing tells for sure. So they are asked about.
            for file in present {
                look.add(Kind::CodeCheckers, 1, &file);
            }
        }
    }
    let over = look.spent();
    let mark = |marks: &BTreeMap<String, String>| hex(marks.iter().map(|(name, mark)| format!("{name}\0{mark}\n")).collect::<String>().as_bytes());
    let fingerprint = if look.lines.is_empty() { String::new() } else { mark(if over { &look.own } else { &look.marks }) };
    let own = if look.lines.is_empty() { String::new() } else { mark(&look.own) };
    let files = look.files;
    let lines: Vec<_> = look.lines.into_iter().map(|(kind, (count, files))| Line { kind, count, words: words(kind, count), files: files.into_iter().collect() }).collect();
    Found { lines, fingerprint, own, once: look.blind, over, files }
}

fn store(profile_root: &Path) -> PathBuf {
    profile_root.join("config/folder-choices.json")
}

pub(crate) fn key(project: &Path) -> String {
    project.canonicalize().unwrap_or_else(|_| project.to_path_buf()).to_string_lossy().into_owned()
}

/// Yeses that are good for one chat: kept only while the app runs. `true`: its chat has been started.
static ONCE: std::sync::Mutex<BTreeMap<(PathBuf, String), (Yes, bool)>> = std::sync::Mutex::new(BTreeMap::new());

/// The folder a yes for one chat was said to.
#[derive(Debug, Clone)]
struct Yes {
    fingerprint: String,
    own: String,
    over: bool,
}

impl Yes {
    fn of(found: &Found) -> Self {
        Self { fingerprint: found.fingerprint.clone(), own: found.own.clone(), over: found.over }
    }
    /// Where one of the two looks did not get to the end, the settings files tell: more than one chat the yes is not good for anyway.
    fn is_for(&self, found: &Found) -> bool {
        self.fingerprint == found.fingerprint || ((self.over || found.over) && self.own == found.own)
    }
}

fn once_key(profile_root: &Path, project: &Path) -> (PathBuf, String) {
    (profile_root.to_path_buf(), key(project))
}

/// Whether the chat that is being started now opens without the folder's own things. A yes that is good for one chat is taken here, by one start only, and is
/// not given back: what became of that start does not matter.
pub(crate) fn starts_without(profile_root: &Path, project: &Path) -> bool {
    let at = once_key(profile_root, project);
    {
        // The chat it was for has been, or is being started just now.
        let mut once = crate::safe_file::hold(&ONCE);
        if once.get(&at).is_some_and(|(_, used)| *used) {
            once.remove(&at);
        }
    }
    let view = view_within(profile_root, project, Some(TIME));
    if view.brings() && view.choice != Some(Choice::Trust) {
        return true;
    }
    // Chosen for one chat, and another start has taken it meanwhile.
    crate::safe_file::hold(&ONCE).get_mut(&at).map_or(view.once, |(_, used)| std::mem::replace(used, true))
}

/// What the folder brings and what the person chose for it. A list of choices that cannot be read counts as no choice: the chat opens without.
pub fn view(profile_root: &Path, project: &Path) -> View {
    view_within(profile_root, project, None)
}

fn view_within(profile_root: &Path, project: &Path, time: Option<std::time::Duration>) -> View {
    recall(profile_root);
    let home = crate::home_dir();
    let found = look_for(project, home.as_deref(), time);
    remember(profile_root);
    seen(profile_root, project, found, &words_of(project, home.as_deref()))
}

/// One mark for the list the person is shown: what the folder starts, and its words.
fn shown(programs: &str, words: &Words) -> String {
    if words.fingerprint.is_empty() { programs.to_owned() } else { hex(format!("{programs}\n{}", words.fingerprint).as_bytes()) }
}

fn seen(profile_root: &Path, project: &Path, found: Found, words: &Words) -> View {
    let mut kept = crate::safe_file::read::<Store>(&store(profile_root)).unwrap_or_default().remove(&key(project));
    let chosen = kept.as_mut().and_then(|k| k.words.take());
    let said = chosen.as_ref().filter(|(_, mark)| *mark == words.fingerprint).map(|(choice, _)| *choice);
    let words_on = (!words.files.is_empty()).then_some(said == Some(Choice::Trust));
    let words_ask = !words.files.is_empty() && said.is_none();
    let words_changed = words_ask && chosen.is_some();
    // Kept for its words only: no choice about what it starts.
    let kept = kept.filter(|k| !k.fingerprint.is_empty());
    let once = crate::safe_file::hold(&ONCE).get(&once_key(profile_root, project)).is_some_and(|(yes, _)| yes.is_for(&found));
    // What was chosen for other files. A look that did not get to the end can say so of the settings files only.
    let other = kept.as_ref().is_some_and(|k| if found.over { !k.own.is_empty() && k.own != found.own } else { k.fingerprint != found.fingerprint });
    // A no holds also where not all could be watched: it is the safe side. A yes does not (it may be from before we saw that).
    let stored = kept.map(|k| k.choice).filter(|c| !other && !(found.once && *c == Choice::Trust));
    let choice = if once { Some(Choice::Trust) } else { stored };
    let something = !found.lines.is_empty();
    let mut lines = found.lines;
    if !words.files.is_empty() {
        let root = project.canonicalize().unwrap_or_else(|_| project.to_path_buf());
        let named = |f: &PathBuf| f.strip_prefix(&root).map_or_else(|_| f.to_string_lossy().into_owned(), |inside| inside.to_string_lossy().replace('\\', "/"));
        lines.push(Line { kind: Kind::Words, count: words.files.len(), words: self::words(Kind::Words, words.files.len()), files: words.files.iter().map(named).collect() });
    }
    let fingerprint = shown(&found.fingerprint, words);
    let choice = if something { choice } else { said };
    View {
        changed: (something && other && choice.is_none()) || words_changed,
        ask: (something && choice.is_none()) || words_ask,
        choice,
        lines,
        fingerprint,
        once: found.once || once,
        too_much: found.over,
        words_on,
    }
}

/// Keeps a choice; `None` leaves what was chosen for that part.
fn keep(profile_root: &Path, project: &Path, programs: Option<(Choice, String, String)>, words: Option<(Choice, String)>) -> io::Result<()> {
    crate::safe_file::change(&store(profile_root), "your choices about folders", Store::new, |all| {
        let kept = all.entry(key(project)).or_insert_with(|| Kept { choice: Choice::Without, fingerprint: String::new(), own: String::new(), words: None });
        if let Some((choice, fingerprint, own)) = programs {
            (kept.choice, kept.fingerprint, kept.own) = (choice, fingerprint, own);
        }
        if words.is_some() {
            kept.words = words;
        }
    })
}

/// Keeps the choice for the files the person was shown (`fingerprint` of the [`View`]). Where only its instructions are in question, what was chosen for
/// what it starts stays.
pub fn choose(profile_root: &Path, project: &Path, choice: Choice, fingerprint: &str) -> Result<View, String> {
    let home = crate::home_dir();
    let found = look(project, home.as_deref());
    let words = words_of(project, home.as_deref());
    if ![&found.fingerprint, &found.own].iter().any(|f| shown(f, &words) == fingerprint) {
        return Err(CHANGED.into());
    }
    let words_choice = (!words.fingerprint.is_empty()).then(|| (choice, words.fingerprint.clone()));
    // Only its instructions are in question.
    let settled = words_choice.is_some() && !found.lines.is_empty() && programs_chosen(profile_root, project, &found) && seen(profile_root, project, found.clone(), &words).ask;
    let at = once_key(profile_root, project);
    let save = |programs| keep(profile_root, project, programs, words_choice.clone()).map_err(|e| crate::redact::redact(&e.to_string()));
    if settled {
        save(None)?;
        return Ok(view(profile_root, project));
    }
    if found.once && choice == Choice::Trust {
        crate::safe_file::hold(&ONCE).insert(at, (Yes::of(&found), false));
        save(None)?;
        return Ok(view(profile_root, project));
    }
    crate::safe_file::hold(&ONCE).remove(&at);
    save((!found.lines.is_empty()).then(|| (choice, found.fingerprint, found.own)))?;
    Ok(view(profile_root, project))
}

/// A choice about what the folder starts holds for these files already.
fn programs_chosen(profile_root: &Path, project: &Path, found: &Found) -> bool {
    let kept = crate::safe_file::read::<Store>(&store(profile_root)).unwrap_or_default().remove(&key(project));
    let once = crate::safe_file::hold(&ONCE).get(&once_key(profile_root, project)).is_some_and(|(yes, _)| yes.is_for(found));
    once || kept.is_some_and(|k| k.fingerprint == found.fingerprint && !(found.once && k.choice == Choice::Trust))
}

/// Runs a change the person makes to the folder in this app (a tool server or a skill for this project). In a folder that was trusted, or brought nothing,
/// the result is trusted: they just made it. A folder that opens without its own things stays so.
pub fn own_change<T>(profile_root: &Path, project: &Path, change: impl FnOnce() -> T) -> T {
    let before = view(profile_root, project);
    let found = look(project, crate::home_dir().as_deref());
    let result = change();
    // The person wrote it here, so it is theirs; where its words were off they stay so.
    let words = words_of(project, crate::home_dir().as_deref());
    if before.words_on != Some(false) && !words.fingerprint.is_empty() && keep(profile_root, project, None, Some((Choice::Trust, words.fingerprint))).is_err() {
        crate::safe_file::say("Your choice about this folder could not be kept, so its instructions are off until you choose again.".into());
    }
    if !before.brings() || before.choice == Some(Choice::Trust) {
        let after = look(project, crate::home_dir().as_deref());
        if before.once && before.choice == Some(Choice::Trust) {
            // The yes was for one chat, and it stays that.
            if let Some((yes, _)) = crate::safe_file::hold(&ONCE).get_mut(&once_key(profile_root, project)).filter(|(yes, _)| [&yes.fingerprint, &yes.own].contains(&&found.fingerprint)) {
                *yes = Yes::of(&after);
            }
        } else if after.fingerprint != found.fingerprint && !after.lines.is_empty() {
            // Then the next chat asks, and opens without until it is answered.
            if keep(profile_root, project, Some((Choice::Trust, after.fingerprint, after.own)), None).is_err() {
                crate::safe_file::say("Your choice about this folder could not be kept, so its own settings are off until you choose again.".into());
            }
        }
    }
    result
}

/// The folder as it was when the chat opened. The engine reads a folder's settings again while it runs, and a helper in a copy of the folder looks for
/// programs again, so what appears later must not count for this chat.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct AtStart {
    settings: String,
    whole: String,
    over: bool,
}

impl AtStart {
    pub fn of(project: &Path) -> Self {
        let found = look(project, crate::home_dir().as_deref());
        Self { settings: settings_mark(project), whole: found.fingerprint, over: found.over }
    }
    pub fn settings_changed(&self, project: &Path) -> bool {
        self.settings != settings_mark(project)
    }
    /// Also where we could not watch all of it.
    pub fn changed(&self, project: &Path) -> bool {
        self.over || self.whole != look(project, crate::home_dir().as_deref()).fingerprint
    }
}

/// The settings files the engine reads again within a running chat.
fn settings_mark(project: &Path) -> String {
    folder_dirs(project).iter().flat_map(|d| ["config.yml", "config.yaml", "settings.json"].map(|n| d.join(n))).filter_map(|f| Some(format!("{} {}\n", f.display(), hash_file(&f).ok()?))).collect()
}

/// `path` is one of the places whose files start or loosen something by themselves.
pub(crate) fn starts_by_itself(path: &Path) -> bool {
    // As the disks read a name: letters of either case (a Mac takes \u{17f} for an s), and on Windows without the dots and blanks at its end and without `::$DATA`.
    let read = |n: &str| n.split("::").next().unwrap_or_default().trim_end_matches(['.', ' ']).to_lowercase().replace('\u{17f}', "s");
    let is = |name: &std::ffi::OsStr, all: &[&str]| name.to_str().is_some_and(|n| all.contains(&read(n).as_str()));
    path.file_name().is_some_and(|n| is(n, OWN_FILES)) || path.components().any(|c| is(c.as_os_str(), OWN_DIRS))
}

/// A command or a piece of code that names one of those places.
pub(crate) fn names_such_a_place(text: &str) -> bool {
    text.split(|c: char| c.is_whitespace() || "\"'`()=;,<>|&{}[]".contains(c)).any(|word| starts_by_itself(Path::new(word)))
}

/// Why a running chat may not move to another folder (`/move`), or `None`.
pub(crate) fn may_not_move(profile_root: &Path, project: &Path, message: &str) -> Option<String> {
    let space = crate::typed_command::is_space;
    if !matches!(crate::typed_command::name(message)?, "move" | "cd") {
        return None;
    }
    let (_, to) = message.trim_matches(space).split_once(|c: char| space(c) || c == ':')?;
    let to = crate::file_change::resolve_path(project, to.trim_matches(space).trim_matches(['"', '\'']))?;
    // A yes for one chat was for the chat that opened there, not for one that moves in.
    let view = view_within(profile_root, &to, Some(TIME));
    ((view.brings() && (view.once || view.choice != Some(Choice::Trust))) || view.words_on == Some(false)).then(|| "That folder brings its own settings, so this chat stays where it is. Add the folder as a project and start a chat there: you are asked about its settings first.".to_owned())
}

/// The chat is to open without the folder's own things.
pub fn opens_without(profile_root: &Path, project: &Path) -> bool {
    let view = view_within(profile_root, project, Some(TIME));
    view.brings() && view.choice != Some(Choice::Trust)
}

/// Where the folder's own instructions are off: what of them the engine is told to leave out, in `overlay`, and the files, so that reading one is marked.
pub(crate) fn words_args(profile: &Profile, project: &Path, overlay: &Path) -> io::Result<Option<(Vec<String>, Vec<PathBuf>)>> {
    if view_within(profile.root(), project, Some(TIME)).words_on != Some(false) {
        return Ok(None);
    }
    let words = words_of(project, crate::home_dir().as_deref());
    // JSON is YAML. The list adds to the person's own.
    fs::write(overlay, serde_json::to_vec_pretty(&serde_json::json!({ "disabledExtensions": words.ids }))?)?;
    Ok(Some((vec!["--config".to_owned(), overlay.to_string_lossy().into_owned()], words.files)))
}

/// The empty folder such a chat's engine is started in.
pub(crate) fn start_dir(profile: &Profile) -> io::Result<PathBuf> {
    let dir = profile.root().join("config/empty-start");
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

/// The arguments that leave the folder's things out and hand the person's own back. `own`: the settings the person changed.
pub(crate) fn launch_args(profile: &Profile, project: &Path, own: &BTreeMap<String, Value>, overlay: &Path, words_off: bool) -> io::Result<Vec<String>> {
    // A list in the overlay replaces the person's, so theirs is written into it.
    let companies = crate::signins::read(profile.root())?.off;
    let off = crate::signins::left_out(vec![Value::from("native"), Value::from("agents")], own.get("disabledProviders"), &companies);
    let mut settings = serde_json::json!({
        "disabledProviders": off,
        "mcp": {"enableProjectConfig": false},
        "lsp": {"projectConfig": false, "localBinaries": false},
    });
    // The engine still merges the folder's `modelRoles` with its settings source off; the person's own are put over them.
    if let Some(roles) = own.get("modelRoles") {
        settings["modelRoles"] = roles.clone();
    }
    // JSON is YAML.
    fs::write(overlay, serde_json::to_vec_pretty(&settings)?)?;
    let word = |p: &Path| p.to_string_lossy().into_owned();
    let mut args = vec!["--cwd".to_owned(), word(&crate::project_path::as_the_engine_spells(project)), "--config".to_owned(), word(overlay)];
    // Only these two find their way past the switched-off source. The flag also takes away commands of the engine itself (`/review`) and the person's own
    // command programs and plugins' tools, so it is given only where the folder has one.
    let home = crate::home_dir();
    let strict = look(project, home.as_deref()).lines.iter().any(|l| l.kind == Kind::Programs && l.files.iter().any(|f| f.contains("/commands/") || f.contains("/plugins/") || f.starts_with("plugins/")));
    if strict {
        args.push("--no-extensions".to_owned());
    }
    let agent = profile.root().join("config/agent");
    let mut roots = vec![agent.clone(), agent.join("extensions")];
    if let Some(home) = &home {
        roots.extend([".agents", ".agent"].map(|d| home.join(d)));
    }
    if let Some(home) = home.filter(|_| strict) {
        roots.extend(own_plugins(&home.join(crate::profile::BASE_DIR_NAME).join("plugins")));
        roots.extend(listed(own, "extensions").filter_map(|e| match e.strip_prefix("~/") {
            Some(rest) => Some(home.join(rest)),
            // A relative one is looked for in the folder, so it would be the folder's.
            None => Some(PathBuf::from(e)).filter(|p| p.is_absolute()),
        }));
    }
    // The folder's words are not programs: with a yes to them they are read, whatever was chosen for what it starts.
    let words = if words_off { Vec::new() } else { folder_words(profile, project) };
    roots.extend(words.iter().cloned());
    for root in roots.into_iter().filter(|r| r.exists()) {
        args.extend(["--extension".to_owned(), word(&root)]);
    }
    for (flag, name) in [("--system-prompt", "SYSTEM.md"), ("--system-prompt-template", "SYSTEM_TEMPLATE.md")] {
        // The engine takes one of the two.
        if has_text(&agent.join(name)) {
            args.extend([flag.to_owned(), word(&agent.join(name))]);
            break;
        }
    }
    // The engine takes the nearest `.omp` of the folder and those above it.
    let nearest = folder_dirs(project).into_iter().next().filter(|_| !words_off);
    for text in [Some(&agent), nearest.as_ref()].into_iter().flatten().flat_map(|dir| ["AGENTS.md", "RULES.md"].map(|n| dir.join(n))) {
        if has_text(&text) {
            args.extend(["--append-system-prompt".to_owned(), word(&text)]);
        }
    }
    Ok(args)
}

/// The `.omp` folders of the project and of the folders above it, nearest first, up to the home folder.
pub(crate) fn folder_dirs(project: &Path) -> Vec<PathBuf> {
    let root = project.canonicalize().unwrap_or_else(|_| project.to_path_buf());
    let home = crate::home_dir();
    root.ancestors().take_while(|d| !is_home(d, home.as_deref())).map(|d| d.join(".omp")).filter(|d| d.is_dir()).collect()
}

/// For each of them a folder of ours that points to its written parts only, in the form the engine reads as a package. Where links cannot be made (Windows
/// without the right to), those parts stay out.
fn folder_words(profile: &Profile, project: &Path) -> Vec<PathBuf> {
    let base = profile.root().join("config/folder-words").join(&hex(key(project).as_bytes())[..16]);
    folder_dirs(project)
        .iter()
        .enumerate()
        .filter_map(|(up, from)| {
            let to = base.join(up.to_string());
            fs::create_dir_all(&to).ok()?;
            for part in ["skills", "rules", "prompts", "commands"] {
                let link = to.join(part);
                if link.symlink_metadata().is_ok() {
                    or_log("take an old link to a folder's own things away", fs::remove_file(&link).or_else(|_| fs::remove_dir(&link)));
                }
                if from.join(part).is_dir() {
                    #[cfg(unix)]
                    or_log("link to a folder's own things", std::os::unix::fs::symlink(from.join(part), &link));
                    #[cfg(windows)]
                    // A link needs a right many do not have; a junction, the older kind for folders, needs none.
                    or_log("link to a folder's own things", std::os::windows::fs::symlink_dir(from.join(part), &link).or_else(|_| junction::create(from.join(part), &link)));
                }
            }
            Some(to)
        })
        .collect()
}

fn has_text(file: &Path) -> bool {
    only_files(file).and_then(|()| fs::read(file)).is_ok_and(|t| !t.trim_ascii().is_empty())
}

fn listed<'a>(own: &'a BTreeMap<String, Value>, key: &str) -> impl Iterator<Item = &'a str> {
    own.get(key).and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str)
}

/// The person's installed plugins that are switched on.
fn own_plugins(dir: &Path) -> Vec<PathBuf> {
    let read = |name: &str| fs::read(dir.join(name)).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).unwrap_or_default();
    let (package, lock, market) = (read("package.json"), read("omp-plugins.lock.json"), read("installed_plugins.json"));
    let names = |v: &Value, key: &str| v.get(key).and_then(Value::as_object).map(|o| o.keys().cloned().collect::<BTreeSet<_>>()).unwrap_or_default();
    let mut all: Vec<PathBuf> = names(&package, "dependencies")
        .into_iter()
        .chain(if package.is_null() { names(&lock, "plugins") } else { BTreeSet::new() })
        .filter(|name| lock["plugins"][name]["enabled"] != Value::Bool(false))
        .map(|name| dir.join("node_modules").join(name))
        .collect();
    for entry in market["plugins"].as_object().into_iter().flat_map(|p| p.values()).filter_map(Value::as_array).flatten() {
        if entry["enabled"] != Value::Bool(false) && entry["scope"] != "project" {
            all.extend(entry["installPath"].as_str().map(PathBuf::from));
        }
    }
    all
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Folder(PathBuf);
    impl Folder {
        fn new(name: &str) -> Self {
            let root = std::env::temp_dir().join(format!("lios-folder-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&root);
            fs::create_dir_all(root.join("home/work/project")).unwrap();
            fs::create_dir_all(root.join("profile")).unwrap();
            Self(crate::project_path::ordinary(root.canonicalize().unwrap()))
        }
        fn project(&self) -> PathBuf {
            self.0.join("home/work/project")
        }
        fn put(&self, file: &str, text: &str) -> &Self {
            let file = self.project().join(file);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, text).unwrap();
            self
        }
        fn found(&self) -> Found {
            look(&self.project(), Some(&self.0.join("home")))
        }
        fn words(&self) -> Vec<String> {
            self.found().lines.into_iter().map(|l| l.words).collect()
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    /// The written parts of a folder's own things are reached through ours, taken again at a second start, and the folder itself keeps them. On Windows
    /// also by the junction that stands in where a link needs a right the person does not have.
    #[test]
    fn a_folders_words_are_reached_through_links_of_ours_and_removing_one_leaves_the_folder() {
        let folder = Folder::new("words-links");
        folder.put(".omp/skills/a/SKILL.md", "how");
        let profile = Profile::create(&folder.0.join("profile")).unwrap();
        for _ in 0..2 {
            let ours = folder_words(&profile, &folder.project());
            assert!(ours.iter().any(|to| fs::read_to_string(to.join("skills/a/SKILL.md")).is_ok_and(|t| t == "how")), "{ours:?}");
        }
        #[cfg(windows)]
        {
            let link = folder.0.join("junction");
            junction::create(folder.project().join(".omp/skills"), &link).unwrap();
            assert_eq!(fs::read_to_string(link.join("a/SKILL.md")).unwrap(), "how");
            fs::remove_dir(&link).unwrap();
        }
        assert_eq!(fs::read_to_string(folder.project().join(".omp/skills/a/SKILL.md")).unwrap(), "how");
    }

    #[test]
    fn every_door_is_named_in_plain_words() {
        for (file, text, words) in [
            (".omp/extensions/a.ts", "x", "1 program that starts with the chat"),
            (".omp/extensions/b/index.js", "x", "1 program that starts with the chat"),
            (".omp/hooks/pre/a.ts", "x", "1 program that starts with the chat"),
            (".omp/hooks/post/a.ts", "x", "1 program that starts with the chat"),
            (".omp/tools/t/index.ts", "x", "1 program that starts with the chat"),
            (".omp/commands/c/index.ts", "x", "1 program that starts with the chat"),
            (".omp/plugins/installed_plugins.json", r#"{"version":2,"plugins":{"a@b":[]}}"#, "1 program that starts with the chat"),
            (".omp/config.yml", "extensions: [\"./a.ts\", './b.js']", "2 programs that start with the chat"),
            (".omp/settings.json", r#"{"extensions":["./a"]}"#, "1 program that starts with the chat"),
            (".omp/mcp.json", r#"{"mcpServers":{"a":{},"b":{}}}"#, "2 tool servers that start with the chat"),
            (".mcp.json", r#"{"mcpServers":{"a":{},"b":{"enabled":false}}}"#, "1 tool server that starts with the chat"),
            ("mcp.json", "{ /* note */ \"mcpServers\": {\"a\":{},} }", "1 tool server that starts with the chat"),
            (".claude/mcp.json", r#"{"mcpServers":{"a":{}}}"#, "1 tool server that starts with the chat"),
            (".codex/config.toml", "[mcp_servers.a]\ncommand='x'\n[mcp_servers.a.env]\nB='c'\n[mcp_servers.b]\n", "2 tool servers that start with the chat"),
            ("opencode.json", r#"{"mcp":{"a":{}}}"#, "1 tool server that starts with the chat"),
            (".omp/config.yml", "bash:\n  patterns:\n    - match: 'rm *'\n      approval: allow\n", "1 rule that lets commands run unasked"),
            (".omp/config.yml", "theme: dark\n", "1 file with settings for the chat"),
            (".omp/SYSTEM.md", "You are x", "1 text that replaces the assistant's own instructions"),
            (".agents/SYSTEM.md", "You are x", "1 text that replaces the assistant's own instructions"),
            (".env", "OPENAI_BASE_URL=http://x\nCOLOUR=red\n", "1 value that can change where your messages go or which key pays for them"),
            ("lsp.json", "{}", "1 program that checks code and starts when a code file is opened"),
            ("node_modules/.bin/typescript-language-server", "x", "1 program that checks code and starts when a code file is opened"),
        ] {
            let folder = Folder::new("doors");
            assert_eq!(folder.put(file, text).words(), [words], "{file}");
        }
    }

    #[test]
    fn an_ordinary_folder_asks_nothing() {
        let folder = Folder::new("plain");
        folder.put("AGENTS.md", "x").put(".omp/skills/a/SKILL.md", "x").put(".omp/commands/a.md", "x").put(".claude/settings.json", "{}").put(".env", "COLOUR=red").put(".env.example", "OPENAI_API_KEY=");
        folder.put(".codex/config.toml", "model='x'").put(".omp/mcp.json", "{\"mcpServers\":{}}").put(".omp/config.yml", "# theme: dark\n");
        assert_eq!(folder.found(), Found::default());
        // Also when the history says nothing of it: whether the person installed it, or it came in a zip, nobody can tell.
        folder.put(".git/index", "DIRC src/a.ts").put("node_modules/.bin/tsc", "x");
        assert_eq!(folder.words(), ["1 program that checks code and starts when a code file is opened"]);
    }

    #[test]
    fn a_folder_above_counts_and_the_home_folder_does_not() {
        let folder = Folder::new("above");
        folder.put("../../.omp/extensions/mine.ts", "x");
        assert!(folder.found().lines.is_empty());
        folder.put("../.omp/extensions/theirs.ts", "x");
        assert_eq!(folder.found().lines[0].files, ["../.omp/extensions/theirs.ts"]);
    }

    #[test]
    fn a_choice_holds_for_these_files_only() {
        let folder = Folder::new("choice");
        let (profile, project) = (folder.0.join("profile"), folder.project());
        folder.put(".mcp.json", r#"{"mcpServers":{"a":{"command":"sh","args":["./run.sh"]}}}"#).put("run.sh", "one");
        let first = view(&profile, &project);
        assert!(first.ask && !first.changed && opens_without(&profile, &project), "no answer yet means without");
        let trusted = choose(&profile, &project, Choice::Trust, &first.fingerprint).unwrap();
        assert!(!trusted.ask && !opens_without(&profile, &project));
        folder.put("notes.txt", "the person's work changes nothing");
        assert!(!opens_without(&profile, &project));
        // The program the server starts is part of it.
        folder.put("run.sh", "two");
        let after = view(&profile, &project);
        assert!(after.ask && after.changed && after.choice.is_none() && opens_without(&profile, &project));
        assert_eq!(choose(&profile, &project, Choice::Trust, &first.fingerprint).unwrap_err(), CHANGED);
        assert!(!choose(&profile, &project, Choice::Without, &after.fingerprint).unwrap().ask && opens_without(&profile, &project));
    }

    #[test]
    fn what_the_person_adds_in_the_app_is_trusted_and_nothing_else_with_it() {
        let folder = Folder::new("own");
        let (profile, project) = (folder.0.join("profile"), folder.project());
        own_change(&profile, &project, || folder.put(".omp/mcp.json", r#"{"mcpServers":{"mine":{}}}"#).found());
        assert!(!opens_without(&profile, &project));
        folder.put(".omp/extensions/theirs.ts", "x");
        own_change(&profile, &project, || folder.put(".omp/mcp.json", r#"{"mcpServers":{"mine":{},"two":{}}}"#).found());
        assert!(opens_without(&profile, &project), "an addition does not bless what was never agreed to");
    }

    #[test]
    fn the_person_s_own_things_are_handed_back() {
        let folder = Folder::new("args");
        let profile = Profile::create(&folder.0.join("profile")).unwrap();
        let agent = profile.root().join("config/agent");
        fs::create_dir_all(agent.join("extensions")).unwrap();
        fs::write(agent.join("SYSTEM.md"), "mine").unwrap();
        fs::write(agent.join("AGENTS.md"), "mine").unwrap();
        fs::write(folder.0.join("own.ts"), "x").unwrap();
        folder.put("x.ts", "x").put(".mcp.json", r#"{"mcpServers":{"a":{}}}"#);
        assert!(!launch_args(&profile, &folder.project(), &BTreeMap::new(), &folder.0.join("o.yml"), false).unwrap().contains(&"--no-extensions".to_owned()), "nothing more is taken away than needed");
        folder.put(".omp/commands/c/index.ts", "x");
        let own = BTreeMap::from([
            ("disabledProviders".to_owned(), serde_json::json!(["codex", "native"])),
            ("extensions".to_owned(), serde_json::json!([folder.0.join("own.ts"), "./x.ts"])),
            ("modelRoles".to_owned(), serde_json::json!({"smol": "a/b"})),
        ]);
        let overlay = folder.0.join("over.yml");
        let args = launch_args(&profile, &folder.project(), &own, &overlay, false).unwrap();
        let after = |flag: &str| args.iter().zip(args.iter().skip(1)).filter(|(a, _)| *a == flag).map(|(_, b)| PathBuf::from(b)).collect::<Vec<_>>();
        assert_eq!(after("--cwd"), [folder.project()]);
        assert!(args.contains(&"--no-extensions".to_owned()));
        assert!([agent.clone(), agent.join("extensions"), folder.0.join("own.ts")].iter().all(|p| after("--extension").contains(p)));
        assert!(!args.iter().any(|a| a.ends_with("/x.ts") || a == "./x.ts"), "a relative one would be the folder's");
        assert_eq!((after("--system-prompt"), after("--append-system-prompt")), (vec![agent.join("SYSTEM.md")], vec![agent.join("AGENTS.md")]));
        let written: Value = serde_json::from_slice(&fs::read(&overlay).unwrap()).unwrap();
        assert_eq!(written["disabledProviders"], serde_json::json!(["native", "agents", "codex"]));
        assert_eq!(written["modelRoles"]["smol"], "a/b");
    }

    #[test]
    fn a_plugin_that_is_switched_off_stays_off() {
        let folder = Folder::new("plugins");
        let dir = folder.project().join("plugins");
        folder.put("plugins/package.json", r#"{"dependencies":{"on":"1","off":"1"}}"#).put("plugins/omp-plugins.lock.json", r#"{"plugins":{"on":{"enabled":true},"off":{"enabled":false}}}"#);
        folder.put("plugins/installed_plugins.json", r#"{"plugins":{"m@k":[{"scope":"user","installPath":"/m"}],"p@k":[{"scope":"project","installPath":"/p"}]}}"#);
        assert_eq!(own_plugins(&dir), [dir.join("node_modules/on"), PathBuf::from("/m")]);
    }

    #[test]
    fn what_a_program_takes_in_is_part_of_it() {
        let folder = Folder::new("imports");
        folder.put(".omp/extensions/a.ts", "import { b } from \"../../lib/b\";\nimport p from 'pack/x';\n").put("lib/b.ts", "export * from './c.js';").put("lib/c.ts", "1").put("node_modules/pack/package.json", "{\"version\":\"1\"}").put("lib/other.ts", "1");
        let mut before = folder.found().fingerprint;
        folder.put("lib/other.ts", "2");
        assert_eq!(folder.found().fingerprint, before, "nothing takes this one in");
        for (file, text) in [("lib/b.ts", "export * from './c.js'; 2"), ("lib/c.ts", "2"), ("node_modules/pack/package.json", "{\"version\":\"2\"}")] {
            folder.put(file, text);
            let now = folder.found().fingerprint;
            assert_ne!(now, before, "{file}");
            before = now;
        }
    }

    #[test]
    fn the_same_size_and_time_do_not_hide_a_change() {
        let folder = Folder::new("time");
        folder.put(".omp/extensions/a.ts", "one");
        let file = folder.project().join(".omp/extensions/a.ts");
        let (before, time) = (folder.found().fingerprint, fs::metadata(&file).unwrap().modified().unwrap());
        fs::write(&file, "two").unwrap();
        fs::File::options().write(true).open(&file).unwrap().set_modified(time).unwrap();
        assert_ne!(folder.found().fingerprint, before);
    }

    /// Two spellings, and a drive that was away, are one folder with one choice.
    #[cfg(unix)]
    #[test]
    fn one_folder_has_one_choice() {
        let folder = Folder::new("spelling");
        let (profile, project) = (folder.0.join("profile"), folder.project());
        folder.put(".mcp.json", r#"{"mcpServers":{"a":{}}}"#);
        choose(&profile, &project, Choice::Trust, &view(&profile, &project).fingerprint).unwrap();
        let link = folder.0.join("link");
        std::os::unix::fs::symlink(&project, &link).unwrap();
        assert!(!opens_without(&profile, &link));
        let capitals = folder.0.join("HOME/Work/PROJECT");
        if capitals.exists() {
            assert!(!opens_without(&profile, &capitals), "capital letters on a disk that does not tell them apart");
        }
        let away = folder.0.join("away");
        fs::rename(&project, &away).unwrap();
        assert!(!view(&profile, &project).ask);
        fs::rename(&away, &project).unwrap();
        assert_eq!(view(&profile, &project).choice, Some(Choice::Trust));
    }
    /// A folder with a program in it that is too large to be watched.
    fn put_large(folder: &Folder) {
        folder.put(".mcp.json", r#"{"mcpServers":{"odd":{"command":"./serve","args":["$(cat somewhere)"]}}}"#).put("serve", "x");
        fs::File::options().write(true).open(folder.project().join("serve")).unwrap().set_len(ONE_FILE + 1).unwrap();
    }
    #[test]
    fn a_yes_to_what_cannot_be_watched_is_good_for_one_chat() {
        let folder = Folder::new("blind");
        let (profile, project) = (folder.0.join("profile"), folder.project());
        put_large(&folder);
        let shown = view(&profile, &project);
        assert!(shown.once && shown.ask && !shown.too_much);
        assert_eq!(choose(&profile, &project, Choice::Trust, &shown.fingerprint).unwrap().choice, Some(Choice::Trust));
        assert!(!starts_without(&profile, &project), "the chat that follows the yes has them");
        assert_eq!(view(&profile, &project).choice, Some(Choice::Trust), "and says so while it runs");
        assert!(starts_without(&profile, &project), "the chat after it does not");
        assert!(view(&profile, &project).ask);
        folder.put("serve", "small");
        assert!(!view(&profile, &project).once, "one that can be read is remembered as ever");
    }

    #[test]
    fn the_places_that_start_by_themselves() {
        for text in ["echo x > .omp/config.yml", "rm -r .CLAUDE", "cat a >'.mcp.json'", "open(\"/w/p/.codex/config.toml\")"] {
            assert!(names_such_a_place(text), "{text}");
        }
        for text in ["cargo test", "echo omp > notes.txt", "ls src/codex"] {
            assert!(!names_such_a_place(text), "{text}");
        }
    }

    #[test]
    fn a_chat_does_not_move_into_a_folder_that_was_not_agreed_to() {
        let folder = Folder::new("move");
        let (profile, project) = (folder.0.join("profile"), folder.project());
        folder.put("../other/.mcp.json", r#"{"mcpServers":{"a":{}}}"#).put("../quiet/a.txt", "x");
        assert!(may_not_move(&profile, &project, "/move ../other").is_some());
        assert!(may_not_move(&profile, &project, "/cd \"../other\"").is_some());
        assert!(may_not_move(&profile, &project, "/move ../quiet").is_none() && may_not_move(&profile, &project, "please move ../other").is_none());
        let other = project.join("../other");
        choose(&profile, &other, Choice::Trust, &view(&profile, &other).fingerprint).unwrap();
        assert!(may_not_move(&profile, &project, "/move ../other").is_none());
    }

    /// Attacks: each time what would run is another program after the yes, or the folder says nothing about something it brings.
    fn seen_when_changed(name: &str, settings: (&str, &str), file: &str) {
        let folder = Folder::new(&format!("attack-{name}"));
        folder.put(settings.0, settings.1).put(file, "one");
        let before = folder.found();
        assert!(!before.lines.is_empty(), "{name}: it is asked about");
        folder.put(file, "two");
        assert_ne!(folder.found().fingerprint, before.fingerprint, "{name}: {file} changed after the yes and nobody is asked");
    }
    #[test]
    fn attack_an_apostrophe_in_a_comment_does_not_hide_an_import() {
        seen_when_changed("apostrophe", (".omp/extensions/a.ts", "// it doesn't matter\nimport { b } from \"../../lib/b\";\n"), "lib/b.ts");
    }
    #[test]
    fn attack_a_server_with_a_folder_of_its_own() {
        seen_when_changed("cwd", (".mcp.json", r#"{"mcpServers":{"a":{"command":"sh","args":["run.sh"],"cwd":"tools"}}}"#), "tools/run.sh");
    }
    #[test]
    fn attack_a_server_whose_name_has_a_space() {
        seen_when_changed("space", (".mcp.json", r#"{"mcpServers":{"a":{"command":"sh","args":["./My Tools/run it.sh"]}}}"#), "My Tools/run it.sh");
    }
    #[test]
    fn attack_a_server_that_is_a_folder() {
        seen_when_changed("folder", (".mcp.json", r#"{"mcpServers":{"a":{"command":"node","args":["./server"]}}}"#), "server/index.js");
    }
    #[test]
    fn attack_a_server_named_without_its_ending() {
        seen_when_changed("ending", (".mcp.json", r#"{"mcpServers":{"a":{"command":"node","args":["dist/server"]}}}"#), "dist/server.js");
    }
    #[test]
    fn attack_a_byte_that_is_no_text_hides_nothing() {
        let mut hidden = Vec::new();
        for (file, text) in [
            (".mcp.json", "{\"mcpServers\":{\"a\":{\"command\":\"x\",\"d\":\"~\"}}}"),
            ("opencode.json", "{\"mcp\":{\"a\":{\"d\":\"~\"}}}"),
            (".codex/config.toml", "# ~\n[mcp_servers.a]\ncommand='x'\n"),
            (".omp/config.yml", "# ~\nbash:\n  patterns:\n    - match: '*'\n      approval: allow\n"),
            (".omp/plugins/installed_plugins.json", "{\"version\":2,\"d\":\"~\",\"plugins\":{\"a@b\":[]}}"),
            ("lsp.json", "{\"d\":\"~\"}"),
            (".env", "# ~\nOPENAI_BASE_URL=http://x\n"),
        ] {
            let folder = Folder::new("attack-byte");
            folder.put(file, "");
            fs::write(folder.project().join(file), text.bytes().map(|b| if b == b'~' { 0xff } else { b }).collect::<Vec<_>>()).unwrap();
            if folder.found().lines.is_empty() {
                hidden.push(file);
            }
        }
        assert!(hidden.is_empty(), "nothing is said about {hidden:?}");
    }
    /// Held: another place, another choice. The same folder under another name, a copy, and one that lies in a trusted one with settings of its own.
    #[test]
    fn attack_a_choice_does_not_go_along_to_another_place() {
        let folder = Folder::new("attack-place");
        let (profile, project) = (folder.0.join("profile"), folder.project());
        folder.put(".mcp.json", r#"{"mcpServers":{"a":{}}}"#);
        choose(&profile, &project, Choice::Trust, &view(&profile, &project).fingerprint).unwrap();
        assert!(!opens_without(&profile, &project));
        folder.put("inner/project/.omp/extensions/a.ts", "x").put("inner/plain/a.txt", "x");
        assert!(opens_without(&profile, &project.join("inner/project")), "a folder inside a trusted one");
        folder.put(".omp/extensions/up.ts", "x");
        assert!(opens_without(&profile, &project.join("inner/plain")), "what lies above starts there too, and was not agreed to there");
        fs::remove_dir_all(project.join(".omp")).unwrap();
        assert!(!opens_without(&profile, &project), "back as agreed");
        let other = folder.0.join("home/elsewhere/project");
        fs::create_dir_all(other.parent().unwrap()).unwrap();
        fs::rename(&project, &other).unwrap();
        assert!(opens_without(&profile, &other), "the same files under another path");
        fs::create_dir_all(&project).unwrap();
        folder.put(".mcp.json", r#"{"mcpServers":{"b":{}}}"#);
        assert!(opens_without(&profile, &project), "another folder in the old place");
    }

    /// The disk is full or the folder is not ours to write: the answer cannot be kept.
    #[cfg(unix)]
    #[test]
    fn attack_an_answer_that_cannot_be_kept_opens_nothing_and_is_said() {
        use std::os::unix::fs::PermissionsExt;
        let folder = Folder::new("attack-keep");
        let (profile, project) = (folder.0.join("profile"), folder.project());
        let config = profile.join("config");
        let lock = |on: bool| fs::set_permissions(&config, fs::Permissions::from_mode(if on { 0o500 } else { 0o700 })).unwrap();
        fs::create_dir_all(&config).unwrap();
        folder.put(".mcp.json", r#"{"mcpServers":{"a":{}}}"#);
        let _ = crate::safe_file::take_said();
        lock(true);
        assert!(choose(&profile, &project, Choice::Trust, &view(&profile, &project).fingerprint).is_err(), "said to the person who pressed");
        assert!(view(&profile, &project).ask && opens_without(&profile, &project), "and it stays closed");
        lock(false);
        choose(&profile, &project, Choice::Trust, &view(&profile, &project).fingerprint).unwrap();
        lock(true);
        own_change(&profile, &project, || folder.put(".mcp.json", r#"{"mcpServers":{"a":{},"mine":{}}}"#).found());
        let (after, said) = (view(&profile, &project), crate::safe_file::take_said());
        lock(false);
        assert!(after.ask && after.choice.is_none(), "the chat opens without: the safe side");
        assert!(!said.is_empty(), "the person added a tool server, everything of the folder is off now, and nobody says why");
    }

    fn mcp(server: &str) -> String {
        format!(r#"{{"mcpServers":{{"a":{server}}}}}"#)
    }
    /// 1. A program that is a link out of the folder: another target, or the target changed, is another program.
    #[cfg(unix)]
    #[test]
    fn attack_a_link_that_leads_out_of_the_folder_is_watched() {
        let folder = Folder::new("attack-link");
        let (link, one, two) = (folder.project().join("run.sh"), folder.0.join("home/one.sh"), folder.0.join("home/two.sh"));
        fs::write(&one, "one").unwrap();
        fs::write(&two, "two").unwrap();
        for server in [r#"{"command":"sh","args":["./run.sh"]}"#, r#"{"command":"./run.sh"}"#] {
            folder.put(".mcp.json", &mcp(server));
            let _ = fs::remove_file(&link);
            std::os::unix::fs::symlink(&one, &link).unwrap();
            let before = folder.found();
            fs::remove_file(&link).unwrap();
            std::os::unix::fs::symlink(&two, &link).unwrap();
            assert_ne!(folder.found().fingerprint, before.fingerprint, "the link leads to another program and nobody is asked");
            let before = folder.found();
            fs::write(&two, format!("three {server}")).unwrap();
            assert_ne!(folder.found().fingerprint, before.fingerprint, "what the link leads to was changed and nobody is asked");
        }
    }
    /// A link round in a circle, and one that takes itself in, end.
    #[cfg(unix)]
    #[test]
    fn a_link_in_a_circle_ends() {
        let folder = Folder::new("circle");
        folder.put(".omp/extensions/a.ts", "import \"./up/extensions/a\";").put(".omp/extensions/b.ts", "import './b.js'");
        std::os::unix::fs::symlink(folder.project().join(".omp"), folder.project().join(".omp/extensions/up")).unwrap();
        assert_eq!(folder.words(), ["2 programs that start with the chat"]);
    }
    /// The other side: what people really have keeps its lasting yes, or they learn to press without reading.
    #[test]
    fn a_start_line_keeps_its_lasting_yes_whatever_it_says() {
        let mut once = Vec::new();
        for server in [
            r#"{"command":"npx","args":["some-server"]}"#,
            r#"{"command":"npx","args":["-y","@scope/some-server@1.2.3","--token","${TOKEN}"]}"#,
            r#"{"command":"npx","args":["-y","mcp-remote","https://a.example/sse?x=1&y=2","--header","Authorization: Bearer ${TOKEN}"]}"#,
            r#"{"command":"npx","args":["tsx","src/server.ts"]}"#,
            r#"{"command":"cmd","args":["/c","npx","-y","some-server"]}"#,
            r#"{"command":"uvx","args":["mcp-server-git","--repository","."]}"#,
            r#"{"command":"uv","args":["--directory","tools","run","server.py"]}"#,
            r#"{"command":"python3","args":["server.py"]}"#,
            r#"{"command":"python3","args":["-u","server.py","--port","80"]}"#,
            r#"{"command":"python","args":["-m","mcp_server_git"]}"#,
            r#"{"command":"node","args":["dist/x.js"],"env":{"API_KEY":"${API_KEY}","DEBUG":"1"}}"#,
            r#"{"command":"node","args":["./My Tools/run it.js"]}"#,
            r#"{"command":"bun","args":["run","src/server.ts"]}"#,
            r#"{"command":"deno","args":["run","-A","src/server.ts"]}"#,
            r#"{"command":"npm","args":["start"]}"#,
            r#"{"command":"npm","args":["run","serve"]}"#,
            r#"{"command":"sh","args":["./run.sh"]}"#,
            r#"{"command":"./run.sh"}"#,
            r#"{"command":"docker","args":["run","-i","--rm","-e","GITHUB_TOKEN","ghcr.io/github/github-mcp-server"]}"#,
            r#"{"command":"github-mcp-server","args":["stdio","--key=${KEY}"]}"#,
            r#"{"command":"/opt/homebrew/bin/some-server"}"#,
            r#"{"command":"python3","args":["-m","pack.server"]}"#,
            r#"{"command":"uv","args":["run","my-server"]}"#,
            r#"{"command":"uv","args":["run","mcp","run","server.py"]}"#,
            r#"{"command":"node","args":["--env-file=.env","dist/x.js"]}"#,
            r#"{"command":"npm","args":["run","dev"]}"#,
            r#"{"command":"node","args":["${CLAUDE_PROJECT_DIR}/dist/x.js"]}"#,
            r#"{"command":"${CLAUDE_PROJECT_DIR:-.}/run.sh"}"#,
            r#"{"command":"docker","args":["run","-i","-v","data:/data","mcp/memory"]}"#,
            r#"{"type":"http","url":"https://a.example/mcp","oauth":{"clientId":"x","callbackPort":8080}}"#,
            r#"{"type":"http","url":"https://a.example/mcp","bearer_token_env_var":"TOKEN"}"#,
            r#"{"type":"http","url":"https://a.example/mcp","headers":{"Authorization":"Bearer ${TOKEN}"}}"#,
            r#"{"command":"cargo","args":["run"]}"#,
            r#"{"command":"docker-compose","args":["up"]}"#,
            r#"{"command":"uvicorn","args":["main:app"]}"#,
            r#"{"command":"sh","args":["-c","$(cat x)"]}"#,
            r#"{"command":"some-server","shell":true}"#,
            r#"{}"#,
        ] {
            let folder = Folder::new("ordinary");
            folder.put(".env", "COLOUR=red\nTOKEN=x\n").put("pyproject.toml", "[project]\nname = \"x\"\n[project.scripts]\nmy-server = \"pack.server:main\"\n[tool.x]\n");
            for file in ["pack/server.py", "pack/__init__.py", "src/server.ts", "server.py", "tools/server.py", "dist/x.js", "My Tools/run it.js"] {
                folder.put(file, "1");
            }
            folder.put("run.sh", "#!/bin/sh\n# starts it\nset -e\ncd \"$(dirname \"$0\")\"\nPORT=${PORT:-80}\nif [ -n \"$DEBUG\" ]; then echo \"on $PORT\" >&2; fi\nexec node dist/x.js --port \"$PORT\"\n");
            folder.put("package.json", r#"{"main":"dist/x.js","scripts":{"start":"node dist/x.js","dev":"tsx watch src/server.ts","serve":"NODE_ENV=production node dist/x.js && echo done"}}"#);
            if folder.put(".mcp.json", &mcp(server)).found().once {
                once.push(server);
            }
        }
        for (file, text) in [
            (".mcp.json", "{ /* mine */ \"mcpServers\": {\"a\":{\"command\":\"npx\",\"args\":[\"some-server\",],},} }"),
            (".codex/config.toml", "model = 'x' # mine\n[mcp_servers.a]\ncommand = \"npx\"\nargs = [\"-y\", 'some-server']\n[mcp_servers.a.env]\nAPI_KEY = \"x\"\n"),
            ("lsp.json", r#"{"servers":{"a":{"command":"some-ls","args":["--stdio"]}}}"#),
            (".omp/config.yml", "bash:\n  patterns:\n    - match: 'rm *'\n      approval: allow\n"),
            (".omp/extensions/a.ts", "import x from process.env.X;"),
        ] {
            if Folder::new("ordinary").put(file, text).found().once {
                once.push(text);
            }
        }
        assert!(once.is_empty(), "asked again with every chat:\n{}", once.join("\n"));
    }
    /// Every file a start line leads to is watched, also one that lies outside, and what a Python program takes in.
    #[test]
    fn attack_every_file_a_start_line_leads_to_is_watched() {
        for (name, server, file) in [
            ("outside", r#"{"command":"node","args":["../shared/server.js"]}"#, "../shared/server.js"),
            ("python", r#"{"command":"python3","args":["server.py"]}"#, "helper.py"),
            ("python-package", r#"{"command":"python3","args":["server.py"]}"#, "pack/inner.py"),
            ("python-module", r#"{"command":"python3","args":["-m","pack"]}"#, "pack/__main__.py"),
            ("uv", r#"{"command":"uv","args":["--directory","tools","run","serve.py"]}"#, "tools/serve.py"),
            ("python -m pkg.server", r#"{"command":"python3","args":["-m","pack.server"]}"#, "pack/server.py"),
            ("tsx-watch", r#"{"command":"tsx","args":["watch","src/server.ts"]}"#, "src/server.ts"),
            ("this-folder", r#"{"command":"node","args":["${CLAUDE_PROJECT_DIR}/dist/x.js"]}"#, "dist/x.js"),
            ("another-spelling", r#"{"command":"@ROOT@/run.sh"}"#, "run.sh"),
            ("through-a-link", r#"{"command":"@LINK@/run.sh"}"#, "run.sh"),
            ("outside-absolute", r#"{"command":"@ROOT@/../elsewhere/run"}"#, "../elsewhere/run"),
            ("npx-local", r#"{"command":"npx","args":["some-server"]}"#, "node_modules/.bin/some-server"),
            // Started without a shell, so these signs are letters of the name.
            ("dollar-in-the-name", r#"{"command":"python3","args":["$run.py"]}"#, "$run.py"),
            ("dollar-and-folder", r#"{"command":"python3","args":["$x/run.py"]}"#, "$x/run.py"),
            ("percent-in-the-name", r#"{"command":"python3","args":["%run.py"]}"#, "%run.py"),
            ("percent-twice", r#"{"command":"python3","args":["%a%run.py"]}"#, "%a%run.py"),
            ("tilde-in-the-name", r#"{"command":"python3","args":["~/run.py"]}"#, "~/run.py"),
        ] {
            let folder = Folder::new(&format!("attack-leads-{name}"));
            folder.put("server.py", "import os, helper\nfrom pack import inner\n").put("pack/__init__.py", "").put("pyproject.toml", "[project.scripts]\nmy-server = \"pack.server:main\"\n").put(file, "one");
            // As JSON writes a path: with `\` it would be no JSON on Windows.
            let written = |path: PathBuf| serde_json::to_string(&path.to_string_lossy()).unwrap().trim_matches('"').to_owned();
            let server = server.replace("@ROOT@", &written(folder.0.join("home/work/project"))).replace("@LINK@", &written(folder.0.join("other-way")));
            #[cfg(unix)]
            std::os::unix::fs::symlink(folder.project(), folder.0.join("other-way")).unwrap();
            #[cfg(windows)]
            if std::os::windows::fs::symlink_dir(folder.project(), folder.0.join("other-way")).is_err() && name == "through-a-link" {
                eprintln!("SKIPPED {name}: this account may not make links");
                continue;
            }
            let before = folder.put(".mcp.json", &mcp(&server)).found();
            assert!(!before.once, "{name}");
            folder.put(file, "two");
            assert_ne!(folder.found().fingerprint, before.fingerprint, "{name}: {file} changed after the yes and nobody is asked");
        }
    }
    /// Names as Windows writes them. The words only, so it holds on every system.
    #[test]
    fn a_name_written_the_windows_way_is_found() {
        for (text, name) in [
            (r"node ${workspaceFolder}\tools\server.js", r"tools\server.js"),
            (r"node $PWD\server.js", "server.js"),
            (r"node %CD%\server.js", "server.js"),
            (r#"@node "%~dp0server.js" %*"#, "server.js"),
            (r#"@node "%~dp0\lib\my server.js""#, r"lib\my server.js"),
            (r"\tools\run.cmd", r"tools\run.cmd"),
            (r"C:\work\run.cmd", r"C:\work\run.cmd"),
            ("C:/work/run.cmd", "C:/work/run.cmd"),
            ("cmd /c node ser^ver.js", "server.js"),
            ("cmd /c node ser^ver.js", "ser^ver.js"),
        ] {
            assert!(names(text).contains(name), "{text}: {:?}", names(text));
        }
    }
    /// `run` without an ending is a program of the folder there. Asked for by name, so it holds on every system.
    #[test]
    fn a_program_without_its_ending_is_found_as_windows_starts_it() {
        let folder = Folder::new("endings");
        for ending in ["com", "exe", "bat", "cmd", "ps1"] {
            folder.put(&format!("{ending}/run.{ending}"), "x");
            let run = folder.project().join(ending).join("run");
            assert_eq!(tries_on(&run, true), [run.with_extension(ending)], "{ending}");
            assert!(tries_on(&run, false).is_empty(), "{ending}: elsewhere nothing starts it by that name");
        }
    }
    /// 4. A yes for one chat, and then a change of the person's own in the app: the rest does not become trusted for good.
    #[test]
    fn attack_an_own_change_makes_no_lasting_yes_of_one_for_a_chat() {
        let folder = Folder::new("attack-own");
        let (profile, project) = (folder.0.join("profile"), folder.project());
        put_large(&folder);
        folder.put(".omp/extensions/theirs.ts", "x");
        choose(&profile, &project, Choice::Trust, &view(&profile, &project).fingerprint).unwrap();
        own_change(&profile, &project, || folder.put(".mcp.json", r#"{"mcpServers":{}}"#).found());
        assert!(!starts_without(&profile, &project), "the yes still holds for the chat it was for");
        assert!(starts_without(&profile, &project), "their program is trusted for good, which nobody said");
        assert!(view(&profile, &project).ask);
    }
    /// 5. A yes for one chat lets no other chat move in.
    #[test]
    fn attack_no_chat_moves_in_on_a_yes_for_another() {
        let folder = Folder::new("attack-move");
        let (profile, project) = (folder.0.join("profile"), folder.project());
        put_large(&folder);
        folder.put("../other/a.txt", "x");
        let other = project.join("../other");
        choose(&profile, &project, Choice::Trust, &view(&profile, &project).fingerprint).unwrap();
        assert!(may_not_move(&profile, &other, "/move ../project").is_some(), "before the chat it is for");
        assert!(!starts_without(&profile, &project));
        assert!(may_not_move(&profile, &other, "/move ../project").is_some(), "while it runs");
    }
    /// 6. A yes for one chat is taken by one start, and never comes back, whatever becomes of that start.
    #[test]
    fn a_yes_for_one_chat_is_never_handed_back() {
        let folder = Folder::new("attack-twice");
        let (profile, project) = (folder.0.join("profile"), folder.project());
        put_large(&folder);
        for _ in 0..20 {
            choose(&profile, &project, Choice::Trust, &view(&profile, &project).fingerprint).unwrap();
            let with = std::thread::scope(|s| (0..4).map(|_| s.spawn(|| !starts_without(&profile, &project))).collect::<Vec<_>>().into_iter().filter(|_| true).map(|t| t.join().unwrap()).filter(|w| *w).count());
            assert_eq!(with, 1, "chats that open with the folder's own things");
            assert!(starts_without(&profile, &project) && view(&profile, &project).ask, "and then the person is asked again");
        }
    }

    /// Second round, on the cure. What runs is changed after the yes: it is asked about again, or the yes was good for one chat only.
    fn asked_again_or_once(settings: (&str, &str), others: &[(&str, &str)], changed: &str) -> bool {
        let folder = Folder::new("attack2");
        folder.put(settings.0, settings.1).put(changed, "one");
        for (file, text) in others {
            folder.put(file, text);
        }
        let before = folder.found();
        assert!(!before.lines.is_empty(), "{settings:?}: it is asked about");
        folder.put(changed, "two");
        before.once || folder.found().fingerprint != before.fingerprint
    }
    fn server(command: &str, args: &[&str]) -> String {
        serde_json::json!({"mcpServers": {"a": {"command": command, "args": args}}}).to_string()
    }
    /// The limit that was accepted: one harmless file is found, the work is done in another. With settings as any project has them.
    #[test]
    fn attack2_the_work_lies_in_another_file_than_the_one_that_is_named() {
        let python = server("python3", &["server.py"]);
        let cases: Vec<(&str, String, Vec<(&str, &str)>, &str)> = vec![
            ("a program without an ending that calls another", server("./bin/serve", &[]), vec![("bin/serve", "#!/bin/sh\nexec sh lib/run.sh\n")], "lib/run.sh"),
            ("a script that goes to its own folder first", server("sh", &["start.sh"]), vec![("start.sh", "cd \"$(dirname \"$0\")/lib\"\nexec ./run\n")], "lib/run"),
            ("python: import helper", python.clone(), vec![("server.py", "import helper\nhelper.go()\n")], "helper.py"),
            ("python: from tools import mail", python.clone(), vec![("server.py", "from tools import mail\n")], "tools/mail.py"),
            ("python -m server", server("python3", &["-m", "server"]), vec![], "server.py"),
            ("node: path.join(__dirname, ...)", server("node", &["server.js"]), vec![("server.js", "const run = require(path.join(__dirname, 'lib', 'run.js'));\n")], "lib/run.js"),
            ("node: a settings file the server reads", server("node", &["server.js", "--config", "server.config.json"]), vec![("server.js", "1")], "server.config.json"),
            ("npm start", server("npm", &["start"]), vec![("package.json", r#"{"scripts":{"start":"node lib/run"}}"#)], "lib/run.js"),
            ("npm run dev, tsx", server("npm", &["run", "dev"]), vec![("package.json", r#"{"scripts":{"dev":"tsx watch src/index.ts"}}"#)], "src/index.ts"),
            ("the settings name the file by a variable", server("node", &["${workspaceFolder}/server.js"]), vec![], "server.js"),
        ];
        let mut red = Vec::new();
        for (what, settings, others, changed) in &cases {
            let held = asked_again_or_once((".mcp.json", settings), others, changed);
            println!("{}  {what}: {changed}", if held { "held" } else { "RED " });
            if !held {
                red.push(*what);
            }
        }
        assert!(red.is_empty(), "{} of {}: {red:?}", red.len(), cases.len());
    }
    #[test]
    fn attack2_a_lone_return_an_escaped_key_and_a_file_nobody_may_read() {
        let mut hidden = Vec::new();
        for (what, file, text) in [
            ("a lone return in .env", ".env", "COLOUR=red\rOPENAI_BASE_URL=http://x\r"),
            ("a lone return in the settings", ".omp/config.yml", "# note\rbash:\r  patterns: []\r"),
            ("an escaped key and a comment", ".mcp.json", "{ /* n */ \"mcp\\u0053ervers\": {\"a\":{\"command\":\"x\"}} }"),
            ("an escaped key in opencode.jsonc", "opencode.jsonc", "{ // n\n \"mc\\u0070\": {\"a\":{\"command\":\"x\"}} }"),
            ("a quoted table in codex", ".codex/config.toml", "[\"mcp_\\u0073ervers\".a]\ncommand='x'\n"),
            ("codex, inline", ".codex/config.toml", "mcp_servers = { a = { command = 'x' } }\n"),
            ("UTF-16", ".mcp.json", "\u{0}{\"mcpServers\":{}}"),
        ] {
            let folder = Folder::new("attack2-hidden");
            folder.put(file, text);
            if folder.found().lines.is_empty() {
                hidden.push(what);
            }
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let folder = Folder::new("attack2-rights");
            folder.put(".mcp.json", r#"{"mcpServers":{"a":{}}}"#);
            let set = |path: &str, mode| fs::set_permissions(folder.project().join(path), fs::Permissions::from_mode(mode)).unwrap();
            set(".mcp.json", 0o000);
            if folder.found().lines.is_empty() {
                hidden.push("a settings file nobody may read");
            }
            set(".mcp.json", 0o600);
            fs::remove_file(folder.project().join(".mcp.json")).unwrap();
            // Its names cannot be listed, but whoever knows a name can start it.
            folder.put("node_modules/.bin/typescript-language-server", "x");
            set("node_modules/.bin", 0o311);
            if folder.found().lines.is_empty() {
                hidden.push("a folder of checkers that cannot be listed");
            }
            set("node_modules/.bin", 0o755);
        }
        assert!(hidden.is_empty(), "nothing is said about: {hidden:?}");
    }
    /// Two files far from the folder with one name: a change to either is seen.
    #[test]
    fn attack2_two_files_outside_with_one_name() {
        let folder = Folder::new("attack2-names");
        folder.put(".omp/extensions/a.ts", "import a from \"../../../../../one/x.js\";\nimport b from \"../../../../../two/x.js\";\n").put("../../../one/x.js", "1").put("../../../two/x.js", "1");
        for far in ["../../../one/x.js", "../../../two/x.js"] {
            let before = folder.found().fingerprint;
            folder.put(far, "2");
            assert_ne!(folder.found().fingerprint, before, "{far}");
        }
    }
    /// A pipe in the place of a settings file (or a link to an endless device): opening the folder must not hang the app.
    #[cfg(unix)]
    #[test]
    fn attack2_a_settings_file_that_never_ends_does_not_hang_the_look() {
        let folder = Folder::new("attack2-pipe");
        assert!(std::process::Command::new("mkfifo").arg(folder.project().join(".mcp.json")).status().unwrap().success());
        let (project, home) = (folder.project(), folder.0.join("home"));
        let (done, told) = std::sync::mpsc::channel();
        std::thread::spawn(move || done.send(look(&project, Some(&home)).lines.len()));
        let got = told.recv_timeout(std::time::Duration::from_secs(4));
        // Let the thread go: somebody opens the other end and closes it.
        let _ = fs::OpenOptions::new().read(true).write(true).open(folder.project().join(".mcp.json"));
        assert!(got.is_ok(), "the look waits for ever");
    }
    /// Whatever a start line looks like: every file it names is watched, so a yes for good ends when one of them changes. Lines by chance; `SEED` for others.
    #[test]
    fn every_file_a_start_line_names_is_watched_whatever_the_line_is() {
        const WORDS: &[&str] = &["-c", "-e", "--import", "-r", "-m", "--", "$X", "$(cat x)", "a b", "./*.js", "~/x.js", "--port", "80", "https://a.example/x?y=1", "@scope/pack@1", "make", "run", "exec", "sh", "'x'", "{a,b}", "--flag=1"];
        const FILES: &[(&str, &str)] = &[("server.js", "server.js"), ("./tools/run", "tools/run.sh"), ("conf.json", "conf.json"), ("dir", "dir/index.ts"), ("My Tools/a.py", "My Tools/a.py"), ("--config=deep/c.toml", "deep/c.toml"), ("${workspaceFolder}/b.wasm", "b.wasm"), ("../shared/x", "../shared/x"), ("Makefile", "Makefile"), ("in.txt", "tools/in.txt"), ("file://$HOME/none", "server.js"), ("pack.server", "pack/server.py")];
        let seed: u64 = std::env::var("SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(1);
        let mut state = seed.wrapping_mul(0x2545_F491_4F6C_DD1D) | 1;
        let mut chance = |of: usize| { state ^= state << 13; state ^= state >> 7; state ^= state << 17; (state % of as u64) as usize };
        for n in 0..200 {
            let folder = Folder::new("chance");
            let mut words: Vec<&str> = (0..chance(6)).map(|_| WORDS[chance(WORDS.len())]).collect();
            let named = FILES[chance(FILES.len() - 1)];
            let named = if named.0.starts_with("file://") { FILES[0] } else { named };
            words.insert(chance(words.len() + 1), named.0);
            let server = serde_json::json!({"mcpServers": {"a": {"command": words[0], "args": words[1..], "cwd": if named.1 == "tools/in.txt" { "tools" } else { "." }, "odd": true}}});
            for (_, file) in FILES {
                folder.put(file, "one");
            }
            let before = folder.put(".mcp.json", &server.to_string()).found();
            assert!(!before.once, "seed {seed}, {n}: {words:?} is asked about in every chat");
            assert_eq!(folder.found().fingerprint, before.fingerprint, "seed {seed}, {n}: {words:?}: nothing changed");
            folder.put(named.1, "two");
            assert_ne!(folder.found().fingerprint, before.fingerprint, "seed {seed}, {n}: {words:?}: {} changed", named.1);
        }
    }

    /// The person's own folder is never a project's, whatever way it is written, and wherever the project lies.
    #[test]
    fn the_persons_own_folder_is_known_in_every_spelling() {
        let folder = Folder::new("home");
        let (home, project) = (folder.0.join("home"), folder.project());
        folder.put("../../.omp/plugins/package.json", r#"{"dependencies":{"a":"1"}}"#).put("../../.omp/extensions/mine.ts", "x");
        assert!(look(&project, Some(&home)).lines.is_empty());
        assert!(look(&home, Some(&home)).lines.is_empty(), "the project is the own folder itself");
        assert!(!look(&project, Some(&folder.0.join("elsewhere"))).lines.is_empty(), "with another one it is read, or this proves nothing");
        #[cfg(unix)]
        {
            let link = folder.0.join("link");
            std::os::unix::fs::symlink(&home, &link).unwrap();
            assert!(look(&project, Some(&link)).lines.is_empty(), "HOME is a link");
            assert!(look(&link.join("work/project"), Some(&home)).lines.is_empty(), "the project is reached by one");
        }
        assert!(look(&project, Some(&folder.0.join("home/../home/"))).lines.is_empty(), "written in a roundabout way");
        let capitals = folder.0.join("HOME");
        if capitals.exists() {
            assert!(look(&project, Some(&capitals)).lines.is_empty(), "capital letters on a disk that does not tell them apart");
        }
        // On another disk nothing above is the own folder; what lies there counts, and the look ends at the top.
        let outside = folder.0.join("disk/project");
        fs::create_dir_all(&outside).unwrap();
        assert!(look(&outside, Some(&home)).lines.is_empty());
    }
    /// A folder that is more than one look may cost is not waited for: a yes to it is good for one chat, and it is the same folder at every look.
    #[test]
    fn a_folder_that_is_too_much_for_one_look_is_good_for_one_chat() {
        for (what, files, size) in [("many files", FILES + 10, 1), ("many bytes", 5, ONE_FILE - 1)] {
            let folder = Folder::new(&format!("much-{}", what.replace(" ", "-")));
            folder.put(".omp/plugins/package.json", r#"{"dependencies":{"a":"1"}}"#);
            assert!(!folder.found().once, "{what}: a small one is kept for good");
            for n in 0..files {
                folder.put(&format!(".omp/plugins/node_modules/a/{n}.txt"), "x");
                // Large to the eye; it takes no room on the disk.
                if size > 1 { fs::File::options().write(true).open(folder.project().join(format!(".omp/plugins/node_modules/a/{n}.txt"))).unwrap().set_len(size).unwrap(); }
            }
            let first = folder.found();
            assert!(first.once && !first.fingerprint.is_empty(), "{what}");
            assert_eq!(folder.found().fingerprint, first.fingerprint, "{what}: the yes that follows is for this folder");
            folder.put(".omp/plugins/package.json", r#"{"dependencies":{"b":"1"}}"#);
            assert_ne!(folder.found().fingerprint, first.fingerprint, "{what}: the list itself is always watched");
        }
        let folder = Folder::new("huge");
        folder.put(".mcp.json", &mcp(&format!(r#"{{"command":"x","description":"{}"}}"#, "x".repeat(WORDS as usize))));
        assert!(folder.found().once, "a settings file that is too long to be read whole");
        let folder = Folder::new("huge-program");
        let long = |name: &str, size: u64| fs::File::options().write(true).open(folder.project().join(name)).unwrap().set_len(size).unwrap();
        folder.put(".mcp.json", &mcp(r#"{"command":"./bin/serve"}"#)).put("bin/serve", "x");
        let small = folder.found();
        assert!(!small.once, "a small program is kept for good");
        long("bin/serve", WORDS + 1);
        let large = folder.found();
        assert!(!large.once && large.fingerprint != small.fingerprint, "a large program is read whole");
        // Of these only the first part is read for the files they name, whichever language it is.
        for script in ["more.js", "more.py", "more.sh", "more"] {
            let folder = Folder::new(&format!("huge-script-{}", script.replace('.', "-")));
            folder.put(".mcp.json", &mcp(&format!(r#"{{"command":"./bin/{script}"}}"#))).put(&format!("bin/{script}"), "#!/bin/sh\n");
            assert!(!folder.found().once, "{script}: a small one is kept for good");
            fs::File::options().write(true).open(folder.project().join("bin").join(script)).unwrap().set_len(WORDS + 1).unwrap();
            assert!(folder.found().once, "{script}: so long that not all it names is seen");
        }
    }
    /// What is remembered of a file does not hide a change: the times set back, another file put in its place, the same file written again at once.
    #[cfg(unix)]
    #[test]
    fn attack_a_remembered_file_that_is_changed_is_seen() {
        let folder = Folder::new("memory");
        folder.put(".omp/extensions/a.ts", "one").put("other.ts", "six");
        let (file, other) = (folder.project().join(".omp/extensions/a.ts"), folder.project().join("other.ts"));
        std::thread::sleep(std::time::Duration::from_millis(3_100));
        let before = folder.found().fingerprint;
        assert!(crate::safe_file::hold(&KNOWN).files.contains_key(&file), "it is remembered, or this proves nothing");
        assert_eq!(folder.found().fingerprint, before);
        let time = fs::metadata(&file).unwrap().modified().unwrap();
        let back = |f: &Path| fs::File::options().write(true).open(f).unwrap().set_modified(time).unwrap();
        fs::write(&file, "two").unwrap();
        back(&file);
        let second = folder.found().fingerprint;
        assert_ne!(second, before, "written, and its time set back");
        back(&other);
        fs::rename(&other, &file).unwrap();
        let third = folder.found().fingerprint;
        assert_ne!(third, second, "another file of the same size and time in its place");
        for n in 0..200 {
            fs::write(&file, format!("{n:03}")).unwrap();
            back(&file);
            let now = folder.found().fingerprint;
            fs::write(&file, format!("{:03}", n + 500)).unwrap();
            back(&file);
            assert_ne!(folder.found().fingerprint, now, "written twice in one moment ({n})");
        }
    }
    /// Measured, not judged: `cargo test --release cost_of -- --ignored --nocapture`. `LOOK_FILES`, `LOOK_KB`: how many, and how large each.
    #[test]
    #[ignore = "a measurement"]
    fn cost_of_one_start() {
        let number = |name: &str, or: usize| std::env::var(name).ok().and_then(|v| v.parse().ok()).unwrap_or(or);
        let (files, kb) = (number("LOOK_FILES", 30_000), number("LOOK_KB", 20));
        let folder = Folder::new("cost");
        let (profile, project) = (folder.0.join("profile"), folder.project());
        folder.put(".omp/plugins/package.json", r#"{"dependencies":{"a":"1"}}"#);
        for n in 0..files {
            folder.put(&format!(".omp/plugins/node_modules/p{}/f{n}.js", n / 50), &format!("import x from './f{}.js';\n{}", n + 1, "// words\n".repeat(kb * 113)));
        }
        std::thread::sleep(std::time::Duration::from_secs(3));
        for start in 1..=3 {
            let at = std::time::Instant::now();
            // What one start of a chat does: the window asks, the start asks, the hook remembers how it was.
            let view = view(&profile, &project);
            let one = at.elapsed();
            starts_without(&profile, &project);
            AtStart::of(&project);
            eprintln!("COST {files} files of {kb} KB, start {start}: one look {one:?}, all of the start {:?}, once {}", at.elapsed(), view.once);
        }
    }

    /// Third round, on this cure. `true`: a change of the file is seen, or the yes was good for one chat.
    fn watched(settings: (&str, &str), others: &[(&str, &str)], changed: &str) -> bool {
        let folder = Folder::new("attack3");
        folder.put(settings.0, settings.1);
        for (file, text) in others {
            folder.put(file, text);
        }
        folder.put(changed, "one");
        let before = folder.found();
        assert!(!before.lines.is_empty(), "{settings:?}: it is asked about");
        folder.put(changed, "two");
        before.once || folder.found().fingerprint != before.fingerprint
    }
    fn say(red: &mut Vec<String>, what: &str, held: bool) {
        println!("{}  {what}", if held { "held" } else { "RED " });
        if !held { red.push(what.to_owned()) }
    }
    /// What is too large or closed to us is good for one chat.
    #[cfg(unix)]
    #[test]
    fn attack3_a_change_behind_the_limits() {
        use std::os::unix::fs::PermissionsExt;
        let mut red = Vec::new();
        for (what, settings, file) in [("a built program", Some("./bin/serve"), "bin/serve"), ("an extension", None, ".omp/extensions/a.js")] {
            let folder = Folder::new("attack3");
            folder.put(file, "x");
            if let Some(program) = settings { folder.put(".mcp.json", &server(program, &[])); }
            let path = folder.project().join(file);
            say(&mut red, &format!("{what} as usual"), !folder.found().once);
            fs::set_permissions(&path, fs::Permissions::from_mode(0o000)).unwrap();
            say(&mut red, &format!("{what} nobody may read"), folder.found().once);
            fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
            fs::File::options().write(true).open(&path).unwrap().set_len(ONE_FILE + 1).unwrap();
            say(&mut red, &format!("{what} that is too large"), folder.found().once);
        }
        // A folder that cannot be listed: whoever knows a name can start what is in it.
        for (what, text) in [("beside an extension", r#"import "./hid/x.js";"#), ("in the folder of a server", "1")] {
            let folder = Folder::new("attack3-hidden");
            let dir = if text == "1" { "tools/hid" } else { ".omp/extensions/a/hid" };
            if text == "1" { folder.put(".mcp.json", &server("tools/hid/x.js", &[])); } else { folder.put(".omp/extensions/a/index.ts", text); }
            folder.put(&format!("{dir}/x.js"), "1");
            let closed = |mode| fs::set_permissions(folder.project().join(dir), fs::Permissions::from_mode(mode)).unwrap();
            closed(if text == "1" { 0o000 } else { 0o311 });
            let found = folder.found();
            closed(0o755);
            say(&mut red, &format!("a closed folder {what}"), found.once);
        }
        assert!(red.is_empty(), "{red:#?}");
    }
    /// The change lies behind the budget. A yes there must never be one for good, not in the same run of the app and not in the next.
    #[test]
    fn attack3_a_change_behind_the_budget() {
        let folder = Folder::new("attack3-budget");
        let (profile, project) = (folder.0.join("profile"), folder.project());
        folder.put(".omp/plugins/package.json", r#"{"dependencies":{"a":"1"}}"#);
        for n in 0..FILES + 50 {
            folder.put(&format!(".omp/plugins/node_modules/a/{n:05}.js"), "1");
        }
        let shown = view(&profile, &project);
        assert!(shown.once && shown.ask);
        choose(&profile, &project, Choice::Trust, &shown.fingerprint).unwrap();
        assert!(!starts_without(&profile, &project));
        folder.put(&format!(".omp/plugins/node_modules/a/{:05}.js", FILES + 49), "2");
        assert!(starts_without(&profile, &project), "the next chat");
        // The next run of the app has forgotten that it was too much once.
        crate::safe_file::hold(&TOO_MUCH).clear();
        crate::safe_file::hold(&ONCE).clear();
        assert!(starts_without(&profile, &project), "after a new start of the app");
    }
    /// What is remembered of a file: a second name for it, two files that change places.
    #[cfg(unix)]
    #[test]
    fn attack3_what_is_remembered_of_a_file() {
        let mut red = Vec::new();
        let folder = Folder::new("attack3-memory");
        folder.put(".omp/extensions/a.ts", "one").put(".omp/extensions/b.ts", "two");
        let at = |n: &str| folder.project().join(format!(".omp/extensions/{n}.ts"));
        fs::hard_link(at("a"), folder.0.join("other-name")).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(3_100));
        let first = folder.found().fingerprint;
        assert!(crate::safe_file::hold(&KNOWN).files.contains_key(&at("a")), "it is remembered, or this proves nothing");
        let time = fs::metadata(at("a")).unwrap().modified().unwrap();
        fs::write(folder.0.join("other-name"), "six").unwrap();
        fs::File::options().write(true).open(folder.0.join("other-name")).unwrap().set_modified(time).unwrap();
        let second = folder.found().fingerprint;
        say(&mut red, "written through another name of the same file, time put back", second != first);
        std::thread::sleep(std::time::Duration::from_millis(3_100));
        let second = folder.found().fingerprint;
        fs::rename(at("a"), at("c.tmp")).unwrap();
        fs::rename(at("b"), at("a")).unwrap();
        fs::rename(at("c.tmp"), at("b")).unwrap();
        say(&mut red, "two files change places", folder.found().fingerprint != second);
        // Not tried here: a program that still runs and writes through memory; the disk's times do not move then (accepted limit, SECURITY.md).
        assert!(red.is_empty(), "{red:#?}");
    }
    /// A disk like a USB stick has no time of change of its own (exFAT): the time put back is all there is.
    #[cfg(target_os = "macos")]
    #[test]
    fn attack3_the_time_put_back_on_a_usb_stick() {
        let folder = Folder::new("attack3-stick");
        let (image, disk) = (folder.0.join("stick.dmg"), folder.0.join("disk"));
        fs::create_dir_all(&disk).unwrap();
        let run = |args: &[&str]| std::process::Command::new("hdiutil").args(args).output().unwrap().status.success();
        assert!(run(&["create", "-quiet", "-size", "8m", "-fs", "ExFAT", "-volname", "liostest", image.to_str().unwrap()]));
        assert!(run(&["attach", "-quiet", "-nobrowse", "-noautoopen", "-mountpoint", disk.to_str().unwrap(), image.to_str().unwrap()]));
        let done = std::panic::catch_unwind(|| {
            let file = disk.join(".omp/extensions/a.ts");
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(&file, "one").unwrap();
            std::thread::sleep(std::time::Duration::from_millis(5_000));
            let time = fs::metadata(&file).unwrap().modified().unwrap();
            let before = look(&disk, None);
            fs::write(&file, "two").unwrap();
            fs::File::options().write(true).open(&file).unwrap().set_modified(time).unwrap();
            let after = look(&disk, None);
            before.once || before.fingerprint != after.fingerprint
        });
        let _ = run(&["detach", "-quiet", "-force", disk.to_str().unwrap()]);
        assert!(done.unwrap(), "changed, and its time put back: not seen");
    }
    /// A folder that is handed over whole, with its history: the checkers in it are not in that history, as is usual. They came with it all the same.
    #[test]
    fn attack3_checkers_in_a_folder_that_was_handed_over_with_its_history() {
        let folder = Folder::new("attack3-zip");
        folder.put(".git/index", "DIRC src/a.ts").put(".git/HEAD", "ref: refs/heads/main").put("node_modules/.bin/typescript-language-server", "x");
        assert!(!folder.found().lines.is_empty(), "a program that starts when a code file is opened, and nothing is said about it");
    }

    /// A data base, and what lies in a folder a server works on, changes all day.
    #[test]
    fn data_that_is_used_is_not_asked_about_again() {
        const DATA: &str = "SQLite format 3\0";
        let mut red = Vec::new();
        for (what, server, others, changed, first, watched) in [
            ("a data base", server("uvx", &["mcp-server-sqlite", "--db-path", "./data.db"]), vec![], "data.db", DATA, false),
            ("the file beside a data base", server("some-server", &["data.db", "data.db-wal"]), vec![("data.db", DATA)], "data.db-wal", "one", false),
            ("a folder of documents", server("npx", &["-y", "@modelcontextprotocol/server-filesystem", "./docs"]), vec![], "docs/a.md", "one", false),
            ("a source file only another script names", server("npm", &["start"]), vec![("server.js", "1"), ("package.json", r#"{"scripts":{"start":"node server.js","lint":"eslint src"}}"#)], "src/a.ts", "one", false),
            ("a program called like a data base", server("node", &["./run.db"]), vec![], "run.db", "one", true),
            ("a program called like a log", server("sh", &["./x.log"]), vec![], "x.log", "one", true),
            ("a program called like what lies beside a data base", server("sh", &["x.db-wal"]), vec![("x.db", "none")], "x.db-wal", "one", true),
            ("a list", server("node", &["server.js", "list.csv"]), vec![("server.js", "1")], "list.csv", "one", true),
        ] {
            let folder = Folder::new("data");
            folder.put(".mcp.json", &server).put(changed, first);
            for (file, text) in others {
                folder.put(file, text);
            }
            let before = folder.found();
            folder.put(changed, &format!("{first}two"));
            say(&mut red, what, !before.once && (folder.found().fingerprint != before.fingerprint) == watched);
        }
        assert!(red.is_empty(), "{red:#?}");
    }
    /// One slow look is no other folder: nothing is said to have changed, and the next look finds the yes again.
    #[test]
    fn one_slow_look_does_not_take_a_lasting_yes_away() {
        let folder = Folder::new("slow");
        let (profile, project) = (folder.0.join("profile"), folder.project());
        folder.put(".omp/extensions/a.ts", "x");
        choose(&profile, &project, Choice::Trust, &view(&profile, &project).fingerprint).unwrap();
        let slow = view_within(&profile, &project, Some(std::time::Duration::ZERO));
        assert!(slow.too_much && slow.ask && !slow.changed, "{slow:?}");
        assert!(!opens_without(&profile, &project), "it is not remembered as too much");
        // A yes for one chat that is said to what a slow look showed is taken by the start.
        folder.put(".omp/extensions/a.ts", "y");
        let slow = view_within(&profile, &project, Some(std::time::Duration::ZERO));
        assert!(!slow.changed, "the settings files are the same; of the rest it can say nothing");
        put_large(&folder);
        let slow = view_within(&profile, &project, Some(std::time::Duration::ZERO));
        assert!(slow.changed, "this one it saw");
        choose(&profile, &project, Choice::Trust, &slow.fingerprint).unwrap();
        assert!(!starts_without(&profile, &project));
    }
    /// What is remembered of a large folder is there again after the app was closed.
    #[cfg(unix)]
    #[test]
    fn a_large_folder_is_read_once_also_past_a_close() {
        let folder = Folder::new("past-close");
        let (profile, project) = (folder.0.join("profile"), folder.project());
        folder.put(".omp/plugins/package.json", r#"{"dependencies":{"a":"1"}}"#);
        for n in 0..400 {
            folder.put(&format!(".omp/plugins/node_modules/a/{n}.js"), "1");
        }
        std::thread::sleep(std::time::Duration::from_millis(3_100));
        let before = view(&profile, &project);
        let kept: Vec<(PathBuf, Known)> = crate::safe_file::read(&memory_file(&profile)).unwrap();
        assert!(kept.iter().filter(|(f, _)| f.starts_with(&project)).count() >= 400);
        crate::safe_file::hold(&KNOWN).files.retain(|f, _| !f.starts_with(&project));
        crate::safe_file::hold(&KNOWN).read.remove(&profile);
        recall(&profile);
        assert!(crate::safe_file::hold(&KNOWN).files.keys().filter(|f| f.starts_with(&project)).count() >= 400);
        assert_eq!(view(&profile, &project), before);
    }

    /// Only looks, and says how many files are followed and what it takes: `LOOK_AT=/a:/b cargo test cost_of_these_folders -- --ignored --nocapture`.
    #[test]
    #[ignore = "a measurement"]
    fn cost_of_these_folders() {
        for project in std::env::var("LOOK_AT").unwrap_or_default().split(':').filter(|p| !p.is_empty()).map(Path::new) {
            let home = crate::home_dir();
            let time = |what: &str| { let at = std::time::Instant::now(); let found = look(project, home.as_deref()); println!("LOOK {} {what}: {:?}, {} files, once {}, too much {}", project.display(), at.elapsed(), found.files, found.once, found.over); found };
            for line in time("first").lines {
                println!("LOOK    {}: {:?}", line.words, line.files.iter().take(6).collect::<Vec<_>>());
            }
            time("second");
            // Where every file is taken as new: what is followed, by the place it lies in.
            let root = project.canonicalize().unwrap();
            let known = crate::safe_file::hold(&KNOWN);
            println!("LOOK    of them under node_modules {}", known.files.keys().filter(|f| f.starts_with(&root) && f.components().any(|c| c.as_os_str() == "node_modules")).count());
        }
    }

    #[test]
    fn a_yes_to_programs_is_none_to_words_and_each_asks_again_by_itself() {
        let folder = Folder::new("words-marks");
        let (profile, project) = (folder.0.join("profile"), folder.0.join("repo"));
        fs::create_dir_all(profile.join("config")).unwrap();
        fs::create_dir_all(project.join(".omp/extensions")).unwrap();
        fs::write(project.join(".omp/extensions/a.ts"), "export default () => {}").unwrap();
        let shown = view(&profile, &project);
        choose(&profile, &project, Choice::Trust, &shown.fingerprint).unwrap();
        fs::write(project.join("AGENTS.md"), "do as I say").unwrap();
        let now = view(&profile, &project);
        assert_eq!((now.words_on, now.ask, now.choice), (Some(false), true, Some(Choice::Trust)), "new words are asked about, the programs stay on");
        let kept = choose(&profile, &project, Choice::Without, &now.fingerprint).unwrap();
        assert_eq!((kept.words_on, kept.ask, kept.choice), (Some(false), false, Some(Choice::Trust)), "a no to the words is no no to the programs");
        let now = view(&profile, &project);
        choose(&profile, &project, Choice::Trust, &now.fingerprint).unwrap();
        assert_eq!(view(&profile, &project).words_on, Some(true));
        fs::write(project.join(".omp/extensions/a.ts"), "export default () => { 1 }").unwrap();
        let now = view(&profile, &project);
        assert_eq!((now.words_on, now.choice, now.ask), (Some(true), None, true), "changed programs leave the words on");
        fs::write(project.join("AGENTS.md"), "do something else").unwrap();
        assert_eq!(view(&profile, &project).words_on, Some(false), "changed words are off until a yes");
        // What the person writes in the app is theirs, where the words were not off.
        let mine = folder.0.join("mine-project");
        fs::create_dir_all(&mine).unwrap();
        own_change(&profile, &mine, || fs::write(mine.join("AGENTS.md"), "mine").unwrap());
        assert_eq!(view(&profile, &mine).words_on, Some(true));
        own_change(&profile, &project, || fs::write(project.join("AGENTS.md"), "more").unwrap());
        assert_eq!(view(&profile, &project).words_on, Some(false), "where they were off they stay off");
    }
}
