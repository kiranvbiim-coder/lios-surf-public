use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use lios_company::testdouble::{
    NOT_SECURE, NOT_VALID, OUTSIDE_APPS_ONLY, REMOTE_OFF, catalogue_without_deals, full_catalogue,
};
use lios_company::*;
use serde_json::{Value, json};

const TOKEN: &str = "lios_pi_TESTONLYnotarealtoken0123456789abcdef";
const ONE_TIME: &str = "lios_pic_TESTONLYnotarealcode0123456789abcdef";

fn code(v: Value) -> String {
    format!("{CODE_PREFIX}{}", URL_SAFE_NO_PAD.encode(v.to_string()))
}

fn valid(address: &str, token: &str) -> String {
    code(json!({ "v": 1, "u": address, "t": token, "n": "Acme Ltd" }))
}

fn refused(input: &str) -> String {
    ConnectionCode::parse(input)
        .expect_err("should be refused")
        .to_string()
}

// ---- connection code ----

#[test]
fn a_valid_code_gives_address_endpoint_name_and_a_hidden_token() {
    let parsed = ConnectionCode::parse(&valid("https://company.example.com", TOKEN)).unwrap();
    assert_eq!(parsed.address(), "https://company.example.com");
    assert_eq!(parsed.endpoint(), "https://company.example.com/api/mcp");
    assert_eq!(parsed.company_name(), "Acme Ltd");
    assert_eq!(parsed.token().expose(), TOKEN);
    assert!(!parsed.needs_redeem());
    assert_eq!(parsed.to_string(), "Acme Ltd (https://company.example.com)");
}

#[test]
fn a_one_time_code_says_it_must_be_redeemed() {
    let parsed = ConnectionCode::parse(&valid("https://c.example", ONE_TIME)).unwrap();
    assert!(parsed.needs_redeem());
}

#[test]
fn the_address_is_normalised() {
    let parsed = ConnectionCode::parse(&format!(
        "  {}\n",
        valid("HTTPS://Company.Example.com:8443/", TOKEN)
    ))
    .unwrap();
    assert_eq!(parsed.address(), "https://company.example.com:8443");
}

#[test]
fn http_is_accepted_only_for_this_computer() {
    for address in [
        "http://127.0.0.1:3000",
        "http://localhost:3000",
        "http://[::1]:3000",
    ] {
        assert!(
            ConnectionCode::parse(&valid(address, TOKEN)).is_ok(),
            "{address}"
        );
    }
    for address in [
        "http://company.example.com",
        "http://192.168.1.20:3000",
        "http://127.0.0.1.evil.example",
    ] {
        let sentence = refused(&valid(address, TOKEN));
        assert!(sentence.contains("not secure"), "{address}: {sentence}");
    }
}

#[test]
fn odd_addresses_are_refused() {
    for address in [
        "https://user:pw@company.example",
        "https://company.example/path",
        "https://company.example?x=1",
        "ftp://company.example",
        "company.example",
        "https://",
        "https://company.example:99999",
        "https://company.example:abc",
        "https://bad host",
    ] {
        assert!(
            ConnectionCode::parse(&valid(address, TOKEN)).is_err(),
            "{address}"
        );
    }
}

#[test]
fn tampered_truncated_and_foreign_codes_are_refused_without_echoing_anything() {
    let good = valid("https://company.example.com", TOKEN);
    let cases = [
        ("not a code at all", "not a LiOS-Surf connection code"),
        (&good[..good.len() - 7], "damaged"),
        (&format!("{CODE_PREFIX}%%%not-base64%%%"), "damaged"),
        (
            &format!("{CODE_PREFIX}{}", URL_SAFE_NO_PAD.encode("not json")),
            "damaged",
        ),
        (
            &format!("{CODE_PREFIX}{}", URL_SAFE_NO_PAD.encode("[1,2,3]")),
            "damaged",
        ),
        (
            &code(json!({ "u": "https://c.example", "t": TOKEN, "n": "A" })),
            "damaged",
        ),
        (
            &code(json!({ "v": 1, "u": "https://c.example", "n": "A" })),
            "incomplete",
        ),
        (
            &code(
                json!({ "v": 1, "u": "https://c.example", "t": "lios_mcp_wrongkindoftoken0123456789", "n": "A" }),
            ),
            "not valid",
        ),
        (
            &code(json!({ "v": 1, "u": "https://c.example", "t": "lios_pi_short", "n": "A" })),
            "not valid",
        ),
    ];
    for (input, expect) in cases {
        let sentence = refused(input);
        assert!(sentence.contains(expect), "{input:?} -> {sentence}");
        assert!(
            !sentence.contains(TOKEN) && !sentence.contains("lios_pi_"),
            "the token never appears in a refusal"
        );
    }
}

