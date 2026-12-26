//! The host's answer to the engine's `edit` and `write` approvals, anywhere the person's account can reach (owner rule, 20 Dec 2026: no folder limit).
//! Refused only by the product controls: a read-only chat, Pause AI, or an ended product licence (plain words, no card). Otherwise the mode decides, as
//! in omp: acting on its own goes through, asking before changes shows the engine's own prompt. A copy of each file is kept before the change so
//! Undo can put it back; the copy is an extra, never a condition: a copy that cannot be made does not stop or delay the change.

use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::{
    approval::{self, Decision, FileRow, PermissionMode, Permissions, file_rows, tool_of_prompt},
    file_change::{Named, Places, Sought},
    govern::PAUSED_TO_AI,
    queue::EventSender,
    ui_event::{AskAnswerIn, AskQuestionView, Dialog, DialogAnswer, UiEvent, plain_text},
};

/// What kind of answer a question takes, besides a no.
#[derive(Debug, Clone)]
pub(crate) enum Takes {
    /// One of its options.
    Option,
    YesNo,
    /// What the person types.
    Text,
    Form,
    Picks(Vec<AskQuestionView>),
}

/// What an open question remembers.
#[derive(Debug, Clone)]
pub(crate) struct Pending {
    pub takes: Takes,
    pub options: Vec<String>,
    pub approval: bool,
    pub files: Option<FilePending>,
    /// The Team mode plan card this question is.
    pub plan: Option<PlanAsk>,
    /// Answers a question form came with that the person sees masked.
    pub prefilled: Vec<crate::form_mask::Prefilled>,
    /// When the question went to the window, by this program's own clock. An open question is sent once; whoever sends one again must start this anew.
    pub since: std::time::Instant,
}

#[derive(Debug, Clone)]
pub(crate) struct PlanAsk {
    pub asked: u32,
    pub approve: String,
    pub deny: String,
}

impl Pending {
    pub fn plain(options: Vec<String>, approval: bool) -> Self {
        Self { takes: Takes::Option, options, approval, files: None, plan: None, prefilled: Vec::new(), since: std::time::Instant::now() }
    }

    /// The question as it goes to the window.
    pub fn of(dialog: &Dialog) -> Self {
        let takes = match dialog {
            Dialog::Approval { options, .. } => return Self::plain(options.clone(), true),
            Dialog::Select { options, .. } => return Self::plain(options.clone(), false),
            Dialog::Team { .. } => Takes::Option,
            Dialog::Confirm { .. } => Takes::YesNo,
            Dialog::Input { .. } | Dialog::Editor { .. } => Takes::Text,
            Dialog::Form { .. } => Takes::Form,
            Dialog::Ask { questions, .. } => Takes::Picks(questions.clone()),
        };
        Self { takes, ..Self::plain(Vec::new(), false) }
    }

    /// Whether this answer is a no to this very question, which needs no press. In a question that asks for no permission "Deny" is a choice like any other.
    pub fn is_no(&self, answer: &crate::DialogAnswer) -> bool {
        match answer {
            crate::DialogAnswer::Cancel | crate::DialogAnswer::Confirm { confirmed: false } => true,
            crate::DialogAnswer::Value { value } => self.approval && self.options.iter().any(|o| approval::is_deny(o) && (o == value || plain_text(o) == *value)),
            _ => false,
        }
    }

    /// The answer in the question's own words, or `None` when the question does not take it. Whatever a window sends, an answer is one of the question's own
    /// kind, and of a list only what stands on it. The window saw the words without hidden characters; the engine is answered with its own. What a person
    /// types stays as typed. A no is taken from anywhere. The Team mode plan takes the words of its own buttons, not those of the engine's question under it.
    pub fn own_answer(&self, answer: DialogAnswer) -> Option<DialogAnswer> {
        use DialogAnswer as A;
        match (&self.takes, answer) {
            (_, A::Cancel) => Some(A::Cancel),
            (Takes::YesNo, answer @ A::Confirm { .. }) => Some(answer),
            (_, A::Confirm { confirmed: false }) => Some(A::Cancel),
            (_, A::Value { value }) if self.plan.is_some() => crate::team::Run::is_answer(&value).then_some(A::Value { value }),
            (Takes::Option, A::Value { value }) => only(self.options.iter(), &value, self.approval).map(|value| A::Value { value }),
            (Takes::Text, answer @ A::Value { .. }) | (Takes::Form, answer @ A::Data { .. }) => Some(answer),
            (Takes::Picks(asked), A::Answers { answers }) => own_picks(asked, answers).map(|answers| A::Answers { answers }),
            _ => None,
        }
    }
}

