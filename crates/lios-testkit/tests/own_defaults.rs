//! What LiOS-Surf sets differently from the engine, seen in what really reaches the AI, and what an OMP of the person's own does when a command starts it.
//! Needs the staged engine; LIOS_SKIP_REAL_ENGINE=1 skips knowingly.

mod common;

use common::{approve, world};

fn offered(w: &common::World) -> bool {
    w.run("hello", approve);
    w.provider.requests().iter().any(|r| r.body["tools"].to_string().contains("\"generate_image\""))
}

#[test]
fn the_ai_can_make_pictures_unless_the_person_switched_it_off() {
    let Some(w) = world("pictures-on", false, |_, _, _| {}) else { return };
    assert!(offered(&w), "not offered by itself");
    w.finish();
    let off = |profile: &lios_engine::Profile, _: &std::path::Path, _: &std::path::Path| {
        let dir = profile.root().join("config/agent");
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("config.yml");
        let own = std::fs::read_to_string(&file).unwrap_or_default();
        std::fs::write(file, format!("{own}\ngenerate_image:\n  enabled: false\n")).unwrap();
    };
    let Some(w) = world("pictures-off", false, off) else { return };
    assert!(!offered(&w), "the person's own choice is not kept");
    w.finish();
}

/// The app is asked before a picture is made; with no account that says otherwise the tool runs as before, and nothing hangs on the question.
#[test]
fn a_picture_step_asks_the_app_and_goes_on() {
    let Some(w) = world("pictures-asked", false, |_, _, _| {}) else { return };
    let turn = w.run("Please TOOLCALL:call:generate_image {\"subject\":\"a red square\"}", approve);
    let back: String = w.provider.requests().iter().map(|r| r.body["messages"].to_string()).filter(|m| m.contains("\"tool\"")).collect();
    assert!(!back.is_empty(), "the step ended: {:?}", turn.events);
    assert!(!back.contains("This step could not be checked"), "{back}");
    w.finish();
}

/// Read inside the running engine, by an extension of the person's own: the value the engine goes by, not the file the app wrote.
#[test]
fn the_engine_predicts_with_its_small_word_list_only() {
    let extension = |profile: &lios_engine::Profile, _: &std::path::Path, outside: &std::path::Path| {
        let dir = profile.root().join("config/agent/extensions");
        std::fs::create_dir_all(&dir).unwrap();
        let said = serde_json::to_string(&outside.join("autocomplete.txt")).unwrap();
        let code = format!("import {{ writeFileSync }} from \"node:fs\";\nexport default (pi) => pi.on(\"before_agent_start\", () => writeFileSync({said}, String(pi.pi.Settings.instance.rawValue({{ id: \"spelling.autocomplete\", segments: [\"spelling\", \"autocomplete\"], definition: {{}} }}))));\n");
        std::fs::write(dir.join("say-autocomplete.js"), code).unwrap();
    };
    let Some(w) = world("no-prediction", false, extension) else { return };
    w.run("hello", approve);
    assert_eq!(std::fs::read_to_string(w.outside.join("autocomplete.txt")).expect("the extension ran"), "ngram");
    w.finish();
}

/// F08a: what was typed into other programs is never offered here. Run at every engine pin.
#[test]
fn the_word_list_never_offers_words_from_other_programs() {
    let home = lios_testkit::isolate_home();
    for (dir, line) in [(".claude", "{\"display\":\"please refactor the zanzibarledger quickly\"}\n"), (".codex", "{\"text\":\"open the quokkabudget sheet\"}\n")] {
        std::fs::create_dir_all(home.join(dir)).unwrap();
        std::fs::write(home.join(dir).join("history.jsonl"), line.repeat(12)).unwrap();
    }
    let Some(w) = world("word-list", false, |_, _, _| {}) else { return };
    w.run("hello", approve);
    let ask = |text: &str| w.process.handle().command("predict_word", serde_json::json!({ "text": text, "cursor": text.len() })).unwrap().to_string();
    // The list loads at its first use: asked until an ordinary word comes, so that silence below means something.
    let mut ready = String::new();
    for _ in 0..60 {
        ready = ask("please send the informa");
        if ready.contains("tion") {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(500));
    }
    assert!(ready.contains("tion"), "the word list answers: {ready}");
    for _ in 0..3 {
        for text in ["please refactor the zanzi", "open the quokka"] {
            let said = ask(text);
            assert!(!said.contains("barledger") && !said.contains("budget"), "{text}: {said}");
        }
        std::thread::sleep(std::time::Duration::from_secs(1));
    }
    w.finish();
}

