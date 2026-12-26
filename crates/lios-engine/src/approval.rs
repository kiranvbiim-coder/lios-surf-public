//! Which tool approvals the host answers itself and which it puts in front of the person.
//!
//! The policy is the engine's own, as omp runs it: "acting on its own" approves, "asking before changes" shows the engine's card,
//! "read-only" refuses. No path is judged: the engine reads and writes anywhere the person's account can.

/// How strictly the app answers the engine's permission prompts on the person's behalf.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PermissionMode {
    /// Approve everything, so no approval screen ever appears.
    Auto,
    /// Free inside the project folder; ask for commands and anything outside it.
    Project,
    /// Ask for every change and command.
    AskAll,
    /// Read-only: every change and command is refused, so the AI can only look and plan.
    Plan,
}

/// The mode, shared between the window and the engine's prompt handling so a change applies at once.
#[derive(Debug, Clone)]
pub struct Permissions(
    std::sync::Arc<std::sync::atomic::AtomicU8>,
    std::sync::Arc<std::sync::RwLock<crate::govern::Governance>>,
    /// Whether the next conversation may have the engine's command tool (Developer mode on and allowed). Read once, when
    /// an engine starts; changing it never reaches a conversation that is already running.
    std::sync::Arc<std::sync::atomic::AtomicBool>,
    /// The AI usage limit the next engine is started with (`--warn-cost` / `--max-cost`). Read once at start, like the line above.
    std::sync::Arc<std::sync::Mutex<crate::usage_caps::UsageCaps>>,
    /// Team mode of the chat being launched ([`Permissions::with_team_mode`]). Read once at start.
    std::sync::Arc<std::sync::Mutex<Option<crate::team::TeamMode>>>,
    /// Which chat has which file.
    pub(crate) crate::busy_files::Busy,
    /// Nobody watches the chat being launched ([`Permissions::unwatched`]). Read once at start.
    bool,
);

impl Default for Permissions {
    /// The engine's own default: it acts without asking. The person may choose more care.
    fn default() -> Self {
        let p = Self(std::sync::Arc::default(), std::sync::Arc::default(), std::sync::Arc::default(), std::sync::Arc::default(), std::sync::Arc::default(), Default::default(), false);
        p.set(PermissionMode::Auto);
        p
    }
}

impl Permissions {
    /// What the host knows about Suites, the autonomy level and the read-only switch; read at every approval.
    pub fn governance(&self) -> crate::govern::Governance {
        // Also after somebody fell over while holding it: a default would lift "Pause the AI".
        self.1.read().unwrap_or_else(std::sync::PoisonError::into_inner).clone()
    }

    /// The host's decision for one Suite approval request: reads and changes go through (a change is reported and can be undone);
    /// only Pause AI and the product licence refuse.
    pub fn govern(&self, prompt: &str) -> crate::govern::Governed {
        crate::govern::govern(prompt, &self.governance())
    }

    /// Keeps a copy of the Suite's data before a change (best effort: a full disk must not block the person's yes). `false`: there is none.
    pub fn snapshot_for(&self, suite_id: &str, step: &str) -> bool {
        self.governance().profile.is_some_and(|profile| profile.snapshot_before_change(suite_id, step).is_ok())
    }

    /// Replaces what the host knows, and brings the permission mode in line with the person's autonomy choice, so there is
    /// one truth: "Acting on its own" means mode Auto, "Asking before changes" never leaves the mode on Auto.
    pub fn set_governance(&self, governance: crate::govern::Governance) {
        let (autonomy, talk_only) = (governance.autonomy, governance.talk_only);
        *self.1.write().unwrap_or_else(std::sync::PoisonError::into_inner) = governance;
        match (autonomy, self.get()) {
            _ if talk_only => self.set(PermissionMode::Plan),
            (crate::govern::Autonomy::Auto, _) => self.set(PermissionMode::Auto),
            (crate::govern::Autonomy::Ask, PermissionMode::Auto | PermissionMode::Plan) => self.set(PermissionMode::Project),
            _ => {}
        }
    }

