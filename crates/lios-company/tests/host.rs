use std::io::Cursor;
use std::path::PathBuf;

use base64::Engine;
use lios_company::testdouble::{CallReply, CompanyDouble, DoubleConfig, Gate, full_catalogue};
use lios_company::*;
use serde_json::{Value, json};

const TOKEN: &str = "lios_pi_TESTONLYnotarealtoken0123456789abcdef";
const ONE_TIME: &str = "lios_pic_TESTONLYnotarealcode0123456789abcdef";

fn code_text(address: &str, secret: &str) -> String {
    let json = json!({ "v": 1, "u": address, "t": secret, "n": "Acme Ltd" }).to_string();
    format!(
        "{CODE_PREFIX}{}",
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(json)
    )
}

fn world(name: &str) -> (PathBuf, Host) {
    let root =
        std::env::temp_dir().join(format!("lios-company-host-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let host = Host {
        registry: root.join("companies"),
        modules: root.join("modules"),
        command: PathBuf::from("/Applications/LiOS-Surf.app/Contents/MacOS/lios-pi"),
    };
    (root, host)
}

fn double(configure: impl FnOnce(&mut DoubleConfig)) -> CompanyDouble {
    let mut config = DoubleConfig::new(TOKEN);
    config.one_time_code = Some(ONE_TIME.to_string());
    configure(&mut config);
    CompanyDouble::start(config)
}

fn module_of(host: &Host, id: &str) -> Value {
    serde_json::from_str(
        &std::fs::read_to_string(host.modules.join(module_id(id)).join("module.json")).unwrap(),
    )
    .unwrap()
}

#[test]
fn connecting_keeps_the_token_in_the_store_only_and_writes_a_suite_with_a_contract_from_what_company_offers()
 {
    let (root, host) = world("connect");
    let company = double(|_| {});
    let store = MemoryTokenStore::default();
    let done = connect(
        &host,
        &store,
        UreqTransport::default(),
        &code_text(&company.address(), ONE_TIME),
    )
    .unwrap();
    assert_eq!(done.company_name, "Acme Ltd");
    assert_eq!(done.access, "Read and change records");
    assert!(done.can_change);
    let words: Vec<(&str, &str, bool)> = done
        .items
        .iter()
        .map(|i| (i.what.as_str(), i.can.as_str(), i.changes_wait_for_approval))
        .collect();
    assert_eq!(
        words[0],
        ("clients", "read and change", true),
        "client changes wait for approval in Company: {words:?}"
    );
    assert!(
        words.iter().any(|w| w.0 == "invoices")
            && words
                .iter()
                .any(|w| w.0 == "deliverables and client reports")
    );
    assert!(done.missing.is_none());

    // The token is in the store, and nowhere on disk.
    assert_eq!(store.get(&done.id).unwrap().unwrap().expose(), TOKEN);
    let mut everything = String::new();
    for entry in walk(&root) {
        everything.push_str(&std::fs::read_to_string(&entry).unwrap_or_default());
    }
    for secret in [TOKEN, ONE_TIME, "lios_pi_", "lios_pic_"] {
        assert!(
            !everything.contains(secret),
            "{secret} must not be written to a file"
        );
    }

    // The Suite: one stdio server that is this app's bridge, and a contract for every tool.
    let module = module_of(&host, &done.id);
    assert_eq!(module["id"], format!("company-{}", done.id));
    assert_eq!(module["name"], "Acme Ltd (Company)");
    assert_eq!(
        module["servers"][0]["command"],
        "/Applications/LiOS-Surf.app/Contents/MacOS/lios-pi"
    );
    assert_eq!(module["servers"][0]["args"][0], "company-bridge");
    assert_eq!(module["servers"][0]["args"][1], done.id.as_str());
    let tools = &module["tools"];
    assert_eq!(tools["lios_client_read"]["access"], "read");
    assert_eq!(tools["lios_client_read"]["reach"], "network");
    for change in [
        "lios_task_write",
        "lios_task_trash",
        "lios_deal_write",
        "lios_invoice_act",
    ] {
        assert_eq!(tools[change]["access"], "write", "{change}");
        assert_eq!(
            tools[change]["undo"], "none",
            "{change}: no undo is promised"
        );
    }
    assert_eq!(
        module["display"]["lios_invoice_act"]["title"],
        "Change invoices in Acme Ltd"
    );
    assert_eq!(
        module["display"]["lios_task_write"]["title"],
        "Change projects and tasks in Acme Ltd"
    );
    assert_eq!(
        module["display"]["lios_client_read"]["title"],
        "Look at clients in Acme Ltd"
    );
    let _ = std::fs::remove_dir_all(root);
}

fn walk(dir: &std::path::Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.is_dir() {
            out.extend(walk(&path))
        } else {
            out.push(path)
        }
    }
    out
}

