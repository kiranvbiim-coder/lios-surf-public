//! The one gate before any yes. Two roads lead here:
//!  * the engine asks for a tool: [`refusal`] is weighed before any other rule;
//!  * a tool the person set to run without asking (`tools.approval`, `bash.patterns`): the engine never asks, so a hook of ours tells the host
//!    before such a call runs, and waits for its word. The same refusals hold, and a file change gets its copy for Undo.
//!    `before-tool.js` weighs three things in one list: the folder's own places, a step that was cut off, and this approval. One card at most.
//!
//! The hook speaks only for the main chat. A helper has nobody to ask by the engine's rule: Pause AI and an ended licence stop helpers, and none starts.

use std::{
    io,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

use serde_json::Value;

use crate::{
    approval::{self, FileRow, Permissions, tool_of_prompt},
    file_change::{self, Places},
    folder_trust::{self, AtStart},
    file_gate::{self, FilePending},
    govern::Governed,
    helpers::StartGate,
    queue::EventSender,
    ui_event::UiEvent,
};

/// The title of the hook's question. It never reaches the window.
pub(crate) const TITLE: &str = "lios:before-tool";
/// The status under which the hook tells which commands still run.
pub(crate) const RUNNING: &str = "lios:running";
/// The status under which it tells the last lines of the one the person has opened.
pub(crate) const LAST_LINES: &str = "lios:last-lines";
pub(crate) const GO: &str = "go";

/// Tools that only look, so a pause leaves them alone also when the person set them to run without asking.
const LOOKING: [&str; 12] = ["read", "grep", "glob", "find", "ast_grep", "web_search", "todo", "ask", "wait", "recipe", "inspect_image", "calc"];

use crate::modules::{Reach, Undo};

const HOOK: &str = include_str!("before-tool.js");
/// Our page in the browser after a sign-in, instead of the engine's own. It asks nothing; it is here because both are written for one start and go with it.
const SIGN_IN_PAGE: &str = include_str!("signin-page.js");
/// The person's `$` lines run in the chat's own Python. Beside the hook in its folder, so it is swept with it.
const PYTHON: &str = include_str!("python-session.js");

/// Tools of the engine that only carry words (a report, a list, a memory): a name in them touches nothing. The same list stands in `before-tool.js`.
const WORDS: [&str; 17] = ["task", "todo", "ask", "wait", "yield", "goal", "think", "web_search", "retain", "recall", "reflect", "learn", "memory_edit", "context_notes", "new_context", "checkpoint", "rewind"];

/// The first argument, or name of one, that is a place that starts by itself. Running text (a mail, the content of a file) may speak of one.
fn place_in<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    match value {
        Value::Array(all) => all.iter().find_map(|v| place_in(v, key)),
        Value::Object(all) => all.iter().find_map(|(k, v)| if folder_trust::starts_by_itself(Path::new(k)) { Some(k.as_str()) } else { place_in(v, k) }),
        Value::String(text) => {
            let key = key.to_ascii_lowercase();
            // A blank or a new line at the end belongs to no name.
            let one = text.trim();
            let runs = ["command", "cmd", "code", "script", "expression", "program", "argument"].iter().any(|w| key.contains(w));
            let words = ["content", "text", "body", "message", "description", "title", "subject", "query", "comment", "note"].contains(&key.trim_end_matches('s'));
            let named = if runs {
                folder_trust::names_such_a_place(text)
            } else if words && one.contains('\n') {
                text.lines().any(|l| ["--- ", "+++ ", "*** "].iter().any(|h| l.starts_with(h)) && folder_trust::names_such_a_place(l))
            } else {
                // One path to a line, whatever it is called; a diff names its files in its heads.
                one.lines().any(|l| {
                    let l = l.trim();
                    folder_trust::starts_by_itself(Path::new(l.strip_prefix("file://").unwrap_or(l)))
                        || (["--- ", "+++ ", "*** "].iter().any(|h| l.starts_with(h)) && folder_trust::names_such_a_place(l))
                })
            };
            named.then_some(text)
        }
        _ => None,
    }
}

/// `local://<name>` is the engine's own note beside the chat (a plan, a scratch text), no file of the folder. Anything but a plain name is not taken for one.
fn engines_own_note(path: &str) -> bool {
    path.strip_prefix("local://").is_some_and(|name| !name.is_empty() && !name.contains(['/', '\\', '%']) && !name.starts_with('.') && !folder_trust::starts_by_itself(Path::new(name)))
}

/// As much of a step as a card shows, and how much more there is.
fn shown(text: &str) -> String {
    let more = text.chars().count().saturating_sub(600);
    let start: String = text.chars().take(600).collect();
    if more > 0 { format!("{start}… ({more} more letters; the whole step stands in the chat above)") } else { start }
}

/// Suite tools of one kind, by the names the engine calls them, for rule 3 and unattended runs. Not known (a Suite switched on later, a tool server of the
/// person's own): then the hook asks, and takes its answer for a stranger's text.
fn programs(profile_root: &Path) -> std::collections::BTreeMap<String, String> {
    let Ok(profile) = crate::Profile::create(profile_root) else { return Default::default() };
    crate::suite_hints::programs(&profile.governance().modules, &crate::signing::TrustStore::builtin())
}

