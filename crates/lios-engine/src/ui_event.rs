//! The view-facing projection of engine frames. The renderer never sees raw wire frames.

use omp_rpc::RpcNotification;
use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum UiEvent {
    /// The engine finished startup and the host negotiated protocol v2.
    Ready {
        protocol_version: u32,
        pid: Option<u32>,
    },
    AgentStart,
    AgentEnd,
    /// The run paused without being over (`agent_end` with `isTerminal: false`): it resumes for a continuation or a background job's
    /// result. The live status stays on; `session_settled` or the turn's result ends it.
    AgentYielded {
        awaiting_background_work: bool,
    },
    AssistantDelta {
        message_id: Option<String>,
        text: String,
    },
    /// Web pages a helper of this chat read or found.
    HelperSources {
        sources: Vec<crate::sources::Source>,
    },
    ToolStart {
        /// What the step's view draws (see `tool_view`), masked.
        #[serde(skip_serializing_if = "Option::is_none", default)]
        view: Option<Value>,
        id: String,
        name: String,
        intent: Option<String>,
        /// The arguments as the engine sent them, shortened. For the audit trail (which hides secrets itself); never sent to the window.
        #[serde(skip)]
        audit_args: Option<String>,
    },
    ToolEnd {
        /// What the step's view draws (see `tool_view`), masked.
        #[serde(skip_serializing_if = "Option::is_none", default)]
        view: Option<Value>,
        id: String,
        name: String,
        is_error: bool,
        /// What the tool returned as the engine sent it, shortened. For the audit trail only; never sent to the window.
        #[serde(skip)]
        audit_output: Option<String>,
        /// Where the figures came from, as the Suite declared and the host validated (design note J).
        #[serde(skip_serializing_if = "Vec::is_empty", default)]
        sources: Vec<crate::sources::Source>,
        /// Pictures the tool returned (a browser screenshot): the result's `image` blocks, as the engine sent them (base64 bytes, so the
        /// window shows them under the step). Capped in count and size.
        #[serde(skip_serializing_if = "Vec::is_empty", default)]
        images: Vec<ToolImage>,
    },
    /// A tool call the model is still writing (its arguments so far, masked), before the engine runs it. `done` when the model
    /// finished writing the call. The same `id` then starts the step.
    ToolDraft {
        id: String,
        name: String,
        args: Option<String>,
        done: bool,
    },
    /// The footer's facts changed (the model, the thinking level, the chat's name): `model_changed`, `thinking_level_changed`,
    /// `session_info_update` and `config_update`. A field is set when the engine said it; `refresh` when it only said that something
    /// changed (`model_changed` carries nothing), so the window asks for the state again.
    SessionChanged {
        #[serde(skip_serializing_if = "Option::is_none")]
        model: Option<ModelBrief>,
        #[serde(skip_serializing_if = "Option::is_none")]
        thinking_level: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        refresh: bool,
    },
    /// A running tool reported progress (its output so far).
    ToolUpdate {
        /// What the step's view draws (see `tool_view`), masked.
        #[serde(skip_serializing_if = "Option::is_none", default)]
        view: Option<Value>,
        id: String,
    },
    /// The model's reasoning text, streamed.
    ThinkingDelta {
        message_id: Option<String>,
        text: String,
    },
    /// A picture the model made in its answer. It stands where it was made, between the words.
    Picture {
        image: ToolImage,
    },
    /// The engine's slash commands changed after the start (a skill, a tool server): the window asks for the list again.
    CommandsChanged,
    /// Token use and cost of one model step.
    Usage {
        model: Option<String>,
        input: u64,
        output: u64,
        cache_read: u64,
        cache_write: u64,
        total_tokens: u64,
        cost: f64,
    },
    /// A turn's last answer has ended: what the whole turn took (omp's line under it).
    TurnTook {
        #[serde(flatten)]
        took: crate::turn_end::TurnTook,
    },
    /// The messages waiting to reach the model.
    Queue {
        steering: Vec<String>,
        follow_up: Vec<String>,
    },
    /// Output of a slash command that ran locally.
    CommandOutput {
        text: String,
    },
    /// A delegated agent started, ended or changed state.
    Subagent {
        id: String,
        agent: String,
        status: String,
        description: Option<String>,
    },
    /// Every helper the AI has started in this chat, as one full snapshot. Sent whenever any helper changes (the window replaces its
    /// list; it never merges). Empty once the roster is empty. Design note Q section 4.
    Helpers {
        helpers: Vec<HelperView>,
    },
    /// The tasks and the goal of this chat, as one full snapshot (the window replaces what it shows; it never merges).
    /// Design note Q3. Sent whenever any of it changes.
    Plan {
        plan: PlanView,
    },
    /// The engine wants the person to open a page, for signing in.
    OpenUrl {
        url: String,
        instructions: Option<String>,
    },
    /// A line of progress the engine reports while it signs a person in ("Waiting for you to finish in the browser").
    Progress {
        message: String,
        /// `info`, `warning` or `error` when an extension's notify said which; absent for the engine's own sign-in progress.
        #[serde(skip_serializing_if = "Option::is_none")]
        level: Option<String>,
    },
    /// What is going on now, in one row until the same `key` comes without a `text`: a retry (`wait_ms` counts down), making room, waiting for
    /// a review.
    Working {
        key: String,
        text: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        wait_ms: Option<u64>,
    },
    /// A line of the transcript the engine says in its own words: a model switch, a compaction, a rule. `detail` is what a click opens
    /// (a compaction's summary). `replaces`: it says more than the note before it and takes its place. Design: engine_notes.rs.
    Note {
        tone: String,
        source: String,
        text: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        detail: Option<String>,
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        replaces: bool,
    },
    /// What the AI that reads along told the AI of this chat.
    Advice {
        notes: Vec<Advice>,
    },
    /// The commands that go on in the background, also after Stop, as one full list; empty once the last has ended.
    Running {
        commands: Vec<RunningCommand>,
    },
    /// The last lines the one of them printed that the person has opened (`EngineHandle::watch_command`), masked, the newest last.
    RunningLines {
        id: String,
        lines: Vec<String>,
    },
    /// An extension's footer status (`setStatus`): shown under the message box while it has text, removed when it has none.
    Status {
        key: String,
        text: Option<String>,
    },
    /// An extension's widget (`setWidget`): lines above or below the message box; `lines: None` takes it away.
    Widget {
        key: String,
        lines: Option<Vec<String>>,
        placement: String,
    },
    /// An extension set the chat's title (`setTitle`).
    Title {
        text: String,
    },
    /// An extension filled the message box (`set_editor_text`).
    EditorText {
        text: String,
    },
    /// More text of a side question's answer.
    BtwDelta {
        record_id: String,
        text: String,
    },
    /// A side question (`/btw`) as the engine holds it now: the whole record, replacing what the window had.
    Btw {
        record: BtwView,
    },
    /// The AI wants to read the open screens (no `screen`) or to press an action on one. The window answers with `screen_answer`.
    ScreenAsk {
        id: String,
        screen: Option<String>,
        action: Option<String>,
        input: serde_json::Value,
    },
    /// The engine's loop: `waiting`, `running`, `paused`; none once it is over.
    Loop {
        state: Option<String>,
        /// Bounded by a number: how many runs come after this one.
        left: Option<u64>,
        /// Bounded by a time: when it ends, in milliseconds since 1970.
        until: Option<u64>,
    },
    /// The engine withdrew a dialog (its own timeout, or the turn moved on).
    DialogClosed {
        id: String,
    },
    /// What the host decided about a Suite change, for the record: `asked`, `changed on its own` or `refused: paused`.
    Decision {
        suite_id: String,
        tool: String,
        outcome: String,
        text: String,
    },
    /// A change the AI made on its own under "Acting on its own": the answer says it in words.
    Changed {
        suite: String,
        text: String,
    },
    /// The engine needs an answer. It stays open until [`crate::EngineHandle::answer_dialog`] or the turn ends.
    Dialog {
        id: String,
        dialog: Dialog,
    },
    /// A line the answer that just ended must carry: its figures were not worked out by the Finance Suite (rule R12). Sent once,
    /// just before [`UiEvent::AgentEnd`], and only when the host's own check finds it needed.
    AnswerFooter {
        text: String,
    },
    /// Terminal outcome of one prompt. `settled` is false while background work can still wake the session.
    PromptResult {
        id: Option<String>,
        status: String,
        settled: bool,
        error: Option<String>,
    },
    SessionSettled,
    /// The AI was paused and what was running is being stopped: on until the engine has said so or was ended.
    Stopping {
        on: bool,
    },
    /// The chat was woken so often without a word from the person that it waits for one. "Go on" is such a word.
    Held {
        on: bool,
    },
    /// A step or a word of the one helper the window watches, as the main chat's are.
    HelperEvent {
        id: String,
        event: Box<UiEvent>,
    },
    /// Another chat of this app wrote to this one (Group Surf). `from`: its name; `from_chat`: its number, so that two of one name are told apart.
    PeerMessage {
        from: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        from_chat: Option<String>,
        text: String,
    },
    /// The chat has spent past its warn level (the engine's own `--warn-cost` notice). The window words it with the engine's usage
    /// figure; the engine's text never reaches it. The stop is `PromptResult` with status `limit`.
    UsageWarning,
    /// Something the user should know that is not part of the transcript, such as a refused dialog.
    Notice {
        message: String,
    },
    /// Some streamed text was dropped because the view fell behind. The transcript the engine holds is complete: reload it.
    Resync {
        dropped_bytes: u64,
    },
    /// The engine's stdout ended. Always the last event.
    Closed,
}

