//! A permanent, content-free trail of every dialog (approval card, question, form) in the app's own log, so that who answered an approval, and
//! when, can always be read afterwards. A line names the dialog's id, its kind, the tool, how many options it had and the engine's timeout; for an
//! answer it names who answered (the person's window, or the host itself at arrival under the permission mode), what kind of answer, the option
//! label for an approval, and the seconds since the dialog was shown. Never the command, path, text or arguments.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

use crate::ui_event::{Dialog, DialogAnswer};

type Sink = Box<dyn Fn(&str) + Send + Sync>;
static SINK: OnceLock<Sink> = OnceLock::new();
static SHOWN: Mutex<Option<HashMap<String, Instant>>> = Mutex::new(None);

/// Where the lines go (the app's own log). Set once at start; without it nothing is written.
pub fn set_sink(sink: impl Fn(&str) + Send + Sync + 'static) {
    let _ = SINK.set(Box::new(sink)); // ignored: the first one stays, as promised above
}

/// One line in the app's own log.
pub(crate) fn write(line: String) {
    if let Some(sink) = SINK.get() {
        sink(&line);
    }
}

/// The kind word, the tool (approvals only), the option count and the engine's timeout, of a dialog.
pub fn describe(dialog: &Dialog) -> (&'static str, Option<&str>, usize, Option<u64>) {
    match dialog {
        Dialog::Approval { tool, options, .. } => {
            ("approval", Some(tool.as_str()), options.len(), None)
        }
        Dialog::Select { options, .. } => ("select", None, options.len(), None),
        Dialog::Confirm { .. } => ("confirm", None, 2, None),
        Dialog::Input { .. } => ("input", None, 0, None),
        Dialog::Editor { .. } => ("editor", None, 0, None),
        Dialog::Ask {
            questions,
            timeout_ms,
        } => ("ask", None, questions.len(), *timeout_ms),
        Dialog::Form { .. } => ("form", None, 0, None),
        Dialog::Team { helpers, .. } => ("team plan", None, helpers.len(), None),
    }
}

/// The line for a dialog that reached the host.
pub fn shown_line(id: &str, dialog: &Dialog) -> String {
    let (kind, tool, options, timeout) = describe(dialog);
    format!(
        "dialog shown id={id} kind={kind}{} options={options}{}",
        tool.map(|t| format!(" tool={t}")).unwrap_or_default(),
        timeout
            .map(|t| format!(" engine-timeout-ms={t}"))
            .unwrap_or_default()
    )
}

/// The word for what kind of answer was given, and the label when the answer is an approval's option (the labels are the engine's fixed words).
pub fn answer_kind(answer: &DialogAnswer) -> &'static str {
    match answer {
        DialogAnswer::Value { .. } => "value",
        DialogAnswer::Confirm { confirmed: true } => "confirm-yes",
        DialogAnswer::Confirm { confirmed: false } => "confirm-no",
        DialogAnswer::Cancel => "cancel",
        DialogAnswer::Data { .. } => "data",
        DialogAnswer::Answers { .. } => "answers",
    }
}

/// The line for an answer from the person's window. `label` is shown only for approvals; `changed_to` when the product's own controls turned a yes into a no.
pub fn window_answer_line(
    id: &str,
    kind: &str,
    label: Option<&str>,
    changed_to: Option<&str>,
    after_ms: Option<u128>,
    how: Option<&str>,
) -> String {
    format!(
        "dialog answered by the window id={id} answer={kind}{}{} after={}{}",
        label.map(|l| format!(" label={l:?}")).unwrap_or_default(),
        changed_to
            .map(|l| format!(" product-control-changed-to={l:?}"))
            .unwrap_or_default(),
        after_ms.map_or("unknown".to_owned(), |ms| format!(
            "{}.{:03}s",
            ms / 1000,
            ms % 1000
        )),
        how.map(|h| format!(
            " | {}",
            h.chars()
                .filter(|c| !c.is_control())
                .take(240)
                .collect::<String>()
        ))
        .unwrap_or_default()
    )
}

/// The line for an answer the host gave itself when the dialog arrived.
pub fn host_answer_line(id: &str, why: &str, mode: &str, label: &str) -> String {
    format!("dialog answered by the host at arrival id={id} why={why} mode={mode} label={label:?}")
}

/// The line for a dialog the engine closed (cancelled, expired, or the turn ended).
pub fn closed_line(id: &str, after_ms: Option<u128>) -> String {
    format!(
        "dialog closed by the engine id={id} after={}",
        after_ms.map_or("unknown".to_owned(), |ms| format!(
            "{}.{:03}s",
            ms / 1000,
            ms % 1000
        ))
    )
}

fn elapsed(id: &str, remove: bool) -> Option<u128> {
    let mut guard = SHOWN.lock().ok()?;
    let map = guard.as_mut()?;
    let at = if remove {
        map.remove(id)
    } else {
        map.get(id).copied()
    }?;
    Some(at.elapsed().as_millis())
}

/// The first request of a chat is over 40,000 tokens: how large, and how much of it is the system's words and the tools.
pub(crate) fn large_first(sizes: &str) {
    write(format!("large first request: {sizes}"));
}

/// A line about a question the host did not believe.
pub(crate) fn note(words: &str) {
    write(format!("dialog note: {words}"));
}