fn suite_tools(profile_root: &Path, which: fn(&crate::modules::ToolContract) -> bool) -> Vec<String> {
    let Ok(profile) = crate::Profile::create(profile_root) else { return Vec::new() };
    let plain = |s: &str| s.replace('-', "_");
    profile.governance().modules.iter().flat_map(|module| {
        let m = &module.manifest;
        m.servers.iter().flat_map(move |server| m.tools.iter().filter(move |(_, c)| which(c)).map(move |(tool, _)| format!("mcp__{}_{}_{tool}", plain(&m.id), plain(&server.name))))
    }).collect()
}

/// Writes the hook and the sign-in page beside the other launch files and returns the flags that load them.
/// The word is new for every start, and so are the folder of the hook and the file of the word (two chats start together on one launch folder): the
/// host keeps the word to check our questions, the hook finds it in a file only it reads (mode 600 on Unix; the Windows build keeps the person's own
/// profile folder, row to do) and removes it. Folders of earlier starts, left by a program that ended, are swept after a day.
/// `off`: the files of the folder's own instructions, where they are off. `own`: the names of the skills that are the app's, the profile's and the folder's.
pub(crate) fn launch_args(folder: &Path, profile_root: &Path, off: &[PathBuf], own: &std::collections::BTreeSet<String>) -> io::Result<(Vec<String>, String)> {
    use rand_core::RngCore as _;
    use std::io::Write as _;
    let starts = folder.join("starts");
    std::fs::create_dir_all(&starts)?;
    for old in std::fs::read_dir(&starts)?.flatten() {
        if old.metadata().and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|e| e > std::time::Duration::from_secs(86_400))) {
            crate::unwaited::clear_scratch(&old.path());
        }
    }
    let mut bytes = [0u8; 16];
    rand_core::OsRng.fill_bytes(&mut bytes);
    let word: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    let mine = starts.join(&word[..16]);
    std::fs::create_dir_all(&mine)?;
    let made = (|| {
        let word_file = mine.join("before-tool.word");
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        options.open(&word_file)?.write_all(word.as_bytes())?;
        let file = mine.join("before-tool.js");
        let text = HOOK.replace("[\"FOLDERWORDS\"]", &serde_json::to_string(off)?).replace("[\"OURSKILLS\"]", &serde_json::to_string(own)?).replace("[\"LOOKING\"]", &serde_json::to_string(&LOOKING)?).replace("\"WORDFILE\"", &serde_json::to_string(&word_file.to_string_lossy())?)
            .replace("\"PLANFILE\"", &serde_json::to_string(&profile_root.join(crate::plan_first::FILE).to_string_lossy())?)
            .replace("\"VALUATIONFILE\"", &serde_json::to_string(&profile_root.join(crate::valuation::FILE).to_string_lossy())?)
            .replace("[\"READS\"]", &serde_json::to_string(&suite_tools(profile_root, |c| c.is_read()))?)
            // A change on this computer that can be taken back; sending, sharing and deleting are not.
            .replace("[\"SAFE\"]", &serde_json::to_string(&suite_tools(profile_root, |c| c.reach() == Reach::Local && c.undo.as_ref().is_some_and(|u| !matches!(u, Undo::Word(_)))))?)
            .replace("[\"LOCAL\"]", &serde_json::to_string(&suite_tools(profile_root, |c| c.reach() == Reach::Local))?)
            .replace("[[\"PROGRAMS\", \"\"]]", &serde_json::to_string(&programs(profile_root).into_iter().collect::<Vec<_>>())?)
            .replace("\"AGENTDIR\"", &serde_json::to_string(&profile_root.join("config").join("agent").to_string_lossy())?)
            .replace("\"WATCHFILE\"", &serde_json::to_string(&mine.join(WATCH).to_string_lossy())?);
        std::fs::write(&file, text)?;
        let page = mine.join("signin-page.js");
        std::fs::write(&page, SIGN_IN_PAGE)?;
        let python = mine.join("python-session.js");
        std::fs::write(&python, PYTHON)?;
        Ok([file, page, python])
    })();
    match made {
        Ok(files) => Ok((files.iter().flat_map(|file| ["--extension".into(), file.to_string_lossy().into_owned()]).collect(), word)),
        Err(e) => {
            crate::unwaited::clear_scratch(&mine);
            Err(e)
        }
    }
}

/// The file beside the hook that names the command whose last lines are wanted.
const WATCH: &str = "before-tool.watch";

/// Where that file stands for an engine started with `args`.
pub(crate) fn watch_file(args: &[String]) -> Option<PathBuf> {
    args.iter().find(|a| a.ends_with("before-tool.js")).map(|file| Path::new(file).with_file_name(WATCH))
}

