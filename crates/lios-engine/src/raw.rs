//! Runs any protocol command by name, so every command of the engine is reachable from the app. Commands the host
//! owns (handshake, prompting, dialogs, sign-in) are not here.

use omp_rpc::*;
use serde::{Serialize, de::DeserializeOwned};
use serde_json::Value;

fn go<C>(client: &Client, params: Value) -> Result<Value, Error>
where
    C: Command + DeserializeOwned,
    C::Output: Serialize,
{
    run_command::<C>(client, params, None)
}

/// For a command that can run for as long as the work takes (a shell command, a summary of a long chat): the engine decides when it ends,
/// the host does not give up on it after the 30 seconds every other command gets.
fn go_long<C>(client: &Client, params: Value) -> Result<Value, Error>
where
    C: Command + DeserializeOwned,
    C::Output: Serialize,
{
    run_command::<C>(client, params, Some(crate::engine::LONG_COMMAND_TIMEOUT))
}

fn run_command<C>(client: &Client, params: Value, within: Option<std::time::Duration>) -> Result<Value, Error>
where
    C: Command + DeserializeOwned,
    C::Output: Serialize,
{
    // Not the engine's answer: the command was never sent.
    let command: C = serde_json::from_value(params).map_err(|e| Error::InvalidArgument(format!("{}: parameters not understood: {e}", C::NAME)))?;
    let output = match within {
        Some(timeout) => client.call_within(&command, timeout)?,
        None => client.call(&command)?,
    };
    serde_json::to_value(output).map_err(Error::Json)
}

/// Names of the commands [`run`] accepts.
pub const NAMES: &[&str] = &[
    "remove_queued_message",
    "promote_queued_message",
    "abort_and_restore_queue",
    "abort_and_deliver_queue",
    "resume",
    "new_session",
    "clear_context",
    "get_state",
    "set_fast_mode",
    "set_slow_mode",
    "goal",
    "get_available_commands",
    "get_entries",
    "get_tree",
    "set_todos",
    "set_subagent_subscription",
    "get_subagents",
    "get_subagent_messages",
    "cancel_subagent",
    "steer_subagent",
    "live_start",
    "live_connect",
    "live_stop",
    "live_mute",
    "dictation_start",
    "dictation_stop",
    "set_model",
    "cycle_model",
    "get_available_models",
    "get_model_picker",
    "set_thinking_level",
    "cycle_thinking_level",
    "get_available_thinking_levels",
    "set_steering_mode",
    "set_follow_up_mode",
    "set_interrupt_mode",
    "compact",
    "set_auto_compaction",
    "set_cache_warming",
    "set_auto_retry",
    "abort_retry",
    "bash",
    "abort_bash",
    "get_session_stats",
    "switch_session",
    "branch",
    "fork",
    "navigate_tree",
    "abort_branch_summary",
    "set_label",
    "get_branch_messages",
    "get_last_assistant_text",
    "set_session_name",
    "handoff",
    "get_messages",
    "get_messages_page",
    "get_login_providers",
    "get_logout_accounts",
    "logout",
    "predict_word",
    "predict_word_feedback",
    "btw",
    "btw_cancel",
    "get_btw_history",
];

pub fn run(client: &Client, name: &str, params: Value) -> Result<Value, Error> {
    heeded(name, dispatch(client, name, params))
}

/// One of the stops, with the time a stop may take; any other command as [`run`] does it.
pub(crate) fn run_within(client: &Client, name: &str, params: Value, within: std::time::Duration) -> Result<Value, Error> {
    let within = Some(within);
    let answer = match name {
        "abort_and_restore_queue" => run_command::<AbortAndRestoreQueueCommand>(client, params, within),
        "abort_and_deliver_queue" => run_command::<AbortAndDeliverQueueCommand>(client, params, within),
        "abort_retry" => run_command::<AbortRetryCommand>(client, params, within),
        "abort_bash" => run_command::<AbortBashCommand>(client, params, within),
        "abort_branch_summary" => run_command::<AbortBranchSummaryCommand>(client, params, within),
        _ => dispatch(client, name, params),
    };
    heeded(name, answer)
}

