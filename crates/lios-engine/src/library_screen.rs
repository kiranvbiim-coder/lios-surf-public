//! What the Library screen shows and changes: every agent and skill the assistant can use, who put it there (the app, the person, or an outside
//! place), whether it is switched on, what the assistant learned by itself, and adding skills from outside.
//!
//! Nothing here keeps its own idea of "on" or "off" or of where skills come from: a switch is the engine's own setting (`task.disabledAgents`
//! for an agent, `skills.ignoredSkills` for a skill), the outside route is the engine's own `skill` command against the engine's own
//! registry setting, and the learned skills are the engine's own folder of learned skills. A pack switch only decides whether that pack's
//! folder is mounted and indexed (`library.rs`). `docs/design/LIBRARY-SCREEN.md`.

use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{ConfigStore, EngineError, Profile, display_path::MaskContext, library, redact::redact, skills_own::read_text};

const DISABLED_AGENTS: &str = "task.disabledAgents";
const IGNORED_SKILLS: &str = "skills.ignoredSkills";
/// Skills the engine keeps for `/skill:name` and does not list to the model.
const MANUAL_SKILLS: &str = "skills.manualSkills";
/// Skills in the person's own `~/.agents/skills`, which other apps fill too.
const OTHER_APPS: &str = "agents:user";
const REGISTRY: &str = "skills.registryUrl";
/// The registry the engine uses when the person has not set another.
const DEFAULT_REGISTRY: &str = "https://skills.omp.sh";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Badge {
    /// Ours, shipped with the app (and the engine's own helpers).
    BuiltIn,
    /// From an outside collection, checked by us and shipped with the app.
    Checked,
    /// In the person's own folder.
    Yours,
    /// Added from an outside place.
    Outside,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    /// `agent` or `skill`.
    pub kind: String,
    pub name: String,
    pub description: String,
    /// The group heading: a field of work ("Finance"), a pack's title, "General", "Your own" or "From outside".
    pub domain: String,
    /// The pack it comes in; none for the rest.
    pub pack: Option<String>,
    pub badge: Badge,
    /// Agents only: it may write, edit or run commands.
    pub can_change_files: bool,
    pub on: bool,
    /// One of ours that the person's own agent or skill of the same name hides. It cannot be switched; the person's one is the one used.
    pub covered: bool,
    /// Outside skills only: added but not yet allowed. The assistant cannot see it.
    pub waiting: bool,
    /// From outside only: where it came from, in words (and for a shipped one, its licence).
    pub origin: Option<String>,
    /// Skills only: it brings scripts the assistant could run.
    pub has_scripts: bool,
    /// Shown only because it is switched off and is not found any more.
    pub missing: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Learned {
    pub name: String,
    pub description: String,
    /// When it was first written, as the engine recorded it (a date and time text), if recorded.
    pub learned_at: Option<String>,
    /// The folders of the work it was learned in, shown with `~`.
    pub projects: Vec<String>,
    pub chats: usize,
    /// What it wrote down, whole (keys hidden), so that the person can read it before keeping or forgetting it.
    pub text: String,
    /// A key stands in what it wrote down and is not shown: the person can only take the whole away.
    pub hidden: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PackRow {
    pub id: String,
    pub title: String,
    pub on: bool,
    pub agents: usize,
    pub skills: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    /// "Library: 31 agents, 60 skills, verified", "Agent library not verified", or nothing when this copy has no library.
    pub line: Option<String>,
    pub packs: Vec<PackRow>,
    pub items: Vec<Item>,
    pub learned: Vec<Learned>,
    /// The web address (host only) skills from outside are looked for at and fetched from.
    pub outside_from: String,
    pub other_apps: Option<OtherApps>,
}

/// The skills other programs keep on this computer. The model is told how many there are, not what they say of themselves (list-budget.js), and finds
/// them by searching.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OtherApps {
    pub count: usize,
    /// How many may be listed or found; the rest wait until the person asks for one by name.
    pub listed: usize,
    pub sources: Vec<OtherSource>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct OtherSource {
    pub id: String,
    pub name: String,
    pub count: usize,
    pub listed: usize,
}

/// One result of looking in the outside place.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub spec: String,
    pub description: String,
    pub version: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Added {
    pub names: Vec<String>,
    pub has_scripts: bool,
}

// ---- reading front matter -------------------------------------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Val {
    Text(String),
    List(Vec<String>),
    Map(BTreeMap<String, Val>),
}

fn unquote(text: &str) -> String {
    text.trim().trim_matches(['"', '\'']).to_owned()
}

/// The front matter of a markdown file as far as this screen needs it: text values, lists, and one level of nesting.
pub(crate) fn front_matter(text: &str) -> BTreeMap<String, Val> {
    let mut out = BTreeMap::new();
    let mut lines = text.lines();
    if lines.next().map(str::trim) != Some("---") {
        return out;
    }
    let body: Vec<&str> = lines.take_while(|l| l.trim() != "---").collect();
    let indent = |l: &str| l.len() - l.trim_start().len();
    let mut i = 0;
    while i < body.len() {
        let line = body[i];
        i += 1;
        if line.trim().is_empty() || indent(line) > 0 || line.trim_start().starts_with('#') {
            continue;
        }
        let Some((key, rest)) = line.split_once(':') else { continue };
        let (key, rest) = (key.trim().to_owned(), rest.trim());
        if !rest.is_empty() {
            let value = if rest.starts_with('[') && rest.ends_with(']') {
                Val::List(rest[1..rest.len() - 1].split(',').map(unquote).filter(|s| !s.is_empty()).collect())
            } else {
                Val::Text(unquote(rest))
            };
            out.insert(key, value);
            continue;
        }
        // An empty value: the indented lines below it are a list or a nested block.
        let start = i;
        while i < body.len() && (body[i].trim().is_empty() || indent(body[i]) > 0 || body[i].trim_start().starts_with("- ")) {
            i += 1;
        }
        let block = &body[start..i];
        if block.iter().all(|l| l.trim().is_empty() || l.trim_start().starts_with("- ")) {
            out.insert(key, Val::List(block.iter().filter_map(|l| l.trim_start().strip_prefix("- ")).map(unquote).collect()));
        } else {
            let mut map = BTreeMap::new();
            let mut j = 0;
            while j < block.len() {
                let line = block[j];
                j += 1;
                let Some((k, v)) = line.trim().split_once(':') else { continue };
                let k = k.trim().to_owned();
                if !v.trim().is_empty() {
                    map.insert(k, Val::Text(unquote(v)));
                    continue;
                }
                let mut items = vec![];
                while j < block.len() && block[j].trim_start().starts_with("- ") {
                    items.push(unquote(block[j].trim_start().trim_start_matches("- ")));
                    j += 1;
                }
                map.insert(k, Val::List(items));
            }
            out.insert(key, Val::Map(map));
        }
    }
    out
}

/// The list at `block.key`, for the two-level settings file.
pub(crate) fn list_under(front: &BTreeMap<String, Val>, block: &str, key: &str) -> BTreeSet<String> {
    match front.get(block) {
        Some(Val::Map(m)) => match m.get(key) {
            Some(Val::List(l)) => l.iter().cloned().collect(),
            _ => BTreeSet::new(),
        },
        _ => BTreeSet::new(),
    }
}

/// The names of the person's own agents and skills in the app's profile (they hide ours of the same name).
pub(crate) fn own_names(profile: &Profile) -> (BTreeSet<String>, BTreeSet<String>) {
    (
        agents_in(&profile.root().join("config/agent/agents")).into_iter().map(|a| a.0).collect(),
        skills_in(&crate::skills_own::user_dir(profile.root())).into_iter().map(|s| s.0).collect(),
    )
}

pub(crate) fn name_of(front: &BTreeMap<String, Val>) -> Option<String> {
    text_of(front, "name")
}

fn text_of(front: &BTreeMap<String, Val>, key: &str) -> Option<String> {
    match front.get(key) {
        Some(Val::Text(t)) if !t.is_empty() => Some(t.clone()),
        _ => None,
    }
}

/// Whether an agent's own `tools:` line lets it change files. No `tools:` line means the engine's default set, which can.
fn can_change_files(front: &BTreeMap<String, Val>) -> bool {
    let tools: Vec<String> = match front.get("tools") {
        None => return true,
        Some(Val::List(l)) => l.clone(),
        Some(Val::Text(t)) => t.split(',').map(|s| s.trim().to_owned()).collect(),
        Some(Val::Map(_)) => return false,
    };
    tools.iter().any(|t| matches!(t.as_str(), "write" | "edit" | "bash" | "eval" | "ast_edit" | "exec"))
}

fn one_line(text: &str) -> String {
    redact(&text.split_whitespace().collect::<Vec<_>>().join(" "))
}

fn title(domain: &str) -> String {
    let mut chars = domain.chars();
    match chars.next() {
        Some(c) => c.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
}

// ---- the lists ------------------------------------------------------------------------------------------------------------------

fn agents_in(dir: &Path) -> Vec<(String, String, bool)> {
    let Ok(entries) = fs::read_dir(dir) else { return vec![] };
    let mut out: Vec<(String, String, bool)> = entries
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "md") && e.path().is_file())
        .filter_map(|e| {
            let front = front_matter(&read_text(&e.path()).ok()?);
            Some((text_of(&front, "name")?, text_of(&front, "description")?, can_change_files(&front)))
        })
        .collect();
    out.sort();
    out
}

