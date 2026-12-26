//! The typed invoke boundary. The renderer sends intents and receives `UiEvent` projections; never raw frames.


use lios_engine::unwaited::or_log;
use lios_engine::{HistoryEntry, Sequenced};
use serde::Serialize;
use tauri::{AppHandle, Manager, State, ipc::Channel};

use crate::{
    files, projects,
    settings::{self, EndpointSettings, SettingsView},
    state::AppState,
};

/// How much unacknowledged event data a view may be behind before the host stops sending more.
const VIEW_WINDOW_BYTES: usize = 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Started {
    /// The number of this start; it tells this chat's engine from the ones before and after it.
    run: u64,
    session_id: String,
    resumed: bool,
    history: Vec<HistoryEntry>,
    /// Whether this chat runs in Team mode.
    team: bool,
}

/// An event with the number of the start whose engine it came from.
#[derive(Serialize)]
pub struct Heard {
    pub(crate) run: u64,
    #[serde(flatten)]
    pub(crate) event: Sequenced,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptView {
    status: Option<String>,
    text: Option<String>,
}

/// `full`, or `atWork:<run>` when that very chat is at work already: nothing was started and nothing was left.
#[derive(serde::Serialize)]
#[serde(untagged)]
pub enum StartAnswer {
    Started(Started),
    No(String),
}

/// Every start that is refused is in the log with its reason: without it, a chat that did not open leaves nothing to find the cause by.
#[tauri::command]
pub async fn start_conversation(
    app: AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    resume: Option<String>,
    why: String,
    back: Option<bool>,
    on_event: Channel<Heard>,
) -> Result<StartAnswer, String> {
    let (data_dir, what) = (app.path().app_local_data_dir().ok(), if resume.is_some() { "reopen" } else { "new" });
    let answer = start_chat(app, state, project_id, resume, why.clone(), back, on_event).await;
    let refused = match &answer {
        Ok(StartAnswer::No(no)) => Some(no.as_str()),
        Err(error) => Some(error.as_str()),
        Ok(StartAnswer::Started(_)) => None,
    };
    if let (Some(dir), Some(reason)) = (data_dir, refused) {
        lios_engine::support::note(&dir, &format!("chat start refused: {what}, {why}: {reason}"));
    }
    answer
}

async fn start_chat(
    app: AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    resume: Option<String>,
    why: String,
    back: Option<bool>,
    on_event: Channel<Heard>,
) -> Result<StartAnswer, String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let what = if resume.is_some() { "reopen" } else { "new" };
    lios_engine::support::note(&data_dir, &format!("chat start asked: {what}, {why}"));
    let asked = std::time::Instant::now();
    // One start at a time: a second that came while the first was still ending the old engine found no chat to end, and both were started.
    // Only the newest press goes on.
    // Asked before the start is numbered: one that is refused overtakes nothing.
    let may_start = || match resume.as_deref().and_then(|id| state.run_of(id, back == Some(true))) {
        Some(run) => Err(format!("atWork:{run}")),
        // The window's own word for a tab it wakes in the background (App.tsx): nobody pressed it.
        None if why == "a tab of the group" => state.room_woken(),
        None => state.room(back == Some(true)),
    };
    if let Err(no) = may_start() {
        return Ok(StartAnswer::No(no));
    }
    let mut start = if back == Some(true) { state.next_start_beside() } else { state.next_start() };
    // Only a job begun by its time goes beside under this word (App.tsx, `runTimed`); one the person presses Run for takes the window.
    start.unwatched = start.back && why == "saved job";
    let _one = state.starting.lock().await;
    // And again: the one before may have taken the last place.
    if let Err(no) = may_start() {
        return Ok(StartAnswer::No(no));
    }
    if start.check().is_err() {
        lios_engine::support::note(&data_dir, &format!("chat start overtaken: {what}, {why}"));
        return Err(crate::state::OVERTAKEN.into());
    }
    let waited = asked.elapsed().as_millis();
    let data_dir_for_audit = data_dir.clone();
    let project = projects::find(&data_dir, &project_id)?;
    projects::still_there(&project)?;
    or_log("note when a folder was last used", projects::touch(&data_dir, &project_id, std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs())));
    // The chat that was open closes behind this one. Only the same chat has to wait for its own engine.
    let (stopper, again, stays) = (app.clone(), resume.clone(), start.back);
    let how = tauri::async_runtime::spawn_blocking(move || {
        let state = stopper.state::<AppState>();
        let left = !stays && state.step_aside();
        match again.and_then(|id| state.wait_closed(&id)) {
            Some(report) if report.forced => "its own engine had to be ended by force",
            Some(_) => "its own engine ended",
            None if left => "the one before closes behind it",
            None => "none was open",
        }
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let ended = asked.elapsed().as_millis();
    let log_dir = data_dir.clone();
    let project_path = project.path.clone();
    let app2 = app.clone();
    let mine = start.clone();
    let opened = tauri::async_runtime::spawn_blocking(move || {
        app2.state::<AppState>().open(data_dir, project, resume, start)
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))??;
    let session_id = opened.session_id.clone();
    let run = opened.conversation.run;
    lios_engine::support::note(&log_dir, &format!("chat started: {what}, {why}; waited {waited} ms, {how} at {ended} ms, ready at {} ms, {} ms after the start of the app ({})", asked.elapsed().as_millis(), crate::since_launch(), opened.conversation.start_times));
    let (resumed, history) = (opened.resumed, opened.history);
    let (installer, conversation) = (app.clone(), opened.conversation);
    tauri::async_runtime::spawn_blocking(move || installer.state::<AppState>().install_newest(conversation, &mine))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))??;
    app.state::<crate::run_time::RunTime>().opened(run, on_event.clone());
    let delivery = state.attach_view(run, opened.events, VIEW_WINDOW_BYTES);
    if back != Some(true) {
        app.state::<lios_engine::signin::Flow>().set_workspace(&project_id);
    }
    crate::chat_controls::apply_to_running(&app, &state, &project_id);
    // What the AI does through modules is written to their activity log as the events pass.
    let mut audit = lios_engine::Profile::create(&data_dir_for_audit.join("profile"))
        .ok()
        .map(|profile| lios_engine::audit::AuditTracker::new(&profile));
    let signin_app = app.clone();
    let timed = state.handle_for(run).ok();
    let mut saved_history = crate::history::Watcher::start(&project_path);
    let mut browser_steps = lios_engine::foreground::Tracker::default();
    std::thread::spawn(move || {
        while let Some(event) = delivery.next() {
            // "Open it": after a finished browser step the browser that owns the tab is brought to the front (the engine only selects the tab in its window).
            if let Some(step) = browser_steps.observe(&event.event) {
                std::thread::spawn(move || {
                    // ignored: the step itself is done; its answer names the page
                    let _ = lios_engine::foreground::bring_forward(&step, lios_engine::home_dir().as_deref());
                });
            }
            // A sign-in in progress keeps its own events: the window shows them in its own words.
            if crate::signin::observe(&signin_app, &event.event) {
                continue;
            }
            if let Some(tracker) = audit.as_mut() {
                tracker.observe(&event.event);
            }
            saved_history.observe(&event.event);
            // The time limit counts for every turn, also one that nobody typed (a message from another chat, a finished helper or command).
            if matches!(event.event, lios_engine::UiEvent::AgentStart)
                && let Some(handle) = &timed
            {
                crate::run_time::begins(&signin_app, run, handle, crate::usage_caps::minutes_for(&signin_app, run));
            }
            if on_event.send(Heard { run, event }).is_err() {
                break;
            }
        }
        signin_app.state::<crate::run_time::RunTime>().closed(run);
        signin_app.state::<AppState>().detach_view(run);
    });
    if (state.memory)() == crate::state::Memory::Low && state.chats().len() > 1 && let Ok(handle) = state.handle_for(run) {
        handle.say(crate::state::LOW_MEMORY);
    }
    Ok(StartAnswer::Started(Started {
        run,
        session_id,
        resumed,
        history,
        team: state.handle_for(run).is_ok_and(|h| h.team_on()),
    }))
}

/// The person wants this message sent although it holds a key: the next time it is sent it goes. See `lios_engine::HOLDS_A_KEY`.
#[tauri::command]
pub fn send_with_its_key(state: State<'_, AppState>, run: u64, message: String) -> Result<(), String> {
    state.handle_for(run)?.send_with_its_key(&message);
    Ok(())
}

/// The message without the keys in it, for the box.
#[tauri::command]
pub fn keys_left_out(message: String) -> String {
    lios_engine::redact::keys_left_out(&message)
}

#[tauri::command]
pub async fn send_prompt(
    app: AppHandle,
    state: State<'_, AppState>,
    run: u64,
    message: String,
    images: Option<Vec<lios_engine::Attachment>>,
) -> Result<PromptView, String> {
    let handle = state.handle_for(run)?;
    if state.needs_model_of(run) {
        return Err("Sign in and choose a model in Settings first.".into());
    }
    if handle.model_too_small() {
        return Err(lios_engine::TOO_SMALL.into());
    }
    // Before anything is done for it: the person may open another chat in the next moment, and this one is at work from now on.
    let _on_its_way = handle.announce();
    crate::accounts::heed_typed(&app, state.chat_of(run).as_deref(), &message);
    let kept = app.path().app_local_data_dir().ok().zip(state.chat_of(run));
    crate::run_time::begins(&app, run, &handle, crate::usage_caps::minutes_for(&app, run));
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        crate::history::before_turn(&message);
        let settle = || if let Some((data_dir, chat)) = &kept { handle.settle_choice(data_dir, chat) };
        settle();
        let outcome = handle.prompt_with(
            &message,
            &images.unwrap_or_default(),
            lios_engine::TURN_TIMEOUT,
        );
        settle();
        outcome
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    Ok(PromptView {
        status: outcome.status,
        text: outcome.assistant_text,
    })
}