fn heeded(name: &str, answer: Result<Value, Error>) -> Result<Value, Error> {
    match answer {
        // The engine ran it and said yes; only its answer is in a shape the pinned types cannot read, and nobody uses that answer.
        Err(Error::Json(_)) if answer_is_not_needed(name) => Ok(Value::Null),
        other => other,
    }
}

/// Commands that change something and whose answer the app never reads: a reply it cannot decode is not a failure.
pub fn answer_is_not_needed(name: &str) -> bool {
    ["set_", "cycle_", "abort_", "cancel_", "steer_", "live_", "dictation_", "promote_", "remove_"].iter().any(|p| name.starts_with(p))
}

fn dispatch(client: &Client, name: &str, params: Value) -> Result<Value, Error> {
    match name {
        "remove_queued_message" => go::<RemoveQueuedMessageCommand>(client, params),
        "promote_queued_message" => go::<PromoteQueuedMessageCommand>(client, params),
        "abort_and_restore_queue" => go::<AbortAndRestoreQueueCommand>(client, params),
        "abort_and_deliver_queue" => go::<AbortAndDeliverQueueCommand>(client, params),
        "resume" => go::<ResumeCommand>(client, params),
        "new_session" => go::<NewSessionCommand>(client, params),
        "clear_context" => go::<ClearContextCommand>(client, params),
        "get_state" => go::<GetStateCommand>(client, params),
        "set_fast_mode" => go::<SetFastModeCommand>(client, params),
        "set_slow_mode" => go::<SetSlowModeCommand>(client, params),
        "goal" => go::<GoalCommand>(client, params),
        "get_available_commands" => go::<GetAvailableCommandsCommand>(client, params),
        "get_entries" => go::<GetEntriesCommand>(client, params),
        "get_tree" => go::<GetTreeCommand>(client, params),
        "set_todos" => go::<SetTodosCommand>(client, params),
        "set_subagent_subscription" => go::<SetSubagentSubscriptionCommand>(client, params),
        "get_subagents" => go::<GetSubagentsCommand>(client, params),
        "get_subagent_messages" => go::<GetSubagentMessagesCommand>(client, params),
        "cancel_subagent" => go::<CancelSubagentCommand>(client, params),
        "steer_subagent" => go::<SteerSubagentCommand>(client, params),
        "live_start" => go::<LiveStartCommand>(client, params),
        "live_connect" => go::<LiveConnectCommand>(client, params),
        "live_stop" => go::<LiveStopCommand>(client, params),
        "live_mute" => go::<LiveMuteCommand>(client, params),
        "dictation_start" => go::<DictationStartCommand>(client, params),
        "dictation_stop" => go::<DictationStopCommand>(client, params),
        "set_model" => go::<SetModelCommand>(client, params),
        "cycle_model" => go::<CycleModelCommand>(client, params),
        "get_available_models" => go::<GetAvailableModelsCommand>(client, params),
        "get_model_picker" => go::<GetModelPickerCommand>(client, params),
        "set_thinking_level" => go::<SetThinkingLevelCommand>(client, params),
        "cycle_thinking_level" => go::<CycleThinkingLevelCommand>(client, params),
        "get_available_thinking_levels" => go::<GetAvailableThinkingLevelsCommand>(client, params),
        "set_steering_mode" => go::<SetSteeringModeCommand>(client, params),
        "set_follow_up_mode" => go::<SetFollowUpModeCommand>(client, params),
        "set_interrupt_mode" => go::<SetInterruptModeCommand>(client, params),
        "compact" => go_long::<CompactCommand>(client, params),
        "set_auto_compaction" => go::<SetAutoCompactionCommand>(client, params),
        "set_cache_warming" => go::<SetCacheWarmingCommand>(client, params),
        "set_auto_retry" => go::<SetAutoRetryCommand>(client, params),
        "abort_retry" => go::<AbortRetryCommand>(client, params),
        "bash" => go_long::<BashCommand>(client, params),
        "abort_bash" => go::<AbortBashCommand>(client, params),
        "get_session_stats" => go::<GetSessionStatsCommand>(client, params),
        "switch_session" => go::<SwitchSessionCommand>(client, params),
        "branch" => go::<BranchCommand>(client, params),
        "fork" => go::<ForkCommand>(client, params),
        "navigate_tree" => go::<NavigateTreeCommand>(client, params),
        "abort_branch_summary" => go::<AbortBranchSummaryCommand>(client, params),
        "set_label" => go::<SetLabelCommand>(client, params),
        "get_branch_messages" => go::<GetBranchMessagesCommand>(client, params),
        "get_last_assistant_text" => go::<GetLastAssistantTextCommand>(client, params),
        "set_session_name" => go::<SetSessionNameCommand>(client, params),
        "handoff" => go_long::<HandoffCommand>(client, params),
        "get_messages" => go::<GetMessagesCommand>(client, params),
        "get_messages_page" => go::<GetMessagesPageCommand>(client, params),
        "get_login_providers" => go::<GetLoginProvidersCommand>(client, params),
        "get_logout_accounts" => go::<GetLogoutAccountsCommand>(client, params),
        "logout" => go::<LogoutCommand>(client, params),
        "predict_word" => go::<PredictWordCommand>(client, params),
        "predict_word_feedback" => go::<PredictWordFeedbackCommand>(client, params),
        "btw" => go::<BtwCommand>(client, params),
        "btw_cancel" => go::<BtwCancelCommand>(client, params),
        "get_btw_history" => go::<GetBtwHistoryCommand>(client, params),
        other => Err(Error::InvalidArgument(format!(
            "{other} is not a command the app can run"
        ))),
    }
}