/// One question and answer of a side question, masked.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BtwTurnView {
    pub question: String,
    pub answer: String,
    /// `running`, `complete`, `cancelled`, `error` or `interrupted`.
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// A side-question topic: its first turn and the follow-ups.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BtwView {
    pub id: String,
    #[serde(flatten)]
    pub first: BtwTurnView,
    pub follow_ups: Vec<BtwTurnView>,
    /// The steering prompt a question asked with `inject` produced.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inject: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Dialog {
    /// Permission for a tool call. `detail` is the engine's own description of what it will do.
    Approval {
        tool: String,
        detail: String,
        options: Vec<String>,
        tool_call_id: Option<String>,
        /// What the host adds to the engine's prompt. The prompt itself, `detail` and `options`, is the engine's own.
        #[serde(skip_serializing_if = "Option::is_none")]
        card: Option<crate::govern::Card>,
    },
    /// A choice. `marker` `checkbox`: each press toggles that option (the engine asks again with the new `checked`); the options
    /// after the first `markable` are actions. `radio`: one answer. `details` are one-line descriptions, by option.
    Select {
        title: String,
        options: Vec<String>,
        #[serde(skip_serializing_if = "Vec::is_empty")]
        details: Vec<Option<String>>,
        #[serde(skip_serializing_if = "Option::is_none")]
        initial_index: Option<usize>,
        #[serde(skip_serializing_if = "Option::is_none")]
        marker: Option<String>,
        #[serde(skip_serializing_if = "Vec::is_empty")]
        checked: Vec<usize>,
        #[serde(skip_serializing_if = "Option::is_none")]
        markable: Option<usize>,
        /// What the question is, for a card that must know it without reading words: `cut_off`, `folder`, `computer`. Absent for the engine's own questions.
        #[serde(skip_serializing_if = "Option::is_none")]
        kind: Option<String>,
        /// Of a `cut_off` question: its parts, so a card need not take the title apart.
        #[serde(skip_serializing_if = "Option::is_none")]
        parts: Option<CutParts>,
        /// The engine's own clock: when it runs out the engine takes the question back, and nothing was chosen. The same for `Confirm` (no yes) and `Input`.
        #[serde(rename = "timeoutMs", skip_serializing_if = "Option::is_none")]
        timeout_ms: Option<u64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        to: Option<PeerTo>,
    },
    Confirm {
        title: String,
        message: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        kind: Option<String>,
        #[serde(rename = "timeoutMs", skip_serializing_if = "Option::is_none")]
        timeout_ms: Option<u64>,
    },
    Input {
        title: String,
        placeholder: Option<String>,
        secret: bool,
        #[serde(rename = "timeoutMs", skip_serializing_if = "Option::is_none")]
        timeout_ms: Option<u64>,
    },
    /// `enter_sends`: a short answer, sent with Enter; Shift and Enter starts a new line.
    Editor {
        title: String,
        prefill: String,
        #[serde(rename = "enterSends", skip_serializing_if = "std::ops::Not::not")]
        enter_sends: bool,
    },
    /// The engine's own questions (`ui.askDialog`): each has options to choose from (one, or several when `multi`), a recommended
    /// option, and free text beside the options. When `timeout_ms` is set the engine ends the question itself and answers with the
    /// recommended options.
    Ask {
        questions: Vec<AskQuestionView>,
        #[serde(skip_serializing_if = "Option::is_none")]
        timeout_ms: Option<u64>,
    },
    /// Team mode: the plan for the helpers the AI wants, held until the person answers: value `start`, `start:<most helpers>`,
    /// `change:<words>`, or cancel.
    #[serde(rename = "team")]
    Team {
        helpers: Vec<TeamHelper>,
        /// The most helpers this Start allows; the person can only lower it.
        most: u32,
    },
    /// A whole HTML `<form>` (the `ask` tool). Answered with the submitted values by control name.
    Form {
        html: String,
        /// The engine's own clock, after which it goes on with the answers the form came with.
        #[serde(rename = "timeoutMs", default, skip_serializing_if = "Option::is_none")]
        timeout_ms: Option<u64>,
    },
}