#[test]
fn a_newer_version_asks_for_an_update() {
    let sentence = refused(&code(
        json!({ "v": 2, "u": "https://c.example", "t": TOKEN, "n": "A" }),
    ));
    assert!(sentence.contains("newer version of LiOS-Surf"), "{sentence}");
}

// ---- handshake ----

fn initialize_result(scope: &str, tools: &[&str]) -> Value {
    json!({
        "protocolVersion": "2025-06-18", "capabilities": {}, "serverInfo": { "name": "lios", "version": "1.1.0" },
        "_meta": { "lios/pi": {
            "companyVersion": "1.1.0", "kind": "lios_pi", "connection": "Priya's laptop", "scope": scope,
            "actsAs": { "name": "Priya", "role": "member" }, "expiresAt": "2027-01-18T00:00:00.000Z",
            "rateLimits": { "readPerMinute": 90, "changePerMinute": 10 }, "toolIds": tools,
        } },
    })
}

#[test]
fn a_handshake_is_read_from_the_initialize_result() {
    let h = Handshake::parse(&initialize_result(
        "read_write",
        &["lios.client.read", "lios.task.write"],
    ))
    .unwrap();
    assert_eq!(h.company_version, "1.1.0");
    assert_eq!(h.connection_name, "Priya's laptop");
    assert_eq!(h.scope, Scope::ReadWrite);
    assert!(h.scope.can_change());
    assert_eq!(
        (h.acts_as_name.as_str(), h.acts_as_role.as_str()),
        ("Priya", "member")
    );
    assert_eq!(h.expires_at.as_deref(), Some("2027-01-18T00:00:00.000Z"));
    assert_eq!((h.read_per_minute, h.change_per_minute), (90, 10));
    assert_eq!(h.tool_ids, vec!["lios.client.read", "lios.task.write"]);
    assert_eq!(
        Handshake::parse(&initialize_result("read", &[]))
            .unwrap()
            .scope,
        Scope::Read
    );
}

#[test]
fn a_reply_without_the_pi_facts_is_not_a_pi_company() {
    assert!(Handshake::parse(&json!({ "serverInfo": { "version": "1.0.0" } })).is_err());
    assert!(
        Handshake::parse(&initialize_result("admin", &[])).is_err(),
        "an unknown scope is refused, not guessed"
    );
    let mut other = initialize_result("read", &[]);
    other["_meta"]["lios/pi"]["kind"] = json!("claude_desktop");
    assert!(Handshake::parse(&other).is_err());
}

// ---- capabilities ----

fn infos(tools: Vec<lios_company::testdouble::DoubleTool>) -> Vec<ToolInfo> {
    tools
        .into_iter()
        .map(|t| {
            ToolInfo::new(
                t.id,
                if t.approval_required {
                    Effect::ChangeNeedsApproval
                } else if t.side_effect == "none" {
                    Effect::Read
                } else {
                    Effect::Change
                },
            )
        })
        .collect()
}

#[test]
fn a_full_catalogue_enables_every_noun() {
    let caps = Capabilities::from(&infos(full_catalogue()));
    assert_eq!(caps.available(), ALL_NOUNS.to_vec());
    assert!(caps.missing().is_empty());
    assert_eq!(caps.describe_all_missing(), None);
    let invoice = caps.access(Noun::Invoice);
    assert!(invoice.read && invoice.change && invoice.change_with_approval);
    assert_eq!(
        Noun::of_tool("lios.client_experience.read"),
        Some(Noun::Deliverable),
        "client_experience is not a client tool"
    );
    assert_eq!(Noun::of_tool("lios.clients_more.write"), Some(Noun::Client));
    assert_eq!(Noun::of_tool("data.query"), None);
}

