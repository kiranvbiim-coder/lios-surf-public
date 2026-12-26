use std::time::Duration;

use lios_company::testdouble::{
    CallReply, CompanyDouble, DoubleConfig, Gate, catalogue_without_deals,
};
use lios_company::*;
use serde_json::json;

const TOKEN: &str = "lios_pi_TESTONLYnotarealtoken0123456789abcdef";
const ONE_TIME: &str = "lios_pic_TESTONLYnotarealcode0123456789abcdef";

fn client(double: &CompanyDouble) -> CompanyClient<UreqTransport> {
    CompanyClient::new(
        double.endpoint(),
        Secret::new(TOKEN),
        UreqTransport::default(),
    )
}

fn started(configure: impl FnOnce(&mut DoubleConfig)) -> CompanyDouble {
    let mut config = DoubleConfig::new(TOKEN);
    configure(&mut config);
    CompanyDouble::start(config)
}

#[test]
fn initialize_reads_the_handshake_and_tools_become_capabilities() {
    let double = started(|_| {});
    let mut client = client(&double);
    let handshake = client.initialize().unwrap();
    assert_eq!(handshake.company_version, "1.1.0");
    assert_eq!(handshake.scope, Scope::ReadWrite);
    let tools = client.tools().unwrap();
    let trash = tools.iter().find(|t| t.name == "lios_task_trash").unwrap();
    assert_eq!(
        trash.info.id, "lios.task.trash",
        "the dotted id comes from the handshake"
    );
    assert_eq!(trash.info.effect, Effect::ChangeNeedsApproval);
    assert_eq!(
        tools
            .iter()
            .find(|t| t.name == "lios_task_write")
            .unwrap()
            .info
            .effect,
        Effect::Change
    );
    assert_eq!(
        tools
            .iter()
            .find(|t| t.name == "lios_client_read")
            .unwrap()
            .info
            .effect,
        Effect::Read
    );
    let caps = client.capabilities().unwrap();
    assert_eq!(caps.available(), ALL_NOUNS.to_vec());
}

#[test]
fn a_company_without_deal_tools_leaves_the_rest_working() {
    let double = started(|c| c.tools = catalogue_without_deals());
    let mut client = client(&double);
    client.initialize().unwrap();
    let caps = client.capabilities().unwrap();
    assert!(caps.has(Noun::Client) && caps.has(Noun::Project) && caps.has(Noun::Invoice));
    assert_eq!(
        caps.describe_missing(Noun::Deal).as_deref(),
        Some("This Company is on an older version; quotes from Pi need the update.")
    );
    // Asking for a tool it lacks gives the plain "not offered" sentence, not an error code.
    let problem = client.call("lios.deal.read", json!({})).unwrap_err();
    assert_eq!(problem.kind, ProblemKind::ToolUnavailable);
}

#[test]
fn a_read_returns_company_text_and_the_token_travels_only_in_the_header() {
    let double = started(|_| {});
    double.reply_to(
        "lios.client.read",
        CallReply::Text("{\"clients\":[{\"name\":\"Acme\"}]}".into()),
    );
    let mut client = client(&double);
    client.initialize().unwrap();
    let ToolAnswer::Done(done) = client.call("lios.client.read", json!({})).unwrap() else {
        panic!("expected an answer")
    };
    assert_eq!(done.text, "{\"clients\":[{\"name\":\"Acme\"}]}");
    assert_eq!(done.omitted, 0);
    let seen = double.seen();
    assert!(seen.len() >= 3);
    for request in &seen {
        assert_eq!(
            request.authorization.as_deref(),
            Some(format!("Bearer {TOKEN}").as_str())
        );
        assert!(
            !request.body.contains(TOKEN) && !request.path.contains(TOKEN),
            "token only in the Authorization header"
        );
    }
    assert!(seen.iter().all(|r| r.path == "/api/mcp"));
}

#[test]
fn a_change_company_parks_is_reported_as_waiting_and_changes_nothing_on_our_side() {
    let double = started(|_| {});
    double.reply_to("lios.task.trash", CallReply::Text("Waiting for Priya's approval in Company: Move 1 task to the trash\nNothing has been changed yet. This is change number 12; Priya approves or declines it in their Company Inbox, and it lapses in 24 hours.".into()));
    let mut client = client(&double);
    client.initialize().unwrap();
    let ToolAnswer::Waiting(waiting) = client
        .call("lios_task_trash", json!({ "tasks": [] }))
        .unwrap()
    else {
        panic!("expected waiting")
    };
    assert_eq!(waiting.change_id, Some(12));
    assert_eq!(
        waiting.to_string(),
        "Sent for approval in Company. It runs once the person approves it there; nothing has changed yet."
    );
}

#[test]
fn company_errors_inside_an_answer_become_person_words() {
    let double = started(|c| c.scope = "read");
    double.reply_to("lios.task.write", CallReply::IsError("This connection can only read. Ask your admin for one that can read and change records. Nothing was run. Try: tools/list for what this connection can use.".into()));
    double.reply_to("lios.client.read", CallReply::IsError("LiOS is limiting this connection's calls. Try: wait a minute, then call fewer tools at once.".into()));
    let mut client = client(&double);
    client.initialize().unwrap();
    assert_eq!(
        client.call("lios.task.write", json!({})).unwrap_err().kind,
        ProblemKind::ReadOnlyConnection
    );
    let limited = client.call("lios.client.read", json!({})).unwrap_err();
    assert_eq!(limited.kind, ProblemKind::RateLimited);
    assert!(!limited.to_string().contains("Try:"));
}

