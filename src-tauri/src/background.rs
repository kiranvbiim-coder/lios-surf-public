//! The window is closed, and LiOS goes on: always while this computer is in a team, and while a chat is at work, until that work is done (Quinn, 24 December 2026). The window is
//! only hidden, so nothing outlives it. A saved job with a time keeps it the same way (part H): without LiOS it would not run. Nothing wakes the computer.
//! A sign in the menu bar says what runs, opens LiOS, stops the AI and quits. Quit asks first when a chat is at work.
//! Linux has no sign that is always there, so closing ends LiOS there as ever.

use std::{
    sync::{Mutex, PoisonError, atomic::{AtomicU64, Ordering}},
    time::{Duration, Instant},
};

use tauri::{
    AppHandle, Emitter, Manager, Runtime, Window, WindowEvent,
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{TrayIcon, TrayIconBuilder},
};

use lios_engine::unwaited::or_log;

use crate::{state::{AppState, AtWork}, team_part::TeamPart};

const OPEN: &str = "lios-open";
const QUIT: &str = "lios-quit";
const STOP: &str = "lios-stop-ai";
/// How often the sign looks at what runs. Three quiet looks in a row end LiOS without a team: between two steps of one task there is a moment without work.
const LOOK: Duration = Duration::from_secs(2);
const QUIET_LOOKS: u32 = 3;
/// So long a chat may take to remember before LiOS ends by itself; nobody waits for it.
const REMEMBERS: Duration = Duration::from_secs(60);
/// So long the question at Quit counts as standing. A page that was loaded anew has taken it away without a word.
const STANDS: Duration = Duration::from_secs(60);
/// What still works then was not ended by Stop: a command that goes on. The window comes, where each has its own End.
const STOPS_IN: Duration = Duration::from_secs(4);

#[derive(Default)]
pub struct Background {
    /// Kept as long as the window is hidden; without it the sign goes.
    sign: Mutex<Option<Sign>>,
    /// The runs of the chats that the person was asked about. Some: the question stands in the window.
    asked: Mutex<Option<(Instant, Vec<u64>)>>,
    /// One more with every sign: who watched the one before does not take this one for his.
    signs: AtomicU64,
}

struct Sign {
    number: u64,
    icon: TrayIcon,
    says: MenuItem<tauri::Wry>,
    stop: MenuItem<tauri::Wry>,
}

/// What the sign says, and whether there is an AI to stop. `name`: of the one chat at work, if it has one.
fn words(in_team: bool, works: usize, waits: usize, name: Option<&str>) -> String {
    let short = |name: &str| if name.chars().count() > 40 { format!("{}…", name.chars().take(39).collect::<String>()) } else { name.to_owned() };
    match (works, waits, name) {
        (_, 1, Some(name)) => format!("The AI waits for your answer in \u{201C}{}\u{201D}", short(name)),
        (_, 1.., _) => "The AI waits for your answer".into(),
        (1, _, Some(name)) => format!("The AI is working in \u{201C}{}\u{201D}", short(name)),
        (1.., _, _) => format!("The AI is working in {works} {}", if works == 1 { "chat" } else { "chats" }),
        _ if in_team => "Your team can reach you".into(),
        _ => "The AI is done".into(),
    }
}

/// What Quit does now. A second Quit while the question stands ends LiOS, or a page that hangs could keep it for ever.
#[derive(Debug, PartialEq)]
enum Quit {
    Now,
    Ask(Vec<u64>),
}
/// Those the person was asked about, while the question stands.
fn standing(asked: &Mutex<Option<(Instant, Vec<u64>)>>) -> Option<Vec<u64>> {
    asked.lock().unwrap_or_else(PoisonError::into_inner).as_ref().filter(|(since, _)| since.elapsed() < STANDS).map(|(_, runs)| runs.clone())
}
fn on_quit(at_work: Vec<u64>, asked: Option<&[u64]>) -> Quit {
    if at_work.is_empty() || asked.is_some() { Quit::Now } else { Quit::Ask(at_work) }
}
/// The person said "Quit": asked again only when a chat began to work since.
fn on_yes(at_work: Vec<u64>, asked: Option<&[u64]>) -> Quit {
    if at_work.iter().all(|run| asked.is_some_and(|was| was.contains(run))) { Quit::Now } else { Quit::Ask(at_work) }
}