fn skills_in(dir: &Path) -> Vec<(String, String)> {
    let Ok(entries) = fs::read_dir(dir) else { return vec![] };
    let mut out: Vec<(String, String)> = entries
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter_map(|e| {
            let front = front_matter(&read_text(&e.path().join("SKILL.md")).ok()?);
            let name = text_of(&front, "name").unwrap_or_else(|| e.file_name().to_string_lossy().into_owned());
            Some((name, text_of(&front, "description").unwrap_or_default()))
        })
        .collect();
    out.sort();
    out
}

fn string_list(value: Option<&Value>) -> Vec<String> {
    value.and_then(Value::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_owned)).collect()).unwrap_or_default()
}

fn failure(e: EngineError) -> String {
    redact(&e.to_string())
}

/// The engine's own helpers, with the engine's own words, written out into a scratch folder by its `agents unpack` command.
fn engine_agents(store: &ConfigStore, scratch: &Path) -> Vec<(String, String, bool)> {
    crate::unwaited::clear_scratch(scratch);
    let dir = scratch.to_string_lossy().into_owned();
    if store.omp(&["agents", "unpack", "--dir", &dir, "--force", "--json"]).is_err() {
        return vec![];
    }
    let found = agents_in(scratch);
    crate::unwaited::clear_scratch(scratch);
    found
}

