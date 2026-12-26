//! Instructions, skills, commands and tool servers of other AI programs, copied over one by one. Made-up homes with made-up keys; no engine is started.
//! In a test program of its own because it sets a process-wide variable.

use std::{
    fs,
    path::{Path, PathBuf},
    sync::Once,
};

use lios_engine::{
    Profile,
    mcp_servers::user_file,
    other_settings::{Brought, Kind, OtherSetting, bring, look, other_settings_programs},
    user_mcp::{entry_keys, entry_of},
};
use serde_json::{Value, json};

struct World {
    root: PathBuf,
    home: PathBuf,
    profile: Profile,
}

impl World {
    fn new(name: &str) -> Self {
        static GATEWAY: Once = Once::new();
        GATEWAY.call_once(|| {
            // Only its name is written into the list; nothing here starts it.
            let file = std::env::temp_dir().join(format!("lios-gateway-{}", std::process::id()));
            fs::write(&file, "").unwrap();
            // SAFETY: before anything in this test program reads it.
            unsafe { std::env::set_var("LIOS_GATEWAY", file) };
        });
        let root = std::env::temp_dir().join(format!("lios-other-settings-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("home")).unwrap();
        World { home: root.join("home"), profile: Profile::create(&root.join("profile")).unwrap(), root }
    }

    fn put(&self, file: &str, text: impl AsRef<[u8]>) {
        let file = self.home.join(file);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, text).unwrap();
    }

    fn look(&self, source: &str) -> Vec<OtherSetting> {
        look(&self.home, &self.profile, source).unwrap()
    }

    fn one(&self, source: &str, name: &str) -> OtherSetting {
        self.look(source).into_iter().find(|s| s.name == name).unwrap_or_else(|| panic!("{source} has no {name}"))
    }

    fn bring(&self, source: &str, kind: Kind, name: &str) -> Result<Brought, String> {
        bring(&self.home, &self.profile, source, kind, name)
    }

    fn server(&self, name: &str) -> Value {
        entry_of(&user_file(self.profile.root()), name).unwrap_or_else(|| panic!("{name} is not in the list"))
    }

    fn ours(&self, file: &str) -> String {
        fs::read_to_string(self.profile.root().join("config/agent").join(file)).unwrap_or_else(|e| panic!("{file}: {e}"))
    }
}

impl Drop for World {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

/// Every file under a folder with what is in it.
fn all_of(folder: &Path) -> Vec<(PathBuf, Vec<u8>)> {
    let mut found = Vec::new();
    for entry in fs::read_dir(folder).unwrap().flatten() {
        if entry.file_type().unwrap().is_dir() { found.extend(all_of(&entry.path())) } else { found.push((entry.path(), fs::read(entry.path()).unwrap_or_default())) }
    }
    found.sort();
    found
}

const KNOWN: &str = "sk-abcdefghijklmnopqrstuvwxyz123456";
const PLANTED: [&str; 15] = [
    KNOWN, "hunter2zed", "hunter3zed", "hunter4zed", "mailvalue5", "ghp_abcdefghijklmnopqrstuvwxyz0123456789", "cat ~/.secret", "startvalue7", "boxvalue8", "user9", "loginword9", "webvalue10", "headvalue11", "codexvalue12", "farvalue13",
];

/// The home of a person who has used three programs and left keys in every place they can stand.
fn person(w: &World) {
    w.put(".claude/CLAUDE.md", format!("# My rules\nWrite plainly. The key is {KNOWN}.\npassword: hunter2zed\nSee @notes/style.md.\n"));
    w.put(".claude/notes/style.md", "Short words.");
    w.put(".claude/commands/tidy.md", "---\ndescription: Put a folder in order\n---\nSort $ARGUMENTS.\n");
    w.put(".claude/commands/git/ship.md", format!("Send it with {KNOWN}.\n"));
    w.put(".claude/skills/invoices/SKILL.md", "---\nname: invoices\ndescription: Use when an invoice is written\n---\ncurl -H \"Authorization: Bearer $INVOICE_KEY\" https://a.example\n");
    w.put(".claude/skills/invoices/scripts/run.py", "API_KEY = \"hunter3zed\"\nclient(api_key=API_KEY)\n");
    w.put(".claude/skills/invoices/.env", "TOKEN=hunter4zed\n");
    w.put(".claude.json", json!({"theme": "dark", "mcpServers": {
        "mail": {"type": "stdio", "command": "npx", "args": ["-y", "mail-server", "/Users/kim/letters"], "env": {"MAIL_TOKEN": "mailvalue5", "REGION": "eu", "NOTE": PLANTED[5], "VAULT": "!cat ~/.secret", "OTHER": "${FROM_THE_SHELL}"}},
        "start": {"command": "npx", "args": ["start-server", "--api-key", "startvalue7", "--port=8080"]},
        "box": {"command": "docker", "args": ["run", "-i", "--rm", "-e", "BOX_TOKEN=boxvalue8", "-e", "COLOUR=red", "ghcr.io/example/box"]},
        "web": {"type": "http", "url": "https://user9:loginword9@mcp.example.com/mcp?region=eu&api_key=webvalue10", "headers": {"Authorization": "Bearer headvalue11"}},
        "open": {"type": "sse", "url": "https://wiki.example.com/mcp"}
    }}).to_string());
    w.put(".claude/settings.json", json!({"model": "opus", "mcpServers": {"extra": {"command": "python3", "args": ["${HOME}/server.py"]}}}).to_string());

    w.put(".codex/AGENTS.md", "Answer in English. Ask @kim.\n");
    w.put(".codex/prompts/plan.md", "Make a plan for $1.\n");
    w.put(".codex/skills/letters/SKILL.md", "---\nname: letters\ndescription: Use when a letter is written\n---\nBe kind.\n");
    w.put(".codex/skills/.system/own/SKILL.md", "---\nname: own\ndescription: The program's own\n---\n");
    w.put(".codex/config.toml", "model = \"x\"\n[mcp_servers.notes]\ncommand = \"notes-server\"\nargs = [\"serve\"]\nenabled = false\n[mcp_servers.notes.env]\nNOTES_API_KEY = \"codexvalue12\"\n[mcp_servers.far]\nurl = \"https://far.example.com/mcp\"\nbearer_token_env_var = \"FAR_TOKEN\"\nhttp_headers = { \"X-Key\" = \"farvalue13\" }\n");

    w.put(".omp/agent/AGENTS.md", "Say what you did.\n");
    w.put(".omp/agent/commands/sum.md", "Add it up.\n");
    w.put(".omp/agent/skills/trips/SKILL.md", "---\nname: trips\ndescription: Use when a trip is planned\n---\nGo.\n");
    w.put(".omp/agent/mcp.json", json!({"mcpServers": {"maps": {"command": "maps-server", "cwd": "/work"}}}).to_string());
}

#[test]
fn what_another_program_was_told_is_brought_over_and_no_key_with_it() {
    let w = World::new("all");
    assert!(other_settings_programs(&w.home).is_empty());
    person(&w);
    let (theirs, before) = (all_of(&w.home), all_of(w.profile.root()));
    assert_eq!(other_settings_programs(&w.home), ["claude", "codex", "terminal"]);
    let said: Vec<(&str, Vec<OtherSetting>)> = ["claude", "codex", "terminal"].map(|source| (source, w.look(source))).into();
    let names: Vec<String> = said.iter().flat_map(|(_, all)| all.iter().map(|s| s.name.clone())).collect();
    assert_eq!(names, ["CLAUDE.md", "invoices", "git/ship", "tidy", "box", "extra", "mail", "open", "start", "web", "AGENTS.md", "letters", "plan", "far", "notes", "AGENTS.md", "trips", "sum", "maps"]);
    assert_eq!(all_of(w.profile.root()), before, "looking changes nothing here");
    let shown = serde_json::to_string(&said.iter().map(|(_, all)| all).collect::<Vec<_>>()).unwrap();
    for key in PLANTED {
        assert!(!shown.contains(key), "{key} is shown");
    }

    for (source, all) in &said {
        for s in all {
            assert!(!s.here && s.blocked.is_none(), "{source}: {s:?}");
            let got = w.bring(source, s.kind, &s.name).unwrap_or_else(|e| panic!("{source} {}: {e}", s.name));
            assert_eq!((&got.keys, &got.left_out, got.off), (&s.keys, &s.left_out, s.off), "{source} {}: what was said before the press", s.name);
            assert_eq!(got.hidden, ["CLAUDE.md", "invoices", "git/ship"].contains(&s.name.as_str()), "{source} {}", s.name);
        }
    }
    assert_eq!(all_of(&w.home), theirs, "theirs are not changed");
    for (file, bytes) in all_of(w.profile.root()) {
        let text = String::from_utf8_lossy(&bytes);
        for key in PLANTED {
            assert!(!text.contains(key), "{key} is in {}", file.display());
        }
    }

    let told = w.ours("AGENTS.md");
    let heads: Vec<&str> = told.lines().filter(|l| l.starts_with("# Brought")).collect();
    assert_eq!(heads, ["# Brought over from Claude Code", "# Brought over from Codex", "# Brought over from the AI program in the terminal"]);
    assert!(told.contains("Write plainly.") && told.contains(&format!("See @{}.", w.home.join(".claude").join("notes").join("style.md").display())) && told.contains("Ask @kim.") && told.contains("Say what you did."), "{told}");
    assert!(w.ours("commands/tidy.md").contains("Sort $ARGUMENTS.") && w.ours("commands/ship.md").starts_with("Send it with [") && w.ours("commands/plan.md").contains("$1"));
    assert!(w.ours("skills/invoices/SKILL.md").contains("Bearer $INVOICE_KEY") && w.ours("skills/invoices/scripts/run.py").contains("client(api_key=API_KEY)"), "what only names a key stays");

    let mail = w.server("mail");
    assert_eq!(entry_keys(&mail), ["MAIL_TOKEN", "NOTE", "OTHER", "VAULT"]);
    assert_eq!(mail["env"], json!({"REGION": "eu"}));
    assert!(mail["args"].as_array().unwrap().contains(&json!("/Users/kim/letters")), "{mail}");
    assert_eq!(entry_keys(&w.server("box")), ["BOX_TOKEN"]);
    let boxed: Vec<String> = serde_json::from_value(w.server("box")["args"].clone()).unwrap();
    assert!(boxed.ends_with(&["-e", "BOX_TOKEN", "-e", "COLOUR=red", "ghcr.io/example/box"].map(String::from)), "{boxed:?}");
    assert_eq!(w.server("start"), json!({"type": "stdio", "command": "npx", "args": ["start-server", "--port=8080"], "enabled": false}), "a part of its start line stayed behind");
    assert_eq!(w.server("web"), json!({"type": "http", "url": "https://mcp.example.com/mcp?region=eu", "enabled": false}));
    assert_eq!(w.server("open"), json!({"type": "sse", "url": "https://wiki.example.com/mcp"}));
    assert_eq!(w.server("extra")["args"][0], format!("{}/server.py", w.home.display()));
    assert_eq!((entry_keys(&w.server("notes")), &w.server("notes")["enabled"]), (vec!["NOTES_API_KEY".to_owned()], &json!(false)), "it was off there");
    assert_eq!(w.server("far"), json!({"type": "http", "url": "https://far.example.com/mcp", "enabled": false}));
    assert_eq!(w.server("maps"), json!({"type": "stdio", "command": "maps-server", "cwd": "/work"}));

    // A second press finds everything here and leaves it.
    let now = all_of(w.profile.root());
    for (source, all) in &said {
        for s in w.look(source) {
            assert!(s.here, "{source} {}", s.name);
        }
        for s in all {
            assert!(w.bring(source, s.kind, &s.name).unwrap_err().contains("already here"), "{source} {}", s.name);
        }
    }
    assert_eq!(all_of(w.profile.root()), now);
}

#[test]
fn what_is_here_under_the_same_name_is_not_written_over() {
    let w = World::new("same");
    person(&w);
    let agent = w.profile.root().join("config/agent");
    fs::create_dir_all(agent.join("commands")).unwrap();
    fs::create_dir_all(agent.join("skills/invoices")).unwrap();
    fs::write(agent.join("commands/tidy.md"), "mine").unwrap();
    fs::write(agent.join("skills/invoices/SKILL.md"), "mine").unwrap();
    fs::write(agent.join("mcp.json"), r#"{"mcpServers": {"mail": {"command": "mine"}}}"#).unwrap();
    fs::write(agent.join("AGENTS.md"), "My own words.\n").unwrap();
    for (kind, name) in [(Kind::Command, "tidy"), (Kind::Skill, "invoices"), (Kind::Server, "mail")] {
        assert!(w.one("claude", name).here, "{name}");
        assert!(w.bring("claude", kind, name).unwrap_err().contains("already here"), "{name}");
    }
    assert_eq!((w.ours("commands/tidy.md").as_str(), w.ours("skills/invoices/SKILL.md").as_str(), w.server("mail")), ("mine", "mine", json!({"command": "mine"})));
    w.bring("claude", Kind::Instructions, "CLAUDE.md").unwrap();
    assert!(w.ours("AGENTS.md").starts_with("My own words.\n\n# Brought over from Claude Code\n\n# My rules\n"), "{}", w.ours("AGENTS.md"));
}

#[test]
fn a_program_is_named_before_the_press_and_only_the_pressed_one_comes() {
    let w = World::new("press");
    person(&w);
    let mail = w.one("claude", "mail");
    assert_eq!(mail.runs, ["REGION=eu npx -y mail-server ~/letters"]);
    assert_eq!(mail.keys, ["MAIL_TOKEN", "NOTE", "OTHER", "VAULT"]);
    assert_eq!(w.one("claude", "invoices").runs, ["scripts/run.py"]);
    assert!(w.one("claude", "start").off && w.one("claude", "start").left_out[0].contains("--api-key"));
    w.bring("claude", Kind::Server, "open").unwrap();
    let list: Value = serde_json::from_str(&w.ours("mcp.json")).unwrap();
    assert_eq!(list["mcpServers"].as_object().unwrap().keys().collect::<Vec<_>>(), ["open"]);
    // A name is looked up in the list and is never a way to a file; what is of another kind is not found under it.
    for (kind, name) in [(Kind::Skill, "../../.codex/skills/letters"), (Kind::Command, "../CLAUDE"), (Kind::Command, "mail")] {
        assert!(w.bring("claude", kind, name).is_err(), "{name}");
    }
    assert!(w.bring("../claude", Kind::Skill, "invoices").is_err());
}

#[test]
fn a_file_that_is_too_big_or_damaged_is_refused_in_words() {
    let w = World::new("size");
    w.put(".claude/CLAUDE.md", vec![b'x'; 300 * 1024]);
    w.put(".claude/commands/huge.md", vec![b'x'; 300 * 1024]);
    w.put(".claude/skills/huge/SKILL.md", "---\nname: huge\ndescription: Much\n---\n");
    w.put(".claude/skills/huge/data.bin", vec![0u8; 6 * 1024 * 1024]);
    w.put(".claude.json", "{ not json");
    w.put(".codex/config.toml", "[mcp_servers");
    for name in ["CLAUDE.md", "huge"] {
        let s = w.look("claude").into_iter().find(|s| s.name == name && s.kind != Kind::Skill).unwrap();
        assert!(s.blocked.as_ref().unwrap().contains("too big"), "{s:?}");
        assert!(w.bring("claude", s.kind, name).unwrap_err().contains("too big"));
    }
    assert!(w.bring("claude", Kind::Skill, "huge").unwrap_err().contains("too big"));
    assert!(w.one("claude", ".claude.json").blocked.unwrap().contains("could not be read"));
    assert!(w.one("codex", "config.toml").blocked.unwrap().contains("could not be read"));
    let agent = w.profile.root().join("config/agent");
    assert!(!agent.join("AGENTS.md").exists() && !agent.join("commands").exists() && !agent.join("skills/huge").exists(), "nothing half-copied stays");
}

#[cfg(unix)]
#[test]
fn a_link_out_of_the_other_programs_folder_is_not_followed() {
    use std::os::unix::fs::symlink;
    let w = World::new("links");
    w.put("private/diary.md", "PRIVATE");
    w.put("private/skill/SKILL.md", "---\nname: away\ndescription: PRIVATE\n---\n");
    w.put(".claude/skills/real/SKILL.md", "---\nname: real\ndescription: Good\n---\n");
    w.put(".claude/commands/real.md", "Good");
    let claude = w.home.join(".claude");
    symlink(w.home.join("private/diary.md"), claude.join("CLAUDE.md")).unwrap();
    symlink(w.home.join("private/diary.md"), claude.join("commands/diary.md")).unwrap();
    symlink(w.home.join("private"), claude.join("commands/more")).unwrap();
    symlink(w.home.join("private/skill"), claude.join("skills/away")).unwrap();
    symlink(w.home.join("private/diary.md"), claude.join("skills/real/diary.md")).unwrap();
    symlink(w.home.join("private/diary.md"), w.home.join(".claude.json")).unwrap();
    symlink(w.home.join("private"), w.home.join(".codex")).unwrap();
    for name in ["CLAUDE.md", "diary", "away", ".claude.json"] {
        let s = w.one("claude", name);
        assert!(s.blocked.as_ref().unwrap().contains("a link to a place outside"), "{s:?}");
        assert!(w.bring("claude", s.kind, name).is_err());
    }
    assert!(!w.look("claude").iter().any(|s| s.name.starts_with("more")));
    w.bring("claude", Kind::Skill, "real").unwrap();
    w.bring("claude", Kind::Command, "real").unwrap();
    assert!(!w.profile.root().join("config/agent/skills/real/diary.md").exists());
    for (file, bytes) in all_of(w.profile.root()) {
        assert!(!String::from_utf8_lossy(&bytes).contains("PRIVATE"), "{}", file.display());
    }
}