/// The longest start of a message a list of entries shows.
const ENTRY_TEXT: usize = 2_000;

/// Commands whose answer reaches the window letter for letter, each with why. Every other answer is masked ([`for_window`]).
pub const EXACT: &[(&str, &str)] = &[
    ("branch", "the person's own message, back into the message box to be edited"),
    ("navigate_tree", "the person's own message, back into the message box to be edited"),
    ("abort_and_restore_queue", "the person's waiting messages, back into the message box"),
    ("dictation_stop", "what the person said, into the message box"),
    ("predict_word", "the rest of the word the person is typing"),
    ("get_login_providers", "names a sign-in uses exactly; no key is in it"),
    ("get_logout_accounts", "names a sign-out uses exactly; no key is in it"),
    ("get_available_models", "model names are used exactly; no key is in it"),
    ("get_model_picker", "model names are used exactly; no key is in it"),
    ("set_model", "the model's name is used exactly"),
    ("cycle_model", "the model's name is used exactly"),
];

/// An answer as the window may have it: masked like the chat itself, whatever the command, unless [`EXACT`] says why not. What a person's own
/// command (`!env`) printed is output like any other: they typed the command, not what came back.
pub fn for_window(name: &str, answer: Value, ctx: &crate::display_path::MaskContext) -> Value {
    match name {
        "get_entries" => entries_for_window(&answer, ctx),
        _ if EXACT.iter().any(|(exact, _)| *exact == name) => answer,
        _ => crate::mask_value::mask_answer(&answer, ctx),
    }
}

/// The newest texts a tree shows in full (up to [`ENTRY_TEXT`]) add up to this many characters; older ones keep the start their row and the search read.
const FULL_TEXTS: usize = 1_000_000;
/// What a row and the search read of an entry's text (pin `modes/view-model/overlays/tree-entry-labels.ts`, `SEARCH_TEXT_LIMIT`).
const ROW_TEXT: usize = 200;