/// Why an answer stayed outside; the question then stands as before.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum NotTaken {
    Gone,
    NoPress,
    NotItsOwn,
}

/// Takes an open question off the list together with its answer. All of it is looked at on the one entry that is taken: an engine may close a question and
/// ask another under its number, so between a look and a second one it can be another card. `press`: for the window's answers, which need one unless they are a no.
pub(crate) fn take(waiting: &mut std::collections::HashMap<String, Pending>, id: &str, answer: DialogAnswer, press: Option<Option<crate::Press>>) -> Result<(Pending, DialogAnswer), NotTaken> {
    let card = waiting.get(id).ok_or(NotTaken::Gone)?;
    // How long the card has stood is known here; the window's own word can only make it stricter.
    if let Some(press) = press
        && !card.is_no(&answer)
        && !press.is_some_and(|p| p.counts(card.since.elapsed()))
    {
        return Err(NotTaken::NoPress);
    }
    let answer = card.own_answer(answer).ok_or(NotTaken::NotItsOwn)?;
    Ok((waiting.remove(id).ok_or(NotTaken::Gone)?, answer))
}

/// The one of `offered` a person means who saw `seen`; none when two look like it and are not the same. Two that are the same letter for letter are one word
/// to the engine, whichever was pressed; only for a permission (`strict`) that is not enough.
fn only<'a>(offered: impl Iterator<Item = &'a String>, seen: &str, strict: bool) -> Option<String> {
    let all: Vec<_> = offered.collect();
    let at = all.iter().position(|o| *o == seen || plain_text(o) == seen)?;
    let (first, look) = (all[at], looks(all[at]));
    all.iter().enumerate().all(|(n, o)| n == at || looks(o) != look || (!strict && *o == first)).then(|| first.clone())
}

/// A word as it looks on a button: without what a person can't see, and without what ends it in blank space.
fn looks(text: &str) -> String {
    let unseen = |c: char| {
        matches!(c, '\u{AD}' | '\u{34F}' | '\u{61C}' | '\u{115F}' | '\u{1160}' | '\u{180E}' | '\u{2060}'..='\u{2064}' | '\u{3164}' | '\u{FE00}'..='\u{FE0E}' | '\u{FFA0}' | '\u{E0000}'..='\u{E01EF}')
    };
    plain_text(text).replace(unseen, "").trim_end().to_owned()
}

/// Every question asked is answered once and no other; one pick, or the person's own words, where one is asked for.
fn own_picks(asked: &[AskQuestionView], answers: Vec<AskAnswerIn>) -> Option<Vec<AskAnswerIn>> {
    if answers.len() != asked.len() {
        return None;
    }
    let mut answers = answers;
    asked
        .iter()
        .map(|q| {
            let mut answer = answers.remove(answers.iter().position(|a| a.id == q.id)?);
            let typed = answer.custom_input.as_ref().is_some_and(|c| !c.trim().is_empty());
            answer.selected_options = answer.selected_options.iter().map(|seen| only(q.options.iter().map(|o| &o.label), seen, false)).collect::<Option<_>>()?;
            let picks = &answer.selected_options;
            let twice = picks.iter().any(|p| picks.iter().filter(|o| *o == p).count() > q.options.iter().filter(|o| o.label == *p).count());
            (!twice && (q.multi || picks.len() + usize::from(typed) == 1)).then_some(answer)
        })
        .collect()
}

/// Two answers on this card would look the same to a person and are not the same to the engine, so nobody could say which one was meant: it is not shown. A
/// permission is not shown with two of the same either.
pub(crate) fn unclear(dialog: &Dialog) -> bool {
    let alike = |words: Vec<&String>, strict: bool| {
        let mut seen = std::collections::HashMap::new();
        words.into_iter().any(|w| seen.insert(looks(w), w).is_some_and(|before| strict || before != w))
    };
    match dialog {
        Dialog::Approval { options, .. } => alike(options.iter().collect(), true),
        Dialog::Select { options, .. } => alike(options.iter().collect(), false),
        Dialog::Ask { questions, .. } => alike(questions.iter().map(|q| &q.id).collect(), true) || questions.iter().any(|q| alike(q.options.iter().map(|o| &o.label).collect(), false)),
        _ => false,
    }
}

