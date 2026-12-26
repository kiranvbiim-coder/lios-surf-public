//! The library's packs on the REAL pinned engine (scripted model): all are available at first and cost the model's request little; a job in
//! a field finds its agents and skills through the `library-index` skill and uses them; what is switched off can be neither found nor
//! started. `docs/design/LIBRARY-MOUNT.md`.

mod common;

use std::{
    collections::{BTreeMap, BTreeSet},
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use common::*;
use lios_engine::{ConfigStore, Profile, library, library_screen as screen};
use serde_json::Value;

fn shipped() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../resources/library").canonicalize().expect("resources/library is built by scripts/build-library.mjs")
}

fn manifest() -> Value {
    serde_json::from_str(&std::fs::read_to_string(shipped().join("manifest.json")).unwrap()).unwrap()
}

fn pack_ids() -> Vec<String> {
    manifest()["packs"].as_array().unwrap().iter().map(|p| p["id"].as_str().unwrap().to_owned()).collect()
}

/// `(name, description)` of every agent or skill that comes in a pack (`in_pack`) or in the core.
fn entries(kind: &str, in_pack: bool) -> Vec<(String, String)> {
    manifest()["entries"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["kind"] == kind && e["pack"].is_null() != in_pack)
        .map(|e| (e["name"].as_str().unwrap().to_owned(), e["description"].as_str().unwrap().to_owned()))
        .collect()
}

fn mount(profile: &Profile, _: &Path, _: &Path) {
    library::set_root(profile, &shipped()).unwrap();
}

/// The whole lists, to see what the engine can start and was not only told.
fn mount_full(profile: &Profile, a: &Path, b: &Path) {
    mount(profile, a, b);
    library::set_full_lists(profile).unwrap();
}

fn mount_core_only(profile: &Profile, _: &Path, _: &Path) {
    library::set_root(profile, &shipped()).unwrap();
    for id in pack_ids() {
        library::set_pack(profile, &id, false).unwrap();
    }
}

fn store(profile: &Profile) -> ConfigStore {
    ConfigStore::new(engine().unwrap(), profile.clone())
}

fn first_request(w: &World) -> Value {
    w.provider.requests().into_iter().find(|r| r.method == "POST").expect("the model was asked").body
}

/// The `task` tool's text: the engine's list of the agents it can start.
fn roster(body: &Value) -> String {
    body["tools"].as_array().unwrap().iter().filter(|t| t["function"]["name"] == "task").map(|t| t["function"]["description"].as_str().unwrap_or_default().to_owned()).collect()
}

/// Every piece of text the model is sent: messages and tool descriptions.
fn prompt_text(body: &Value) -> String {
    fn strings(v: &Value, out: &mut String) {
        match v {
            Value::String(s) => {
                out.push_str(s);
                out.push('\n');
            }
            Value::Array(a) => a.iter().for_each(|v| strings(v, out)),
            Value::Object(o) => o.values().for_each(|v| strings(v, out)),
            _ => {}
        }
    }
    let mut out = String::new();
    strings(body, &mut out);
    out
}

fn skill_commands(w: &World) -> BTreeSet<String> {
    w.process.handle().available_commands().unwrap().into_iter().filter_map(|c| c.name.strip_prefix("skill:").map(str::to_owned)).collect()
}

fn offered_agents(body: &Value) -> BTreeSet<String> {
    roster(body).lines().filter_map(|l| l.strip_prefix("- `")?.split('`').next().map(str::to_owned)).collect()
}

/// What the newest request's messages say: tool results included.
/// The chat's own last request: the engine's memory asks the same model beside it, without the chat's tools, and may come later.
fn last_messages(w: &World) -> String {
    let request = w.provider.requests().into_iter().filter(|r| r.method == "POST" && r.body["tools"].as_array().is_some_and(|t| t.len() > 5)).next_back().expect("the model was asked");
    prompt_text(&request.body["messages"])
}

/// Makes the model read one address with the engine's read tool and returns what came back.
fn read(w: &World, address: &str) -> String {
    w.run(&format!("Please TOOLCALL:call:read {{\"path\":\"{address}\"}}"), |d| panic!("reading the library asks nothing: {d:?}"));
    last_messages(w)
}