    /// What the engine will actually do at the next approval, read from the state the approval code reads: acting on its own
    /// only when both the autonomy choice and the permission mode say so. The window's label comes from here, never from
    /// what it last asked for.
    pub fn level(&self) -> crate::govern::Autonomy {
        let autonomy = self.governance().autonomy;
        if autonomy == crate::govern::Autonomy::Auto && self.get() == PermissionMode::Auto {
            crate::govern::Autonomy::Auto
        } else {
            crate::govern::Autonomy::Ask
        }
    }

    /// The mode the approvals use: "Run automatically" counts only when the autonomy choice agrees, so the engine can never
    /// act on its own while the window says it asks.
    pub fn effective_mode(&self) -> PermissionMode {
        match (self.get(), self.governance().autonomy) {
            (PermissionMode::Auto, crate::govern::Autonomy::Ask) => PermissionMode::Project,
            (mode, _) => mode,
        }
    }

    /// Both halves of "Acting on its own" at once (the window's choice, saved by the host, arrives through `set_governance`).
    pub fn act_on_its_own(&self, on: bool) {
        let autonomy = if on { crate::govern::Autonomy::Auto } else { crate::govern::Autonomy::Ask };
        self.1.write().unwrap_or_else(std::sync::PoisonError::into_inner).autonomy = autonomy;
        self.set(if on { PermissionMode::Auto } else { PermissionMode::Project });
    }

