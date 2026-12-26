//! The Mac side: collect the facts just before a step, let the rules judge, carry out only what they allow.
//! Who may command it is built in: `LIOS_DESK_REQUIREMENT` at the build (the app's code requirement: Developer ID, or the test certificate). Without it the
//! program refuses to start.

use base64::Engine as _;
use core_foundation::base::{CFEqual, CFType, CFTypeRef, TCFType};
use core_foundation::boolean::CFBoolean;
use core_foundation::data::CFData;
use core_foundation::dictionary::{CFDictionary, CFDictionaryRef};
use core_foundation::string::CFString;
use cua_driver_core::interactive_input::PointerButton;
use lios_desk_rules::{Element, Facts, Rect, Step, Verdict, Window, agreed, forbidden, judge, options, pressable, yes_for};
use platform_macos::apps::bundle_id_for_pid;
use platform_macos::ax::bindings::{Ax, AXUIElementRef, copy_element_attr, copy_string_attr, focused_window_id_of_pid};
use platform_macos::ax::tree::walk_tree_bounded;
use platform_macos::capture::screenshot_window_bytes;
use platform_macos::input::diagnostics::secure_event_input_enabled;
use platform_macos::input::keyboard::{press_key_while, type_text_while};
use platform_macos::input::mouse::{Aim, PidClick, click_pid};
use platform_macos::windows::{WindowInfo, visible_windows};
use security_framework::os::macos::code_signing::{Flags, GuestAttributes, SecCode, SecRequirement};
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGSessionCopyCurrentDictionary() -> CFDictionaryRef;
    fn CGEventSourceSecondsSinceLastEventType(state: i32, event: u32) -> f64;
    fn CGEventSourceKeyState(state: i32, key: u16) -> bool;
}
#[link(name = "ApplicationServices", kind = "framework")]
unsafe extern "C" {
    fn AXUIElementCreateSystemWide() -> AXUIElementRef;
    fn AXUIElementGetPid(element: AXUIElementRef, pid: *mut i32) -> i32;
}
/// Physical input only: what this program posts does not count as the person's.
const HID: i32 = 1;
/// Left and right button down, key down, scroll wheel.
const PERSON_EVENTS: [u32; 4] = [1, 3, 10, 22];
const ESCAPE: u16 = 53;
/// Escape pressed at any moment since a window was chosen, however shortly: a thread of its own watches the key.
static ESCAPED: AtomicBool = AtomicBool::new(false);
static WATCHING: AtomicBool = AtomicBool::new(false);

/// What the helper remembers between steps. It ends with the connection.
struct Held {
    chosen: Option<u32>,
    /// The yes a card was asked for: its number, what it is for and when it was asked.
    asked: Option<(u64, String, Instant)>,
    number: u64,
    /// When this program last did something; input of the person after it stops everything until "Go on".
    since: Instant,
    took_over: bool,
}

pub fn serve() -> Result<(), String> {
    let requirement = option_env!("LIOS_DESK_REQUIREMENT").ok_or("this build names no app that may command it")?;
    let (socket, word_file) = options(std::env::args().skip(1))?;
    std::thread::spawn(|| loop {
        if WATCHING.load(Ordering::Relaxed) && unsafe { CGEventSourceKeyState(HID, ESCAPE) } {
            ESCAPED.store(true, Ordering::Relaxed);
        }
        std::thread::sleep(Duration::from_millis(20));
    });
    let word = std::fs::read_to_string(&word_file).map_err(|e| format!("the word of this run cannot be read: {e}"))?;
    let word = word.trim();
    if word.len() < 32 {
        return Err("the word of this run is too short".into());
    }
    let requirement: SecRequirement = requirement.parse().map_err(|e| format!("the requirement cannot be read: {e}"))?;
    let _ = std::fs::remove_file(&socket); // ignored: usually there is none; a left one fails the bind below
    let listener = UnixListener::bind(&socket).map_err(|e| format!("cannot listen: {e}"))?;
    std::fs::set_permissions(&socket, std::fs::Permissions::from_mode(0o600)).map_err(|e| format!("cannot close the socket to others: {e}"))?;
    let mut number = 0;
    // One caller at a time and one request at a time: one step per request (rule 7).
    for stream in listener.incoming() {
        let Ok(stream) = stream else { continue };
        if !is_our_app(&stream, &requirement) {
            continue;
        }
        let Ok(mut out) = stream.try_clone() else { continue };
        // The switch, the chosen window and any yes go when the app goes away.
        let mut held = Held { chosen: None, asked: None, number, since: Instant::now(), took_over: false };
        for line in BufReader::new(stream).lines() {
            let Ok(line) = line else { break };
            let request: Value = serde_json::from_str(&line).unwrap_or(Value::Null);
            if request["word"].as_str() != Some(word) {
                break;
            }
            let answer = answer(&mut held, &request);
            if writeln!(out, "{answer}").is_err() {
                break;
            }
        }
        number = held.number;
        WATCHING.store(false, Ordering::Relaxed);
    }
    Ok(())
}

