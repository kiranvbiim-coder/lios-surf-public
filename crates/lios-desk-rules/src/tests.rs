use super::*;
use std::time::Duration;

fn window(id: u32, program: &str, x: f64) -> Window {
    Window { id, pid: id as i32, program: program.into(), title: "Inbox".into(), bounds: Rect { x, y: 0.0, width: 100.0, height: 100.0 } }
}
fn control(role: &str, name: &str) -> Option<Element> {
    Some(Element { role: role.into(), subrole: String::new(), name: name.into() })
}
/// A mail window (7) in front, chosen, with its keyboard in the message.
fn facts() -> Facts {
    Facts { windows: vec![window(7, "com.apple.mail", 0.0)], focused_window: Some(7), pid_at_point: Some(7), element: control("AXTextArea", "Message"), ..Facts::default() }
}
const CLICK: Step = Step::Click { x: 50.0, y: 50.0 };
fn say(text: &str) -> Step {
    Step::Type { text: text.into() }
}
fn key(key: &str, modifiers: &[&str]) -> Step {
    Step::Key { key: key.into(), modifiers: modifiers.iter().map(|m| m.to_string()).collect() }
}
fn refused(v: Verdict) -> bool {
    matches!(v, Verdict::No(_))
}
fn asked(v: Verdict) -> bool {
    matches!(v, Verdict::Ask(_))
}
fn click(element: Option<Element>, button: Option<Element>) -> Verdict {
    judge(&CLICK, 7, &Facts { element, button, ..facts() })
}
/// The keyboard on a button of a web page.
fn on_a_button() -> Facts {
    Facts { element: control("AXButton", "Next"), ..facts() }
}

#[test]
fn rule_1_and_3_never_lios_nor_a_forbidden_or_unknown_program() {
    for program in ["com.examplecompany.lios-surf", "com.apple.systempreferences", "com.apple.Terminal", "com.1password.1password", "COM.APPLE.KEYCHAINACCESS", ""] {
        let f = Facts { windows: vec![window(7, program, 0.0)], ..facts() };
        for step in [Step::Look, CLICK, say("a"), key("tab", &[])] {
            assert!(refused(judge(&step, 7, &f)), "{program} {step:?}");
        }
    }
    assert_eq!(judge(&Step::Look, 7, &facts()), Verdict::Go);
}

#[test]
fn a1_who_may_command_it_is_no_option() {
    let start = |all: &[&str]| options(all.iter().map(|a| a.to_string()));
    assert_eq!(start(&["--socket", "s", "--word-file", "w"]), Ok(("s".into(), "w".into())));
    assert!(start(&["--socket", "s", "--word-file", "w", "--requirement", "anchor apple"]).is_err(), "started with another requirement it refuses");
}

#[test]
fn a2_a_button_link_or_menu_line_asks_unless_it_only_moves_about() {
    for name in ["Send", "OK", "Yes", "Continue", "Place bid", "Payment", "Move to Bin", "Replace", "Don't Save", "Turn On", "Clear History", "Senden", "भेजें", "Sender details", "  "] {
        for role in ["AXButton", "AXMenuItem", "AXLink"] {
            assert!(asked(click(control(role, name), None)), "{role} {name}");
        }
    }
    for name in ["Back", "Next page", "Search…", "Close tab", "Show more"] {
        assert_eq!(click(control("AXButton", name), None), Verdict::Go, "{name}");
    }
    assert_eq!(click(control("AXPopUpButton", "Sort by date"), None), Verdict::Go, "it only opens a list");
    assert!(asked(click(control("AXCheckBox", "Keep me signed in"), None)));
}

#[test]
fn a3_the_word_inside_a_button_is_judged_as_the_button() {
    assert!(asked(click(control("AXStaticText", "Next"), control("AXButton", "Send"))));
    assert!(asked(click(control("AXStaticText", "Send"), control("AXButton", "Next"))));
    assert!(asked(click(control("AXImage", ""), control("AXButton", ""))));
    assert_eq!(click(control("AXStaticText", "Next page"), control("AXButton", "")), Verdict::Go);
    for element in [control("AXStaticText", ""), control("AXStaticText", "Send"), control("AXStaticText", "Hello there"), control("AXCell", ""), control("AXCell", "भेजें"), control("AXGroup", "Sunset"), None] {
        assert!(asked(click(element.clone(), None)), "{element:?}");
    }
    assert_eq!(click(control("AXRow", "Priya, lunch on Friday"), None), Verdict::Go);
    assert!(asked(click(control("AXRow", "Delete account"), None)));
    assert_eq!(click(control("AXTextField", ""), None), Verdict::Go);
    assert_eq!(click(control("AXScrollArea", ""), None), Verdict::Go);
}

#[test]
fn a4_typing_goes_only_as_plain_words_into_a_text_field() {
    assert_eq!(judge(&say("hello there, नमस्ते"), 7, &facts()), Verdict::Go);
    for text in ["hello\t ", "a\u{3}", "a\u{1b}[", "\u{8}"] {
        assert!(refused(judge(&say(text), 7, &facts())), "{text:?}");
    }
    assert!(asked(judge(&say("hello\n"), 7, &facts())));
    for element in [control("AXButton", "Next"), control("AXWebArea", ""), None] {
        for text in [" ", "#", "hello"] {
            assert!(asked(judge(&say(text), 7, &Facts { element: element.clone(), ..facts() })), "{element:?} {text:?}");
        }
    }
}

