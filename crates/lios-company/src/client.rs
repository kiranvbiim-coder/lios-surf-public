use std::time::Duration;

use serde_json::{Value, json};

use crate::bound::{MODEL_TEXT_LIMIT, ModelText, bound_for_model};
use crate::capabilities::{Capabilities, Effect, ToolInfo};
use crate::code::ConnectionCode;
use crate::handshake::Handshake;
use crate::problem::{
    CompanyProblem, ProblemKind, TransportError, map_error, map_rpc_error, map_tool_error,
    waiting_for_approval,
};
use crate::secret::Secret;

/// The largest HTTP body the client will read from Company.
pub const BODY_LIMIT: usize = 1024 * 1024;
const PROTOCOL_VERSION: &str = "2025-06-18";

/// One HTTP answer.
#[derive(Debug, Clone)]
pub struct RawReply {
    pub status: u16,
    pub body: String,
}

/// How a request reaches Company. The token is passed as a `Secret` and goes only into the Authorization header; an
/// implementation must not log it.
pub trait Transport {
    fn post(
        &self,
        url: &str,
        token: Option<&Secret>,
        body: &str,
        body_limit: usize,
    ) -> Result<RawReply, TransportError>;
}

/// Timeouts for the real transport.
#[derive(Debug, Clone, Copy)]
pub struct Timeouts {
    pub connect: Duration,
    pub total: Duration,
}

impl Default for Timeouts {
    fn default() -> Self {
        Timeouts {
            connect: Duration::from_secs(10),
            total: Duration::from_secs(60),
        }
    }
}

/// The real transport: blocking HTTPS (rustls with the `ring` provider). Redirects are never followed, so a connection made
/// over HTTPS cannot be moved to another address or down to HTTP.
pub struct UreqTransport {
    agent: ureq::Agent,
}

impl UreqTransport {
    pub fn new(timeouts: Timeouts) -> Self {
        // A second install is harmless (it only means one is already in place).
        #[allow(deprecated)]
        // the `ring` provider is the one that builds without cmake; post-quantum suites are not needed to reach Company
        // ignored: see the first line
        let _ = rustls::crypto::ring::default_provider().install_default();
        let config = ureq::Agent::config_builder()
            .timeout_connect(Some(timeouts.connect))
            .timeout_global(Some(timeouts.total))
            .http_status_as_error(false)
            .max_redirects(0)
            .build();
        UreqTransport {
            agent: config.into(),
        }
    }
}

impl Default for UreqTransport {
    fn default() -> Self {
        Self::new(Timeouts::default())
    }
}

impl Transport for UreqTransport {
    fn post(
        &self,
        url: &str,
        token: Option<&Secret>,
        body: &str,
        body_limit: usize,
    ) -> Result<RawReply, TransportError> {
        let mut request = self
            .agent
            .post(url)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json");
        if let Some(token) = token {
            request = request.header("Authorization", format!("Bearer {}", token.expose()));
        }
        let mut response = request.send(body).map_err(|error| match error {
            ureq::Error::Timeout(_) => TransportError::Timeout,
            _ => TransportError::Unreachable,
        })?;
        let status = response.status().as_u16();
        let body = response
            .body_mut()
            .with_config()
            .limit(body_limit as u64)
            .read_to_string()
            .map_err(|error| match error {
                ureq::Error::BodyExceedsLimit(_) => TransportError::TooLarge,
                ureq::Error::Timeout(_) => TransportError::Timeout,
                _ => TransportError::Unreachable,
            })?;
        Ok(RawReply { status, body })
    }
}