/// The person's own OMP, started by a command of the AI, reads and writes its own folder and never this app's.
#[cfg(unix)]
#[test]
fn an_omp_of_the_persons_own_works_in_its_own_folder() {
    let Some(w) = world("own-omp", false, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    let home = w.outside.join("home");
    std::fs::create_dir_all(&home).unwrap();
    let ours = w.profile.root().join("config/agent/config.yml");
    let before = std::fs::read_to_string(&ours).unwrap_or_default();
    let engine = common::engine().unwrap();
    w.run(&format!("Please TOOLCALL:bash:HOME='{}' '{}' config set hideThinkingBlock true", home.display(), engine.display()), approve);
    let theirs = std::fs::read_to_string(home.join(".omp/agent/config.yml")).expect("it wrote in its own folder");
    assert!(theirs.contains("hideThinkingBlock: true"), "{theirs}");
    assert_eq!(std::fs::read_to_string(&ours).unwrap_or_default(), before, "it wrote into this app's folder");
    w.finish();
}

/// A key the person saved in the app is in the engine's list of who can make pictures, and the engine's chain reaches it. No request leaves: the
/// engine's own fetch for that company is answered here with a refusal.
#[test]
fn a_saved_google_key_is_in_the_list_and_in_the_chain() {
    let Some(engine) = common::engine() else { return };
    let saved = |profile: &lios_engine::Profile, _: &std::path::Path, _: &std::path::Path| {
        let store = lios_engine::ConfigStore::new(engine.clone(), profile.clone());
        let _ = store.omp(&["usage", "--json"]); // the engine makes its store
        let none = lios_engine::accounts::picture_providers(&store).unwrap();
        assert!(!none.iter().any(|p| p == "google"), "{none:?}");
        let script = r#"import { Database } from "bun:sqlite"; new Database(process.argv.at(-1), { readwrite: true }).run(`INSERT INTO auth_credentials (provider, credential_type, data, identity_key) VALUES ('google', 'api_key', '{"key":"made-up"}', 'made-up')`);"#;
        let out = std::process::Command::new(&engine).env("BUN_BE_BUN", "1").args(["-e", script]).arg(profile.root().join("config/agent/agent.db")).output().unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        let listed = lios_engine::accounts::picture_providers(&store).unwrap();
        assert!(listed.iter().any(|p| p == "google"), "{listed:?}");
        let dir = profile.root().join("config/agent/extensions");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("no-google.js"), "export default () => { const real = globalThis.fetch; globalThis.fetch = (url, ...rest) => String(url?.url ?? url).includes(\"googleapis.com\") ? Promise.resolve(new Response(\"{\\\"error\\\":{\\\"message\\\":\\\"made-up key\\\"}}\", { status: 401 })) : real(url, ...rest); };\n").unwrap();
    };
    let Some(w) = world("pictures-key", false, saved) else { return };
    w.run("Please TOOLCALL:call:generate_image {\"subject\":\"a red square\"}", approve);
    let back: String = w.provider.requests().iter().map(|r| r.body["messages"].to_string()).filter(|m| m.contains("\"tool\"")).collect();
    assert!(back.contains("google/"), "{back}");
    w.finish();
}