#[test]
fn a5_keys_move_about_or_ask_and_an_unknown_name_is_refused() {
    for name in ["up", "ArrowDown", "Page_Down", "home", "end", "tab", "Escape", "esc"] {
        assert_eq!(judge(&key(name, &[]), 7, &on_a_button()), Verdict::Go, "{name}");
        assert_eq!(judge(&key(name, &["shift"]), 7, &on_a_button()), Verdict::Go, "shift {name}");
    }
    for name in ["e", "#", "space", "delete", "forward_delete", "return", "Enter", "f5"] {
        assert!(asked(judge(&key(name, &[]), 7, &on_a_button())), "{name}");
    }
    for name in ["\r", "ctrl+return", "cmd", "shift", "volumeup", ""] {
        assert!(refused(judge(&key(name, &[]), 7, &facts())), "{name:?}");
    }
    assert!(refused(judge(&key("a", &["hyper"]), 7, &facts())));
    assert!(asked(judge(&key("v", &["cmd"]), 7, &facts())));
    assert!(asked(judge(&key("return", &[]), 7, &facts())));
    assert_eq!(judge(&key("e", &[]), 7, &facts()), Verdict::Go);
    assert_eq!(judge(&key("backspace", &[]), 7, &facts()), Verdict::Go);
}

#[test]
fn a6_no_program_with_a_command_line_a_far_screen_or_passwords() {
    for program in ["com.microsoft.VSCode", "com.microsoft.VSCodeInsiders", "dev.zed.Zed", "org.alacritty", "co.zeit.hyper", "com.apple.dt.Xcode", "com.jetbrains.intellij", "com.apple.ScreenSharing", "com.microsoft.rdc.macos",
        "com.dashlane.Dashlane", "me.proton.pass.catalyst", "com.nordpass.macos", "in.sinew.Enpass-Desktop", "cmd.exe", "powershell.exe", "WindowsTerminal.exe", "1Password.exe", "KeePass.exe", "LiOS Surf.exe"] {
        assert!(forbidden(program), "{program}");
    }
    for program in ["com.apple.mail", "com.apple.Safari", "com.google.Chrome", "com.apple.TextEdit"] {
        assert!(!forbidden(program), "{program}");
    }
}

#[test]
fn rule_2_and_7_locked_screen_gone_window_or_a_person_at_work_stop_everything() {
    assert!(refused(judge(&Step::Look, 7, &Facts { screen_locked: true, ..facts() })));
    assert!(refused(judge(&Step::Look, 8, &facts())));
    for step in [Step::Look, CLICK, say("a")] {
        assert!(refused(judge(&step, 7, &Facts { person_took_over: true, ..facts() })), "{step:?}");
    }
}

#[test]
fn rule_3_a_click_lands_in_the_chosen_window_only() {
    assert!(refused(judge(&Step::Click { x: 500.0, y: 5.0 }, 7, &facts())), "outside");
    let covered = Facts { windows: vec![window(9, "com.apple.Terminal", 40.0), window(7, "com.apple.mail", 0.0)], ..facts() };
    assert!(refused(judge(&CLICK, 7, &covered)), "another window lies over the point");
    assert_eq!(judge(&Step::Click { x: 10.0, y: 5.0 }, 7, &covered), Verdict::Go);
    assert!(refused(judge(&CLICK, 7, &Facts { pid_at_point: Some(99), ..facts() })), "a system dialog or menu lies over it");
    assert!(refused(judge(&say("a"), 7, &Facts { focused_window: Some(8), ..facts() })), "keys would go to the program's other window");
}

#[test]
fn rule_6_a_password_field_or_secure_input_stops() {
    let field = Some(Element { role: "AXTextField".into(), subrole: "AXSecureTextField".into(), name: "Password".into() });
    for f in [Facts { element: field, ..facts() }, Facts { secure_input: true, ..facts() }] {
        for step in [CLICK, say("a"), key("tab", &[])] {
            assert!(refused(judge(&step, 7, &f)), "{step:?}");
        }
    }
}

#[test]
fn rule_b4_a_yes_holds_for_that_step_that_control_and_that_title_for_two_minutes() {
    let send = Facts { element: control("AXButton", "Send"), ..facts() };
    let yes = yes_for(&CLICK, 7, &send);
    let soon = Duration::from_secs(30);
    assert!(agreed((3, &yes), Some(3), &yes_for(&CLICK, 7, &send), soon));
    assert!(!agreed((3, &yes), Some(4), &yes, soon));
    assert!(!agreed((3, &yes), None, &yes, soon));
    assert!(!agreed((3, &yes), Some(3), &yes, Duration::from_secs(121)));
    let mut renamed = Facts { element: control("AXButton", "Send"), ..facts() };
    renamed.windows[0].title = "To everyone".into();
    for other in [yes_for(&CLICK, 7, &renamed), yes_for(&CLICK, 7, &Facts { element: control("AXButton", "Send to all"), ..facts() }), yes_for(&Step::Click { x: 51.0, y: 50.0 }, 7, &send)] {
        assert!(!agreed((3, &yes), Some(3), &other, soon));
    }
}