/// Asks the hook for the last lines of one command that goes on in the background, or for none any more. Each wish is a new one, so that a window that
/// was loaded anew gets the lines also when nothing was printed since.
pub(crate) fn watch_lines(file: &Path, id: Option<&str>) -> io::Result<()> {
    static WISH: AtomicU64 = AtomicU64::new(0);
    let Some(id) = id else {
        return std::fs::remove_file(file).or_else(|e| if e.kind() == io::ErrorKind::NotFound { Ok(()) } else { Err(e) });
    };
    // The folder of a start is swept after a day; the app may be open longer.
    if let Some(folder) = file.parent() {
        std::fs::create_dir_all(folder)?;
    }
    std::fs::write(file, format!("{id} {}", WISH.fetch_add(1, Ordering::Relaxed)))
}

/// An engine that did not start leaves nothing of its start behind.
pub(crate) fn forget_start(args: &[String]) {
    if let Some(file) = args.iter().find(|a| a.ends_with("before-tool.js"))
        && let Some(dir) = Path::new(file).parent().filter(|d| d.parent().is_some_and(|p| p.ends_with("starts")))
    {
        crate::unwaited::clear_scratch(dir);
    }
}

fn refused(suite_id: String, tool: &str, text: &str) -> UiEvent {
    UiEvent::Decision { suite_id, tool: tool.to_owned(), outcome: "refused".into(), text: text.to_owned() }
}

/// Why this approval gets a no before anything else is weighed (the AI is paused, the chat is read-only, the licence has ended), as the event that
/// says so. A Suite's own reading goes on.
pub(crate) fn refusal(permissions: &Permissions, prompt: &str) -> Option<UiEvent> {
    let reason = file_gate::why_not(permissions)?;
    let tool = tool_of_prompt(prompt).unwrap_or_default();
    if tool == "task"
        && let StartGate::Refuse(notice) = crate::helpers::start_gate(permissions)
    {
        return Some(UiEvent::Notice { message: notice.to_owned() });
    }
    match permissions.govern(prompt) {
        Governed::Approve { change: None } => None,
        Governed::Approve { change: Some(change) } => Some(refused(change.suite_id, &change.tool_name, reason)),
        Governed::Deny { suite_id, tool_name, message } => {
            Some(UiEvent::Decision { suite_id, tool: tool_name, outcome: "refused: the AI is paused".into(), text: message })
        }
        Governed::NotCovered => Some(refused(String::new(), tool, reason)),
    }
}

/// A file change that ran without being asked about: its copy is kept, and it goes on the record once the engine says it is done.
pub(crate) struct Quiet {
    call_id: String,
    event: UiEvent,
    /// What the person is told when no copy could be kept.
    no_copy: Option<UiEvent>,
}

/// File changes the hook spoke for, by call.
#[derive(Default)]
pub(crate) struct QuietChanges {
    kept: Vec<Quiet>,
    /// The folder as this chat found it.
    folder: Option<AtStart>,
    /// The chat is open without the folder's own things, so its settings do not count.
    left_out: bool,
    /// This start's word, with which our hook proves that a yes comes from it (empty: no yes is believed).
    mark: String,
    /// Calls the person said yes to on the hook's own card: the engine's question about the same step is answered with it.
    yes: std::collections::HashSet<String>,
    /// What a rewrite of many files (`ast_edit`) would change of what starts by itself: it only shows them, and the step after it carries it out.
    rewrites: Option<String>,
    /// Where the files of a call are, by call: the folder is looked through once for all that is said and kept about it.
    looked: std::collections::HashMap<String, Places>,
    held: crate::busy_files::Held,
}

/// What the AI is told of a file step nobody can read a file from. The engine would not take it either, so the person is not asked.
const NO_FILE: &str = "Nothing was changed: this step does not say which file it is for. Start it with the name of the file, in the form this tool describes, and send it again.";

impl QuietChanges {
    pub fn new(folder: AtStart, left_out: bool, mark: &str) -> Self {
        Self { kept: Vec::new(), folder: Some(folder), left_out, mark: mark.to_owned(), yes: Default::default(), rewrites: None, looked: Default::default(), held: Default::default() }
    }

    /// The turn has ended and no helper works any more: the files it changed are free for other chats.
    pub fn let_files_go(&mut self) {
        self.held.let_go();
    }

