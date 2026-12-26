//! The bundled agent library on the REAL pinned engine (scripted model): it mounts only when it verifies, its agents and skills appear next
//! to the engine's own, and a person's own agent or skill of the same name wins. `docs/design/LIBRARY-MOUNT.md`.

mod common;

use std::path::{Path, PathBuf};

use common::*;
use lios_engine::library;

fn shipped() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../resources/library").canonicalize().expect("resources/library is built by scripts/build-library.mjs")
}

fn copy_tree(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for item in std::fs::read_dir(from).unwrap() {
        let item = item.unwrap();
        let target = to.join(item.file_name());
        if item.file_type().unwrap().is_dir() {
            copy_tree(&item.path(), &target);
        } else {
            std::fs::copy(item.path(), target).unwrap();
        }
    }
}

/// The `task` tool's text in the newest request: it lists the agents the engine can start, and nothing else mentions them.
fn roster(w: &World) -> String {
    let requests: Vec<_> = w.provider.requests().into_iter().filter(|r| r.method == "POST").collect();
    let tools = requests.first().expect("the model was never asked").body["tools"].as_array().cloned().unwrap_or_default();
    tools.iter().filter(|t| t["function"]["name"] == "task").map(|t| t["function"]["description"].as_str().unwrap_or_default().to_owned()).collect::<Vec<_>>().join("\n")
}

const OWN_AGENT: &str = "---\nname: comps-analyst\ndescription: USER-OWN-COMPS written by the person.\n---\nYou are the person's own agent.\n";
const OWN_SKILL: &str = "---\nname: source-ledger\ndescription: The person's own sources skill.\n---\nUSER-OWN-SOURCES-BODY\n";

fn skills_of(w: &World) -> Vec<String> {
    w.process.handle().available_commands().unwrap().into_iter().filter(|c| c.name.starts_with("skill:")).map(|c| c.name).collect()
}

fn read_skill_result(w: &World, skill: &str) -> String {
    w.run(&format!("Please TOOLCALL:call:read {{\"path\":\"skill://{skill}\"}}"), |d| panic!("reading a skill asks nothing: {d:?}"));
    let requests: Vec<_> = w.provider.requests().into_iter().filter(|r| r.method == "POST").collect();
    requests.last().unwrap().body["messages"].to_string()
}

/// The library as the app ships it, copied so a test can change it.
fn copy_of_shipped(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("lios-library-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    copy_tree(&shipped(), &dir);
    dir
}

#[test]
fn the_library_loads_beside_the_engines_own_agents_and_a_skill_is_readable() {
    let Some(w) = world("lib-load", false, |profile, _, _| {
        library::set_root(profile, &shipped()).unwrap();
        library::set_full_lists(profile).unwrap();
    }) else { return };
    let text = read_skill_result(&w, "source-ledger");
    let roster = roster(&w);
    for agent in ["finance-lead", "comps-analyst", "earnings-analyst", "claim-verifier", "gl-reconciler"] {
        assert!(roster.contains(&format!("- `{agent}`")), "{agent} is offered to the model:\n{roster}");
    }
    for bundled in ["scout", "reviewer", "security-reviewer", "task", "sonic"] {
        assert!(roster.contains(&format!("- `{bundled}`")), "the engine's own {bundled} still shows:\n{roster}");
    }
    assert!(text.contains("source-ledger"), "the skill file was read through skill://: {}", &text[..text.len().min(400)]);
    assert!(!text.contains("Unknown skill") && !text.contains("not found"), "{}", &text[..text.len().min(600)]);
    let names = skills_of(&w);
    // Left out (scripts/library-changes.mjs): neither offered nor to be loaded by its address.
    let gone = read_skill_result(&w, "dcf-model");
    assert!(gone.contains("Unknown skill") || gone.contains("not found"), "a left-out skill can still be read: {}", &gone[..gone.len().min(600)]);
    assert!(!roster.contains("- `dcf-modeller`") && !names.contains(&"skill:dcf-model".to_owned()), "what is left out is not offered");
    let manifest: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(shipped().join("manifest.json")).unwrap()).unwrap();
    let not_offered: Vec<String> = manifest["entries"].as_array().unwrap().iter().filter(|e| e["kind"] == "skill" && e["pack"].is_null()).map(|e| e["name"].as_str().unwrap().to_owned()).filter(|n| !names.contains(&format!("skill:{n}"))).collect();
    assert!(not_offered.is_empty(), "library skills the engine did not load: {not_offered:?}");
    w.finish();
}