/// First connect with a one-time code: exchanges it for the connection's real token (the code is then dead). The caller keeps
/// the returned token in the OS keychain and never keeps the code. Nothing in the answer reaches the person except sentences.
pub fn redeem<T: Transport>(
    transport: &T,
    code: &ConnectionCode,
) -> Result<Secret, CompanyProblem> {
    let url = format!("{}/api/pi-connections/redeem", code.address());
    let body = json!({ "code": code.token().expose() }).to_string();
    let reply = transport.post(&url, None, &body, BODY_LIMIT)?;
    let used = || {
        CompanyProblem::new(
            ProblemKind::CodeUsed,
            "This connection code was already used or has run out.",
            "Ask your admin for a new one.",
        )
    };
    match reply.status {
        200 => {
            let value: Value =
                serde_json::from_str(&reply.body).map_err(|_| CompanyProblem::older_company())?;
            match value.get("token").and_then(Value::as_str) {
                Some(token) if token.starts_with(crate::code::TOKEN_PREFIX) => {
                    Ok(Secret::new(token))
                }
                _ => Err(CompanyProblem::older_company()),
            }
        }
        400 | 401 | 410 => Err(used()),
        status => Err(map_error(status, &reply.body)),
    }
}

/// A tool Company lists: its MCP name, its dotted id and how it behaves.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ListedTool {
    pub name: String,
    pub info: ToolInfo,
    /// Company says this tool does something outside Company (it sends or publishes), not just inside its records.
    pub external: bool,
}

/// The answer to one tool call.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ToolAnswer {
    /// What Company answered, bounded for the model.
    Done(ModelText),
    /// Company parked it for a person's approval; nothing has changed yet.
    Waiting(CompanyProblem),
}

/// MCP function name for a Company tool id (Company's own rule: characters outside `[A-Za-z0-9_-]` become `_`).
pub fn mcp_name(id: &str) -> String {
    id.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

/// A blocking client for one Company connection.
pub struct CompanyClient<T: Transport> {
    endpoint: String,
    token: Secret,
    transport: T,
    next_id: u64,
    tool_ids: Vec<String>,
}

impl<T: Transport> std::fmt::Debug for CompanyClient<T> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CompanyClient")
            .field("endpoint", &self.endpoint)
            .field("token", &self.token)
            .finish_non_exhaustive()
    }
}

impl CompanyClient<UreqTransport> {
    pub fn for_code(code: &ConnectionCode) -> Self {
        Self::new(
            code.endpoint(),
            code.token().clone(),
            UreqTransport::default(),
        )
    }
}

impl<T: Transport> CompanyClient<T> {
    pub fn new(endpoint: String, token: Secret, transport: T) -> Self {
        CompanyClient {
            endpoint,
            token,
            transport,
            next_id: 1,
            tool_ids: Vec::new(),
        }
    }