fn chats<R: Runtime>(app: &AppHandle<R>) -> Vec<AtWork> {
    app.state::<AppState>().chats().into_iter().filter(|c| c.working || c.waits).collect()
}
/// Why the app can not be closed and opened again just now, to put a new version in its place (app_update.rs).
pub(crate) fn in_the_way<R: Runtime>(app: &AppHandle<R>) -> Option<&'static str> {
    if !chats(app).is_empty() {
        return Some("A chat is still at work or waits for your answer. Let it finish or stop it, then press again.");
    }
    crate::listen::running().then_some("A recording is running. Stop it, then press again.")
}

/// The saved job whose time comes next: its name and time of day, in words. Every job with a time is due today or tomorrow.
fn timed<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    // A recording keeps LiOS the same way, and Quit says so.
    if crate::listen::running() {
        return Some("A recording is running".into());
    }
    let data = app.path().app_local_data_dir().ok()?;
    let job = lios_engine::saved_jobs::list(&data).into_iter().filter_map(|job| job.daily_at.map(|at| (at, job.title))).min()?;
    let title: String = job.1.chars().take(40).collect();
    Some(format!("\u{201C}{title}\u{201D} is due at {:02}:{:02}", job.0 / 60, job.0 % 60))
}

fn at_work<R: Runtime>(app: &AppHandle<R>) -> Vec<u64> {
    chats(app).into_iter().map(|c| c.run).collect()
}

/// The app's own menu with our Quit: the system's one ends the app without asking.
#[cfg(target_os = "macos")]
pub fn menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let menu = Menu::default(app)?;
    if let Some(first) = menu.items()?.first().and_then(|item| item.as_submenu()) {
        let last = first.items()?.len().saturating_sub(1);
        first.remove_at(last)?;
        first.append(&MenuItem::with_id(app, QUIT, "Quit LiOS", true, Some("Cmd+Q"))?)?;
    }
    Ok(menu)
}

pub fn on_menu(app: &AppHandle, id: &str) {
    match id {
        OPEN => open(app),
        QUIT => quit(app),
        STOP => stop_ai(app),
        _ => {}
    }
}

pub fn on_event(window: &Window, event: &WindowEvent) {
    let WindowEvent::CloseRequested { api, .. } = event else { return };
    // Any other window (the page for printing) closes as windows do.
    if window.label() != "main" {
        return;
    }
    let app = window.app_handle();
    if cfg!(target_os = "linux") || !(app.state::<TeamPart>().goes_on() || !at_work(app).is_empty() || timed(app).is_some()) || !show_sign(app) {
        return;
    }
    api.prevent_close();
    // A full screen of its own would stay behind, black. It takes a moment to go.
    if window.is_fullscreen().unwrap_or(false) {
        or_log("leave the full screen", window.set_fullscreen(false));
        let window = window.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(900));
            or_log("hide the window", window.hide());
        });
    } else {
        or_log("hide the window", window.hide());
    }
}

fn stop_ai(app: &AppHandle) {
    let (runs, app_) = (at_work(app), app.clone());
    std::thread::spawn({
        let runs = runs.clone();
        move || {
            std::thread::sleep(STOPS_IN);
            if at_work(&app_).iter().any(|run| runs.contains(run)) {
                let app = app_.clone();
                or_log("show the window for an AI that goes on", app_.run_on_main_thread(move || open(&app)));
            }
        }
    });
    for run in runs {
        if let Ok(handle) = app.state::<AppState>().handle_for(run) {
            std::thread::spawn(move || {
                let _ = handle.abort(); // ignored: the sign goes on saying that it works, and Stop is still there
                let _ = handle.stop_all_helpers(lios_engine::REASON_PERSON);
            });
        }
    }
}

