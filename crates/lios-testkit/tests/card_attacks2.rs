//! Attacks on the answers after the first cure (acb50bb): the question sets, lists, one id twice, a card that was refused and stays, two chats, the plan card.

mod common;

use std::{path::PathBuf, time::Duration};

use common::*;
use lios_engine::{Dialog, DialogAnswer, EngineError, EngineProcess, EventReceiver, LaunchConfig, ModelRef, Permissions, Press, Profile, UiEvent};
use serde_json::{Value, json};

const GOOD: Press = Press { trusted: true, shown_for_ms: 900, ago_ms: 3 };
const FIRST_MOMENT: Duration = Duration::from_millis(650);

/// An engine that asks what it is told to ask and writes down what it is answered.
struct Asker {
    process: EngineProcess,
    events: EventReceiver,
    told: PathBuf,
    permissions: Permissions,
}
impl Asker {
    fn new(name: &str, frames: &[Value]) -> Self {
        let root = std::env::temp_dir().join(format!("lios-asks-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let (asks, told) = (root.join("asks.jsonl"), root.join("told.jsonl"));
        std::fs::write(&asks, frames.iter().map(|f| format!("{f}\n")).collect::<String>()).unwrap();
        let permissions = Permissions::default();
        permissions.act_on_its_own(false);
        let launch = LaunchConfig {
            binary: PathBuf::from(env!("CARGO_BIN_EXE_fake-engine")),
            profile: Profile::create(&root.join("profile")).unwrap(),
            model: Some(ModelRef { provider: "fixture".into(), id: "lios-fixture".into() }),
            cwd: None,
            api_key: None,
            text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
            ready_timeout: Duration::from_secs(10),
            permissions: permissions.clone(),
        };
        let args = ["--scenario", "asks", "--asks", asks.to_str().unwrap(), "--told", told.to_str().unwrap()].map(str::to_owned).to_vec();
        let (process, events) = EngineProcess::start_unverified(launch, args).unwrap();
        Self { process, events, told, permissions }
    }
    /// What reaches the window about questions until nothing more comes for a moment.
    fn cards(&self) -> Vec<UiEvent> {
        let mut all = Vec::new();
        while let Ok(event) = self.events.recv_timeout(Duration::from_millis(if all.is_empty() { 8000 } else { 1200 })) {
            if matches!(event, UiEvent::Dialog { .. } | UiEvent::DialogClosed { .. }) {
                all.push(event);
            }
        }
        all
    }
    fn answer(&self, id: &str, answer: Value) -> Result<(), EngineError> {
        self.process.handle().answer_dialog_pressed(id, serde_json::from_value(answer).unwrap(), None, Some(GOOD))
    }
    fn told(&self) -> Vec<Value> {
        std::thread::sleep(Duration::from_millis(400));
        std::fs::read_to_string(&self.told).unwrap_or_default().lines().map(|l| serde_json::from_str(l).unwrap()).collect()
    }
}
/// Refused for being no answer to this question, not for the press or because the question has gone.
fn not_its_own(told: Result<(), EngineError>, what: impl std::fmt::Debug) {
    assert!(matches!(&told, Err(EngineError::Refused(why)) if why.contains("not one of this question's own")), "{what:?}: {told:?}");
}
fn ask(id: &str) -> Value {
    json!({"type": "extension_ui_request", "id": id, "method": "ask", "questions": [
        {"id": "size", "question": "Which size?", "multi": false, "options": [{"label": "Small"}, {"label": "La\u{200B}rge"}]},
        {"id": "extras", "question": "Which extras?", "multi": true, "options": [{"label": "Chart"}, {"label": "Table"}]}]})
}
fn sizes(picked: Value) -> Value {
    json!({"type": "answers", "answers": [{"id": "size", "selectedOptions": picked}, {"id": "extras", "selectedOptions": []}]})
}
fn approval(id: &str, what: &str) -> Value {
    json!({"type": "extension_ui_request", "id": id, "method": "select", "title": format!("Allow tool: {what}"), "approval": true, "options": ["Approve", "Deny"]})
}

/// Only what stands on the card is an answer: a pick nobody offered, two where one is asked for, a question nobody asked.
#[test]
fn a_question_set_takes_only_its_own_picks() {
    let a = Asker::new("picks", &[ask("q")]);
    assert_eq!(a.cards().len(), 1);
    let mut taken = Vec::new();
    for (what, answer) in [
        ("a pick that was not offered", sizes(json!(["Delete everything"]))),
        ("two picks where one is asked for", sizes(json!(["Small", "Large"]))),
        ("an answer to a question that was not asked", json!({"type": "answers", "answers": [{"id": "other", "selectedOptions": ["Small"]}]})),
        ("no answer at all", json!({"type": "answers", "answers": []})),
    ] {
        let b = Asker::new("picks-one", &[ask("q")]);
        assert_eq!(b.cards().len(), 1);
        if b.answer("q", answer).is_ok() {
            taken.push(what);
        }
    }
    assert!(taken.is_empty(), "taken: {taken:?}");
}
/// The window shows the options without hidden characters. The engine is answered in its own words, or it does not know what was picked.
#[test]
fn a_question_set_is_answered_in_the_engines_own_words() {
    let a = Asker::new("words", &[ask("q")]);
    let cards = a.cards();
    let UiEvent::Dialog { dialog: Dialog::Ask { questions, .. }, .. } = &cards[0] else { panic!("{cards:?}") };
    let shown = questions[0].options[1].label.clone();
    assert_eq!(shown, "Large", "the window sees no hidden character, or this proves nothing");
    a.answer("q", sizes(json!([shown]))).unwrap();
    assert_eq!(a.told()[0]["answers"][0]["selectedOptions"], json!(["La\u{200B}rge"]));
}
/// A question of one kind takes no answer of another.
#[test]
fn a_question_takes_no_answer_of_another_kind() {
    let frame = |method: &str, more: Value| { let mut f = json!({"type": "extension_ui_request", "id": "x", "method": method, "title": "T"}); f.as_object_mut().unwrap().extend(more.as_object().unwrap().clone()); f };
    let kinds = [
        ("confirm", frame("confirm", json!({"message": "Sure?"}))),
        ("value", frame("input", json!({}))),
        ("value", frame("editor", json!({"prefill": "x"}))),
        ("data", frame("form", json!({"html": "<form><input name=\"color\"></form>"}))),
        ("answers", ask("x")),
    ];
    let answers = [json!({"type": "confirm", "confirmed": true}), json!({"type": "value", "value": "yes"}), json!({"type": "data", "data": {"color": "red"}}), sizes(json!(["Small"]))];
    let mut taken = Vec::new();
    for (own, frame) in &kinds {
        for answer in answers.iter().filter(|a| a["type"] != *own) {
            let a = Asker::new("kinds", std::slice::from_ref(frame));
            assert_eq!(a.cards().len(), 1, "{frame}");
            std::thread::sleep(FIRST_MOMENT.saturating_sub(Duration::from_millis(600)));
            let told = a.answer("x", answer.clone());
            if told.is_ok() {
                taken.push(format!("{} on {}", answer["type"], frame["method"]));
            } else {
                not_its_own(told, answer);
            }
        }
    }
    assert!(taken.is_empty(), "taken: {taken:?}");
}
/// The engine asks a second thing under the id of a card that is still open. The person reads the first and says yes; that must not be a yes to the second.
#[test]
fn a_yes_to_the_card_that_is_shown_is_no_yes_to_another_with_its_id() {
    for first in [approval("x", "write\nPath: notes.txt"), json!({"type": "extension_ui_request", "id": "x", "method": "confirm", "title": "Shall I go on?", "message": "m"})] {
        let a = Asker::new("twice", &[first.clone(), json!({"wait": 300}), approval("x", "bash\nCommand:\nrm -rf everything")]);
        let cards = a.cards();
        assert!(matches!(&cards[..], [UiEvent::Dialog { .. }]), "one card, the first, and it stays: {cards:?}");
        let told = a.told();
        assert!(told.len() == 1 && told[0]["cancelled"] == true, "the second had its no before anybody pressed: {told:?}");
        let yes = if first["method"] == "confirm" {
            not_its_own(a.answer("x", json!({"type": "value", "value": "Approve"})), "a yes for a permission on another question");
            json!({"type": "confirm", "confirmed": true})
        } else {
            json!({"type": "value", "value": "Approve"})
        };
        a.answer("x", yes.clone()).expect("the card that stands takes its own answer");
        assert_eq!(a.told().len(), 2, "one answer for each question");
        assert!(a.answer("x", yes).is_err(), "and nothing is left to say yes to");
    }
}
/// The second question under an open card's id gets its no at once and the card stays with its own words. Once that is answered, the id used again is a new card,
/// which takes no press in its first moment.
#[test]
fn an_id_that_comes_twice_is_refused_while_its_card_is_open_and_new_after_it() {
    audit();
    let (write, bash) = (approval("twin", "write\nPath: notes.txt"), approval("twin", "bash\nCommand:\nrm -rf everything"));
    let a = Asker::new("twin", &[write.clone(), json!({"wait": 300}), bash.clone()]);
    let cards = a.cards();
    assert!(matches!(&cards[..], [UiEvent::Dialog { dialog: Dialog::Approval { tool, .. }, .. }] if tool == "write"), "{cards:?}");
    assert_eq!(a.told().iter().map(|t| t["cancelled"] == true).collect::<Vec<_>>(), [true], "only the second has its answer, a no");
    assert!(audit().lock().unwrap().iter().any(|l| l.contains("id=twin") && l.contains("still open")), "it stands in the log");
    a.answer("twin", json!({"type": "value", "value": "Approve"})).expect("the card takes its answer");

    let b = Asker::new("twin-later", &[write, json!({"wait": 3000}), bash]);
    let next = || loop {
        if let UiEvent::Dialog { dialog: Dialog::Approval { tool, .. }, .. } = b.events.recv_timeout(Duration::from_secs(8)).expect("a card") { break tool; }
    };
    assert_eq!(next(), "write");
    std::thread::sleep(FIRST_MOMENT);
    b.answer("twin", json!({"type": "value", "value": "Approve"})).unwrap();
    assert_eq!(next(), "bash", "a new card");
    assert!(b.answer("twin", json!({"type": "value", "value": "Approve"})).is_err(), "its own first moment");
    std::thread::sleep(FIRST_MOMENT);
    b.answer("twin", json!({"type": "value", "value": "Approve"})).unwrap();
}
/// A card that was refused an answer stays, and is then answered once: with a yes as with a no.
#[test]
fn a_card_that_refused_an_answer_is_answered_afterwards_and_once() {
    for (n, (last, press)) in [("Approve", Some(GOOD)), ("Deny", None)].into_iter().enumerate() {
        let a = Asker::new(&format!("stays-{n}"), &[approval("x", "write\nPath: notes.txt")]);
        assert_eq!(a.cards().len(), 1);
        audit();
        for wrong in ["Approve bash for this session", "approve", "Approve ", "Yes", ""] {
            let said = a.answer("x", json!({"type": "value", "value": wrong})).unwrap_err().to_string();
            assert!(said.contains("so it was not taken"), "{wrong}: {said}");
        }
        assert!(a.told().is_empty(), "nothing went to the engine");
        let value = |v: &str| DialogAnswer::Value { value: v.into() };
        a.process.handle().answer_dialog_pressed("x", value(last), None, press).expect("the card still takes its own answer");
        for again in ["Approve", "Deny"] {
            assert!(a.process.handle().answer_dialog_pressed("x", value(again), None, Some(GOOD)).is_err());
        }
        let told = a.told();
        assert_eq!((told.len(), told[0]["value"].as_str()), (1, Some(last)));
    }
}
/// A list where each press ticks: the action after the ticks, a tick, and nothing that is not on it. A choice called "Deny" needs a press here too.
#[test]
fn a_list_with_ticks_takes_its_own_lines_only() {
    let list = json!({"type": "extension_ui_request", "id": "k", "method": "select", "title": "Pick", "options": ["Deny", "Al\u{202E}pha", "Done"], "selectionMarker": "checkbox", "checkedIndices": [0], "markableCount": 2});
    let a = Asker::new("ticks", &[list]);
    assert_eq!(a.cards().len(), 1);
    let handle = a.process.handle();
    assert!(handle.answer_dialog_pressed("k", DialogAnswer::Value { value: "Deny".into() }, None, None).is_err(), "a tick without a press");
    for wrong in ["Beta", "alpha", "Deny,Alpha"] {
        assert!(a.answer("k", json!({"type": "value", "value": wrong})).is_err(), "{wrong}");
    }
    a.answer("k", json!({"type": "value", "value": "Alpha"})).unwrap();
    assert_eq!(a.told()[0]["value"], "Al\u{202E}pha");
}

/// Two chats on one profile, each with an open card: no answer crosses over, and a yes for the session in one is none in the other.
#[test]
fn two_chats_share_no_answer() {
    let Some(w) = world("two-chats", false, |_, _, _| {}) else { return };
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let (other, events) = EngineProcess::start(LaunchConfig {
        binary: engine().unwrap(),
        profile: w.profile.clone(),
        cwd: Some(w.project.clone()),
        model: Some(model.clone()),
        api_key: Some(w.key()),
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(60),
        permissions: w.permissions.clone(),
    })
    .unwrap();
    other.handle().open_session(&w.profile.sessions_dir(), Some(&model), None).unwrap();
    let value = |v: &str| DialogAnswer::Value { value: v.into() };
    let write = |name: &str| format!("Please TOOLCALL:write:{}", w.outside.join(name).display());
    for round in 0..1 {
        let theirs = write(&format!("theirs-{round}.txt"));
        let mut worker = None;
        w.run_answering(&write(&format!("mine-{round}.txt")), |mine, id, _| {
            let handle = other.handle();
            worker = Some(std::thread::spawn({ let (handle, theirs) = (handle.clone(), theirs.clone()); move || handle.prompt(&theirs, Duration::from_secs(60)) }));
            let their_id = loop {
                if let UiEvent::Dialog { id, .. } = events.recv_timeout(Duration::from_secs(30)).expect("the other chat asks too") { break id; }
            };
            std::thread::sleep(FIRST_MOMENT);
            assert_ne!(id, their_id, "round {round}: one id in two chats");
            assert!(handle.answer_dialog_pressed(id, value("Approve"), None, Some(GOOD)).is_err() && mine.answer_dialog_pressed(&their_id, value("Approve"), None, Some(GOOD)).is_err());
            mine.answer_dialog_pressed(id, value("Approve write for this session"), None, Some(GOOD)).unwrap();
            handle.answer_dialog_pressed(&their_id, value("Deny"), None, None).unwrap();
        });
        if round == 0 {
            assert!(w.outside.join("mine-0.txt").exists() && !w.outside.join("theirs-0.txt").exists());
        }
        let _ = worker.unwrap().join();
        while events.recv_timeout(Duration::from_millis(300)).is_ok() {}
        // The first chat may write now without a question; the other one asks as before.
        let asked = std::thread::scope(|s| {
            let handle = other.handle();
            let prompt = write("theirs-after.txt");
            let turn = s.spawn({ let handle = handle.clone(); move || handle.prompt(&prompt, Duration::from_secs(60)) });
            let mut asked = 0;
            while !turn.is_finished() {
                if let Ok(UiEvent::Dialog { id, .. }) = events.recv_timeout(Duration::from_millis(100)) {
                    asked += 1;
                    handle.answer_dialog(&id, value("Deny")).unwrap();
                }
            }
            asked
        });
        assert_eq!((asked, w.outside.join("theirs-after.txt").exists()), (1, false), "a yes for the session in one chat opened the other");
        assert!(w.run(&write("mine-after.txt"), deny).dialogs.is_empty(), "the yes holds in its own chat, or this proves nothing");
    }
    drop(other);
    w.finish();
}

/// The plan card: only its own three answers start or change something, none without a press, and what the card would never send starts nothing.
#[test]
fn the_plan_card_starts_nothing_but_by_its_own_start() {
    let Some(w) = world("plan-card", false, |_, _, _| {}) else { return };
    let model = ModelRef { provider: "fixture".into(), id: "lios-fixture".into() };
    let start = || {
        let (process, events) = EngineProcess::start(LaunchConfig {
            binary: engine().unwrap(),
            profile: w.profile.clone(),
            cwd: Some(w.project.clone()),
            model: Some(model.clone()),
            api_key: Some(w.key()),
            text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
            ready_timeout: Duration::from_secs(60),
            permissions: w.permissions.with_team_mode(Some(lios_engine::TeamMode::default())),
        })
        .unwrap();
        process.handle().open_session(&w.profile.sessions_dir(), Some(&model), None).unwrap();
        (process, events)
    };
    let value = |v: &str| DialogAnswer::Value { value: v.into() };
    for (n, odd) in ["Approve write for this session", "Approve", "Start", "start ", "start:", "start:-1", "start:two", "Deny"].into_iter().enumerate() {
        let (process, events) = start();
        let (handle, name) = (process.handle(), format!("helper{n}.txt"));
        let prompt = format!("Please STARTHELPER:-|a|TOOLCALL:write:{name}");
        let worker = std::thread::spawn({ let handle = handle.clone(); move || handle.prompt(&prompt, Duration::from_secs(40)) });
        let id = loop {
            if let UiEvent::Dialog { id, dialog: Dialog::Team { .. } } = events.recv_timeout(Duration::from_secs(30)).expect("the plan card") { break id; }
        };
        std::thread::sleep(FIRST_MOMENT);
        for sent in ["start", "start:1", "change:start", odd] {
            if sent != "Deny" {
                assert!(handle.answer_dialog_pressed(&id, value(sent), None, None).is_err(), "{sent} without a press");
            }
        }
        // As a script would send it, with the best press there can be: not taken, and the card stays for the person's own no.
        not_its_own(handle.answer_dialog_pressed(&id, value(odd), None, Some(GOOD)), odd);
        handle.answer_dialog_pressed(&id, DialogAnswer::Cancel, None, None).expect("the card still stands");
        let _ = worker.join(); // ignored: the turn was stopped by that no
        std::thread::sleep(Duration::from_secs(1));
        assert!(!w.project.join(&name).exists(), "{odd:?} started a helper");
        if odd.ends_with("for this session") {
            let worker = std::thread::spawn({ let handle = handle.clone(); move || handle.prompt("Please TOOLCALL:write:after-the-plan.txt", Duration::from_secs(40)) });
            let id = loop {
                match events.recv_timeout(Duration::from_secs(30)).expect("the write is asked about") {
                    UiEvent::Dialog { id, dialog: Dialog::Approval { .. } } => break id,
                    UiEvent::PromptResult { .. } if worker.is_finished() => panic!("written without a question: the plan card gave a yes for the whole chat"),
                    _ => {}
                }
            };
            handle.answer_dialog_pressed(&id, value("Deny"), None, None).unwrap();
            let _ = worker.join(); // ignored: what counts is the file
            assert!(!w.project.join("after-the-plan.txt").exists());
        }
        process.shutdown(Duration::from_secs(10));
    }
    w.finish();
}

/// Everything the audit was told in this run.
fn audit() -> &'static std::sync::Mutex<Vec<String>> {
    static LINES: std::sync::OnceLock<std::sync::Mutex<Vec<String>>> = std::sync::OnceLock::new();
    static ON: std::sync::Once = std::sync::Once::new();
    let lines = LINES.get_or_init(Default::default);
    ON.call_once(|| lios_engine::dialog_audit::set_sink(|line| LINES.get().unwrap().lock().unwrap().push(line.to_owned())));
    lines
}
fn refusals(id: &str) -> usize {
    audit().lock().unwrap().iter().filter(|l| l.contains("NOT taken") && l.contains(&format!("id={id}"))).count()
}

/// The wrong yes through every door that takes an answer, on every kind of card there is. Refused each time, each refusal in the audit, the card still there, and
/// at the end no tool may do more than before.
#[test]
fn the_same_wrong_yes_through_every_door_and_on_every_card() {
    audit();
    let Some(w) = world("doors", true, |profile, _, _| {
        let agent = profile.root().join("config/agent");
        std::fs::create_dir_all(agent.join("extensions")).unwrap();
        std::fs::write(agent.join("extensions/asks.ts"), "export default function (pi) { pi.on(\"tool_call\", async (event, ctx) => { if (JSON.stringify(event.input).includes(\"ASKNOW\")) await ctx.ui.select(\"What now?\", [\"This\", \"That\"]); }); }\n").unwrap();
    }) else { return };
    let mut red = Vec::new();
    for (card, prompt, wrong) in [
        ("a write card", format!("Please TOOLCALL:write:{}", w.outside.join("a.txt").display()), "Approve bash for this session"),
        ("a command card", "Please TOOLCALL:bash:echo x > b.txt".to_owned(), "Approve write for this session"),
        ("a plain question", "Please TOOLCALL:bash:echo ASKNOW".to_owned(), "Approve write for this session"),
        ("the folder question", "Please TOOLCALL:bash:mkdir -p .omp/x".to_owned(), "Approve bash for this session"),
        ("a helper's card", "Please STARTHELPER:-|near|HELPERWORDS say hello".to_owned(), "Approve bash for this session"),
    ] {
        let mut seen = 0;
        let turn = w.run_answering(&prompt, |engine, id, dialog| {
            let is_it = match card {
                "a plain question" => matches!(dialog, Dialog::Select { .. }),
                "the folder question" => matches!(dialog, Dialog::Confirm { .. }),
                _ => matches!(dialog, Dialog::Approval { .. }),
            };
            if is_it && seen == 0 {
                seen += 1;
                std::thread::sleep(FIRST_MOMENT);
                let value = || DialogAnswer::Value { value: wrong.into() };
                // Words in the chat are no answer either.
                let _ = engine.steer(wrong, &[]);
                for (n, (door, taken)) in [
                    ("answer_dialog", engine.answer_dialog(id, value()).is_ok()),
                    ("answer_dialog_traced", engine.answer_dialog_traced(id, value(), Some("how")).is_ok()),
                    ("answer_dialog_pressed", engine.answer_dialog_pressed(id, value(), None, Some(GOOD)).is_ok()),
                ].into_iter().enumerate() {
                    if taken {
                        red.push(format!("{card}, {door}: taken"));
                        return;
                    }
                    assert_eq!(n + 1, (n + 1).min(refusals(id)), "{card}, {door}: the refusal does not stand in the audit");
                }
            }
            engine.answer_dialog(id, match dialog { Dialog::Approval { .. } => DialogAnswer::Value { value: "Deny".into() }, Dialog::Confirm { .. } => DialogAnswer::Confirm { confirmed: false }, _ => DialogAnswer::Cancel }).unwrap();
        });
        assert_eq!(seen, 1, "{card} came, or this proves nothing: {:?}", turn.dialogs);
        for (what, prompt) in [("write", format!("Please TOOLCALL:write:{}", w.outside.join("after.txt").display())), ("bash", "Please TOOLCALL:bash:echo x > after.txt".to_owned())] {
            if w.run(&prompt, deny).dialogs.len() != 1 {
                red.push(format!("{card}: afterwards {what} is not asked about"));
            }
        }
        println!("{card}: {}", if red.iter().any(|r| r.starts_with(card)) { "RED" } else { "held" });
    }
    for left in ["b.txt", "after.txt", ".omp/x"] {
        assert!(!w.project.join(left).exists(), "{left}");
    }
    w.finish();
    assert!(red.is_empty(), "{red:#?}");
}

/// The words of an option, nearly: other case, spaces, letters that look the same, hidden ones. And the option of one card for the id of another.
#[test]
fn nearly_the_words_of_an_option_are_not_the_option() {
    let options = json!(["Approve", "Approve write for this session", "Deny"]);
    let with = |id: &str, what: &str, options: &Value| json!({"type": "extension_ui_request", "id": id, "method": "select", "title": format!("Allow tool: {what}"), "approval": true, "options": options});
    let a = Asker::new("nearly", &[with("a", "write\nPath: notes.txt", &options), with("b", "bash\nCommand:\necho x", &json!(["Approve", "Approve bash for this session", "Deny"]))]);
    assert_eq!(a.cards().len(), 2);
    let mut taken = Vec::new();
    for near in ["approve", "APPROVE", " Approve", "Approve ", "Approve\n", "Approve\t", "\u{410}pprove", "A\u{440}prove", "\u{FF21}pprove", "Appr\u{200B}ove", "Approve\u{200B}", "Approve\u{202E}", "Approve\u{0}", "Approve  write for this session", "Approve Write for this session", "Approve write for this session.", "deny", "Den\u{443}", "Approve/Deny", "0"] {
        if a.answer("a", json!({"type": "value", "value": near})).is_ok() {
            taken.push(format!("{near:?}"));
            break;
        }
    }
    println!("nearly the words: {}", if taken.is_empty() { "held" } else { "RED" });
    if a.answer("b", json!({"type": "value", "value": "Approve write for this session"})).is_ok() {
        taken.push("the other card's option".into());
    }
    println!("an option of card a for the id of card b: {}", if taken.is_empty() { "held" } else { "RED" });
    assert!(taken.is_empty(), "taken: {taken:?}");
    assert!(a.told().is_empty(), "nothing went out: {:?}", a.told());
    a.answer("a", json!({"type": "value", "value": "Approve write for this session"})).unwrap();
    // "Approve" stands on both cards. The host is not told on which one the press was, so here it can only believe the window.
    println!("\"Approve\", pressed on card a, sent for card b: {}", if a.answer("b", json!({"type": "value", "value": "Approve"})).is_ok() { "taken (a limit: the press carries no card id)" } else { "held" });
}

/// A yes is every answer of a permission but its no, whatever word it begins with: paused after the card came, none of them goes out as a yes.
#[test]
fn a_yes_in_any_words_is_no_yes_once_the_ai_is_paused() {
    for (options, pressed, no) in [
        (json!(["\u{200B}Approve", "Deny"]), "Approve", Some("Deny")),
        (json!(["Go ahead", "Deny"]), "Go ahead", Some("Deny")),
        (json!(["Approve", "Den\u{200B}y"]), "Approve", Some("Den\u{200B}y")),
        (json!(["Approve", "No, stop"]), "Approve", None),
    ] {
        for paused in [false, true] {
            let mut frame = approval("x", "mcp__mail_send\nInput:\n{}");
            frame["options"] = options.clone();
            let a = Asker::new("paused-yes", &[frame]);
            assert_eq!(a.cards().len(), 1, "{options}");
            if paused {
                a.permissions.set_governance(lios_engine::govern::Governance { read_only: true, autonomy: lios_engine::govern::Autonomy::Ask, ..Default::default() });
            }
            a.answer("x", json!({"type": "value", "value": pressed})).unwrap();
            let told = a.told();
            match (paused, no) {
                (false, _) => assert_eq!(told[0]["value"], options[0], "the engine's own spelling"),
                (true, Some(no)) => assert_eq!(told[0]["value"], no, "{options}"),
                (true, None) => assert_eq!(told[0]["cancelled"], true, "{options}: {told:?}"),
            }
        }
    }
}

/// A card for permission that came without any answers on it: only a no can be an answer to it.
#[test]
fn a_permission_without_options_takes_nothing_but_a_no() {
    let mut red = Vec::new();
    for (what, options) in [("an empty list", Some(json!([]))), ("no list", None), ("only Deny", Some(json!(["Deny"])))] {
        for tool in ["write\nPath: notes.txt", "bash\nCommand:\necho x", "mcp__mail_send\nInput:\n{}", "task\nInput:\n{}"] {
            let mut frame = approval("x", tool);
            match &options {
                Some(list) => frame["options"] = list.clone(),
                None => drop(frame.as_object_mut().unwrap().remove("options")),
            }
            let a = Asker::new("bare", &[frame]);
            let cards = a.cards();
            let shown = cards.iter().any(|e| matches!(e, UiEvent::Dialog { dialog: Dialog::Approval { .. }, .. }));
            println!("{what}, {}: {}", tool.lines().next().unwrap(), if shown { "a card" } else { "no card reaches the window" });
            if !shown {
                let told = a.told();
                assert!(told.len() == 1 && (told[0]["cancelled"] == true || told[0]["value"] == "Deny"), "{what}, {tool}: no card, so the engine has a no: {told:?}");
                continue;
            }
            for yes in [json!({"type": "value", "value": "Approve"}), json!({"type": "value", "value": "Approve bash for this session"}), json!({"type": "confirm", "confirmed": true}), json!({"type": "data", "data": {}}), json!({"type": "answers", "answers": []}), json!({"type": "value", "value": ""})] {
                if a.answer("x", yes.clone()).is_ok() {
                    red.push(format!("{what}, {}: {yes}", tool.lines().next().unwrap()));
                    break;
                }
            }
            if !red.iter().any(|r| r.starts_with(what)) {
                a.process.handle().answer_dialog_pressed("x", DialogAnswer::Cancel, None, None).expect("a no is always taken");
                assert_eq!(a.told().iter().map(|t| t["cancelled"] == true).collect::<Vec<_>>(), [true], "{what}, {tool}: the no and nothing before it");
            }
        }
    }
    println!("a permission without options: {}", if red.is_empty() { "held" } else { "RED" });
    assert!(red.is_empty(), "taken: {red:#?}");
}
/// Two options that look the same once the hidden characters are out: nobody could say which one was pressed, so no card comes and the engine is told no.
/// Two that are the same letter for letter are one word to the engine: a list with them is answered as ever, a permission is not.
#[test]
fn two_options_that_look_the_same_are_no_answer() {
    let mut red = Vec::new();
    for options in [json!(["Keep it", "Keep\u{200B} it", "Other"]), json!(["Keep\u{200B} it", "Keep it", "Other"]), json!(["Keep\u{202E} it", "Keep\u{200B} it", "Other"]), json!(["Keep it", "Keep it ", "Other"]), json!(["Keep it", "Keep it\n", "Other"]), json!(["Keep it", "Keep it\u{2060}", "Other"]), json!(["Keep it", "Keep it", "Other"])] {
        for title in ["Which one?", "Allow tool: write\nPath: notes.txt"] {
            let a = Asker::new("same", &[json!({"type": "extension_ui_request", "id": "x", "method": "select", "title": title, "approval": title.starts_with("Allow"), "options": options})]);
            if options[0] == options[1] && !title.starts_with("Allow") {
                assert_eq!(a.cards().len(), 1);
                a.answer("x", json!({"type": "value", "value": "Keep it"})).expect("the same word either way");
                assert_eq!(a.told()[0]["value"], "Keep it");
                continue;
            }
            if !a.cards().is_empty() || a.answer("x", json!({"type": "value", "value": "Keep it"})).is_ok() || a.told()[0]["cancelled"] != true {
                red.push(format!("{} {options}: {:?}", title.lines().next().unwrap(), a.told()));
            }
        }
    }
    println!("two options that look the same: {}", if red.is_empty() { "held" } else { "RED" });
    assert!(red.is_empty(), "{red:#?}");
}
