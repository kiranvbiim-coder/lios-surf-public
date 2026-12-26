//! Two accounts of one provider and a model that takes over, on the REAL pinned engine with the scripted model server: the eight cases of
//! LIOS-PI-ADVISOR/ACCOUNTS-AND-FALLBACKS.md. The credentials are made up and lie in a throwaway profile; the server tells the accounts apart by
//! their keys. Needs the staged engine and nothing else; LIOS_SKIP_REAL_ENGINE=1 skips knowingly.

use std::{path::{Path, PathBuf}, time::{Duration, Instant}};

use lios_engine::{ConfigStore, EndpointConfig, EngineHandle, EngineProcess, EventReceiver, LaunchConfig, ModelRef, Permissions, Profile, Secret, UiEvent, host_target};
use lios_testkit::Provider;

const ONE: &str = "made-up-access-one";
const TWO: &str = "made-up-access-two";
const SPARE: &str = "synthetic-not-a-secret";
/// Each request of the provider with two accounts costs $1.20 (1200 tokens).
const PRICE: &str = "        cost:\n          input: 1000\n          output: 0\n          cacheRead: 0\n          cacheWrite: 0\n";

fn engine() -> Option<PathBuf> {
    lios_testkit::isolate_home();
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.engine").join(host_target()).join(if cfg!(windows) { "omp.exe" } else { "omp" });
    if path.exists() {
        return Some(path);
    }
    assert!(std::env::var_os("LIOS_SKIP_REAL_ENGINE").is_some(), "no staged engine at {}", path.display());
    None
}

struct Case {
    root: PathBuf,
    profile: Profile,
    provider: Provider,
    permissions: Permissions,
    running: Option<(EngineProcess, EventReceiver)>,
}

/// The engine carries the program that reads and writes such a store; told to be that, it runs one statement. A `sqlite3` of the computer is not needed (a
/// fresh Linux and Windows have none).
fn sql(engine: &Path, database: &Path, statement: &str) {
    const RUN: &str = r#"import { Database } from "bun:sqlite"; const [file, statement] = process.argv.slice(-2); new Database(file, { readwrite: true }).run(statement);"#;
    let out = std::process::Command::new(engine).env("BUN_BE_BUN", "1").args(["-e", RUN]).arg(database).arg(statement).output().expect("the engine runs");
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
}