/// The skills the engine lists on its own (every folder it reads, outside places included). Skills that are switched off are not in it.
fn engine_skills(store: &ConfigStore) -> Vec<(String, String, String, PathBuf)> {
    let Ok(text) = store.omp(&["skill", "list", "--json"]) else { return vec![] };
    let Ok(json) = serde_json::from_str::<Value>(&text) else { return vec![] };
    json["skills"]
        .as_array()
        .map(|all| {
            all.iter()
                .filter_map(|s| {
                    Some((
                        s["name"].as_str()?.to_owned(),
                        s["description"].as_str().unwrap_or_default().to_owned(),
                        s["source"].as_str().map(|s| if s == OTHER_APPS { s } else { s.split(':').next().unwrap_or_default() }).unwrap_or_default().to_owned(),
                        PathBuf::from(s["baseDir"].as_str()?),
                    ))
                })
                .collect()
        })
        .unwrap_or_default()
}

/// The programs whose skills are theirs, by the engine's source word, with the name the person knows.
const OTHER_PROGRAMS: [(&str, &str); 10] = [
    (OTHER_APPS, "Shared agent skills"), ("agents", "This folder's agent skills"), ("claude", "Claude"), ("codex", "Codex"), ("cursor", "Cursor"),
    ("gemini", "Gemini"), ("opencode", "OpenCode"), ("windsurf", "Windsurf"), ("cline", "Cline"), ("github", "GitHub Copilot"),
];
/// Below this many tokens in all, there is nothing to say.
const WORTH_SAYING: usize = 500;

fn counted(skills: &[(String, String, String, PathBuf)], overrides: &BTreeMap<String, Value>) -> Option<OtherApps> {
    let manual: BTreeSet<String> = string_list(overrides.get(MANUAL_SKILLS)).into_iter().collect();
    // Four characters a token; "- ", ": " and the line's end come with each.
    let size = |s: &(String, String, String, PathBuf)| s.0.chars().count() + s.1.chars().count() + 5;
    let theirs: Vec<_> = skills.iter().filter(|s| OTHER_PROGRAMS.iter().any(|p| p.0 == s.2)).collect();
    let listed: Vec<_> = theirs.iter().filter(|s| !manual.contains(&s.0)).collect();
    let sources = OTHER_PROGRAMS
        .iter()
        .filter_map(|&(id, name)| {
            let count = theirs.iter().filter(|s| s.2 == id).count();
            (count > 0).then(|| OtherSource { id: id.into(), name: name.into(), count, listed: listed.iter().filter(|s| s.2 == id).count() })
        })
        .collect();
    (theirs.iter().map(|s| size(s)).sum::<usize>() / 4 >= WORTH_SAYING).then(|| OtherApps {
        count: theirs.len(),
        listed: listed.len(),
        sources,
    })
}

/// What [`View::other_apps`] says, without reading everything else.
pub fn other_apps(store: &ConfigStore) -> Option<OtherApps> {
    counted(&engine_skills(store), &store.overrides().unwrap_or_default())
}

/// Lists the skills of [`OtherApps`] to the model, or keeps them for when the person asks for one. From the next chat on.
///
/// The engine goes by name: one that is also the name of a skill of ours stays listed, else the assistant would know neither.
pub fn list_other_apps(store: &ConfigStore, profile: &Profile, source: Option<&str>, list: bool) -> Result<(), String> {
    let status = library::status_for(profile);
    let ours: BTreeSet<&str> = status.mounted().map(|v| v.entries.iter().filter(|e| e.kind == "skill").map(|e| e.name.as_str()).collect()).unwrap_or_default();
    let theirs: BTreeSet<String> = engine_skills(store).into_iter().filter(|s| OTHER_PROGRAMS.iter().any(|p| p.0 == s.2) && source.is_none_or(|one| one == s.2) && !s.0.contains(['*', '?', '[', '{', '!', '\\'])).map(|s| s.0).collect();
    let overrides = store.overrides().map_err(failure)?;
    // Taken back whole, kept without ours.
    let mut manual: Vec<String> = string_list(overrides.get(MANUAL_SKILLS)).into_iter().filter(|n| !theirs.contains(n)).collect();
    if !list {
        manual.extend(theirs.into_iter().filter(|n| !ours.contains(n.as_str())));
    }
    write_list(store, MANUAL_SKILLS, manual)
}

