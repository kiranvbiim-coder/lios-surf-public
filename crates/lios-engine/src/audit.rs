//! The record of what the AI did through modules: one line per tool call into a module's servers (when, which tool, with
//! what, whether it worked, how long it took). Kept per module under `<app data>/module-audit/`, bounded (one file of up to
//! 1 MB plus the previous one). Arguments and results are cut short; this is a trail, not a copy of the data.

use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::PathBuf,
    time::{Instant, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};

use crate::{modules::Module, profile::Profile, ui_event::UiEvent};

const FILE_LIMIT_BYTES: u64 = 1024 * 1024;
const ARGS_KEPT: usize = 400;
const OUTPUT_KEPT: usize = 200;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditEntry {
    /// Milliseconds since 1970.
    pub at_ms: u64,
    pub module: String,
    pub server: String,
    pub tool: String,
    pub args: String,
    pub ok: bool,
    pub ms: u64,
    pub output: String,
    /// What the host decided for a change (`asked the person`, `changed on its own`, `refused: ...`); empty for a plain call.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub decision: String,
}

/// What the trail keeps of some text: secrets and the home folder taken out first (so a cut cannot leave half a key), then shortened.
fn keep(text: &str, limit: usize) -> String {
    cut(&crate::redact::redact(text), limit)
}

fn cut(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        return text.to_owned();
    }
    let kept: String = text.chars().take(limit).collect();
    format!("{kept}…")
}

/// The engine names a module tool `mcp__<module>_<server>_<tool>` with hyphens turned into underscores. Finds which module
/// and server own such a name; the longest matching prefix wins, so `a-b` / `c` cannot be mistaken for `a` / `b-c`.
pub fn attribute(tool_name: &str, modules: &[Module]) -> Option<(String, String, String)> {
    let mut best: Option<(usize, String, String, String)> = None;
    for module in modules {
        for server in &module.manifest.servers {
            let prefix = format!(
                "mcp__{}_{}_",
                module.manifest.id.replace('-', "_"),
                server.name.replace('-', "_")
            );
            if let Some(tool) = tool_name.strip_prefix(&prefix)
                && !tool.is_empty()
                && best.as_ref().is_none_or(|(len, ..)| prefix.len() > *len)
            {
                best = Some((
                    prefix.len(),
                    module.manifest.id.clone(),
                    server.name.clone(),
                    tool.to_owned(),
                ));
            }
        }
    }
    best.map(|(_, module, server, tool)| (module, server, tool))
}

impl Profile {
    pub fn module_audit_dir(&self) -> PathBuf {
        self.root()
            .parent()
            .unwrap_or(self.root())
            .join("module-audit")
    }

    pub fn append_audit(&self, entry: &AuditEntry) -> std::io::Result<()> {
        let dir = self.module_audit_dir();
        fs::create_dir_all(&dir)?;
        let file = dir.join(format!("{}.jsonl", entry.module));
        if fs::metadata(&file).is_ok_and(|m| m.len() >= FILE_LIMIT_BYTES) {
            fs::rename(&file, dir.join(format!("{}.1.jsonl", entry.module)))?;
        }
        let mut out = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(file)?;
        writeln!(out, "{}", serde_json::to_string(entry)?)
    }

    /// The module's latest calls, newest first.
    pub fn module_activity(&self, id: &str, limit: usize) -> Vec<AuditEntry> {
        let dir = self.module_audit_dir();
        let mut entries: Vec<AuditEntry> = Vec::new();
        for name in [format!("{id}.1.jsonl"), format!("{id}.jsonl")] {
            if let Ok(text) = fs::read_to_string(dir.join(name)) {
                entries.extend(text.lines().filter_map(|l| serde_json::from_str(l).ok()));
            }
        }
        entries.reverse();
        entries.truncate(limit);
        entries
    }
}

/// Watches a conversation's events and writes an entry when a call into a module finishes.
pub struct AuditTracker {
    profile: Profile,
    modules: Vec<Module>,
    open: HashMap<String, (Instant, String)>,
}

impl AuditTracker {
    /// Takes the installed modules as they are now (a conversation uses the set it started with).
    pub fn new(profile: &Profile) -> Self {
        let modules = profile
            .sync_modules()
            .map(|s| s.modules)
            .unwrap_or_default();
        Self {
            profile: profile.clone(),
            modules,
            open: HashMap::new(),
        }
    }