#[test]
fn a_persons_own_agent_and_skill_of_the_same_name_win() {
    let Some(w) = world("lib-override", false, |profile, _, _| {
        library::set_root(profile, &shipped()).unwrap();
        library::set_full_lists(profile).unwrap();
        let agents = profile.root().join("config/agent/agents");
        std::fs::create_dir_all(&agents).unwrap();
        std::fs::write(agents.join("comps-analyst.md"), OWN_AGENT).unwrap();
        let skill = lios_engine::skills_own::user_dir(profile.root()).join("source-ledger");
        std::fs::create_dir_all(&skill).unwrap();
        std::fs::write(skill.join("SKILL.md"), OWN_SKILL).unwrap();
    }) else { return };
    let text = read_skill_result(&w, "source-ledger");
    let roster = roster(&w);
    assert!(roster.contains("USER-OWN-COMPS"), "the person's agent is the one offered:\n{roster}");
    assert_eq!(roster.matches("- `comps-analyst`").count(), 1, "the library's copy of the same name is not offered as well:\n{roster}");
    assert!(roster.contains("- `finance-lead`"), "the rest of the library is still there");
    assert!(text.contains("USER-OWN-SOURCES-BODY"), "the person's skill answers to skill://source-ledger");
    w.finish();
}

#[test]
fn a_library_with_one_changed_byte_is_not_mounted_and_the_rest_still_works() {
    let copy = copy_of_shipped("tamper");
    let file = copy.join("agents/finance-lead.md");
    let mut bytes = std::fs::read(&file).unwrap();
    *bytes.last_mut().unwrap() ^= 1;
    std::fs::write(&file, bytes).unwrap();
    let status = library::check(&copy);
    assert_eq!(status.line().as_deref(), Some(library::NOT_VERIFIED));
    assert!(status.mounted().is_none());
    let root = copy.clone();
    let Some(w) = world("lib-tamper", false, move |profile, _, _| {
        std::fs::create_dir_all(profile.root().join("config/agent/agents")).unwrap();
        std::fs::write(profile.root().join("config/agent/agents/own-helper.md"), "---\nname: own-helper\ndescription: USER-OWN-HELPER\n---\nbody\n").unwrap();
        library::set_root(profile, &root).unwrap();
        library::set_full_lists(profile).unwrap();
    }) else { return };
    w.run("hello", |d| panic!("{d:?}"));
    let roster = roster(&w);
    assert!(!roster.contains("finance-lead") && !roster.contains("comps-analyst"), "nothing of an unverified library is mounted:\n{roster}");
    assert!(roster.contains("USER-OWN-HELPER") && roster.contains("- `scout`"), "the person's own agents and the engine's still load:\n{roster}");
    assert!(!skills_of(&w).contains(&"skill:source-ledger".to_owned()));
    w.finish();
    let _ = std::fs::remove_dir_all(copy);
}

#[test]
fn every_library_agent_parses_and_names_only_tools_the_engine_offers() {
    let Some(w) = world("lib-tools", false, |profile, _, _| {
        library::set_root(profile, &shipped()).unwrap();
        library::set_full_lists(profile).unwrap();
    }) else { return };
    w.run("hello", |d| panic!("{d:?}"));
    let roster = roster(&w);
    let offered: std::collections::BTreeSet<String> = w.offered_tools().into_iter().collect();
    let manifest: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(shipped().join("manifest.json")).unwrap()).unwrap();
    let mut missing = vec![];
    let mut unknown = vec![];
    for e in manifest["entries"].as_array().unwrap().iter().filter(|e| e["kind"] == "agent" && e["pack"].is_null()) {
        let name = e["name"].as_str().unwrap();
        let Some(line) = roster.lines().find(|l| l.starts_with(&format!("- `{name}`"))) else { missing.push(name.to_owned()); continue };
        if let Some(tools) = line.split("(tools: ").nth(1).and_then(|t| t.split(')').next()) {
            for tool in tools.split(", ") {
                if !offered.contains(tool) {
                    unknown.push(format!("{name}: {tool}"));
                }
            }
        }
    }
    eprintln!("OFFERED {offered:?}");
    assert!(missing.is_empty(), "agents that did not load: {missing:?}");
    assert!(unknown.is_empty(), "tools an agent names that the engine's main session does not offer: {unknown:?}");
    w.finish();
}

#[test]
fn the_finance_lead_starts_and_finishes_as_a_helper() {
    let Some(w) = world("lib-helper", false, |profile, _, _| library::set_root(profile, &shipped()).unwrap()) else { return };
    w.run("STARTHELPER:finance-lead|lead|Say hello", |_| lios_engine::DialogAnswer::Value { value: "Approve".into() });
    // The helper runs beside the person's turn; wait for its card to say it is no longer running.
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(60);
    let mut last: Option<Vec<lios_engine::HelperView>> = None;
    while std::time::Instant::now() < deadline {
        match w.events.recv_timeout(std::time::Duration::from_secs(5)) {
            Ok(lios_engine::UiEvent::Helpers { helpers }) => {
                let done = !helpers.is_empty() && helpers.iter().all(|h| !h.can_stop);
                last = Some(helpers);
                if done {
                    break;
                }
            }
            _ => {}
        }
    }
    let helpers = last.expect("a helper card was shown");
    let lead = helpers.iter().find(|h| h.agent == "finance-lead").unwrap_or_else(|| panic!("the helper is the library's finance-lead: {helpers:?}"));
    assert_eq!(lead.status, "done", "it finished: {lead:?}");
    w.finish();
}