/// Starts helpers and waits until every one has stopped: agent name -> how it ended.
fn run_helpers(w: &World, jobs: &str, expected: usize) -> BTreeMap<String, String> {
    w.run(&format!("STARTHELPER:{jobs}"), |_| lios_engine::DialogAnswer::Value { value: "Approve".into() });
    let note = |event: &lios_engine::UiEvent, done: &mut BTreeMap<String, String>| {
        if let lios_engine::UiEvent::Helpers { helpers } = event {
            for h in helpers.iter().filter(|h| !h.can_stop) {
                done.insert(h.agent.clone(), h.status.to_string());
            }
        }
    };
    let mut done = BTreeMap::new();
    for event in w.log.borrow().iter() {
        note(event, &mut done);
    }
    let deadline = Instant::now() + Duration::from_secs(120);
    while done.len() < expected && Instant::now() < deadline {
        if let Ok(event) = w.events.recv_timeout(Duration::from_secs(5)) {
            note(&event, &mut done);
        }
    }
    done
}

/// A line of the file's own instructions, to see that a helper or a read really got it.
fn body_line(path: &str) -> String {
    let text = std::fs::read_to_string(shipped().join(path)).unwrap();
    let body = text.splitn(3, "---\n").nth(2).unwrap();
    body.lines().map(str::trim).filter(|l| l.len() > 40 && !l.contains(['"', '\\'])).next().unwrap().to_owned()
}

fn full_description(kind: &str, name: &str) -> String {
    entries(kind, true).into_iter().find(|e| e.0 == name).unwrap_or_else(|| panic!("no {name}")).1
}

/// Everything available: the request stays within 13% of what it was with the core alone (105,427 and 118,556 characters on 22 Dec 2026; the names of the skills are 3,400 of them),
/// every pack agent is offered by name and field, and no pack item's description is in it.
#[test]
fn with_everything_available_the_first_request_stays_near_that_of_the_core_alone() {
    let size = |name: &str, prepare: fn(&Profile, &Path, &Path)| {
        let w = world(name, false, prepare).unwrap();
        w.run("hello", |d| panic!("{d:?}"));
        let body = first_request(&w);
        let out = (body.to_string().chars().count(), roster(&body).chars().count(), body);
        w.finish();
        out
    };
    if engine().is_none() {
        return;
    }
    let (core, core_list, _) = size("pack-size-core", |p, a, b| { mount_core_only(p, a, b); library::set_full_lists(p).unwrap(); });
    let (all, all_list, body) = size("pack-size-all", mount_full);
    eprintln!("MEASURED characters: core only {core} (agent list {core_list}); everything available {all} (agent list {all_list})");
    // On Linux the engine itself adds a page on X11 windows to its browser tool (`browser-x11.md` of the pin, about 1,000 characters), library or not.
    let engines_own = if cfg!(target_os = "linux") { 1_050 } else { 0 };
    // Added on purpose since that day, measured on 24 Dec 2026: the tool that makes pictures (1,696) and the rule to say what it does while it works (448).
    let wanted_since = 2_150;
    assert!(all <= 119_500 + wanted_since + engines_own && all * 100 <= core * 113, "everything available: {all}, core only: {core}");
    assert!(all <= core + 14_000, "the library's own share: {all}, core only: {core}");

    let (agents, text) = (offered_agents(&body), prompt_text(&body));
    for (name, description) in entries("agent", true) {
        assert!(agents.contains(&name), "{name} can be started but is not offered");
        assert!(!text.contains(&description), "the full text of {name} is in the request");
    }
    for (name, description) in entries("skill", true) {
        assert!(!text.contains(&description), "the text of skill {name} is in the request");
    }
    assert!(text.contains("legal (contracts, privacy, compliance): ") && text.contains("master-agreement-generator"), "a field's skills are named");
    assert!(text.contains("skill://library-index/<field>.md") && text.contains("legal (contracts, privacy, compliance)"), "the model is told where to look");
}

#[test]
fn a_legal_job_finds_and_starts_a_legal_agent_and_a_software_job_finds_a_software_skill() {
    let Some(w) = world("pack-jobs", false, mount) else { return };
    let legal = read(&w, "skill://library-index/legal.md");
    assert!(legal.contains(&format!("- `legal-advisor`: {}", full_description("agent", "legal-advisor"))), "{legal}");
    let done = run_helpers(&w, "legal-advisor|counsel|Review the clause", 1);
    assert_eq!(done.get("legal-advisor").map(String::as_str), Some("done"), "{done:?}");
    let own = body_line("packs/legal/agents/legal-advisor.md");
    assert!(w.provider.requests().iter().any(|r| r.method == "POST" && prompt_text(&r.body["messages"]).contains(&own)), "the helper ran on the legal agent's instructions");

    let software = read(&w, "skill://library-index/software.md");
    assert!(software.contains(&format!("- `python-testing-patterns`: {}", full_description("skill", "python-testing-patterns"))), "{software}");
    let skill = read(&w, "skill://python-testing-patterns");
    assert!(skill.contains(&body_line("packs/software/skills/python-testing-patterns/SKILL.md")), "the skill itself is read");
    w.finish();
}