/// While the window is hidden: the words of the sign, and the end when there is no team and the work is done.
fn watch(app: AppHandle, number: u64) {
    std::thread::spawn(move || {
        let (mut quiet, mut last, mut names) = (0, String::new(), std::collections::HashMap::<String, Option<String>>::new());
        loop {
            let (in_team, all, due) = (app.state::<TeamPart>().goes_on(), chats(&app), timed(&app));
            quiet = if in_team || !all.is_empty() || due.is_some() { 0 } else { quiet + 1 };
            let waits: Vec<_> = all.iter().filter(|c| c.waits).collect();
            let one = waits.first().copied().or_else(|| all.first()).filter(|_| waits.len() == 1 || all.len() == 1);
            let name = one.and_then(|c| names.entry(c.session_id.clone()).or_insert_with(|| crate::ipc::chat_name(&app, &c.project_id, &c.session_id)).clone());
            let says = match due {
                Some(due) if all.is_empty() && !in_team => due,
                _ => words(in_team, all.iter().filter(|c| c.working).count(), waits.len(), name.as_deref()),
            };
            {
                let background = app.state::<Background>();
                let sign = background.sign.lock().unwrap_or_else(PoisonError::into_inner);
                let Some(sign) = sign.as_ref().filter(|s| s.number == number) else { return }; // the window is open again
                if says != last {
                    let (item, icon, stop, text, on, asks) = (sign.says.clone(), sign.icon.clone(), sign.stop.clone(), says.clone(), !all.is_empty(), waits.len());
                    let picture = app.default_window_icon().map(|i| if asks > 0 { with_dot(i) } else { i.clone().to_owned() });
                    let shown = app.run_on_main_thread(move || {
                        or_log("write the words of the sign", item.set_text(&text));
                        or_log("write the tip of the sign", icon.set_tooltip(Some(format!("LiOS: {text}"))));
                        or_log("switch Stop in the sign", stop.set_enabled(on));
                        or_log("change the picture of the sign", icon.set_icon(picture));
                        or_log("write the number at the sign", icon.set_title((asks > 0).then(|| asks.to_string())));
                    });
                    or_log("change the sign", shown);
                    last = says;
                }
            }
            if quiet >= QUIET_LOOKS {
                app.state::<AppState>().leave_in_peace(REMEMBERS);
                // Somebody opened the window meanwhile: then it stays.
                if app.state::<Background>().sign.lock().unwrap_or_else(PoisonError::into_inner).as_ref().is_some_and(|s| s.number == number) {
                    app.exit(0);
                }
                return;
            }
            std::thread::sleep(LOOK);
        }
    });
}

/// False: the system gives none. Then nothing is hidden, since nobody could find it again.
fn show_sign(app: &AppHandle) -> bool {
    let background = app.state::<Background>();
    let mut sign = background.sign.lock().unwrap_or_else(PoisonError::into_inner);
    if sign.is_none() {
        let number = background.signs.fetch_add(1, Ordering::SeqCst);
        let made = || -> tauri::Result<Sign> {
            let (says, stop) = (MenuItem::with_id(app, "lios-says", "LiOS is running", false, None::<&str>)?, MenuItem::with_id(app, STOP, "Stop the AI", false, None::<&str>)?);
            let (open, quit, line) = (MenuItem::with_id(app, OPEN, "Open LiOS", true, None::<&str>)?, MenuItem::with_id(app, QUIT, "Quit LiOS", true, None::<&str>)?, PredefinedMenuItem::separator(app)?);
            let menu = Menu::with_items(app, &[&says, &line, &open, &stop, &quit])?;
            let mut sign = TrayIconBuilder::with_id("lios").menu(&menu).tooltip("LiOS is running");
            if let Some(icon) = app.default_window_icon() {
                sign = sign.icon(icon.clone());
            }
            Ok(Sign { number, icon: sign.build(app)?, says, stop })
        };
        *sign = made().ok();
        if sign.is_some() {
            watch(app.clone(), number);
        }
    }
    sign.is_some()
}

/// From the sign, the Dock, or a second start.
pub fn open(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        or_log("show the window", window.show());
        or_log("bring the window back from the Dock", window.unminimize());
        or_log("bring the window to the front", window.set_focus());
    }
    app.state::<Background>().sign.lock().unwrap_or_else(PoisonError::into_inner).take();
    app.remove_tray_by_id("lios"); // none there: the window was not hidden
}

pub fn quit(app: &AppHandle) {
    let background = app.state::<Background>();
    let asked = standing(&background.asked);
    let what = on_quit(at_work(app), asked.as_deref());
    // Nothing at work, but a job waits for its time: said once before the end.
    let what = if what == Quit::Now && asked.is_none() && timed(app).is_some() { Quit::Ask(Vec::new()) } else { what };
    end(app, what);
}