    /// The words for [`Self::level`].
    pub fn level_label(&self) -> &'static str {
        match self.level() {
            crate::govern::Autonomy::Auto => "Acting on its own",
            crate::govern::Autonomy::Ask => "Asking before changes",
        }
    }

    /// The autonomy choice a permission mode implies (what gets saved when the person picks a mode).
    pub fn autonomy_for(mode: PermissionMode) -> crate::govern::Autonomy {
        if mode == PermissionMode::Auto { crate::govern::Autonomy::Auto } else { crate::govern::Autonomy::Ask }
    }

    /// Developer mode is on and allowed: engines started from now on get the command tool. Does not change a running engine.
    pub fn set_shell_for_new_chats(&self, on: bool) {
        self.2.store(on, std::sync::atomic::Ordering::SeqCst);
    }

    pub fn shell_for_new_chats(&self) -> bool {
        self.2.load(std::sync::atomic::Ordering::SeqCst)
    }

    /// The usage limit engines started from now on get. Does not change a running engine (the engine reads its limit at start).
    pub fn set_usage_caps(&self, caps: crate::usage_caps::UsageCaps) {
        *crate::safe_file::hold(&self.3) = caps;
    }

    pub fn usage_caps(&self) -> crate::usage_caps::UsageCaps {
        *crate::safe_file::hold(&self.3)
    }

    /// The same live controls with this chat's own Team mode: one launch's setting never reaches another chat's.
    pub fn with_team_mode(&self, team: Option<crate::team::TeamMode>) -> Self {
        let mut own = self.clone();
        own.4 = std::sync::Arc::new(std::sync::Mutex::new(team));
        own
    }

    /// The same for a chat that nobody watches: no other chat can reach it, and it reaches none.
    pub fn unwatched(&self) -> Self {
        let mut own = self.clone();
        own.6 = true;
        own
    }

    pub fn is_unwatched(&self) -> bool {
        self.6
    }

    pub fn team_mode(&self) -> Option<crate::team::TeamMode> {
        *crate::safe_file::hold(&self.4)
    }

    pub fn get(&self) -> PermissionMode {
        match self.0.load(std::sync::atomic::Ordering::SeqCst) {
            0 => PermissionMode::Project,
            1 => PermissionMode::AskAll,
            2 => PermissionMode::Plan,
            _ => PermissionMode::Auto,
        }
    }

    pub fn set(&self, mode: PermissionMode) {
        let value = match mode {
            PermissionMode::Project => 0,
            PermissionMode::AskAll => 1,
            PermissionMode::Plan => 2,
            PermissionMode::Auto => 3,
        };
        self.0.store(value, std::sync::atomic::Ordering::SeqCst);
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Decision {
    /// Answer the prompt with this option, without asking.
    Approve(String),
    Ask,
    /// Refuse without asking: the option to answer with.
    Deny(String),
}

/// The labels the engine uses for "approve this one call".
const ONCE_LABELS: [&str; 2] = ["Approve", "Approve Once"];

/// The engine's tool names that run a command on this computer: their approval card shows the command, masked for secrets only.
pub const SHELL_TOOLS: [&str; 4] = ["bash", "shell", "eval", "debug"];

/// The tool a prompt is about (`Allow tool: <name>` on its first line).
pub fn tool_of_prompt(prompt: &str) -> Option<&str> {
    prompt.lines().next()?.strip_prefix("Allow tool: ")
}

/// The engine asks because the call touches a folder the person restricted (`tools.restrictedFolders`): only the person answers that, whatever the mode
/// (pin `tools/approval.ts` `restrictedFolderReason`, on the header row after the tool and its origin).
pub fn is_restricted(prompt: &str) -> bool {
    prompt.lines().skip(1).find(|l| !l.starts_with("Origin: ")).is_some_and(|l| l.starts_with("Reason: Restricted folder: "))
}

/// What the host answers for one approval ([`decide_for`]), with the person's restricted folders above every mode.
pub fn decide(mode: PermissionMode, prompt: &str, options: &[String]) -> Decision {
    if is_restricted(prompt) { Decision::Ask } else { decide_for(mode, options) }
}

/// The subject of the engine's session answer (`Approve <subject> for this session`, pin `tools/approval.ts` `buildApprovalPrompt`). The engine
/// offers it only on prompts its approval mode raised, never on a critical command or an explicit prompt rule.
pub fn session_subject(option: &str) -> Option<&str> {
    option.strip_prefix("Approve ")?.strip_suffix(" for this session")
}

/// The answer that approves this one call.
pub fn once_label(options: &[String]) -> Option<&String> {
    options.iter().find(|o| ONCE_LABELS.contains(&crate::ui_event::plain_text(o).as_str()))
}

pub(crate) fn deny_label(options: &[String]) -> Option<&String> {
    options.iter().find(|o| is_deny(o))
}

/// The answer of a permission that is a no. Every other one is a yes, whatever its words are.
pub(crate) fn is_deny(option: &str) -> bool {
    crate::ui_event::plain_text(option).trim().eq_ignore_ascii_case("deny")
}

/// What the host answers for one approval the engine asked about, under a mode. Any tool follows the mode alike: acting on its own
/// approves, read-only refuses, and the careful modes put the engine's own card in front of the person. No tool is judged by the
/// path it names: the engine reads and writes wherever the person's account can. Looking at files never reaches here: the engine does
/// not ask before it reads.
pub fn decide_for(mode: PermissionMode, options: &[String]) -> Decision {
    match mode {
        PermissionMode::Plan => deny_label(options).map_or(Decision::Ask, |l| Decision::Deny(l.clone())),
        PermissionMode::AskAll | PermissionMode::Project => Decision::Ask,
        PermissionMode::Auto => options
            .iter()
            .find(|o| ONCE_LABELS.contains(&o.as_str()))
            .or_else(|| {
                options.iter().find(|o| {
                    let l = o.to_ascii_lowercase();
                    l.starts_with("approve") || l.starts_with("allow") || l == "yes"
                })
            })
            .map_or(Decision::Ask, |label| Decision::Approve(label.clone())),
    }
}

/// `Path: <p>` followed by the content block, which is not parsed.
fn write_targets(rest: &[&str]) -> Option<Vec<String>> {
    let first = rest.first()?.strip_prefix("Path: ")?;
    rest.get(1)?
        .starts_with("Content:")
        .then(|| vec![first.to_owned()])
}

/// The engine's tools that change files. The host answers them itself (see `file_gate`).
pub const FILE_TOOLS: [&str; 2] = ["write", "edit"];

/// One file a `write` or `edit` approval prompt names.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FileRow {
    /// `write`: create or overwrite this file.
    Write(String),
    /// `edit`: change this file in place.
    Edit(String),
    Move(String, String),
    Delete(String),
}