/// The chat's entries as the session tree and Rewind draw them: who said what and how it starts, which tool ran on what, and the engine's own bookkeeping.
/// Each field is copied by name, so one the engine adds later stays out until somebody has looked at it; a tool's output, pictures and signatures never go.
/// Every text is masked and then cut.
fn entries_for_window(answer: &Value, ctx: &crate::display_path::MaskContext) -> Value {
    // Judging every text of a long chat takes seconds on one core, so the entries are shared out. The newest go first, a few at a time, as long as they are
    // shown at length; what is left after them only starts each row and goes in one round.
    let threads = std::thread::available_parallelism().map_or(1, |n| n.get());
    let mut rest = answer.get("entries").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
    let (mut left, mut entries) = (FULL_TEXTS, Vec::with_capacity(rest.len()));
    while !rest.is_empty() {
        let (most, round) = if left > 0 { (ENTRY_TEXT, 8 * threads) } else { (ROW_TEXT, rest.len()) };
        let (older, newest) = rest.split_at(rest.len().saturating_sub(round));
        std::thread::scope(|scope| {
            let parts: Vec<_> = newest.rchunks(newest.len().div_ceil(threads)).map(|part| scope.spawn(move || {
                let left = std::cell::Cell::new(left);
                (part.iter().rev().map(|entry| entry_for_window(entry, most, &left, ctx)).collect::<Vec<_>>(), left.get())
            })).collect();
            let before = left;
            for part in parts {
                let (shown, after) = part.join().unwrap_or_else(|panic| std::panic::resume_unwind(panic));
                left = left.saturating_sub(before - after);
                entries.extend(shown);
            }
        });
        rest = older;
    }
    entries.reverse();
    serde_json::json!({ "leafId": answer.get("leafId"), "entries": entries })
}

/// The first `most` characters of `text` as [`crate::mask_value::mask_tool_text`] shows it, without judging what comes after them: the masker walks from the
/// front and gives out only what is decided, so a secret across the cut is hidden as it is in the whole.
fn masked_start(text: &str, most: usize, ctx: &crate::display_path::MaskContext) -> String {
    const PIECE: usize = 1024;
    let named = crate::mask_value::hide_named_in_text(text);
    let start = |shown: String| if shown.len() <= most { shown } else { shown.chars().take(most).collect() };
    // JSON on one long line is judged value by value, so such a text is read whole.
    if named.len() <= most + PIECE || named.lines().any(|line| line.len() > crate::mask_stream::MAX_WORD && line.trim_start().starts_with(['{', '['])) {
        return start(crate::mask_value::mask_tool_text(text, ctx));
    }
    let mut masker = crate::mask_stream::StreamMasker::new(ctx.clone());
    let (mut shown, mut chars, mut rest) = (String::new(), 0, named.as_ref());
    while chars < most && !rest.is_empty() {
        let (piece, after) = rest.split_at(rest.char_indices().map(|(at, _)| at).find(|at| *at >= PIECE).unwrap_or(rest.len()));
        let decided = masker.push(piece);
        chars += decided.chars().count();
        shown.push_str(&decided);
        rest = after;
    }
    if chars < most {
        shown.push_str(&masker.finish());
    }
    start(shown)
}