/// The usual end, so that every engine and the team part end in it.
fn end(app: &AppHandle, what: Quit) {
    match what {
        Quit::Now => app.exit(0),
        Quit::Ask(runs) => {
            let chats = runs.len();
            *app.state::<Background>().asked.lock().unwrap_or_else(PoisonError::into_inner) = Some((Instant::now(), runs));
            open(app);
            // Should the question not come, the person presses Quit once more: what stands in `asked` makes that the end.
            or_log("ask before the end", app.emit("quit-asked", serde_json::json!({ "chats": chats, "job": timed(app) })));
        }
    }
}

#[tauri::command]
pub fn quit_now(app: AppHandle) {
    let what = on_yes(at_work(&app), standing(&app.state::<Background>().asked).as_deref());
    end(&app, what);
}
#[tauri::command]
pub fn quit_not(app: AppHandle) {
    app.state::<Background>().asked.lock().unwrap_or_else(PoisonError::into_inner).take();
}

/// The app's picture with a red dot in its corner: something waits for the person.
fn with_dot(icon: &Image<'_>) -> Image<'static> {
    let (w, h) = (icon.width(), icon.height());
    let (mut rgba, r) = (icon.rgba().to_vec(), i64::from(w.min(h)) / 4);
    let (cx, cy) = (i64::from(w) - r - 1, r);
    for y in 0..i64::from(h) {
        for x in 0..i64::from(w) {
            if (x - cx).pow(2) + (y - cy).pow(2) <= r * r {
                let at = ((y * i64::from(w) + x) * 4) as usize;
                rgba[at..at + 4].copy_from_slice(&[0xE5, 0x3E, 0x3E, 0xFF]);
            }
        }
    }
    Image::new_owned(rgba, w, h)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_sign_says_what_runs_and_a_question_comes_before_everything() {
        assert_eq!(words(true, 0, 0, None), "Your team can reach you");
        assert_eq!(words(true, 1, 0, Some("Price list")), "The AI is working in \u{201C}Price list\u{201D}");
        assert_eq!(words(false, 3, 0, None), "The AI is working in 3 chats");
        assert_eq!(words(false, 1, 0, None), "The AI is working in 1 chat");
        assert_eq!(words(true, 2, 1, Some("Price list")), "The AI waits for your answer in \u{201C}Price list\u{201D}");
        assert_eq!(words(true, 2, 2, None), "The AI waits for your answer");
        assert!(words(false, 1, 0, Some(&"व".repeat(80))).chars().count() < 70);
    }

    #[test]
    fn a_question_that_waits_is_a_dot_in_the_corner_and_nothing_else_changes() {
        let plain = Image::new_owned(vec![1; 32 * 32 * 4], 32, 32);
        let marked = with_dot(&plain);
        let at = |x: usize, y: usize| marked.rgba()[(y * 32 + x) * 4..][..4].to_vec();
        assert_eq!((at(23, 8), at(2, 30), at(2, 2)), (vec![0xE5, 0x3E, 0x3E, 0xFF], vec![1; 4], vec![1; 4]));
    }
    #[test]
    fn the_question_at_quit_does_not_stand_for_ever() {
        let asked = Mutex::new(Some((Instant::now(), vec![4])));
        assert_eq!(standing(&asked), Some(vec![4]));
        *asked.lock().unwrap() = Instant::now().checked_sub(STANDS).map(|long_ago| (long_ago, vec![4]));
        assert_eq!(standing(&asked), None);
        assert_eq!(on_quit(vec![4], standing(&asked).as_deref()), Quit::Ask(vec![4]), "asked again");
    }
    #[test]
    fn quit_asks_only_while_a_chat_is_at_work_and_a_second_quit_always_ends_it() {
        assert_eq!(on_quit(vec![], None), Quit::Now);
        assert_eq!(on_quit(vec![4, 7], None), Quit::Ask(vec![4, 7]));
        assert_eq!(on_quit(vec![4, 7], Some(&[4, 7])), Quit::Now, "the page may hang");
    }
    #[test]
    fn after_the_yes_it_is_asked_again_only_about_a_chat_that_began_since() {
        assert_eq!(on_yes(vec![4], Some(&[4, 7])), Quit::Now, "one has finished meanwhile");
        assert_eq!(on_yes(vec![], Some(&[4])), Quit::Now);
        assert_eq!(on_yes(vec![4, 9], Some(&[4])), Quit::Ask(vec![4, 9]));
        assert_eq!(on_yes(vec![4], None), Quit::Ask(vec![4]), "nobody was asked");
    }
}