// ---- the build script: nothing without a licence ships ----------------------------------------------------------------------------

fn node() -> Option<std::process::Command> {
    std::process::Command::new("node").arg("--version").output().ok()?;
    let mut c = std::process::Command::new("node");
    c.arg(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../scripts/build-library.mjs"));
    Some(c)
}

/// A workspace with one agent folder and a sources list whose entry carries `licence` (as JSON text, e.g. `"MIT"` or `""`).
fn workspace(name: &str, licence: &str, second_agent: bool) -> (PathBuf, PathBuf) {
    let dir = std::env::temp_dir().join(format!("lios-libbuild-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("agents/a")).unwrap();
    std::fs::create_dir_all(dir.join("agents/b")).unwrap();
    std::fs::write(dir.join("agents/a/one.md"), "---\nname: one\ndescription: first\ntools: read\n---\nbody\n").unwrap();
    std::fs::write(dir.join("agents/a/LICENSE"), "licence text").unwrap();
    std::fs::write(dir.join("agents/b/one.md"), "---\nname: one\ndescription: clash\n---\nbody\n").unwrap();
    let mut sources = vec![format!(r#"{{"id":"a","dir":"agents/a","kind":"agents","domain":"d","licence":{licence},"origin":"o","licenceFile":"LICENSE"}}"#)];
    if second_agent {
        sources.push(r#"{"id":"b","dir":"agents/b","kind":"agents","domain":"d","licence":"LicenseRef-Limuria-own","origin":"o"}"#.to_owned());
    }
    let file = dir.join("sources.json");
    std::fs::write(&file, format!(r#"{{"sources":[{}]}}"#, sources.join(","))).unwrap();
    (dir, file)
}

fn build(dir: &Path, sources: &Path) -> (bool, String, PathBuf) {
    let out = dir.join("out");
    let result = node().unwrap().args(["--sources", &sources.to_string_lossy(), "--workspace", &dir.to_string_lossy(), "--out", &out.to_string_lossy()]).output().unwrap();
    (result.status.success(), String::from_utf8_lossy(&result.stderr).into_owned(), out)
}

#[test]
fn a_source_with_no_licence_or_an_unknown_one_makes_the_build_fail_and_writes_nothing() {
    if node().is_none() {
        return;
    }
    for licence in ["\"\"", "\"none\"", "\"proprietary\""] {
        let (dir, sources) = workspace("nolicence", licence, false);
        let (ok, stderr, out) = build(&dir, &sources);
        assert!(!ok, "licence {licence} must fail the build");
        assert!(stderr.contains("licence"), "{stderr}");
        assert!(!out.exists(), "no library is written when the build fails");
        let _ = std::fs::remove_dir_all(dir);
    }
    let (dir, sources) = workspace("licensed", "\"MIT\"", false);
    let (ok, stderr, out) = build(&dir, &sources);
    assert!(ok, "{stderr}");
    assert!(library::check(&out).mounted().is_some(), "what the build writes passes the app's own check");
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn two_agents_with_the_same_name_make_the_build_fail() {
    if node().is_none() {
        return;
    }
    let (dir, sources) = workspace("clash", "\"MIT\"", true);
    let (ok, stderr, _) = build(&dir, &sources);
    assert!(!ok && stderr.contains("name clash"), "{stderr}");
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn the_shipped_library_is_exactly_what_the_script_builds_from_the_workspace() {
    let workspace = PathBuf::from(std::env::var("LIOS_AGENTS_WORKSPACE").unwrap_or_else(|_| format!("{}/Desktop/lios-pi-agents", std::env::var("HOME").unwrap())));
    let Some(mut cmd) = node() else { return };
    if !workspace.exists() {
        return;
    }
    let out = std::env::temp_dir().join(format!("lios-libbuild-same-{}", std::process::id()));
    let result = cmd.args(["--workspace", &workspace.to_string_lossy(), "--out", &out.to_string_lossy()]).output().unwrap();
    assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
    assert_eq!(std::fs::read(out.join("manifest.json")).unwrap(), std::fs::read(shipped().join("manifest.json")).unwrap(), "resources/library is stale: run node scripts/build-library.mjs");
    let _ = std::fs::remove_dir_all(out);
}