fn entry_for_window(entry: &Value, most: usize, left: &std::cell::Cell<usize>, ctx: &crate::display_path::MaskContext) -> Value {
    let cut = |text: &str, most: usize| {
        let shown = masked_start(text, most, ctx);
        left.set(left.get().saturating_sub(shown.len()));
        Value::from(shown)
    };
    // A field as it is when it can hold no text, masked and cut when it is one, and left out when it is anything else.
    let plain = |from: &Value, to: &mut serde_json::Map<String, Value>, names: &[&str], most: usize| {
        for name in names {
            match from.get(name) {
                Some(Value::String(text)) => { to.insert((*name).to_owned(), cut(text, most)); }
                Some(v @ (Value::Number(_) | Value::Bool(_) | Value::Null)) => { to.insert((*name).to_owned(), v.clone()); }
                _ => {}
            }
        }
    };
    let mut out = serde_json::Map::new();
    for name in ["id", "parentId", "type", "timestamp", "activeLeafId", "targetId"] {
        if let Some(value) = entry.get(name).filter(|v| v.is_string() || v.is_null()) {
            out.insert(name.to_owned(), value.clone());
        }
    }
    let kind = entry.get("type").and_then(Value::as_str).unwrap_or_default();
    match kind {
        "message" => {
            let Some(message) = entry.get("message") else { return Value::Object(out) };
            let role = message.get("role").and_then(Value::as_str).unwrap_or_default();
            let mut shown = serde_json::Map::new();
            shown.insert("role".to_owned(), Value::from(role));
            plain(message, &mut shown, &["stopReason", "errorMessage", "errorId", "toolName", "command", "customType", "attribution"], most);
            if let Some(id) = message.get("toolCallId").filter(|v| v.is_string()) {
                shown.insert("toolCallId".to_owned(), id.clone());
            }
            if let Some(retry) = message.get("retryRecovery").filter(|v| v.is_object()) {
                let mut kept = serde_json::Map::new();
                plain(retry, &mut kept, &["status", "note", "recovery"], ROW_TEXT);
                if let Some(by) = retry.get("supersededBy") {
                    let mut model = serde_json::Map::new();
                    plain(by, &mut model, &["provider", "model"], ROW_TEXT);
                    kept.insert("supersededBy".to_owned(), Value::Object(model));
                }
                shown.insert("retryRecovery".to_owned(), Value::Object(kept));
            }
            let content = match message.get("content") {
                Some(_) if role == "toolResult" => Value::from(""),
                Some(Value::String(text)) => cut(text, most),
                Some(Value::Array(blocks)) => blocks.iter().filter_map(|block| {
                    let mut kept = serde_json::Map::new();
                    let kind = block.get("type").and_then(Value::as_str)?;
                    kept.insert("type".to_owned(), Value::from(kind));
                    match kind {
                        "text" => { kept.insert("text".to_owned(), cut(block.get("text")?.as_str()?, most)); }
                        "toolCall" if role == "assistant" => {
                            for name in ["id", "name"] {
                                kept.insert(name.to_owned(), block.get(name).filter(|v| v.is_string())?.clone());
                            }
                            // As a whole first: what a value is may be told only by the name beside it.
                            let arguments = crate::mask_value::hide_named(block.get("arguments").unwrap_or(&Value::Null));
                            kept.insert("arguments".to_owned(), short_arguments(&arguments, ctx));
                        }
                        _ => return None,
                    }
                    Some(Value::Object(kept))
                }).collect(),
                _ => Value::from(""),
            };
            shown.insert("content".to_owned(), content);
            out.insert("message".to_owned(), Value::Object(shown));
        }
        "custom_message" => {
            plain(entry, &mut out, &["customType", "attribution", "display"], ROW_TEXT);
            let text = match entry.get("content") {
                Some(Value::String(text)) => text.clone(),
                Some(Value::Array(blocks)) => blocks.iter().filter_map(|b| b.get("text")?.as_str()).collect::<Vec<_>>().join("\n"),
                _ => String::new(),
            };
            out.insert("content".to_owned(), cut(&text, most));
            // The rows that are drawn from more than the text: an advisor's notes, a skill the person ran, a compaction while idle.
            let details = entry.get("details").unwrap_or(&Value::Null);
            let mut kept = serde_json::Map::new();
            match entry.get("customType").and_then(Value::as_str) {
                Some("advisor") => {
                    let notes = details.get("notes").and_then(Value::as_array).into_iter().flatten().map(|note| {
                        let mut one = serde_json::Map::new();
                        plain(note, &mut one, &["note", "advisor", "severity"], ROW_TEXT);
                        Value::Object(one)
                    });
                    kept.insert("notes".to_owned(), notes.collect());
                }
                Some("skill-prompt") => plain(details, &mut kept, &["name", "args", "prompt", "__queueChipText"], ROW_TEXT),
                Some("idle-compaction-marker") => plain(details, &mut kept, MARKER, ROW_TEXT),
                _ => {}
            }
            if !kept.is_empty() {
                out.insert("details".to_owned(), Value::Object(kept));
            }
        }
        _ => {
            plain(entry, &mut out, &["label", "model", "title", "mode", "summary", "tokensBefore", "method", "thinkingLevel", "preset", "purpose", "role", "provider", "customType"], most);
            if let Some(idle) = entry.get("idle").filter(|v| v.is_object()) {
                let mut kept = serde_json::Map::new();
                plain(idle, &mut kept, MARKER, ROW_TEXT);
                out.insert("idle".to_owned(), Value::Object(kept));
            }
            if let Some(tiers) = entry.get("serviceTier").and_then(Value::as_object) {
                let mut kept = serde_json::Map::new();
                plain(&entry["serviceTier"], &mut kept, &tiers.keys().map(String::as_str).collect::<Vec<_>>(), ROW_TEXT);
                out.insert("serviceTier".to_owned(), Value::Object(kept));
            }
            if let Some(rules) = entry.get("injectedRules").and_then(Value::as_array) {
                out.insert("injectedRules".to_owned(), rules.iter().filter_map(Value::as_str).map(|rule| cut(rule, ROW_TEXT)).collect());
            }
            if let Some(marker) = entry.pointer("/data/marker") {
                let mut kept = serde_json::Map::new();
                plain(marker, &mut kept, MARKER, ROW_TEXT);
                out.insert("data".to_owned(), serde_json::json!({ "marker": kept }));
            }
        }
    }
    Value::Object(out)
}