#[test]
fn a_company_that_says_a_tool_acts_outside_company_counts_as_reaching_the_outside_world() {
    let (root, host) = world("external");
    let company = double(|c| {
        c.tools.push(lios_company::testdouble::DoubleTool {
            id: "lios.invoice.send",
            side_effect: "external",
            approval_required: false,
        });
    });
    let store = MemoryTokenStore::default();
    let done = connect(
        &host,
        &store,
        UreqTransport::default(),
        &code_text(&company.address(), ONE_TIME),
    )
    .unwrap();
    assert_eq!(
        module_of(&host, &done.id)["tools"]["lios_invoice_send"]["reach"],
        "outside-world"
    );
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn a_read_only_connection_gets_read_contracts_and_says_so() {
    let (root, host) = world("readonly");
    let company = double(|c| {
        c.scope = "read";
        c.tools = full_catalogue()
            .into_iter()
            .filter(|t| t.side_effect == "none")
            .collect();
    });
    let store = MemoryTokenStore::default();
    let done = connect(
        &host,
        &store,
        UreqTransport::default(),
        &code_text(&company.address(), ONE_TIME),
    )
    .unwrap();
    assert_eq!(done.access, "Read only");
    assert!(!done.can_change);
    assert!(done.items.iter().all(|i| i.can == "read"));
    let tools = module_of(&host, &done.id)["tools"].clone();
    assert!(
        tools
            .as_object()
            .unwrap()
            .values()
            .all(|t| t["access"] == "read")
    );
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn a_second_try_with_the_same_code_does_not_redeem_again() {
    let (root, host) = world("retry");
    let company = double(|_| {});
    let store = MemoryTokenStore::default();
    let text = code_text(&company.address(), ONE_TIME);
    let first = connect(&host, &store, UreqTransport::default(), &text).unwrap();
    let second = connect(&host, &store, UreqTransport::default(), &text).unwrap();
    assert_eq!(first.id, second.id, "the same code is the same connection");
    assert_eq!(
        company
            .seen()
            .iter()
            .filter(|r| r.path == "/api/pi-connections/redeem")
            .count(),
        1
    );
    assert_eq!(list(&host, &store).len(), 1);
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn failures_write_nothing_and_say_why_in_words() {
    let (root, host) = world("failures");
    let store = MemoryTokenStore::default();
    // Not a code at all.
    let problem = connect(&host, &store, UreqTransport::default(), "hello").unwrap_err();
    assert_eq!(problem.kind, ProblemKind::BadInput);
    // Nobody home.
    let company = double(|_| {});
    let text = code_text(&company.address(), ONE_TIME);
    drop(company);
    let problem = connect(&host, &store, UreqTransport::default(), &text).unwrap_err();
    assert_eq!(problem.kind, ProblemKind::Unreachable);
    // A Company from before LiOS-Surf.
    let old = double(|c| c.gate = Gate::Older);
    let problem = connect(
        &host,
        &store,
        UreqTransport::default(),
        &code_text(&old.address(), ONE_TIME),
    )
    .unwrap_err();
    assert!(
        matches!(
            problem.kind,
            ProblemKind::OlderCompany | ProblemKind::CodeUsed | ProblemKind::ConnectionEnded
        ),
        "{problem}"
    );
    // An already used code.
    let used = double(|c| c.one_time_code = None);
    let problem = connect(
        &host,
        &store,
        UreqTransport::default(),
        &code_text(&used.address(), ONE_TIME),
    )
    .unwrap_err();
    assert_eq!(problem.kind, ProblemKind::CodeUsed);
    assert!(
        !host.registry.exists() && !host.modules.exists(),
        "nothing was written"
    );
    assert!(list(&host, &store).is_empty());
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn disconnecting_removes_the_token_the_registry_entry_and_the_suite_and_a_removed_suite_disconnects_itself()
 {
    let (root, host) = world("disconnect");
    let company = double(|_| {});
    let store = MemoryTokenStore::default();
    let done = connect(
        &host,
        &store,
        UreqTransport::default(),
        &code_text(&company.address(), ONE_TIME),
    )
    .unwrap();
    assert_eq!(list(&host, &store).len(), 1);
    assert!(
        disconnect(&host, &store, "../etc").is_err(),
        "only a short id names a connection"
    );
    disconnect(&host, &store, &done.id).unwrap();
    assert!(store.get(&done.id).unwrap().is_none());
    assert!(!host.modules.join(module_id(&done.id)).exists());
    assert!(list(&host, &store).is_empty());

    // The same connection removed from the Suites screen instead: the next look tidies the rest.
    let company = double(|_| {});
    let again = connect(
        &host,
        &store,
        UreqTransport::default(),
        &code_text(&company.address(), ONE_TIME),
    )
    .unwrap();
    std::fs::remove_dir_all(host.modules.join(module_id(&again.id))).unwrap();
    assert!(list(&host, &store).is_empty());
    assert!(
        store.get(&again.id).unwrap().is_none(),
        "its token went with it"
    );
    assert!(registry_json(&host, &again.id).is_none());
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn checking_again_picks_up_what_company_offers_now_and_rewriting_follows_the_app_binary() {
    let (root, host) = world("check");
    let company = double(|_| {});
    let store = MemoryTokenStore::default();
    let done = connect(
        &host,
        &store,
        UreqTransport::default(),
        &code_text(&company.address(), ONE_TIME),
    )
    .unwrap();
    // The admin narrows the connection to reading: the Suite follows.
    let mut narrow = DoubleConfig::new(TOKEN);
    narrow.scope = "read";
    narrow.tools = full_catalogue()
        .into_iter()
        .filter(|t| t.side_effect == "none")
        .collect();
    let seen = lios_company::testdouble::CompanyDouble::start(narrow);
    // Same entry, new address: write it where the registry says, as a Company that moved would.
    let mut entry: Value = registry_json(&host, &done.id).unwrap();
    entry["address"] = json!(seen.address());
    std::fs::write(
        host.registry.join(format!("{}.json", done.id)),
        entry.to_string(),
    )
    .unwrap();
    let after = check(&host, &store, UreqTransport::default(), &done.id).unwrap();
    assert_eq!(after.access, "Read only");
    assert!(
        module_of(&host, &done.id)["tools"]
            .as_object()
            .unwrap()
            .values()
            .all(|t| t["access"] == "read")
    );
    // The app was updated and moved.
    let moved = Host {
        command: PathBuf::from("/Applications/Other/lios-pi"),
        ..host.clone()
    };
    rewrite_all(&moved, &store);
    assert_eq!(
        module_of(&host, &done.id)["servers"][0]["command"],
        "/Applications/Other/lios-pi"
    );
    // Ended on Company's side: said in words, and the token is not kept.
    seen.set_gate(Gate::Revoked);
    let ended = check(&host, &store, UreqTransport::default(), &done.id).unwrap_err();
    assert_eq!(ended.kind, ProblemKind::ConnectionEnded);
    let _ = std::fs::remove_dir_all(root);
}

fn lines(messages: &[Value]) -> Cursor<Vec<u8>> {
    Cursor::new(
        messages
            .iter()
            .map(|m| format!("{m}\n"))
            .collect::<String>()
            .into_bytes(),
    )
}

fn replies(output: Vec<u8>) -> Vec<Value> {
    String::from_utf8(output)
        .unwrap()
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect()
}

#[test]
fn the_bridge_forwards_to_company_with_the_token_from_the_store_and_answers_in_words() {
    let (root, host) = world("bridge");
    let company = double(|c| {
        c.replies.insert(
            "lios_client_read".into(),
            CallReply::Text(r#"{"clients":[{"name":"Hal"}]}"#.into()),
        );
        c.replies.insert("lios_task_trash".into(), CallReply::Text("Waiting for Priya's approval in Company: Trash 1 task\nNothing has been changed yet. This is change number 7; it runs when approved.".into()));
        c.replies.insert("lios_deal_write".into(), CallReply::IsError("This connection can only read. Ask your admin for one that can read and change records. Nothing was run.".into()));
    });
    let store = MemoryTokenStore::default();
    let done = connect(
        &host,
        &store,
        UreqTransport::default(),
        &code_text(&company.address(), ONE_TIME),
    )
    .unwrap();
    let mut output = Vec::new();
    let args = vec![
        done.id.clone(),
        host.registry.to_string_lossy().into_owned(),
    ];
    let code = run_bridge(
        &args,
        &store,
        UreqTransport::default(),
        lines(&[
            json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"x","version":"1"}}}),
            json!({"jsonrpc":"2.0","method":"notifications/initialized"}),
            json!({"jsonrpc":"2.0","id":2,"method":"ping"}),
            json!({"jsonrpc":"2.0","id":3,"method":"tools/list"}),
            json!({"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"lios_client_read","arguments":{}}}),
            json!({"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"lios_task_trash","arguments":{"tasks":[]}}}),
            json!({"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"lios_deal_write","arguments":{}}}),
            json!({"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"nonsense","arguments":{}}}),
        ]),
        &mut output,
    );
    assert_eq!(code, 0);
    let out = replies(output);
    assert_eq!(
        out.len(),
        7,
        "one answer per request, none for the notice: {out:?}"
    );
    assert_eq!(out[0]["id"], 1);
    assert_eq!(out[0]["result"]["serverInfo"]["version"], "1.1.0");
    assert_eq!(out[1]["result"], json!({}));
    assert!(
        out[2]["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .any(|t| t["name"] == "lios_client_read")
    );
    assert_eq!(out[3]["result"]["isError"], false);
    assert!(
        out[3]["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("Hal")
    );
    let waiting = out[4]["result"]["content"][0]["text"].as_str().unwrap();
    assert_eq!(
        out[4]["result"]["isError"], false,
        "waiting is not a failure"
    );
    assert!(
        waiting.contains("nothing has changed yet") && waiting.contains("change number 7"),
        "{waiting}"
    );
    assert_eq!(out[5]["result"]["isError"], true);
    assert!(
        out[5]["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("can only read")
    );
    assert_eq!(
        out[6]["result"]["isError"], true,
        "an unknown tool is a refusal in words: {out:?}"
    );

    // Every request that reached Company carried the stored token, and no answer carries it back.
    let calls: Vec<_> = company
        .seen()
        .into_iter()
        .filter(|r| r.path == "/api/mcp")
        .collect();
    assert!(calls.len() >= 6);
    assert!(
        calls
            .iter()
            .all(|r| r.authorization.as_deref() == Some(&format!("Bearer {TOKEN}")))
    );
    assert!(!out.iter().any(|reply| reply.to_string().contains(TOKEN)));
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn a_bridge_without_a_token_or_a_connection_refuses_every_request_in_words_and_never_guesses() {
    let (root, host) = world("bridge-missing");
    let company = double(|_| {});
    let store = MemoryTokenStore::default();
    let done = connect(
        &host,
        &store,
        UreqTransport::default(),
        &code_text(&company.address(), ONE_TIME),
    )
    .unwrap();
    let args = vec![
        done.id.clone(),
        host.registry.to_string_lossy().into_owned(),
    ];
    let request = || lines(&[json!({"jsonrpc":"2.0","id":1,"method":"tools/list"})]);

    store.delete(&done.id).unwrap();
    let mut output = Vec::new();
    assert_eq!(
        run_bridge(
            &args,
            &store,
            UreqTransport::default(),
            request(),
            &mut output
        ),
        0
    );
    let text = replies(output)[0]["error"]["message"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(
        text.starts_with("This connection is no longer signed in on this computer."),
        "{text}"
    );

    let mut output = Vec::new();
    let nobody = vec![
        "deadbeef".to_string(),
        host.registry.to_string_lossy().into_owned(),
    ];
    assert_eq!(
        run_bridge(
            &nobody,
            &store,
            UreqTransport::default(),
            request(),
            &mut output
        ),
        0
    );
    assert!(
        replies(output)[0]["error"]["message"]
            .as_str()
            .unwrap()
            .starts_with("This Company is no longer connected")
    );

    // A path-like id never reaches the file system; a wrong argument count is a usage error.
    let sneaky = vec![
        "../../x".to_string(),
        host.registry.to_string_lossy().into_owned(),
    ];
    let mut output = Vec::new();
    assert_eq!(
        run_bridge(
            &sneaky,
            &store,
            UreqTransport::default(),
            request(),
            &mut output
        ),
        0
    );
    assert!(
        replies(output)[0]["error"]["message"]
            .as_str()
            .unwrap()
            .starts_with("This Company is no longer connected")
    );
    assert_eq!(
        run_bridge(&[], &store, UreqTransport::default(), request(), Vec::new()),
        2
    );
    let _ = std::fs::remove_dir_all(root);
}