#[test]
fn an_older_company_without_the_deal_tools_keeps_clients_and_projects() {
    let caps = Capabilities::from(&infos(catalogue_without_deals()));
    assert!(caps.has(Noun::Client) && caps.has(Noun::Project) && caps.has(Noun::Invoice));
    assert!(!caps.has(Noun::Deal));
    assert_eq!(
        caps.describe_missing(Noun::Deal).as_deref(),
        Some("This Company is on an older version; quotes from Pi need the update.")
    );
    assert_eq!(caps.describe_missing(Noun::Client), None);
    assert_eq!(
        caps.describe_all_missing().as_deref(),
        Some("This Company is on an older version; quotes from Pi need the update.")
    );
}

#[test]
fn a_missing_invoice_noun_gets_its_own_sentence_and_several_missing_are_joined() {
    let only_clients = Capabilities::from(&[ToolInfo::new("lios.client.read", Effect::Read)]);
    assert_eq!(
        only_clients.describe_missing(Noun::Invoice).as_deref(),
        Some("This Company is on an older version; invoicing from Pi needs the update.")
    );
    let all = only_clients.describe_all_missing().unwrap();
    assert!(all.starts_with("This Company is on an older version; deals and quotes, projects and tasks, invoices and deliverables and client reports from Pi need the update."), "{all}");
    assert!(Capabilities::from(&[]).available().is_empty());
}

#[test]
fn a_read_only_connection_lists_no_change_level() {
    let caps = Capabilities::from(&[
        ToolInfo::new("lios.client.read", Effect::Read),
        ToolInfo::new("lios.deal.read", Effect::Read),
    ]);
    let client = caps.access(Noun::Client);
    assert!(client.read && !client.change && !client.change_with_approval);
}

// ---- errors in person words ----

fn has_no_internals(problem: &CompanyProblem) {
    let shown = problem.to_string();
    for banned in [
        "401",
        "403",
        "404",
        "429",
        "500",
        "502",
        "503",
        "504",
        "HTTP",
        "http",
        "status",
        "JSON",
        "json",
        "MCP",
        "mcp",
        "Bearer",
        "lios_pi",
        "tools/list",
        "boom",
        "{",
    ] {
        assert!(!shown.contains(banned), "{banned:?} in {shown:?}");
    }
}

#[test]
fn each_http_answer_becomes_one_plain_sentence_and_a_next_step() {
    let cases: Vec<(u16, &str, ProblemKind, &str)> = vec![
        (
            403,
            REMOTE_OFF,
            ProblemKind::RemoteAccessOff,
            "This Company only accepts connections from its own computer. Ask your admin to enable remote access.",
        ),
        (403, NOT_SECURE, ProblemKind::NotSecure, "secure address"),
        (
            403,
            "This connection is not allowed from this network address. Ask your admin.",
            ProblemKind::NetworkNotAllowed,
            "not allowed from where you are",
        ),
        (
            403,
            "A web page cannot use this connection.",
            ProblemKind::BrowserRefused,
            "web page",
        ),
        (
            403,
            "something else entirely",
            ProblemKind::Other,
            "did not allow",
        ),
        (
            403,
            OUTSIDE_APPS_ONLY,
            ProblemKind::OlderCompany,
            "older version",
        ),
        (
            401,
            NOT_VALID,
            ProblemKind::ConnectionEnded,
            "Your admin switched off or ended this connection.",
        ),
        (
            401,
            "This outside app is not connected, or its connection was revoked.",
            ProblemKind::OlderCompany,
            "older version",
        ),
        (
            404,
            "<html>Cannot POST /api/mcp</html>",
            ProblemKind::OlderCompany,
            "older version",
        ),
        (
            429,
            "{\"error\":\"slow\"}",
            ProblemKind::RateLimited,
            "limiting how fast",
        ),
        (
            502,
            "bad gateway",
            ProblemKind::Unreachable,
            "I can't reach your Company right now.",
        ),
        (
            503,
            "",
            ProblemKind::Unreachable,
            "I can't reach your Company right now.",
        ),
        (
            504,
            "",
            ProblemKind::Unreachable,
            "I can't reach your Company right now.",
        ),
        (
            500,
            "boom: stack trace at server.ts:12",
            ProblemKind::Unavailable,
            "had a problem",
        ),
        (413, "", ProblemKind::TooLarge, "too large"),
        (418, "teapot", ProblemKind::Other, "could not use"),
    ];
    for (status, body, kind, expect) in cases {
        let problem = map_error(status, body);
        assert_eq!(problem.kind, kind, "{status} {body}");
        assert!(problem.to_string().contains(expect), "{status}: {problem}");
        assert!(!problem.next_step.is_empty(), "{status} has a next step");
        has_no_internals(&problem);
    }
}