/// The fields of the engine's note about a compaction made while idle (pin `session/compaction/labels.ts`, `IdleCompactionMarkerInfo`).
const MARKER: &[&str] = &["method", "trigger", "tokensBefore", "tokensAfter", "tokensFreed", "fallbackFrom"];

/// A call's arguments as its row names it: the short values and a list of paths. A long one (a file's content) keeps its start, anything nested goes.
fn short_arguments(arguments: &Value, ctx: &crate::display_path::MaskContext) -> Value {
    let start = |text: &str| Value::from(masked_start(text, ROW_TEXT, ctx));
    let short = arguments.as_object().into_iter().flatten().filter_map(|(name, value)| {
        let kept = match value {
            Value::String(text) => start(text),
            Value::Number(_) | Value::Bool(_) => value.clone(),
            Value::Array(items) => items.iter().take(20).filter_map(Value::as_str).map(start).collect(),
            _ => return None,
        };
        Some((masked_start(name, ROW_TEXT, ctx), kept))
    });
    Value::Object(short.collect())
}

#[cfg(test)]
mod tests {
    use super::{EXACT, NAMES, answer_is_not_needed, for_window};

    #[test]
    fn the_window_gets_no_secret_with_a_list_of_messages() {
        use serde_json::json;
        let ctx = crate::display_path::MaskContext::with_home(std::path::Path::new("/work"), Some("/Users/zed_user"));
        let call = json!({"type": "toolCall", "id": "c1", "name": "x", "arguments": {"password": "plantedvalue", "path": "a.txt", "deep": {"b": 1}, "content": "word ".repeat(1000)}});
        let messages = [json!({"role": "assistant", "content": [call.clone(), {"type": "thinking", "thinking": "plantedvalue"}, {"type": "text", "text": "Saved in /Users/zed_user/a.txt", "textSignature": "plantedvalue"}], "usage": {"note": "plantedvalue"}, "stopReason": "error", "errorMessage": "token=plantedvalue refused"}),
            json!({"role": "toolResult", "toolCallId": "c1", "toolName": "x", "content": [{"type": "text", "text": "plantedvalue"}], "details": {"a": "plantedvalue"}})];
        let secret = r#"{"password": "plantedvalue"}"#;
        let entries = json!({"leafId": "g", "entries": [
            {"id": "a", "parentId": null, "type": "message", "timestamp": "t", "message": messages[0], "added": "plantedvalue"}, {"id": "b", "parentId": "a", "type": "message", "message": messages[1]},
            {"id": "c", "parentId": "b", "type": "label", "targetId": "a", "label": secret}, {"id": "d", "parentId": "c", "type": "compaction", "summary": secret, "tokensBefore": 1200, "preserveData": "plantedvalue"},
            {"id": "e", "parentId": "d", "type": "message", "message": {"role": "bashExecution", "command": "curl -H 'X-Api-Key: plantedvalue1234' x", "output": "plantedvalue"}},
            {"id": "f", "parentId": "e", "type": "custom", "customType": "x", "data": {"a": "plantedvalue"}}, {"id": "g", "parentId": "f", "type": "custom_message", "customType": "y", "content": secret, "details": {"a": "plantedvalue"}}]});
        let shown = for_window("get_entries", entries, &ctx);
        let text = shown.to_string();
        assert!(!text.contains("plantedvalue") && !text.contains("zed_user") && !text.contains("added") && !text.contains("deep"), "{text}");
        assert_eq!(shown["leafId"], "g");
        assert_eq!(shown["entries"][0]["message"]["content"][1], json!({"type": "text", "text": "Saved in ~/a.txt"}));
        assert_eq!(shown["entries"][0]["message"]["content"][0]["arguments"]["path"], "a.txt");
        assert_eq!(shown["entries"][0]["message"]["content"][0]["arguments"]["content"].as_str().unwrap().len(), 200);
        assert_eq!(shown["entries"][1]["message"], json!({"role": "toolResult", "toolName": "x", "toolCallId": "c1", "content": ""}));
        assert_eq!((&shown["entries"][2]["targetId"], &shown["entries"][3]["tokensBefore"], &shown["entries"][3]["type"]), (&json!("a"), &json!(1200), &json!("compaction")));
        assert_eq!(shown["entries"][5], json!({"id": "f", "parentId": "e", "type": "custom", "customType": "x"}));
        assert!(!for_window("get_messages", json!([{"role": "assistant", "content": [call], "errorMessage": "token=plantedvalue refused"}]), &ctx).to_string().contains("plantedvalue"));
        let printed = "HOME=/Users/zed_user\nOPENAI_API_KEY=plantedvalue\nDB_PASSWORD=\"plantedvalue and more\"\nSTRIPE_SECRET_KEY=plantedvalue\nexport DB_PASS=plantedvalue\nSSH_AUTH_KEY=plantedvalue\nMAPS_KEY=plantedvalue\ndeclare -x COOKIE=\"plantedvalue\"\nLANG=en_IN\nMAX_TOKENS=4096";
        let shown = for_window("bash", json!({"output": printed, "exitCode": 0, "cancelled": false, "truncated": false}), &ctx);
        let output = shown["output"].as_str().unwrap();
        assert!(!output.contains("planted") && !output.contains("more") && !output.contains("zed_user"), "{output}");
        assert!(output.contains("HOME=~\n") && output.ends_with("LANG=en_IN\nMAX_TOKENS=4096"), "{output}");
        assert_eq!((&shown["exitCode"], &shown["cancelled"]), (&json!(0), &json!(false)));
    }