#[test]
fn what_is_switched_off_can_be_neither_found_nor_started() {
    let Some(w) = world("pack-off", false, |profile, project, outside| {
        mount_full(profile, project, outside);
        screen::set_on(&store(profile), profile, "pack", "legal", false).unwrap();
        screen::set_on(&store(profile), profile, "agent", "python-pro", false).unwrap();
        screen::set_on(&store(profile), profile, "skill", "python-testing-patterns", false).unwrap();
    }) else { return };
    w.run("hello", |d| panic!("{d:?}"));
    let body = first_request(&w);
    let (agents, text) = (offered_agents(&body), prompt_text(&body));
    let legal: Vec<(String, String)> = manifest()["entries"].as_array().unwrap().iter().filter(|e| e["pack"] == "legal").map(|e| (e["kind"].as_str().unwrap_or_default().to_owned(), e["name"].as_str().unwrap().to_owned())).filter(|e| e.0 != "asset").collect();
    for (kind, name) in &legal {
        if kind == "agent" {
            assert!(!agents.contains(name), "{name} of the pack that is off is offered");
        }
    }
    assert!(!agents.contains("python-pro") && agents.contains("rust-pro"));
    assert!(!text.contains("legal (contracts"), "the index does not name the field that is off");
    assert!(!skill_commands(&w).iter().any(|n| legal.iter().any(|(k, l)| k == "skill" && l == n)) && !skill_commands(&w).contains("python-testing-patterns"));
    for address in ["skill://library-index/legal.md", "skill://gdpr-data-handling", "skill://python-testing-patterns"] {
        let answer = read(&w, address);
        assert!(answer.contains("Unknown skill") || answer.contains("not found"), "{address} can still be read: {}", answer.chars().rev().take(900).collect::<Vec<_>>().into_iter().rev().collect::<String>());
    }
    let software = read(&w, "skill://library-index/software.md");
    assert!(software.contains("- `rust-pro`:") && !software.contains("- `python-pro`:") && !software.contains("- `python-testing-patterns`:"));
    for agent in ["legal-advisor", "python-pro"] {
        let done = run_helpers(&w, &format!("{agent}|no-{agent}|Say hello"), 0);
        let answer = last_messages(&w);
        assert!(done.is_empty() && (answer.contains(&format!("Unknown agent \"{agent}\"")) || answer.contains(&format!("Agent \"{agent}\" is disabled"))), "{agent} was started: {done:?}");
    }
    w.finish();
}

#[test]
fn every_shipped_agent_and_skill_loads_and_names_only_offered_tools() {
    let Some(w) = world("pack-all", false, mount_full) else { return };
    w.run("hello", |d| panic!("{d:?}"));
    let body = first_request(&w);
    let (agents, commands) = (offered_agents(&body), skill_commands(&w));
    let offered: BTreeSet<String> = w.offered_tools().into_iter().collect();
    let missing: Vec<String> = entries("agent", true).into_iter().chain(entries("agent", false)).map(|e| e.0).filter(|n| !agents.contains(n)).collect();
    assert!(missing.is_empty(), "agents that did not load: {missing:?}");
    let missing: Vec<String> = entries("skill", true).into_iter().chain(entries("skill", false)).map(|e| e.0).filter(|n| !commands.contains(n)).collect();
    assert!(missing.is_empty(), "skills that did not load: {missing:?}");
    let unknown: Vec<String> = roster(&body)
        .lines()
        .filter_map(|l| Some((l.strip_prefix("- `")?.split('`').next()?.to_owned(), l.split("(tools: ").nth(1)?.split(')').next()?.to_owned())))
        .flat_map(|(name, tools)| tools.split(", ").filter(|t| !offered.contains(*t)).map(|t| format!("{name}: {t}")).collect::<Vec<_>>())
        .collect();
    assert!(unknown.is_empty(), "tools an agent names that are not offered: {unknown:?}");
    w.finish();
}

#[test]
fn one_agent_of_every_pack_starts_and_finishes_as_a_helper() {
    let mut picked: BTreeMap<String, String> = BTreeMap::new();
    for e in manifest()["entries"].as_array().unwrap().iter().filter(|e| e["kind"] == "agent" && !e["pack"].is_null()) {
        picked.entry(e["pack"].as_str().unwrap().to_owned()).or_insert_with(|| e["name"].as_str().unwrap().to_owned());
    }
    assert_eq!(picked.len(), pack_ids().len() - 1, "every pack has an agent, but More finance, whose agents nobody has read yet");
    let Some(w) = world("pack-spawn", false, mount) else { return };
    let jobs = picked.iter().map(|(pack, agent)| format!("{agent}|{pack}|Say hello")).collect::<Vec<_>>().join(";;");
    let done = run_helpers(&w, &jobs, picked.len());
    for agent in picked.values() {
        assert_eq!(done.get(agent).map(String::as_str), Some("done"), "{agent}: {done:?}");
    }
    w.finish();
}