#[test]
fn rpc_and_tool_errors_are_mapped_from_companys_own_sentences() {
    assert_eq!(
        map_rpc_error(-32601, "Method not found.").kind,
        ProblemKind::OlderCompany
    );
    assert_eq!(
        map_rpc_error(-32602, "Unknown tool: lios_deal_read").kind,
        ProblemKind::ToolUnavailable
    );
    assert_eq!(
        map_rpc_error(-32602, "Tool arguments must be an object.").kind,
        ProblemKind::BadInput
    );
    assert_eq!(
        map_rpc_error(-32603, "The LiOS tool call could not be completed.").kind,
        ProblemKind::Other
    );
    let texts = [
        (
            "LiOS is limiting this connection's calls. Try: wait a minute, then call fewer tools at once.",
            ProblemKind::RateLimited,
        ),
        (
            "LiOS is limiting this connection's changes. Try: wait a minute, then send fewer changes at once.",
            ProblemKind::RateLimited,
        ),
        (
            "This connection can only read. Ask your admin for one that can read and change records. Nothing was run. Try: tools/list for what this connection can use.",
            ProblemKind::ReadOnlyConnection,
        ),
        (
            "lios.deal.write is not available to this connection. Nothing was run. Try: tools/list for what this connection can use.",
            ProblemKind::ToolUnavailable,
        ),
        (
            "lios.deal.write is not available to this account. Try: tools/list for the tools you can use.",
            ProblemKind::ToolUnavailable,
        ),
        (
            "The input for lios.task.write is not valid: title: required. Try: tools/list for its exact fields.",
            ProblemKind::BadInput,
        ),
        (
            "The call was stopped before it finished. Try: call it again with a narrower request.",
            ProblemKind::Unreachable,
        ),
        ("Something nobody planned for", ProblemKind::Other),
    ];
    for (text, kind) in texts {
        let problem = map_tool_error(text);
        assert_eq!(problem.kind, kind, "{text}");
        assert!(
            !problem.to_string().contains("tools/list") && !problem.to_string().contains("lios."),
            "{problem}"
        );
        has_no_internals(&problem);
    }
}

#[test]
fn a_change_waiting_for_approval_is_progress_not_failure() {
    let text = "Waiting for Priya's approval in Company: Move 1 task to the trash\nNothing has been changed yet. This is change number 7; Priya approves or declines it in their Company Inbox, and it lapses in 24 hours. Read lios.pi.changes with {\"id\": 7} to see what happened.";
    let waiting = waiting_for_approval(text).expect("recognised");
    assert!(waiting.is_waiting());
    assert_eq!(waiting.change_id, Some(7));
    assert!(
        waiting
            .to_string()
            .starts_with("Sent for approval in Company.")
    );
    has_no_internals(&waiting);
    assert!(waiting_for_approval("Done. Created the task.").is_none());
}

#[test]
fn something_only_a_person_can_do_says_so() {
    let problem = CompanyProblem::human_only("giving a colleague access to a client.\n");
    assert_eq!(problem.kind, ProblemKind::HumanOnly);
    assert_eq!(
        problem.to_string(),
        "Only a person can do this, in Company itself: giving a colleague access to a client. I have left it for you."
    );
}

#[test]
fn offline_timeout_and_oversize_are_plain() {
    assert_eq!(
        CompanyProblem::from(TransportError::Timeout).to_string(),
        "I can't reach your Company right now. Check your internet connection, then try again."
    );
    assert_eq!(
        CompanyProblem::from(TransportError::Unreachable).kind,
        ProblemKind::Unreachable
    );
    assert_eq!(
        CompanyProblem::from(TransportError::TooLarge).kind,
        ProblemKind::TooLarge
    );
}

// ---- size cap ----

#[test]
fn a_small_answer_is_untouched() {
    let bounded = bound_for_model("{\"clients\":[1,2,3]}", MODEL_TEXT_LIMIT);
    assert_eq!(
        (bounded.text.as_str(), bounded.omitted),
        ("{\"clients\":[1,2,3]}", 0)
    );
}