    #[test]
    fn the_start_of_a_text_is_the_start_of_the_masked_whole() {
        let ctx = crate::display_path::MaskContext::with_home(std::path::Path::new("/work"), Some("/Users/zed_user"));
        let key = ["sk_", "live_plantedkey0123456789"].concat();
        let filler = |n: usize| "a plain word é ".repeat(n);
        // A secret at every distance around the cut and around the masker's own pieces, alone, after its name, in JSON and over two lines.
        for secret in [key.clone(), format!("password: {key}"), format!("{{\"token\": \"{key}\"}}"), "Authorization: Bearer plantedvalue and more\nnext".to_owned(), "/Users/zed_user/a.txt".to_owned(), "x".repeat(400), format!("{{\"a\":\"{}\",\"password\":\"planted\"}}", "y".repeat(400))] {
            for before in [0, 10, 12, 13, 14, 66, 67, 68, 69, 133, 200] {
                let text = format!("{}{secret} {}", filler(before), filler(400));
                let whole = crate::mask_value::mask_tool_text(&text, &ctx);
                for most in [200, 2000] {
                    assert_eq!(super::masked_start(&text, most, &ctx), whole.chars().take(most).collect::<String>(), "{secret} after {before} words, {most}");
                }
            }
        }
    }

    /// What this thread has worked, not the clock on the wall: another program using the machine must not fail a test about our own cost.
    fn working_time() -> std::time::Duration {
        #[cfg(unix)]
        {
            let mut t = libc::timespec { tv_sec: 0, tv_nsec: 0 };
            // SAFETY: `t` is a valid place for the answer.
            assert_eq!(unsafe { libc::clock_gettime(libc::CLOCK_THREAD_CPUTIME_ID, &mut t) }, 0);
            std::time::Duration::new(t.tv_sec as u64, t.tv_nsec as u32)
        }
        #[cfg(not(unix))]
        {
            static BEGAN: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();
            BEGAN.get_or_init(std::time::Instant::now).elapsed()
        }
    }