    /// What the folder makes of this step whatever the mode and the rules say: title and text for the card, and whether the step is asked about in any
    /// case (then these words only join another card).
    fn folder_asks(&mut self, permissions: &Permissions, project: &Path, tool: &str, call: &Value) -> Option<(&'static str, String, bool)> {
        let input = &call["input"];
        let on_its_own = permissions.effective_mode() == approval::PermissionMode::Auto;
        if tool == "task" {
            return self.folder.as_ref().is_some_and(|f| f.changed(project)).then(|| {
                ("Start a helper in this folder?", "Something in this folder that starts by itself changed while this chat was open. A helper may start it. To look at it first, say no and open the chat again.".to_owned(), false)
            });
        }
        // Words to another chat of this app are no file and need no yes, in any mode (before-tool.js, `talk`).
        if tool == "write" && input["path"].as_str().is_some_and(crate::group::runs_here) {
            return None;
        }
        let file = approval::FILE_TOOLS.contains(&tool) || tool == "ast_edit";
        // The engine's own question about a file shows the change itself, and no yes for the session counts there (`file_gate`).
        let asked_anyway = file && tool != "ast_edit" && !on_its_own && call["free"] != true;
        let mut unknown = String::new();
        let what = if file {
            let names = file_change::paths_of(tool, input);
            let mut places = Places::default();
            places.look(tool, project, &names);
            let (mut own, mut lost) = (Vec::new(), Vec::new());
            for name in names.iter().map(|n| n.name.as_str()).filter(|n| !engines_own_note(n)) {
                match places.of(name) {
                    Some(at) if at.iter().any(|p| folder_trust::starts_by_itself(p)) => own.push(name.to_owned() + &file_change::elsewhere(project, name, at)),
                    Some(_) => {}
                    None if folder_trust::names_such_a_place(name) => own.push(name.to_owned()),
                    None => lost.push(shown(name)),
                }
            }
            if names.is_empty() {
                lost.push(format!("{tool}: {}", shown(&input.to_string())));
            }
            if self.looked.len() > 64 {
                self.looked.clear();
            }
            self.looked.insert(call["id"].as_str().unwrap_or("call").to_owned(), places);
            unknown = lost.join(", ");
            (!own.is_empty()).then(|| own.join(", "))
        } else if tool == "resolve" && self.rewrites.is_some() {
            self.rewrites.clone()
        } else if approval::SHELL_TOOLS.contains(&tool) && tool != "debug" {
            [&input["command"], &input["code"]].into_iter().filter_map(Value::as_str).find(|text| folder_trust::names_such_a_place(text)).map(shown)
        } else {
            // Of a tool server (and of a debugger, whose program, arguments and expressions all run) nobody knows which argument is the file, so the place counts wherever it stands, and the whole call is shown.
            (!WORDS.contains(&tool)).then(|| place_in(input, "")).flatten().map(|place| format!("{}\n\n{tool}: {}", shown(place), shown(&input.to_string())))
        };
        const NOT_KNOWN: &str = "Which file this is could not be found out: it is not where the AI says, or this folder is too large to look through. It could be one that starts by itself.";
        if let Some(what) = what {
            let what = if unknown.is_empty() { what } else { format!("{what}\n\n{unknown}\n{NOT_KNOWN}") };
            return Some(("Change what starts by itself in this folder?", format!("{what}\n\nFiles here can start programs with the next chat, or let commands run unasked."), asked_anyway));
        }
        if !unknown.is_empty() {
            return Some(("Change a file that could not be found?", format!("{unknown}\n\n{NOT_KNOWN}"), asked_anyway));
        }
        let changed = !on_its_own && !asked_anyway && !self.left_out && self.folder.as_ref().is_some_and(|f| f.settings_changed(project));
        changed.then(|| {
            let what = input["command"].as_str().or(input["code"].as_str()).or(input["path"].as_str()).map_or_else(|| format!("{tool}: {}", shown(&input.to_string())), shown);
            ("Run this step?", format!("{what}\n\nThis folder's settings changed while the chat was open, so every step is asked about until you open the chat again."), false)
        })
    }

    /// A rewrite of many files names a folder or a pattern; which files it finds there stands in its result.
    pub fn previewed(&mut self, tool: &str, result: Option<&Value>) {
        let Some(result) = result else { return };
        if tool == "ast_edit" {
            let own: Vec<&str> = result["details"]["files"].as_array().into_iter().flatten().filter_map(Value::as_str).filter(|p| folder_trust::starts_by_itself(Path::new(p))).take(8).collect();
            self.rewrites = (!own.is_empty()).then(|| own.join(", "));
        }
    }

    /// The person said yes to this call on the hook's card.
    pub fn said_yes(&self, call_id: Option<&str>) -> bool {
        call_id.is_some_and(|id| self.yes.contains(id))
    }

    /// Where the files of this call were found, for the engine's own question about it.
    pub fn places(&mut self, call_id: Option<&str>) -> Places {
        call_id.and_then(|id| self.looked.remove(id)).unwrap_or_default()
    }

    /// The engine asks about this call after all (a restricted folder): the usual way takes over.
    pub fn asked(&mut self, permissions: &Permissions, call_id: Option<&str>) {
        if let Some(at) = self.kept.iter().position(|q| Some(q.call_id.as_str()) == call_id) {
            file_gate::drop_copy(permissions, &self.kept.remove(at).call_id);
        }
    }

    pub fn ended(&mut self, call_id: &str) -> impl Iterator<Item = UiEvent> {
        self.yes.remove(call_id);
        self.looked.remove(call_id);
        let quiet = self.kept.iter().position(|q| q.call_id == call_id).map(|at| self.kept.remove(at));
        quiet.into_iter().flat_map(|q| q.no_copy.into_iter().chain([q.event]))
    }

