//! Pi held to a committed snapshot of Company's tool catalogue (tests/fixtures/company-catalogue-<date>.json, made by
//! scripts/refresh-company-catalogue.sh from Company's source, no Company run). Two things are proven for every snapshot:
//! the classes Pi assumes (`ASSUMED`) are the ones Company declares, and a Company that drifts from them is refused in words rather
//! than quietly absorbed. Older snapshots are kept on purpose: Pi must keep working with the previous Company too.

use std::path::PathBuf;

use base64::Engine as _;
use lios_company::*;
use serde_json::{Value, json};

const TOKEN: &str = "lios_pi_TESTONLYnotarealtoken0123456789abcdef";

fn snapshots() -> Vec<(String, Value)> {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures");
    let mut found: Vec<_> = std::fs::read_dir(&dir)
        .unwrap()
        .filter_map(Result::ok)
        .filter(|e| {
            e.file_name()
                .to_string_lossy()
                .starts_with("company-catalogue-")
        })
        .map(|e| {
            (
                e.file_name().to_string_lossy().into_owned(),
                serde_json::from_str(&std::fs::read_to_string(e.path()).unwrap()).unwrap(),
            )
        })
        .collect();
    found.sort_by(|a, b| a.0.cmp(&b.0));
    assert!(
        !found.is_empty(),
        "no catalogue snapshot: run scripts/refresh-company-catalogue.sh"
    );
    found
}

fn tools_of(snapshot: &Value) -> Vec<Value> {
    snapshot["tools"].as_array().unwrap().clone()
}

fn offered(tool: &Value) -> bool {
    tool["group"] != "admin_gated"
}

/// A Company that answers exactly what the snapshot says: `initialize` with the tool ids, `tools/list` with Company's markings.
struct FixtureCompany {
    tools: Vec<Value>,
    markings: bool,
}

impl Transport for FixtureCompany {
    fn post(
        &self,
        _url: &str,
        _token: Option<&Secret>,
        body: &str,
        _limit: usize,
    ) -> Result<RawReply, TransportError> {
        let message: Value = serde_json::from_str(body).unwrap();
        let reply = |result: Value| {
            Ok(RawReply {
                status: 200,
                body: json!({ "jsonrpc": "2.0", "id": message["id"], "result": result })
                    .to_string(),
            })
        };
        match message["method"].as_str().unwrap() {
            "initialize" => reply(json!({
                "serverInfo": { "name": "lios", "version": "1.1.0" },
                "_meta": { "lios/pi": {
                    "companyVersion": "1.1.0", "kind": "lios_pi", "connection": "Priya's laptop", "scope": "read_write",
                    "actsAs": { "name": "Priya", "role": "member" }, "expiresAt": "2027-01-18T00:00:00.000Z",
                    "rateLimits": { "readPerMinute": 120, "changePerMinute": 30 },
                    "toolIds": self.tools.iter().map(|t| t["id"].clone()).collect::<Vec<_>>(),
                } },
            })),
            "tools/list" => reply(json!({ "tools": self.tools.iter().map(|t| {
                let mut tool = json!({ "name": t["name"], "description": t["id"], "inputSchema": { "type": "object" } });
                if self.markings {
                    tool["_meta"] = json!({ "lios/sideEffect": t["sideEffect"], "lios/approval": t["approval"], "lios/permissionClass": "safe_auto" });
                }
                tool
            }).collect::<Vec<_>>() })),
            _ => Ok(RawReply {
                status: 202,
                body: String::new(),
            }),
        }
    }
}

fn code() -> String {
    let json =
        json!({ "v": 1, "u": "https://company.example", "t": TOKEN, "n": "Acme Ltd" }).to_string();
    format!(
        "{CODE_PREFIX}{}",
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(json)
    )
}