    fn rpc(&mut self, method: &str, params: Value) -> Result<Value, CompanyProblem> {
        let id = self.next_id;
        self.next_id += 1;
        let body =
            json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }).to_string();
        let reply = self
            .transport
            .post(&self.endpoint, Some(&self.token), &body, BODY_LIMIT)?;
        if !(200..300).contains(&reply.status) {
            return Err(map_error(reply.status, &reply.body));
        }
        let value: Value =
            serde_json::from_str(&reply.body).map_err(|_| CompanyProblem::older_company())?;
        if let Some(error) = value.get("error") {
            let code = error.get("code").and_then(Value::as_i64).unwrap_or(0);
            return Err(map_rpc_error(
                code,
                error.get("message").and_then(Value::as_str).unwrap_or(""),
            ));
        }
        value
            .get("result")
            .cloned()
            .ok_or_else(CompanyProblem::older_company)
    }

    /// Opens the connection: Company's version, this connection's scope, expiry and limits, and the tools it offers.
    pub fn initialize(&mut self) -> Result<Handshake, CompanyProblem> {
        let result = self.rpc("initialize", json!({ "protocolVersion": PROTOCOL_VERSION, "capabilities": {}, "clientInfo": { "name": "lios-pi", "version": env!("CARGO_PKG_VERSION") } }))?;
        let handshake = Handshake::parse(&result).map_err(|_| CompanyProblem::older_company())?;
        self.tool_ids = handshake.tool_ids.clone();
        // The "initialized" notice has no answer to act on; a failure here shows on the next call.
        let body = json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }).to_string();
        // ignored: as said above
        let _ = self
            .transport
            .post(&self.endpoint, Some(&self.token), &body, BODY_LIMIT);
        Ok(handshake)
    }

    /// The tools this connection is offered now.
    pub fn tools(&mut self) -> Result<Vec<ListedTool>, CompanyProblem> {
        let result = self.rpc("tools/list", json!({}))?;
        let list = result
            .get("tools")
            .and_then(Value::as_array)
            .ok_or_else(CompanyProblem::older_company)?;
        Ok(list
            .iter()
            .filter_map(|tool| {
                let name = tool.get("name")?.as_str()?.to_string();
                let id = self
                    .tool_ids
                    .iter()
                    .find(|id| mcp_name(id) == name)
                    .cloned()
                    .unwrap_or_else(|| name.clone());
                let meta = tool.get("_meta");
                let text = |key: &str| meta.and_then(|m| m.get(key)).and_then(Value::as_str);
                // A tool is a read only when Company says so (`lios/sideEffect: none`). Markings that are missing or unreadable are
                // never taken as "safe": the tool counts as a change, so it gets a card and the drift check can see it.
                let effect = if text("lios/approval") == Some("required") {
                    Effect::ChangeNeedsApproval
                } else if text("lios/sideEffect") == Some("none") {
                    Effect::Read
                } else {
                    Effect::Change
                };
                let external = text("lios/sideEffect") == Some("external");
                Some(ListedTool {
                    name,
                    info: ToolInfo::new(id, effect),
                    external,
                })
            })
            .collect())
    }

    /// What this connection can do, by Pi's nouns.
    pub fn capabilities(&mut self) -> Result<Capabilities, CompanyProblem> {
        let tools: Vec<ToolInfo> = self.tools()?.into_iter().map(|t| t.info).collect();
        Ok(Capabilities::from(&tools))
    }

    /// Sends one JSON-RPC message through untouched and returns Company's answer (`None` for a notice, which has none). Used by the
    /// bridge for everything except tool calls; a refusal comes back as a sentence, never as a status code or a body.
    pub fn forward(&mut self, message: &Value) -> Result<Option<Value>, CompanyProblem> {
        let reply = self.transport.post(
            &self.endpoint,
            Some(&self.token),
            &message.to_string(),
            BODY_LIMIT,
        )?;
        if !(200..300).contains(&reply.status) {
            return Err(map_error(reply.status, &reply.body));
        }
        if reply.body.trim().is_empty() {
            return Ok(None);
        }
        serde_json::from_str(&reply.body)
            .map(Some)
            .map_err(|_| CompanyProblem::older_company())
    }

    /// Calls one tool and answers as an MCP tool result: Company's text (bounded), or a sentence saying why not. A change Company
    /// parked for approval is a normal answer (it says nothing has changed yet), not an error.
    pub fn call_as_result(&mut self, tool: &str, arguments: Value) -> Value {
        let (text, is_error) = match self.call(tool, arguments) {
            Ok(ToolAnswer::Done(done)) => (done.text, false),
            Ok(ToolAnswer::Waiting(waiting)) => (
                waiting.change_id.map_or_else(
                    || waiting.to_string(),
                    |n| format!("{waiting} (change number {n})"),
                ),
                false,
            ),
            Err(problem) => (problem.to_string(), true),
        };
        json!({ "content": [{ "type": "text", "text": text }], "isError": is_error })
    }

    /// Calls one tool by its dotted id or MCP name.
    pub fn call(&mut self, tool: &str, arguments: Value) -> Result<ToolAnswer, CompanyProblem> {
        let result = self.rpc(
            "tools/call",
            json!({ "name": mcp_name(tool), "arguments": arguments }),
        )?;
        let text: String = result
            .get("content")
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(|item| item.get("text").and_then(Value::as_str))
                    .collect::<Vec<_>>()
                    .join("\n")
            })
            .unwrap_or_default();
        if result.get("isError").and_then(Value::as_bool) == Some(true) {
            return Err(map_tool_error(&text));
        }
        if let Some(waiting) = waiting_for_approval(&text) {
            return Ok(ToolAnswer::Waiting(waiting));
        }
        Ok(ToolAnswer::Done(bound_for_model(&text, MODEL_TEXT_LIMIT)))
    }
}