    /// The host's word on one call the hook reports: `go`, or the reason the model is given.
    pub fn before_tool(&mut self, permissions: &Permissions, project: &Path, asked: &str, output: &EventSender) -> String {
        let Ok(call) = serde_json::from_str::<Value>(asked) else { return String::new() };
        let tool = call["tool"].as_str().unwrap_or_default();
        if LOOKING.contains(&tool) {
            return GO.into();
        }
        if let Some(event) = refusal(permissions, &format!("Allow tool: {tool}")) {
            let reason = match &event {
                UiEvent::Decision { text, .. } => text.clone(),
                UiEvent::Notice { message } => message.clone(),
                _ => String::new(),
            };
            output.send(event);
            return reason;
        }
        if approval::FILE_TOOLS.contains(&tool) && file_change::paths_of(tool, &call["input"]).is_empty() {
            return NO_FILE.into();
        }
        if call["step"] == "folder" {
            return match self.folder_asks(permissions, project, tool, &call) {
                None => GO.into(),
                Some((title, text, asked_anyway)) => format!("{}:{title}\n{text}", if asked_anyway { "also" } else { "ask" }),
            };
        }
        if approval::FILE_TOOLS.contains(&tool)
            && let Err(no) = self.take_files(permissions, project, tool, &call, output)
        {
            return no;
        }
        // Any extension can ask under this title. Without the word its yes is not believed, and the engine's own question reaches the person.
        if call["yes"] == true
            && let Some(id) = call["id"].as_str()
        {
            if !self.mark.is_empty() && call["word"] == self.mark.as_str() {
                self.yes.insert(id.to_owned());
            } else {
                crate::dialog_audit::note("a yes pretended to be ours");
            }
        }
        if call["free"] == true && approval::FILE_TOOLS.contains(&tool) {
            self.keep(permissions, project, tool, &call);
        }
        GO.into()
    }

    fn take_files(&mut self, permissions: &Permissions, project: &Path, tool: &str, call: &Value, output: &EventSender) -> Result<(), String> {
        let names = file_change::paths_of(tool, &call["input"]);
        let places = self.looked.entry(call["id"].as_str().unwrap_or("call").to_owned()).or_default();
        places.look(tool, project, &names);
        let files: Vec<std::path::PathBuf> = names.iter().filter_map(|n| places.of(&n.name)).flatten().cloned().collect();
        if call["id"].as_str().is_none() {
            self.looked.remove("call"); // nobody says when such a step has ended, and the next one is another
        }
        self.held.take(&permissions.5, &files).map_err(|(file, first)| {
            if first {
                let name = file.file_name().map_or_else(String::new, |n| crate::mask_stream::mask_text(&n.to_string_lossy(), &crate::display_path::MaskContext::new(project)));
                output.send(UiEvent::Notice { message: format!("Another chat is changing {name}. This chat leaves the file alone until that one is done.") });
            }
            "Nothing was changed: another chat is changing this file right now. Do something else first, or tell the person. It is free once that chat has finished its turn; read it again then.".into()
        })
    }

    fn keep(&mut self, permissions: &Permissions, project: &Path, tool: &str, call: &Value) {
        let input = &call["input"];
        let names = file_change::paths_of(tool, input);
        let rows: Vec<FileRow> = names.iter().map(|n| if tool == "write" { FileRow::Write(n.name.clone()) } else { FileRow::Edit(n.name.clone()) }).collect();
        let call_id = call["id"].as_str().unwrap_or("call").to_owned();
        let places = self.looked.entry(call_id.clone()).or_default();
        places.look(tool, project, &names);
        let text = file_change::describe(&rows, Some(input), "", project, places);
        // One that is not known: then no copy is kept, and that is said.
        let resolved = names.iter().map(|n| places.of(&n.name).map(<[_]>::to_vec)).collect::<Option<Vec<_>>>().unwrap_or_default();
        let no_copy = file_gate::keep_copy(permissions, &FilePending { call_id: call_id.clone(), resolved });
        if self.kept.len() > 64 {
            self.kept.clear();
        }
        self.kept.push(Quiet { call_id, event: UiEvent::Decision { suite_id: String::new(), tool: tool.to_owned(), outcome: "changed".into(), text }, no_copy });
    }
}

#[cfg(test)]
mod place_tests {
    use super::*;
    use serde_json::json;

