//! A small local HTTP server that mimics Company's `/api/mcp` for a `lios_pi` connection, including its 401 and 403 answers
//! (the sentences are copied from Company's `piConnections.ts` and `mcpClientConnections.ts`). Tests only; never shipped.
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use serde_json::{Value, json};

pub const REMOTE_OFF: &str = "This Company only accepts LiOS-Surf connections from its own computer. Ask your admin to enable remote access.";
pub const NOT_SECURE: &str = "This Company only accepts LiOS-Surf connections over a secure (HTTPS) address. Check the address in your connection code.";
pub const NOT_VALID: &str = "This LiOS-Surf connection is not valid: it was switched off, has expired, or the code is wrong. Ask your admin for a new connection code.";
pub const OUTSIDE_APPS_ONLY: &str = "LiOS serves outside apps on this computer only.";

/// How the double behaves at the door.
#[derive(Debug, Clone)]
pub enum Gate {
    Open,
    RemoteOff,
    NotSecure,
    /// Every token is refused (switched off, expired or wrong: Company answers the same).
    Revoked,
    /// A Company from before the LiOS-Surf connection kind.
    Older,
    /// Answers after this long.
    Slow(Duration),
    ServerError,
    RateLimitedHttp,
}

/// What a tool call answers.
#[derive(Debug, Clone)]
pub enum CallReply {
    Text(String),
    IsError(String),
    RpcError(i64, String),
}

#[derive(Debug, Clone)]
pub struct DoubleTool {
    pub id: &'static str,
    /// "none" for a read, else the side effect.
    pub side_effect: &'static str,
    pub approval_required: bool,
}

#[derive(Debug, Clone)]
pub struct DoubleConfig {
    pub token: String,
    pub scope: &'static str,
    pub tools: Vec<DoubleTool>,
    pub gate: Gate,
    pub replies: HashMap<String, CallReply>,
    /// A one-time code the double will redeem exactly once, and the token it then gives.
    pub one_time_code: Option<String>,
}

impl DoubleConfig {
    pub fn new(token: &str) -> Self {
        DoubleConfig {
            token: token.to_string(),
            scope: "read_write",
            tools: full_catalogue(),
            gate: Gate::Open,
            replies: HashMap::new(),
            one_time_code: None,
        }
    }
}

const fn tool(id: &'static str, side_effect: &'static str, approval_required: bool) -> DoubleTool {
    DoubleTool {
        id,
        side_effect,
        approval_required,
    }
}

/// A current Company's catalogue for a read-and-change connection.
pub fn full_catalogue() -> Vec<DoubleTool> {
    vec![
        tool("lios.client.read", "none", false),
        tool("lios.client.manage", "internal_write", true),
        tool("lios.deal.read", "none", false),
        tool("lios.deal.write", "internal_write", false),
        tool("lios.deal.approve", "internal_write", true),
        tool("lios.project_more.read", "none", false),
        tool("lios.task.read", "none", false),
        tool("lios.task.write", "internal_write", false),
        tool("lios.task.trash", "internal_write", true),
        tool("lios.invoice.read", "none", false),
        tool("lios.invoice.write", "internal_write", false),
        tool("lios.invoice.act", "internal_write", true),
        tool("lios.client_experience.read", "none", false),
        tool("data.query", "none", false),
    ]
}

/// The same Company before the deal tools existed.
pub fn catalogue_without_deals() -> Vec<DoubleTool> {
    full_catalogue()
        .into_iter()
        .filter(|t| !t.id.contains("deal"))
        .collect()
}

/// One request the double saw. `authorization` is the raw header, for tests that check the token went only there.
#[derive(Debug, Clone)]
pub struct Seen {
    pub path: String,
    pub authorization: Option<String>,
    pub body: String,
}

struct Shared {
    config: Mutex<DoubleConfig>,
    seen: Mutex<Vec<Seen>>,
    redeemed: AtomicBool,
    stop: AtomicBool,
}

pub struct CompanyDouble {
    addr: SocketAddr,
    shared: Arc<Shared>,
    thread: Option<JoinHandle<()>>,
}

