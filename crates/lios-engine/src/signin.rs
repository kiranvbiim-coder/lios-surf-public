//! One-click sign-in (design note O). The engine runs the sign-in itself: it opens a listener on this computer, waits for
//! the browser to come back, and keeps the credential in the private profile. This module wraps that into what a person
//! expects: click "Sign in", approve in the browser, and the window comes forward by itself, connected, with a model
//! already chosen. Nothing is typed or pasted on the normal path.
//!
//! Everything that decides something is in [`Flow`], written against two small traits ([`Engine`], [`Host`]) so it is
//! tested with a scripted engine and a fake clock, and against the real engine in `lios-testkit`.

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use serde::{Deserialize, Serialize};

use crate::{Dialog, EngineHandle, LoginProviderInfo, ModelChoice, ModelRef, UiEvent, default_model, redact::brand_text};

// ------------------------------------------------------------------------------------------------ words

pub const BUSY: &str = "You are already signing in. Finish in your browser, or cancel first.";
pub const CLOSING: &str = "The last sign-in is still closing. Wait a moment and try again.";
pub const TOO_LONG: &str = "Sign-in took too long. Try again.";
pub const NO_MODEL: &str = "Signed in. This account has no model we can use yet.";

/// What the engine says while it waits: with a listener ("finish in the browser") or without ("paste"). Contract-tested
/// against the pinned engine's own strings (see `lios-testkit/tests/signin_real.rs`).
pub const PROGRESS_LISTENER: &str = "Waiting for you to finish in the browser";
pub const PROGRESS_PASTE: &str = "Waiting for you to paste";

/// How long a sign-in may take before it is ended with plain words, and how long the engine gets to list the new account's models.
const LOGIN_LIMIT_MS: u64 = 600_000;
const MODELS_WAIT_MS: u64 = 60_000;
const MODELS_STEP: Duration = Duration::from_millis(300);
const WATCH_STEP: Duration = Duration::from_millis(500);

/// What a person reads for a provider. Unknown providers keep the engine's own name.
pub fn plain_name(id: &str, engine_name: &str) -> String {
    match id {
        "openai-codex" | "openai-codex-device" => "ChatGPT".into(),
        "anthropic" | "anthropic-long-lived" => "Claude".into(),
        "github-copilot" => "GitHub Copilot".into(),
        "google-ai-ultra" => "Google".into(),
        "xai-oauth" => "Grok".into(),
        _ => engine_name.to_owned(),
    }
}

/// The provider id the models of this account are listed under (the engine stores several sign-ins under one provider).
fn model_provider(id: &str) -> &str {
    match id {
        "openai-codex-device" => "openai-codex",
        "anthropic-long-lived" => "anthropic",
        other => other,
    }
}

/// The sign-in that needs no listener, for a provider that has one.
fn device_variant(id: &str) -> Option<&'static str> {
    (id == "openai-codex").then_some("openai-codex-device")
}

fn is_port_busy(reason: &str) -> bool {
    let r = reason.to_lowercase();
    r.contains("in use") || r.contains("eaddrinuse")
}

/// Whether the engine's question is for a key (an API key, a token, a password) rather than a code copied from a browser.
pub fn asks_for_a_key(title: &str, secret: bool) -> bool {
    let t = title.to_lowercase();
    secret || ["api key", "api-key", "token", "secret", "password", "passphrase"].iter().any(|w| t.contains(w)) || (t.contains("key") && !t.contains("authorization code"))
}

/// The words for a failed sign-in. The engine's own text may carry paths or codes and never reaches the screen. Order matters:
/// a person's "no" first, then a busy port, then time, then a refused code, then the network.
pub fn plain_error(reason: &str) -> String {
    let r = reason.to_lowercase();
    let cancelled = || "Sign-in was cancelled. You can try again whenever you like.".to_owned();
    if r.contains("access_denied") || r.contains("denied") {
        cancelled()
    } else if is_port_busy(&r) {
        "Something else on this computer is using the connection that sign-in needs. Close other programs that are signing in, then try again.".into()
    } else if r.contains("validation failed") || r.contains("invalid api key") || r.contains("incorrect api key") || r.contains("(401)") || r.contains("(403)") {
        "That key was not accepted. Check that you copied all of it, and that it is for this provider, then try again.".into()
    } else if r.contains("secret input") {
        "This account signs in with a key, not a browser. Use \"Use my own endpoint and key\" instead.".into()
    } else if r.contains("timed out") || r.contains("timeout") || r.contains("expired") {
        TOO_LONG.into()
    } else if r.contains("cancelled") || r.contains("canceled") {
        cancelled()
    } else if r.contains("state mismatch") {
        "The sign-in page did not match this window. Start again and use the page that opens.".into()
    } else if r.contains("token exchange failed") || r.contains("authorization failed") {
        "The sign-in could not be finished. Check your internet connection and try again.".into()
    } else if ["failed to fetch", "fetch failed", "network", "unable to connect", "could not connect", "dns", "econnrefused", "econnreset"].iter().any(|p| r.contains(p)) {
        "The sign-in could not be finished. Check your internet connection and try again.".into()
    } else {
        "Sign-in did not work. Try again.".into()
    }
}

/// `test.person@example.test (plus)` -> `test.person@example.test`.
fn account_words(label: &str) -> String {
    match label.split_once(" (") {
        Some((who, _)) if who.contains('@') => who.trim().to_owned(),
        _ => label.trim().to_owned(),
    }
}

// ------------------------------------------------------------------------------------------------ provider cards

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Card {
    pub id: String,
    /// "Sign in with ChatGPT".
    pub title: String,
    pub connected: bool,
    /// `popular`, `more` (a collapsed list), `key` (providers that sign in with a key; shown to everyone) or `developer` (only in Developer mode: variants of a sign-in already listed).
    pub group: &'static str,
}

const POPULAR: [&str; 4] = ["openai-codex", "anthropic", "github-copilot", "google-ai-ultra"];
const SEARCH_TOOLS: [&str; 5] = ["tavily", "kagi", "exa", "parallel", "perplexity"];

fn group_of(id: &str, name: &str) -> &'static str {
    let n = name.to_lowercase();
    let duplicate = id.ends_with("-device") || id.contains("long-lived") || id.contains("headless") || n.contains("headless") || n.contains("adopt cli") || n.contains("1-year");
    let key_style = n.contains("api key") || n.contains("api)") || n.contains(" api") || n.contains("local") || n.contains("at your own risk") || SEARCH_TOOLS.contains(&id);
    if duplicate {
        "developer"
    } else if key_style {
        "key"
    } else if POPULAR.contains(&id) {
        "popular"
    } else {
        "more"
    }
}

/// One card per provider, plainly named. `credential` says whether a sign-in is actually stored for it (an environment key
/// also makes the engine say "authenticated", which is not a sign-in the person made).
pub fn cards(list: &[LoginProviderInfo], credential: &dyn Fn(&str) -> bool) -> Vec<Card> {
    let mut out: Vec<Card> = list
        .iter()
        .filter(|p| p.available)
        .map(|p| {
            let group = group_of(&p.id, &p.name);
            let connected = p.authenticated && (group != "popular" || credential(&p.id));
            let name = plain_name(&p.id, &p.name);
            let title = if group == "popular" { format!("Sign in with {name}") } else { name };
            Card { id: p.id.clone(), title, connected, group }
        })
        .collect();
    let rank = |c: &Card| match c.group {
        "popular" => POPULAR.iter().position(|p| *p == c.id).unwrap_or(9),
        "more" => 10,
        "key" => 20,
        _ => 30,
    };
    out.sort_by_key(|c| (rank(c), c.title.to_lowercase()));
    out
}