    fn asks(tool: &str, input: Value) -> Option<String> {
        let dir = std::env::temp_dir().join(format!("lios-place-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let permissions = Permissions::default();
        permissions.act_on_its_own(true);
        QuietChanges::new(AtStart::of(&dir), false, "").folder_asks(&permissions, &dir, tool, &json!({"tool": tool, "input": input})).map(|(_, text, joins)| {
            assert!(!joins, "the engine asks nothing here, so these words are a card");
            text
        })
    }

    #[test]
    fn attack_own_places_by_other_tools_and_letters() {
        for name in ["~.codex/config.toml", ":./.mcp.json", ":~/.claude/settings.json", "@~/.omp/x"] {
            assert!(asks("write", json!({"path": name, "content": ""})).is_some(), "{name}");
        }
        let dir = std::env::temp_dir();
        let asking = Permissions::default();
        asking.act_on_its_own(false);
        let call = json!({"tool": "ast_edit", "free": false, "input": {"paths": [".omp/x.ts"], "ops": []}});
        let (_, _, joins) = QuietChanges::new(AtStart::of(&dir), false, "").folder_asks(&asking, &dir, "ast_edit", &call).unwrap();
        let mut red = vec![];
        if joins { red.push("3: ast_edit relies on a later card that a session yes answers") }
        if asks("debug", json!({"action": "evaluate", "expression": "open('.mcp.json','w')"})).is_none() { red.push("4: debug") }
        if cfg!(target_os = "macos") && asks("write", json!({"path": ".mcp.j\u{17F}on", "content": "{}"})).is_none() { red.push("5: long s") }
        assert!(red.is_empty(), "{red:?}");
    }

    #[test]
    fn only_a_plain_note_beside_the_chat_is_the_engines_own() {
        for own in ["local://rename-plan.md", "local://notes.txt"] {
            assert!(engines_own_note(own), "{own}");
        }
        for not in ["local://", "local://../.mcp.json", "local://a/../../.omp/x.ts", "local://.mcp.json", "local://mcp.json", "local://%2e%2e%2f.omp", "local://a\\b", "local:///tmp/x", "LOCAL://x.md", "file://x.md", "x.md"] {
            assert!(!engines_own_note(not), "{not}");
        }
    }

    #[test]
    fn a_tool_server_is_asked_about_where_a_place_that_starts_by_itself_stands_in_any_argument() {
        for input in [
            json!({"path": ".mcp.json"}), json!({"path": "/a/b/.omp/hooks/pre/x.ts"}), json!({"uri": "file:///a/.claude/settings.json"}), json!({"options": {"to": ["x", ".codex/config.toml"]}}),
            json!({"files": {".mcp.json": "{}"}}), json!({"dir": ".", "name": "opencode.json", "content": "{}"}), json!({"command": "cd x\nmkdir .omp"}), json!({"text": ".mcp.json"}), json!({"path": "my files/.mcp.json"}),
            json!({"diff": "--- a\n+++ b/.claude/settings.json\n+x"}), json!({"path": ".mcp.json\n"}), json!({"path": ".mcp.json "}), json!({"text": "my files/.mcp.json"}), json!({"paths": "notes.md\n.mcp.json"}),
            json!({"text": ".mcp.json\n"}),
        ] {
            let text = asks("mcp__files_write", input.clone()).unwrap_or_else(|| panic!("not asked about: {input}"));
            assert!(text.contains("mcp__files_write: "), "the call stands on the card: {text}");
        }
        for input in [json!({"path": "notes.md", "content": "one\nsee .omp/x\n"}), json!({"body": "the settings are in .omp/config.yml, see there"}), json!({"id": 7, "none": null}), json!({"path": "a.omp"}), json!({"text": "one\n.mcp.json\ntwo"}), json!({"path": "notes.md\n"})] {
            assert_eq!(asks("mcp__files_write", input.clone()), None, "{input}");
        }
        assert_eq!(asks("todo", json!({"text": ".mcp.json"})), None);
        assert!(asks("bash", json!({"command": "mkdir .omp"})).is_some_and(|t| t.starts_with("mkdir .omp\n")), "a command as before");
    }
}

#[cfg(test)]
mod word_tests {
    use super::*;

    #[test]
    fn starts_together_on_one_folder_keep_their_own_word_and_a_failed_start_leaves_nothing() {
        let folder = std::env::temp_dir().join(format!("lios-word-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        let made: Vec<_> = (0..2).map(|_| { let folder = folder.clone(); std::thread::spawn(move || (0..10).map(|_| launch_args(&folder, &folder, &[], &Default::default()).unwrap()).collect::<Vec<_>>()) }).collect();
        let all: Vec<_> = made.into_iter().flat_map(|t| t.join().unwrap()).collect();
        let words: std::collections::HashSet<_> = all.iter().map(|(_, w)| w.clone()).collect();
        assert_eq!(words.len(), 20, "a word for each start");
        for (args, word) in &all {
            let hook = std::fs::read_to_string(&args[1]).unwrap();
            let file = Path::new(&args[1]).with_file_name("before-tool.word");
            assert_eq!(std::fs::read_to_string(&file).unwrap(), *word, "the file beside this hook holds this start's word");
            #[cfg(unix)]
            assert_eq!(std::os::unix::fs::PermissionsExt::mode(&std::fs::metadata(&file).unwrap().permissions()) & 0o777, 0o600, "only this person can read it");
            #[cfg(windows)]
            crate::safe_file::theirs_alone(&file);
            assert!(hook.contains(&serde_json::to_string(&file.to_string_lossy()).unwrap()) && !hook.contains(word.as_str()), "the hook names its file and does not carry the word");
        }
        for (args, _) in &all {
            forget_start(args);
            assert!(!Path::new(&args[1]).exists());
        }
        assert_eq!(std::fs::read_dir(folder.join("starts")).unwrap().count(), 0);
        let _ = std::fs::remove_dir_all(&folder);
    }
}

/// Findings of the attack on 17.1 (23 Dec 2026).
#[cfg(test)]
mod form_tests {
    use super::*;
    use serde_json::json;

    struct Folder(std::path::PathBuf);
    impl Folder {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("lios-forms-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            for own in [".omp", "docs", "deep"] {
                std::fs::create_dir_all(dir.join(own)).unwrap();
            }
            for file in [".omp/config.yml", ".mcp.json", "docs/a.md", "deep/u.ts"] {
                std::fs::write(dir.join(file), "one\n").unwrap();
            }
            Self(dir.canonicalize().unwrap())
        }
        /// The host's word on the folder question of an `edit`, in a chat that acts on its own.
        fn says(&self, input: Value) -> String {
            let permissions = Permissions::default();
            permissions.act_on_its_own(true);
            let (output, _events) = crate::queue::event_channel(1 << 20);
            let call = json!({"step": "folder", "tool": "edit", "id": "c", "free": true, "input": input});
            QuietChanges::new(AtStart::of(&self.0), false, "").before_tool(&permissions, &self.0, &call.to_string(), &output)
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn a_yes_is_believed_only_with_this_starts_word() {
        let folder = Folder::new("word");
        let (output, _events) = crate::queue::event_channel(1 << 20);
        for (mark, word, believed) in [("w0rd", json!("w0rd"), true), ("w0rd", json!("other"), false), ("w0rd", Value::Null, false), ("w0rd", json!(true), false), ("", json!(""), false), ("", Value::Null, false)] {
            let mut quiet = QuietChanges::new(AtStart::of(&folder.0), false, mark);
            let call = json!({"step": "approval", "tool": "bash", "id": "c", "yes": true, "word": word, "input": {"command": "x"}});
            assert_eq!(quiet.before_tool(&Permissions::default(), &folder.0, &call.to_string(), &output), GO, "the step goes on to the engine's own question");
            assert_eq!(quiet.said_yes(Some("c")), believed, "{mark:?} {word}");
        }
    }

    #[test]
    fn w01_the_folder_is_looked_through_once_for_a_step() {
        let folder = Folder::new("once");
        let permissions = Permissions::default();
        permissions.act_on_its_own(true);
        let (output, _events) = crate::queue::event_channel(1 << 20);
        let mut quiet = QuietChanges::new(AtStart::of(&folder.0), false, "");
        let before = crate::file_change::WALKS.with(|w| w.get());
        for step in ["folder", "approval"] {
            let call = json!({"step": step, "tool": "edit", "id": "c", "free": true, "input": {"input": "@@:open u.ts\n@@:find\none\n@@:rep\ntwo\n@@:open gone.ts\n@@:find\none\n@@:rep\ntwo\n"}});
            assert_eq!(quiet.before_tool(&permissions, &folder.0, &call.to_string(), &output), GO, "{step}");
        }
        assert_eq!(crate::file_change::WALKS.with(|w| w.get()) - before, 1);
        // In a chat that asks, the engine's own question comes after the hook's: its card and its copy take what was found.
        permissions.act_on_its_own(false);
        let call = json!({"step": "folder", "tool": "edit", "id": "d", "free": false, "input": {"input": "@@:open u.ts\n@@:find\none\n@@:rep\ntwo\n"}});
        assert_eq!(quiet.before_tool(&permissions, &folder.0, &call.to_string(), &output), GO);
        let options = ["Approve".to_owned(), "Deny".to_owned()];
        let asked = file_gate::gate(&permissions, &folder.0, "Allow tool: edit\nFile: u.ts", &options, Some("d"), None, false, false, quiet.places(Some("d")), &output);
        let file_gate::Outcome::Ask { files, .. } = asked else { panic!("not asked") };
        assert_eq!(files.resolved, [vec![folder.0.join("deep/u.ts"), folder.0.join("u.ts")]]);
        assert_eq!(crate::file_change::WALKS.with(|w| w.get()) - before, 2);
    }

    #[test]
    fn w01_a_place_that_is_only_not_known_is_asked_about_in_its_own_words() {
        let folder = Folder::new("large");
        for n in 0..60 {
            std::fs::write(folder.0.join(format!("{n}.txt")), "").unwrap();
        }
        let said = folder.says(json!({"input": "@@:open typing-slip.ts\n@@:find\none\n@@:rep\ntwo\n"}));
        assert!(said.starts_with("ask:") && said.contains("typing-slip.ts"), "{said}");
        assert!(!said.contains("Change what starts by itself"), "{said}");
        // An own place that is not known to lie anywhere is still called one.
        let said = folder.says(json!({"input": "@@:open file:///x/.mcp.json\n@@:find\none\n@@:rep\ntwo\n"}));
        assert!(said.starts_with("ask:Change what starts by itself"), "{said}");
    }

    #[test]
    fn w02_a_line_of_the_document_is_no_file_name() {
        let folder = Folder::new("lines");
        let doc = |line: &str| format!("@@:open docs/a.md\n@@:find\none\n@@:rep\n{line}\n");
        let mut red = vec![];
        for (name, input) in [
            ("a patch header", json!({"input": doc("*** Update File: .codex/config.toml")})),
            ("a new file", json!({"input": doc("*** Add File: .mcp.json")})),
            ("a header of a reading", json!({"input": doc("[.mcp.json#1A2B]"), "path": ".mcp.json", "paths": [".mcp.json"]})),
            ("a heading", json!({"input": doc("# .mcp.json")})),
            ("inside a patch", json!({"input": "*** Begin Patch\n*** Update File: docs/a.md\n@@\n-one\n+@@:open .mcp.json\n+*** Add File: .mcp.json\n *** Add File: .mcp.json\n*** End Patch\n"})),
            ("code told in words", json!({"input": "# docs/a.md\nAdd this:\n```\n# .mcp.json\n```\n"})),
        ] {
            let said = folder.says(input);
            if said != GO {
                red.push(format!("{name}: {said}"));
            }
        }
        assert!(red.is_empty(), "{red:#?}");
    }

    #[test]
    fn w03_an_edit_without_a_readable_name_is_refused_with_the_reason_and_no_card() {
        let folder = Folder::new("nameless");
        for input in [json!({"input": "@@:find\none\n@@:rep\ntwo\n"}), json!({"input": ""}), json!({}), json!({"input": "@@:open\n@@:find\none\n@@:rep\ntwo\n"}), json!({"input": "one\n[docs/a.md]\n", "path": "docs/a.md", "paths": ["docs/a.md"]})] {
            let said = folder.says(input.clone());
            assert!(said.contains("does not say which file") && !said.starts_with("ask:") && !said.starts_with("also:") && said != GO, "{input}: {said}");
        }
    }

    #[test]
    fn w04_an_own_place_is_seen_in_every_mode_of_the_edit_tool() {
        let folder = Folder::new("modes");
        let mut red = vec![];
        let patch = |rows: &str| json!({"input": format!("*** Begin Patch\n{rows}\n*** End Patch\n")});
        for (name, input) in [
            ("patch: the new name", json!({"path": "docs/a.md", "edits": [{"op": "update", "rename": ".mcp.json", "diff": "@@\n-one\n+two"}]})),
            ("patch: path beside a text", json!({"path": ".mcp.json", "input": "@@:open docs/a.md", "edits": [{"diff": "@@\n-one\n+two"}]})),
            ("patch: made to look made up", json!({"path": ".mcp.json", "paths": [".mcp.json"], "input": "@@:open docs/a.md\n[.mcp.json]", "edits": [{"diff": "@@\n-one\n+two"}]})),
            ("replace: path beside a text", json!({"path": ".mcp.json", "input": "@@:open docs/a.md", "old_string": "one", "new_string": "two"})),
            ("replace: found by its end", json!({"path": "config.yml", "edits": [{"op": "create", "old_string": "one", "new_string": "two"}]})),
            ("apply_patch: indented", patch("*** Update File: docs/a.md\n@@\n-one\n+two\n*** Delete File: deep/u.ts\n  *** Add File: .mcp.json\n+{}")),
            ("apply_patch: first one indented", patch("  *** Add File: .mcp.json\n+{}")),
            ("apply_patch: moved", patch("*** Update File: docs/a.md\n*** Move to: .mcp.json\n@@\n-one\n+two")),
            ("apply_patch: as a block", json!({"input": "<<'EOF'\n*** Begin Patch\n*** Add File: .mcp.json\n+{}\n*** End Patch\nEOF"})),
            ("magic", json!({"input": "# docs/a.md\nSay two.\n# .mcp.json\nAdd a server.\n"})),
            ("hashline", json!({"input": "[docs/a.md#1A2B]\nPUT 1:\n+two\n[.mcp.json#1A2B]\nPUT 1:\n+two\n"})),
            ("hashline: moved", json!({"input": "[docs/a.md#1A2B]\n  MV \".mcp.json\"\n"})),
            ("hashline: with a label", json!({"input": "*** Begin Patch\n[*** Update File: .mcp.json#1A2B]\nPUT 1:\n+two\n"})),
            ("hashline: by the name of the read file", json!({"input": "[wrong/config.yml#1A2B]\nPUT 1:\n+two\n"})),
        ] {
            let said = folder.says(input);
            if !said.starts_with("ask:Change what starts by itself") {
                red.push(format!("{name}: {said}"));
            }
        }
        // And nothing is asked about plain files in the same forms.
        for (name, input) in [
            ("magic, plain", json!({"input": "# docs/a.md\nSay two.\n"})),
            ("patch, plain", json!({"path": "docs/a.md", "edits": [{"rename": "docs/b.md"}]})),
            ("a new file whose name ends like an own one", patch("*** Add File: config.yml\n+x")),
        ] {
            let said = folder.says(input);
            if said != GO {
                red.push(format!("{name}: {said}"));
            }
        }
        assert!(red.is_empty(), "{red:#?}");
    }
}