#[derive(Debug, Clone)]
pub(crate) struct FilePending {
    pub call_id: String,
    /// For each file the step names, the places it can be at (none at all when one of them is not known).
    pub resolved: Vec<Vec<PathBuf>>,
}

pub(crate) enum Outcome {
    /// Not a file change the host reads in full: the usual rules go on.
    NotMine,
    Answer(String),
    /// `undoable`: a copy can be kept, so Undo will be offered.
    Ask { undoable: bool, files: FilePending },
}

/// Why the AI may not change anything right now, in plain words, or `None`: the product controls only.
pub(crate) fn why_not(permissions: &Permissions) -> Option<&'static str> {
    let gov = permissions.governance();
    if gov.read_only {
        Some(PAUSED_TO_AI)
    } else if let Some(message) = gov.product_lapse_message() {
        Some(message)
    } else if permissions.effective_mode() == PermissionMode::Plan {
        Some("This chat is read-only, so nothing was changed. You can still look and plan.")
    } else {
        None
    }
}

/// `remembered`: the person already approved this tool for the session.
#[allow(clippy::too_many_arguments)]
pub(crate) fn gate(
    permissions: &Permissions,
    project: &Path,
    detail: &str,
    options: &[String],
    call_id: Option<&str>,
    args: Option<&Value>,
    remembered: bool,
    // They said yes to this very call on the hook's card.
    yes: bool,
    // Where the hook found this call's files.
    mut places: Places,
    output: &EventSender,
) -> Outcome {
    let Some(tool) = tool_of_prompt(detail).filter(|t| approval::FILE_TOOLS.contains(t)) else { return Outcome::NotMine };
    let Some(rows) = file_rows(detail) else { return Outcome::NotMine };
    let names: Vec<Named> = rows.iter().flat_map(FileRow::paths).map(|name| Named { name: name.to_owned(), sought: Sought::ByItsEnd }).collect();
    places.look(tool, project, &names);
    let words = crate::file_change::describe(&rows, args, detail, project, &places);
    let decided = |outcome: &str, text: &str| {
        output.send(UiEvent::Decision { suite_id: String::new(), tool: tool.to_owned(), outcome: outcome.to_owned(), text: text.to_owned() });
    };
    // Of a change whose place is not known no copy can be kept.
    let resolved: Option<Vec<Vec<PathBuf>>> = names.iter().map(|n| places.of(&n.name).map(<[PathBuf]>::to_vec)).collect();
    let pending = FilePending { call_id: call_id.unwrap_or("call").to_owned(), resolved: resolved.unwrap_or_default() };
    let mut decision = approval::decide(permissions.effective_mode(), detail, options);
    // A session yes covers plain files only: a target that is no file (`ssh://`, `proc://`) is a different kind of write to the engine too.
    if decision == Decision::Ask
        && (yes || (remembered && places.plain()))
        && let Some(once) = approval::once_label(options)
    {
        decision = Decision::Approve(once.clone());
    }
    match decision {
        Decision::Deny(label) => Outcome::Answer(label),
        Decision::Approve(label) => {
            if let Some(said) = keep_copy(permissions, &pending) {
                output.send(said);
            }
            decided("changed", &words);
            Outcome::Answer(label)
        }
        Decision::Ask => {
            if approval::once_label(options).is_none() {
                return Outcome::NotMine;
            }
            decided("asked the person", &words);
            let undoable = can_undo(permissions, &pending);
            Outcome::Ask { undoable, files: pending }
        }
    }
}

fn can_undo(permissions: &Permissions, f: &FilePending) -> bool {
    permissions.governance().profile.is_some() && !f.resolved.is_empty() && f.resolved.iter().all(|places| crate::file_change::can_copy(places))
}

/// Forgets the copy of a call that did not run after all.
pub(crate) fn drop_copy(permissions: &Permissions, call_id: &str) {
    if let Some(profile) = permissions.governance().profile {
        crate::file_change::forget(&profile, call_id);
    }
}