impl Dialog {
    /// The dialog as a person may see it: every sentence masked (keys, tokens, the home folder). The options a person answers with
    /// go back to the engine as they are, so they are left alone, and so is the host's own card; a form's words are masked and its structure kept (`form_mask`).
    pub fn masked(self, ctx: &crate::display_path::MaskContext) -> Dialog {
        use crate::mask_stream::mask_text;
        let m = |t: String| plain_text(&mask_text(&t, ctx));
        let clean_all = |o: Vec<String>| o.into_iter().map(|o| plain_text(&o)).collect::<Vec<_>>();
        match self {
            Dialog::Approval { tool, detail, options, tool_call_id, card } => Dialog::Approval { tool, detail: plain_text(&crate::mask_value::mask_tool_text(&detail, ctx)), options: clean_all(options), tool_call_id, card },
            Dialog::Select { title, options, details, initial_index, marker, checked, markable, kind, parts, timeout_ms, to } => {
                let parts = parts.map(|p| CutParts { cut_off: p.cut_off.into_iter().map(&m).collect(), asked_now: p.asked_now.map(&m), folder: p.folder.map(|f| FolderWords { title: m(f.title), text: m(f.text) }), to: None });
                let to = to.map(|t| PeerTo { name: m(t.name), text: m(t.text) });
                Dialog::Select { title: m(title), options: clean_all(options), details: details.into_iter().map(|d| d.map(&m)).collect(), initial_index, marker, checked, markable, kind, parts, timeout_ms, to }
            }
            Dialog::Confirm { title, message, kind, timeout_ms } => Dialog::Confirm { title: m(title), message: m(message), kind, timeout_ms },
            Dialog::Input { title, placeholder, secret, timeout_ms } => Dialog::Input { title: m(title), placeholder: placeholder.map(m), secret, timeout_ms },
            Dialog::Editor { title, prefill, enter_sends } => Dialog::Editor { title: m(title), prefill: m(prefill), enter_sends },
            Dialog::Ask { questions, timeout_ms } => Dialog::Ask {
                questions: questions
                    .into_iter()
                    .map(|q| AskQuestionView {
                        question: m(q.question),
                        header: q.header.map(&m),
                        options: q.options.into_iter().map(|o| AskOptionView { label: plain_text(&o.label), description: o.description.map(&m), preview: o.preview.map(&m) }).collect(),
                        ..q
                    })
                    .collect(),
                timeout_ms,
            },
            Dialog::Team { helpers, most } => Dialog::Team {
                helpers: helpers.into_iter().map(|h| TeamHelper { name: m(h.name), kind: m(h.kind), job: m(h.job), files: h.files.map(&m) }).collect(),
                most,
            },
            Dialog::Form { html, timeout_ms } => Dialog::Form { html: crate::form_mask::mask_form(&html, ctx), timeout_ms },
        }
    }
}

/// A text for a person without the characters that hide or reorder what is written: controls (newline and tab stay), U+007F, zero-width and direction marks,
/// the isolates and the byte order mark. U+200C and U+200D stay only between two letters or emoji, where scripts and emoji need them.
pub fn plain_text(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let letter = |c: Option<&char>| c.is_some_and(|c| c.is_alphanumeric() || (*c as u32) >= 0x1F000 || ('\u{2600}'..='\u{27BF}').contains(c) || *c == '\u{FE0F}');
    chars
        .iter()
        .enumerate()
        .filter(|&(at, &c)| match c {
            '\n' | '\t' => true,
            '\u{200C}' | '\u{200D}' => letter(at.checked_sub(1).and_then(|p| chars.get(p))) && letter(chars.get(at + 1)),
            c => !(c <= '\u{1F}' || c == '\u{7F}' || ('\u{200B}'..='\u{200F}').contains(&c) || ('\u{202A}'..='\u{202E}').contains(&c) || ('\u{2066}'..='\u{2069}').contains(&c) || c == '\u{FEFF}'),
        })
        .map(|(_, c)| c)
        .collect()
}

/// The parts of a question about a step that was cut off (the old step or steps; the one asked for now when its arguments differ; the folder's word).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CutParts {
    #[serde(default)]
    pub cut_off: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asked_now: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder: Option<FolderWords>,
    /// Said by our own hook of a message to another chat, with the address where the name will stand.
    #[serde(default, skip_serializing)]
    pub to: Option<PeerTo>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
pub struct PeerTo {
    pub name: String,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
pub struct FolderWords {
    pub title: String,
    pub text: String,
}

/// What a person answered.
#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum DialogAnswer {
    Value {
        value: String,
    },
    Confirm {
        confirmed: bool,
    },
    Cancel,
    Data {
        data: serde_json::Map<String, Value>,
    },
    /// The answers to an `ask` question set, in question order.
    Answers {
        answers: Vec<AskAnswerIn>,
    },
}

pub(crate) const SHORT: usize = 2000;
pub(crate) const OUTPUT_SHORT: usize = 6000;

pub(crate) fn shorten(text: &str, limit: usize) -> String {
    if text.len() <= limit {
        return text.to_owned();
    }
    let mut end = limit;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}… ({} more characters)", &text[..end], text.len() - end)
}

/// A long output cut in the middle: the start (what was run, the first lines) and, more of it, the end (what a command printed last, where its result
/// and any file it saved are named), the way the engine's own terminal shows a running command. Used for what a command or a code cell printed; a
/// Suite's answer keeps its start, because its first line is the JSON the window reads.
/// The tools whose output is what a program printed, which is read from its end: commands and code cells.
pub(crate) fn prints_progress(tool: &str) -> bool {
    matches!(tool, "bash" | "shell" | "eval" | "python" | "js" | "debug")
}

pub(crate) fn shorten_ends(text: &str, limit: usize) -> String {
    // The slack is the room the cut's own marker takes, so a text this function already cut is not cut again.
    if text.len() <= limit + 64 {
        return text.to_owned();
    }
    let (mut head, mut tail) = (limit / 4, text.len() - (limit - limit / 4));
    while !text.is_char_boundary(head) {
        head -= 1;
    }
    while !text.is_char_boundary(tail) {
        tail += 1;
    }
    format!("{}… ({} more characters) …{}", &text[..head], tail - head, &text[tail..])
}

/// The readable text of a tool result: its text parts, else the value as JSON.
/// One picture a tool returned.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolImage {
    pub mime_type: String,
    /// Base64 bytes, as the engine sent them.
    pub data: String,
}

/// Most pictures one step shows, and the largest one (base64 characters) the window is sent.
const MAX_IMAGES: usize = 4;
const MAX_IMAGE_BASE64: usize = 6_000_000;

/// The `image` blocks of a tool result (`content: [{type: "image", data, mimeType}]`): only common picture types, only well-formed base64.
pub(crate) fn result_images(result: &Value) -> Vec<ToolImage> {
    result
        .get("content")
        .and_then(Value::as_array)
        .map(|items| items.iter().filter_map(picture).take(MAX_IMAGES).collect())
        .unwrap_or_default()
}

/// An `image` block as a picture the window can draw.
pub(crate) fn picture(block: &Value) -> Option<ToolImage> {
    if block.get("type").and_then(Value::as_str) != Some("image") {
        return None;
    }
    let mime = block.get("mimeType").and_then(Value::as_str)?;
    let data = block.get("data").and_then(Value::as_str)?;
    let known = ["image/png", "image/jpeg", "image/webp", "image/gif"].contains(&mime);
    let clean = data.len() <= MAX_IMAGE_BASE64 && data.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'='));
    (known && clean && !data.is_empty()).then(|| ToolImage { mime_type: mime.to_owned(), data: data.to_owned() })
}