// ---- what the person added from outside, kept in the app's own profile -------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
struct OutsideRecord {
    /// `@scope/name`
    id: String,
    version: String,
    /// Where it was fetched from (the engine's registry setting at that time).
    registry: String,
    skills: Vec<OutsideSkill>,
    has_scripts: bool,
    approved: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
struct OutsideSkill {
    name: String,
    description: String,
}

fn record_file(profile: &Profile) -> PathBuf {
    profile.root().join("config").join("library-outside.json")
}

fn records(profile: &Profile) -> Vec<OutsideRecord> {
    crate::safe_file::read(&record_file(profile)).unwrap_or_default()
}

fn save_records(profile: &Profile, all: &[OutsideRecord]) -> Result<(), String> {
    crate::safe_file::replace(&record_file(profile), "The skills you added from outside", &all).map_err(|e| redact(&e.to_string()))
}

fn host_of(registry: &str) -> String {
    registry.split("://").nth(1).unwrap_or(registry).split('/').next().unwrap_or(registry).to_owned()
}

fn registry_in_use(store: &ConfigStore) -> String {
    store.overrides().ok().and_then(|o| o.get(REGISTRY).and_then(Value::as_str).map(str::to_owned)).unwrap_or_else(|| DEFAULT_REGISTRY.to_owned())
}

/// A folder that brings scripts: what the engine itself asks about before an install (a `scripts` folder or an executable file).
fn brings_scripts(dir: &Path) -> bool {
    let Ok(entries) = fs::read_dir(dir) else { return false };
    entries.flatten().any(|e| {
        let path = e.path();
        if path.is_dir() {
            return e.file_name() == "scripts" || brings_scripts(&path);
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            return e.metadata().is_ok_and(|m| m.permissions().mode() & 0o111 != 0);
        }
        #[cfg(not(unix))]
        false
    })
}

// ---- the view -------------------------------------------------------------------------------------------------------------------

/// Everything the screen shows. `project` is the folder of the open chat, for the person's skills and agents kept inside it.
pub fn view(store: &ConfigStore, profile: &Profile, project: Option<&Path>) -> View {
    let overrides = store.overrides().unwrap_or_default();
    let disabled: BTreeSet<String> = string_list(overrides.get(DISABLED_AGENTS)).into_iter().collect();
    let ignored: BTreeSet<String> = string_list(overrides.get(IGNORED_SKILLS)).into_iter().collect();
    let scratch = profile.root().join("tmp").join("library-engine-agents");
    let (engine_own, listed) = std::thread::scope(|s| {
        let a = s.spawn(|| engine_agents(store, &scratch));
        let b = s.spawn(|| engine_skills(store));
        (a.join().unwrap_or_default(), b.join().unwrap_or_default())
    });

    let agent_dirs: Vec<PathBuf> = std::iter::once(profile.root().join("config/agent/agents")).chain(project.map(|p| p.join(".omp/agents"))).collect();
    let skill_dirs: Vec<PathBuf> = std::iter::once(crate::skills_own::user_dir(profile.root())).chain(project.map(crate::skills_own::project_dir)).collect();
    let yours_agents: Vec<(String, String, bool)> = agent_dirs.iter().flat_map(|d| agents_in(d)).collect();
    let yours_skills: Vec<(String, String)> = skill_dirs.iter().flat_map(|d| skills_in(d)).collect();

    let mut items: Vec<Item> = vec![];
    let item = |kind: &str, name: &str, description: &str, domain: &str, badge: Badge, change: bool, on: bool| Item {
        kind: kind.into(),
        name: name.into(),
        description: one_line(description),
        domain: domain.into(),
        pack: None,
        badge,
        can_change_files: change,
        on,
        covered: false,
        waiting: false,
        origin: None,
        has_scripts: false,
        missing: false,
    };
    let (mut agent_names, mut skill_names): (BTreeSet<String>, BTreeSet<String>) = Default::default();

    for (name, description, change) in &yours_agents {
        if agent_names.insert(name.clone()) {
            items.push(item("agent", name, description, "Your own", Badge::Yours, *change, !disabled.contains(name)));
        }
    }
    for (name, description) in &yours_skills {
        if skill_names.insert(name.clone()) {
            items.push(item("skill", name, description, "Your own", Badge::Yours, false, !ignored.contains(name)));
        }
    }

    // Ours: the checked library, when it verifies. The person's own of the same name hides ours.
    let status = library::status_for(profile);
    let mut packs = vec![];
    if let Some(v) = status.mounted() {
        let packs_off = library::packs_off(profile);
        for e in v.entries.iter().filter(|e| e.kind == "agent" || e.kind == "skill") {
            let (names, off) = if e.kind == "agent" { (&mut agent_names, &disabled) } else { (&mut skill_names, &ignored) };
            let covered = names.contains(&e.name);
            names.insert(e.name.clone());
            let mounted = e.pack.as_ref().is_none_or(|p| !packs_off.contains(p));
            let origin = v.origins.get(&e.source);
            let badge = if origin.is_some() { Badge::Checked } else { Badge::BuiltIn };
            let mut it = item(&e.kind, &e.name, &e.description, &title(&e.domain), badge, e.kind == "agent" && e.write_capable, mounted && (covered || !off.contains(&e.name)));
            it.covered = covered;
            it.pack = e.pack.clone();
            it.origin = origin.map(|o| format!("Source: {} · Licence: {}", o.trim_start_matches("https://"), e.licence));
            it.has_scripts = !e.scripts.is_empty();
            items.push(it);
        }
        let count = |id: &str, kind: &str| v.entries.iter().filter(|e| e.kind == kind && e.pack.as_deref() == Some(id)).count();
        packs = v.packs.iter().map(|p| PackRow { id: p.id.clone(), title: p.title.clone(), on: !packs_off.contains(&p.id), agents: count(&p.id, "agent"), skills: count(&p.id, "skill") }).collect();
    }
    // The engine's own helpers.
    for (name, description, change) in &engine_own {
        if agent_names.insert(name.clone()) {
            items.push(item("agent", name, description, "General", Badge::BuiltIn, *change, !disabled.contains(name)));
        }
    }

    // Outside skills: what was added through this screen (also the ones not yet allowed, which the engine does not list), then any other
    // skill the engine lists that came from the outside route or from folders of the person's own that this screen does not look into.
    let registry = registry_in_use(store);
    let mut outside_seen = BTreeSet::new();
    for r in records(profile) {
        for s in &r.skills {
            outside_seen.insert(s.name.clone());
            skill_names.insert(s.name.clone());
            let mut it = item("skill", &s.name, &s.description, "From outside", Badge::Outside, false, r.approved && !ignored.contains(&s.name));
            it.waiting = !r.approved;
            it.has_scripts = r.has_scripts;
            it.origin = Some(format!("{} {} from {}", r.id.trim_start_matches('@'), r.version, host_of(&r.registry)));
            items.push(it);
        }
    }
    let mut learned_names = BTreeSet::new();
    for l in learned_skills(profile) {
        learned_names.insert(l.name);
    }
    for (name, description, provider, _) in &listed {
        if skill_names.contains(name) || learned_names.contains(name) || provider == "omp-managed" || provider == "omp-plugins" {
            continue;
        }
        skill_names.insert(name.clone());
        if provider == "skillshare" {
            let mut it = item("skill", name, description, "From outside", Badge::Outside, false, true);
            it.origin = Some(format!("the {} place", host_of(&registry)));
            items.push(it);
        } else {
            items.push(item("skill", name, description, "Your own", Badge::Yours, false, true));
        }
        let _ = &outside_seen;
    }

    // Switched off and no longer found anywhere: still listed, so it can be switched on again.
    for name in &disabled {
        if !agent_names.contains(name) {
            let mut it = item("agent", name, "Not found any more. It is switched off.", "Your own", Badge::Yours, false, false);
            it.missing = true;
            items.push(it);
        }
    }
    for name in &ignored {
        if !skill_names.contains(name) && !learned_names.contains(name) {
            let mut it = item("skill", name, "Not found any more. It is switched off.", "Your own", Badge::Yours, false, false);
            it.missing = true;
            items.push(it);
        }
    }

    View { line: status.line().map(|l| tidy_line(&l)), packs, items, learned: learned_skills(profile), outside_from: host_of(&registry), other_apps: counted(&listed, &overrides) }
}

/// "Agent library 1: 31 agents, 60 skills, verified" is the engine crate's line for Settings; this screen says it as "Library: …".
fn tidy_line(line: &str) -> String {
    match line.split_once(": ") {
        Some((head, rest)) if head.starts_with("Agent library ") => format!("Library: {rest}"),
        _ => line.to_owned(),
    }
}

// ---- switches -------------------------------------------------------------------------------------------------------------------

fn with_switch(current: &[String], name: &str, on: bool) -> Vec<String> {
    let mut list: Vec<String> = current.iter().filter(|n| n.as_str() != name).cloned().collect();
    if !on {
        list.push(name.to_owned());
    }
    list
}

fn write_list(store: &ConfigStore, key: &str, list: Vec<String>) -> Result<(), String> {
    if list.is_empty() { store.reset(key) } else { store.set(key, &Value::from(list)) }.map_err(failure)
}

/// Switches one agent, skill or pack on or off. An agent or skill is the engine's own setting, a pack is whether its folder is mounted
/// and indexed; both are read when the next chat starts. Switching a pack on switches everything in it on. Switching on one item of a pack
/// that is off switches the pack on with that item alone.
pub fn set_on(store: &ConfigStore, profile: &Profile, kind: &str, name: &str, on: bool) -> Result<(), String> {
    let key = match kind {
        "agent" => DISABLED_AGENTS,
        "skill" => IGNORED_SKILLS,
        "pack" => return set_pack_on(store, profile, name, on, None),
        _ => return Err("Unknown kind.".into()),
    };
    if kind == "skill" && on && records(profile).iter().any(|r| !r.approved && r.skills.iter().any(|s| s.name == name)) {
        return Err("This one came from outside and is waiting for your OK. Allow it first.".into());
    }
    if on {
        let status = library::status_for(profile);
        let pack = status.mounted().and_then(|v| v.entries.iter().find(|e| e.kind == kind && e.name == name)).and_then(|e| e.pack.clone());
        if let Some(pack) = pack.filter(|p| library::packs_off(profile).contains(p)) {
            return set_pack_on(store, profile, &pack, true, Some((kind, name)));
        }
    }
    let overrides = store.overrides().map_err(failure)?;
    write_list(store, key, with_switch(&string_list(overrides.get(key)), name, on))
}

/// Mounts or unmounts a pack and clears its items' switches; with `only`, every other item of the pack is switched off. A name the person
/// uses for an agent or skill of their own is left alone: the engine's switches are by name.
fn set_pack_on(store: &ConfigStore, profile: &Profile, id: &str, on: bool, only: Option<(&str, &str)>) -> Result<(), String> {
    let status = library::status_for(profile);
    let Some(v) = status.mounted().filter(|v| v.packs.iter().any(|p| p.id == id)) else { return Err("There is no pack of that name.".into()) };
    let overrides = store.overrides().map_err(failure)?;
    let (own_agents, own_skills) = own_names(profile);
    for (kind, key, own) in [("agent", DISABLED_AGENTS, &own_agents), ("skill", IGNORED_SKILLS, &own_skills)] {
        let current = string_list(overrides.get(key));
        let theirs: BTreeSet<&str> = v.entries.iter().filter(|e| e.kind == kind && e.pack.as_deref() == Some(id) && !own.contains(&e.name)).map(|e| e.name.as_str()).collect();
        let mut list: Vec<String> = current.iter().filter(|n| !theirs.contains(n.as_str())).cloned().collect();
        if let Some(only) = only {
            list.extend(theirs.iter().filter(|n| (kind, **n) != only).map(|n| (*n).to_owned()));
        }
        if list != current {
            write_list(store, key, list)?;
        }
    }
    library::set_pack(profile, id, on).map_err(|e| redact(&e.to_string()))
}

// ---- learned by the assistant -----------------------------------------------------------------------------------------------------

fn managed_dir(profile: &Profile) -> PathBuf {
    profile.root().join("config/agent/managed-skills")
}

/// Whether one of these holds what may be a key, which is then not shown as written. A home folder written as `~` is not that.
fn holds_key(texts: &[&str]) -> bool {
    texts.iter().any(|t| crate::redact::without_codes(t) != *t)
}

/// The skills the assistant wrote for itself, with where and when (read from the engine's own folder of learned skills).
pub fn learned_skills(profile: &Profile) -> Vec<Learned> {
    let mask = MaskContext::new(&profile.project_dir());
    let Ok(entries) = fs::read_dir(managed_dir(profile)) else { return vec![] };
    let mut out: Vec<Learned> = entries
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter_map(|e| {
            let whole = read_text(&e.path().join("SKILL.md")).ok()?;
            let front = front_matter(&whole);
            let name = text_of(&front, "name").unwrap_or_else(|| e.file_name().to_string_lossy().into_owned());
            let body = whole.strip_prefix("---").and_then(|rest| rest.split_once("\n---")).map_or(whole.as_str(), |(_, body)| body);
            let text = redact(body.trim());
            let hidden = holds_key(&[&name, &text_of(&front, "description").unwrap_or_default(), body]);
            let (mut learned_at, mut projects, mut chats) = (None, vec![], 0);
            if let Some(Val::Map(p)) = front.get("x-omp-provenance") {
                learned_at = match p.get("created") {
                    Some(Val::Text(t)) => Some(t.clone()),
                    _ => None,
                };
                if let Some(Val::List(l)) = p.get("projects") {
                    projects = l.iter().map(|x| mask.display_path(x)).collect();
                }
                if let Some(Val::List(l)) = p.get("sessions") {
                    chats = l.len();
                }
            }
            Some(Learned { name, description: one_line(&text_of(&front, "description").unwrap_or_default()), learned_at, projects, chats, text, hidden })
        })
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

/// Makes the assistant forget one learned skill: the same thing the engine's own forget command does, deleting that skill's folder.
pub fn forget_learned(profile: &Profile, name: &str) -> Result<(), String> {
    let valid = !name.is_empty() && name.len() <= 100 && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.') && !name.starts_with('.');
    if !valid {
        return Err("That is not a skill name.".into());
    }
    let learned = learned_skills(profile);
    let Some(found) = learned.iter().find(|l| l.name == name) else { return Err("The assistant has not learned a skill with that name.".into()) };
    let dir = managed_dir(profile);
    // The folder is named after the skill, normally; find it by name when it is not.
    let direct = dir.join(&found.name);
    let target = if direct.join("SKILL.md").is_file() {
        direct
    } else {
        fs::read_dir(&dir)
            .map_err(|e| redact(&e.to_string()))?
            .flatten()
            .find(|e| read_text(&e.path().join("SKILL.md")).is_ok_and(|t| text_of(&front_matter(&t), "name").as_deref() == Some(name)))
            .map(|e| e.path())
            .ok_or_else(|| "That skill is no longer there.".to_owned())?
    };
    fs::remove_dir_all(target).map_err(|e| redact(&e.to_string()))
}

// ---- from outside ---------------------------------------------------------------------------------------------------------------

fn valid_spec(spec: &str) -> bool {
    let Some(rest) = spec.strip_prefix('@') else { return false };
    let Some((scope, tail)) = rest.split_once('/') else { return false };
    let (name, version) = match tail.split_once('@') {
        Some((n, v)) => (n, Some(v)),
        None => (tail, None),
    };
    let word = |s: &str| !s.is_empty() && s.len() <= 100 && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '-' | '_' | '.'));
    word(scope) && word(name) && version.is_none_or(|v| !v.is_empty() && v.len() <= 50 && v.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '^' | '~' | '*' | '+')))
}