/// Keeps the copy Undo uses, at the moment of the yes. Best effort and silent: nothing here can refuse or delay the change.
/// `Some`: there is none, in the words for the person.
#[must_use]
pub(crate) fn keep_copy(permissions: &Permissions, f: &FilePending) -> Option<UiEvent> {
    let mut files: Vec<PathBuf> = Vec::new();
    for place in f.resolved.iter().flatten() {
        if !files.contains(place) {
            files.push(place.clone());
        }
    }
    let kept = can_undo(permissions, f) && permissions.governance().profile.is_some_and(|profile| crate::file_change::snapshot(&profile, &f.call_id, &files).is_ok());
    (!kept).then(|| {
        let mut names: Vec<String> = files.iter().filter_map(|p| p.file_name()).map(|n| n.to_string_lossy().into_owned()).collect();
        names.dedup();
        let what = names.join(", ");
        let what = if what.is_empty() { "what this changes".to_owned() } else { crate::redact::redact(&what) };
        UiEvent::Notice { message: format!("No copy of {what} could be kept, so this change cannot be undone.") }
    })
}

#[cfg(test)]
mod answer_tests {
    use super::*;
    use crate::ui_event::AskOptionView;

    fn value(v: &str) -> DialogAnswer {
        DialogAnswer::Value { value: v.into() }
    }
    fn list(options: &[&str], approval: bool) -> Pending {
        Pending::plain(options.iter().map(|o| (*o).to_owned()).collect(), approval)
    }
    fn question(id: &str, multi: bool, options: &[&str]) -> AskQuestionView {
        let options = options.iter().map(|o| AskOptionView { label: (*o).into(), description: None, preview: None }).collect();
        AskQuestionView { id: id.into(), question: "?".into(), header: None, multi, recommended: None, options }
    }
    fn picked(id: &str, picks: &[&str], typed: Option<&str>) -> AskAnswerIn {
        AskAnswerIn { id: id.into(), selected_options: picks.iter().map(|p| (*p).into()).collect(), custom_input: typed.map(Into::into) }
    }

    #[test]
    fn a_permission_takes_its_own_words_and_without_any_only_a_no() {
        let card = list(&["Approve", "Den\u{200B}y"], true);
        assert_eq!(card.own_answer(value("Approve")), Some(value("Approve")));
        assert_eq!(card.own_answer(value("Deny")), Some(value("Den\u{200B}y")), "the engine is told its own spelling");
        for wrong in ["approve", "Approve ", "", "Approve bash for this session"] {
            assert_eq!(card.own_answer(value(wrong)), None, "{wrong}");
        }
        let bare = list(&[], true);
        for yes in [value("Approve"), value(""), DialogAnswer::Confirm { confirmed: true }, DialogAnswer::Answers { answers: vec![] }] {
            assert_eq!(bare.own_answer(yes.clone()), None, "{yes:?}");
        }
        for no in [DialogAnswer::Cancel, DialogAnswer::Confirm { confirmed: false }] {
            assert_eq!(bare.own_answer(no), Some(DialogAnswer::Cancel));
        }
    }

    /// The engine closes a question and asks another under its number while the answer comes in: a press measured on the old card never answers the new one.
    #[test]
    fn a_press_on_the_card_before_never_answers_the_one_that_took_its_number() {
        use std::{collections::HashMap, sync::Mutex, time::{Duration, Instant}};
        let old = || Pending { since: Instant::now().checked_sub(Duration::from_secs(5)).unwrap(), ..list(&["Approve", "Deny"], true) };
        let press = Some(Some(crate::Press { trusted: true, shown_for_ms: 5000, ago_ms: 1 }));
        let waiting = Mutex::new(HashMap::from([("x".to_owned(), old())]));
        let (mut taken, mut done) = (0, false);
        std::thread::scope(|s| {
            let engine = s.spawn(|| {
                for n in 0..500 {
                    let next = if n % 2 == 0 { list(&["Approve", "Deny"], true) } else { old() };
                    waiting.lock().unwrap().insert("x".into(), next);
                    std::thread::yield_now();
                }
            });
            while !done {
                done = engine.is_finished();
                if let Ok((card, _)) = take(&mut waiting.lock().unwrap(), "x", value("Approve"), press) {
                    taken += 1;
                    assert!(card.since.elapsed() >= Duration::from_secs(4), "a card in its first moment was answered");
                }
            }
        });
        assert!(taken > 0, "nothing was taken, so this shows nothing");
        let one = |press| take(&mut HashMap::from([("x".to_owned(), list(&["Approve", "Deny"], true))]), "x", value("Approve"), press).map(|_| ());
        assert_eq!((one(press), one(Some(None)), one(None)), (Err(NotTaken::NoPress), Err(NotTaken::NoPress), Ok(())));
        assert!(take(&mut HashMap::from([("x".to_owned(), list(&["Approve", "Deny"], true))]), "x", value("Deny"), Some(None)).is_ok(), "a no needs no press");
        assert_eq!(take(&mut HashMap::new(), "x", value("Deny"), None).map(|_| ()), Err(NotTaken::Gone));
    }