fn warning(source: &str, text: &str) -> UiEvent {
    UiEvent::Note { tone: "warning".to_owned(), source: source.to_owned(), text: text.to_owned(), detail: None, replaces: false }
}

fn result_text(result: &Value) -> String {
    let parts: Vec<&str> = result
        .get("content")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|i| i.get("text").and_then(Value::as_str))
                .collect()
        })
        .unwrap_or_default();
    if parts.is_empty() {
        crate::mask_value::hide_named(result).to_string()
    } else {
        // While the JSON in it is whole: after a cut it can no longer be read, and a value no longer stands under its name.
        crate::mask_value::hide_named_in_text(&parts.join("\n")).into_owned()
    }
}

/// One helper on the Team mode plan card.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TeamHelper {
    pub name: String,
    pub kind: String,
    pub job: String,
    /// The files or folders this helper alone changes, as the plan named them.
    pub files: Option<String>,
}

/// One note of an AI that reads along.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Advice {
    pub text: String,
    /// `nit`, `concern` or `blocker`: how much it matters to it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub severity: Option<String>,
    /// Its name; the one that is there without a setup has none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub advisor: Option<String>,
}

/// A command of the AI that goes on in the background. `id` is only passed back to end it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningCommand {
    pub id: String,
    /// The command as written, masked and cut to one line.
    pub command: String,
}

/// What one helper looks like to the person. Names and jobs are the engine's own (agent type and description), masked; nothing
/// else of the engine reaches the window (no ids shown, no tool names, no file paths of the session).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HelperView {
    /// Opaque; the window only passes it back to stop the helper. Never shown.
    pub id: String,
    /// The engine's own name for the helper (a helper of a helper reads `Lead.Name`), masked.
    pub name: String,
    /// The engine's agent type, masked.
    pub agent: String,
    /// The engine's description of the job, masked, one line.
    pub job: String,
    /// `working`, `waiting`, `done`, `stopped` or `failed`.
    pub status: String,
    /// Why the host stopped it, in plain words ("AI is paused"). An end the engine reports by itself has none: the status says it.
    pub stop_reason: Option<String>,
    /// The tool running now and when it started (ms since 1970).
    pub tool: Option<String>,
    pub tool_started_at: Option<u64>,
    /// The last intent the helper gave, masked.
    pub intent: Option<String>,
    /// The engine's own figures: tokens, dollars, finished tool calls, how full the context is and the model.
    pub tokens: u64,
    pub cost: f64,
    pub tool_count: u64,
    pub context_tokens: Option<u64>,
    pub context_window: Option<u64>,
    pub model: Option<String>,
    /// The engine's line about a retry that is waiting or gave up, masked.
    pub retry: Option<String>,
    /// Newest first, at most [`HELPER_STEPS`].
    pub steps: Vec<HelperStep>,
    pub elapsed_ms: u64,
    /// The helper's last message, masked, at most [`HELPER_RESULT_CHARS`] characters.
    pub result: Option<String>,
    pub can_stop: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AskQuestionView {
    pub id: String,
    pub question: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub header: Option<String>,
    pub multi: bool,
    /// Index of the recommended option.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recommended: Option<usize>,
    pub options: Vec<AskOptionView>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AskOptionView {
    /// Answered back exactly as it is.
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// What choosing it would show or do, as text.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview: Option<String>,
}

/// One answered question.
#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AskAnswerIn {
    pub id: String,
    #[serde(default)]
    pub selected_options: Vec<String>,
    #[serde(default)]
    pub custom_input: Option<String>,
}

/// A model as the footer names it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelBrief {
    pub provider: String,
    pub id: String,
    pub name: String,
    pub context_window: Option<i64>,
    pub reasoning: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HelperStep {
    /// What the helper is doing as the engine reports it: the tool's name and what it works on, masked ("read notes.txt").
    pub text: String,
    /// The display name of the Suite the step used.
    pub suite: Option<String>,
    pub failed: bool,
}