impl CompanyDouble {
    pub fn start(config: DoubleConfig) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind test double");
        let addr = listener.local_addr().expect("address");
        let shared = Arc::new(Shared {
            config: Mutex::new(config),
            seen: Mutex::new(Vec::new()),
            redeemed: AtomicBool::new(false),
            stop: AtomicBool::new(false),
        });
        let worker = Arc::clone(&shared);
        let thread = thread::spawn(move || {
            for stream in listener.incoming() {
                if worker.stop.load(Ordering::SeqCst) {
                    break;
                }
                if let Ok(stream) = stream {
                    let worker = Arc::clone(&worker);
                    thread::spawn(move || handle(stream, &worker));
                }
            }
        });
        CompanyDouble {
            addr,
            shared,
            thread: Some(thread),
        }
    }

    /// `http://127.0.0.1:<port>`: the address a connection code would carry for this computer.
    pub fn address(&self) -> String {
        format!("http://{}", self.addr)
    }

    pub fn endpoint(&self) -> String {
        format!("{}/api/mcp", self.address())
    }

    pub fn seen(&self) -> Vec<Seen> {
        self.shared.seen.lock().unwrap().clone()
    }

    pub fn set_gate(&self, gate: Gate) {
        self.shared.config.lock().unwrap().gate = gate;
    }

    pub fn reply_to(&self, tool_id: &str, reply: CallReply) {
        self.shared
            .config
            .lock()
            .unwrap()
            .replies
            .insert(tool_id.replace('.', "_"), reply);
    }
}

impl Drop for CompanyDouble {
    fn drop(&mut self) {
        self.shared.stop.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect(self.addr);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

fn read_request(stream: &mut TcpStream) -> Option<(String, HashMap<String, String>, String)> {
    stream.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    let mut buffer = Vec::new();
    let mut chunk = [0u8; 4096];
    let header_end = loop {
        let n = stream.read(&mut chunk).ok()?;
        if n == 0 {
            return None;
        }
        buffer.extend_from_slice(&chunk[..n]);
        if let Some(pos) = buffer.windows(4).position(|w| w == b"\r\n\r\n") {
            break pos;
        }
    };
    let head = String::from_utf8_lossy(&buffer[..header_end]).to_string();
    let mut lines = head.lines();
    let request_line = lines.next()?.to_string();
    let headers: HashMap<String, String> = lines
        .filter_map(|l| l.split_once(':'))
        .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string()))
        .collect();
    let length: usize = headers
        .get("content-length")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let mut body = buffer[header_end + 4..].to_vec();
    while body.len() < length {
        let n = stream.read(&mut chunk).ok()?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&chunk[..n]);
    }
    Some((
        request_line,
        headers,
        String::from_utf8_lossy(&body).to_string(),
    ))
}

fn respond(stream: &mut TcpStream, status: u16, body: &Value) {
    let text = if body.is_null() {
        String::new()
    } else {
        body.to_string()
    };
    let reason = match status {
        200 => "OK",
        202 => "Accepted",
        401 => "Unauthorized",
        403 => "Forbidden",
        410 => "Gone",
        429 => "Too Many Requests",
        500 => "Internal Server Error",
        _ => "Status",
    };
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        text.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(text.as_bytes());
    let _ = stream.flush();
}

