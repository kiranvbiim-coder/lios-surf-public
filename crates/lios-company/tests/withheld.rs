//! Plan item 1.14, Pi's side: whatever a Company lists for a connection, `agent.delegate`, `sandbox.exec` and `outside.action` never
//! become a tool the AI can see or call. They get no contract in the Suite folder, are cut from the list the bridge hands the
//! engine, and a direct call is refused in a sentence without reaching Company. A real change tool keeps its contract (so the host
//! builds its card).

use std::path::PathBuf;

use base64::Engine;
use lios_company::testdouble::{CompanyDouble, DoubleConfig, DoubleTool, full_catalogue};
use lios_company::*;
use serde_json::{Value, json};

const TOKEN: &str = "lios_pi_TESTONLYnotarealtoken0123456789abcdef";
const ONE_TIME: &str = "lios_pic_TESTONLYnotarealcode0123456789abcdef";

const FORBIDDEN: [(&str, &str); 4] = [
    ("agent.delegate", "agent_delegate"),
    ("lios.agent.delegate", "lios_agent_delegate"),
    ("sandbox.exec", "sandbox_exec"),
    ("outside.action", "outside_action"),
];

fn catalogue_that_lists_them() -> Vec<DoubleTool> {
    let mut tools = full_catalogue();
    tools.push(DoubleTool {
        id: "agent.delegate",
        side_effect: "internal_write",
        approval_required: false,
    });
    tools.push(DoubleTool {
        id: "lios.agent.delegate",
        side_effect: "internal_write",
        approval_required: true,
    });
    tools.push(DoubleTool {
        id: "sandbox.exec",
        side_effect: "internal_write",
        approval_required: false,
    });
    tools.push(DoubleTool {
        id: "outside.action",
        side_effect: "external",
        approval_required: false,
    });
    tools
}

fn connected(name: &str) -> (PathBuf, Host, CompanyDouble, Connected) {
    let root = std::env::temp_dir().join(format!(
        "lios-company-withheld-{name}-{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&root);
    let host = Host {
        registry: root.join("companies"),
        modules: root.join("modules"),
        command: PathBuf::from("/app/lios-pi"),
    };
    let mut config = DoubleConfig::new(TOKEN);
    config.one_time_code = Some(ONE_TIME.to_string());
    config.tools = catalogue_that_lists_them();
    let company = CompanyDouble::start(config);
    let code = format!(
        "{CODE_PREFIX}{}",
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(
            json!({ "v": 1, "u": company.address(), "t": ONE_TIME, "n": "Acme Ltd" }).to_string()
        )
    );
    let done = connect(
        &host,
        &MemoryTokenStore::default(),
        UreqTransport::default(),
        &code,
    )
    .unwrap_or_else(|p| panic!("{p}"));
    (root, host, company, done)
}

#[test]
fn a_company_that_lists_delegate_sandbox_or_outside_tools_gets_no_contract_for_them_and_still_connects()
 {
    let (root, host, _company, done) = connected("contract");
    let module: Value = serde_json::from_str(
        &std::fs::read_to_string(host.modules.join(module_id(&done.id)).join("module.json"))
            .unwrap(),
    )
    .unwrap();
    let tools = module["tools"].as_object().unwrap();
    for (_, name) in FORBIDDEN {
        assert!(!tools.contains_key(name), "{name} must have no contract");
    }
    assert!(
        !module["display"]
            .as_object()
            .unwrap()
            .keys()
            .any(|k| FORBIDDEN.iter().any(|(_, n)| n == k)),
        "nor a title"
    );
    // A real change tool is still there, as a change that gets a host-built card (write, with the honest "no undo").
    assert_eq!(tools["lios_task_write"]["access"], "write");
    assert_eq!(tools["lios_task_write"]["undo"], "none");
    assert_eq!(tools["lios_client_read"]["access"], "read");
    // The stored registry (which the bridge and the screen read) never names them either.
    let registry = std::fs::read_to_string(host.registry.join(format!("{}.json", done.id)))
        .or_else(|_| {
            std::fs::read_dir(&host.registry)
                .map(|mut d| std::fs::read_to_string(d.next().unwrap().unwrap().path()).unwrap())
        })
        .unwrap();
    for (id, name) in FORBIDDEN {
        assert!(
            !registry.contains(id) && !registry.contains(name),
            "{id} kept in the registry"
        );
    }
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn the_bridge_never_lists_or_forwards_those_tools_even_when_company_would_answer() {
    let (root, _host, company, _done) = connected("bridge");
    let mut client = CompanyClient::new(
        company.endpoint(),
        Secret::new(TOKEN),
        UreqTransport::default(),
    );
    client.initialize().unwrap();

    let list = bridge_handle(
        &mut client,
        &json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }),
    )
    .unwrap();
    let names: Vec<&str> = list["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    assert!(
        names.contains(&"lios_task_write") && names.contains(&"lios_client_read"),
        "{names:?}"
    );
    for (_, name) in FORBIDDEN {
        assert!(
            !names.contains(&name),
            "{name} was handed to the engine: {names:?}"
        );
    }

    let before = company.seen().len();
    for (n, (_, name)) in FORBIDDEN.iter().enumerate() {
        let reply = bridge_handle(
            &mut client,
            &json!({ "jsonrpc": "2.0", "id": 10 + n, "method": "tools/call", "params": { "name": name, "arguments": {} } }),
        )
        .unwrap();
        assert_eq!(
            reply["error"]["message"], "LiOS-Surf does not let the AI do that in your company.",
            "{name}: {reply}"
        );
    }
    assert_eq!(
        company.seen().len(),
        before,
        "a refused call must not reach Company at all"
    );

    // The refusal is specific: an ordinary tool still goes through.
    let ok = bridge_handle(
        &mut client,
        &json!({ "jsonrpc": "2.0", "id": 99, "method": "tools/call", "params": { "name": "lios_client_read", "arguments": {} } }),
    )
    .unwrap();
    assert!(
        ok.get("error").is_none() && ok["result"]["isError"] != true,
        "{ok}"
    );
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn only_those_families_are_withheld() {
    for (id, name) in FORBIDDEN {
        assert!(withheld(id) && withheld(name), "{id}");
    }
    for fine in [
        "lios.client.read",
        "lios_task_write",
        "data.query",
        "lios.invoice.act",
        "lios.deal.approve",
        "agentless.read",
    ] {
        assert!(!withheld(fine), "{fine} must not be withheld");
    }
}