    #[test]
    fn the_plan_card_takes_only_the_words_of_its_own_buttons() {
        let card = Pending { plan: Some(PlanAsk { asked: 2, approve: "Approve".into(), deny: "Deny".into() }), ..list(&["Approve", "Approve task for this session", "Deny"], true) };
        for own in ["start", "start:1", "start:12", "change:only one helper"] {
            assert_eq!(card.own_answer(value(own)), Some(value(own)));
        }
        for wrong in ["Approve", "Approve task for this session", "Approve bash for this session", "Deny", "Start", "start ", "start:", "start:0", "start:-1", "start:+1", "start:two", "start:1 ", "change:", "change: ", ""] {
            assert_eq!(card.own_answer(value(wrong)), None, "{wrong:?}");
        }
        assert_eq!(card.own_answer(DialogAnswer::Cancel), Some(DialogAnswer::Cancel));
    }

    #[test]
    fn a_card_on_which_two_answers_look_the_same_is_unclear_and_neither_is_taken() {
        for (options, same) in [(["Keep it", "Keep\u{200B} it", "Other"], false), (["Keep\u{202E} it", "Keep\u{200B} it", "Other"], false), (["Keep it", "Keep it", "Other"], true)] {
            let words: Vec<String> = options.iter().map(|o| (*o).into()).collect();
            let card = Dialog::Approval { tool: "write".into(), detail: String::new(), options: words.clone(), tool_call_id: None, card: None };
            assert!(unclear(&card) && list(&options, true).own_answer(value("Keep it")).is_none(), "a permission: {options:?}");
            // The same letter for letter is one word to the engine: a list with it stays answerable.
            let choice = Dialog::Select { title: String::new(), options: words, details: vec![], initial_index: None, marker: None, checked: vec![], markable: None, kind: None, parts: None, timeout_ms: None, to: None };
            assert_eq!((unclear(&choice), list(&options, false).own_answer(value("Keep it"))), (!same, same.then(|| value("Keep it"))), "a list: {options:?}");
        }
        let double = Dialog::Ask { questions: vec![question("a", true, &["One", "One", "Two"])], timeout_ms: None };
        let answer = |picks: &[&str]| Pending::of(&double).own_answer(DialogAnswer::Answers { answers: vec![picked("a", picks, None)] });
        assert!(!unclear(&double) && answer(&["One", "One"]).is_some() && answer(&["Two", "Two"]).is_none());
        assert!(unclear(&Dialog::Ask { questions: vec![question("a", false, &["One", "On\u{200B}e"])], timeout_ms: None }));
        assert!(!unclear(&Dialog::Ask { questions: vec![question("a", false, &["One", "Two"]), question("b", true, &["One", "Two"])], timeout_ms: None }), "two questions may offer the same");
    }

