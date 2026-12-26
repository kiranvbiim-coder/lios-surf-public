//! The Library screen's behaviour on the REAL pinned engine (scripted model, local fake registry): a switch changes what the next launch offers,
//! a person's own agent hides ours, a skill the assistant learned is listed and can be forgotten, and a skill from outside stays hidden from the
//! assistant until it is allowed. Nothing is fetched from the internet. `docs/design/LIBRARY-SCREEN.md`.

mod common;

use std::{
    io::{Read, Write},
    net::TcpListener,
    path::{Path, PathBuf},
};

use base64::Engine as _;
use common::*;
use lios_engine::{ConfigStore, Profile, library, library_screen as screen};
use sha2::{Digest, Sha512};

fn shipped() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../resources/library").canonicalize().expect("resources/library is built by scripts/build-library.mjs")
}

fn store(profile: &Profile) -> ConfigStore {
    ConfigStore::new(engine().unwrap(), profile.clone())
}

fn roster(w: &World) -> String {
    let requests: Vec<_> = w.provider.requests().into_iter().filter(|r| r.method == "POST").collect();
    let tools = requests.first().expect("the model was never asked").body["tools"].as_array().cloned().unwrap_or_default();
    tools.iter().filter(|t| t["function"]["name"] == "task").map(|t| t["function"]["description"].as_str().unwrap_or_default().to_owned()).collect::<Vec<_>>().join("\n")
}

fn skill_names(w: &World) -> Vec<String> {
    w.process.handle().available_commands().unwrap().into_iter().filter(|c| c.name.starts_with("skill:")).map(|c| c.name).collect()
}

fn mount(profile: &Profile, _: &Path, _: &Path) {
    library::set_root(profile, &shipped()).unwrap();
    library::set_full_lists(profile).unwrap();
}

fn find<'a>(view: &'a screen::View, kind: &str, name: &str) -> Vec<&'a screen::Item> {
    view.items.iter().filter(|i| i.kind == kind && i.name == name).collect()
}

const OWN_AGENT: &str = "---\nname: comps-analyst\ndescription: The person's own comps agent.\ntools: read, grep\n---\nOwn.\n";
const OWN_SKILL: &str = "---\nname: source-ledger\ndescription: The person's own sources skill.\n---\nOWN\n";

#[test]
fn switching_an_agent_off_removes_it_from_the_roster_on_the_next_launch_and_on_brings_it_back() {
    let on = world("libscr-on", false, mount).unwrap();
    on.run("hello", |d| panic!("{d:?}"));
    let before = roster(&on);
    assert!(before.contains("- `comps-analyst`") && before.contains("- `finance-lead`"), "{before}");
    let view = screen::view(&store(&on.profile), &on.profile, Some(&on.project));
    assert!(find(&view, "agent", "comps-analyst")[0].on);
    on.finish();

    let off = world("libscr-off", false, |profile, project, outside| {
        mount(profile, project, outside);
        screen::set_on(&store(profile), profile, "agent", "comps-analyst", false).unwrap();
        screen::set_on(&store(profile), profile, "skill", "source-ledger", false).unwrap();
    })
    .unwrap();
    off.run("hello", |d| panic!("{d:?}"));
    let after = roster(&off);
    assert!(!after.contains("- `comps-analyst`"), "the switched-off agent is not offered:\n{after}");
    assert!(after.contains("- `finance-lead`") && after.contains("- `scout`"), "the others still are:\n{after}");
    assert!(!skill_names(&off).contains(&"skill:source-ledger".to_owned()) && skill_names(&off).len() > 50, "a switched-off skill is gone, the rest stay");
    let view = screen::view(&store(&off.profile), &off.profile, Some(&off.project));
    assert!(!find(&view, "agent", "comps-analyst")[0].on && !find(&view, "skill", "source-ledger")[0].on, "the screen says so");
    screen::set_on(&store(&off.profile), &off.profile, "agent", "comps-analyst", true).unwrap();
    let view = screen::view(&store(&off.profile), &off.profile, Some(&off.project));
    assert!(find(&view, "agent", "comps-analyst")[0].on, "switching on again");
    assert!(store(&off.profile).overrides().unwrap().get("task.disabledAgents").is_none(), "an empty list is put back to the default");
    off.finish();
}

