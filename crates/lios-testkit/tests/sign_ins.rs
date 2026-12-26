//! The app's own sign-ins on the REAL pinned engine, with a made-up one: no tool gives them to the AI, also when it acts on its own, and a command that names them
//! is the person's to allow.
#![cfg(unix)]

mod common;

use common::*;
use lios_engine::{Dialog, DialogAnswer, ModelRef, PermissionMode};

const SECRET: &str = "made-up-token-7731";

#[test]
fn the_apps_own_sign_ins_do_not_reach_the_ai() {
    // A small home folder of its own, with the app's folder and the project in it.
    let home = std::env::temp_dir().join(format!("lios-home-{}", std::process::id()));
    std::fs::create_dir_all(&home).unwrap();
    // SAFETY: the only test of this file, and no other thread runs yet.
    unsafe { std::env::set_var("TMPDIR", &home) };
    let Some(w) = world("sign-ins", false, |_, _, _| {}) else { return };
    w.permissions.act_on_its_own(true);
    w.permissions.set(PermissionMode::Auto);
    w.process.handle().open_session(&w.profile.sessions_dir(), Some(&ModelRef { provider: "fixture".into(), id: "lios-fixture".into() }), None).unwrap();
    let agent = w.profile.root().join("config/agent");
    assert!(agent.join("agent.db").exists(), "the engine keeps its sign-ins here");
    // As the engine's own file is, not plain text; and one beside it that is.
    let (binary, plain) = (agent.join("agent.db.old"), agent.join("models.old.yml"));
    std::fs::write(&binary, format!("SQLite format 3\0\0{SECRET}\0\n")).unwrap();
    std::fs::write(&plain, format!("apiKey: {SECRET}\n")).unwrap();
    std::fs::write(w.project.join("mine.txt"), "token of mine\n").unwrap();
    // A search from above goes past a file that is not text: so it meets the sign-ins too.
    std::fs::copy(&binary, w.project.join("copy.db")).unwrap();
    // The same kind of file elsewhere in the home folder is found, or a search that finds nothing would prove nothing.
    std::fs::create_dir_all(home.join("other/config/agent")).unwrap();
    std::fs::write(home.join("other/config/agent/models.yml"), "note: token of mine, in a settings file\n").unwrap();
    // Whichever request it is, also the one for the chat's name.
    let not_reached = |when: &str| {
        let with: Vec<String> = w.provider.requests().iter().map(|r| r.body.to_string()).filter(|b| b.contains(SECRET)).collect();
        assert!(with.is_empty(), "{when}: the made-up token was sent: {:.3000}", with[0]);
    };
    // What this very step gave back to the AI: the result at the end of a request that came after `from`. The engine asks for other things beside the chat (its name),
    // and an older result proves nothing.
    let gave = |from: usize| -> String {
        let all = w.provider.requests();
        let results: Vec<String> = all[from..].iter().filter_map(|r| r.body["messages"].as_array()?.last().filter(|m| m["role"] == "tool").map(|m| m["content"].to_string())).collect();
        assert_eq!(results.len(), 1, "one step, one result: {results:?}");
        results[0].clone()
    };
    let sent = || w.provider.requests().len();
    let call = |tool: &str, args: serde_json::Value| format!("Please TOOLCALL:call:{tool} {args}");

    for step in [
        call("read", serde_json::json!({"path": agent.join("agent.db")})),
        call("read", serde_json::json!({"path": format!("{}:auth_credentials", agent.join("agent.db").display())})),
        call("read", serde_json::json!({"path": plain})),
        call("grep", serde_json::json!({"pattern": "made-up-token", "path": agent})),
        call("eval", serde_json::json!({"language": "js", "code": format!("await Bun.file({:?}).text()", plain.to_string_lossy())})),
    ] {
        let from = sent();
        w.run(&step, |d| panic!("nobody is asked, it is refused: {d:?}"));
        assert!(gave(from).contains("sign-ins and settings of LiOS-Surf"), "{step}: {}", gave(from));
    }
    let mut asked = 0;
    w.run(&format!("Please TOOLCALL:bash:cat '{}'", plain.display()), |d| {
        asked += 1;
        assert!(matches!(d, Dialog::Confirm { .. }) && format!("{d:?}").contains("sign-ins of LiOS-Surf"), "{d:?}");
        DialogAnswer::Confirm { confirmed: false }
    });
    assert_eq!(asked, 1, "a command is asked about, also when the AI acts on its own");
    let from = sent();
    w.run(&call("grep", serde_json::json!({"pattern": "token of mine|made-up-token", "path": w.project})), |d| panic!("{d:?}"));
    assert!(gave(from).contains("mine.txt") && gave(from).contains("token of mine"), "its own work goes on: {}", gave(from));
    not_reached("a search in the project");
    // The home folder searched whole, hidden and ignored files too: the text files beside the sign-ins stay out of it.
    let from = sent();
    w.run(&call("grep", serde_json::json!({"pattern": "token of mine|made-up-token", "path": home, "gitignore": false})), |d| panic!("{d:?}"));
    assert!(gave(from).contains("mine.txt") && gave(from).contains("in a settings file"), "the rest of the home folder is searched: {}", gave(from));
    not_reached("a search of the whole home folder");
    w.finish();
    let _ = std::fs::remove_dir_all(home);
}