    /// A long chat's tree stays small: the newest messages come with their first 2,000 characters, older ones with what their row shows.
    #[test]
    fn five_thousand_entries_stay_within_a_few_megabytes() {
        use serde_json::json;
        let ctx = crate::display_path::MaskContext::with_home(std::path::Path::new("/work"), Some("/Users/zed_user"));
        let words = "a plain sentence about the quarterly report ".repeat(200);
        let entries: Vec<_> = (0..5000).map(|i| match i % 3 {
            0 => json!({"id": format!("e{i}"), "parentId": (i > 0).then(|| format!("e{}", i - 1)), "type": "message", "message": {"role": "user", "content": words}}),
            1 => json!({"id": format!("e{i}"), "parentId": format!("e{}", i - 1), "type": "message", "message": {"role": "assistant", "content": [{"type": "text", "text": words}, {"type": "toolCall", "id": format!("c{i}"), "name": "write", "arguments": {"path": "a.txt", "content": words}}]}}),
            _ => json!({"id": format!("e{i}"), "parentId": format!("e{}", i - 1), "type": "message", "message": {"role": "toolResult", "toolCallId": format!("c{}", i - 1), "toolName": "write", "content": [{"type": "text", "text": words}]}}),
        }).collect();
        let started = working_time();
        let shown = for_window("get_entries", json!({"leafId": "e4999", "entries": entries}), &ctx);
        let took = working_time() - started;
        let size = shown.to_string().len();
        println!("5000 entries: {size} bytes, {} ms", took.as_millis());
        assert!(size < 4_000_000, "{size} bytes");
        assert!(took.as_secs() < 20, "{took:?} in a build without optimisation");
        let text = |i: usize| shown["entries"][i]["message"]["content"].as_str().unwrap().len();
        assert_eq!((text(4998), text(0)), (2000, 200));
    }

    #[test]
    fn changing_commands_do_not_fail_on_an_answer_that_cannot_be_read_but_reading_commands_do() {
        for name in ["set_thinking_level", "cycle_thinking_level", "cycle_model", "set_model", "abort_bash", "cancel_subagent"] {
            assert!(answer_is_not_needed(name), "{name}");
        }
        for name in ["get_state", "get_entries", "bash", "goal", "fork", "compact", "get_available_thinking_levels"] {
            assert!(!answer_is_not_needed(name), "{name}");
        }
    }

    #[test]
    fn every_answer_is_masked_unless_the_list_says_why_not_and_what_names_a_thing_stays() {
        use serde_json::json;
        let ctx = crate::display_path::MaskContext::with_home(std::path::Path::new("/work"), Some("/Users/zed_user"));
        let picture = "iVBORw0KGgo".repeat(40);
        // Put together here, so no whole key is in the source.
        let planted = [["sk_", "live_plantedkey0123456789"].concat(), ["AKIA", "PLANTEDKEY012345"].concat(), ["GOCSPX", "-plantedkey0123456789"].concat()];
        let answer = json!({
            "text": "saved in /Users/zed_user/a.txt", "error": "password: plantedvalue",
            "keys": [{"id": planted[0]}, {"accessKeyId": planted[1]}, {"clientId": planted[2]}], "nested": [{"token": "plantedvalue"}],
            "entryId": "3f2b9c1d", "sessionId": "e8d7c6b5-a493-4f21-8b0c-1234567890ab", "toolCallId": "call_9f86d081884c7d659a2feaa0c55ad015|fc_9f86d081884c7d659a2f",
            "id": "9f86d081884c7d659a2feaa0c55ad015", "sessionName": "Plan the launch", "images": [{"type": "image", "mimeType": "image/png", "data": picture}],
        });
        for name in NAMES.iter().filter(|n| **n != "get_entries") {
            let shown = for_window(name, answer.clone(), &ctx);
            if EXACT.iter().any(|(exact, _)| exact == name) {
                assert_eq!(shown, answer, "{name}");
                continue;
            }
            let text = shown.to_string();
            assert!(!text.contains("plantedvalue") && planted.iter().all(|key| !text.contains(key)) && !text.contains("zed_user"), "{name}: {text}");
            for same in ["entryId", "sessionId", "toolCallId", "id", "sessionName", "images"] {
                assert_eq!(shown[same], answer[same], "{name}: {same}");
            }
        }
        assert!(EXACT.iter().all(|(name, why)| NAMES.contains(name) && !why.is_empty()));
    }
}
