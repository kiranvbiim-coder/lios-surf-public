use serde_json::Value;

/// What a connection may do to records.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scope {
    Read,
    ReadWrite,
}

impl Scope {
    pub fn can_change(self) -> bool {
        self == Scope::ReadWrite
    }
}

/// Company's answer to `initialize` for a `lios_pi` connection (`serverInfo.version` and `_meta["lios/pi"]`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Handshake {
    pub company_version: String,
    pub connection_name: String,
    pub scope: Scope,
    pub acts_as_name: String,
    pub acts_as_role: String,
    /// RFC 3339 time the connection stops working; `None` when Company names none.
    pub expires_at: Option<String>,
    pub read_per_minute: u32,
    pub change_per_minute: u32,
    /// The tool ids this connection is offered right now (Company's dotted ids, e.g. `lios.client.read`).
    pub tool_ids: Vec<String>,
}

/// The reply did not carry the LiOS-Surf facts: the address is not a Company that has the LiOS-Surf connection kind.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("this Company does not report LiOS-Surf facts")]
pub struct NoPiHandshake;

impl Handshake {
    /// `result` is the JSON-RPC `result` object of `initialize`.
    pub fn parse(result: &Value) -> Result<Self, NoPiHandshake> {
        let meta = result
            .pointer("/_meta/lios~1pi")
            .and_then(Value::as_object)
            .ok_or(NoPiHandshake)?;
        let text = |key: &str| meta.get(key).and_then(Value::as_str);
        if text("kind") != Some("lios_pi") {
            return Err(NoPiHandshake);
        }
        let scope = match text("scope") {
            Some("read") => Scope::Read,
            Some("read_write") => Scope::ReadWrite,
            _ => return Err(NoPiHandshake),
        };
        let company_version = result
            .pointer("/serverInfo/version")
            .and_then(Value::as_str)
            .or_else(|| text("companyVersion"))
            .ok_or(NoPiHandshake)?
            .to_string();
        let acts_as = meta.get("actsAs");
        let number = |path: &str, default: u32| {
            meta.get("rateLimits")
                .and_then(|l| l.get(path))
                .and_then(Value::as_u64)
                .map_or(default, |n| n.min(u32::MAX as u64) as u32)
        };
        let tool_ids = meta
            .get("toolIds")
            .and_then(Value::as_array)
            .map(|list| {
                list.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default();
        Ok(Handshake {
            company_version,
            connection_name: text("connection").unwrap_or("").to_string(),
            scope,
            acts_as_name: acts_as
                .and_then(|a| a.get("name"))
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            acts_as_role: acts_as
                .and_then(|a| a.get("role"))
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            expires_at: text("expiresAt").map(str::to_string),
            read_per_minute: number("readPerMinute", 120),
            change_per_minute: number("changePerMinute", 30),
            tool_ids,
        })
    }
}