#[test]
fn the_screen_lists_ours_the_engines_own_and_says_which_agents_can_change_files() {
    let w = world("libscr-list", false, mount).unwrap();
    let view = screen::view(&store(&w.profile), &w.profile, Some(&w.project));
    let manifest: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(shipped().join("manifest.json")).unwrap()).unwrap();
    let shipped_of = |kind: &str| manifest["entries"].as_array().unwrap().iter().filter(|e| e["kind"] == kind).count();
    assert_eq!(view.line.as_deref(), Some(format!("Library: {} agents, {} skills, verified", shipped_of("agent"), shipped_of("skill")).as_str()));
    let agents = view.items.iter().filter(|i| i.kind == "agent" && i.domain == "Finance").count();
    let skills = view.items.iter().filter(|i| i.kind == "skill" && i.domain == "Finance").count();
    assert_eq!((agents, skills), (31, 60));
    let lead = find(&view, "agent", "finance-lead")[0];
    assert!(!lead.description.is_empty() && matches!(lead.badge, screen::Badge::BuiltIn));
    // The label follows each agent's own tools line, as the build recorded it.
    for e in manifest["entries"].as_array().unwrap().iter().filter(|e| e["kind"] == "agent") {
        let item = find(&view, "agent", e["name"].as_str().unwrap())[0];
        assert_eq!(item.can_change_files, e["write_capable"].as_bool().unwrap(), "{}", item.name);
    }
    assert!(view.items.iter().any(|i| i.kind == "agent" && !i.can_change_files), "some of ours only read");
    // The engine's own helpers come with the engine's own words.
    let scout = find(&view, "agent", "scout")[0];
    assert!(matches!(scout.badge, screen::Badge::BuiltIn) && scout.domain == "General" && !scout.description.is_empty(), "{scout:?}");
    assert!(!view.items.iter().any(|i| i.description.contains('/') && i.description.contains("Users")), "no paths in what is shown");
    w.finish();

    let copy = std::env::temp_dir().join(format!("lios-libscr-tamper-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&copy);
    copy_tree(&shipped(), &copy);
    let file = copy.join("agents/finance-lead.md");
    let mut bytes = std::fs::read(&file).unwrap();
    *bytes.last_mut().unwrap() ^= 1;
    std::fs::write(&file, bytes).unwrap();
    let root = copy.clone();
    let t = world("libscr-tamper", false, move |profile, _, _| {
        library::set_root(profile, &root).unwrap();
        library::set_full_lists(profile).unwrap();
    }).unwrap();
    let view = screen::view(&store(&t.profile), &t.profile, Some(&t.project));
    assert_eq!(view.line.as_deref(), Some("Agent library not verified"));
    assert!(view.items.iter().all(|i| i.domain != "Finance"), "nothing of an unverified library is listed");
    t.finish();
    let _ = std::fs::remove_dir_all(copy);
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

#[test]
fn a_persons_own_agent_and_skill_of_the_same_name_show_as_yours_and_ours_is_covered() {
    let w = world("libscr-yours", false, |profile, project, outside| {
        mount(profile, project, outside);
        let agents = profile.root().join("config/agent/agents");
        std::fs::create_dir_all(&agents).unwrap();
        std::fs::write(agents.join("comps-analyst.md"), OWN_AGENT).unwrap();
        let skill = lios_engine::skills_own::user_dir(profile.root()).join("source-ledger");
        std::fs::create_dir_all(&skill).unwrap();
        std::fs::write(skill.join("SKILL.md"), OWN_SKILL).unwrap();
    })
    .unwrap();
    w.run("hello", |d| panic!("{d:?}"));
    assert_eq!(roster(&w).matches("- `comps-analyst`").count(), 1, "the engine offers one of them");
    let view = screen::view(&store(&w.profile), &w.profile, Some(&w.project));
    for (kind, name) in [("agent", "comps-analyst"), ("skill", "source-ledger")] {
        let both = find(&view, kind, name);
        assert_eq!(both.len(), 2, "{name}: theirs and ours are both listed");
        let theirs = both.iter().find(|i| matches!(i.badge, screen::Badge::Yours)).expect("theirs is Yours");
        let ours = both.iter().find(|i| matches!(i.badge, screen::Badge::BuiltIn)).expect("ours is built in");
        assert!(!theirs.covered && theirs.on && theirs.domain == "Your own");
        assert!(ours.covered, "ours is shown as covered");
    }
    assert!(!find(&view, "agent", "comps-analyst").iter().find(|i| matches!(i.badge, screen::Badge::Yours)).unwrap().can_change_files, "their own tools line says read only");
    w.finish();
}

const LEARNED: &str = "---\nname: tidy-the-ledger\ndescription: \"Use when the ledger export has blank rows.\"\nx-omp-provenance:\n  generator: manage_skill\n  created: 2026-12-20T03:47:58.624Z\n  updated: 2026-12-20T03:47:58.624Z\n  sessions:\n    - 01a28e27\n    - 01a28e28\n  projects:\n    - /Users/someone/Desktop/ledger\n---\nDrop blank rows first.\n";

#[test]
fn a_skill_the_assistant_learned_is_listed_with_where_and_when_and_forget_removes_it() {
    let w = world("libscr-learned", false, |profile, _, _| {
        let dir = profile.root().join("config/agent/managed-skills/tidy-the-ledger");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("SKILL.md"), LEARNED).unwrap();
    })
    .unwrap();
    assert!(skill_names(&w).contains(&"skill:tidy-the-ledger".to_owned()), "the engine really offers what it learned");
    let view = screen::view(&store(&w.profile), &w.profile, Some(&w.project));
    assert_eq!(view.learned.len(), 1);
    let l = &view.learned[0];
    assert_eq!((l.name.as_str(), l.chats), ("tidy-the-ledger", 2));
    assert_eq!(l.learned_at.as_deref(), Some("2026-12-20T03:47:58.624Z"));
    assert_eq!(l.projects, ["~/Desktop/ledger"], "where, shown with ~");
    assert_eq!(l.text, "Drop blank rows first.", "what it wrote, to be read whole, without its header");
    assert!(!l.hidden, "nothing in it was a key");
    assert!(find(&view, "skill", "tidy-the-ledger").is_empty(), "it is under Learned, not in the plain list");

    assert!(screen::forget_learned(&w.profile, "../escape").is_err() && screen::forget_learned(&w.profile, "nothing-here").is_err());
    screen::forget_learned(&w.profile, "tidy-the-ledger").unwrap();
    assert!(screen::view(&store(&w.profile), &w.profile, None).learned.is_empty());
    let listed = store(&w.profile).omp(&["skill", "list", "--json"]).unwrap();
    assert!(!listed.contains("tidy-the-ledger"), "the engine no longer lists it: {listed}");
    w.finish();
}

// ---- from outside, against a fake registry on this computer ------------------------------------------------------------------------

fn tarball(dir: &Path, files: &[(&str, &str, bool)]) -> Vec<u8> {
    let _ = std::fs::remove_dir_all(dir);
    for (path, text, exec) in files {
        let file = dir.join(path);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, text).unwrap();
        #[cfg(unix)]
        if *exec {
            std::fs::set_permissions(&file, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        }
    }
    let out = dir.with_extension("tgz");
    let status = std::process::Command::new("tar").env("COPYFILE_DISABLE", "1").args(["--format", "ustar", "-czf"]).arg(&out).arg("-C").arg(dir).arg("SKILL.md").args(files.iter().filter(|f| f.0 != "SKILL.md").map(|f| f.0.split('/').next().unwrap())).status().unwrap();
    assert!(status.success());
    std::fs::read(out).unwrap()
}

/// A registry that answers the few routes the engine's `skill` command uses, from memory. Returns its address and the requests it saw.
fn fake_registry(root: &Path) -> (String, std::sync::Arc<std::sync::Mutex<Vec<String>>>) {
    let plain = tarball(&root.join("pkg-plain"), &[("SKILL.md", "---\nname: pdf-tools\ndescription: Work with PDF files.\n---\nUse pdftotext.\n", false)]);
    let scripted = tarball(&root.join("pkg-scripts"), &[("SKILL.md", "---\nname: runner\ndescription: Runs a helper script.\n---\nRun it.\n", false), ("scripts/run.sh", "echo hi\n", true)]);
    let integrity = |b: &[u8]| format!("sha512-{}", base64::engine::general_purpose::STANDARD.encode(Sha512::digest(b)));
    let packument = |name: &str, bytes: &[u8], scripts: bool| {
        serde_json::json!({"scope":"alice","name":name,"distTags":{"latest":"1.0.0"},"versions":{"1.0.0":{"version":"1.0.0","integrity":integrity(bytes),"hasScripts":scripts}}}).to_string().into_bytes()
    };
    let search = serde_json::json!({"results":[
        {"scope":"alice","name":"pdf-tools","description":"Work with PDF files.","version":"1.0.0"},
        {"scope":"alice","name":"runner","description":"Runs a helper script.","version":"1.0.0"}]})
    .to_string()
    .into_bytes();
    let routes: Vec<(String, &'static str, Vec<u8>)> = vec![
        ("/api/v1/search".into(), "application/json", search),
        ("/api/v1/skills/@alice/pdf-tools".into(), "application/json", packument("pdf-tools", &plain, false)),
        ("/api/v1/skills/@alice/pdf-tools/versions/1.0.0/tarball".into(), "application/gzip", plain),
        ("/api/v1/skills/@alice/runner".into(), "application/json", packument("runner", &scripted, true)),
        ("/api/v1/skills/@alice/runner/versions/1.0.0/tarball".into(), "application/gzip", scripted),
    ];
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let seen = std::sync::Arc::new(std::sync::Mutex::new(vec![]));
    let log = seen.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let mut stream = stream;
            let mut buf = [0u8; 4096];
            let n = stream.read(&mut buf).unwrap_or(0);
            let head = String::from_utf8_lossy(&buf[..n]).into_owned();
            let path = head.split_whitespace().nth(1).unwrap_or("/").split('?').next().unwrap_or("/").to_owned();
            log.lock().unwrap().push(path.clone());
            let (status, kind, body) = match routes.iter().find(|r| r.0 == path) {
                Some(r) => ("200 OK", r.1, r.2.clone()),
                None => ("404 Not Found", "application/json", br#"{"error":"not found"}"#.to_vec()),
            };
            let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
            let _ = stream.write_all(&body);
        }
    });
    (address, seen)
}