/// Looks in the outside place (the engine's registry) for skills matching `words`.
pub fn outside_search(store: &ConfigStore, words: &str) -> Result<Vec<Found>, String> {
    let words = words.trim();
    if words.is_empty() || words.len() > 100 || words.starts_with('-') {
        return Err("Type a word to look for.".into());
    }
    let text = store.omp(&["skill", "search", words, "--json"]).map_err(failure)?;
    let json: Value = serde_json::from_str(&text).map_err(|_| "The place answered in a way this app does not understand.".to_owned())?;
    Ok(json["results"]
        .as_array()
        .map(|all| {
            all.iter()
                .filter_map(|r| {
                    Some(Found {
                        spec: format!("@{}/{}", r["scope"].as_str()?, r["name"].as_str()?),
                        description: one_line(r["description"].as_str().unwrap_or_default()),
                        version: r["version"].as_str().unwrap_or_default().to_owned(),
                    })
                })
                .collect()
        })
        .unwrap_or_default())
}

/// Adds a skill from outside, with the engine's own `skill install`. It is kept switched off and hidden from the assistant until the
/// person allows it ([`outside_allow`]).
pub fn outside_add(store: &ConfigStore, profile: &Profile, spec: &str) -> Result<Added, String> {
    let spec = spec.trim();
    if !valid_spec(spec) {
        return Err("That is not the name of a skill from outside. It looks like @name/skill.".into());
    }
    let before: BTreeSet<String> = engine_skills(store).into_iter().map(|s| s.0).collect();
    // `-y` only skips the engine's question about scripts: the person is asked, with the scripts named, before the skill is ever allowed.
    store.omp(&["skill", "install", "-g", "-y", spec]).map_err(failure)?;
    let id = spec.rsplit_once('@').filter(|(head, _)| head.contains('/')).map_or(spec, |(head, _)| head).to_owned();
    let after = engine_skills(store);
    let mut fresh: Vec<(String, String, PathBuf)> =
        after.into_iter().filter(|s| s.2 == "skillshare" && !before.contains(&s.0)).map(|s| (s.0, s.1, s.3)).collect();
    let mut all = records(profile);
    if fresh.is_empty() {
        // Added before: its names are the ones already recorded.
        if let Some(r) = all.iter().find(|r| r.id == id) {
            return Ok(Added { names: r.skills.iter().map(|s| s.name.clone()).collect(), has_scripts: r.has_scripts });
        }
        return Err("The skill was added, but the assistant could not find it afterwards.".into());
    }
    fresh.sort();
    // Hidden first, so a chat that starts now does not see it.
    let overrides = store.overrides().map_err(failure)?;
    let mut ignored = string_list(overrides.get(IGNORED_SKILLS));
    for (name, ..) in &fresh {
        if !ignored.contains(name) {
            ignored.push(name.clone());
        }
    }
    write_list(store, IGNORED_SKILLS, ignored)?;
    let has_scripts = fresh.iter().any(|(_, _, dir)| brings_scripts(dir));
    let version = fresh.first().and_then(|(_, _, dir)| dir.file_name().map(|n| n.to_string_lossy().into_owned())).unwrap_or_default();
    all.retain(|r| r.id != id);
    all.push(OutsideRecord {
        id,
        version,
        registry: registry_in_use(store),
        skills: fresh.iter().map(|(n, d, _)| OutsideSkill { name: n.clone(), description: one_line(d) }).collect(),
        has_scripts,
        approved: false,
    });
    save_records(profile, &all)?;
    Ok(Added { names: fresh.into_iter().map(|f| f.0).collect(), has_scripts })
}