#[test]
fn every_door_answer_reaches_the_person_in_plain_words() {
    let cases = [
        (
            Gate::RemoteOff,
            ProblemKind::RemoteAccessOff,
            "This Company only accepts connections from its own computer. Ask your admin to enable remote access.",
        ),
        (Gate::NotSecure, ProblemKind::NotSecure, "secure address"),
        (
            Gate::Revoked,
            ProblemKind::ConnectionEnded,
            "Your admin switched off or ended this connection. Ask them for a new connection code.",
        ),
        (Gate::Older, ProblemKind::OlderCompany, "older version"),
        (Gate::ServerError, ProblemKind::Unavailable, "had a problem"),
        (
            Gate::RateLimitedHttp,
            ProblemKind::RateLimited,
            "limiting how fast",
        ),
    ];
    for (gate, kind, expect) in cases {
        let double = started(|c| c.gate = gate.clone());
        let problem = client(&double).initialize().unwrap_err();
        assert_eq!(problem.kind, kind, "{gate:?}");
        assert!(problem.to_string().contains(expect), "{gate:?}: {problem}");
        for banned in ["403", "401", "500", "boom", "internal detail", "HTTP"] {
            assert!(
                !problem.to_string().contains(banned),
                "{banned} in {problem}"
            );
        }
    }
}

#[test]
fn a_wrong_token_is_the_same_as_a_switched_off_one() {
    let double = started(|_| {});
    let mut stranger = CompanyClient::new(
        double.endpoint(),
        Secret::new("lios_pi_TESTONLYsomeoneelsestoken0123456789"),
        UreqTransport::default(),
    );
    assert_eq!(
        stranger.initialize().unwrap_err().kind,
        ProblemKind::ConnectionEnded
    );
}

#[test]
fn offline_and_slow_companies_say_so() {
    let double = started(|_| {});
    let endpoint = double.endpoint();
    drop(double);
    let mut gone = CompanyClient::new(endpoint, Secret::new(TOKEN), UreqTransport::default());
    let problem = gone.initialize().unwrap_err();
    assert_eq!(
        problem.to_string(),
        "I can't reach your Company right now. Check your internet connection, then try again."
    );

    let slow = started(|c| c.gate = Gate::Slow(Duration::from_millis(1500)));
    let transport = UreqTransport::new(Timeouts {
        connect: Duration::from_secs(1),
        total: Duration::from_millis(300),
    });
    let mut client = CompanyClient::new(slow.endpoint(), Secret::new(TOKEN), transport);
    assert_eq!(
        client.initialize().unwrap_err().kind,
        ProblemKind::Unreachable
    );
}

#[test]
fn a_server_without_the_pi_facts_is_an_older_company() {
    // A server whose initialize answer has no LiOS-Surf facts (here: the double with the facts renamed away).
    let double = started(|_| {});
    struct Strip(UreqTransport);
    impl Transport for Strip {
        fn post(
            &self,
            url: &str,
            token: Option<&Secret>,
            body: &str,
            limit: usize,
        ) -> Result<RawReply, TransportError> {
            let mut reply = self.0.post(url, token, body, limit)?;
            reply.body = reply.body.replace("lios/pi", "other");
            Ok(reply)
        }
    }
    let mut stripped = CompanyClient::new(
        double.endpoint(),
        Secret::new(TOKEN),
        Strip(UreqTransport::default()),
    );
    assert_eq!(
        stripped.initialize().unwrap_err().kind,
        ProblemKind::OlderCompany
    );
}

#[test]
fn a_huge_answer_is_cut_for_the_model_and_a_gigantic_one_is_refused() {
    let double = started(|_| {});
    let items: Vec<_> = (0..4000).map(|n| json!({ "id": n, "name": format!("Client {n} with some more words to fill the line") })).collect();
    double.reply_to(
        "lios.client.read",
        CallReply::Text(json!({ "clients": items }).to_string()),
    );
    let mut client = client(&double);
    client.initialize().unwrap();
    let ToolAnswer::Done(done) = client.call("lios.client.read", json!({})).unwrap() else {
        panic!()
    };
    assert!(done.text.len() <= MODEL_TEXT_LIMIT);
    assert!(done.omitted > 0 && done.text.contains(&format!("…and {} more.", done.omitted)));

    double.reply_to(
        "lios.client.read",
        CallReply::Text("x".repeat(BODY_LIMIT + 10_000)),
    );
    let problem = client.call("lios.client.read", json!({})).unwrap_err();
    assert_eq!(problem.kind, ProblemKind::TooLarge);
}

#[test]
fn a_one_time_code_is_redeemed_once_and_the_real_token_never_leaves_the_header() {
    let double = started(|c| c.one_time_code = Some(ONE_TIME.to_string()));
    let code_text = {
        use base64::Engine;
        let json =
            json!({ "v": 1, "u": double.address(), "t": ONE_TIME, "n": "Acme Ltd" }).to_string();
        format!(
            "{CODE_PREFIX}{}",
            base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(json)
        )
    };
    let code = ConnectionCode::parse(&code_text).unwrap();
    assert!(code.needs_redeem());
    let transport = UreqTransport::default();
    let token = redeem(&transport, &code).unwrap();
    assert_eq!(token.expose(), TOKEN);
    let redeem_request = double
        .seen()
        .into_iter()
        .find(|r| r.path == "/api/pi-connections/redeem")
        .unwrap();
    assert_eq!(
        redeem_request.authorization, None,
        "redeeming sends no Authorization"
    );
    // The code is dead now.
    let second = redeem(&transport, &code).unwrap_err();
    assert_eq!(second.kind, ProblemKind::CodeUsed);
    assert_eq!(
        second.to_string(),
        "This connection code was already used or has run out. Ask your admin for a new one."
    );
    // The redeemed token works.
    let mut client = CompanyClient::new(code.endpoint(), token, transport);
    assert!(client.initialize().is_ok());
}