    #[test]
    fn what_nobody_can_see_makes_no_second_answer() {
        for twin in ["Keep it ", "Keep it\t", "Keep it\n", "Keep it\u{A0}", "Keep it\u{2060}", "Keep\u{AD} it", "Keep\u{34F} it", "Keep it\u{FE00}", "Keep it\u{FE0E}", "Keep it\u{3164}", "Keep it\u{E0020}"] {
            for options in [["Keep it", twin, "Other"], [twin, "Keep it", "Other"]] {
                let words: Vec<String> = options.iter().map(|o| (*o).into()).collect();
                let choice = Dialog::Select { title: String::new(), options: words.clone(), details: vec![], initial_index: None, marker: None, checked: vec![], markable: None, kind: None, parts: None, timeout_ms: None, to: None };
                let card = Dialog::Approval { tool: "write".into(), detail: String::new(), options: words, tool_call_id: None, card: None };
                assert!(unclear(&choice) && unclear(&card), "{options:?}");
                for permission in [false, true] {
                    assert!(list(&options, permission).own_answer(value("Keep it")).is_none() && list(&options, permission).own_answer(value(twin)).is_none(), "{options:?}");
                    assert!(list(&options, permission).own_answer(value("Other")).is_some());
                }
            }
        }
        // What can be told apart stays: a step to the right, another blank inside, a coloured heart.
        for options in [["one", "  one", "Other"], ["a b", "a  b", "Other"], ["\u{2764}", "\u{2764}\u{FE0F}", "Other"]] {
            assert!(list(&options, false).own_answer(value(options[1])).is_some(), "{options:?}");
        }
        assert_eq!(list(&["Only one ", "Other"], false).own_answer(value("Only one ")), Some(value("Only one ")), "blank space alone is no fault");
    }

    #[test]
    fn each_kind_of_question_takes_its_own_kind_of_answer() {
        let title = String::new;
        let answers = || [value("typed\u{200B} words"), DialogAnswer::Confirm { confirmed: true }, DialogAnswer::Data { data: Default::default() }, DialogAnswer::Answers { answers: vec![picked("a", &["One"], None)] }];
        for (own, dialog) in [
            (0, Dialog::Input { title: title(), placeholder: None, secret: false, timeout_ms: None }),
            (0, Dialog::Editor { title: title(), prefill: title(), enter_sends: false }),
            (1, Dialog::Confirm { title: title(), message: title(), kind: Some("folder".into()), timeout_ms: None }),
            (2, Dialog::Form { html: title(), timeout_ms: None }),
            (3, Dialog::Ask { questions: vec![question("a", false, &["One", "Two"])], timeout_ms: None }),
        ] {
            let pending = Pending::of(&dialog);
            for (n, answer) in answers().into_iter().enumerate() {
                assert_eq!(pending.own_answer(answer.clone()), (n == own).then_some(answer), "{dialog:?}");
            }
            assert_eq!(pending.own_answer(DialogAnswer::Cancel), Some(DialogAnswer::Cancel));
        }
        let folder = Pending::of(&Dialog::Confirm { title: title(), message: title(), kind: None, timeout_ms: None });
        assert_eq!(folder.own_answer(DialogAnswer::Confirm { confirmed: false }), Some(DialogAnswer::Confirm { confirmed: false }));
    }

    #[test]
    fn a_question_set_takes_what_it_offers_once_for_each_question() {
        let asked = Pending::of(&Dialog::Ask { questions: vec![question("size", false, &["Small", "La\u{200B}rge"]), question("extras", true, &["Chart", "Table"])], timeout_ms: None });
        let take = |size: AskAnswerIn, extras: AskAnswerIn| asked.own_answer(DialogAnswer::Answers { answers: vec![size, extras] });
        let none = || picked("extras", &[], None);
        assert_eq!(take(picked("size", &["Large"], None), none()), Some(DialogAnswer::Answers { answers: vec![picked("size", &["La\u{200B}rge"], None), none()] }));
        assert!(take(picked("size", &[], Some("my own")), picked("extras", &["Chart", "Table"], Some("and more"))).is_some(), "a person's own words");
        for (size, extras) in [
            (picked("size", &["Huge"], None), none()),
            (picked("size", &["Small", "Large"], None), none()),
            (picked("size", &["Small"], Some("and my own")), none()),
            (picked("size", &[], None), none()),
            (picked("other", &["Small"], None), none()),
            (picked("size", &["Small"], None), picked("size", &["Small"], None)),
            (picked("size", &["Small"], None), picked("extras", &["Chart", "Chart"], None)),
        ] {
            assert_eq!(take(size.clone(), extras.clone()), None, "{size:?} {extras:?}");
        }
        assert_eq!(asked.own_answer(DialogAnswer::Answers { answers: vec![] }), None);
    }
}