pub(crate) fn shown(id: &str, dialog: &Dialog) {
    if let Ok(mut guard) = SHOWN.lock() {
        let map = guard.get_or_insert_with(HashMap::new);
        if map.len() > 256 {
            map.clear();
        }
        map.insert(id.to_owned(), Instant::now());
    }
    write(shown_line(id, dialog));
}

/// A yes that no real press on its card stands behind (see `Engine::answer_dialog_pressed`).
pub(crate) fn not_taken(id: &str, how: Option<&str>) {
    let how = how.map(|h| format!(" | {}", h.chars().filter(|c| !c.is_control()).take(240).collect::<String>())).unwrap_or_default();
    write(format!("dialog answer NOT taken id={id}: no press on this card, after its first moment, stands behind it{how}"));
}

pub(crate) fn window_answered(
    id: &str,
    answer: &DialogAnswer,
    approval: bool,
    final_value: Option<&str>,
    how: Option<&str>,
) {
    let (kind, label) = match answer {
        DialogAnswer::Value { value } if approval => ("value", Some(value.as_str())),
        other => (answer_kind(other), None),
    };
    let changed = match (answer, final_value) {
        (DialogAnswer::Value { value }, Some(f)) if approval && f != value => Some(f),
        _ => None,
    };
    write(window_answer_line(
        id,
        kind,
        label,
        changed,
        elapsed(id, true),
        how,
    ));
}

pub(crate) fn host_answered(id: &str, why: &str, mode: &str, label: &str) {
    write(host_answer_line(id, why, mode, label));
}

pub(crate) fn closed(id: &str) {
    write(closed_line(id, elapsed(id, true)));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn approval() -> Dialog {
        Dialog::Approval {
            tool: "write".into(),
            detail: "Allow tool: write\nPath: /Users/zed_user/secret.txt".into(),
            options: vec!["Approve Once".into(), "Deny".into()],
            tool_call_id: Some("call_1".into()),
            card: None,
        }
    }

    #[test]
    fn a_shown_line_names_the_kind_tool_and_option_count_and_nothing_of_the_request() {
        let line = shown_line("7", &approval());
        assert_eq!(line, "dialog shown id=7 kind=approval tool=write options=2");
        assert!(
            !line.contains("secret") && !line.contains("zed_user"),
            "{line}"
        );
        let ask = Dialog::Ask {
            questions: vec![],
            timeout_ms: Some(30_000),
        };
        assert_eq!(
            shown_line("8", &ask),
            "dialog shown id=8 kind=ask options=0 engine-timeout-ms=30000"
        );
        assert_eq!(
            shown_line(
                "9",
                &Dialog::Confirm {
                    timeout_ms: None,
                    kind: None,
                    title: "Install?".into(),
                    message: "secret words".into()
                }
            ),
            "dialog shown id=9 kind=confirm options=2"
        );
    }

    #[test]
    fn an_answer_line_says_who_what_and_how_long_after() {
        assert_eq!(
            window_answer_line("7", "value", Some("Approve Once"), None, Some(2_345), None),
            "dialog answered by the window id=7 answer=value label=\"Approve Once\" after=2.345s"
        );
        assert_eq!(
            window_answer_line("7", "value", Some("Approve Once"), Some("Deny"), Some(10), None),
            "dialog answered by the window id=7 answer=value label=\"Approve Once\" product-control-changed-to=\"Deny\" after=0.010s"
        );
        assert_eq!(
            window_answer_line("8", "cancel", None, None, None, None),
            "dialog answered by the window id=8 answer=cancel after=unknown"
        );
        assert_eq!(
            window_answer_line("7", "value", Some("Approve"), None, Some(129_004), Some("via=click trusted=true detail=0 target=\"Yes, do it\"")),
            "dialog answered by the window id=7 answer=value label=\"Approve\" after=129.004s | via=click trusted=true detail=0 target=\"Yes, do it\""
        );
        assert_eq!(
            host_answer_line("9", "file change in the project", "Auto", "Approve Once"),
            "dialog answered by the host at arrival id=9 why=file change in the project mode=Auto label=\"Approve Once\""
        );
        assert_eq!(
            closed_line("7", Some(129_000)),
            "dialog closed by the engine id=7 after=129.000s"
        );
    }

    #[test]
    fn only_an_approvals_label_is_written_other_answers_are_only_a_kind() {
        let sink_lines = std::sync::Arc::new(Mutex::new(Vec::<String>::new()));
        let seen = sink_lines.clone();
        set_sink(move |l| seen.lock().unwrap().push(l.to_owned()));
        shown("t1", &approval());
        window_answered(
            "t1",
            &DialogAnswer::Value {
                value: "Approve Once".into(),
            },
            true,
            Some("Approve Once"),
            Some("via=click"),
        );
        window_answered(
            "t2",
            &DialogAnswer::Value {
                value: "my password is hunter2".into(),
            },
            false,
            None,
            None,
        );
        let all = sink_lines.lock().unwrap().join("\n");
        assert!(all.contains("label=\"Approve Once\""), "{all}");
        assert!(!all.contains("hunter2"), "{all}");
        assert!(all.contains("answer=value after="), "{all}");
    }
}