/// The caller is the app that the requirement names, by the system's own check of the running process.
fn is_our_app(stream: &UnixStream, requirement: &SecRequirement) -> bool {
    // SOL_LOCAL, LOCAL_PEERTOKEN: the peer's audit token, which a reused process number cannot fake.
    let mut token = [0u8; 32];
    let mut len = token.len() as libc::socklen_t;
    let got = unsafe { libc::getsockopt(stream.as_raw_fd(), 0, 0x006, token.as_mut_ptr().cast(), &mut len) };
    if got != 0 || len as usize != token.len() {
        return false;
    }
    let token = CFData::from_buffer(&token);
    let mut attributes = GuestAttributes::new();
    attributes.set_audit_token(token.as_concrete_TypeRef());
    SecCode::copy_guest_with_attribues(None, &attributes, Flags::NONE).is_ok_and(|code| code.check_validity(Flags::NONE, requirement).is_ok())
}

fn answer(held: &mut Held, request: &Value) -> Value {
    match request["op"].as_str() {
        Some("windows") => json!({ "windows": windows().into_iter().filter(|(w, _)| !forbidden(&w.program)).map(|(w, title)| json!({ "id": w.id, "program": w.program, "title": title })).collect::<Vec<_>>() }),
        Some("choose") => {
            let id = request["window"].as_u64().map(|n| n as u32);
            match windows().into_iter().find(|(w, _)| Some(w.id) == id && !forbidden(&w.program)) {
                Some((w, _)) => {
                    (held.chosen, held.asked, held.took_over, held.since) = (Some(w.id), None, false, Instant::now());
                    ESCAPED.store(false, Ordering::Relaxed);
                    WATCHING.store(true, Ordering::Relaxed);
                    json!({ "ok": true })
                }
                None => json!({ "no": "That window cannot be chosen." }),
            }
        }
        Some("go_on") => {
            (held.took_over, held.asked, held.since) = (false, None, Instant::now());
            ESCAPED.store(false, Ordering::Relaxed);
            json!({ "ok": true })
        }
        Some("end") => {
            (held.chosen, held.asked) = (None, None);
            WATCHING.store(false, Ordering::Relaxed);
            json!({ "ok": true })
        }
        Some("look") => step(held, Step::Look, None),
        Some("step") => match parse_step(&request["step"]) {
            Some(wanted) => step(held, wanted, request["yes"].as_u64()),
            None => json!({ "no": "That is no step." }),
        },
        _ => json!({ "no": "Unknown request." }),
    }
}

fn parse_step(step: &Value) -> Option<Step> {
    if let Some(at) = step.get("click") {
        return Some(Step::Click { x: at["x"].as_f64()?, y: at["y"].as_f64()? });
    }
    if let Some(text) = step["type"].as_str() {
        return Some(Step::Type { text: text.into() });
    }
    let key = step["key"].as_str()?;
    let modifiers = step["modifiers"].as_array().map(|all| all.iter().filter_map(|m| m.as_str().map(str::to_string)).collect()).unwrap_or_default();
    Some(Step::Key { key: key.into(), modifiers })
}