/// The person's OK for an outside skill: it is let in, from the next chat.
pub fn outside_allow(store: &ConfigStore, profile: &Profile, name: &str) -> Result<(), String> {
    let mut all = records(profile);
    let Some(r) = all.iter_mut().find(|r| r.skills.iter().any(|s| s.name == name)) else { return Err("That skill is not waiting for an OK.".into()) };
    r.approved = true;
    save_records(profile, &all)?;
    let overrides = store.overrides().map_err(failure)?;
    write_list(store, IGNORED_SKILLS, with_switch(&string_list(overrides.get(IGNORED_SKILLS)), name, true))
}

/// Removes a skill that came from outside (all the skills of its package), with the engine's own `skill uninstall`.
pub fn outside_remove(store: &ConfigStore, profile: &Profile, name: &str) -> Result<(), String> {
    let mut all = records(profile);
    let Some(r) = all.iter().find(|r| r.skills.iter().any(|s| s.name == name)).cloned() else {
        return Err("This skill was not added through this screen.".into());
    };
    store.omp(&["skill", "uninstall", "-g", &r.id]).map_err(failure)?;
    all.retain(|x| x.id != r.id);
    save_records(profile, &all)?;
    let overrides = store.overrides().map_err(failure)?;
    let gone: BTreeSet<&str> = r.skills.iter().map(|s| s.name.as_str()).collect();
    let rest: Vec<String> = string_list(overrides.get(IGNORED_SKILLS)).into_iter().filter(|n| !gone.contains(n.as_str())).collect();
    write_list(store, IGNORED_SKILLS, rest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_in_what_was_learnt_is_noticed_in_body_name_or_description_but_not_an_id_of_the_header() {
        let key = "api_key=hunter2abc";
        assert!(holds_key(&["notes", "Keeps prices.", &format!("Use {key} first.")]));
        assert!(holds_key(&["notes", &format!("Sends with {key}."), "Body."]));
        assert!(holds_key(&[key, "d", "b"]));
        assert!(!holds_key(&["notes", "Keeps prices in /Users/someone/ledger.", "Body."]));
        let dir = std::env::temp_dir().join(format!("lios-learnt-key-{}", std::process::id()));
        let profile = Profile::create(&dir).unwrap();
        let skill = managed_dir(&profile).join("notes");
        fs::create_dir_all(&skill).unwrap();
        fs::write(skill.join("SKILL.md"), "---\nname: notes\ndescription: d\nx-omp-provenance:\n  sessions:\n    - 01a28e27-7b1c-7c3a-9f10-3b2a1c0d9e8f\n---\nBody.\n").unwrap();
        let other = managed_dir(&profile).join("sends");
        fs::create_dir_all(&other).unwrap();
        fs::write(other.join("SKILL.md"), format!("---\nname: sends\ndescription: d\n---\nUse {key} first.\n")).unwrap();
        let listed = learned_skills(&profile);
        fs::remove_dir_all(&dir).unwrap();
        assert!(!listed[0].hidden, "a chat's id in the header is no key");
        assert!(listed[1].hidden && !listed[1].text.contains("hunter2abc"), "said, and not shown: {}", listed[1].text);
    }

    #[test]
    fn front_matter_reads_lists_and_the_learned_block() {
        let f = front_matter("---\nname: a\ndescription: \"One, two: three\"\ntools: [read, grep]\nx-omp-provenance:\n  generator: manage_skill\n  created: 2026-12-20T03:47:58.624Z\n  sessions:\n    - s1\n    - s2\n  projects:\n    - /tmp\n---\nbody: not front matter\n");
        assert_eq!(text_of(&f, "description").as_deref(), Some("One, two: three"));
        assert_eq!(f.get("tools"), Some(&Val::List(vec!["read".into(), "grep".into()])));
        let Some(Val::Map(p)) = f.get("x-omp-provenance") else { panic!("no provenance") };
        assert_eq!(p.get("created"), Some(&Val::Text("2026-12-20T03:47:58.624Z".into())));
        assert_eq!(p.get("sessions"), Some(&Val::List(vec!["s1".into(), "s2".into()])));
        assert!(!f.contains_key("body"));
    }

    #[test]
    fn an_agent_can_change_files_when_its_own_tools_include_one_that_does() {
        let of = |tools: &str| can_change_files(&front_matter(&format!("---\nname: a\ndescription: d\n{tools}---\n")));
        assert!(!of("tools: read, grep, glob\n"));
        assert!(of("tools: read, edit\n"));
        assert!(of("tools:\n  - read\n  - bash\n"));
        assert!(!of("tools: []\n"));
        assert!(of(""), "no tools line means the engine's default set, which writes");
    }

    #[test]
    fn only_a_name_of_the_form_at_name_slash_skill_can_be_added() {
        assert!(valid_spec("@alice/pdf-tools") && valid_spec("@alice/pdf-tools@^1.2.0"));
        for bad in ["alice/pdf", "@alice", "@alice/pdf tools", "-g @a/b", "@a/b;rm", "@/x", "../../x", "@a/b@"] {
            assert!(!valid_spec(bad), "{bad}");
        }
    }

    #[test]
    fn a_switch_off_adds_the_name_once_and_a_switch_on_takes_it_out() {
        let list = vec!["a".to_owned()];
        assert_eq!(with_switch(&list, "b", false), ["a", "b"]);
        assert_eq!(with_switch(&["a".into(), "b".into()], "b", false), ["a", "b"]);
        assert_eq!(with_switch(&["a".into(), "b".into()], "a", true), ["b"]);
    }
}
