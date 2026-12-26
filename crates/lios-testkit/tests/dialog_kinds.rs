//! Every kind of question the engine asks reaches the window as it asked it, masked, and each can be answered or dismissed.

use std::{path::PathBuf, time::Duration};

use lios_engine::{Dialog, DialogAnswer, EngineProcess, LaunchConfig, ModelRef, Profile, UiEvent};

#[test]
fn each_kind_of_question_arrives_as_asked_masked_and_is_answered_or_dismissed() {
    let root = std::env::temp_dir().join(format!("lios-dialog-kinds-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).unwrap();
    let launch = LaunchConfig {
        binary: PathBuf::from(env!("CARGO_BIN_EXE_fake-engine")),
        profile: Profile::create(&root.join("profile")).unwrap(),
        model: Some(ModelRef { provider: "fixture".into(), id: "lios-fixture".into() }),
        cwd: None,
        api_key: None,
        text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
        ready_timeout: Duration::from_secs(10),
        permissions: lios_engine::Permissions::default(),
    };
    let (process, events) = EngineProcess::start_unverified(launch, ["--scenario", "dialog-kinds"].map(str::to_owned).to_vec()).unwrap();
    let handle = process.handle();
    let mut next = |want: &str| loop {
        match events.recv_timeout(Duration::from_secs(10)).expect("a dialog never reached the window") {
            UiEvent::Dialog { id, dialog } => {
                assert_eq!(id, want, "dialogs arrive in order");
                return dialog;
            }
            _ => {}
        }
    };
    // A checkbox list: ticks, descriptions (masked), the action after the ticked options.
    let Dialog::Select { title, options, details, marker, checked, markable, .. } = next("k1") else { panic!("k1 is a choice") };
    assert_eq!((marker.as_deref(), checked, markable), (Some("checkbox"), vec![0], Some(2)));
    assert_eq!(options, ["Alpha", "Beta", "Done selecting"]);
    assert!(title.contains("~/Documents/plan.txt") && !title.contains("/Users/quinn"), "{title}");
    assert!(details[0].as_deref().is_some_and(|d| d.starts_with("the first") && !d.contains("sk-live")), "{details:?}");
    handle.answer_dialog("k1", DialogAnswer::Value { value: "Beta".into() }).unwrap();
    let Dialog::Select { checked, .. } = next("k2") else { panic!("k2 is a choice") };
    assert_eq!(checked, vec![0, 1], "the engine asks again with the new ticks");
    handle.answer_dialog("k2", DialogAnswer::Value { value: "Done selecting".into() }).unwrap();
    // A radio list that starts on its second option, dismissed.
    let Dialog::Select { marker, initial_index, .. } = next("r1") else { panic!("r1 is a choice") };
    assert_eq!((marker.as_deref(), initial_index), (Some("radio"), Some(1)));
    handle.answer_dialog("r1", DialogAnswer::Cancel).unwrap();
    // Confirm: no, then dismissed.
    assert!(matches!(next("c1"), Dialog::Confirm { title, message, .. } if title == "Delete it?" && message.contains("undone")));
    handle.answer_dialog("c1", DialogAnswer::Confirm { confirmed: false }).unwrap();
    assert!(matches!(next("c2"), Dialog::Confirm { .. }));
    handle.answer_dialog("c2", DialogAnswer::Cancel).unwrap();
    // Input: a hint and an answer; a secret one dismissed.
    assert!(matches!(next("i1"), Dialog::Input { placeholder: Some(p), secret: false, .. } if p == "your name"));
    handle.answer_dialog("i1", DialogAnswer::Value { value: "Quinn".into() }).unwrap();
    assert!(matches!(next("i2"), Dialog::Input { secret: true, .. }));
    handle.answer_dialog("i2", DialogAnswer::Cancel).unwrap();
    // Editor: starts filled in; answered; dismissed.
    assert!(matches!(next("e1"), Dialog::Editor { prefill, .. } if prefill == "first draft"));
    handle.answer_dialog("e1", DialogAnswer::Value { value: "second draft".into() }).unwrap();
    assert!(matches!(next("e2"), Dialog::Editor { .. }));
    handle.answer_dialog("e2", DialogAnswer::Cancel).unwrap();
    // The engine's own questions: drawn with their options, descriptions masked; answered, then dismissed.
    let Dialog::Ask { questions, timeout_ms } = next("q1") else { panic!("q1 is an ask") };
    assert_eq!(timeout_ms, Some(30000));
    assert_eq!((questions.len(), questions[0].recommended, questions[0].multi, questions[1].multi), (2, Some(1), false, true));
    assert!(questions[0].question.contains("~/Documents/plan.txt") && !questions[0].question.contains("/Users/quinn"), "{:?}", questions[0].question);
    let described = questions[0].options[1].description.as_deref().unwrap();
    assert!(described.starts_with("slow") && !described.contains("sk-live"), "{described}");
    assert_eq!(questions[0].options[1].preview.as_deref(), Some("20 rows"));
    let answer = |id: &str, picked: &[&str], custom: Option<&str>| lios_engine::AskAnswerIn { id: id.into(), selected_options: picked.iter().map(|s| (*s).to_owned()).collect(), custom_input: custom.map(str::to_owned) };
    handle.answer_dialog("q1", DialogAnswer::Answers { answers: vec![answer("size", &["Large"], None), answer("extras", &["Chart", "Table"], Some("and a legend"))] }).unwrap();
    assert!(matches!(next("q2"), Dialog::Ask { .. }));
    handle.answer_dialog("q2", DialogAnswer::Cancel).unwrap();
    drop(handle);
    let report = process.shutdown(Duration::from_secs(5));
    assert!(report.clean(), "the fake exits 0 only if every reply was exactly right: {report:?}");
    let _ = std::fs::remove_dir_all(root);
}