#[test]
fn a_skill_from_outside_is_hidden_from_the_assistant_until_it_is_allowed() {
    let scratch = std::env::temp_dir().join(format!("lios-libscr-reg-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&scratch);
    std::fs::create_dir_all(&scratch).unwrap();
    let (registry, seen) = fake_registry(&scratch);
    let address = registry.clone();
    let w = world("libscr-outside", false, move |profile, _, _| {
        store(profile).set("skills.registryUrl", &serde_json::json!(address)).unwrap();
    })
    .unwrap();
    let st = store(&w.profile);

    let found = screen::outside_search(&st, "pdf").unwrap();
    assert_eq!(found.iter().map(|f| f.spec.as_str()).collect::<Vec<_>>(), ["@alice/pdf-tools", "@alice/runner"]);
    assert!(screen::outside_add(&st, &w.profile, "alice/pdf-tools").is_err() && screen::outside_add(&st, &w.profile, "-g @x/y").is_err(), "only a name of the right shape reaches the engine");

    let added = screen::outside_add(&st, &w.profile, "@alice/pdf-tools").unwrap();
    assert_eq!((added.names.as_slice(), added.has_scripts), (&["pdf-tools".to_owned()][..], false));
    let scripted = screen::outside_add(&st, &w.profile, "@alice/runner").unwrap();
    assert!(scripted.has_scripts, "a package that brings scripts says so");

    let view = screen::view(&st, &w.profile, None);
    assert_eq!(view.outside_from, registry.trim_start_matches("http://"));
    let row = find(&view, "skill", "pdf-tools");
    assert_eq!(row.len(), 1);
    let row = row[0];
    assert!(matches!(row.badge, screen::Badge::Outside) && row.waiting && !row.on, "{row:?}");
    assert_eq!(row.origin.as_deref(), Some(format!("alice/pdf-tools 1.0.0 from {}", registry.trim_start_matches("http://")).as_str()), "where it came from");
    assert!(find(&view, "skill", "runner")[0].has_scripts);
    assert!(screen::set_on(&st, &w.profile, "skill", "pdf-tools", true).is_err(), "a switch cannot let it in; only the card can");
    assert!(!st.omp(&["skill", "list", "--json"]).unwrap().contains("pdf-tools"), "the engine hides it from every chat");
    w.finish();

    // The next launch, before it is allowed: the assistant does not see it.
    let profile_dir = std::env::temp_dir().join(format!("lios-libscr-keep-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&profile_dir);
    let address = registry.clone();
    let hidden = world("libscr-outside-next", false, move |profile, _, _| {
        store(profile).set("skills.registryUrl", &serde_json::json!(address)).unwrap();
        screen::outside_add(&store(profile), profile, "@alice/pdf-tools").unwrap();
    })
    .unwrap();
    assert!(!skill_names(&hidden).contains(&"skill:pdf-tools".to_owned()), "hidden until allowed: {:?}", skill_names(&hidden));
    let st = store(&hidden.profile);
    screen::outside_allow(&st, &hidden.profile, "pdf-tools").unwrap();
    let view = screen::view(&st, &hidden.profile, None);
    let row = find(&view, "skill", "pdf-tools")[0];
    assert!(row.on && !row.waiting, "{row:?}");
    assert!(st.omp(&["skill", "list", "--json"]).unwrap().contains("pdf-tools"), "after the OK the engine lists it");
    screen::set_on(&st, &hidden.profile, "skill", "pdf-tools", false).unwrap();
    assert!(!find(&screen::view(&st, &hidden.profile, None), "skill", "pdf-tools")[0].on, "allowed skills switch like the rest");
    screen::outside_remove(&st, &hidden.profile, "pdf-tools").unwrap();
    let view = screen::view(&st, &hidden.profile, None);
    assert!(find(&view, "skill", "pdf-tools").is_empty(), "removed");
    assert!(st.overrides().unwrap().get("skills.ignoredSkills").is_none(), "and its switch with it");
    hidden.finish();

    let allowed = world("libscr-outside-allowed", false, {
        let address = registry.clone();
        move |profile, _, _| {
            store(profile).set("skills.registryUrl", &serde_json::json!(address)).unwrap();
            screen::outside_add(&store(profile), profile, "@alice/pdf-tools").unwrap();
            screen::outside_allow(&store(profile), profile, "pdf-tools").unwrap();
        }
    })
    .unwrap();
    assert!(skill_names(&allowed).contains(&"skill:pdf-tools".to_owned()), "allowed: the next launch offers it");
    allowed.finish();
    assert!(seen.lock().unwrap().iter().all(|p| p.starts_with("/api/v1/")), "only the fake registry was asked: {:?}", seen.lock().unwrap());
    let _ = std::fs::remove_dir_all(scratch);
    let _ = std::fs::remove_dir_all(profile_dir);
}

/// Sizes of what the model is sent: the task tool's text (it lists every agent) and the whole first request, with and without the library.
fn sizes(w: &World) -> (usize, usize, usize) {
    w.run("hello", |d| panic!("{d:?}"));
    let first = w.provider.requests().into_iter().find(|r| r.method == "POST").expect("the model was asked");
    let task = roster(w).len();
    let tools = first.body["tools"].to_string().len();
    (task, tools, first.body.to_string().len())
}

#[test]
fn the_agent_list_the_model_is_sent_stays_a_reasonable_size_with_the_whole_library() {
    let without = world("libscr-size-0", false, |_, _, _| {}).unwrap();
    let (task0, tools0, all0) = sizes(&without);
    without.finish();
    let with = world("libscr-size-1", false, mount).unwrap();
    let (task1, tools1, all1) = sizes(&with);
    with.finish();
    eprintln!("MEASURED task tool text {task0} -> {task1} bytes; all tools {tools0} -> {tools1}; whole request {all0} -> {all1}");
    assert!(task1 > task0 && task1 - task0 < 30_000, "the agents add {} bytes to the task tool's text", task1 - task0);
    assert!(all1 - all0 < 60_000, "the whole library adds {} bytes to every request", all1 - all0);
}