#[test]
fn a_long_list_is_cut_at_an_item_and_says_how_many_more() {
    let items: Vec<Value> = (0..5000).map(|n| json!({ "id": n, "name": format!("Client number {n} with a fairly long descriptive name") })).collect();
    let text = json!({ "clients": items, "total": 5000 }).to_string();
    assert!(text.len() > MODEL_TEXT_LIMIT * 3);
    let bounded = bound_for_model(&text, MODEL_TEXT_LIMIT);
    assert!(
        bounded.text.len() <= MODEL_TEXT_LIMIT,
        "{}",
        bounded.text.len()
    );
    assert!(bounded.omitted > 0);
    let (body, note) = bounded.text.rsplit_once('\n').unwrap();
    assert_eq!(
        note,
        format!("…and {} more. Ask for a narrower list.", bounded.omitted)
    );
    let kept = serde_json::from_str::<Value>(body).expect("still valid JSON");
    assert_eq!(
        kept["clients"].as_array().unwrap().len() + bounded.omitted,
        5000
    );
    assert_eq!(kept["total"], 5000, "the rest of the answer is kept");
}

#[test]
fn a_top_level_list_and_plain_text_are_cut_too() {
    let list = Value::Array(
        (0..3000)
            .map(|n| json!({ "n": n, "pad": "x".repeat(40) }))
            .collect(),
    )
    .to_string();
    let bounded = bound_for_model(&list, 10_000);
    assert!(bounded.text.len() <= 10_000 && bounded.text.contains("…and "));
    let lines: String = (0..4000)
        .map(|n| format!("line {n} of a long plain answer\n"))
        .collect();
    let bounded = bound_for_model(&lines, 10_000);
    assert!(bounded.text.len() <= 10_000);
    assert!(
        bounded.text.ends_with(&format!(
            "…and {} more lines. Ask for a narrower list.",
            bounded.omitted
        )),
        "{}",
        &bounded.text[bounded.text.len() - 80..]
    );
    assert!(bounded.omitted > 3000);
}

#[test]
fn a_cut_never_splits_a_character() {
    let text = "é".repeat(60_000);
    let bounded = bound_for_model(&text, MODEL_TEXT_LIMIT);
    assert!(bounded.text.len() <= MODEL_TEXT_LIMIT);
}

// ---- the token never prints ----

#[test]
fn the_token_is_in_no_formatted_output_of_any_type() {
    let parsed = ConnectionCode::parse(&valid("https://company.example.com", TOKEN)).unwrap();
    let secret = parsed.token().clone();
    let caps = Capabilities::from(&infos(full_catalogue()));
    let handshake =
        Handshake::parse(&initialize_result("read_write", &["lios.client.read"])).unwrap();
    let client = CompanyClient::new(parsed.endpoint(), secret.clone(), NullTransport);
    let mut shown: Vec<String> = vec![
        format!("{parsed:?} {parsed:#?} {parsed}"),
        format!("{secret:?} {secret:#?} {secret}"),
        format!("{caps:?} {caps:#?}"),
        format!("{handshake:?} {handshake:#?}"),
        format!("{client:?} {client:#?}"),
        format!("{:?}", ToolAnswer::Done(bound_for_model("fine", 100))),
        format!("{:?}", ToolInfo::new("lios.client.read", Effect::Read)),
        format!("{:?}", CodeError("x".into())),
    ];
    for kind in [
        map_error(401, TOKEN),
        map_error(403, TOKEN),
        map_error(500, TOKEN),
        map_tool_error(TOKEN),
        map_rpc_error(-32602, TOKEN),
        waiting_for_approval(&format!(
            "Waiting for X's approval in Company: {TOKEN} change number 3"
        ))
        .unwrap(),
        CompanyProblem::human_only(TOKEN),
    ] {
        shown.push(format!("{kind:?} {kind:#?} {kind}"));
    }
    shown.push(refused(&valid("http://remote.example.com", TOKEN)));
    for text in &shown {
        assert!(!text.contains(TOKEN), "token leaked in {text}");
        assert!(
            !text.contains("TESTONLY"),
            "token fragment leaked in {text}"
        );
    }
    assert!(shown[1].contains("hidden"));
}

struct NullTransport;
impl Transport for NullTransport {
    fn post(
        &self,
        _: &str,
        _: Option<&Secret>,
        _: &str,
        _: usize,
    ) -> Result<RawReply, TransportError> {
        Err(TransportError::Unreachable)
    }
}
