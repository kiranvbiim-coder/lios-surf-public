use std::fmt;

/// What went wrong, as a kind the host can branch on (retry, reconnect screen, quiet note).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProblemKind {
    /// Company is not set to accept LiOS-Surf from other computers.
    RemoteAccessOff,
    NotSecure,
    NetworkNotAllowed,
    BrowserRefused,
    /// Switched off, expired or a wrong code (Company answers all three the same on purpose).
    ConnectionEnded,
    /// A one-time connection code that was already used or has run out.
    CodeUsed,
    /// Company has no LiOS-Surf connection kind, or lacks the tool asked for.
    OlderCompany,
    /// Company's tools no longer behave as this LiOS-Surf was built to expect (a read became a change, a read tool is gone, or its
    /// markings are missing): connecting is refused rather than guessed.
    VersionMismatch,
    Unreachable,
    Unavailable,
    RateLimited,
    ReadOnlyConnection,
    ToolUnavailable,
    /// A change that Company says a person must approve in Company: not a failure.
    WaitingForApproval,
    HumanOnly,
    TooLarge,
    BadInput,
    Other,
}

/// A failure in words a person can read, with what to do next. It never carries a status code, a response body, a header or
/// a token: everything here is one of this crate's own sentences.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CompanyProblem {
    pub kind: ProblemKind,
    pub text: String,
    pub next_step: String,
    /// For `WaitingForApproval`: the change number Company gave, to read its state later.
    pub change_id: Option<u64>,
}

impl CompanyProblem {
    pub fn new(kind: ProblemKind, text: &str, next_step: &str) -> Self {
        CompanyProblem {
            kind,
            text: text.to_string(),
            next_step: next_step.to_string(),
            change_id: None,
        }
    }

    /// Whether the call was parked, not refused: show it as progress, not as an error.
    pub fn is_waiting(&self) -> bool {
        self.kind == ProblemKind::WaitingForApproval
    }

    /// Something only a person can do, in Company itself (an access grant, an approval, anything outside Pi's reach).
    pub fn human_only(what: &str) -> Self {
        // The words come from the caller; a token-shaped word is dropped so a secret can never ride along.
        let what: String = what
            .split_whitespace()
            .filter(|w| !w.contains("lios_pi"))
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .filter(|c| !c.is_control())
            .take(120)
            .collect();
        CompanyProblem::new(
            ProblemKind::HumanOnly,
            &format!(
                "Only a person can do this, in Company itself: {}.",
                what.trim_end_matches('.')
            ),
            "I have left it for you.",
        )
    }

    pub fn too_large() -> Self {
        CompanyProblem::new(
            ProblemKind::TooLarge,
            "That answer from Company is too large to read in one go.",
            "Ask for a narrower list, for example one client or one month.",
        )
    }

    pub fn unreachable() -> Self {
        CompanyProblem::new(
            ProblemKind::Unreachable,
            "I can't reach your Company right now.",
            "Check your internet connection, then try again.",
        )
    }

    pub fn version_mismatch() -> Self {
        CompanyProblem::new(
            ProblemKind::VersionMismatch,
            "This Company works differently from what this version of LiOS-Surf was built for, so I have not connected to it.",
            "Update LiOS-Surf, or ask your admin which Company version to use.",
        )
    }

    /// A tool LiOS-Surf never gives the AI, asked for anyway.
    pub fn not_offered() -> Self {
        CompanyProblem::new(
            ProblemKind::BadInput,
            "LiOS-Surf does not let the AI do that in your company.",
            "",
        )
    }

    pub fn older_company() -> Self {
        CompanyProblem::new(
            ProblemKind::OlderCompany,
            "This Company is on an older version that cannot work with LiOS-Surf yet.",
            "Ask your admin to update it.",
        )
    }
}

impl fmt::Display for CompanyProblem {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.next_step.is_empty() {
            f.write_str(&self.text)
        } else {
            write!(f, "{} {}", self.text, self.next_step)
        }
    }
}

impl std::error::Error for CompanyProblem {}

/// What can go wrong before any answer arrives.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum TransportError {
    #[error("timed out")]
    Timeout,
    #[error("could not connect")]
    Unreachable,
    #[error("the answer was larger than the limit")]
    TooLarge,
}

impl From<TransportError> for CompanyProblem {
    fn from(error: TransportError) -> Self {
        match error {
            TransportError::Timeout | TransportError::Unreachable => CompanyProblem::unreachable(),
            TransportError::TooLarge => CompanyProblem::too_large(),
        }
    }
}

fn has(body: &str, needle: &str) -> bool {
    body.to_ascii_lowercase().contains(needle)
}