#[tauri::command]
pub async fn stop_conversation(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<AppState>().leave();
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

/// Verification aid for demo builds: a prompt to send automatically once the engine is ready. Always `None` otherwise.
#[tauri::command]
pub fn demo_prompt() -> Option<String> {
    #[cfg(any(feature = "fixture", debug_assertions))]
    {
        std::env::var("LIOS_DEMO_PROMPT").ok()
    }
    #[cfg(not(any(feature = "fixture", debug_assertions)))]
    {
        None
    }
}

/// Debug builds only: open the settings page once the engine is ready, to look at it without clicking.
#[tauri::command]
pub fn demo_settings() -> bool {
    cfg!(debug_assertions) && std::env::var_os("LIOS_DEMO_SETTINGS").is_some()
}

/// Demo builds only: whether to stop the engine automatically after the demo prompt, to exercise the stop path.
#[tauri::command]
pub fn demo_stop() -> bool {
    cfg!(feature = "fixture") && std::env::var_os("LIOS_DEMO_STOP").is_some()
}

/// Where the person left off, so the next launch can reopen it.
#[tauri::command]
pub fn last_view(app: AppHandle) -> Result<crate::state::LastView, String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    Ok(crate::state::last_view(&data_dir))
}

#[tauri::command]
pub fn list_projects(app: AppHandle) -> Result<Vec<ProjectView>, String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    projects::ensure_default(&data_dir)?;
    Ok(projects::load(&data_dir)?.into_iter().map(|project| ProjectView { shown: projects::shown_path(&project.path), project }).collect())
}

/// A folder in the workspace list, with where it is written the way the screen shows paths (home as `~`).
#[derive(serde::Serialize)]
pub struct ProjectView {
    #[serde(flatten)]
    project: projects::Project,
    shown: String,
}