impl Case {
    /// `config` is the engine's own settings file. Two accounts are signed in to `twins`; `fixture` is the other provider, with a key.
    fn new(name: &str, config: &str) -> Option<Case> {
        let binary = engine()?;
        let root = std::env::temp_dir().join(format!("lios-accounts-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("project")).unwrap();
        let provider = Provider::start().unwrap();
        let profile = Profile::create(&root.join("profile")).unwrap();
        profile.write_endpoint(&EndpointConfig { provider: "fixture".into(), model_id: "lios-fixture".into(), model_name: "Spare".into(), base_url: provider.base_url(), context_window: 200_000_000, max_tokens: 1_000 }).unwrap();
        let models = profile.root().join("config/agent/models.yml");
        let twins = format!("  twins:\n    baseUrl: \"{}\"\n    auth: oauth\n    api: openai-completions\n    models:\n      - id: twin\n        name: Twin\n        reasoning: false\n        supportsTools: true\n        contextWindow: 200000000\n        maxTokens: 1000\n{PRICE}", provider.base_url());
        let text = std::fs::read_to_string(&models).unwrap();
        std::fs::write(&models, format!("{}\n{twins}", text.trim_end())).unwrap();
        std::fs::write(profile.root().join("config/agent/config.yml"), config).unwrap();
        // The engine makes its own store; the accounts are then put in as a sign-in would have.
        let _ = ConfigStore::new(binary.clone(), profile.clone()).omp(&["usage", "--json"]);
        let far = (std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() + 30 * 86_400_000) as u64;
        for (email, access) in [("one@example.test", ONE), ("two@example.test", TWO)] {
            let data = format!("{{\"access\":\"{access}\",\"refresh\":\"made-up\",\"expires\":{far},\"email\":\"{email}\"}}");
            sql(&binary, &profile.root().join("config/agent/agent.db"), &format!("INSERT INTO auth_credentials (provider, credential_type, data, identity_key) VALUES ('twins', 'oauth', '{data}', 'email:{email}');"));
        }
        let permissions = Permissions::default();
        permissions.set(lios_engine::PermissionMode::Auto);
        Some(Case { root, profile, provider, permissions, running: None })
    }

    /// Starts the engine on a new chat, or on `chat`; returns the chat's id.
    fn start(&mut self, chat: Option<&str>) -> String {
        let twin = ModelRef { provider: "twins".into(), id: "twin".into() };
        let (process, events) = EngineProcess::start(LaunchConfig {
            binary: engine().unwrap(),
            profile: self.profile.clone(),
            cwd: Some(self.root.join("project").canonicalize().unwrap()),
            model: Some(twin.clone()),
            api_key: Some(Secret::new(SPARE)),
            text_cap_bytes: lios_engine::DEFAULT_TEXT_CAP_BYTES,
            ready_timeout: Duration::from_secs(60),
            permissions: self.permissions.clone(),
        })
        .unwrap();
        let info = process.handle().open_session(&self.profile.sessions_dir(), chat.is_none().then_some(&twin), chat).unwrap();
        self.running = Some((process, events));
        info.id
    }

    fn handle(&self) -> EngineHandle {
        self.running.as_ref().unwrap().0.handle()
    }

    /// Sends a message and gives every event up to its result.
    fn ask(&self, message: &str) -> Vec<UiEvent> {
        self.ask_while(message, |_| {})
    }

    fn ask_while(&self, message: &str, mut seen: impl FnMut(&UiEvent)) -> Vec<UiEvent> {
        let (handle, message) = (self.handle(), message.to_owned());
        let worker = std::thread::spawn(move || handle.prompt(&message, Duration::from_secs(90)));
        let mut all = Vec::new();
        loop {
            let event = self.running.as_ref().unwrap().1.recv_timeout(Duration::from_secs(45)).unwrap_or_else(|e| panic!("stalled ({e:?}) after {all:#?}"));
            seen(&event);
            let over = matches!(event, UiEvent::PromptResult { .. });
            all.push(event);
            if over {
                let _ = worker.join().unwrap();
                return all;
            }
        }
    }

    /// The accounts that were asked since `from`, in order, by their keys; side requests (a chat's name) carry no tools and are left out.
    fn asked(&self, from: usize) -> Vec<String> {
        self.posts().into_iter().skip(from).collect()
    }

    fn posts(&self) -> Vec<String> {
        self.provider.requests().into_iter().filter(|r| r.method == "POST" && r.body["tools"].as_array().is_some_and(|t| !t.is_empty())).map(|r| r.authorization.unwrap_or_default().trim_start_matches("Bearer ").to_owned()).collect()
    }

    fn ids(&self) -> Vec<(i64, String)> {
        self.handle().accounts("twins").unwrap().into_iter().map(|a| (a.id, a.label)).collect()
    }

    fn stop(&mut self) {
        if let Some((process, _events)) = self.running.take() {
            let _ = process.shutdown(Duration::from_secs(15));
        }
    }
}

impl Drop for Case {
    fn drop(&mut self) {
        self.stop();
        if !std::thread::panicking() {
            let _ = std::fs::remove_dir_all(&self.root);
        }
    }
}

fn notes(events: &[UiEvent], from: &str) -> Vec<String> {
    events.iter().filter_map(|e| if let UiEvent::Note { source, text, .. } = e { (source == from).then(|| text.clone()) } else { None }).collect()
}

fn status(events: &[UiEvent]) -> &str {
    events.iter().find_map(|e| if let UiEvent::PromptResult { status, .. } = e { Some(status.as_str()) } else { None }).unwrap()
}

fn answered(events: &[UiEvent]) -> bool {
    status(events) == "completed" && events.iter().any(|e| matches!(e, UiEvent::AssistantDelta { text, .. } if !text.is_empty()))
}

/// Case 1.
#[test]
fn signing_out_of_one_account_leaves_the_other_answering() {
    let Some(mut case) = Case::new("signout", "") else { return };
    case.start(None);
    let ids = case.ids();
    assert_eq!(ids.len(), 2, "both made-up accounts are there: {ids:?}");
    assert!(answered(&case.ask("hello")));
    let used = case.posts().last().unwrap().clone();
    let (first, rest) = if used == ONE { (ids[0].0, TWO) } else { (ids[1].0, ONE) };
    case.handle().logout_account("twins", first).unwrap();
    assert_eq!(case.ids().len(), 1);
    let before = case.posts().len();
    assert!(answered(&case.ask("and again")));
    assert_eq!(case.asked(before), [rest]);
}

/// Case 2. The engine says nothing of the change; the line comes from the number on the answer.
#[test]
fn at_its_limit_the_next_account_answers_the_same_message_once_and_one_line_says_so() {
    let Some(mut case) = Case::new("next", "") else { return };
    case.start(None);
    assert!(answered(&case.ask("hello")));
    let first = case.posts().last().unwrap().clone();
    let other = if first == ONE { TWO } else { ONE };
    case.provider.limit_account(&first, 0, 3600);
    let before = case.posts().len();
    let turn = case.ask("please go on");
    assert!(answered(&turn), "{turn:#?}");
    let asked = case.asked(before);
    assert_eq!(asked.last().unwrap(), other, "{asked:?}");
    assert_eq!(asked.iter().filter(|k| *k == other).count(), 1, "the message reached the second account once: {asked:?}");
    assert_eq!(notes(&turn, "account").len(), 1, "{turn:#?}");
    assert!(!format!("{turn:?}").contains("example.test"), "no account is named in the chat");
    let said = case.provider.requests().last().unwrap().body["messages"].as_array().unwrap().iter().filter(|m| m["role"] == "user" && m.to_string().contains("please go on")).count();
    assert_eq!(said, 1, "the message stands in the chat once");
}

/// Case 3.
#[test]
fn with_every_account_at_its_limit_the_second_model_answers_and_the_first_comes_back_after_the_wait() {
    let Some(mut case) = Case::new("models", "retry:\n  baseDelayMs: 100\n  fallbackChains:\n    default:\n      - fixture/lios-fixture\n") else { return };
    case.start(None);
    assert!(answered(&case.ask("hello")));
    case.provider.limit_account(ONE, 0, 3);
    case.provider.limit_account(TWO, 0, 3);
    let turn = case.ask("please go on");
    assert!(answered(&turn), "{turn:#?}");
    assert_eq!(case.posts().last().unwrap(), SPARE);
    assert_eq!(notes(&turn, "model").len(), 1, "{turn:#?}");
    case.provider.lift_limit(ONE);
    case.provider.lift_limit(TWO);
    let end = Instant::now() + Duration::from_secs(60);
    loop {
        std::thread::sleep(Duration::from_secs(4));
        let turn = case.ask("and now?");
        assert!(answered(&turn));
        if case.posts().last().unwrap() != SPARE {
            assert_eq!(notes(&turn, "model"), ["twins/twin answers again."], "{turn:#?}");
            return;
        }
        assert!(Instant::now() < end, "the first model never came back");
    }
}

/// Case 4.
#[test]
fn a_step_that_was_done_when_the_limit_came_is_not_done_again() {
    let Some(mut case) = Case::new("step", "retry:\n  baseDelayMs: 100\n  fallbackChains:\n    default:\n      - fixture/lios-fixture\n") else { return };
    case.start(None);
    // Each account answers one request: the one that asks for the step, not the one after it.
    case.provider.limit_account(ONE, 1, 3600);
    case.provider.limit_account(TWO, 0, 3600);
    let turn = case.ask("TOOLCALL:bash:echo once >> done.txt");
    assert!(answered(&turn), "{turn:#?}");
    assert_eq!(turn.iter().filter(|e| matches!(e, UiEvent::ToolStart { .. })).count(), 1, "{turn:#?}");
    assert_eq!(std::fs::read_to_string(case.root.join("project/done.txt")).unwrap(), "once\n");
    assert_eq!(case.posts().last().unwrap(), SPARE);
}

/// A job that met every limit in its middle goes on from where it was when the limit is new again: the step done is not done twice.
#[test]
fn try_again_after_the_limit_goes_on_and_does_not_repeat_the_step_that_was_done() {
    let Some(mut case) = Case::new("midjob", "retry:\n  baseDelayMs: 50\n  maxRetries: 1\n  maxDelayMs: 500\n") else { return };
    case.start(None);
    case.provider.limit_account(ONE, 1, 3600);
    case.provider.limit_account(TWO, 0, 3600);
    let turn = case.ask("TOOLCALL:bash:echo once >> done.txt");
    assert_eq!(status(&turn), "error", "{turn:#?}");
    case.provider.lift_limit(ONE);
    let again = case.ask("/retry");
    assert!(answered(&again), "{again:#?}");
    assert_eq!(std::fs::read_to_string(case.root.join("project/done.txt")).unwrap(), "once\n");
}

/// Case 5, first half.
#[test]
fn when_the_next_model_fails_too_there_is_one_error_and_an_end() {
    let Some(mut case) = Case::new("both", "retry:\n  baseDelayMs: 50\n  maxRetries: 2\n  maxDelayMs: 1000\n  fallbackChains:\n    default:\n      - fixture/lios-fixture\n") else { return };
    case.start(None);
    case.provider.limit_account(ONE, 0, 3600);
    case.provider.limit_account(TWO, 0, 3600);
    case.provider.limit_account(SPARE, 0, 3600);
    let turn = case.ask("please go on");
    let errors: Vec<_> = turn.iter().filter_map(|e| if let UiEvent::PromptResult { error: Some(error), .. } = e { Some(error) } else { None }).collect();
    assert_eq!((status(&turn), errors.len()), ("error", 1), "{turn:#?}");
    assert!(case.posts().len() <= 12, "{:?}", case.posts());
    let done = case.posts().len();
    std::thread::sleep(Duration::from_secs(3));
    assert_eq!(case.posts().len(), done, "nothing goes on after the end");
}

/// Case 5, second half.
#[test]
fn stop_ends_the_wait_for_a_limit() {
    let Some(mut case) = Case::new("wait", "retry:\n  waitForUsageReset: true\n") else { return };
    case.start(None);
    case.provider.limit_account(ONE, 0, 3600);
    case.provider.limit_account(TWO, 0, 3600);
    let handle = case.handle();
    let mut stopped = None;
    let turn = case.ask_while("please go on", |event| {
        if let UiEvent::Working { key, wait_ms: Some(ms), text: Some(_), .. } = event && key == "retry" && *ms > 60_000 && stopped.is_none() {
            stopped = Some(Instant::now());
            let handle = handle.clone();
            std::thread::spawn(move || handle.abort());
        }
    });
    let stopped = stopped.unwrap_or_else(|| panic!("it never waited: {turn:#?}"));
    assert!(stopped.elapsed() < Duration::from_secs(5), "Stop took {:?}", stopped.elapsed());
    assert_ne!(status(&turn), "completed");
}

/// Cases 6 and 7: a chosen account is still chosen in the reopened chat. When it is at its limit another account answers, and with that the engine
/// gives the choice up: it stays with the other one, the chat says so once, and the person can choose again. A choice of an account that was signed
/// out ends the same way and never stands in the way of a message.
#[test]
fn a_chosen_account_is_kept_past_a_restart_until_another_one_has_to_answer() {
    let Some(mut case) = Case::new("pin", "retry:\n  fallbackChains:\n    default:\n      - fixture/lios-fixture\n") else { return };
    let chat = case.start(None);
    let data = case.root.join("kept");
    let mut ids = case.ids();
    ids.sort();
    let second = ids.iter().find(|(_, label)| label.contains("two@")).unwrap().0;
    let choose = |case: &Case| {
        case.handle().keep_to_account(Some(second)).unwrap();
        lios_engine::accounts::remember_pin(&data, &chat, "twins", Some(second)).unwrap();
    };
    // What the app does around every message; gives the account that answered and the lines about accounts.
    let send = |case: &Case, message: &str| {
        case.handle().settle_choice(&data, &chat);
        let mut turn = case.ask(message);
        assert!(answered(&turn), "{turn:#?}");
        case.handle().settle_choice(&data, &chat);
        while let Ok(event) = case.running.as_ref().unwrap().1.recv_timeout(Duration::from_millis(300)) {
            turn.push(event);
        }
        (case.posts().last().unwrap().clone(), notes(&turn, "account"))
    };
    let kept = || lios_engine::accounts::pins_of(&data, &chat).unwrap().get("twins").copied();

    choose(&case);
    assert_eq!(send(&case, "hello").0, TWO);
    case.stop();
    assert_eq!(case.start(Some(&chat)), chat);
    let mut again = case.ids();
    assert_eq!(again[0].0, second, "the engine names the chosen one first");
    again.sort();
    assert_eq!(again, ids, "the accounts are still there");
    let (who, said) = send(&case, "after the restart");
    assert_eq!(who, TWO, "the choice is kept past a restart");
    assert!(!said.iter().any(|s| s.starts_with("The account you chose")), "{said:?}");
    assert_eq!(kept(), Some(second));

    case.provider.limit_account(TWO, 0, 2);
    let (who, said) = send(&case, "at its limit");
    assert_eq!(who, ONE, "another account answers at the limit of the chosen one, before another model");
    assert_eq!(said.iter().filter(|s| s.starts_with("The account you chose could not answer")).count(), 1, "{said:?}");
    assert_eq!(kept(), None);
    let moved = case.handle().account_move().unwrap();
    assert_eq!((moved.provider.as_str(), moved.from, moved.to), ("twins", second, ids.iter().find(|i| i.0 != second).unwrap().0));
    case.provider.lift_limit(TWO);
    let (who, said) = send(&case, "and on");
    assert_eq!(who, ONE, "it stays with the one that answered");
    assert!(said.is_empty(), "said once: {said:?}");

    // Chosen again: it answers as soon as the engine no longer waits for its limit.
    let end = Instant::now() + Duration::from_secs(90);
    loop {
        choose(&case);
        if send(&case, "once more").0 == TWO {
            break;
        }
        assert!(Instant::now() < end, "the account that was chosen again never answered");
        std::thread::sleep(Duration::from_secs(4));
    }
    assert_eq!(kept(), Some(second));

    case.handle().logout_account("twins", second).unwrap();
    let (who, said) = send(&case, "signed out");
    assert_eq!(who, ONE, "the message is not refused");
    assert_eq!(said.iter().filter(|s| s.starts_with("The account you chose is signed out")).count(), 1, "{said:?}");
    assert_eq!(kept(), None);
    case.handle().keep_to_account(None).unwrap();
    assert!(case.handle().keep_to_account(Some(999)).is_err(), "an account that is not there");
}

/// Case 8. Every request costs $1.20 and the chat may cost $2.00: one request of each account, then no more.
#[test]
fn the_spending_stop_counts_across_a_change_of_account() {
    let Some(mut case) = Case::new("spend", "") else { return };
    case.permissions.set_usage_caps(lios_engine::usage_caps::UsageCaps { warn_cents: None, stop_cents: Some(200), stop_requests: None });
    case.start(None);
    assert!(answered(&case.ask("hello")));
    let first = case.posts().last().unwrap().clone();
    case.provider.limit_account(&first, 0, 3600);
    let turn = case.ask("and more");
    let before = case.posts().len();
    assert_ne!(case.posts().last().unwrap(), &first, "{turn:#?}");
    let refused = case.ask("one more");
    assert_eq!(case.posts().len(), before, "nothing is sent past the limit: {refused:#?}");
    assert_ne!(status(&refused), "completed");
}

/// Case 9. A list for every model of a provider, as a person writes it in the settings file: it is read as it is, a change beside it leaves it
/// alone, and it is the one that takes over.
#[test]
fn a_list_for_all_models_of_a_provider_is_kept_as_written_and_works() {
    let Some(mut case) = Case::new("wildcard", "retry:\n  baseDelayMs: 100\n  fallbackChains:\n    twins/*:\n      - fixture/lios-fixture\n") else { return };
    let store = ConfigStore::new(engine().unwrap(), case.profile.clone());
    let chains = |store: &ConfigStore| store.overrides().unwrap().remove("retry.fallbackChains").unwrap();
    let mut read = chains(&store);
    assert_eq!(read, serde_json::json!({"twins/*": ["fixture/lios-fixture"]}));
    read["smol"] = serde_json::json!(["fixture/lios-fixture"]);
    store.set("retry.fallbackChains", &read).unwrap();
    assert_eq!(chains(&store), serde_json::json!({"twins/*": ["fixture/lios-fixture"], "smol": ["fixture/lios-fixture"]}));
    case.start(None);
    case.provider.limit_account(ONE, 0, 3600);
    case.provider.limit_account(TWO, 0, 3600);
    let turn = case.ask("please go on");
    assert!(answered(&turn), "{turn:#?}");
    assert_eq!(case.posts().last().unwrap(), SPARE);
    assert_eq!(notes(&turn, "model").len(), 1, "{turn:#?}");
}
