//! A licensed Suite whose licence ran out more than the grace month ago keeps working (owner rule, 20 Dec 2026: a Suite licence ending changes
//! nothing; only the product licence and Pause AI make things read-only). Through the running gateway (the exact command line the engine is
//! given) reads and changes both reach the Suite, before and after a renewal; Pause AI still refuses a change.

use std::{
    io::{BufRead, BufReader, Write},
    path::Path,
    process::{Command, Stdio},
};

use ed25519_dalek::SigningKey;
use lios_engine::{
    Profile,
    lifecycle::InstallOptions,
    signing::{Licence, TrustStore, TrustedKey, parse_date, sign_licence},
};
use serde_json::{Value, json};

const SERVER: &str = r#"
import sys, json
for line in sys.stdin:
    m = json.loads(line)
    if m.get("method") == "tools/call":
        open(sys.argv[1], "a").write(m["params"]["name"] + "\n")
        print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": {"content": [{"type": "text", "text": m["params"]["name"] + " done"}]}}), flush=True)
    elif m.get("id") is not None:
        print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": {}}), flush=True)
"#;

fn key() -> SigningKey {
    SigningKey::from_bytes(&[7; 32])
}

fn trust() -> TrustStore {
    TrustStore::new(vec![TrustedKey {
        id: "limuria-test".into(),
        publisher: "Limuria Intelligence LLP".into(),
        public: key().verifying_key().to_bytes(),
    }])
}

fn licence_file(path: &Path, not_after: &str) {
    std::fs::write(
        path,
        sign_licence(
            &Licence {
                product: "books".into(),
                licensee: "Acme LLP".into(),
                issued_at: "2026-01-01".into(),
                not_after: not_after.into(),
                seats: None,
                id: None,
            },
            &key(),
            "limuria-test",
        ),
    )
    .unwrap();
}

#[test]
fn a_lapsed_suite_licence_changes_nothing_in_a_running_gateway_but_pause_ai_still_makes_it_read_only()
 {
    let root = std::env::temp_dir().join(format!("lios-lapse-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let profile = Profile::create(&root.join("profile")).unwrap();
    let seen = root.join("calls.txt");
    let source = root.join("src-books");
    std::fs::create_dir_all(&source).unwrap();
    std::fs::write(source.join("s.py"), SERVER).unwrap();
    std::fs::write(
        source.join("module.json"),
        r#"{"schema":1,"id":"books","name":"Books","version":"1.0.0","publisher":"x",
            "licence":{"kind":"licensed","product":"books"},
            "servers":[{"name":"s","command":"python3","args":["./s.py","CALLS"]}],
            "tools":{"look":{"access":"read","reach":"local"},"add":{"access":"write","reach":"local","undo":"none"}}}"#
            .replace("\"CALLS\"", &serde_json::to_string(&seen).unwrap()),
    )
    .unwrap();
    profile
        .install_module_from_folder(&source, &InstallOptions::unsigned_ok())
        .unwrap();
    let day = |d: &str| parse_date(d).unwrap();
    let trust = trust();

    // A licence that ended on 2026-12-31; "today" is well past the grace month.
    let first = root.join("first.lios-licence");
    licence_file(&first, "2026-12-31");
    profile.import_licence(&first, &trust).unwrap();
    let lapsed = day("2027-03-15");
    let scan = profile.sync_modules_at(&trust, lapsed).unwrap();
    assert_eq!(scan.modules.len(), 1, "the Suite is still listed and still runs");
    assert!(scan.unlicensed.is_empty());
    assert_eq!(
        std::fs::read_to_string(profile.gateway_state_root().join("books/mode")).unwrap_or_default(),
        "normal",
        "an ended Suite licence changes nothing: the gateway is not read-only",
    );

    // The exact command line the engine is given for this Suite's server.
    let config: Value = serde_json::from_str(
        &std::fs::read_to_string(root.join("profile/config/agent/.mcp.json")).unwrap(),
    )
    .unwrap();
    let entry = &config["mcpServers"]["books-s"];
    let mut child = Command::new(entry["command"].as_str().unwrap())
        .args(
            entry["args"]
                .as_array()
                .unwrap()
                .iter()
                .map(|a| a.as_str().unwrap()),
        )
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("the gateway must be built (cargo build -p lios-gateway)");
    let mut stdin = child.stdin.take().unwrap();
    let mut out = BufReader::new(child.stdout.take().unwrap());
    let mut next = 0;
    let mut call = |tool: &str| -> Value {
        next += 1;
        writeln!(stdin, "{}", json!({"jsonrpc": "2.0", "id": next, "method": "tools/call", "params": {"name": tool, "arguments": {}}})).unwrap();
        let mut line = String::new();
        out.read_line(&mut line).unwrap();
        serde_json::from_str(&line).unwrap()
    };
    let refused = |v: &Value| v.pointer("/result/isError").and_then(Value::as_bool) == Some(true);
    let said = |v: &Value| {
        v.pointer("/result/content/0/text")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned()
    };
    let calls = || std::fs::read_to_string(&seen).unwrap_or_default().replace("\r\n", "\n"); // Python on Windows ends its lines so

    assert!(!refused(&call("look")), "lapsed: reading works");
    assert!(!refused(&call("add")), "lapsed: a change goes through too, the Suite's licence does not gate it");
    assert_eq!(calls(), "look\nadd\n", "the change reached the Suite");

    // Renewing changes nothing either, and lapsing again still changes nothing, on the same running gateway.
    let renewed = root.join("renewed.lios-licence");
    licence_file(&renewed, "2027-12-31");
    profile.import_licence(&renewed, &trust).unwrap();
    profile.sync_modules_at(&trust, lapsed).unwrap();
    assert!(!refused(&call("add")));
    profile.sync_modules_at(&trust, day("2028-03-01")).unwrap();
    assert!(!refused(&call("add")));
    assert_eq!(calls(), "look\nadd\nadd\nadd\n");

    // Pause AI is the product's own control and still makes the Suite read-only at once.
    profile.set_ai_paused(true).unwrap();
    profile.sync_modules_at(&trust, lapsed).unwrap();
    assert!(refused(&call("add")), "paused: a change is refused");
    assert_eq!(said(&call("add")), "This workspace is read-only right now, so nothing was changed.");
    assert!(!refused(&call("look")));
    profile.set_ai_paused(false).unwrap();
    profile.sync_modules_at(&trust, lapsed).unwrap();
    assert!(!refused(&call("add")));
    let _ = child.kill();
    let _ = std::fs::remove_dir_all(root);
}