#[test]
fn one_item_of_an_off_pack_can_be_switched_on_alone_and_the_pack_switch_turns_all_on_or_off() {
    let (agent, _) = entries("agent", true).into_iter().find(|e| e.0 == "legal-advisor").expect("the legal pack has legal-advisor");
    let legal = |kind: &str| -> BTreeSet<String> {
        manifest()["entries"].as_array().unwrap().iter().filter(|e| e["kind"] == kind && e["pack"] == "legal").map(|e| e["name"].as_str().unwrap().to_owned()).collect()
    };
    let launch = |name: &str, prepare: &dyn Fn(&Profile)| -> (BTreeSet<String>, BTreeSet<String>, screen::View) {
        let w = world(name, false, |profile, project, outside| {
            mount_full(profile, project, outside);
            prepare(profile);
        })
        .unwrap();
        w.run("hello", |d| panic!("{d:?}"));
        let out = (offered_agents(&first_request(&w)), skill_commands(&w), screen::view(&store(&w.profile), &w.profile, Some(&w.project)));
        w.finish();
        out
    };
    if engine().is_none() {
        return;
    }
    let (agents, skills, view) = launch("pack-pick", &|p| {
        screen::set_on(&store(p), p, "pack", "legal", false).unwrap();
        screen::set_on(&store(p), p, "agent", &agent, true).unwrap();
    });
    let legal_agents: Vec<&String> = agents.iter().filter(|n| legal("agent").contains(*n)).collect();
    assert_eq!(legal_agents, [&agent], "only the picked one");
    assert!(skills.iter().all(|n| !legal("skill").contains(n)));
    let row = view.packs.iter().find(|p| p.id == "legal").unwrap();
    assert!(row.on && row.agents == legal("agent").len());
    assert_eq!(view.items.iter().filter(|i| i.pack.as_deref() == Some("legal") && i.on).map(|i| i.name.as_str()).collect::<Vec<_>>(), [agent.as_str()]);

    let (agents, skills, view) = launch("pack-on", &|p| {
        screen::set_on(&store(p), p, "pack", "legal", false).unwrap();
        screen::set_on(&store(p), p, "agent", &agent, true).unwrap();
        screen::set_on(&store(p), p, "pack", "legal", true).unwrap();
    });
    assert!(legal("agent").is_subset(&agents) && legal("skill").is_subset(&skills), "switching the pack on switches all of it on");
    assert!(view.items.iter().filter(|i| i.pack.as_deref() == Some("legal")).all(|i| i.on));

    let (agents, skills, view) = launch("pack-offagain", &|p| {
        screen::set_on(&store(p), p, "pack", "legal", true).unwrap();
        screen::set_on(&store(p), p, "agent", &agent, false).unwrap();
        screen::set_on(&store(p), p, "pack", "legal", false).unwrap();
    });
    assert!(agents.is_disjoint(&legal("agent")) && skills.is_disjoint(&legal("skill")));
    assert!(view.items.iter().filter(|i| i.pack.as_deref() == Some("legal")).all(|i| !i.on));
    assert!(view.packs.iter().all(|p| p.on == (p.id != "legal")), "only the one switched off is off");
}


/// F87: the model is told less, and can still find and start everything.
#[test]
fn the_short_lists_leave_every_helper_findable_by_name() {
    let Some(full) = common::world("lists-full", false, mount_full) else { return };
    full.run("hello", |d| panic!("{d:?}"));
    let everything = offered_agents(&first_request(&full));
    let long = roster(&first_request(&full)).len();
    full.finish();
    let Some(w) = common::world("lists-short", false, mount) else { return };
    w.run("hello", |d| panic!("{d:?}"));
    let listed = offered_agents(&first_request(&w));
    assert!(roster(&first_request(&w)).len() * 2 < long, "the list is short");
    let mut found = String::new();
    for field in pack_ids().iter().map(String::as_str).chain(["finance"]) {
        found.push_str(&read(&w, &format!("skill://library-index/{field}.md")));
    }
    let missing: Vec<&String> = everything.iter().filter(|a| !listed.contains(*a) && !found.contains(&format!("`{a}`"))).collect();
    assert!(missing.is_empty(), "neither listed nor in a field's file: {missing:?}");
    w.finish();
}