/// Turns an HTTP answer that is not a success into a person-facing problem. `body` is only read for Company's own sentences
/// (to tell the 403 cases apart); it is never repeated.
pub fn map_error(status: u16, body: &str) -> CompanyProblem {
    match status {
        401 if has(body, "outside app") => CompanyProblem::older_company(),
        401 => CompanyProblem::new(
            ProblemKind::ConnectionEnded,
            "Your admin switched off or ended this connection.",
            "Ask them for a new connection code.",
        ),
        403 if has(body, "outside apps on this computer only") => CompanyProblem::older_company(),
        403 if has(body, "own computer") => CompanyProblem::new(
            ProblemKind::RemoteAccessOff,
            "This Company only accepts connections from its own computer.",
            "Ask your admin to enable remote access.",
        ),
        403 if has(body, "secure (https)") => CompanyProblem::new(
            ProblemKind::NotSecure,
            "This Company only accepts connections over a secure address, and this one is not.",
            "Ask your admin for a new connection code.",
        ),
        403 if has(body, "network address") => CompanyProblem::new(
            ProblemKind::NetworkNotAllowed,
            "This connection is not allowed from where you are right now.",
            "Ask your admin to allow this network.",
        ),
        403 if has(body, "web page") => CompanyProblem::new(
            ProblemKind::BrowserRefused,
            "Company refused a request that came from a web page.",
            "Use LiOS-Surf itself, not a browser.",
        ),
        403 => CompanyProblem::new(
            ProblemKind::Other,
            "Company did not allow that.",
            "Ask your admin.",
        ),
        404 | 405 | 410 | 501 => CompanyProblem::older_company(),
        408 | 502 | 503 | 504 => CompanyProblem::unreachable(),
        413 => CompanyProblem::too_large(),
        429 => rate_limited(),
        500..=599 => CompanyProblem::new(
            ProblemKind::Unavailable,
            "Company had a problem and could not answer.",
            "Try again in a minute.",
        ),
        _ => CompanyProblem::new(
            ProblemKind::Other,
            "Company gave an answer I could not use.",
            "Try again, or ask your admin.",
        ),
    }
}

fn rate_limited() -> CompanyProblem {
    CompanyProblem::new(
        ProblemKind::RateLimited,
        "Company is limiting how fast this connection can work.",
        "Wait a minute and I'll carry on.",
    )
}

/// A JSON-RPC error from Company (`error.code`, `error.message`).
pub fn map_rpc_error(code: i64, message: &str) -> CompanyProblem {
    match code {
        -32601 => CompanyProblem::older_company(),
        -32602 if has(message, "unknown tool") => CompanyProblem::new(
            ProblemKind::ToolUnavailable,
            "This Company does not offer that to this connection.",
            "It may need an update, or your admin may not have allowed it.",
        ),
        -32602 | -32600 | -32700 => CompanyProblem::new(
            ProblemKind::BadInput,
            "Company could not understand that request.",
            "Try rephrasing it.",
        ),
        _ => CompanyProblem::new(
            ProblemKind::Other,
            "Company could not finish that.",
            "Try again in a minute.",
        ),
    }
}

/// A tool result Company marked as an error (`isError`), judged from its own sentences. Company writes these for the AI, so
/// they are never shown as they are.
pub fn map_tool_error(text: &str) -> CompanyProblem {
    if has(text, "limiting this connection") {
        rate_limited()
    } else if has(text, "can only read") {
        CompanyProblem::new(
            ProblemKind::ReadOnlyConnection,
            "This connection can only read, so I can't change anything in Company.",
            "Ask your admin for a connection that can read and change records.",
        )
    } else if has(text, "is not available to this connection")
        || has(text, "not offered to this connection")
    {
        CompanyProblem::new(
            ProblemKind::ToolUnavailable,
            "This Company does not offer that to this connection.",
            "It may need an update, or your admin may not have allowed it.",
        )
    } else if has(text, "not available to this account") || has(text, "cannot run it") {
        CompanyProblem::new(
            ProblemKind::ToolUnavailable,
            "Your account in Company is not allowed to do that.",
            "Ask your admin if you need it.",
        )
    } else if has(text, "is not valid") || has(text, "details are missing") {
        CompanyProblem::new(
            ProblemKind::BadInput,
            "Company needs more detail to do that.",
            "Say which record you mean, for example the client's exact name.",
        )
    } else if has(text, "stopped before it finished") {
        CompanyProblem::unreachable()
    } else {
        CompanyProblem::new(
            ProblemKind::Other,
            "Company could not do that.",
            "Check the record and try again, or ask your admin.",
        )
    }
}

/// Company's parked-change answer: `Waiting for <person>'s approval in Company: <summary> … change number N …`.
pub fn waiting_for_approval(text: &str) -> Option<CompanyProblem> {
    if !text.starts_with("Waiting for ") || !text.contains("approval in Company") {
        return None;
    }
    let change_id = text
        .split("change number ")
        .nth(1)
        .and_then(|rest| rest.split(|c: char| !c.is_ascii_digit()).next())
        .and_then(|n| n.parse().ok());
    let mut problem = CompanyProblem::new(
        ProblemKind::WaitingForApproval,
        "Sent for approval in Company.",
        "It runs once the person approves it there; nothing has changed yet.",
    );
    problem.change_id = change_id;
    Some(problem)
}