fn handle(mut stream: TcpStream, shared: &Shared) {
    let Some((request_line, headers, body)) = read_request(&mut stream) else {
        return;
    };
    let path = request_line
        .split_whitespace()
        .nth(1)
        .unwrap_or("")
        .to_string();
    shared.seen.lock().unwrap().push(Seen {
        path: path.clone(),
        authorization: headers.get("authorization").cloned(),
        body: body.clone(),
    });
    let config = shared.config.lock().unwrap().clone();
    if path == "/api/pi-connections/redeem" {
        let code = serde_json::from_str::<Value>(&body)
            .ok()
            .and_then(|v| v.get("code").and_then(Value::as_str).map(str::to_string));
        if code.is_some()
            && code == config.one_time_code
            && !shared.redeemed.swap(true, Ordering::SeqCst)
        {
            return respond(
                &mut stream,
                200,
                &json!({ "token": config.token, "expiresAt": "2027-01-18T00:00:00.000Z" }),
            );
        }
        return respond(
            &mut stream,
            410,
            &json!({ "error": "This connection code was already used or has run out." }),
        );
    }
    if let Gate::Slow(delay) = config.gate {
        thread::sleep(delay);
    }
    if matches!(config.gate, Gate::Older) {
        return respond(&mut stream, 403, &json!({ "error": OUTSIDE_APPS_ONLY }));
    }
    let bearer = headers
        .get("authorization")
        .and_then(|v| v.strip_prefix("Bearer "))
        .map(str::to_string);
    if matches!(config.gate, Gate::Revoked) || bearer.as_deref() != Some(config.token.as_str()) {
        return respond(&mut stream, 401, &json!({ "error": NOT_VALID }));
    }
    match config.gate {
        Gate::RemoteOff => return respond(&mut stream, 403, &json!({ "error": REMOTE_OFF })),
        Gate::NotSecure => return respond(&mut stream, 403, &json!({ "error": NOT_SECURE })),
        Gate::ServerError => {
            return respond(
                &mut stream,
                500,
                &json!({ "error": "boom: internal detail that must never reach the person" }),
            );
        }
        Gate::RateLimitedHttp => {
            return respond(&mut stream, 429, &json!({ "error": "slow down" }));
        }
        _ => {}
    }
    let Ok(message) = serde_json::from_str::<Value>(&body) else {
        return respond(&mut stream, 400, &json!({}));
    };
    let id = message.get("id").cloned();
    let Some(id) = id else {
        return respond(&mut stream, 202, &Value::Null);
    };
    let method = message.get("method").and_then(Value::as_str).unwrap_or("");
    let rpc = |result: Value| json!({ "jsonrpc": "2.0", "id": id, "result": result });
    let rpc_error = |code: i64, text: &str| json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": text } });
    let reply = match method {
        "initialize" => rpc(json!({
            "protocolVersion": "2025-06-18", "capabilities": { "tools": { "listChanged": false } },
            "serverInfo": { "name": "lios", "title": "LiOS", "version": "1.1.0" },
            "_meta": { "lios/pi": {
                "companyVersion": "1.1.0", "kind": "lios_pi", "connection": "Priya's laptop", "scope": config.scope,
                "actsAs": { "name": "Priya", "role": "member" }, "expiresAt": "2027-01-18T00:00:00.000Z",
                "rateLimits": { "readPerMinute": 120, "changePerMinute": 30 },
                "toolIds": config.tools.iter().map(|t| t.id).collect::<Vec<_>>(),
            } },
        })),
        "tools/list" => rpc(json!({ "tools": config.tools.iter().map(|t| json!({
            "name": t.id.replace('.', "_"), "title": t.id, "description": t.id, "inputSchema": { "type": "object" },
            "_meta": { "lios/permissionClass": "safe_auto", "lios/sideEffect": t.side_effect, "lios/approval": if t.approval_required { "required" } else { "none" } },
        })).collect::<Vec<_>>() })),
        "tools/call" => {
            let params = message.get("params").cloned().unwrap_or(Value::Null);
            let name = params
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            if !config.tools.iter().any(|t| t.id.replace('.', "_") == name) {
                rpc_error(-32602, &format!("Unknown tool: {name}"))
            } else {
                match config.replies.get(&name) {
                    Some(CallReply::Text(text)) => {
                        rpc(json!({ "content": [{ "type": "text", "text": text }] }))
                    }
                    Some(CallReply::IsError(text)) => rpc(
                        json!({ "content": [{ "type": "text", "text": text }], "isError": true }),
                    ),
                    Some(CallReply::RpcError(code, text)) => rpc_error(*code, text),
                    None => rpc(json!({ "content": [{ "type": "text", "text": "{}" }] })),
                }
            }
        }
        _ => rpc_error(-32601, "Method not found."),
    };
    respond(&mut stream, 200, &reply);
}

/// Tokens in one file per connection id (tests only: a bridge started by a real engine is another process, so a map in memory
/// would not reach it). The app never uses this; it keeps tokens in the computer's password store.
pub struct FileTokenStore {
    pub dir: std::path::PathBuf,
}

impl FileTokenStore {
    fn path(&self, id: &str) -> Result<std::path::PathBuf, crate::CompanyProblem> {
        crate::valid_id(id)
            .then(|| self.dir.join(id))
            .ok_or_else(crate::store_problem)
    }
}

impl crate::TokenStore for FileTokenStore {
    fn get(&self, id: &str) -> Result<Option<crate::Secret>, crate::CompanyProblem> {
        Ok(std::fs::read_to_string(self.path(id)?)
            .ok()
            .map(crate::Secret::new))
    }

    fn set(&self, id: &str, token: &crate::Secret) -> Result<(), crate::CompanyProblem> {
        std::fs::create_dir_all(&self.dir).map_err(|_| crate::store_problem())?;
        std::fs::write(self.path(id)?, token.expose()).map_err(|_| crate::store_problem())
    }

    fn delete(&self, id: &str) -> Result<(), crate::CompanyProblem> {
        let _ = std::fs::remove_file(self.path(id)?);
        Ok(())
    }
}