/// Judge one step on fresh facts and carry it out if allowed. `yes`: the number of the card the person said yes to.
fn step(held: &mut Held, wanted: Step, yes: Option<u64>) -> Value {
    let Some(chosen) = held.chosen else { return json!({ "no": "No window is chosen." }) };
    // Taken before the facts: what the person does from here on, also while the step runs, counts at the next look.
    let taken = Instant::now();
    let (facts, focused) = facts(held, chosen, &wanted);
    let for_this = yes_for(&wanted, chosen, &facts);
    match judge(&wanted, chosen, &facts) {
        Verdict::No(why) => return json!({ "no": why }),
        Verdict::Ask(why) => {
            let said = held.asked.take().is_some_and(|(number, what, when)| agreed((number, &what), yes, &for_this, when.elapsed()));
            if !said {
                held.number += 1;
                held.asked = Some((held.number, for_this, Instant::now()));
                return json!({ "ask": why, "yes": held.number, "control": facts.button.as_ref().or(facts.element.as_ref()).map(|e| &e.name), "picture": picture(chosen) });
            }
        }
        Verdict::Go => {}
    }
    held.asked = None;
    let Some(window) = facts.windows.iter().find(|w| w.id == chosen) else { return json!({ "no": "The chosen window is gone." }) };
    let done = act(window, &wanted, &facts, focused.as_ref(), taken);
    held.since = taken;
    match done {
        Ok(()) if wanted == Step::Look => json!({ "picture": picture(chosen), "controls": controls(window) }),
        Ok(()) => json!({ "ok": true, "picture": picture(chosen) }),
        Err(why) => json!({ "no": why }),
    }
}

/// The person's own hand since `since` (mouse, key or wheel; what this program posts does not count).
fn touched_since(since: Instant) -> bool {
    let quiet = since.elapsed().as_secs_f64();
    PERSON_EVENTS.iter().any(|&event| unsafe { CGEventSourceSecondsSinceLastEventType(HID, event) } < quiet)
}

fn act(window: &Window, wanted: &Step, facts: &Facts, focused: Option<&Ax>, taken: Instant) -> Result<(), String> {
    let pid = window.pid;
    let in_front = || windows().first().is_some_and(|(front, _)| front.pid == pid);
    let stopped = || ESCAPED.load(Ordering::Relaxed) || (in_front() && touched_since(taken));
    // Asked again right before anything is sent, also between typed pieces: the same window and the same control still have the keyboard.
    let still = || {
        !stopped()
            && secure_event_input_enabled() == Some(false)
            && focused_window_id_of_pid(pid).is_some_and(|w| w.root == window.id)
            && match (focused, focused_control(pid)) {
                (Some(then), Some(now)) => unsafe { CFEqual(*then as CFTypeRef, *now as CFTypeRef) != 0 },
                (then, now) => then.is_none() && now.is_none(),
            }
    };
    let sent = match wanted {
        Step::Look => true,
        Step::Click { x, y } => {
            let aim = Aim { screen: (*x, *y), window: Some((window.id, (x - window.bounds.x, y - window.bounds.y))) };
            let same = || {
                let (element, button) = under(pid, *x, *y);
                !stopped() && element == facts.element && button == facts.button
            };
            click_pid(pid, aim, PointerButton::Left, 1, PidClick::Background, &same).map_err(|e| e.to_string())?
        }
        Step::Type { text } => type_text_while(pid, text, 0, still).map_err(|e| e.to_string())? == text.chars().count(),
        Step::Key { key, modifiers } => {
            let modifiers: Vec<&str> = modifiers.iter().map(String::as_str).collect();
            press_key_while(pid, key, &modifiers, still).map_err(|e| e.to_string())?
        }
    };
    if sent { Ok(()) } else { Err("It was stopped before it was all done: the screen changed or you took over.".into()) }
}

/// Front to back.
fn windows() -> Vec<(Window, String)> {
    let mut list: Vec<WindowInfo> = visible_windows();
    list.sort_by_key(|w| std::cmp::Reverse(w.z_index));
    list.into_iter()
        .map(|w| {
            let bounds = Rect { x: w.bounds.x, y: w.bounds.y, width: w.bounds.width, height: w.bounds.height };
            (Window { id: w.window_id, pid: w.pid, program: bundle_id_for_pid(w.pid).unwrap_or_default(), title: w.title.clone(), bounds }, w.title)
        })
        .collect()
}