#[tauri::command]
pub fn example_folder(app: AppHandle, name: String, files: Vec<crate::examples::Sample>) -> Result<String, String> {
    let documents = app.path().document_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let folder = crate::examples::write(&documents, &name, &files).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    Ok(folder.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn add_project(app: AppHandle, path: String) -> Result<projects::Project, String> {
    projects::add(
        &app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?,
        &path,
    )
}

#[tauri::command]
pub async fn remove_project(app: AppHandle, id: String) -> Result<(), String> {
    let state = app.state::<AppState>();
    // Held while a chat is started: none begins between the look and the removal, and one asked for meanwhile finds the folder gone.
    let _one = state.starting.lock().await;
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<AppState>().let_go_folder(&id)?;
        // The list entry goes; the folder and its saved conversations are left alone.
        projects::remove(&app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?, &id)
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[tauri::command]
pub fn list_project_sessions(
    app: AppHandle,
    project_id: String,
) -> Result<Vec<SessionRow>, String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    projects::find(&data_dir, &project_id)?;
    let pins = lios_engine::session_ops::pinned(&agent_dir(&data_dir));
    Ok(lios_engine::list_sessions(&data_dir.join("profile/sessions").join(&project_id))
        .into_iter()
        .map(|summary| SessionRow { pinned: pins.contains(&summary.id), summary })
        .collect())
}

/// A saved chat in the list, with whether it is pinned (the engine's own pin file, so a pin here is a pin there).
#[derive(serde::Serialize)]
pub struct SessionRow {
    #[serde(flatten)]
    summary: lios_engine::SessionSummary,
    pinned: bool,
}

/// The name of a saved chat, for the sign in the menu bar.
pub fn chat_name(app: &AppHandle, project_id: &str, session_id: &str) -> Option<String> {
    let data_dir = app.path().app_local_data_dir().ok()?;
    lios_engine::list_sessions(&data_dir.join("profile/sessions").join(project_id)).into_iter().find(|s| s.id == session_id).map(|s| s.title).filter(|t| !t.is_empty())
}

fn agent_dir(data_dir: &std::path::Path) -> std::path::PathBuf {
    data_dir.join("profile/config/agent")
}

fn sessions_of(app: &AppHandle, project_id: &str) -> Result<(std::path::PathBuf, std::path::PathBuf, projects::Project), String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let project = projects::find(&data_dir, project_id)?;
    Ok((data_dir.join("profile/sessions").join(project_id), agent_dir(&data_dir), project))
}

/// Gives a chat a new name. The chat the engine has open is renamed by the engine itself; a saved one is renamed in its file.
#[tauri::command]
pub async fn rename_session(app: AppHandle, state: State<'_, AppState>, project_id: String, session_id: String, title: String) -> Result<(), String> {
    let title = lios_engine::session_ops::clean_title(&title).map_err(|e| e.to_string())?;
    if let Some(handle) = state.handle_of_chat(&session_id) {
        return tauri::async_runtime::spawn_blocking(move || {
            handle.command("set_session_name", serde_json::json!({"name": title})).map(|_| ()).map_err(|e| lios_engine::redact::redact(&e.to_string()))
        })
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    }
    let (sessions, _, _) = sessions_of(&app, &project_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<AppState>().wait_closed(&session_id);
        let (now, entry_id) = lios_engine::session_ops::now_and_entry_id();
        lios_engine::session_ops::rename_saved(&sessions, &session_id, &title, &now, &entry_id).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// Puts a saved chat into the computer's Trash (the chat that is open has to be closed first).
#[tauri::command]
pub async fn delete_session(app: AppHandle, state: State<'_, AppState>, project_id: String, session_id: String) -> Result<(), String> {
    if state.handle_of_chat(&session_id).is_some() {
        return Err("Close this chat before deleting it.".into());
    }
    let (sessions, agent, _) = sessions_of(&app, &project_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<AppState>().wait_closed_for_good(&session_id);
        // What it used was used: it is counted before the file goes.
        lios_engine::unwaited::or_log("count what a chat has used before it is deleted", read_usage(&app));
        lios_engine::session_ops::delete_saved(&sessions, &agent, &session_id, crate::trash::put).map_err(|e| e.to_string())?;
        lios_engine::unwaited::or_log("forget a deleted chat's valuation run", crate::modules::profile(&app).and_then(|p| lios_engine::valuation::forget(&p, &session_id).map_err(|e| e.to_string())));
        // And now that it is gone, only the total of its days stays.
        lios_engine::unwaited::or_log("take the names of a deleted chat out of the sums", read_usage(&app));
        Ok(())
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// The same page in a window of its own with the system's print dialog, where it can be kept as a PDF (`print_page.rs`).
#[tauri::command]
pub async fn print_chat(app: AppHandle, project_id: String, session_id: String) -> Result<(), String> {
    let (sessions, _, project) = sessions_of(&app, &project_id)?;
    let (title, html) = tauri::async_runtime::spawn_blocking(move || {
        let summary = lios_engine::list_sessions(&sessions).into_iter().find(|s| s.id == session_id).ok_or("That chat is no longer there.")?;
        let ctx = lios_engine::display_path::MaskContext::new(std::path::Path::new(&project.path));
        let html = lios_engine::session_html::html_transcript(&summary.file, &summary.title, &ctx).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
        Ok::<_, String>((summary.title, html))
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))??;
    // Not on the main thread: Windows would wait for itself while a window is made there.
    crate::print_page::show(&app, if title.is_empty() { "Chat" } else { &title }, &html)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MovedChat {
    project_id: String,
    session_id: String,
}

/// `/wt` and `/move`, done here and not by the engine: the chat is closed, its file goes to the chats of the other folder, and it is opened there like any
/// chat, so what that folder brings along is asked about first and undo, limits and questions are those of the new folder.
/// `branch`: into a second copy of the folder on that new branch (empty: a name is made). Otherwise `folder`, as it was typed.
#[tauri::command]
pub async fn move_chat(app: AppHandle, state: State<'_, AppState>, project_id: String, session_id: String, branch: Option<String>, folder: Option<String>) -> Result<MovedChat, String> {
    const WORKS: &str = "The AI is still working in this chat. Wait for its answer or press Stop, then move it. Nothing was moved.";
    if state.chats().iter().any(|c| c.session_id == session_id && (c.working || c.waits)) {
        return Err(WORKS.into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let (sessions, _, project) = sessions_of(&app, &project_id)?;
        let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
        if !lios_engine::list_sessions(&sessions).iter().any(|s| s.id == session_id) {
            return Err("Nothing was said in this chat yet, so there is nothing to move. Open the other folder and begin there.".to_owned());
        }
        let was = std::path::Path::new(&project.path);
        let known: Vec<String> = projects::load(&data_dir)?.into_iter().map(|p| p.id).collect();
        let made = match &branch {
            Some(name) => Some(crate::gitops::allowed(&data_dir.join("profile"), was, |dir| crate::gitremote::second_copy(dir, name.trim()))?),
            None => None,
        };
        let mut target = None;
        let moved = (|| {
            let to = made.as_ref().map_or_else(|| typed_folder(was, folder.as_deref().unwrap_or_default()), |made| Ok(made.work.clone()))?;
            let to = target.insert(projects::add(&data_dir, &to.to_string_lossy())?).clone();
            if to.id == project.id {
                return Err("The chat is in this folder already.".to_owned());
            }
            if made.is_some() {
                projects::mark_copy(&data_dir, &to.id, &project.id)?;
            }
            // Making the copy took its time: a message may have been sent meanwhile.
            if !state.leave_idle_chat(&session_id) {
                return Err(WORKS.into());
            }
            state.wait_closed(&session_id);
            let (now, entry) = lios_engine::session_ops::now_and_entry_id();
            let there = data_dir.join("profile/sessions").join(&to.id);
            let more = if made.as_ref().is_some_and(|m| m.left_out) { " It is a second copy of the first folder. Files that Git ignores, such as .env or installed packages, did not come along." } else { "" };
            lios_engine::session_ops::move_saved(&sessions, &there, &session_id, was, std::path::Path::new(&to.path), &now, &entry, more).map_err(|e| format!("{e} It is still in its old folder."))?;
            Ok(to.id)
        })();
        // A refusal leaves neither a copy nor a folder in the list that nobody asked for.
        if moved.is_err() {
            if let Some(new) = target.filter(|t| !known.contains(&t.id)) {
                lios_engine::unwaited::or_log("take the folder of a chat that was not moved out of the list", projects::remove(&data_dir, &new.id));
            }
            if let Some(made) = &made {
                crate::gitremote::undo_copy(was, &made.place, &made.branch);
            }
        }
        moved.map(|project_id| MovedChat { project_id, session_id })
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// A folder as a person types it after `/move`: `~`, or beginning where the chat works.
fn typed_folder(from: &std::path::Path, typed: &str) -> Result<std::path::PathBuf, String> {
    let typed = typed.trim().trim_matches(['"', '\'']);
    match typed.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with(['/', '\\']) => Ok(lios_engine::home_dir().unwrap_or_default().join(rest.trim_start_matches(['/', '\\']))),
        Some(_) => Err("The home folder of another person cannot be named with ~. Type the whole place of the folder. Nothing was moved.".into()),
        None => Ok(from.join(typed)),
    }
}

#[tauri::command]
pub fn pin_session(app: AppHandle, project_id: String, session_id: String, on: bool) -> Result<(), String> {
    let (_, agent, _) = sessions_of(&app, &project_id)?;
    lios_engine::session_ops::set_pinned(&agent, &session_id, on).map_err(|e| e.to_string())
}

/// Writes a chat as one web page in the person's Downloads folder (masked; see `session_html`).
#[tauri::command]
pub async fn export_session_html(app: AppHandle, project_id: String, session_id: String) -> Result<crate::support_bundle::SupportFile, String> {
    let (sessions, _, project) = sessions_of(&app, &project_id)?;
    let downloads = app.path().download_dir().map_err(|_| "The Downloads folder could not be found.".to_owned())?;
    tauri::async_runtime::spawn_blocking(move || {
        let summary = lios_engine::list_sessions(&sessions).into_iter().find(|s| s.id == session_id).ok_or("That chat is no longer there.")?;
        let ctx = lios_engine::display_path::MaskContext::new(std::path::Path::new(&project.path));
        let html = lios_engine::session_html::html_transcript(&summary.file, &summary.title, &ctx).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
        std::fs::create_dir_all(&downloads).map_err(|_| "The Downloads folder could not be used.".to_owned())?;
        let stem: String = summary.title.chars().map(|c| if c.is_alphanumeric() || c == ' ' || c == '-' { c } else { '_' }).take(60).collect::<String>().trim().to_owned();
        let stem = if stem.is_empty() { "chat".to_owned() } else { stem };
        let mut name = format!("{stem}.html");
        let mut n = 2;
        while downloads.join(&name).exists() {
            name = format!("{stem} ({n}).html");
            n += 1;
        }
        std::fs::write(downloads.join(&name), html).map_err(|_| "The page could not be saved in the Downloads folder.".to_owned())?;
        Ok(crate::support_bundle::SupportFile { file_name: name, folder: "Downloads" })
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[tauri::command]
pub fn list_files(
    app: AppHandle,
    project_id: String,
    path: String,
) -> Result<Vec<files::Entry>, String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let project = projects::find(&data_dir, &project_id)?;
    files::list(std::path::Path::new(&project.path), &path)
}

#[tauri::command]
pub fn preview_file(
    app: AppHandle,
    project_id: String,
    path: String,
) -> Result<files::Preview, String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let project = projects::find(&data_dir, &project_id)?;
    files::preview(std::path::Path::new(&project.path), &path)
}

/// The first page of a document (PDF, Word, Excel, PowerPoint) as a picture; nothing when this computer cannot draw one.
#[tauri::command]
pub async fn first_page(app: AppHandle, project_id: String, path: String) -> Result<Option<files::Preview>, String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let project = projects::find(&data_dir, &project_id)?;
    tauri::async_runtime::spawn_blocking(move || files::first_page(std::path::Path::new(&project.path), &path)).await.map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// Folders the window may never open a file from, even inside a project: the app's own data and the engine's profile in the home folder.
fn never_opened(data_dir: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut folders = vec![data_dir.to_path_buf()];
    if let Some(home) = lios_engine::home_dir() {
        folders.push(home.join(".lios-surf"));
    }
    folders
}

/// Opens a file of the project in the person's own app (its default one).
#[tauri::command]
pub fn open_project_file(app: AppHandle, project_id: String, path: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let project = projects::find(&data_dir, &project_id)?;
    let file = crate::open_file::open_target(std::path::Path::new(&project.path), &path, &never_opened(&data_dir), true)?;
    app.opener().open_path(file.to_string_lossy(), None::<&str>).map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

/// Shows a file or folder of the project in the system's file manager.
#[tauri::command]
pub fn reveal_project_file(app: AppHandle, project_id: String, path: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let project = projects::find(&data_dir, &project_id)?;
    let file = crate::open_file::open_target(std::path::Path::new(&project.path), &path, &never_opened(&data_dir), false)?;
    app.opener().reveal_item_in_dir(file).map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

/// What a file a step named is (page, picture, video, document), if it is one inside the project: the window shows a card for it only when this says yes.
#[tauri::command]
pub fn project_media_info(app: AppHandle, project_id: String, path: String) -> Result<lios_engine::project_path::MediaInfo, String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let project = projects::find(&data_dir, &project_id)?;
    lios_engine::project_path::media_info(std::path::Path::new(&project.path), &path, &never_opened(&data_dir))
}

/// The bytes of a video saved in the project (a screen recording the AI made), for the window's player. Raw bytes, not text: the window makes a playable object of them.
/// Only a video inside the project, never in the app's data, and not larger than the player limit.
#[tauri::command]
pub fn project_video(app: AppHandle, project_id: String, path: String) -> Result<tauri::ipc::Response, String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let project = projects::find(&data_dir, &project_id)?;
    let (_, bytes) = lios_engine::project_path::video_bytes(std::path::Path::new(&project.path), &path, &never_opened(&data_dir))?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// A picture a step mentions by path (a screenshot the browser tool saved, an image the AI wrote), for the window to draw.
#[tauri::command]
pub fn step_picture(app: AppHandle, project_id: String, path: String) -> Result<files::Preview, String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let project = projects::find(&data_dir, &project_id)?;
    crate::open_file::step_picture(std::path::Path::new(&project.path), &path, &std::env::temp_dir(), &never_opened(&data_dir))
}

/// Stops the running turn. The conversation stays open.
#[tauri::command]
pub async fn abort_prompt(state: State<'_, AppState>, run: u64) -> Result<(), String> {
    let handle = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || handle.stop())
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

/// "Pause" of a repeating request: the turn is stopped and the loop waits.
#[tauri::command]
pub async fn pause_repeating(state: State<'_, AppState>, run: u64) -> Result<(), String> {
    let handle = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || handle.abort())
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

#[tauri::command]
pub fn get_settings(app: AppHandle, state: State<'_, AppState>) -> Result<SettingsView, String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let endpoint = settings::load(&data_dir)?;
    let key = match &endpoint {
        Some(endpoint) => settings::key_for(state.secrets.as_ref(), endpoint)?,
        None if state.secrets.get()?.is_some() => settings::KeyFor::AnotherServer,
        None => settings::KeyFor::None,
    };
    Ok(SettingsView { endpoint, has_key: matches!(key, settings::KeyFor::Key(_)), key_for_another: key == settings::KeyFor::AnotherServer })
}

/// Saves the endpoint, and the key only when one is supplied. The key goes to the OS secret store and is never read back
/// into the renderer. Settings cannot change while the engine runs.
#[tauri::command]
pub fn save_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    endpoint: EndpointSettings,
    api_key: Option<String>,
) -> Result<(), String> {
    if state.is_running() {
        return Err("Stop the engine before changing settings.".into());
    }
    settings::validate(&endpoint)?;
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    if let Some(key) = api_key.filter(|k| !k.is_empty()) {
        settings::save_key(state.secrets.as_ref(), &endpoint, &key)?;
    } else if settings::key_for(state.secrets.as_ref(), &endpoint)? == settings::KeyFor::AnotherServer {
        return Err("This is another server than the saved key is for. Enter the key for this one, or remove the saved key if it needs none.".into());
    }
    settings::save(&data_dir, &endpoint)
}

#[tauri::command]
pub fn clear_api_key(state: State<'_, AppState>) -> Result<(), String> {
    state.hurry_closing();
    state.secrets.delete()
}

/// The view has rendered everything up to `seq`; the host may send more.
#[tauri::command]
pub fn ack_events(state: State<'_, AppState>, run: u64, seq: u64) {
    state.ack(run, seq);
}

#[derive(serde::Serialize)]
pub struct ChatsAtWork {
    /// How many chats may be at work at once.
    most: usize,
    /// Those a window before this one had open: they were ended, nobody hears them any more.
    ended: Vec<crate::state::AtWork>,
}

/// Asked once by every new window.
/// The system's own word on the room left, for the line over the group's chats.
#[tauri::command]
pub fn memory_now(state: State<'_, AppState>) -> crate::state::Memory {
    (state.memory)()
}

#[tauri::command]
pub async fn chats_at_work(app: AppHandle) -> Result<ChatsAtWork, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let ended = state.leave_all(std::time::Duration::from_secs(10));
        if !ended.is_empty() && let Ok(dir) = app.path().app_local_data_dir() {
            lios_engine::support::note(&dir, &format!("a new window: {} chats of the one before were ended", ended.len()));
        }
        ChatsAtWork { most: state.most.load(std::sync::atomic::Ordering::SeqCst), ended }
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

#[tauri::command]
pub async fn bring_front(app: AppHandle, run: u64) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let project = state.bring_front(run)?;
        app.state::<lios_engine::signin::Flow>().set_workspace(&project);
        Ok(())
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// The chats that stand in a tab, the whole list each time. Their engines are kept, and the AI is told which of them sleep.
#[tauri::command]
pub fn tab_chats(tabs: Vec<lios_engine::group::Tab>) {
    lios_engine::group::set_tabs(tabs);
}

#[tauri::command]
pub async fn let_go(app: AppHandle, run: u64) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<AppState>().let_go(run)).await.map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// The engine's complete record of the conversation, used when the view missed streamed text.
#[tauri::command]
pub async fn load_history(state: State<'_, AppState>, run: u64) -> Result<Vec<HistoryEntry>, String> {
    let handle = state.handle_for(run)?;
    let permissions = state.permissions.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut entries = handle.history()?;
        lios_engine::answer_source::mark_history_for(&mut entries, &permissions);
        Ok(entries)
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
    .map_err(|e: lios_engine::EngineError| lios_engine::redact::redact(&e.to_string()))
}

/// A saved chat to read while the engine works on another one, or while its own engine starts: the lines it shows when it is opened, from its file alone. No engine is started or asked.
#[tauri::command]
pub async fn read_chat(app: AppHandle, state: State<'_, AppState>, project_id: String, session_id: String) -> Result<Vec<HistoryEntry>, String> {
    let (sessions, agent, project) = sessions_of(&app, &project_id)?;
    let permissions = state.permissions.clone();
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let asked = std::time::Instant::now();
    tauri::async_runtime::spawn_blocking(move || {
        let summary = lios_engine::list_sessions(&sessions).into_iter().find(|s| s.id == session_id).ok_or("That chat is no longer there.")?;
        let mut entries = lios_engine::saved_chat::read_chat(&summary.file, &agent.join("blobs"), std::path::Path::new(&project.path)).map_err(|_| "That chat could not be read.".to_owned())?;
        lios_engine::answer_source::mark_history_for(&mut entries, &permissions);
        lios_engine::support::note(&data_dir, &format!("chat read from its file: {} lines in {} ms, {} ms after the start of the app", entries.len(), asked.elapsed().as_millis(), crate::since_launch()));
        Ok(entries)
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// The end of a long chat, to be on the screen while the whole is read; null where there is no need (`saved_chat::read_chat_end`).
#[tauri::command]
pub async fn read_chat_end(app: AppHandle, state: State<'_, AppState>, project_id: String, session_id: String) -> Result<Option<Vec<HistoryEntry>>, String> {
    let (sessions, agent, project) = sessions_of(&app, &project_id)?;
    let permissions = state.permissions.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let summary = lios_engine::list_sessions(&sessions).into_iter().find(|s| s.id == session_id).ok_or("That chat is no longer there.")?;
        let mut end = lios_engine::saved_chat::read_chat_end(&summary.file, &agent.join("blobs"), std::path::Path::new(&project.path)).map_err(|_| "That chat could not be read.".to_owned())?;
        if let Some(entries) = &mut end {
            lios_engine::answer_source::mark_history_for(entries, &permissions);
        }
        Ok(end)
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// What the window did for a `screenAsk` event of this chat.
#[tauri::command]
pub fn screen_answer(state: State<'_, AppState>, run: u64, id: String, ok: bool, said: String) -> Result<(), String> {
    state.handle_for(run)?.screen_answer(&id, ok, said);
    Ok(())
}

/// The open actions that send, pay or delete: the host asks before each of them.
#[tauri::command]
pub fn screens_asking(names: Vec<String>) {
    lios_engine::screens::set_asking(names);
}

/// A person's answer to a dialog the engine is waiting on.
#[tauri::command]
pub fn answer_dialog(
    state: State<'_, AppState>,
    run: Option<u64>,
    id: String,
    answer: lios_engine::DialogAnswer,
    how: Option<String>,
    press: Option<lios_engine::Press>,
) -> Result<(), String> {
    // The scripted window of a test build has no mouse of its own; what we ship has no such door.
    #[cfg(feature = "test-bridge")]
    let press = press.map(|p| lios_engine::Press { trusted: true, ..p });
    // A card a Suite's page raised belongs to the app and names no chat.
    run.map_or_else(|| state.handle(), |run| state.handle_for(run))?
        .answer_dialog_pressed(&id, answer, how.as_deref(), press)
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

/// Conversations in a project whose text mentions `query`.
#[tauri::command]
pub async fn search_project_sessions(
    app: AppHandle,
    project_id: String,
    query: String,
) -> Result<Vec<lios_engine::SearchHit>, String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    projects::find(&data_dir, &project_id)?;
    let dir = data_dir.join("profile/sessions").join(&project_id);
    tauri::async_runtime::spawn_blocking(move || lios_engine::search_sessions(&dir, &query, 30))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

/// The accounts signed in to one provider.
#[tauri::command]
pub async fn account_list(state: State<'_, AppState>, provider_id: String) -> Result<Vec<lios_engine::SignedIn>, String> {
    let handle = state.handle()?;
    tauri::async_runtime::spawn_blocking(move || handle.accounts(&provider_id).map_err(|e| lios_engine::redact::redact(&e.to_string())))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// Signs out of one account, or of all of the provider when no account is named.
#[tauri::command]
pub async fn account_logout(state: State<'_, AppState>, provider_id: String, account: Option<i64>) -> Result<(), String> {
    let handle = state.handle()?;
    // Every engine holds the sign-in it began with.
    let others: Vec<_> = state.handles().into_iter().skip(1).collect();
    state.hurry_closing();
    tauri::async_runtime::spawn_blocking(move || {
        // All are tried; the first that failed is told, for its chat goes on with the account.
        let mut done = Ok(());
        for one in std::iter::once(handle).chain(others) {
            done = done.and(match account { Some(id) => one.logout_account(&provider_id, id), None => one.logout_all(&provider_id) });
        }
        done.map_err(|e| lios_engine::redact::redact(&e.to_string()))
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[tauri::command]
pub async fn list_models(
    state: State<'_, AppState>,
) -> Result<Vec<lios_engine::ModelChoice>, String> {
    let handle = state.handle()?;
    tauri::async_runtime::spawn_blocking(move || {
        // Apple's on-device model is not offered at all: it holds far too little for this app.
        handle.available_models().map(|all| all.into_iter().filter(|m| !(m.provider == "apple" && lios_engine::too_small(m.context_window))).collect()).map_err(|e| lios_engine::redact::redact(&e.to_string()))
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// `/tan`: a copy of this chat as it stood after its last whole answer, for a job beside it. The window opens the copy beside this one and gives it the words.
#[tauri::command]
pub async fn copy_beside(app: AppHandle, project_id: String, session_id: String, name: String) -> Result<String, String> {
    let (sessions, _, _) = sessions_of(&app, &project_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let chat = lios_engine::list_sessions(&sessions).into_iter().find(|s| s.id == session_id).ok_or("That chat is no longer there.")?;
        // The name of a chat stands in the list: no key in it.
        lios_engine::saved_chat::copy_beside(&chat.file, &lios_engine::redact::redact(&name)).map_err(|e| if e.kind() == std::io::ErrorKind::InvalidData { e.to_string() } else { "The chat could not be copied.".to_owned() })
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// "Look for new models": the only time the public model lists are read from the internet. The next chat has what was found.
#[tauri::command]
pub async fn look_for_models(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || lios_engine::asks_outside::look_for_models(&config_store(&app)?).map_err(|e| lios_engine::redact::redact(&e.to_string())))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[tauri::command]
pub async fn choose_model(
    app: AppHandle,
    state: State<'_, AppState>,
    run: u64,
    provider: String,
    model_id: String,
) -> Result<(), String> {
    let handle = state.handle_for(run)?;
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let chosen = lios_engine::ModelRef {
        provider: provider.clone(),
        id: model_id.clone(),
    };
    tauri::async_runtime::spawn_blocking(move || {
        handle
            .set_model(&provider, &model_id)
            .map_err(|e| lios_engine::redact::redact(&e.to_string()))
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))??;
    let flow = app.state::<lios_engine::signin::Flow>();
    lios_engine::signin::remember(&data_dir, flow.workspace().as_deref(), &chosen, true)?;
    flow.forget_fallback();
    state.model_chosen();
    Ok(())
}

/// Sends a message while a turn is running. `steer` reaches the model at its next step; `followUp` waits for the turn to end; `instead` ends the turn and takes its place.
#[tauri::command]
pub async fn queue_message(
    state: State<'_, AppState>,
    run: u64,
    message: String,
    mode: String,
    images: Option<Vec<lios_engine::Attachment>>,
) -> Result<(), String> {
    let handle = state.handle_for(run)?;
    let images = images.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        match mode.as_str() {
            "steer" => handle.steer(&message, &images),
            "followUp" => handle.follow_up(&message, &images),
            "instead" => handle.instead(&message),
            other => return Err(format!("unknown mode {other}")),
        }
        .map_err(|e: lios_engine::EngineError| lios_engine::redact::redact(&e.to_string()))
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[tauri::command]
pub async fn list_commands(
    state: State<'_, AppState>,
    run: u64,
) -> Result<Vec<lios_engine::CommandChoice>, String> {
    let handle = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || {
        handle.available_commands().map_err(|e| lios_engine::redact::redact(&e.to_string()))
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// What a new chat is actually sent, read from the engine's own report: instruction files (flagged when they come from
/// outside the project and the app) and the tools it starts with.
#[tauri::command]
pub async fn loaded_report(
    app: AppHandle,
    project_id: Option<String>,
) -> Result<lios_engine::report::LoadedReport, String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let profile =
        lios_engine::Profile::create(&data_dir.join("profile")).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let project = match project_id {
        Some(id) => std::path::PathBuf::from(projects::find(&data_dir, &id)?.path),
        None => profile.project_dir(),
    };
    let binary = crate::state::engine_binary()?;
    tauri::async_runtime::spawn_blocking(move || {
        lios_engine::report::loaded_report(&binary, &profile, &project)
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[cfg(feature = "support-terminal")]
/// Hands a conversation to the engine's terminal interface. The running conversation is stopped first, so two programs
/// never write the same session.
#[tauri::command]
pub async fn open_in_terminal(
    app: AppHandle,
    project_id: String,
    session_id: String,
) -> Result<(), String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let project = projects::find(&data_dir, &project_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (&data_dir, &project, &session_id);
            return Err("Opening in a terminal is available on macOS for now.".to_string());
        }
        #[cfg(target_os = "macos")]
        {
            let script =
                state::terminal_script(&data_dir, &project, &session_id, &state::engine_binary()?)?;
            let state = app.state::<AppState>();
            state.leave();
            state.leave_chat(&session_id);
            state.wait_closed(&session_id);
            std::process::Command::new("open")
                .args(["-a", "Terminal"])
                .arg(&script)
                .status()
                .map_err(|e| lios_engine::redact::redact(&e.to_string()))
                .and_then(|s| {
                    if s.success() {
                        Ok(())
                    } else {
                        Err("could not open Terminal".into())
                    }
                })
        }
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// Whether the person still has to sign in and choose a model before prompting.
#[tauri::command]
pub fn needs_model(app: AppHandle, state: State<'_, AppState>, run: Option<u64>) -> Result<bool, String> {
    match run {
        Some(run) => Ok(state.needs_model_of(run)),
        None => Ok(state.needs_model_in(&app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?)),
    }
}

/// The live state of the session: model, thinking level, todo list, queue.
#[tauri::command]
pub async fn session_view(state: State<'_, AppState>, run: u64) -> Result<serde_json::Value, String> {
    let handle = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || handle.session_view().map_err(|e| lios_engine::redact::redact(&e.to_string())))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[tauri::command]
pub async fn set_thinking_level(state: State<'_, AppState>, run: u64, level: String) -> Result<(), String> {
    let handle = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || {
        handle.set_thinking_level(&level).map_err(|e| lios_engine::redact::redact(&e.to_string()))
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalHit {
    pub project_id: String,
    pub project_name: String,
    #[serde(flatten)]
    pub hit: lios_engine::SearchHit,
}

/// Conversations in every project whose text mentions `query`, newest first.
#[tauri::command]
pub async fn search_all_sessions(app: AppHandle, query: String) -> Result<Vec<GlobalHit>, String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let all = projects::load(&data_dir)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut hits: Vec<GlobalHit> = Vec::new();
        for project in all {
            let dir = data_dir.join("profile/sessions").join(&project.id);
            for hit in lios_engine::search_sessions(&dir, &query, 30) {
                hits.push(GlobalHit {
                    project_id: project.id.clone(),
                    project_name: project.name.clone(),
                    hit,
                });
            }
        }
        hits.sort_by(|a, b| b.hit.modified.cmp(&a.hit.modified));
        hits.truncate(30);
        hits
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

/// The person's own name as this computer's account has it, for the greeting. Only macOS says it; elsewhere the window asks.
#[tauri::command]
pub async fn account_name() -> Option<String> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    let out = std::process::Command::new("/usr/bin/id").arg("-F").output().ok()?;
    let name = String::from_utf8(out.stdout).ok()?.trim().to_owned();
    (out.status.success() && !name.is_empty()).then_some(name)
}

#[tauri::command]
pub fn set_permission_mode(app: AppHandle, state: State<'_, AppState>, mode: lios_engine::PermissionMode) -> Result<(), String> {
    // One truth: the mode implies the autonomy choice, which is saved, so a restart and the label agree with the engine.
    let profile = crate::modules::profile(&app)?;
    lios_engine::plan_first::over(&profile).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let now = state.permissions.get();
    if mode == lios_engine::PermissionMode::Plan && now != mode {
        profile.keep_before_talk(now).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    }
    let kept = if mode == lios_engine::PermissionMode::Plan { profile.talk_only() } else { profile.set_autonomy(lios_engine::Permissions::autonomy_for(mode)) };
    kept.map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    state.permissions.set_governance(profile.governance());
    state.permissions.set(mode);
    Ok(())
}

/// "Only talking" switched off: what held before it holds again.
#[tauri::command]
pub fn end_talk(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let mode = crate::modules::profile(&app)?.after_talk();
    set_permission_mode(app, state, mode)
}

/// The person pressed "Value it with the AI": the chat just begun for this is the run for that sheet (lios_engine::valuation), and it
/// stops after `requests` requests to the AI at the latest. Before its first message.
#[tauri::command]
pub fn valuation_run(app: AppHandle, state: State<'_, AppState>, run: u64, sheet: String, cells: String, requests: u32) -> Result<(), String> {
    let handle = state.handle_for(run)?;
    handle.mark_valuation(&crate::modules::profile(&app)?, &sheet, &cells).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    handle.cap_run(requests.clamp(1, 200));
    Ok(())
}

/// "Plan first" on or off; off is also "Do it": the window sends the words after it.
#[tauri::command]
pub fn set_plan_first(app: AppHandle, state: State<'_, AppState>, on: bool) -> Result<(), String> {
    let profile = crate::modules::profile(&app)?;
    if on { lios_engine::plan_first::begin(&profile, &state.permissions) } else { lios_engine::plan_first::end(&profile, &state.permissions) }.map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

#[tauri::command]
pub fn get_plan_first(app: AppHandle) -> Result<bool, String> {
    Ok(lios_engine::plan_first::is_on(&crate::modules::profile(&app)?))
}

#[tauri::command]
pub fn get_permission_mode(state: State<'_, AppState>) -> lios_engine::PermissionMode {
    state.permissions.get()
}

#[tauri::command]
pub async fn set_fast_mode(state: State<'_, AppState>, run: u64, on: bool) -> Result<(), String> {
    let handle = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || {
        handle.set_fast_mode(on).map_err(|e| lios_engine::redact::redact(&e.to_string()))
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[tauri::command]
pub async fn set_slow_mode(state: State<'_, AppState>, run: u64, on: bool) -> Result<bool, String> {
    let handle = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || {
        handle.set_slow_mode(on).map_err(|e| lios_engine::redact::redact(&e.to_string()))
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[tauri::command]
pub async fn compact_now(state: State<'_, AppState>, run: u64) -> Result<(), String> {
    let handle = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || handle.compact().map_err(|e| lios_engine::redact::redact(&e.to_string())))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

pub(crate) fn config_store(app: &AppHandle) -> Result<lios_engine::ConfigStore, String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let profile =
        lios_engine::Profile::create(&data_dir.join("profile")).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    Ok(lios_engine::ConfigStore::new(
        crate::state::engine_binary()?,
        profile,
    ))
}

fn read_usage(app: &AppHandle) -> Result<Vec<lios_engine::UsedOnDay>, String> {
    let hide = |e: String| lios_engine::redact::redact(&e);
    let data_dir = app.path().app_local_data_dir().map_err(|e| hide(e.to_string()))?;
    let profile = lios_engine::Profile::create(&data_dir.join("profile")).map_err(|e| hide(e.to_string()))?;
    lios_engine::usage_days(&profile).map_err(|e| hide(e.to_string()))
}

/// What all chats of this app have used, by day, folder, model and sign-in.
#[tauri::command]
pub async fn usage_days(app: AppHandle) -> Result<Vec<lios_engine::UsedOnDay>, String> {
    tauri::async_runtime::spawn_blocking(move || read_usage(&app)).await.map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// A look into the engine's own files with the engine's own code, off the window's thread.
async fn with_store<T: Send + 'static>(app: AppHandle, work: impl FnOnce(&AppHandle, &lios_engine::ConfigStore) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || work(&app, &config_store(&app)?)).await.map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[derive(serde::Serialize)]
pub struct RememberedNow {
    memories: Vec<lios_engine::Memory>,
    more: bool,
}

/// What the AI remembers from chat to chat.
#[tauri::command]
pub async fn memory_list(app: AppHandle) -> Result<RememberedNow, String> {
    with_store(app, |_, store| lios_engine::memories(store).map(|(memories, more)| RememberedNow { memories, more }).map_err(|e| lios_engine::redact::redact(&e.to_string()))).await
}

/// Gives one memory new words, or forgets it. `false`: it is not as the person saw it any more.
#[tauri::command]
pub async fn change_memory(app: AppHandle, change: lios_engine::MemoryChange) -> Result<bool, String> {
    with_store(app, move |_, store| lios_engine::change_memory(store, &change).map_err(|e| lios_engine::redact::redact(&e.to_string()))).await
}

/// Which other AI programs were used on this computer. Only whether their folders are there; nothing in them is read.
#[tauri::command]
pub fn other_programs() -> Vec<&'static str> {
    lios_engine::home_dir().map(|home| lios_engine::other_programs(&home)).unwrap_or_default()
}

#[derive(serde::Serialize)]
pub struct OtherChats {
    chats: Vec<lios_engine::OtherChat>,
    more: bool,
}

#[tauri::command]
pub async fn other_chats(app: AppHandle, source: String) -> Result<OtherChats, String> {
    let home = lios_engine::home_dir().ok_or("The folder of the other program was not found.")?;
    with_store(app, move |_, store| lios_engine::other_chats(store, &home, &source).map(|(chats, more)| OtherChats { chats, more }).map_err(|e| lios_engine::redact::redact(&e.to_string()))).await
}

/// Copies a chat of another program into a folder of the app; the id of the copy.
#[tauri::command]
pub async fn bring_chat(app: AppHandle, project_id: String, source: String, id: String) -> Result<String, String> {
    let home = lios_engine::home_dir().ok_or("The folder of the other program was not found.")?;
    with_store(app, move |app, store| {
        let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
        let project = projects::find(&data_dir, &project_id)?;
        let sessions = data_dir.join("profile/sessions").join(&project.id);
        lios_engine::bring_chat(store, &home, &source, &id, std::path::Path::new(&project.path), &sessions).map_err(|e| lios_engine::redact::redact(&e.to_string()))
    })
    .await
}

/// Every setting of the engine: type, default, description, allowed values.
#[tauri::command]
pub fn setting_defs() -> serde_json::Value {
    serde_json::to_value(&lios_engine::catalog().settings).unwrap_or_default()
}

#[tauri::command]
pub async fn setting_overrides(app: AppHandle) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let store = config_store(&app)?;
        store
            .overrides()
            .map(|m| serde_json::to_value(m).unwrap_or_default())
            .map_err(|e| lios_engine::redact::redact(&e.to_string()))
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// Changes a setting (value null puts it back to the default). It applies from the next conversation start.
#[tauri::command]
pub async fn change_setting(
    app: AppHandle,
    key: String,
    value: serde_json::Value,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let store = config_store(&app)?;
        if value.is_null() {
            store.reset(&key)
        } else {
            store.set(&key, &value)
        }
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[tauri::command]
pub async fn last_reply(state: State<'_, AppState>, run: u64) -> Result<Option<String>, String> {
    let handle = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || handle.last_reply().map_err(|e| lios_engine::redact::redact(&e.to_string())))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[tauri::command]
pub async fn session_stats(state: State<'_, AppState>, run: u64) -> Result<serde_json::Value, String> {
    let handle = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || handle.session_stats().map_err(|e| lios_engine::redact::redact(&e.to_string())))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[tauri::command]
pub async fn clear_context(state: State<'_, AppState>, run: u64) -> Result<(), String> {
    let handle = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || handle.clear_context().map_err(|e| lios_engine::redact::redact(&e.to_string())))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[tauri::command]
pub async fn list_subagents(state: State<'_, AppState>, run: u64) -> Result<serde_json::Value, String> {
    let handle = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || handle.subagents().map_err(|e| lios_engine::redact::redact(&e.to_string())))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// The person pressed Stop on one helper. One conversation runs at a time, so the ids only name which chat the window is looking at.
#[tauri::command]
pub async fn stop_helper(state: State<'_, AppState>, run: u64, project_id: String, session_id: String, id: String) -> Result<(), String> {
    let _ = (project_id, session_id);
    let handle = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || handle.stop_helper(&id).map_err(|e| lios_engine::redact::redact(&e.to_string())))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// One helper's own chat, while somebody has it open. `None`: nothing new since `seen`.
#[tauri::command]
pub async fn helper_chat(state: State<'_, AppState>, run: u64, id: String, seen: i64) -> Result<Option<lios_engine::HelperChat>, String> {
    let handle = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || handle.helper_chat(&id, seen).map_err(|e| lios_engine::redact::redact(&e.to_string())))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// The chat of one helper is open: its events are wanted, or no more. Not on another thread: two presses keep their order.
#[tauri::command]
pub fn watch_helper(state: State<'_, AppState>, id: Option<String>, run: Option<u64>) -> Result<(), String> {
    state.handle_or(run)?.watch_helper(id.as_deref());
    Ok(())
}

/// The last lines of a command that goes on in the background are wanted (its row is open), or no more. Not on another thread: two presses keep their order.
#[tauri::command]
pub fn watch_command(state: State<'_, AppState>, id: Option<String>, run: Option<u64>) -> Result<(), String> {
    state.handle_or(run)?.watch_command(id.as_deref()).map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

/// "End" beside a command that goes on in the background.
#[tauri::command]
pub async fn end_command(state: State<'_, AppState>, id: String, run: Option<u64>) -> Result<lios_engine::Ended, String> {
    let handle = state.handle_or(run)?;
    tauri::async_runtime::spawn_blocking(move || handle.end_command(&id).map_err(|e| lios_engine::redact::redact(&e.to_string())))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// "Stop all" on the Helpers card.
#[tauri::command]
pub async fn stop_all_helpers(state: State<'_, AppState>, run: u64, project_id: String, session_id: String) -> Result<(), String> {
    let _ = (project_id, session_id);
    let handle = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || handle.stop_all_helpers(lios_engine::REASON_PERSON).map_err(|e| lios_engine::redact::redact(&e.to_string())))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// The goal panel's buttons: `create` (with the objective), `pause`, `resume`, `drop`, through the engine's own goal command.
#[tauri::command]
pub async fn goal_op(state: State<'_, AppState>, run: u64, project_id: String, session_id: String, op: String, objective: Option<String>) -> Result<(), String> {
    let _ = (project_id, session_id);
    let op = match op.as_str() {
        "create" => lios_engine::GoalOp::Create,
        "pause" => lios_engine::GoalOp::Pause,
        "resume" => lios_engine::GoalOp::Resume,
        "drop" => lios_engine::GoalOp::Drop,
        _ => return Err("That goal action is not known.".into()),
    };
    let handle = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || handle.goal_op(op, objective).map_err(|e| lios_engine::redact::redact(&e.to_string())))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// The Tasks tab: `tick` ticks a task of the engine's own list, or takes the tick away; without one the list is only read again (after a typed `/todo`,
/// which the engine tells nobody about). The panel is told either way. `false`: the task is not in the list any more.
#[tauri::command]
pub async fn task_list(state: State<'_, AppState>, run: u64, tick: Option<lios_engine::Tick>) -> Result<bool, String> {
    let handle = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || handle.task_list(tick.as_ref()).map_err(|e| lios_engine::redact::redact(&e.to_string())))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[tauri::command]
pub async fn cancel_subagent(state: State<'_, AppState>, run: u64, id: String) -> Result<bool, String> {
    let handle = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || {
        handle.cancel_subagent(&id).map_err(|e| lios_engine::redact::redact(&e.to_string()))
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[tauri::command]
pub async fn session_option(
    state: State<'_, AppState>,
    run: u64,
    name: String,
    value: serde_json::Value,
) -> Result<(), String> {
    let handle = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || {
        handle
            .session_option(&name, value)
            .map_err(|e| lios_engine::redact::redact(&e.to_string()))
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[tauri::command]
pub async fn model_answers(state: State<'_, AppState>, run: u64) -> Result<bool, String> {
    let handle = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || handle.model_answers().map_err(|e| lios_engine::redact::redact(&e.to_string())))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[tauri::command]
pub async fn abort_retry(state: State<'_, AppState>, run: u64) -> Result<(), String> {
    let handle = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || handle.abort_retry().map_err(|e| lios_engine::redact::redact(&e.to_string())))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[tauri::command]
pub async fn abort_command(state: State<'_, AppState>, run: u64) -> Result<(), String> {
    let handle = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || handle.abort_command().map_err(|e| lios_engine::redact::redact(&e.to_string())))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// Continue this conversation in a copy, leaving the original as it is.
#[tauri::command]
pub async fn fork_chat(app: AppHandle, state: State<'_, AppState>, run: u64) -> Result<(), String> {
    let handle = state.handle_for(run)?;
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    tauri::async_runtime::spawn_blocking(move || {
        handle.fork(None).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
        app.state::<AppState>().moved_to_copy(&data_dir)
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// Runs any engine protocol command by name.
#[tauri::command]
pub async fn engine_command(
    app: AppHandle,
    state: State<'_, AppState>,
    run: u64,
    name: String,
    params: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let handle = state.handle_for(run)?;
    tauri::async_runtime::spawn_blocking(move || {
        // The AI going on without a message is work of this chat from now on, as with one.
        let _on_its_way = (name == "resume").then(|| handle.announce());
        if name == "resume" {
            crate::run_time::begins(&app, run, &handle, crate::usage_caps::minutes_for(&app, run));
        }
        handle.command_for_window(&name, params).map_err(|e| lios_engine::redact::redact(&e.to_string()))
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// Whether the engine's own browser is on this computer already. It is fetched once, about 450 MB, by the first step that needs it, and the engine says nothing meanwhile.
#[tauri::command]
pub fn browser_is_here() -> bool {
    lios_engine::home_dir().is_some_and(|home| browser_in(&home))
}

/// The place is the engine's (pin `packages/utils/src/dirs.ts`); the link stands there only when all of it has arrived.
fn browser_in(home: &std::path::Path) -> bool {
    home.join(".o2/lib/abkit").join(if cfg!(windows) { "ABHost.exe" } else { "ABHost" }).exists()
}

/// The next message, suggested (F08b). False where it may not be asked for now.
#[tauri::command]
pub fn stop_tool(state: State<'_, AppState>, run: u64) -> Result<(), String> {
    state.handle_for(run)?.stop_tool();
    Ok(())
}

/// Takes a fetched tool away again.
#[tauri::command]
pub fn remove_tool(state: State<'_, AppState>, what: String) -> Result<(), String> {
    match state.permissions.governance().profile.and_then(|p| p.root().parent().map(std::path::Path::to_path_buf)) {
        Some(data) => lios_engine::video_tool::remove(&data, &what).map_err(|e| lios_engine::redact::redact(&e.to_string())),
        None => Err("LiOS-Surf has no folder of its own here.".into()),
    }
}

#[tauri::command]
pub async fn suggest_next(state: State<'_, AppState>, run: u64) -> Result<bool, String> {
    let (handle, permissions) = (state.handle_for(run)?, state.permissions.clone());
    tauri::async_runtime::spawn_blocking(move || handle.suggest_next(&permissions).map_err(|e| lios_engine::redact::redact(&e.to_string())))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// Whether the person's words may be learnt for suggestions (redact.rs `may_learn`).
#[tauri::command]
pub fn may_learn(text: String) -> bool {
    lios_engine::redact::may_learn(&text)
}

#[tauri::command]
pub fn engine_command_names() -> Vec<&'static str> {
    lios_engine::raw::NAMES.to_vec()
}

#[cfg(feature = "support-terminal")]
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalChunk {
    pub data: Vec<u8>,
    pub exited: bool,
}

#[cfg(feature = "support-terminal")]
/// OMP's own terminal for a project, in a pseudo-terminal. Output arrives on `on_data`.
#[tauri::command]
pub async fn terminal_open(
    app: AppHandle,
    project_id: String,
    resume: Option<String>,
    cols: u16,
    rows: u16,
    on_data: Channel<TerminalChunk>,
) -> Result<(), String> {
    // The engine's block-letter logo and tip are its startup screen; the app keeps them off unless the person chose otherwise.
    if let Ok(store) = config_store(&app) {
        // ignored: a terminal with the start picture is a terminal all the same
        let _ = tauri::async_runtime::spawn_blocking(move || {
            if store
                .overrides()
                .map(|o| !o.contains_key("startup.quiet"))
                .unwrap_or(false)
            {
                or_log("keep the start picture off", store.set("startup.quiet", &serde_json::Value::Bool(true)));
            }
        })
        .await;
    }
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let project = projects::find(&data_dir, &project_id)?;
    let app2 = app.clone();
    let (data_channel, exit_channel) = (on_data.clone(), on_data);
    tauri::async_runtime::spawn_blocking(move || {
        app2.state::<AppState>().open_terminal(
            data_dir,
            project,
            resume,
            (cols.max(20), rows.max(5)),
            move |data| {
                // ignored: the window has gone, and nobody is there to read it
                let _ = data_channel.send(TerminalChunk {
                    data,
                    exited: false,
                });
            },
            move || {
                // ignored: the same
                let _ = exit_channel.send(TerminalChunk {
                    data: Vec::new(),
                    exited: true,
                });
            },
        )
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[cfg(feature = "support-terminal")]
#[tauri::command]
pub fn terminal_write(state: State<'_, AppState>, data: String) -> Result<(), String> {
    let slot = state.terminal.lock().map_err(|_| "state poisoned")?;
    slot.as_ref()
        .ok_or("the terminal is not running")?
        .terminal
        .write(data.as_bytes())
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

#[cfg(feature = "support-terminal")]
#[tauri::command]
pub fn terminal_resize(state: State<'_, AppState>, cols: u16, rows: u16) -> Result<(), String> {
    let slot = state.terminal.lock().map_err(|_| "state poisoned")?;
    slot.as_ref()
        .ok_or("the terminal is not running")?
        .terminal
        .resize(cols.max(20), rows.max(5))
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

#[cfg(feature = "support-terminal")]
#[tauri::command]
pub async fn terminal_close(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<AppState>().close_terminal())
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

fn relay_parts(
    app: &AppHandle,
) -> Result<
    (
        std::path::PathBuf,
        lios_engine::Profile,
        lios_engine::ConfigStore,
        lios_engine::relay::RelayPlaces,
    ),
    String,
> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let profile =
        lios_engine::Profile::create(&data_dir.join("profile")).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let binary = crate::state::engine_binary()?;
    let store = lios_engine::ConfigStore::new(binary.clone(), profile.clone());
    let places = lios_engine::relay::RelayPlaces::from_environment(&data_dir);
    Ok((binary, profile, store, places))
}

/// Whether the AI can work in the person's Chrome, and what is set up.
#[tauri::command]
pub async fn browser_status(app: AppHandle) -> Result<lios_engine::relay::RelayStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (_, _, store, places) = relay_parts(&app)?;
        Ok(lios_engine::relay::status(&store, &places))
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// Sets Chrome up (restarting it once if needed) and turns the AI's use of it on.
#[tauri::command]
pub async fn browser_connect(app: AppHandle) -> Result<lios_engine::relay::ConnectReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (binary, profile, store, places) = relay_parts(&app)?;
        lios_engine::relay::connect(&binary, &profile, &store, &places, true)
            .map_err(|e| lios_engine::redact::redact(&e.to_string()))
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

#[tauri::command]
pub async fn browser_disconnect(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (_, _, store, _) = relay_parts(&app)?;
        lios_engine::relay::disconnect(&store).map_err(|e| lios_engine::redact::redact(&e.to_string()))
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// Restarts Chrome without its "started debugging this browser" bar.
#[tauri::command]
pub async fn browser_hide_bar(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (binary, profile, _, places) = relay_parts(&app)?;
        lios_engine::relay::hide_debug_bar(&binary, &profile, &places).map_err(|e| lios_engine::redact::redact(&e.to_string()))
    })
    .await
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

fn project_dir(app: &AppHandle, project_id: &str) -> Result<std::path::PathBuf, String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    Ok(std::path::PathBuf::from(
        projects::find(&data_dir, project_id)?.path,
    ))
}

#[tauri::command]
pub async fn git_status(
    app: AppHandle,
    project_id: String,
) -> Result<crate::gitops::Status, String> {
    in_repository(app, project_id, move |dir| crate::gitops::status(dir)).await
}

#[tauri::command]
pub async fn git_diff(
    app: AppHandle,
    project_id: String,
    path: String,
    staged: bool,
    untracked: bool,
) -> Result<String, String> {
    in_repository(app, project_id, move |dir| crate::gitops::diff(dir, &path, staged, untracked)).await
}

#[tauri::command]
pub async fn git_stage(
    app: AppHandle,
    project_id: String,
    paths: Vec<String>,
) -> Result<(), String> {
    in_repository(app, project_id, move |dir| crate::gitops::stage(dir, &paths)).await
}

#[tauri::command]
pub async fn git_unstage(
    app: AppHandle,
    project_id: String,
    paths: Vec<String>,
) -> Result<(), String> {
    in_repository(app, project_id, move |dir| crate::gitops::unstage(dir, &paths)).await
}

#[tauri::command]
pub async fn git_discard(
    app: AppHandle,
    project_id: String,
    path: String,
) -> Result<(), String> {
    in_repository(app, project_id, move |dir| crate::gitops::discard(dir, &path)).await
}

/// Every use of a folder's Git goes through here or through [`crate::gitops::allowed`].
async fn in_repository<T: Send + 'static>(app: AppHandle, project_id: String, work: impl FnOnce(&std::path::Path) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    let (profile, dir) = folder_places(&app, &project_id)?;
    tauri::async_runtime::spawn_blocking(move || crate::gitops::allowed(&profile, &dir, work))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// What the folder's own Git would start, for the question before it is used; `None` when there is nothing to ask.
#[tauri::command]
pub async fn git_programs(app: AppHandle, project_id: String) -> Result<Option<lios_engine::git_programs::Question>, String> {
    let (profile, dir) = folder_places(&app, &project_id)?;
    let found = tauri::async_runtime::spawn_blocking(move || lios_engine::git_programs::question(&profile, &dir)).await.map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    if found.is_some() {
        *GIT_SHOWN.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = Some((project_id, std::time::Instant::now()));
    }
    Ok(found)
}

/// Which folder's programs went to the window last, and when, by this program's own clock.
static GIT_SHOWN: std::sync::Mutex<Option<(String, std::time::Instant)>> = std::sync::Mutex::new(None);

/// The person's yes to exactly the programs that were shown, by a real press on them.
#[tauri::command]
pub async fn allow_git_programs(app: AppHandle, project_id: String, fingerprint: String, press: Option<lios_engine::Press>) -> Result<(), String> {
    #[cfg(feature = "test-bridge")]
    let press = press.map(|p| lios_engine::Press { trusted: true, ..p });
    let stood = GIT_SHOWN.lock().unwrap_or_else(std::sync::PoisonError::into_inner).as_ref().filter(|(id, _)| *id == project_id).map(|(_, at)| at.elapsed());
    if !press.zip(stood).is_some_and(|(press, stood)| press.counts(stood)) {
        return Err("That answer came without a press on this question, so it was not taken. Please answer it again.".into());
    }
    let (profile, dir) = folder_places(&app, &project_id)?;
    tauri::async_runtime::spawn_blocking(move || lios_engine::git_programs::say_yes(&profile, &dir, &fingerprint)).await.map_err(|e| lios_engine::redact::redact(&e.to_string()))?
}

/// The branches, and what is known of the copy elsewhere without asking it.
#[tauri::command]
pub async fn git_elsewhere(app: AppHandle, project_id: String) -> Result<crate::gitremote::Elsewhere, String> {
    in_repository(app, project_id, crate::gitremote::elsewhere).await
}

/// Asks the copy elsewhere what is new.
#[tauri::command]
pub async fn git_look(app: AppHandle, project_id: String) -> Result<(), String> {
    in_repository(app, project_id, crate::gitremote::look).await
}

#[tauri::command]
pub async fn git_get(app: AppHandle, project_id: String) -> Result<(), String> {
    in_repository(app, project_id, crate::gitremote::get).await
}

/// Sends the commits the person was asked about.
#[tauri::command]
pub async fn git_send(app: AppHandle, project_id: String, commits: u32) -> Result<(), String> {
    in_repository(app, project_id, move |dir| crate::gitremote::send(dir, commits)).await
}

#[tauri::command]
pub async fn git_branch(app: AppHandle, project_id: String, name: String, new: bool) -> Result<(), String> {
    in_repository(app, project_id, move |dir| crate::gitremote::change_branch(dir, &name, new)).await
}

#[tauri::command]
pub async fn git_commit(
    app: AppHandle,
    project_id: String,
    message: String,
    amend: bool,
) -> Result<String, String> {
    in_repository(app, project_id, move |dir| crate::gitops::commit(dir, &message, amend)).await
}

/// Files in the project matching what was typed after an `@`.
/// Files of the folder with the typed words inside them (inside.rs).
#[tauri::command]
pub async fn search_inside(app: AppHandle, project_id: String, query: String) -> Result<crate::inside::Searched, String> {
    let dir = project_dir(&app, &project_id)?;
    tauri::async_runtime::spawn_blocking(move || crate::inside::search(&dir, &query, 20))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

#[tauri::command]
pub async fn search_files(
    app: AppHandle,
    project_id: String,
    query: String,
) -> Result<Vec<String>, String> {
    let dir = project_dir(&app, &project_id)?;
    tauri::async_runtime::spawn_blocking(move || crate::files::search(&dir, &query, 30))
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

/// Asks macOS for microphone access (the first time it shows the system question) and returns "granted" or "denied".
#[tauri::command]
pub async fn request_microphone() -> Result<String, String> {
    let access = tauri::async_runtime::spawn_blocking(crate::microphone::request)
        .await
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    Ok(match access {
        crate::microphone::Access::Granted => "granted",
        crate::microphone::Access::Denied => "denied",
    }
    .to_owned())
}

/// Opens the system's microphone privacy page, where the person can allow the app.
#[tauri::command]
pub fn open_microphone_settings() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let (program, args) = (
        "open",
        vec!["x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone"],
    );
    #[cfg(target_os = "windows")]
    let (program, args) = ("cmd", vec!["/C", "start", "ms-settings:privacy-microphone"]);
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    let (program, args) = ("true", Vec::<&str>::new());
    std::process::Command::new(program)
        .args(args)
        .spawn()
        .map(|_| ())
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

/// Whether a link from the AI's text may be handed to the system browser: plain web or mail addresses only.
pub fn link_allowed(url: &str) -> bool {
    if url.len() > 2048 || url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return false;
    }
    let lower = url.to_ascii_lowercase();
    let rest = lower
        .strip_prefix("https://")
        .or_else(|| lower.strip_prefix("http://"));
    match rest {
        Some(host_and_path) => !host_and_path.is_empty() && !host_and_path.starts_with('/'),
        None => lower.starts_with("mailto:") && lower.len() > "mailto:".len(),
    }
}

/// Opens a link from the chat in the person's own browser. The window never navigates to it itself.
#[tauri::command]
pub fn open_link(app: AppHandle, url: String) -> Result<(), String> {
    if !link_allowed(&url) {
        return Err("That kind of link is not opened from a chat.".into());
    }
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))
}

#[cfg(test)]
mod link_tests {
    use super::link_allowed;

    #[test]
    fn only_web_and_mail_links_are_opened() {
        for ok in ["https://www.sec.gov/edgar", "http://a.example", "mailto:a@b.example"] {
            assert!(link_allowed(ok), "{ok}");
        }
        for bad in ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "tauri://localhost", "https://", "https:///x", "https://a b", "ssh://h", "", "mailto:"] {
            assert!(!link_allowed(bad), "{bad}");
        }
    }
}

// ---- The person's own tool servers (MCP): list, add, switch, remove. Edits the engine's own server files; see `lios_engine::mcp_servers`. ----

pub(crate) fn mcp_file(app: &AppHandle, project_id: &str, scope: lios_engine::mcp_servers::Scope) -> Result<std::path::PathBuf, String> {
    use lios_engine::mcp_servers::{Scope, project_file, user_file};
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let project = projects::find(&data_dir, project_id)?;
    Ok(match scope {
        Scope::User => user_file(&data_dir.join("profile")),
        Scope::Project => project_file(std::path::Path::new(&project.path)),
    })
}

/// Asks the running chat's engine to look at the server files again (its own `/mcp reload`). Nothing to do when no chat is open.
pub(crate) fn mcp_reload(state: &AppState) {
    for handle in state.handles() {
        std::thread::spawn(move || {
            or_log("have the open chat read the tool servers again", handle.prompt("/mcp reload", std::time::Duration::from_secs(120)));
        });
    }
}

#[tauri::command]
pub fn mcp_servers(app: AppHandle, project_id: String) -> Result<Vec<lios_engine::mcp_servers::ServerRow>, String> {
    use lios_engine::mcp_servers::{Scope, list_file};
    let mut rows = list_file(&mcp_file(&app, &project_id, Scope::User)?, Scope::User);
    rows.extend(list_file(&mcp_file(&app, &project_id, Scope::Project)?, Scope::Project));
    Ok(rows)
}

/// `kind` is "program" (a command line) or "web" (an address).
#[tauri::command]
pub fn mcp_add(app: AppHandle, state: State<'_, AppState>, project_id: String, scope: lios_engine::mcp_servers::Scope, kind: String, name: String, what: String) -> Result<(), String> {
    use lios_engine::mcp_servers as m;
    let file = mcp_file(&app, &project_id, scope)?;
    let result = in_folder(&app, &project_id, || {
        if kind == "web" {
            m::add_web(&file, &name, &what)
        } else {
            let words = m::split_words(&what);
            m::add_program(&file, &name, words.first().map_or("", String::as_str), words.get(1..).unwrap_or_default())
        }
    })?;
    result.map_err(|e| e.to_string())?;
    mcp_reload(&state);
    Ok(())
}

#[tauri::command]
pub fn mcp_set_enabled(app: AppHandle, state: State<'_, AppState>, project_id: String, scope: lios_engine::mcp_servers::Scope, name: String, on: bool) -> Result<(), String> {
    let file = mcp_file(&app, &project_id, scope)?;
    in_folder(&app, &project_id, || lios_engine::mcp_servers::set_enabled(&file, &name, on))?.map_err(|e| e.to_string())?;
    mcp_reload(&state);
    Ok(())
}

#[tauri::command]
pub fn mcp_remove(app: AppHandle, state: State<'_, AppState>, project_id: String, scope: lios_engine::mcp_servers::Scope, name: String) -> Result<(), String> {
    crate::user_mcp::forget(&app, &project_id, scope, &name);
    let file = mcp_file(&app, &project_id, scope)?;
    in_folder(&app, &project_id, || lios_engine::mcp_servers::remove(&file, &name))?.map_err(|e| e.to_string())?;
    mcp_reload(&state);
    Ok(())
}

// ---- The person's own skills: folders with a SKILL.md. See `lios_engine::skills_own`. ----

fn skills_dir(app: &AppHandle, project_id: &str, scope: lios_engine::mcp_servers::Scope) -> Result<std::path::PathBuf, String> {
    use lios_engine::{mcp_servers::Scope, skills_own};
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let project = projects::find(&data_dir, project_id)?;
    Ok(match scope {
        Scope::User => skills_own::user_dir(&data_dir.join("profile")),
        Scope::Project => skills_own::project_dir(std::path::Path::new(&project.path)),
    })
}

#[tauri::command]
pub fn own_skills(app: AppHandle, project_id: String) -> Result<Vec<lios_engine::skills_own::OwnSkill>, String> {
    use lios_engine::{mcp_servers::Scope, skills_own::list_dir};
    let mut rows = list_dir(&skills_dir(&app, &project_id, Scope::User)?, Scope::User);
    rows.extend(list_dir(&skills_dir(&app, &project_id, Scope::Project)?, Scope::Project));
    Ok(rows)
}

/// Copies the chosen folder in as a skill and returns its name.
#[tauri::command]
pub fn skill_add(app: AppHandle, project_id: String, scope: lios_engine::mcp_servers::Scope, folder: String) -> Result<String, String> {
    lios_engine::skills_own::add_from_folder(&skills_dir(&app, &project_id, scope)?, std::path::Path::new(&folder)).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn skill_remove(app: AppHandle, project_id: String, scope: lios_engine::mcp_servers::Scope, name: String) -> Result<(), String> {
    lios_engine::skills_own::remove(&skills_dir(&app, &project_id, scope)?, &name).map_err(|e| e.to_string())
}

// ---- A folder's own settings: what it would start or loosen, and the person's choice. See `lios_engine::folder_trust`. ----

fn folder_places(app: &AppHandle, project_id: &str) -> Result<(std::path::PathBuf, std::path::PathBuf), String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let project = projects::find(&data_dir, project_id)?;
    Ok((data_dir.join("profile"), project.path.into()))
}

/// The instruction files from outside this folder that the AI is given, and their switches ([`lios_engine::outside_texts`]).
#[tauri::command(async)]
pub fn outside_texts(app: AppHandle, project_id: String) -> Result<Vec<lios_engine::outside_texts::OutsideText>, String> {
    let (_, project) = folder_places(&app, &project_id)?;
    let (profile, home) = outside_places(&app)?;
    let own = config_store(&app)?.overrides().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    Ok(lios_engine::outside_texts::outside_texts(&profile, &home, &project, &own))
}

/// Switches one of them for this folder. It holds from the next chat on.
#[tauri::command(async)]
pub fn switch_outside_text(app: AppHandle, project_id: String, id: String, on: bool) -> Result<(), String> {
    let (_, project) = folder_places(&app, &project_id)?;
    let (profile, home) = outside_places(&app)?;
    lios_engine::outside_texts::switch_outside_text(&profile, &home, &project, &id, on)
}

fn outside_places(app: &AppHandle) -> Result<(lios_engine::Profile, std::path::PathBuf), String> {
    let data_dir = app.path().app_local_data_dir().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let profile = lios_engine::Profile::create(&data_dir.join("profile")).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    Ok((profile, lios_engine::home_dir().ok_or("Your home folder was not found.")?))
}

/// A change the person makes in the app to what a folder holds: their own addition is not asked about again.
fn in_folder<T>(app: &AppHandle, project_id: &str, change: impl FnOnce() -> T) -> Result<T, String> {
    let (profile, project) = folder_places(app, project_id)?;
    Ok(lios_engine::folder_trust::own_change(&profile, &project, change))
}

#[tauri::command(async)]
pub fn folder_settings(app: AppHandle, project_id: String) -> Result<lios_engine::folder_trust::View, String> {
    let (profile, project) = folder_places(&app, &project_id)?;
    let view = lios_engine::folder_trust::view(&profile, &project);
    *FOLDER_SHOWN.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = Some((project_id, std::time::Instant::now()));
    Ok(view)
}

/// Which folder's list went to the window last, and when, by this program's own clock.
static FOLDER_SHOWN: std::sync::Mutex<Option<(String, std::time::Instant)>> = std::sync::Mutex::new(None);

/// Keeps the choice for exactly the files that were shown. A yes needs a real press on the list, as on every card that asks. It holds from the next start of a chat in this folder.
#[tauri::command(async)]
pub fn choose_folder_settings(app: AppHandle, project_id: String, choice: lios_engine::folder_trust::Choice, fingerprint: String, press: Option<lios_engine::Press>) -> Result<lios_engine::folder_trust::View, String> {
    let (profile, project) = folder_places(&app, &project_id)?;
    #[cfg(feature = "test-bridge")]
    let press = press.map(|p| lios_engine::Press { trusted: true, ..p });
    let stood = FOLDER_SHOWN.lock().unwrap_or_else(std::sync::PoisonError::into_inner).as_ref().filter(|(id, _)| *id == project_id).map(|(_, at)| at.elapsed());
    if choice == lios_engine::folder_trust::Choice::Trust && !press.zip(stood).is_some_and(|(press, stood)| press.counts(stood)) {
        return Err("That answer came without a press on this question, so it was not taken. Please answer it again.".into());
    }
    lios_engine::folder_trust::choose(&profile, &project, choice, &fingerprint)
}

#[cfg(test)]
mod run_tests {
    #[test]
    fn an_event_carries_the_number_of_its_start_beside_its_own() {
        let event = lios_engine::Sequenced { seq: 7, event: lios_engine::UiEvent::Notice { message: "hello".into() } };
        assert_eq!(serde_json::to_value(super::Heard { run: 3, event }).unwrap(), serde_json::json!({"run": 3, "seq": 7, "kind": "notice", "message": "hello"}));
    }
}