fn connect_to(
    tools: Vec<Value>,
    markings: bool,
    name: &str,
) -> (Result<Connected, CompanyProblem>, Host, PathBuf) {
    let root =
        std::env::temp_dir().join(format!("lios-company-drift-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let host = Host {
        registry: root.join("companies"),
        modules: root.join("modules"),
        command: PathBuf::from("/app/lios-pi"),
    };
    let result = connect(
        &host,
        &MemoryTokenStore::default(),
        FixtureCompany { tools, markings },
        &code(),
    );
    (result, host, root)
}

#[test]
fn the_classes_pi_assumes_are_the_ones_the_snapshot_declares() {
    for (file, snapshot) in snapshots() {
        let tools = tools_of(&snapshot);
        let ours: Vec<_> = tools.iter().filter(|t| offered(t)).collect();
        for tool in &ours {
            let id = tool["id"].as_str().unwrap();
            let group = tool["group"].as_str().unwrap();
            let said = format!("{file}: {id}");
            assert_ne!(
                tool["access"], "unknown",
                "{said} could not be classified: fix scripts/refresh-company-catalogue.sh or the Company definition"
            );
            assert_ne!(
                tool["sideEffect"], "external",
                "{said} acts outside Company; Pi would have to treat it as outside-world"
            );
            match group {
                "read" => assert!(
                    tool["access"] == "read"
                        && tool["sideEffect"] == "none"
                        && tool["approval"] == "none",
                    "{said} is no longer a plain read: {tool}"
                ),
                "change" => assert!(
                    tool["access"] == "write" && tool["approval"] == "none",
                    "{said} is no longer a plain change: {tool}"
                ),
                "change_needs_approval" => assert!(
                    tool["access"] == "write" && tool["approval"] == "required",
                    "{said} no longer needs approval: {tool}"
                ),
                other => panic!("{said}: unknown group {other}"),
            }
            let assumed = ASSUMED
                .iter()
                .find(|(known, _)| *known == id)
                .unwrap_or_else(|| {
                    panic!("{said} is in Company's Pi list but not in lios-company's ASSUMED table")
                });
            assert_eq!(
                assumed.1 == Assumed::Read,
                tool["access"] == "read",
                "{said}: the table and the snapshot disagree"
            );
            assert!(Noun::of_tool(id).is_some(), "{said} maps to no Pi noun");
        }
        for (id, _) in ASSUMED {
            assert!(
                ours.iter().any(|t| t["id"] == *id),
                "{file}: ASSUMED lists {id} but Company's snapshot no longer offers it"
            );
        }
        // The admin-gated tools stay off the default list.
        for tool in tools.iter().filter(|t| !offered(t)) {
            assert!(
                !ASSUMED
                    .iter()
                    .any(|(id, _)| *id == tool["id"].as_str().unwrap()),
                "{file}: a gated tool is on the assumed list"
            );
        }
        // Every noun can be read and changed on the Company this snapshot describes.
        let caps = Capabilities::from(
            &ours
                .iter()
                .map(|t| {
                    ToolInfo::new(
                        t["id"].as_str().unwrap(),
                        if t["access"] == "read" {
                            Effect::Read
                        } else {
                            Effect::Change
                        },
                    )
                })
                .collect::<Vec<_>>(),
        );
        for noun in ALL_NOUNS {
            let access = caps.access(noun);
            assert!(
                access.read && access.change,
                "{file}: {noun:?} must be readable and changeable: {access:?}"
            );
        }
    }
}

#[test]
fn connecting_to_a_company_that_matches_the_snapshot_derives_exactly_the_classes_the_snapshot_declares()
 {
    for (file, snapshot) in snapshots() {
        let tools: Vec<Value> = tools_of(&snapshot).into_iter().filter(offered).collect();
        let (result, host, root) = connect_to(tools.clone(), true, "match");
        let done = result.unwrap_or_else(|p| panic!("{file}: {p}"));
        assert!(done.missing.is_none(), "{file}: {:?}", done.missing);
        let module: Value = serde_json::from_str(
            &std::fs::read_to_string(host.modules.join(module_id(&done.id)).join("module.json"))
                .unwrap(),
        )
        .unwrap();
        for tool in &tools {
            let contract = &module["tools"][tool["name"].as_str().unwrap()];
            assert_eq!(contract["access"], tool["access"], "{file}: {}", tool["id"]);
            assert_eq!(contract["reach"], "network", "{file}: {}", tool["id"]);
            assert_eq!(
                contract.get("undo").is_some(),
                tool["access"] == "write",
                "{file}: only changes declare (no) undo"
            );
        }
        let _ = std::fs::remove_dir_all(root);
    }
}

fn with(tools: &[Value], change: impl Fn(&mut Value)) -> Vec<Value> {
    tools
        .iter()
        .cloned()
        .map(|mut t| {
            change(&mut t);
            t
        })
        .collect()
}

fn refused_in_words(result: Result<Connected, CompanyProblem>, host: &Host) {
    let problem = result.expect_err("a drifted Company must not be connected");
    assert_eq!(problem.kind, ProblemKind::VersionMismatch);
    assert_eq!(
        problem.to_string(),
        "This Company works differently from what this version of LiOS-Surf was built for, so I have not connected to it. Update LiOS-Surf, or ask your admin which Company version to use."
    );
    assert!(
        !host.modules.exists() && !host.registry.exists(),
        "nothing was written for a Company Pi does not understand"
    );
}

#[test]
fn a_read_that_became_a_change_or_a_change_that_became_a_read_is_refused_in_words() {
    for (_, snapshot) in snapshots() {
        let tools: Vec<Value> = tools_of(&snapshot).into_iter().filter(offered).collect();
        for (id, becomes) in [
            ("lios.client.read", "internal_write"),
            ("lios.invoice.read", "external"),
            ("lios.task.trash", "none"),
            ("lios.task.write", "none"),
        ] {
            let drifted = with(&tools, |t| {
                if t["id"] == id {
                    t["sideEffect"] = json!(becomes);
                    t["approval"] = json!("none");
                }
            });
            let (result, host, root) = connect_to(drifted, true, "class");
            refused_in_words(result, &host);
            let _ = std::fs::remove_dir_all(root);
        }
    }
}

#[test]
fn markings_that_stop_being_understood_never_make_a_tool_a_plain_read() {
    for (_, snapshot) in snapshots() {
        let tools: Vec<Value> = tools_of(&snapshot).into_iter().filter(offered).collect();
        // Company's `_meta` is gone (renamed, dropped): the tool list parses, but nothing may count as safe.
        let mut client = CompanyClient::new(
            "https://company.example/api/mcp".into(),
            Secret::new(TOKEN),
            FixtureCompany {
                tools: tools.clone(),
                markings: false,
            },
        );
        client.initialize().unwrap();
        let listed = client.tools().unwrap();
        assert!(
            listed.iter().all(|t| t.info.effect != Effect::Read),
            "unmarked tools must count as changes, not reads"
        );
        let (result, host, root) = connect_to(tools, false, "nometa");
        refused_in_words(result, &host);
        let _ = std::fs::remove_dir_all(root);
    }
}

#[test]
fn a_tool_that_vanished_is_said_in_words_and_never_gets_a_contract() {
    for (file, snapshot) in snapshots() {
        let tools: Vec<Value> = tools_of(&snapshot).into_iter().filter(offered).collect();
        // A whole area gone (an older Company): connected, with the one sentence for what is missing, and no contract for it.
        let without_deals: Vec<Value> = tools
            .iter()
            .filter(|t| !t["id"].as_str().unwrap().contains("deal"))
            .cloned()
            .collect();
        let (result, host, root) = connect_to(without_deals, true, "nodeals");
        let done = result.unwrap_or_else(|p| panic!("{file}: {p}"));
        assert_eq!(
            done.missing.as_deref(),
            Some("This Company is on an older version; quotes from Pi need the update."),
            "{file}"
        );
        let module: Value = serde_json::from_str(
            &std::fs::read_to_string(host.modules.join(module_id(&done.id)).join("module.json"))
                .unwrap(),
        )
        .unwrap();
        assert!(
            module["tools"]
                .as_object()
                .unwrap()
                .keys()
                .all(|name| !name.contains("deal")),
            "a tool Company does not list has no contract"
        );
        let _ = std::fs::remove_dir_all(root);

        // The read tool of an area gone while its changes remain: that is not an older Company, it is a different one.
        let no_invoice_read: Vec<Value> = tools
            .iter()
            .filter(|t| t["id"] != "lios.invoice.read")
            .cloned()
            .collect();
        let (result, host, root) = connect_to(no_invoice_read, true, "noread");
        refused_in_words(result, &host);
        let _ = std::fs::remove_dir_all(root);
    }
}