/// The Tasks and Goal panel's content: the engine's own todo list and goal, nothing else (design note Q3: the pinned engine has no plan approval,
/// loop or schedule over rpc-ui). Every text is the engine's own wording, masked.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanView {
    /// `none` (no tasks, no goal), `running` (a task is open), `done` (every task finished) or `stopped` (a stop ended it with tasks still open).
    pub state: String,
    pub steps: Vec<PlanStep>,
    pub goal: Option<GoalView>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanStep {
    /// The task as the engine words it, masked.
    pub text: String,
    /// The name of the part of the list it stands in, masked.
    pub phase: String,
    /// `todo`, `doing`, `done`, `failed` or `skipped`.
    pub status: String,
    /// The display name of the Suite the step used, from the Suite's own manifest.
    pub suite: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoalView {
    /// The objective, masked, one line.
    pub text: String,
    /// `active`, `paused`, `done` or `limit` (the engine's budget stopped it).
    pub status: String,
    pub can_pause: bool,
    pub can_resume: bool,
    /// Tokens spent on it so far, and the most it may spend when there is a limit.
    pub tokens_used: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub token_budget: Option<u64>,
}

pub const HELPER_STEPS: usize = 8;
pub const HELPER_RESULT_CHARS: usize = 600;

impl UiEvent {
    /// Rough size for flow control. Only streamed text and what a step was given and gave back are large.
    pub fn cost(&self) -> usize {
        64 + match self {
            Self::AssistantDelta { text, .. } => text.len(),
            Self::Notice { message } => message.len(),
            Self::ThinkingDelta { text, .. } => text.len(),
            Self::Picture { image } => image.data.len(),
            Self::ToolStart { view, .. } | Self::ToolUpdate { view, .. } => view.as_ref().map_or(0, crate::tool_view::size),
            Self::ToolEnd { view, images, .. } => view.as_ref().map_or(0, crate::tool_view::size) + images.iter().map(|i| i.data.len()).sum::<usize>(),
            _ => 0,
        }
    }
}

/// Projects a notification to a view event, unmasked. Only [`Projector`] uses it, and masks what it returns.
pub(crate) fn project_raw(notification: &RpcNotification) -> Option<UiEvent> {
    let value = serde_json::to_value(notification).ok()?;
    let kind = value.get("type")?.as_str()?;
    let text = |key: &str| value.get(key).and_then(Value::as_str).map(str::to_owned);
    Some(match kind {
        "loop_updated" => {
            let of = |pointer: &str| value.pointer(pointer);
            UiEvent::Loop {
                state: of("/loop/state").and_then(Value::as_str).map(str::to_owned),
                left: of("/loop/limit/remaining").and_then(Value::as_u64),
                until: of("/loop/limit/deadlineMs").and_then(Value::as_u64),
            }
        }
        "command_output" => UiEvent::CommandOutput {
            text: shorten(&text("text")?, OUTPUT_SHORT),
        },
        "subagent_lifecycle" => {
            let payload = value.get("payload")?;
            let field = |key: &str| payload.get(key).and_then(Value::as_str).map(str::to_owned);
            UiEvent::Subagent {
                id: field("id")?,
                agent: field("agent")?,
                status: field("status")?,
                description: field("description"),
            }
        }
        "agent_start" => UiEvent::AgentStart,
        "agent_end" if value.get("isTerminal").and_then(Value::as_bool) == Some(false) => UiEvent::AgentYielded {
            awaiting_background_work: value.get("awaitingAsyncWork").and_then(Value::as_bool).unwrap_or(false),
        },
        "agent_end" => UiEvent::AgentEnd,
        "message_update" => {
            let update = value.get("assistantMessageEvent")?;
            if update.get("type").and_then(Value::as_str) == Some("image_end") {
                let made = update.get("content").and_then(picture);
                return Some(made.map_or_else(|| warning("picture", "The AI made a picture that this window cannot show."), |image| UiEvent::Picture { image }));
            }
            let delta = update.get("delta").and_then(Value::as_str)?.to_owned();
            match update.get("type")?.as_str()? {
                "text_delta" => UiEvent::AssistantDelta {
                    message_id: text("messageId"),
                    text: delta,
                },
                "thinking_delta" => UiEvent::ThinkingDelta {
                    message_id: text("messageId"),
                    text: delta,
                },
                _ => return None,
            }
        }
        "tool_execution_start" => UiEvent::ToolStart {
            view: None,
            id: text("toolCallId")?,
            name: text("toolName")?,
            intent: text("intent"),
            audit_args: value
                .get("args")
                .filter(|args| !args.is_null())
                .map(|args| {
                    shorten(
                        &serde_json::to_string_pretty(&crate::mask_value::hide_named(args)).unwrap_or_default(),
                        SHORT,
                    )
                }),
        },
        "tool_execution_update" => UiEvent::ToolUpdate {
            view: None,
            id: text("toolCallId")?,
        },
        "queue_update" => {
            let list = |key: &str| -> Vec<String> {
                value
                    .get(key)
                    .and_then(Value::as_array)
                    .map(|items| {
                        items
                            .iter()
                            .filter_map(|i| i.as_str().map(str::to_owned))
                            .collect()
                    })
                    .unwrap_or_default()
            };
            UiEvent::Queue {
                steering: list("steering"),
                follow_up: list("followUp"),
            }
        }
        "turn_end" => {
            let message = value.get("message")?;
            let usage = message.get("usage")?;
            let n = |key: &str| usage.get(key).and_then(Value::as_u64).unwrap_or(0);
            UiEvent::Usage {
                model: message
                    .get("model")
                    .and_then(Value::as_str)
                    .map(str::to_owned),
                input: n("input"),
                output: n("output"),
                cache_read: n("cacheRead"),
                cache_write: n("cacheWrite"),
                total_tokens: n("totalTokens"),
                cost: usage
                    .pointer("/cost/total")
                    .and_then(Value::as_f64)
                    .unwrap_or(0.0),
            }
        }
        "tool_execution_end" => UiEvent::ToolEnd {
            view: None,
            id: text("toolCallId")?,
            name: text("toolName")?,
            is_error: value
                .get("isError")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            audit_output: value
                .get("result")
                .filter(|result| !result.is_null())
                .map(|result| {
                    let text = result_text(result);
                    // What a command or a cell printed is read from its end; anything else (a Suite's first line is JSON the window reads) keeps its start.
                    if value.get("toolName").and_then(Value::as_str).is_some_and(prints_progress) { shorten_ends(&text, OUTPUT_SHORT) } else { shorten(&text, OUTPUT_SHORT) }
                }),
            sources: value
                .get("result")
                .map(|result| crate::sources::from_result(&result_text(result)))
                .unwrap_or_default(),
            images: value.get("result").map(result_images).unwrap_or_default(),
        },
        // What `/prewalk`, `/prewalk restart` and `/prewalk cancel` answer (and the handoff itself) comes only as a `notice` with source
        // `prewalk` ("Prewalk: armed for ...", "Prewalk: disarmed; ..."): shown as the engine's own line, masked by the projector.
        // The engine refused the next request because the chat reached its spend limit: the window words it, never the engine.
        "notice" if text("source").as_deref() == Some("cost-gate") => {
            if text("level").as_deref() == Some("warning") { UiEvent::UsageWarning } else { return None }
        }
        // Every other notice is the engine telling the person something (prewalk, compaction, advisor, memory, plan, a skipped setting…): shown as its own line, as the terminal shows it.
        "notice" => UiEvent::Progress {
            message: shorten(&text("source").map_or(text("message")?, |source| format!("{source}: {}", text("message").unwrap_or_default())), SHORT),
            level: text("level"),
        },
        // Fails closed: the known code, and any other error whose code or message talks about cost, is the limit's plain stop sentence
        // (never the engine's text), so a changed refusal shape in a later engine cannot show a raw error.
        "prompt_result" if is_cost_refusal(&value) => UiEvent::PromptResult {
            id: text("id"),
            status: "limit".to_owned(),
            settled: value.get("sessionSettled").and_then(Value::as_bool).unwrap_or(false),
            error: None,
        },
        "prompt_result" => UiEvent::PromptResult {
            id: text("id"),
            status: text("status")?,
            settled: value
                .get("sessionSettled")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            error: error_message(&value),
        },
        "session_settled" => UiEvent::SessionSettled,
        // The engine says only that the advisors' cost or standing changed (no amounts on the wire): omp refreshes its status line, so the
        // window asks for the state again.
        "advisor_cost_changed" | "advisor_yielded" => UiEvent::SessionChanged { model: None, thinking_level: None, title: None, refresh: true },
        // A cache warm-up the provider billed is a model call like any other: it counts towards the spend limit and the chat's tally.
        "cache_warming_end" => {
            let usage = value.get("usage").filter(|u| u.is_object())?;
            let n = |key: &str| usage.get(key).and_then(Value::as_u64).unwrap_or(0);
            let (input, output, cache_read, cache_write) = (n("input"), n("output"), n("cacheRead"), n("cacheWrite"));
            UiEvent::Usage {
                model: text("model"),
                input,
                output,
                cache_read,
                cache_write,
                total_tokens: usage.get("totalTokens").and_then(Value::as_u64).unwrap_or(input + output + cache_read + cache_write),
                cost: usage.pointer("/cost/total").and_then(Value::as_f64).unwrap_or(0.0),
            }
        }
        // The engine keeps the warnings to itself (`session.configWarnings`): its terminal writes each at the top of the chat, a host is only told that the
        // list changed, which can also mean that one is gone.
        "config_warnings_changed" => warning("settings", "The warnings about your model settings have changed. Check the models and providers in Settings."),
        "model_changed" => UiEvent::SessionChanged { model: None, thinking_level: None, title: None, refresh: true },
        "thinking_level_changed" => UiEvent::SessionChanged {
            model: None,
            thinking_level: value.get("thinkingLevel").and_then(Value::as_str).map(str::to_owned),
            title: None,
            refresh: value.get("thinkingLevel").and_then(Value::as_str).is_none(),
        },
        "session_info_update" => UiEvent::SessionChanged { model: None, thinking_level: None, title: text("title"), refresh: false },
        "config_update" => {
            let model = value.get("model").and_then(|m| {
                Some(ModelBrief {
                    provider: m.get("provider")?.as_str()?.to_owned(),
                    id: m.get("id")?.as_str()?.to_owned(),
                    name: m.get("name").and_then(Value::as_str).or_else(|| m.get("id").and_then(Value::as_str))?.to_owned(),
                    context_window: m.get("contextWindow").and_then(Value::as_i64),
                    reasoning: m.get("reasoning").and_then(Value::as_bool).unwrap_or(false),
                })
            });
            let thinking_level = value.get("thinkingLevel").and_then(Value::as_str).map(str::to_owned);
            UiEvent::SessionChanged { refresh: model.is_none() && thinking_level.is_none(), model, thinking_level, title: None }
        }
        "extension_error" => UiEvent::Note {
            tone: "error".to_owned(),
            source: "extension".to_owned(),
            text: format!("Extension \"{}\": {}", text("extensionPath").unwrap_or_default(), text("error").unwrap_or_default()),
            detail: None,
            replaces: false,
        },
        "rpc_frame_error" => UiEvent::Notice {
            message: "Something the AI sent was too large to show here.".to_owned(),
        },
        _ => return None,
    })
}

/// The engine's own words for why a turn failed (`error.message`), exactly as it said them; the host masks them before they are shown.
fn error_message(prompt_result: &Value) -> Option<String> {
    let error = prompt_result.get("error")?;
    error.get("message").and_then(Value::as_str).or_else(|| error.as_str()).map(str::to_owned).filter(|m| !m.is_empty())
}

/// A `prompt_result` frame the wire types could not decode (an error code this host does not know): still ends the turn for the window,
/// and still never carries the engine's words. A cost refusal is the plain limit; anything else is a plain error.
pub fn prompt_result_from_raw(raw: &Value) -> Option<UiEvent> {
    if raw.get("type").and_then(Value::as_str) != Some("prompt_result") {
        return None;
    }
    let settled = raw.get("sessionSettled").and_then(Value::as_bool).unwrap_or(false);
    let id = raw.get("id").and_then(Value::as_str).map(str::to_owned);
    let status = if is_cost_refusal(raw) { "limit" } else { "error" };
    Some(UiEvent::PromptResult { id, status: status.to_owned(), settled, error: if status == "limit" { None } else { error_message(raw) } })
}

/// A turn the engine ended with an error about cost: its `cost_cap` code, or (an unknown code or shape) the word "cost" in the error's
/// code or message. An error that names its provider is the provider's own, whatever its words.
pub(crate) fn is_cost_refusal(prompt_result: &Value) -> bool {
    let error = prompt_result.get("error");
    let text = |pointer: &str| error.and_then(|e| e.pointer(pointer)).and_then(Value::as_str).map(str::to_ascii_lowercase).unwrap_or_default();
    let raw_string = error.and_then(Value::as_str).map(str::to_ascii_lowercase).unwrap_or_default();
    if text("/code") != "cost_cap" && !text("/provider").is_empty() {
        return false;
    }
    text("/code") == "cost_cap" || text("/code").contains("cost") || text("/message").contains("cost") || raw_string.contains("cost")
}

#[cfg(test)]
mod tests {
    #[test]
    fn hidden_and_reordering_characters_are_taken_off_everywhere() {
        assert_eq!(super::plain_text("a\u{202E}b\u{200B}c\u{1}d\u{7F}e\u{2066}f\u{FEFF}\ng\th"), "abcdef\ng\th");
        assert_eq!(super::plain_text("क\u{200D}ष and 👩\u{200D}💻 and \u{200D}x and a\u{200D} b"), "क\u{200D}ष and 👩\u{200D}💻 and x and a b");
    }

    use serde_json::json;

    use super::*;

    fn notification(value: Value) -> RpcNotification {
        RpcNotification::from_value(value).unwrap()
    }

    #[test]
    fn a_failed_turn_carries_the_engines_own_words_and_a_pause_that_is_not_the_end_is_not_the_end() {
        let failed = notification(json!({"type": "prompt_result", "id": "8", "agentInvoked": true, "status": "error", "sessionSettled": true,
            "error": {"message": "429 You exceeded your current quota, please check your plan", "retryable": true}}));
        let Some(UiEvent::PromptResult { error, .. }) = project_raw(&failed) else { panic!("a result") };
        assert_eq!(error.as_deref(), Some("429 You exceeded your current quota, please check your plan"));
        let end = |extra: serde_json::Value| {
            let mut m = json!({"type": "agent_end", "messages": []});
            m.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            project_raw(&notification(m))
        };
        assert_eq!(end(json!({})), Some(UiEvent::AgentEnd));
        assert_eq!(end(json!({"isTerminal": true})), Some(UiEvent::AgentEnd));
        assert_eq!(end(json!({"isTerminal": false, "awaitingAsyncWork": true})), Some(UiEvent::AgentYielded { awaiting_background_work: true }));
        assert_eq!(end(json!({"isTerminal": false})), Some(UiEvent::AgentYielded { awaiting_background_work: false }));
    }

    #[test]
    fn the_footers_facts_follow_the_engines_own_change_events() {
        let changed = |m: serde_json::Value| project_raw(&notification(m));
        assert_eq!(changed(json!({"type": "model_changed"})), Some(UiEvent::SessionChanged { model: None, thinking_level: None, title: None, refresh: true }));
        assert_eq!(
            changed(json!({"type": "thinking_level_changed", "thinkingLevel": "high"})),
            Some(UiEvent::SessionChanged { model: None, thinking_level: Some("high".into()), title: None, refresh: false })
        );
        assert_eq!(
            changed(json!({"type": "session_info_update", "sessionId": "s1", "title": "Bond pricing"})),
            Some(UiEvent::SessionChanged { model: None, thinking_level: None, title: Some("Bond pricing".into()), refresh: false })
        );
        let Some(UiEvent::SessionChanged { model: Some(model), thinking_level, refresh, .. }) = changed(json!({"type": "config_update", "thinkingLevel": "low", "model": {
            "id": "gpt-5", "name": "GPT-5", "api": "x", "provider": "openai-codex", "baseUrl": "u", "reasoning": true, "input": ["text"],
            "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0}, "contextWindow": 272000, "maxTokens": 4096}})) else { panic!("config_update") };
        assert_eq!((model.name.as_str(), model.provider.as_str(), model.context_window, thinking_level.as_deref(), refresh), ("GPT-5", "openai-codex", Some(272000), Some("low"), false));
    }

    #[test]
    fn text_deltas_project_and_other_updates_do_not() {
        let delta = notification(json!({
            "type": "message_update", "messageId": "m1",
            "message": {"role": "assistant", "content": [], "api": "openai-completions", "provider": "p", "model": "m",
                "usage": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 0,
                    "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}},
                "stopReason": "stop", "timestamp": 0},
            "assistantMessageEvent": {"type": "text_delta", "contentIndex": 0, "delta": "Hel"}
        }));
        assert_eq!(
            project_raw(&delta),
            Some(UiEvent::AssistantDelta {
                message_id: Some("m1".into()),
                text: "Hel".into()
            })
        );
    }

    #[test]
    fn the_engines_spend_notice_and_refusal_become_window_events_without_its_words() {
        let warn = notification(json!({"type": "notice", "level": "warning", "source": "cost-gate", "message": "Cost warning: this session has spent $1.20, past its $1.00 warning threshold (--warn-cost / session.warnCost)."}));
        assert_eq!(project_raw(&warn), Some(UiEvent::UsageWarning));
        // A billed cache warm-up is a model call that counts (the spend cap); an unbilled one is nothing; an advisor's cost change refreshes the footer.
        let warm = |extra: Value| {
            let mut v = json!({"type": "cache_warming_end", "phase": "idle", "method": "prewarm", "provider": "p", "model": "m1", "outcome": "hit"});
            v.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            project_raw(&notification(v))
        };
        assert_eq!(warm(json!({})), None);
        assert_eq!(
            warm(json!({"usage": {"input": 10, "output": 1, "cacheRead": 5000, "cacheWrite": 0, "totalTokens": 5011, "cost": {"total": 0.0021}}})),
            Some(UiEvent::Usage { model: Some("m1".into()), input: 10, output: 1, cache_read: 5000, cache_write: 0, total_tokens: 5011, cost: 0.0021 })
        );
        let advisor = notification(json!({"type": "advisor_cost_changed"}));
        assert_eq!(project_raw(&advisor), Some(UiEvent::SessionChanged { model: None, thinking_level: None, title: None, refresh: true }));
        // The error-level notice repeats what the refused prompt reports: nothing to show twice.
        let refused_notice = notification(json!({"type": "notice", "level": "error", "source": "cost-gate", "message": "Cost cap reached"}));
        assert_eq!(project_raw(&refused_notice), None);
        // /prewalk's answers are notices from the source "prewalk": shown as lines with their source before them, as omp does (event-controller.ts 2365).
        for (level, line) in [("info", "Prewalk: armed for anthropic/claude-haiku \u{2014} will switch at the first edit/write once the todo list exists."), ("info", "Prewalk: disarmed; staying on the active model instead of switching to a/b."), ("warning", "Prewalk disarmed: offline mode restricts handoffs to the active provider.")] {
            let got = project_raw(&notification(json!({"type": "notice", "level": level, "source": "prewalk", "message": line})));
            assert_eq!(got, Some(UiEvent::Progress { message: format!("prewalk: {line}"), level: Some(level.to_owned()) }));
        }
        // Another source's warning is not a usage warning; it is shown as the engine's own line (compaction, advisor, memory… and a notice with no source at all).
        assert_eq!(project_raw(&notification(json!({"type": "notice", "level": "warning", "source": "compaction", "message": "x"}))), Some(UiEvent::Progress { message: "compaction: x".into(), level: Some("warning".into()) }));
        assert_eq!(project_raw(&notification(json!({"type": "notice", "level": "warning", "message": "Unknown secret reference"}))), Some(UiEvent::Progress { message: "Unknown secret reference".into(), level: Some("warning".into()) }));
        let stop = notification(json!({"type": "prompt_result", "id": "7", "agentInvoked": false, "status": "error", "sessionSettled": true,
            "error": {"message": "Cost cap reached: this session spent $2.40 of its $2.00 cap (--max-cost / session.maxCost)", "retryable": false, "code": "cost_cap"}}));
        let Some(UiEvent::PromptResult { status, error, .. }) = project_raw(&stop) else { panic!("a prompt result") };
        assert_eq!((status.as_str(), error), ("limit", None), "the engine's sentence and flag names must not travel");
        let other = notification(json!({"type": "prompt_result", "id": "8", "agentInvoked": true, "status": "error", "sessionSettled": true, "error": {"message": "boom", "retryable": true}}));
        assert!(matches!(project_raw(&other), Some(UiEvent::PromptResult { status, .. }) if status == "error"));
    }

    #[test]
    fn a_cost_refusal_in_a_shape_we_do_not_know_still_ends_as_the_plain_limit_never_as_a_raw_engine_error() {
        // The wire types only know `cost_cap`: any other code is not decodable and arrives as the raw frame.
        let result = |error: serde_json::Value| json!({"type": "prompt_result", "id": "9", "agentInvoked": false, "status": "error", "sessionSettled": true, "error": error});
        assert!(RpcNotification::from_value(result(json!({"message": "x", "retryable": false, "code": "budget_exhausted"}))).is_err(), "an unknown code does not decode");
        for error in [
            json!({"message": "Spending cap reached: this session cost $2.40 of $2.00", "retryable": false, "code": "budget_exhausted"}),
            json!({"message": "refused", "retryable": false, "code": "session_cost_limit"}),
            json!("Cost limit hit"),
        ] {
            let Some(UiEvent::PromptResult { status, error: shown, settled, .. }) = prompt_result_from_raw(&result(error.clone())) else { panic!("a prompt result") };
            assert_eq!((status.as_str(), &shown, settled), ("limit", &None, true), "{error}");
        }
        // An unknown code with no talk of cost is an ordinary error and is not mistaken for the limit; its text is passed on (masked by the host).
        let Some(UiEvent::PromptResult { status, error, .. }) = prompt_result_from_raw(&result(json!({"message": "the model is overloaded", "retryable": true, "code": "overloaded"}))) else { panic!("a prompt result") };
        assert_eq!((status.as_str(), error.as_deref()), ("error", Some("the model is overloaded")));
        assert_eq!(prompt_result_from_raw(&json!({"type": "notice"})), None);
    }

    #[test]
    fn prompt_results_keep_status_and_settlement() {
        let result = notification(
            json!({"type": "prompt_result", "id": "7", "agentInvoked": true, "status": "completed", "sessionSettled": false}),
        );
        assert_eq!(
            project_raw(&result),
            Some(UiEvent::PromptResult {
                id: Some("7".into()),
                status: "completed".into(),
                settled: false,
                error: None
            })
        );
    }

    #[test]
    fn fields_reach_the_view_in_camel_case() {
        let end = serde_json::to_value(UiEvent::ToolEnd {
            view: None,
            id: "c".into(),
            name: "bash".into(),
            is_error: true,
            audit_output: None,
            sources: Vec::new(),
            images: Vec::new(),
        })
        .unwrap();
        assert_eq!(end["isError"], true, "{end}");
        assert!(end.get("images").is_none(), "a step with no picture sends no field");
        let usage = serde_json::to_value(UiEvent::Usage {
            model: None,
            input: 1,
            output: 2,
            cache_read: 3,
            cache_write: 4,
            total_tokens: 10,
            cost: 0.5,
        })
        .unwrap();
        assert_eq!(
            (usage["totalTokens"].as_u64(), usage["cacheRead"].as_u64()),
            (Some(10), Some(3)),
            "{usage}"
        );
        let approval = serde_json::to_value(Dialog::Approval {
            tool: "write".into(),
            detail: String::new(),
            options: vec![],
            tool_call_id: Some("x".into()),
            card: None,
        })
        .unwrap();
        assert_eq!(approval["toolCallId"], "x", "{approval}");
        let queue = serde_json::to_value(UiEvent::Queue {
            steering: vec![],
            follow_up: vec![],
        })
        .unwrap();
        assert!(queue.get("followUp").is_some(), "{queue}");
    }

    #[test]
    fn every_dialog_text_the_person_may_see_is_masked_but_the_answers_are_left_alone() {
        use crate::display_path::MaskContext;
        let ctx = MaskContext::with_home(std::path::Path::new("/work/project"), Some("/Users/zed"));
        let key = "sk-proj-abcdefghijklmnopqrstuvwxyz123456";
        let seen = |d: Dialog| serde_json::to_string(&d.masked(&ctx)).unwrap();
        let approval = seen(Dialog::Approval {
            tool: "bash".into(),
            detail: format!("Allow tool: bash\ncurl -H 'Authorization: Bearer {key}' /Users/zed/.ssh/id_rsa"),
            options: vec!["Approve".into(), "Deny".into()],
            tool_call_id: None,
            card: None,
        });
        let confirm = seen(Dialog::Confirm { timeout_ms: None, kind: None, title: format!("Use {key}?"), message: format!("Read /Users/zed/secret.txt with {key}") });
        let input = seen(Dialog::Input { title: format!("Key {key}"), placeholder: Some(format!("like {key}")), secret: true, timeout_ms: None });
        let editor = seen(Dialog::Editor { title: "Edit".into(), prefill: format!("token={key} in /Users/zed/x"), enter_sends: false });
        let select = seen(Dialog::Select { title: format!("Pick for {key}"), options: vec!["b".into()], details: vec![], initial_index: None, marker: None, checked: vec![], markable: None, kind: None, parts: None, timeout_ms: None, to: None });
        for (name, text) in [("approval", &approval), ("confirm", &confirm), ("input", &input), ("editor", &editor), ("select", &select)] {
            assert!(!text.contains(key) && !text.contains("abcdefghijklmnopqrstuvwxyz"), "{name} kept the key: {text}");
            assert!(!text.contains("/Users/zed"), "{name} kept the home folder: {text}");
        }
        // The labels a person answers with go back to the engine as they are, so they are not rewritten.
        assert!(approval.contains("\"Approve\"") && approval.contains("\"Deny\""), "{approval}");
        assert!(select.contains("\"b\""), "{select}");
    }

    /// SYNTHESIZED (not recorded from a live engine): the shape of a browser screenshot's result, `content: [text, image]`, as the pinned
    /// engine's tool code builds it (`{type: "image", data: <base64>, mimeType, detail: "original"}`).
    #[test]
    fn a_tool_result_picture_reaches_the_step_and_nothing_unsafe_does() {
        let result = |content: Value| notification(json!({"type": "tool_execution_end", "toolCallId": "c", "toolName": "browser", "isError": false, "result": {"content": content}}));
        let UiEvent::ToolEnd { images, audit_output, .. } = project_raw(&result(json!([
            {"type": "text", "text": "Screenshot 800x600."},
            {"type": "image", "data": "iVBORw0KGgo=", "mimeType": "image/png", "detail": "original"},
        ]))).unwrap() else { panic!() };
        assert_eq!(images, vec![ToolImage { mime_type: "image/png".into(), data: "iVBORw0KGgo=".into() }]);
        assert_eq!(audit_output.as_deref(), Some("Screenshot 800x600."), "the picture is not text");
        let wire = serde_json::to_value(UiEvent::ToolEnd { view: None, id: "c".into(), name: "browser".into(), is_error: false, audit_output: None, sources: Vec::new(), images }).unwrap();
        assert_eq!(wire["images"][0]["mimeType"], "image/png", "{wire}");
        // Not a picture type, not base64, or too many: dropped, never forwarded.
        let UiEvent::ToolEnd { images, .. } = project_raw(&result(json!([
            {"type": "image", "data": "PHN2Zz4=", "mimeType": "image/svg+xml"},
            {"type": "image", "data": "<script>", "mimeType": "image/png"},
            {"type": "image", "data": "", "mimeType": "image/png"},
            {"type": "image", "data": "QQ==", "mimeType": "image/jpeg"},
            {"type": "image", "data": "QQ==", "mimeType": "image/jpeg"},
            {"type": "image", "data": "QQ==", "mimeType": "image/jpeg"},
            {"type": "image", "data": "QQ==", "mimeType": "image/jpeg"},
            {"type": "image", "data": "QQ==", "mimeType": "image/jpeg"},
        ]))).unwrap() else { panic!() };
        assert_eq!(images.len(), 4);
        assert!(images.iter().all(|i| i.mime_type == "image/jpeg"));
    }

    #[test]
    fn a_picture_the_model_made_is_shown_or_said_to_be_missing() {
        let made = |content: Value| project_raw(&notification(json!({"type": "message_update", "messageId": "m1", "message": {"role": "assistant"}, "assistantMessageEvent": {"type": "image_end", "contentIndex": 1, "content": content}})));
        let Some(UiEvent::Picture { image }) = made(json!({"type": "image", "mimeType": "image/png", "data": "iVBORw0KGgo="})) else { panic!("a picture") };
        assert_eq!((image.mime_type.as_str(), image.data.as_str()), ("image/png", "iVBORw0KGgo="));
        let refused = made(json!({"type": "image", "mimeType": "image/svg+xml", "data": "PHN2Zz4="}));
        assert!(matches!(&refused, Some(UiEvent::Note { text, .. }) if text == "The AI made a picture that this window cannot show."), "{refused:?}");
    }

    #[test]
    fn changed_settings_warnings_are_said_once_in_plain_words() {
        let Some(UiEvent::Note { tone, text, .. }) = project_raw(&notification(json!({"type": "config_warnings_changed"}))) else { panic!("a line") };
        assert_eq!((tone.as_str(), text.as_str()), ("warning", "The warnings about your model settings have changed. Check the models and providers in Settings."));
    }

    #[test]
    fn an_approval_hides_a_secret_named_in_the_calls_arguments() {
        let ctx = crate::display_path::MaskContext::with_home(std::path::Path::new("/work"), None);
        for args in [r#"{"password": {"now": "plantedvalue"}}"#, r#"{"env":[{"name":"API_KEY","value":"plantedvalue"}]}"#, r#"{"argv":["--token","plantedvalue"]}"#, "{\n  \"cookie\": \"plantedvalue\"\n}"] {
            let dialog = Dialog::Approval { tool: "mcp__a_b".into(), detail: format!("Allow tool: mcp__a_b\nOrigin: MCP server tool\nArguments: {args}"), options: vec![], tool_call_id: None, card: None };
            let shown = serde_json::to_string(&dialog.masked(&ctx)).unwrap();
            assert!(!shown.contains("plantedvalue"), "{shown}");
            assert!(shown.contains("Origin: MCP server tool"), "the rest of the question stays: {shown}");
        }
    }
}
