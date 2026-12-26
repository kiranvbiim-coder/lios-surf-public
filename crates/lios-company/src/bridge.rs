//! The bridge: a small MCP server over standard input and output that forwards to one connected Company over HTTPS. The engine
//! starts it as the Company Suite's one server (`<app> company-bridge <id> <registry>`). The token is read from the token store
//! inside this process, goes only into the HTTPS request's Authorization header, and is never written anywhere: not to the
//! engine, not to a file, not to the screen. Everything Company says that is a refusal reaches the model as a sentence.

use std::io::{self, BufRead, Write};
use std::path::Path;

use serde_json::{Value, json};

use crate::client::{CompanyClient, Transport, UreqTransport};
use crate::connect::load;
use crate::module::valid_id;
use crate::problem::{CompanyProblem, ProblemKind};
use crate::secret::Secret;
use crate::store::TokenStore;

fn error(id: Value, problem: &CompanyProblem) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32000, "message": problem.to_string() } })
}

/// What the bridge does with one message from the engine. `None` means nothing is sent back (a notice).
pub fn handle<T: Transport>(client: &mut CompanyClient<T>, message: &Value) -> Option<Value> {
    let method = message.get("method").and_then(Value::as_str)?;
    let Some(id) = message.get("id").cloned() else {
        let _ = client.forward(message); // ignored: a notice has no answer; what is wrong shows on the next call
        return None;
    };
    match method {
        "ping" => Some(json!({ "jsonrpc": "2.0", "id": id, "result": {} })),
        "tools/call" => {
            let params = message.get("params");
            let name = params
                .and_then(|p| p.get("name"))
                .and_then(Value::as_str)
                .unwrap_or_default();
            let arguments = params
                .and_then(|p| p.get("arguments"))
                .cloned()
                .unwrap_or_else(|| json!({}));
            if crate::module::withheld(name) {
                return Some(error(id, &CompanyProblem::not_offered()));
            }
            Some(
                json!({ "jsonrpc": "2.0", "id": id, "result": client.call_as_result(name, arguments) }),
            )
        }
        _ => Some(match client.forward(message) {
            Ok(Some(mut reply)) => {
                // Company's own error sentences are already plain, but a status line or odd shape never goes through raw.
                if let Some(text) = reply
                    .pointer("/error/message")
                    .and_then(Value::as_str)
                    .map(str::to_string)
                {
                    let code = reply
                        .pointer("/error/code")
                        .and_then(Value::as_i64)
                        .unwrap_or(-32000);
                    reply["error"] = json!({ "code": code, "message": crate::problem::map_rpc_error(code, &text).to_string() });
                }
                if method == "tools/list"
                    && let Some(tools) = reply
                        .pointer_mut("/result/tools")
                        .and_then(Value::as_array_mut)
                {
                    tools.retain(|t| {
                        !t.get("name")
                            .and_then(Value::as_str)
                            .is_some_and(crate::module::withheld)
                    });
                }
                reply["id"] = id;
                reply
            }
            Ok(None) => error(id, &CompanyProblem::older_company()),
            Err(problem) => error(id, &problem),
        }),
    }
}

/// A bridge that cannot start (no such connection, no token): every request answers with the one sentence why.
pub fn refuse_all(problem: &CompanyProblem, message: &Value) -> Option<Value> {
    let id = message.get("id").cloned()?;
    if message.get("method").and_then(Value::as_str) == Some("ping") {
        return Some(json!({ "jsonrpc": "2.0", "id": id, "result": {} }));
    }
    Some(error(id, problem))
}

/// One message per line in, one per line out, until the engine closes the input.
pub fn serve<R: BufRead, W: Write>(
    input: R,
    mut output: W,
    mut handler: impl FnMut(&Value) -> Option<Value>,
) -> io::Result<()> {
    for line in input.lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let Ok(message) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if let Some(reply) = handler(&message) {
            writeln!(output, "{reply}")?;
            output.flush()?;
        }
    }
    Ok(())
}

/// `company-bridge <id> <registry folder>`: runs until the engine closes standard input. Returns the exit code. Takes the token
/// from `store` for this one connection only; there is no argument, mode or output that reveals it.
pub fn run<S: TokenStore + ?Sized, T: Transport>(
    args: &[String],
    store: &S,
    transport: T,
    input: impl BufRead,
    output: impl Write,
) -> i32 {
    let [id, registry] = args else { return 2 };
    let entry = valid_id(id)
        .then(|| load(Path::new(registry), id))
        .flatten();
    let token: Option<Secret> = entry.as_ref().and_then(|_| store.get(id).ok().flatten());
    let result = match (entry, token) {
        (Some(entry), Some(token)) => {
            let mut client =
                CompanyClient::new(format!("{}/api/mcp", entry.address), token, transport);
            serve(input, output, |message| handle(&mut client, message))
        }
        (None, _) => {
            let problem = CompanyProblem::new(
                ProblemKind::BadInput,
                "This Company is no longer connected on this computer.",
                "Connect to it again with a new code from your admin.",
            );
            serve(input, output, |message| refuse_all(&problem, message))
        }
        (Some(_), None) => {
            let problem = CompanyProblem::new(
                ProblemKind::ConnectionEnded,
                "This connection is no longer signed in on this computer.",
                "Connect to your company again with a new code from your admin.",
            );
            serve(input, output, |message| refuse_all(&problem, message))
        }
    };
    if result.is_ok() { 0 } else { 1 }
}

/// The real thing, for the app binary: standard input and output, the real HTTPS transport.
pub fn run_stdio<S: TokenStore + ?Sized>(args: &[String], store: &S) -> i32 {
    run(
        args,
        store,
        UreqTransport::default(),
        io::stdin().lock(),
        io::stdout().lock(),
    )
}