// ------------------------------------------------------------------------------------------------ what the window is told

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelView {
    pub provider: String,
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum SignInEvent {
    /// The browser has the page. `paste_ready`: the engine also offers to take a pasted code; `show_paste`: show that box now
    /// (the provider has no listener, so pasting is the only way).
    /// `key_title`: the provider signs in with a key, not a browser, and this is its own question ("Paste your Gemini API key"); the window asks
    /// for it in a secret box.
    Waiting { provider_name: String, instructions: Option<String>, paste_ready: bool, show_paste: bool, device: bool, key_title: Option<String> },
    /// Done. `path` is which road won: `loopback`, `paste` or `device`; `seconds` is the time from the click until the
    /// message box was ready. `standing`: the provider's `first` account, `another` beside those before, or one that was here `again` (nothing was added).
    Connected { provider: String, provider_name: String, account: Option<String>, model: Option<ModelView>, path: String, seconds: f64, standing: &'static str },
    /// Signed in, but no model could be chosen: never shown as connected.
    NoModel { provider_name: String, account: Option<String>, message: String },
    Failed { message: String },
    Cancelled,
}

/// A model the account refused, switched for the next candidate once.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Switched {
    pub model: ModelView,
}

// ------------------------------------------------------------------------------------------------ seams

pub trait Engine: Send + Sync {
    /// Runs the engine's own sign-in; returns when it ends.
    fn login(&self, provider: &str) -> Result<(), String>;
    /// The stored accounts of a provider, by the engine's numbers.
    /// `Err` when the list could not be had, which is not the same as nobody signed in.
    fn accounts(&self, provider: &str) -> Result<Vec<i64>, String>;
    fn logout_account(&self, provider: &str, id: i64);
    fn models(&self) -> Result<Vec<ModelChoice>, String>;
    fn set_model(&self, provider: &str, id: &str) -> Result<(), String>;
    /// The engine's name for an account: the one named, or the one in use.
    fn label(&self, provider: &str, account: Option<i64>) -> Option<String>;
    fn answer_paste(&self, dialog: &str, value: &str) -> Result<(), String>;
    /// Provider ids with the engine's names. Asked once before a sign-in, never while one runs.
    fn provider_names(&self) -> Vec<(String, String)>;
}

pub trait Host: Send + Sync {
    fn emit(&self, event: SignInEvent);
    /// Opens the sign-in page in the person's browser.
    fn open_page(&self, url: &str);
    /// Brings the app window to the front.
    fn bring_to_front(&self);
    /// A plain GET to this computer's own listener (used to end a sign-in the person cancelled).
    fn poke(&self, url: &str);
    fn data_dir(&self) -> PathBuf;
    /// A real model is now in place: the message box is ready.
    fn model_chosen(&self);
    fn sleep(&self, d: Duration);
    fn now_ms(&self) -> u64;
}

impl Engine for EngineHandle {
    fn login(&self, provider: &str) -> Result<(), String> {
        EngineHandle::login(self, provider).map_err(|e| e.to_string())
    }
    fn accounts(&self, provider: &str) -> Result<Vec<i64>, String> {
        EngineHandle::accounts(self, provider).map(|all| all.iter().map(|a| a.id).collect()).map_err(|e| e.to_string())
    }
    fn logout_account(&self, provider: &str, id: i64) {
        crate::unwaited::or_log("sign the earlier account out", EngineHandle::logout_account(self, provider, id));
    }
    fn models(&self) -> Result<Vec<ModelChoice>, String> {
        self.available_models().map_err(|e| e.to_string())
    }
    fn set_model(&self, provider: &str, id: &str) -> Result<(), String> {
        EngineHandle::set_model(self, provider, id).map_err(|e| e.to_string())
    }
    fn label(&self, provider: &str, account: Option<i64>) -> Option<String> {
        let all = EngineHandle::accounts(self, provider).ok()?;
        all.into_iter().find(|a| account.map_or(a.active, |id| a.id == id)).map(|a| a.label).filter(|l| !l.trim().is_empty())
    }
    fn answer_paste(&self, dialog: &str, value: &str) -> Result<(), String> {
        self.answer_dialog(dialog, crate::DialogAnswer::Value { value: value.to_owned() }).map_err(|e| e.to_string())
    }
    fn provider_names(&self) -> Vec<(String, String)> {
        self.login_providers().map(|l| l.into_iter().map(|p| (p.id, p.name)).collect()).unwrap_or_default()
    }
}

// ------------------------------------------------------------------------------------------------ remembered model

const MODELS_FILE: &str = "account-models.json";
const LEGACY_FILE: &str = "account-model.json";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Remembered {
    #[serde(default)]
    by_workspace: std::collections::BTreeMap<String, Entry>,
    #[serde(default)]
    last: Option<Entry>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Entry {
    pub provider: String,
    pub id: String,
    /// The person chose it themselves (rather than the app picking a default after a sign-in).
    pub explicit: bool,
}

impl Entry {
    fn model(&self) -> ModelRef {
        ModelRef { provider: self.provider.clone(), id: self.id.clone() }
    }
}

fn read_all(data_dir: &Path) -> Remembered {
    crate::safe_file::read(&data_dir.join(MODELS_FILE)).unwrap_or_else(|_| {
        crate::safe_file::say_unreadable("The models you chose", "Choose one again in the message box.");
        Remembered::default()
    })
}

/// The remembered entry for a workspace; without one, the last model chosen anywhere; without that, the older single file.
pub fn saved_entry(data_dir: &Path, workspace: Option<&str>) -> Option<Entry> {
    let all = read_all(data_dir);
    workspace
        .and_then(|w| all.by_workspace.get(w).cloned())
        .or(all.last)
        .or_else(|| {
            let text = std::fs::read_to_string(data_dir.join(LEGACY_FILE)).ok()?;
            let (provider, id): (String, String) = serde_json::from_str(&text).ok()?;
            Some(Entry { provider, id, explicit: true })
        })
}

pub fn saved_model(data_dir: &Path, workspace: Option<&str>) -> Option<ModelRef> {
    saved_entry(data_dir, workspace).map(|e| e.model())
}

/// Writes the choice next to the old one and renames it into place, so a crash never leaves half a file.
pub fn remember(data_dir: &Path, workspace: Option<&str>, model: &ModelRef, explicit: bool) -> Result<(), String> {
    let entry = Entry { provider: model.provider.clone(), id: model.id.clone(), explicit };
    crate::safe_file::change(&data_dir.join(MODELS_FILE), "The models you chose", Remembered::default, |all| {
        if let Some(w) = workspace {
            all.by_workspace.insert(w.to_owned(), entry.clone());
        }
        all.last = Some(entry);
    })
    .map_err(|e| crate::redact::redact(&e.to_string()))
}

/// Which road won, how long it took and which model was chosen, for support and the window scenarios. Three lines, no
/// account name, no secret: `path=loopback`, `seconds=3.2`, `model=GPT-6.3 Astra`.
pub fn write_outcome(data_dir: &Path, road: &str, seconds: f64, model: &str) {
    // ignored: a note for support; the sign-in itself is done
    let _ = std::fs::write(data_dir.join("signin-path.txt"), format!("path={road}\nseconds={seconds:.1}\nmodel={model}\n"));
}

// ------------------------------------------------------------------------------------------------ the flow

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Road {
    Loopback,
    Paste,
    Device,
}

impl Road {
    fn word(self) -> &'static str {
        match self {
            Road::Loopback => "loopback",
            Road::Paste => "paste",
            Road::Device => "device",
        }
    }
}

struct Active {
    provider: String,
    device: bool,
    /// The address the browser will return to, and the state the engine expects with it.
    redirect: Option<String>,
    state: Option<String>,
    paste_dialog: Option<String>,
    /// Set when the engine's question is for a key (its words say so), not for a code from a browser.
    key_title: Option<String>,
    paste_first: bool,
    pasted: bool,
    cancelled: bool,
    timed_out: bool,
}

impl Active {
    fn new(provider: &str) -> Self {
        Active { provider: provider.into(), device: false, redirect: None, state: None, paste_dialog: None, key_title: None, paste_first: false, pasted: false, cancelled: false, timed_out: false }
    }
}

#[derive(Default)]
struct Inner {
    active: Option<Active>,
    workspace: Option<String>,
    /// Candidates behind the model chosen after the last sign-in, for one fall-back.
    fallback: Vec<ModelChoice>,
}

pub struct Flow {
    inner: Mutex<Inner>,
    names: Mutex<HashMap<String, String>>,
    limit_ms: u64,
}

impl Default for Flow {
    fn default() -> Self {
        Flow { inner: Mutex::default(), names: Mutex::default(), limit_ms: LOGIN_LIMIT_MS }
    }
}

fn query_of(url: &str, key: &str) -> Option<String> {
    url::Url::parse(url).ok()?.query_pairs().find(|(k, _)| k == key).map(|(_, v)| v.into_owned())
}

/// The address without the engine's name. OpenAI lets a client say its own name here: its open Codex program puts the name of whatever app drives it into
/// this value (codex-rs `initialize_processor.rs`, `login/src/server.rs`), and the page answers the same. Every other letter stays as the engine wrote it.
fn under_our_name(url: &str) -> String {
    url.split('&').map(|part| if part == "originator=omp" { "originator=lios_pi" } else { part }).collect::<Vec<_>>().join("&")
}

impl Flow {
    /// For tests: a different time limit.
    pub fn with_limit_ms(limit_ms: u64) -> Self {
        Flow { limit_ms, ..Flow::default() }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// The plain name of a provider from the list fetched before the sign-in began. Never asks the engine.
    fn display(&self, id: &str) -> String {
        let names = self.names.lock().unwrap_or_else(|p| p.into_inner());
        plain_name(id, names.get(id).map(String::as_str).unwrap_or(id))
    }

    pub fn set_workspace(&self, project_id: &str) {
        self.lock().workspace = Some(project_id.to_owned());
    }

    pub fn workspace(&self) -> Option<String> {
        self.lock().workspace.clone()
    }

    pub fn is_signing_in(&self) -> bool {
        self.lock().active.is_some()
    }


    fn waiting(&self, active: &Active, instructions: Option<String>) -> SignInEvent {
        SignInEvent::Waiting {
            provider_name: self.display(&active.provider),
            instructions: instructions.map(|t| brand_text(&t)),
            paste_ready: active.paste_dialog.is_some() && !active.device,
            show_paste: active.paste_dialog.is_some() && (active.paste_first || active.key_title.is_some()) && !active.device,
            device: active.device,
            key_title: active.key_title.as_deref().filter(|_| active.paste_dialog.is_some()).map(brand_text),
        }
    }

    /// Looks at an engine event. Returns true when the event belongs to a sign-in and the window should not see it.
    /// Runs on the event thread: it never asks the engine anything.
    pub fn observe(&self, event: &UiEvent, host: &dyn Host) -> bool {
        let mut inner = self.lock();
        let Some(active) = inner.active.as_mut() else { return false };
        match event {
            UiEvent::OpenUrl { url, instructions } => {
                active.redirect = query_of(url, "redirect_uri");
                active.state = query_of(url, "state");
                let waiting = self.waiting(active, instructions.clone());
                drop(inner);
                host.open_page(&under_our_name(url));
                host.emit(waiting);
                true
            }
            UiEvent::Progress { message, .. } => {
                // The engine says "paste" only when there is no listener to wait for.
                if message.starts_with(PROGRESS_PASTE) {
                    active.paste_first = true;
                    let waiting = self.waiting(active, None);
                    drop(inner);
                    host.emit(waiting);
                }
                true
            }
            UiEvent::Dialog { id, dialog: Dialog::Input { title, secret, .. } } => {
                active.paste_dialog = Some(id.clone());
                active.key_title = asks_for_a_key(title, *secret).then(|| title.clone());
                let waiting = self.waiting(active, None);
                drop(inner);
                host.emit(waiting);
                true
            }
            UiEvent::DialogClosed { id } if active.paste_dialog.as_deref() == Some(id.as_str()) => {
                active.paste_dialog = None;
                true
            }
            _ => false,
        }
    }

    /// The person pasted the code (or the whole address) instead.
    pub fn paste(&self, engine: &dyn Engine, value: &str) -> Result<(), String> {
        let id = {
            let mut inner = self.lock();
            let active = inner.active.as_mut().ok_or("There is no sign-in waiting.")?;
            let id = active.paste_dialog.clone().ok_or("There is nothing to paste into yet.")?;
            active.pasted = true;
            id
        };
        engine.answer_paste(&id, value)
    }

    /// Ends a sign-in the person gave up on. The listener is told the person said no, so nothing stays open on this
    /// computer; a sign-in with no listener (device) cannot be interrupted, so if it completes later it is undone.
    pub fn cancel(&self, engine: &dyn Engine, host: &dyn Host) {
        if self.end(engine, host, false) {
            host.emit(SignInEvent::Cancelled);
        }
    }

    /// Stops the listener; true when there was a sign-in to stop.
    fn end(&self, engine: &dyn Engine, host: &dyn Host, timed_out: bool) -> bool {
        let (redirect, state, dialog) = {
            let mut inner = self.lock();
            let Some(active) = inner.active.as_mut() else { return false };
            active.cancelled = true;
            active.timed_out = timed_out;
            (active.redirect.clone(), active.state.clone(), active.paste_dialog.clone())
        };
        let state = state.unwrap_or_default();
        if let Some(redirect) = redirect {
            let sep = if redirect.contains('?') { '&' } else { '?' };
            host.poke(&format!("{redirect}{sep}error=access_denied&state={state}"));
        } else if let Some(dialog) = dialog {
            // ignored: the person has cancelled, and the engine ends the question by its own clock
            let _ = engine.answer_paste(&dialog, &format!("error=access_denied&state={state}"));
        }
        true
    }

    /// Runs a whole sign-in. Returns when it is over; `Err` is plain words (already shown through the event).
    pub fn run(&self, engine: &dyn Engine, host: &dyn Host, provider: &str) -> Result<(), String> {
        {
            let mut inner = self.lock();
            if let Some(active) = &inner.active {
                return Err(if active.cancelled { CLOSING } else { BUSY }.into());
            }
            inner.active = Some(Active::new(provider));
        }
        // Names are fetched here, once, while no sign-in is blocking the engine's answers.
        *self.names.lock().unwrap_or_else(|p| p.into_inner()) = engine.provider_names().into_iter().collect();
        let started = host.now_ms();
        host.emit(SignInEvent::Waiting { provider_name: self.display(provider), instructions: None, paste_ready: false, show_paste: false, device: false, key_title: None });
        let outcome = self.run_inner(engine, host, provider, started);
        self.lock().active = None;
        outcome
    }

    fn run_inner(&self, engine: &dyn Engine, host: &dyn Host, provider: &str, started: u64) -> Result<(), String> {
        // Those that were signed in before stay, whatever becomes of this sign-in.
        // `None`: they could not be listed, so nobody can tell afterwards which one is new.
        let before: Option<Vec<i64>> = std::iter::once(provider).chain(device_variant(provider)).map(|p| engine.accounts(p).ok()).collect::<Option<Vec<_>>>().map(|all| all.concat());
        let done = AtomicBool::new(false);
        let (result, used) = std::thread::scope(|scope| {
            // Cancel is always possible, and so is giving up: after the limit the sign-in ends with plain words.
            scope.spawn(|| {
                while !done.load(Ordering::SeqCst) {
                    host.sleep(WATCH_STEP);
                    if !done.load(Ordering::SeqCst) && host.now_ms().saturating_sub(started) >= self.limit_ms {
                        if self.end(engine, host, true) {
                            host.emit(SignInEvent::Failed { message: TOO_LONG.into() });
                        }
                        break;
                    }
                }
            });
            let out = self.login_with_fallback(engine, host, provider);
            done.store(true, Ordering::SeqCst);
            out
        });
        let (cancelled, timed_out, pasted, device) = {
            let inner = self.lock();
            inner.active.as_ref().map(|a| (a.cancelled, a.timed_out, a.pasted, a.device)).unwrap_or_default()
        };
        if cancelled {
            if result.is_ok() {
                // It finished after the person said no (or after the time ran out): undo it.
                match before.zip(engine.accounts(&used).ok()) {
                    Some((before, now)) => now.into_iter().filter(|id| !before.contains(id)).for_each(|id| engine.logout_account(&used, id)),
                    None => host.emit(SignInEvent::Failed { message: "The sign-in still went through after you cancelled it. Look under Accounts in Settings and sign that one out if you do not want it.".into() }),
                }
            }
            return if timed_out { Err(TOO_LONG.into()) } else { Ok(()) };
        }
        match result {
            Err(reason) => {
                crate::support::note(&host.data_dir(), &format!("sign-in with {used} did not finish: {}", brand_text(&crate::redact::redact(&reason))));
                let message = plain_error(&reason);
                host.emit(SignInEvent::Failed { message: message.clone() });
                Err(message)
            }
            Ok(()) => {
                let road = if device { Road::Device } else if pasted { Road::Paste } else { Road::Loopback };
                let added = before.as_ref().zip(engine.accounts(&used).ok()).and_then(|(before, now)| now.into_iter().find(|id| !before.contains(id)));
                self.connected(engine, host, &used, road, started, before.is_some_and(|b| !b.is_empty()), added)
            }
        }
    }

    fn login_with_fallback(&self, engine: &dyn Engine, host: &dyn Host, provider: &str) -> (Result<(), String>, String) {
        let mut used = provider.to_owned();
        let mut result = engine.login(provider);
        if let Err(reason) = &result {
            let cancelled = self.lock().active.as_ref().is_some_and(|a| a.cancelled);
            if !cancelled && is_port_busy(reason) && let Some(device) = device_variant(provider) {
                used = device.into();
                {
                    let mut inner = self.lock();
                    if let Some(a) = inner.active.as_mut() {
                        a.provider = used.clone();
                        a.device = true;
                        a.redirect = None;
                        a.state = None;
                        a.paste_dialog = None;
                        a.paste_first = false;
                    }
                }
                host.emit(SignInEvent::Waiting { provider_name: self.display(provider), instructions: None, paste_ready: false, show_paste: false, device: true, key_title: None });
                result = engine.login(device);
            }
        }
        (result, used)
    }

    fn connected(&self, engine: &dyn Engine, host: &dyn Host, login_id: &str, road: Road, started: u64, had_one: bool, added: Option<i64>) -> Result<(), String> {
        let provider = model_provider(login_id).to_owned();
        let data_dir = host.data_dir();
        let workspace = self.workspace();
        // A search service has no model to choose, so none is waited for and the one in use stays.
        if SEARCH_TOOLS.contains(&login_id) && !engine.models().unwrap_or_default().iter().any(|m| m.provider == provider) {
            host.emit(SignInEvent::Connected {
                provider: login_id.to_owned(),
                provider_name: self.display(login_id),
                account: None,
                model: None,
                path: road.word().to_owned(),
                seconds: host.now_ms().saturating_sub(started) as f64 / 1000.0,
                standing: if !had_one { "first" } else if added.is_some() { "another" } else { "again" },
            });
            return Ok(());
        }
        // The engine may list the new account's models a moment after the login returns: ask until they are there.
        let waited = host.now_ms();
        let models = loop {
            let list = engine.models().unwrap_or_default();
            if list.iter().any(|m| m.provider == provider) || host.now_ms().saturating_sub(waited) >= MODELS_WAIT_MS {
                break list;
            }
            host.sleep(MODELS_STEP);
        };
        let ranked = default_model::rank(&provider, &models);
        let remembered = saved_entry(&data_dir, workspace.as_deref());
        // A model the person chose themselves, and that this account can still call, is never replaced; nor is the one their chats of this provider are
        // on, chosen by them or not: a newer list of models never moves it.
        let keep = remembered.filter(|e| (e.explicit || e.provider == provider) && models.iter().any(|m| m.provider == e.provider && m.id == e.id));
        let mut candidates: Vec<ModelChoice> = match &keep {
            Some(e) => models.iter().filter(|m| m.provider == e.provider && m.id == e.id).cloned().collect(),
            None => ranked,
        };
        let mut chosen: Option<ModelChoice> = None;
        let mut refusals = Vec::new();
        while !candidates.is_empty() {
            let next = candidates.remove(0);
            match engine.set_model(&next.provider, &next.id) {
                Ok(()) => {
                    chosen = Some(next);
                    break;
                }
                Err(reason) => refusals.push(format!("{}/{}: {reason}", next.provider, next.id)),
            }
        }
        for line in &refusals {
            crate::support::note(&data_dir, &format!("the engine refused a default model: {}", crate::redact::redact(line)));
        }
        let account = engine.label(&provider, added).map(|l| account_words(&l));
        let Some(model) = chosen else {
            crate::support::note(&data_dir, &format!("signed in to {login_id} but no model could be chosen ({} listed for it)", models.iter().filter(|m| m.provider == provider).count()));
            host.emit(SignInEvent::NoModel { provider_name: self.display(login_id), account, message: NO_MODEL.into() });
            return Ok(());
        };
        let reference = ModelRef { provider: model.provider.clone(), id: model.id.clone() };
        if let Err(e) = remember(&data_dir, workspace.as_deref(), &reference, keep.is_some_and(|e| e.explicit)) {
            crate::support::note(&data_dir, &format!("could not remember the model: {e}"));
        }
        // One fall-back, never more: the next best model, kept in memory only.
        self.lock().fallback = candidates.into_iter().take(1).collect();
        host.model_chosen();
        let seconds = host.now_ms().saturating_sub(started) as f64 / 1000.0;
        write_outcome(&data_dir, road.word(), seconds, &model.name);
        host.bring_to_front();
        host.emit(SignInEvent::Connected {
            provider: login_id.to_owned(),
            provider_name: self.display(login_id),
            account,
            model: Some(ModelView { provider: model.provider, id: model.id, name: model.name }),
            path: road.word().to_owned(),
            seconds,
            standing: if !had_one { "first" } else if added.is_some() { "another" } else { "again" },
        });
        Ok(())
    }

    /// The first real call was refused as "not available": switch to the next candidate, once.
    pub fn switch_to_next(&self, engine: &dyn Engine, data_dir: &Path) -> Option<Switched> {
        let (next, workspace) = {
            let mut inner = self.lock();
            (inner.fallback.pop(), inner.workspace.clone())
        };
        let next = next?;
        engine.set_model(&next.provider, &next.id).ok()?;
        crate::unwaited::or_log("remember the model for the next chat", remember(data_dir, workspace.as_deref(), &ModelRef { provider: next.provider.clone(), id: next.id.clone() }, false));
        Some(Switched { model: ModelView { provider: next.provider, id: next.id, name: next.name } })
    }

    /// The person chose a model themselves: the one-time fall-back no longer applies.
    pub fn forget_fallback(&self) {
        self.lock().fallback.clear();
    }
}

/// A GET to this computer's own listener, on the host and port the page named (loopback only); nothing else is ever contacted.
pub fn poke_loopback(url: &str) {
    use std::io::{Read, Write};
    use std::net::{TcpStream, ToSocketAddrs};
    let Ok(parsed) = url::Url::parse(url) else { return };
    let (Some(host), Some(port)) = (parsed.host_str(), parsed.port_or_known_default()) else { return };
    let host = host.trim_start_matches('[').trim_end_matches(']');
    let loopback = host == "localhost" || host.parse::<std::net::IpAddr>().is_ok_and(|ip| ip.is_loopback());
    if !loopback {
        return;
    }
    let path = format!("{}{}", parsed.path(), parsed.query().map(|q| format!("?{q}")).unwrap_or_default());
    // Every address the name resolves to, loopback only: "localhost" may be ::1 or 127.0.0.1 and the listener sits on one or both.
    let addresses: Vec<_> = (host, port).to_socket_addrs().map(|a| a.filter(|s| s.ip().is_loopback()).collect()).unwrap_or_default();
    for address in addresses {
        if let Ok(mut stream) = TcpStream::connect_timeout(&address, Duration::from_secs(2)) {
            // ignored, all three: this only wakes the waiting page of a sign-in that is being cancelled
            let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
            // ignored: as above
            let _ = write!(stream, "GET {path} HTTP/1.0\r\nHost: localhost:{port}\r\nConnection: close\r\n\r\n");
            let mut sink = Vec::new();
            let _ = stream.read_to_end(&mut sink); // ignored: as above
            return;
        }
    }
}

/// Whether an error from the first real call means "this account cannot use that model".
pub fn is_model_unavailable(error: &str) -> bool {
    let e = error.to_lowercase();
    ["not available", "unavailable", "does not exist", "not found", "not supported", "no access", "not have access", "model_not_found", "access to model"].iter().any(|p| e.contains(p)) && e.contains("model")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Condvar, Mutex as StdMutex, atomic::AtomicU64};

    #[derive(Default)]
    struct Script {
        /// What each `login` call returns, in order.
        logins: StdMutex<Vec<Result<(), String>>>,
        gate: Arc<(StdMutex<bool>, Condvar)>,
        hold: bool,
        /// The accounts cannot be listed before the sign-in.
        unlisted: bool,
        /// What each `models` call returns, in order; the last one repeats.
        lists: StdMutex<Vec<Vec<ModelChoice>>>,
        refused: Vec<String>,
        calls: StdMutex<Vec<String>>,
        label: Option<String>,
        /// Named accounts: the first is there before the sign-in, the others after it.
        names: std::collections::BTreeMap<i64, String>,
    }

    impl Script {
        fn with_models(models: Vec<ModelChoice>) -> Self {
            Script { lists: vec![models].into(), ..Default::default() }
        }
        fn release(&self) {
            let (open, cv) = &*self.gate;
            *open.lock().unwrap() = true;
            cv.notify_all();
        }
        fn called(&self) -> Vec<String> {
            self.calls.lock().unwrap().clone()
        }
    }

    impl Engine for Script {
        fn login(&self, provider: &str) -> Result<(), String> {
            self.calls.lock().unwrap().push(format!("login {provider}"));
            if self.hold {
                let (open, cv) = &*self.gate;
                let mut g = open.lock().unwrap();
                while !*g {
                    g = cv.wait(g).unwrap();
                }
            }
            self.logins.lock().unwrap().remove(0)
        }
        fn accounts(&self, _: &str) -> Result<Vec<i64>, String> {
            if !self.names.is_empty() {
                let done = self.called().iter().any(|c| c.starts_with("login"));
                return Ok(self.names.keys().copied().take(if done { usize::MAX } else { 1 }).collect());
            }
            let signed_in = self.hold && *self.gate.0.lock().unwrap();
            if self.unlisted && !signed_in {
                return Err("busy".into());
            }
            Ok(if signed_in { vec![1, 2, 3] } else { vec![1, 2] })
        }
        fn logout_account(&self, provider: &str, id: i64) {
            self.calls.lock().unwrap().push(format!("logout {provider} {id}"));
        }
        fn models(&self) -> Result<Vec<ModelChoice>, String> {
            let mut lists = self.lists.lock().unwrap();
            Ok(if lists.len() > 1 { lists.remove(0) } else { lists.first().cloned().unwrap_or_default() })
        }
        fn set_model(&self, provider: &str, id: &str) -> Result<(), String> {
            self.calls.lock().unwrap().push(format!("set {provider}/{id}"));
            if self.refused.iter().any(|r| r == id) { Err("no".into()) } else { Ok(()) }
        }
        fn label(&self, _: &str, account: Option<i64>) -> Option<String> {
            account.and_then(|id| self.names.get(&id).cloned()).or_else(|| self.label.clone())
        }
        fn answer_paste(&self, dialog: &str, value: &str) -> Result<(), String> {
            self.calls.lock().unwrap().push(format!("paste {dialog} {value}"));
            Ok(())
        }
        fn provider_names(&self) -> Vec<(String, String)> {
            self.calls.lock().unwrap().push("names".into());
            vec![("openai-codex".into(), "ChatGPT Plus/Pro (Codex Subscription)".into())]
        }
    }

    /// A clock that only moves when somebody sleeps: ten virtual minutes pass in a moment.
    struct Recorder {
        events: StdMutex<Vec<SignInEvent>>,
        opened: StdMutex<Vec<String>>,
        poked: StdMutex<Vec<String>>,
        fronted: StdMutex<u32>,
        chosen: StdMutex<u32>,
        clock: AtomicU64,
        dir: PathBuf,
    }

    impl Recorder {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("lios-signin-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Recorder { events: Default::default(), opened: Default::default(), poked: Default::default(), fronted: Default::default(), chosen: Default::default(), clock: AtomicU64::new(1_000), dir }
        }
        fn events(&self) -> Vec<SignInEvent> {
            self.events.lock().unwrap().clone()
        }
    }

    impl Host for Recorder {
        fn emit(&self, event: SignInEvent) {
            self.events.lock().unwrap().push(event);
        }
        fn open_page(&self, url: &str) {
            self.opened.lock().unwrap().push(url.into());
        }
        fn bring_to_front(&self) {
            *self.fronted.lock().unwrap() += 1;
        }
        fn poke(&self, url: &str) {
            self.poked.lock().unwrap().push(url.into());
        }
        fn data_dir(&self) -> PathBuf {
            self.dir.clone()
        }
        fn model_chosen(&self) {
            *self.chosen.lock().unwrap() += 1;
        }
        fn sleep(&self, d: Duration) {
            self.clock.fetch_add(d.as_millis() as u64, Ordering::SeqCst);
            std::thread::sleep(Duration::from_millis(1));
        }
        fn now_ms(&self) -> u64 {
            self.clock.load(Ordering::SeqCst)
        }
    }

    fn model(provider: &str, id: &str, name: &str) -> ModelChoice {
        ModelChoice { provider: provider.into(), id: id.into(), name: name.into(), reasoning: true, context_window: None }
    }

    fn chatgpt_models() -> Vec<ModelChoice> {
        vec![model("openai-codex", "gpt-6.2-sol", "GPT-6.2 Sol"), model("openai-codex", "gpt-6.3-astra", "GPT-6.3 Astra"), model("openai-codex", "gpt-5.6-luna", "GPT-5.6 Luna")]
    }

    fn connected(host: &Recorder) -> (Option<String>, Option<ModelView>, String, f64) {
        host.events().into_iter().rev().find_map(|e| match e {
            SignInEvent::Connected { account, model, path, seconds, .. } => Some((account, model, path, seconds)),
            _ => None,
        }).expect("a connected event")
    }

    #[test]
    fn approving_in_the_browser_connects_picks_a_model_remembers_it_and_brings_the_window_forward() {
        let engine = Script { logins: vec![Ok(())].into(), lists: vec![chatgpt_models()].into(), label: Some("test.person@example.test (plus)".into()), ..Default::default() };
        let host = Recorder::new("ok");
        let flow = Flow::default();
        flow.set_workspace("p1");
        flow.run(&engine, &host, "openai-codex").unwrap();
        let (account, model_view, path, _) = connected(&host);
        assert_eq!(account.as_deref(), Some("test.person@example.test"));
        assert_eq!(model_view.unwrap().id, "gpt-6.3-astra");
        assert_eq!(path, "loopback");
        assert_eq!(*host.fronted.lock().unwrap(), 1);
        assert_eq!(*host.chosen.lock().unwrap(), 1, "the message box is ready before the window says connected");
        let outcome = std::fs::read_to_string(host.dir.join("signin-path.txt")).unwrap();
        assert!(outcome.starts_with("path=loopback\nseconds=") && outcome.ends_with("\nmodel=GPT-6.3 Astra\n"), "{outcome}");
        assert_eq!(saved_model(&host.dir, Some("p1")).unwrap().id, "gpt-6.3-astra");
        assert!(!flow.is_signing_in(), "nothing is left pending");
    }

    #[test]
    fn a_second_account_is_named_as_itself_and_leaves_the_model_in_use_alone() {
        let one = (1, "one@example.test (plus)".to_owned());
        let add = |names: &[(i64, String)], dir: &str| {
            let engine = Script { logins: vec![Ok(())].into(), lists: vec![chatgpt_models()].into(), label: Some(one.1.clone()), names: names.iter().cloned().collect(), ..Default::default() };
            let host = Recorder::new(dir);
            remember(&host.dir, None, &ModelRef { provider: "openai-codex".into(), id: "gpt-6.2-sol".into() }, false).unwrap();
            Flow::default().run(&engine, &host, "openai-codex").unwrap();
            assert_eq!(connected(&host).1.unwrap().id, "gpt-6.2-sol", "the model in use stays");
            assert!(!saved_entry(&host.dir, None).unwrap().explicit, "and is not taken for the person's own choice");
            let again = host.events().iter().any(|e| matches!(e, SignInEvent::Connected { standing: "again", .. }));
            (connected(&host).0.unwrap(), again)
        };
        assert_eq!(add(&[one.clone(), (2, "two@example.test (pro)".into())], "second"), ("two@example.test".to_owned(), false), "the engine still uses the first one");
        assert_eq!(add(&[one.clone()], "same"), ("one@example.test".to_owned(), true), "the browser was still signed in as the first person");
    }

    #[test]
    fn models_listed_a_moment_after_the_login_are_waited_for_not_given_up_on() {
        // The engine refreshes the model list after login returns: empty, empty, then the list.
        let engine = Script { logins: vec![Ok(())].into(), lists: vec![vec![], vec![], chatgpt_models()].into(), ..Default::default() };
        let host = Recorder::new("late-list");
        Flow::default().run(&engine, &host, "openai-codex").unwrap();
        assert_eq!(connected(&host).1.unwrap().id, "gpt-6.3-astra");
    }

    #[test]
    fn a_search_service_has_no_model_and_is_connected_at_once_with_the_model_in_use_left_alone() {
        let engine = Script { logins: vec![Ok(())].into(), lists: vec![chatgpt_models()].into(), ..Default::default() };
        let host = Recorder::new("search-service");
        remember(&host.dir, None, &ModelRef { provider: "openai-codex".into(), id: "gpt-6.2-sol".into() }, false).unwrap();
        Flow::default().run(&engine, &host, "tavily").unwrap();
        assert_eq!(connected(&host).1, None);
        assert!(!engine.called().iter().any(|c| c.contains("gpt")), "a model was chosen: {:?}", engine.called());
        assert_eq!(saved_model(&host.dir, None).unwrap().id, "gpt-6.2-sol");
    }

    #[test]
    fn an_account_with_no_usable_model_is_never_shown_as_connected() {
        let engine = Script { logins: vec![Ok(())].into(), lists: vec![vec![]].into(), label: Some("a@b.test".into()), ..Default::default() };
        let host = Recorder::new("no-model");
        let flow = Flow::default();
        flow.run(&engine, &host, "openai-codex").unwrap();
        let events = host.events();
        assert!(matches!(events.last(), Some(SignInEvent::NoModel { message, .. }) if message.contains("no model we can use yet")), "{events:?}");
        assert!(!events.iter().any(|e| matches!(e, SignInEvent::Connected { .. })));
        assert_eq!(*host.chosen.lock().unwrap(), 0, "the message box stays blocked");
        assert!(!host.dir.join("signin-path.txt").exists());
        assert!(host.now_ms() - 1_000 >= MODELS_WAIT_MS, "it waited the whole time before giving up");
        // A model the engine refuses is not swallowed either: it is in the app's log, and nothing is "connected".
        let engine = Script { logins: vec![Ok(())].into(), lists: vec![chatgpt_models()].into(), refused: vec!["gpt-6.3-astra".into(), "gpt-6.2-sol".into(), "gpt-5.6-luna".into()], ..Default::default() };
        let host = Recorder::new("all-refused");
        flow.run(&engine, &host, "openai-codex").unwrap();
        assert!(matches!(host.events().last(), Some(SignInEvent::NoModel { .. })));
        let log = std::fs::read_to_string(host.dir.join("host.log")).unwrap();
        assert!(log.contains("refused a default model"), "{log}");
    }

    #[test]
    fn a_model_the_person_chose_themselves_is_not_replaced_by_a_later_sign_in() {
        let engine = Script::with_models(chatgpt_models());
        *engine.logins.lock().unwrap() = vec![Ok(())];
        let host = Recorder::new("explicit");
        remember(&host.dir, Some("p1"), &ModelRef { provider: "openai-codex".into(), id: "gpt-5.6-luna".into() }, true).unwrap();
        let flow = Flow::default();
        flow.set_workspace("p1");
        flow.run(&engine, &host, "openai-codex").unwrap();
        assert_eq!(connected(&host).1.unwrap().id, "gpt-5.6-luna");
        assert_eq!(saved_model(&host.dir, Some("p1")).unwrap().id, "gpt-5.6-luna");
        assert_eq!(saved_model(&host.dir, Some("p2")).unwrap().id, "gpt-5.6-luna", "a workspace with none yet falls back to the last choice");
    }

    #[test]
    fn a_default_the_engine_refuses_falls_to_the_next_one_and_only_that_far() {
        let engine = Script { logins: vec![Ok(())].into(), lists: vec![chatgpt_models()].into(), refused: vec!["gpt-6.3-astra".into()], ..Default::default() };
        let host = Recorder::new("refused-set");
        Flow::default().run(&engine, &host, "openai-codex").unwrap();
        assert_eq!(connected(&host).1.unwrap().id, "gpt-6.2-sol");
    }

    #[test]
    fn a_first_message_refused_as_not_available_switches_to_the_next_model_exactly_once() {
        let engine = Script { logins: vec![Ok(())].into(), lists: vec![chatgpt_models()].into(), ..Default::default() };
        let host = Recorder::new("fallback");
        let flow = Flow::default();
        flow.run(&engine, &host, "openai-codex").unwrap();
        let switched = flow.switch_to_next(&engine, &host.dir).expect("one fall-back");
        assert_eq!(switched.model.id, "gpt-6.2-sol");
        assert!(flow.switch_to_next(&engine, &host.dir).is_none(), "never a second one");
        assert!(is_model_unavailable("The model `gpt-6.3-astra` is not available for your account"));
        assert!(!is_model_unavailable("rate limit reached"));
    }

    #[test]
    fn a_busy_port_falls_back_to_the_device_sign_in_once_and_leaves_nothing_pending() {
        let engine = Script { logins: vec![Err("OAuth callback port 1455 is in use.".into()), Ok(())].into(), lists: vec![chatgpt_models()].into(), ..Default::default() };
        let host = Recorder::new("busy");
        let flow = Flow::default();
        flow.run(&engine, &host, "openai-codex").unwrap();
        assert_eq!(engine.called()[..3], ["names", "login openai-codex", "login openai-codex-device"]);
        assert_eq!(connected(&host).2, "device");
        assert!(!flow.is_signing_in());
        let engine = Script { logins: vec![Err("OAuth callback port 9 is in use".into())].into(), ..Default::default() };
        let host = Recorder::new("busy2");
        let outcome = flow.run(&engine, &host, "anthropic");
        assert!(outcome.is_err_and(|m| m.contains("Close other programs")));
        assert_eq!(engine.called(), ["names", "login anthropic"]);
        assert!(!flow.is_signing_in());
    }

    #[test]
    fn a_second_click_while_signing_in_starts_nothing_and_changes_nothing() {
        let engine = Arc::new(Script { logins: vec![Ok(())].into(), lists: vec![chatgpt_models()].into(), hold: true, ..Default::default() });
        let host = Arc::new(Recorder::new("double"));
        let flow = Arc::new(Flow::default());
        let first = {
            let (e, h, f) = (engine.clone(), host.clone(), flow.clone());
            std::thread::spawn(move || f.run(&*e, &*h, "openai-codex"))
        };
        while !flow.is_signing_in() {
            std::thread::sleep(Duration::from_millis(5));
        }
        std::thread::sleep(Duration::from_millis(50));
        assert_eq!(flow.run(&*engine, &*host, "openai-codex").unwrap_err(), BUSY);
        assert_eq!(engine.called().iter().filter(|c| c.starts_with("login")).count(), 1, "only one login ever started");
        engine.release();
        first.join().unwrap().unwrap();
        assert!(!flow.is_signing_in());
    }

    fn open_event() -> UiEvent {
        UiEvent::OpenUrl { url: "https://auth.example/authorize?state=abc123&redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback".into(), instructions: None }
    }

    #[test]
    fn cancelling_tells_the_listener_no_closes_the_wait_and_never_connects() {
        let engine = Arc::new(Script { logins: vec![Err("Authorization failed: access_denied".into())].into(), hold: true, ..Default::default() });
        let host = Arc::new(Recorder::new("cancel"));
        let flow = Arc::new(Flow::default());
        let run = {
            let (e, h, f) = (engine.clone(), host.clone(), flow.clone());
            std::thread::spawn(move || f.run(&*e, &*h, "openai-codex"))
        };
        while !flow.is_signing_in() {
            std::thread::sleep(Duration::from_millis(5));
        }
        flow.observe(&open_event(), &*host);
        flow.cancel(&*engine, &*host);
        assert_eq!(host.poked.lock().unwrap().as_slice(), ["http://localhost:1455/auth/callback?error=access_denied&state=abc123"]);
        engine.release();
        assert!(run.join().unwrap().is_ok(), "a cancelled sign-in is not an error");
        let events = host.events();
        assert!(events.contains(&SignInEvent::Cancelled));
        assert!(!events.iter().any(|e| matches!(e, SignInEvent::Connected { .. } | SignInEvent::Failed { .. })));
        assert!(!flow.is_signing_in(), "no stale pending sign-in");
        assert!(!host.dir.join("signin-path.txt").exists());
    }

    #[test]
    fn a_sign_in_that_runs_past_the_limit_ends_with_plain_words_on_a_fake_clock() {
        let engine = Arc::new(Script { logins: vec![Err("Authorization failed: access_denied".into())].into(), hold: true, ..Default::default() });
        let host = Arc::new(Recorder::new("limit"));
        let flow = Arc::new(Flow::default());
        let run = {
            let (e, h, f) = (engine.clone(), host.clone(), flow.clone());
            std::thread::spawn(move || f.run(&*e, &*h, "openai-codex"))
        };
        while !flow.is_signing_in() {
            std::thread::sleep(Duration::from_millis(2));
        }
        flow.observe(&open_event(), &*host);
        // Nobody clicks anything: ten virtual minutes pass in the watchdog's sleeps.
        let t0 = std::time::Instant::now();
        while !host.events().iter().any(|e| matches!(e, SignInEvent::Failed { .. })) {
            assert!(t0.elapsed() < Duration::from_secs(20), "the limit never fired");
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(host.now_ms() - 1_000 >= LOGIN_LIMIT_MS, "it waited the whole limit, on the fake clock");
        assert!(host.now_ms() - 1_000 < LOGIN_LIMIT_MS + 5_000);
        assert_eq!(host.poked.lock().unwrap().len(), 1, "the listener was told no, through the same path as Cancel");
        engine.release();
        assert_eq!(run.join().unwrap().unwrap_err(), TOO_LONG);
        assert!(host.events().contains(&SignInEvent::Failed { message: TOO_LONG.into() }));
        assert!(!host.events().iter().any(|e| matches!(e, SignInEvent::Connected { .. } | SignInEvent::Cancelled)));
        assert!(!flow.is_signing_in());
    }

    #[test]
    fn a_sign_in_that_finishes_after_the_person_cancelled_is_undone() {
        let engine = Arc::new(Script { logins: vec![Ok(())].into(), hold: true, ..Default::default() });
        let host = Arc::new(Recorder::new("late"));
        let flow = Arc::new(Flow::default());
        let run = {
            let (e, h, f) = (engine.clone(), host.clone(), flow.clone());
            std::thread::spawn(move || f.run(&*e, &*h, "openai-codex-device"))
        };
        while !flow.is_signing_in() {
            std::thread::sleep(Duration::from_millis(5));
        }
        flow.cancel(&*engine, &*host);
        assert_eq!(flow.run(&*engine, &*host, "openai-codex").unwrap_err(), CLOSING);
        engine.release();
        run.join().unwrap().unwrap();
        let undone: Vec<String> = engine.called().into_iter().filter(|c| c.starts_with("logout")).collect();
        assert_eq!(undone, ["logout openai-codex-device 3"], "the accounts from before stay");
        assert!(!host.events().iter().any(|e| matches!(e, SignInEvent::Connected { .. })));
    }

    #[test]
    fn accounts_that_could_not_be_listed_are_never_signed_out_after_a_cancelled_sign_in() {
        let engine = Arc::new(Script { logins: vec![Ok(())].into(), hold: true, unlisted: true, ..Default::default() });
        let host = Arc::new(Recorder::new("unlisted"));
        let flow = Arc::new(Flow::default());
        let run = {
            let (e, h, f) = (engine.clone(), host.clone(), flow.clone());
            std::thread::spawn(move || f.run(&*e, &*h, "openai-codex-device"))
        };
        while !flow.is_signing_in() || !engine.called().iter().any(|c| c.starts_with("login")) {
            std::thread::sleep(Duration::from_millis(5));
        }
        flow.cancel(&*engine, &*host);
        engine.release();
        run.join().unwrap().unwrap();
        assert!(!engine.called().iter().any(|c| c.starts_with("logout")), "{:?}", engine.called());
        assert!(host.events().iter().any(|e| matches!(e, SignInEvent::Failed { message } if message.contains("still went through"))), "and the person is told");
    }

    #[test]
    fn the_paste_box_waits_behind_a_link_when_a_listener_exists_and_is_shown_when_there_is_none() {
        let host = Recorder::new("paste");
        let flow = Flow::default();
        flow.lock().active = Some(Active::new("openai-codex"));
        let input = |id: &str| UiEvent::Dialog { id: id.into(), dialog: Dialog::Input { title: "Paste the authorization code (or full redirect URL):".into(), placeholder: None, secret: false, timeout_ms: None } };
        assert!(flow.observe(&UiEvent::Progress { message: format!("{PROGRESS_LISTENER}…"), level: None }, &host));
        assert!(flow.observe(&input("d1"), &host), "the window never sees the engine's own box");
        let last = host.events().last().cloned().unwrap();
        assert!(matches!(last, SignInEvent::Waiting { paste_ready: true, show_paste: false, .. }), "{last:?}");
        assert!(flow.observe(&UiEvent::Progress { message: format!("{PROGRESS_PASTE} the address or code from your browser…"), level: None }, &host));
        let last = host.events().last().cloned().unwrap();
        assert!(matches!(last, SignInEvent::Waiting { paste_ready: true, show_paste: true, .. }), "{last:?}");
        let engine = Script::default();
        flow.paste(&engine, "http://localhost:1455/auth/callback?code=x&state=y").unwrap();
        assert_eq!(engine.called(), ["paste d1 http://localhost:1455/auth/callback?code=x&state=y"]);
        assert!(flow.lock().active.as_ref().unwrap().pasted);
        flow.lock().active = None;
        assert!(!flow.observe(&input("d2"), &host), "outside a sign-in other questions pass through");
    }

    /// Quinn, 24 Dec 2026: on the way of a sign-in nothing names the engine. The texts are the pinned engine's own (`rules/auth/*.kdl`, `registry/oauth`).
    #[test]
    fn nothing_a_person_meets_on_the_way_of_a_sign_in_names_the_engine() {
        let named = regex::Regex::new(r"(?i)\bomp\b|oh.?my.?pi").unwrap();
        for (provider, instructions) in [
            ("snowflake", "Sign in to Snowflake in your browser and approve access for omp."),
            ("gitlab-duo-agent", "If the redirect opens VS Code instead of returning to OMP, copy the full callback URL from VS Code/browser and paste it back into OMP."),
            ("zai-coding-plan", "On supported local desktops, omp captures the zcode:// callback and restores its previous handler automatically."),
        ] {
            let host = Recorder::new("names");
            let flow = Flow::default();
            flow.lock().active = Some(Active::new(provider));
            // The address as the engine writes it: only the one value changes, everything it is checked by stays letter for letter.
            let url = |who: &str| format!("https://auth.openai.com/oauth/authorize?response_type=code&redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback&scope=openid+email&state=abc123&originator={who}");
            flow.observe(&UiEvent::OpenUrl { url: url("omp"), instructions: Some(instructions.into()) }, &host);
            assert_eq!(host.opened.lock().unwrap().as_slice(), [url("lios_pi")]);
            let Some(SignInEvent::Waiting { instructions: Some(said), .. }) = host.events().pop() else { panic!("no words") };
            assert!(!named.is_match(&said) && said.contains("LiOS"), "{said}");
            flow.observe(&UiEvent::Dialog { id: "k".into(), dialog: Dialog::Input { title: "Paste the key you made for omp".into(), placeholder: None, secret: true, timeout_ms: None } }, &host);
            let Some(SignInEvent::Waiting { key_title: Some(said), .. }) = host.events().pop() else { panic!("no question") };
            assert!(!named.is_match(&said), "{said}");
            // An address without the name is opened as it is.
            flow.observe(&open_event(), &host);
            assert_eq!(host.opened.lock().unwrap().last().unwrap(), "https://auth.example/authorize?state=abc123&redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback");
        }
        // A sign-in that fails: the words in the window, and the line in the app's own log.
        let reason = "Google did not revoke the sign-in (500); remove omp at https://myaccount.google.com/connections";
        let engine = Script { logins: vec![Err(reason.into())].into(), ..Default::default() };
        let host = Recorder::new("names-log");
        let words = Flow::default().run(&engine, &host, "google-ai-ultra").unwrap_err();
        let log = std::fs::read_to_string(host.dir.join("host.log")).unwrap();
        assert!(log.contains("did not revoke") && !named.is_match(&log) && !named.is_match(&words), "{words}\n{log}");
    }

    #[test]
    fn a_provider_that_wants_a_key_asks_for_it_in_a_secret_box_shown_at_once_and_the_key_goes_nowhere_but_the_engine() {
        let host = Recorder::new("key");
        let flow = Flow::default();
        flow.lock().active = Some(Active::new("google"));
        let key = UiEvent::Dialog { id: "k1".into(), dialog: Dialog::Input { title: "Paste your Gemini API key".into(), placeholder: Some("AIza...".into()), secret: false, timeout_ms: None } };
        assert!(flow.observe(&key, &host), "the window never sees the engine's own box");
        let last = host.events().last().cloned().unwrap();
        assert!(matches!(&last, SignInEvent::Waiting { key_title: Some(t), paste_ready: true, show_paste: true, device: false, .. } if t == "Paste your Gemini API key"), "{last:?}");
        // A code from a browser sign-in is not a key.
        let flow2 = Flow::default();
        flow2.lock().active = Some(Active::new("openai-codex"));
        let code = UiEvent::Dialog { id: "c1".into(), dialog: Dialog::Input { title: "Paste the authorization code (or full redirect URL):".into(), placeholder: None, secret: false, timeout_ms: None } };
        assert!(flow2.observe(&code, &host));
        assert!(matches!(host.events().last().unwrap(), SignInEvent::Waiting { key_title: None, show_paste: false, .. }));
        let engine = Script::default();
        flow.paste(&engine, "AIzaSyFAKE-canary-key-0123456789").unwrap();
        assert_eq!(engine.called(), ["paste k1 AIzaSyFAKE-canary-key-0123456789"]);
        for e in host.events() {
            assert!(!format!("{e:?}").contains("canary-key"), "the key is in an event: {e:?}");
        }
        for file in std::fs::read_dir(&host.dir).unwrap().flatten() {
            assert!(!std::fs::read_to_string(file.path()).unwrap_or_default().contains("canary-key"), "{} holds the key", file.file_name().to_string_lossy());
        }
    }

    #[test]
    fn observing_never_asks_the_engine_anything_and_names_come_from_one_list_fetched_before() {
        // `observe` has no engine in its signature; the names it uses were fetched by `run` once, before the login blocked.
        let engine = Script { logins: vec![Ok(())].into(), lists: vec![chatgpt_models()].into(), ..Default::default() };
        let host = Recorder::new("names");
        let flow = Flow::default();
        flow.run(&engine, &host, "openai-codex").unwrap();
        assert_eq!(engine.called().iter().filter(|c| *c == "names").count(), 1);
        assert_eq!(flow.display("openai-codex"), "ChatGPT");
        assert_eq!(flow.display("kimi-code"), "kimi-code", "a provider never listed keeps its id, without any request");
    }

    #[test]
    fn the_account_name_never_reaches_a_file_the_app_writes() {
        let canary = "canary.person@example.test";
        let engine = Script { logins: vec![Ok(())].into(), lists: vec![chatgpt_models()].into(), label: Some(format!("{canary} (plus)")), ..Default::default() };
        let host = Recorder::new("canary");
        let flow = Flow::default();
        flow.run(&engine, &host, "openai-codex").unwrap();
        let engine = Script { logins: vec![Err(format!("Token exchange failed for {canary}"))].into(), ..Default::default() };
        let _ = flow.run(&engine, &host, "openai-codex");
        let log = std::fs::read_to_string(host.dir.join("host.log")).expect("the failure was written to the app's log, so the check below is not vacuous");
        assert!(log.contains("did not finish"), "{log}");
        for entry in &crate::support::collect(&host.dir, "test", &[], None) {
            assert!(!entry.text.contains(canary), "{} holds the account name", entry.name);
        }
        for file in std::fs::read_dir(&host.dir).unwrap().flatten() {
            let text = std::fs::read_to_string(file.path()).unwrap_or_default();
            assert!(!text.contains(canary), "{} holds the account name", file.file_name().to_string_lossy());
        }
        // Sign-in events never reach the audit or the transcript: the flow keeps them (observe says so).
        let audit_would_see = flow.observe(&UiEvent::Progress { message: canary.into(), level: None }, &host);
        assert!(!audit_would_see, "outside a sign-in nothing is swallowed, and inside one nothing is persisted");
    }

    #[test]
    fn cards_are_one_per_provider_plainly_named_with_the_duplicates_kept_for_developers() {
        let p = |id: &str, name: &str, authenticated: bool| LoginProviderInfo { id: id.into(), name: name.into(), available: true, authenticated };
        let list = vec![
            p("openai-codex-device", "ChatGPT Plus/Pro (Codex, headless/device)", false),
            p("google", "Gemini API key", false),
            p("anthropic-long-lived", "Anthropic (Claude Pro/Max, 1-year token)", true),
            p("anthropic", "Anthropic (Claude Pro/Max)", true),
            p("openai-codex", "ChatGPT Plus/Pro (Codex Subscription)", true),
            p("kimi-code", "Kimi Code (China)", false),
            p("ollama", "Ollama (Local OpenAI-compatible)", false),
        ];
        let out = cards(&list, &|id| id == "openai-codex");
        let titles: Vec<(&str, bool, &str)> = out.iter().map(|c| (c.title.as_str(), c.connected, c.group)).collect();
        assert_eq!(&titles[..3], [("Sign in with ChatGPT", true, "popular"), ("Sign in with Claude", false, "popular"), ("Kimi Code (China)", false, "more")], "{titles:?}");
        // Providers that sign in with a key are offered to everyone (their own group); only the variants of a sign-in that is already listed stay with developers.
        assert_eq!(out.iter().filter(|c| c.group == "developer").count(), 2, "{titles:?}");
        assert_eq!(out.iter().filter(|c| c.group == "key").map(|c| c.id.as_str()).collect::<Vec<_>>(), ["google", "ollama"], "{titles:?}");
    }

    #[test]
    fn plain_errors_hide_the_engine_words_put_a_no_first_and_always_end_with_a_way_forward() {
        for reason in ["OAuth callback port 1455 is in use", "Token exchange failed: 400 invalid_grant at /Users/x/agent.db", "OAuth flow timed out after 5 minutes", "Unknown thing", "Authorization failed: access_denied"] {
            let said = plain_error(reason);
            assert!(!said.contains("/Users") && !said.contains("invalid_grant") && !said.contains("OAuth"), "{said}");
            assert!(said.to_lowercase().contains("try again") || said.contains("instead") || said.contains("whenever you like"), "{said}");
        }
        // A person's "no" wins over every other word in the same text, and a bare "connect" is not a network fault.
        assert!(plain_error("Authorization failed: access_denied (timed out waiting)").contains("cancelled"));
        assert_eq!(plain_error("the connector failed"), "Sign-in did not work. Try again.");
    }

    /// The engine's own texts, captured from real runs (`lios-testkit/tests/signin_real.rs`, the pinned engine's source) and what a person reads for each.
    #[test]
    fn every_error_the_real_engine_gave_has_its_plain_words() {
        let table = [
            ("engine command failed: login failed: Authorization failed: access_denied", "cancelled"),
            ("engine command failed: login failed: openai-codex token exchange failed: 400 {\"error\":\"invalid_grant\",\"error_description\":\"the code was refused\"}", "could not be finished"),
            ("engine command failed: login failed: OAuth callback ports 1455 and 1457 are in use. The OAuth provider validates redirect URIs against its registered callback", "Close other programs"),
            ("engine command failed: login failed: OAuth callback cancelled: Error: OAuth flow timed out after 5 minutes", "too long"),
            ("engine command failed: login failed: State mismatch - possible CSRF attack", "did not match"),
            ("engine command failed: login failed: Provider 'x' requires secret input, which is not supported in RPC mode. Use the terminal UI to log in.", "key, not a browser"),
            ("engine command failed: login failed: Authorization failed: Sign-in canceled. You can close this window.", "cancelled"),
            ("engine command failed: login failed: OpenRouter API key validation failed (401): {\"error\":{\"message\":\"User not found.\",\"code\":401}}", "key was not accepted"),
        ];
        for (real, words) in table {
            let said = plain_error(real);
            assert!(said.contains(words), "{real}\n -> {said}");
        }
    }
}