impl FileRow {
    pub fn paths(&self) -> Vec<&str> {
        match self {
            Self::Write(p) | Self::Edit(p) | Self::Delete(p) => vec![p],
            Self::Move(from, to) => vec![from, to],
        }
    }
}

/// Every file a `write` or `edit` prompt names, or `None` when any part of the prompt is not understood. The caller then lets the person decide.
/// The one-line reason the engine gives for asking is not a file.
pub fn file_rows(prompt: &str) -> Option<Vec<FileRow>> {
    let mut lines = prompt.lines();
    let tool = lines.next()?.strip_prefix("Allow tool: ")?;
    let rest: Vec<&str> = lines.collect();
    let rest = match rest.first() {
        Some(reason) if reason.starts_with("Reason: ") => &rest[1..],
        _ => &rest[..],
    };
    match tool {
        "write" => write_targets(rest).map(|paths| paths.into_iter().map(FileRow::Write).collect()),
        "edit" => {
            let mut rows = Vec::new();
            for line in rest {
                if let Some(path) = line.strip_prefix("File: ") {
                    rows.push(FileRow::Edit(path.to_owned()));
                } else if let Some(path) = line.strip_prefix("Delete: ") {
                    rows.push(FileRow::Delete(path.to_owned()));
                } else {
                    let (from, to) = line.strip_prefix("Move: ")?.split_once(" → ")?;
                    rows.push(FileRow::Move(from.to_owned(), to.to_owned()));
                }
            }
            (!rows.is_empty()).then_some(rows)
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_tool_follows_the_mode_alone_and_the_path_it_names_never_matters() {
        let options = vec!["Approve".to_owned(), "Deny".to_owned()];
        assert_eq!(decide_for(PermissionMode::Auto, &options), Decision::Approve("Approve".into()), "acting on its own approves");
        assert_eq!(decide_for(PermissionMode::Project, &options), Decision::Ask, "asking before changes shows the card");
        assert_eq!(decide_for(PermissionMode::AskAll, &options), Decision::Ask);
        assert_eq!(decide_for(PermissionMode::Plan, &options), Decision::Deny("Deny".into()), "read-only refuses");
        let cached = ["Approve Once", "Always Approve", "Deny"].map(String::from).to_vec();
        assert_eq!(decide_for(PermissionMode::Auto, &cached), Decision::Approve("Approve Once".into()));
        assert_eq!(Permissions::default().get(), PermissionMode::Auto, "the default is the engine's own: it acts without asking");
    }

    #[test]
    fn a_file_prompt_is_read_into_rows_for_the_words_on_the_card() {
        assert_eq!(file_rows("Allow tool: write\nPath: /etc/x\nContent:\nhi"), Some(vec![FileRow::Write("/etc/x".into())]));
        assert_eq!(
            file_rows("Allow tool: edit\nFile: ../a\nMove: b → c\nDelete: d"),
            Some(vec![FileRow::Edit("../a".into()), FileRow::Move("b".into(), "c".into()), FileRow::Delete("d".into())])
        );
        assert_eq!(file_rows("Allow tool: write\nReason: forced\nPath: a\nContent:\n"), Some(vec![FileRow::Write("a".into())]));
        assert_eq!(file_rows("Allow tool: write\nReason: forced\nand more\nPath: a\nContent:\n"), None);
    }

    /// Attack: somebody falls over while the switches are being written. "Pause the AI" must not go off by that, and must still go on.
    #[test]
    fn a_panic_under_the_switches_neither_lifts_the_pause_nor_makes_it_impossible() {
        for paused in [true, false] {
            let p = Permissions::default();
            p.set_governance(crate::govern::Governance { read_only: paused, ..Default::default() });
            std::thread::scope(|s| { let _ = s.spawn(|| { let _held = p.1.write().unwrap(); panic!("fell over while holding it"); }).join(); });
            assert!(p.1.is_poisoned());
            if !paused {
                p.set_governance(crate::govern::Governance { read_only: true, ..Default::default() });
            }
            assert!(p.governance().read_only, "paused before: {paused}");
        }
    }
}
