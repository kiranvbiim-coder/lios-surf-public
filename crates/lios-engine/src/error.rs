use std::path::PathBuf;

/// Every way starting, driving or stopping the engine can fail. Messages are safe to show: they never include
/// prompts, model output or credentials.
#[derive(Debug, thiserror::Error)]
pub enum EngineError {
    #[error("engine pin is unusable: {0}")]
    Pin(String),
    #[error("engine executable {path} does not match the pinned release: {detail}")]
    Verification { path: PathBuf, detail: String },
    #[error("cannot prepare the engine profile: {0}")]
    Profile(std::io::Error),
    #[error("cannot launch the engine: {0}")]
    Spawn(std::io::Error),
    #[error("engine startup failed: {source}{}", stderr_note(.stderr_tail))]
    Startup {
        source: omp_rpc::Error,
        stderr_tail: String,
    },
    #[error("engine negotiated protocol v{negotiated}, but LiOS-Surf requires v2")]
    ProtocolVersion { negotiated: u32 },
    #[error("{}", command_text(.0))]
    Command(omp_rpc::Error),
    #[error("engine refused the session: {0}")]
    SessionRefused(String),
    #[error("setting not changed: {0}")]
    Setting(String),
    /// Refused by the host in plain words (shown to the person as written).
    #[error("{0}")]
    Refused(String),
    #[error("engine is shutting down")]
    ShuttingDown,
}

impl EngineError {
    /// The engine had not said that it is ready when its time was over: a slow or busy computer. It says nothing about the model.
    pub fn started_too_slowly(&self) -> bool {
        matches!(self, Self::Startup { source: omp_rpc::Error::Timeout { .. }, .. })
    }

    /// The engine was there and ended or refused by itself, as it does with a model it cannot use. Never a file, a check or the time.
    pub fn may_be_the_model(&self) -> bool {
        matches!(self, Self::Startup { source: omp_rpc::Error::Closed | omp_rpc::Error::Command { .. } | omp_rpc::Error::Protocol(_), .. })
            // It ended just when the first question was written to it.
            || matches!(self, Self::Startup { source: omp_rpc::Error::Io(e), .. } if e.kind() == std::io::ErrorKind::BrokenPipe)
    }
}

/// Said when the engine ran a command but its answer was not in the form this app expects.
pub const UNEXPECTED_ANSWER: &str = "The engine answered in a form this app did not expect.";
/// Separates the plain sentence from the raw detail; the window shows the detail only in Developer mode.
pub const DETAIL_MARK: char = '\u{1e}';

/// What a failed command says. An answer that cannot be read is a plain sentence with the raw detail behind [`DETAIL_MARK`];
/// every other failure keeps its own words.
pub fn command_text(error: &omp_rpc::Error) -> String {
    match error {
        omp_rpc::Error::Json(raw) => format!("{UNEXPECTED_ANSWER}{DETAIL_MARK}json: {raw}"),
        // The program is gone: the window says that the chat is safe and how to go on; here only what became of this one thing.
        omp_rpc::Error::Closed => "The AI's program ended before this was finished.".to_owned(),
        other => format!("engine command failed: {other}"),
    }
}

fn stderr_note(tail: &str) -> String {
    if tail.trim().is_empty() {
        String::new()
    } else {
        format!(" (engine stderr: {})", tail.trim())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_unreadable_answer_is_a_plain_sentence_with_the_raw_detail_behind_the_mark() {
        let raw = serde_json::from_str::<u8>("\"off\"").unwrap_err();
        let text = EngineError::Command(omp_rpc::Error::Json(raw)).to_string();
        let (plain, detail) = text.split_once(DETAIL_MARK).expect("detail is kept behind the mark");
        assert_eq!(plain, UNEXPECTED_ANSWER);
        assert!(detail.starts_with("json: "));
        assert!(!plain.contains("json") && !plain.contains("variant"));
    }

    #[test]
    fn a_slow_start_is_not_taken_for_a_model_that_does_not_work() {
        let startup = |source| EngineError::Startup { source, stderr_tail: String::new() };
        let slow = startup(omp_rpc::Error::Timeout { command: "ready".into() });
        assert!(slow.started_too_slowly() && !slow.may_be_the_model());
        let ended = startup(omp_rpc::Error::Closed);
        assert!(!ended.started_too_slowly() && ended.may_be_the_model());
        assert!(!EngineError::Spawn(std::io::Error::other("no")).may_be_the_model());
        assert!(!startup(omp_rpc::Error::Io(std::io::Error::other("full"))).may_be_the_model());
    }

    #[test]
    fn other_command_failures_keep_their_words() {
        let text = EngineError::Command(omp_rpc::Error::Protocol("no such model".into())).to_string();
        assert!(text.starts_with("engine command failed: "), "{text}");
        assert!(!text.contains(DETAIL_MARK));
        let ended = EngineError::Command(omp_rpc::Error::Closed).to_string();
        assert!(ended.starts_with("The AI's program ended") && !ended.contains("server") && !ended.contains("command failed"), "{ended}");
    }
}