fn facts(held: &mut Held, chosen: u32, wanted: &Step) -> (Facts, Option<Ax>) {
    let windows: Vec<Window> = windows().into_iter().map(|(w, _)| w).collect();
    let pid = windows.iter().find(|w| w.id == chosen).map(|w| w.pid);
    // The person's own hand since our last step, while the chosen program is in front, or Escape at any time.
    held.took_over |= ESCAPED.load(Ordering::Relaxed) || (windows.first().is_some_and(|front| Some(front.pid) == pid) && touched_since(held.since));
    let (mut element, mut button, mut pid_at_point, mut focused) = (None, None, None, None);
    match (pid, wanted) {
        (Some(pid), Step::Click { x, y }) => ((element, button), pid_at_point) = (under(pid, *x, *y), pid_at(*x, *y)),
        (Some(pid), Step::Type { .. } | Step::Key { .. }) => {
            focused = focused_control(pid);
            element = focused.as_ref().map(describe);
        }
        _ => {}
    }
    let facts = Facts {
        focused_window: pid.and_then(focused_window_id_of_pid).map(|w| w.root),
        windows,
        element,
        button,
        pid_at_point,
        // Not known counts as yes.
        secure_input: secure_event_input_enabled() != Some(false),
        screen_locked: screen_locked(),
        person_took_over: held.took_over,
    };
    (facts, focused)
}

fn describe(element: &Ax) -> Element {
    let read = |name: &str| unsafe { copy_string_attr(**element, name) }.unwrap_or_default();
    let role = read("AXRole");
    let mut name = read("AXTitle");
    if name.trim().is_empty() {
        name = read("AXDescription");
    }
    // A text's words are its name; what stands in a field is never taken.
    if name.trim().is_empty() && role == "AXStaticText" {
        name = read("AXValue");
    }
    Element { subrole: read("AXSubrole"), role, name }
}

/// The control at a point, and the nearest one around it that can be pressed.
fn under(pid: i32, x: f64, y: f64) -> (Option<Element>, Option<Element>) {
    let Some(found) = Ax::app(pid).and_then(|app| app.at(x, y)) else { return (None, None) };
    let element = describe(&found);
    let mut button = None;
    if !pressable(&element.role) {
        let mut above = unsafe { copy_element_attr(*found, "AXParent") };
        for _ in 0..8 {
            let Some(parent) = above else { break };
            let described = describe(&parent);
            if pressable(&described.role) {
                button = Some(described);
                break;
            }
            above = unsafe { copy_element_attr(*parent, "AXParent") };
        }
    }
    (Some(element), button)
}

fn focused_control(pid: i32) -> Option<Ax> {
    let app = Ax::app(pid)?;
    unsafe { copy_element_attr(*app, "AXFocusedUIElement") }
}

/// The program whose control the system finds at a point, over all windows and layers.
fn pid_at(x: f64, y: f64) -> Option<i32> {
    let all = unsafe { Ax::adopt(AXUIElementCreateSystemWide()) }?;
    let found = all.at(x, y)?;
    let mut pid = 0;
    (unsafe { AXUIElementGetPid(*found, &mut pid) } == 0).then_some(pid)
}

fn screen_locked() -> bool {
    unsafe {
        let session = CGSessionCopyCurrentDictionary();
        if session.is_null() {
            // No session to look into: nothing is done.
            return true;
        }
        let session: CFDictionary<CFString, CFType> = CFDictionary::wrap_under_create_rule(session);
        session.find(CFString::from_static_string("CGSSessionScreenIsLocked")).is_some_and(|v| v.as_CFTypeRef() == CFBoolean::true_value().as_CFTypeRef() as CFTypeRef)
    }
}

/// The chosen window only (rule 8). Nothing when the system gives none.
fn picture(window: u32) -> Option<String> {
    screenshot_window_bytes(window).ok().map(|png| base64::engine::general_purpose::STANDARD.encode(png))
}

/// What can be seen in the chosen window: kind, name and place. No values of fields.
fn controls(window: &Window) -> Vec<Value> {
    let walk = walk_tree_bounded(window.pid, Some(window.id), None, 400, 40);
    walk.nodes
        .iter()
        .filter_map(|node| {
            let [x, y, width, height] = node.frame?;
            let (x, y) = (x + width / 2.0, y + height / 2.0);
            if width <= 0.0 || height <= 0.0 || !window.bounds.holds(x, y) {
                return None;
            }
            let text = (node.role == "AXStaticText").then_some(node.value.as_deref()).flatten();
            let name = node.title.as_deref().or(node.description.as_deref()).or(text).unwrap_or_default();
            Some(json!({ "role": node.role, "name": name, "x": x, "y": y }))
        })
        .collect()
}