    /// Feed every event; returns the entry written when one is complete.
    pub fn observe(&mut self, event: &UiEvent) -> Option<AuditEntry> {
        match event {
            UiEvent::Decision { suite_id, tool, outcome, text } => {
                let entry = AuditEntry {
                    at_ms: SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64),
                    module: suite_id.clone(),
                    server: String::new(),
                    tool: tool.clone(),
                    args: keep(text, ARGS_KEPT),
                    ok: !outcome.starts_with("refused"),
                    ms: 0,
                    output: String::new(),
                    decision: keep(outcome, ARGS_KEPT),
                };
                crate::unwaited::or_log("write a decision to the activity record", self.profile.append_audit(&entry));
                Some(entry)
            }
            UiEvent::ToolStart { id, name, audit_args, .. }
                if attribute(name, &self.modules).is_some() =>
            {
                self.open.insert(
                    id.clone(),
                    (Instant::now(), audit_args.clone().unwrap_or_default()),
                );
                None
            }
            UiEvent::ToolEnd {
                id,
                name,
                is_error,
                audit_output: output,
                ..
            } => {
                let (started, args) = self.open.remove(id)?;
                let (module, server, tool) = attribute(name, &self.modules)?;
                let entry = AuditEntry {
                    at_ms: SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map_or(0, |d| d.as_millis() as u64),
                    module,
                    server,
                    tool,
                    args: keep(
                        &args.split_whitespace().collect::<Vec<_>>().join(" "),
                        ARGS_KEPT,
                    ),
                    ok: !is_error,
                    ms: started.elapsed().as_millis() as u64,
                    output: keep(output.as_deref().unwrap_or(""), OUTPUT_KEPT),
                    decision: String::new(),
                };
                crate::unwaited::or_log("write a step to the activity record", self.profile.append_audit(&entry)); // a full disk must not break the chat
                Some(entry)
            }
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const HIDDEN_WORD: &str = "[hidden]";
    use crate::lifecycle::InstallOptions;

    fn world(name: &str) -> (std::path::PathBuf, Profile) {
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let root =
            std::env::temp_dir().join(format!("lios-audit-{name}-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let profile = Profile::create(&root.join("profile")).unwrap();
        (root, profile)
    }

    fn install(root: &std::path::Path, profile: &Profile, id: &str, servers: &[&str]) {
        let dir = root.join(format!("src-{id}"));
        fs::create_dir_all(&dir).unwrap();
        let servers: Vec<String> = servers
            .iter()
            .map(|s| format!(r#"{{"name":"{s}","command":"python3"}}"#))
            .collect();
        fs::write(dir.join("module.json"), format!(r#"{{"schema":1,"id":"{id}","name":"M","version":"1.0.0","publisher":"P","servers":[{}]}}"#, servers.join(","))).unwrap();
        profile
            .install_module_from_folder(&dir, &InstallOptions::unsigned_ok())
            .unwrap();
    }

    fn start(id: &str, name: &str, args: &str) -> UiEvent {
        UiEvent::ToolStart {
            view: None,
            id: id.into(),
            name: name.into(),
            intent: None,
            audit_args: Some(args.into()),
        }
    }

    fn end(id: &str, name: &str, is_error: bool, output: &str) -> UiEvent {
        UiEvent::ToolEnd {
            view: None,
            id: id.into(),
            name: name.into(),
            is_error,
            audit_output: Some(output.into()),
            sources: Vec::new(),
            images: Vec::new(),
        }
    }

    #[test]
    fn tool_names_are_traced_to_the_module_and_server_that_own_them() {
        let (root, profile) = world("attr");
        install(&root, &profile, "a-b", &["c"]);
        install(&root, &profile, "fin", &["calc"]);
        let modules = profile.sync_modules().unwrap().modules;
        let who = |name: &str| attribute(name, &modules);
        assert_eq!(
            who("mcp__fin_calc_bond_price"),
            Some(("fin".into(), "calc".into(), "bond_price".into()))
        );
        // "a"/"b-c" would print as a_b_c_ too, so it cannot be installed next to "a-b"/"c" (see lifecycle tests).
        assert_eq!(who("mcp__a_b_c_x"), Some(("a-b".into(), "c".into(), "x".into())));
        assert_eq!(who("bash"), None);
        assert_eq!(who("mcp__other_calc_x"), None);
        assert_eq!(
            who("mcp__fin_calc_"),
            None,
            "a prefix with no tool is not a call"
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn secrets_never_reach_the_audit_trail() {
        let (root, profile) = world("secrets");
        install(&root, &profile, "fin", &["calc"]);
        let mut tracker = AuditTracker::new(&profile);
        let token = "lios_pi_TESTONLYnotarealtoken0123456789abcdef";
        tracker.observe(&start("1", "mcp__fin_calc_put", &format!(r#"{{"auth":"Bearer {token}","password":"hunter2","file":"/Users/quinn/Documents/plan.txt"}}"#)));
        tracker.observe(&end("1", "mcp__fin_calc_put", true, &format!("failed: api_key=sk-proj-abcdefghijklmnopqrstuvwxyz and {token}")));
        tracker.observe(&UiEvent::Decision {
            suite_id: "fin".into(), tool: "put".into(), outcome: format!("asked the person {token}"), text: format!("Send {token} to Acme"),
        });
        let written: String = profile.module_activity("fin", 10).iter().map(|e| serde_json::to_string(e).unwrap()).collect();
        for leaked in [token, "hunter2", "sk-proj-abcdefghijklmnopqrstuvwxyz", "Users/quinn"] {
            assert!(!written.contains(leaked), "the audit trail holds {leaked}: {written}");
        }
        assert!(written.contains("put") && written.contains(HIDDEN_WORD), "{written}");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_finished_call_into_a_module_is_recorded_and_other_tools_are_not() {
        let (root, profile) = world("track");
        install(&root, &profile, "fin", &["calc"]);
        let mut tracker = AuditTracker::new(&profile);
        assert_eq!(tracker.observe(&start("1", "bash", "{}")), None);
        assert_eq!(tracker.observe(&end("1", "bash", false, "ok")), None);
        tracker.observe(&start(
            "2",
            "mcp__fin_calc_bond_price",
            "{\n  \"faceValue\": 100,\n  \"yield\": 5\n}",
        ));
        let entry = tracker
            .observe(&end("2", "mcp__fin_calc_bond_price", false, "price 100"))
            .unwrap();
        assert_eq!(
            (
                entry.module.as_str(),
                entry.server.as_str(),
                entry.tool.as_str()
            ),
            ("fin", "calc", "bond_price")
        );
        assert_eq!(
            entry.args, r#"{ "faceValue": 100, "yield": 5 }"#,
            "whitespace is squeezed"
        );
        assert!(entry.ok);
        tracker.observe(&start("3", "mcp__fin_calc_dcf", &"x".repeat(1000)));
        let failed = tracker
            .observe(&end("3", "mcp__fin_calc_dcf", true, &"y".repeat(1000)))
            .unwrap();
        assert!(
            !failed.ok
                && failed.args.chars().count() <= ARGS_KEPT + 1
                && failed.output.chars().count() <= OUTPUT_KEPT + 1
        );
        assert_eq!(
            tracker.observe(&end("never-started", "mcp__fin_calc_dcf", false, "")),
            None
        );
        let recent = profile.module_activity("fin", 10);
        assert_eq!(
            recent.iter().map(|e| e.tool.as_str()).collect::<Vec<_>>(),
            ["dcf", "bond_price"],
            "newest first"
        );
        assert_eq!(profile.module_activity("fin", 1).len(), 1);
        assert!(profile.module_activity("ghost", 10).is_empty());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn the_log_stays_bounded_and_still_reads_across_the_rotation() {
        let (root, profile) = world("rotate");
        install(&root, &profile, "fin", &["calc"]);
        let dir = profile.module_audit_dir();
        fs::create_dir_all(&dir).unwrap();
        // A log that has reached its limit, full of old calls.
        let old = AuditEntry {
            at_ms: 1,
            module: "fin".into(),
            server: "calc".into(),
            tool: "old".into(),
            args: String::new(),
            ok: true,
            ms: 1,
            output: String::new(),
            decision: String::new(),
        };
        let line = serde_json::to_string(&old).unwrap();
        let mut body = String::new();
        while (body.len() as u64) < FILE_LIMIT_BYTES {
            body.push_str(&line);
            body.push('\n');
        }
        fs::write(dir.join("fin.jsonl"), body).unwrap();
        let mut tracker = AuditTracker::new(&profile);
        tracker.observe(&start("1", "mcp__fin_calc_new", "{}"));
        tracker.observe(&end("1", "mcp__fin_calc_new", false, ""));
        assert!(
            dir.join("fin.1.jsonl").exists(),
            "the full file was set aside"
        );
        assert!(fs::metadata(dir.join("fin.jsonl")).unwrap().len() < 1000);
        let recent = profile.module_activity("fin", 3);
        assert_eq!(recent[0].tool, "new");
        assert_eq!(
            recent[1].tool, "old",
            "older calls are still readable from the rotated file"
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn decisions_are_recorded_with_refusals_and_bounded() {
        let (_dir, profile) = {
            let dir = std::env::temp_dir().join(format!("lios-aud-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            let p = Profile::create(&dir.join("profile")).unwrap();
            (dir, p)
        };
        let mut tracker = AuditTracker::new(&profile);
        for outcome in ["asked the person", "changed on its own", "refused: the AI is paused"] {
            tracker.observe(&UiEvent::Decision {
                suite_id: "notes".into(),
                tool: "add_note".into(),
                outcome: outcome.into(),
                text: "x".repeat(5000),
            });
        }
        let rows = profile.module_activity("notes", 10);
        assert_eq!(rows.len(), 3);
        assert!(rows.iter().any(|r| r.decision == "refused: the AI is paused" && !r.ok));
        assert!(rows.iter().all(|r| r.args.chars().count() <= ARGS_KEPT + 1), "arguments stay bounded");
    }
}
