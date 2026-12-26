use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde_json::Value;

use crate::secret::Secret;

pub const CODE_PREFIX: &str = "lipi1.";
/// A long-lived connection token (what Company checks on every call).
pub const TOKEN_PREFIX: &str = "lios_pi_";
/// A one-time code: valid for a few days and for one redemption only; exchanged at first connect for a token.
pub const ONE_TIME_PREFIX: &str = "lios_pic_";

/// Why a pasted connection code was refused: one plain sentence, safe to show. Never contains the code or the token.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("{0}")]
pub struct CodeError(pub String);

fn refuse(text: &str) -> CodeError {
    CodeError(text.to_string())
}

/// The connection code an admin hands a person: this Company's address and a token, as one string.
#[derive(Clone)]
pub struct ConnectionCode {
    address: String,
    token: Secret,
    company_name: String,
}

impl ConnectionCode {
    /// `lipi1.` + base64url of `{"v":1,"u":"<address>","t":"lios_pi_…","n":"<name>"}`.
    pub fn parse(input: &str) -> Result<Self, CodeError> {
        let trimmed = input.trim();
        let body = trimmed.strip_prefix(CODE_PREFIX).ok_or_else(|| {
            refuse("That is not a LiOS-Surf connection code. Ask your admin to make a new one.")
        })?;
        let bytes = URL_SAFE_NO_PAD
            .decode(body)
            .map_err(|_| refuse("This connection code looks damaged (it may have been cut short when copied). Copy the whole code again, or ask your admin for a new one."))?;
        let json: Value = serde_json::from_slice(&bytes).map_err(|_| refuse("This connection code looks damaged. Copy the whole code again, or ask your admin for a new one."))?;
        let object = json.as_object().ok_or_else(|| refuse("This connection code looks damaged. Copy the whole code again, or ask your admin for a new one."))?;
        match object.get("v").and_then(Value::as_u64) {
            Some(1) => {}
            Some(_) => {
                return Err(refuse(
                    "This connection code is from a newer version of LiOS-Surf than this one. Update LiOS-Surf, then try again.",
                ));
            }
            None => {
                return Err(refuse(
                    "This connection code looks damaged. Copy the whole code again, or ask your admin for a new one.",
                ));
            }
        }
        let text = |key: &str| object.get(key).and_then(Value::as_str);
        let (Some(address), Some(token), Some(name)) = (text("u"), text("t"), text("n")) else {
            return Err(refuse(
                "This connection code is incomplete. Ask your admin for a new one.",
            ));
        };
        let prefix = if token.starts_with(ONE_TIME_PREFIX) {
            ONE_TIME_PREFIX
        } else {
            TOKEN_PREFIX
        };
        if !token.starts_with(prefix)
            || token.len() < prefix.len() + 16
            || token.chars().any(|c| c.is_whitespace() || c.is_control())
        {
            return Err(refuse(
                "This connection code is not valid. Ask your admin for a new one.",
            ));
        }
        let address = normalise_address(address)?;
        Ok(ConnectionCode {
            address,
            token: Secret::new(token),
            company_name: name.trim().chars().take(120).collect(),
        })
    }

    /// The Company's address, `https://host[:port]` (or `http://` for this computer only), without a trailing slash.
    pub fn address(&self) -> &str {
        &self.address
    }

    /// The MCP endpoint of this Company.
    pub fn endpoint(&self) -> String {
        format!("{}/api/mcp", self.address)
    }

    /// True when the code carries a one-time code that must be redeemed (`redeem`) for the connection's real token.
    pub fn needs_redeem(&self) -> bool {
        self.token.expose().starts_with(ONE_TIME_PREFIX)
    }

    /// The secret in the code: the token itself, or the one-time code to redeem.
    pub fn token(&self) -> &Secret {
        &self.token
    }

    pub fn company_name(&self) -> &str {
        &self.company_name
    }
}

impl std::fmt::Debug for ConnectionCode {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ConnectionCode")
            .field("address", &self.address)
            .field("company_name", &self.company_name)
            .field("token", &self.token)
            .finish()
    }
}

impl std::fmt::Display for ConnectionCode {
    /// What a confirmation sentence may say: the Company's name and address; never the token.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{} ({})", self.company_name, self.address)
    }
}

fn is_loopback_host(host: &str) -> bool {
    matches!(host, "127.0.0.1" | "localhost" | "[::1]")
}

/// `https://host[:port]`; `http://` only for this computer. No user info, path, query or fragment.
fn normalise_address(raw: &str) -> Result<String, CodeError> {
    let bad = || {
        refuse("The address in this connection code is not valid. Ask your admin for a new code.")
    };
    let raw = raw.trim();
    let (scheme, rest) = raw.split_once("://").ok_or_else(bad)?;
    let scheme = scheme.to_ascii_lowercase();
    if scheme != "https" && scheme != "http" {
        return Err(bad());
    }
    let authority = rest.trim_end_matches('/');
    if authority.is_empty()
        || authority.contains(['/', '?', '#', '@', '\\', ' '])
        || authority.chars().any(|c| c.is_control())
    {
        return Err(bad());
    }
    let host = if let Some(end) = authority.strip_prefix('[').and_then(|r| r.find(']')) {
        &authority[..end + 2]
    } else {
        authority.rsplit_once(':').map_or(authority, |(h, _)| h)
    };
    let host_lower = host.to_ascii_lowercase();
    let port = authority.get(host.len()..).unwrap_or("");
    if !(port.is_empty()
        || (port.starts_with(':')
            && port.len() > 1
            && port[1..].chars().all(|c| c.is_ascii_digit())
            && port[1..]
                .parse::<u32>()
                .is_ok_and(|p| (1..=65535).contains(&p))))
    {
        return Err(bad());
    }
    if host_lower.is_empty() || host_lower == "[]" {
        return Err(bad());
    }
    if scheme == "http" && !is_loopback_host(&host_lower) {
        return Err(refuse(
            "This connection code points to an address that is not secure (it does not start with https). LiOS-Surf only connects to a Company over a secure address. Ask your admin.",
        ));
    }
    Ok(format!("{scheme}://{host_lower}{port}"))
}
