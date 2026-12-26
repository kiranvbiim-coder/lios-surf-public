//! Connecting LiOS-Surf to the person's own LiOS Company: the commands the window calls, and the hidden `company-bridge` mode the
//! engine starts for each connected Company. The rules live in `lios_company` (design note I). Here: the OS password store, the
//! folders, and the Tauri commands.
//!
//! A connected Company is a host-made Suite folder (`modules/company-<id>/`), so the engine, the approval card, the seatbelts,
//! "Pause AI" and the audit trail all apply to it without any special case. Its token lives only in the password store.

use lios_engine::unwaited::or_log;
use lios_company::{CompanyProblem, Connected, Host, TokenStore, UreqTransport, store_problem};
use serde::Serialize;
use tauri::{AppHandle, Manager};

/// The computer's password store (Keychain, Credential Manager, the kernel keyring), one entry per connection id.
// The same store is also wrapped in settings.rs and in lios-engine's secrets_os.rs: join them only with a case that reads a key saved the old way.
struct OsTokenStore;

const SERVICE: &str = "LiOS-Surf Company";

impl OsTokenStore {
    fn entry(id: &str) -> Result<keyring::Entry, CompanyProblem> {
        keyring::Entry::new(SERVICE, id).map_err(|_| store_problem())
    }
}

impl TokenStore for OsTokenStore {
    fn get(&self, id: &str) -> Result<Option<lios_company::Secret>, CompanyProblem> {
        match Self::entry(id)?.get_password() {
            Ok(value) => Ok(Some(lios_company::Secret::new(value))),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(store_problem()),
        }
    }

    fn set(&self, id: &str, token: &lios_company::Secret) -> Result<(), CompanyProblem> {
        Self::entry(id)?
            .set_password(token.expose())
            .map_err(|_| store_problem())
    }

    fn delete(&self, id: &str) -> Result<(), CompanyProblem> {
        match Self::entry(id)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(store_problem()),
        }
    }
}

/// What the window gets when something did not work: the sentence and what to do next, never a code or a body.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Problem {
    /// "ended", "unreachable", "older", "waiting", "other": a hint for the window's tone, not for logic on text.
    kind: &'static str,
    text: String,
    next_step: String,
}

impl From<CompanyProblem> for Problem {
    fn from(problem: CompanyProblem) -> Self {
        use lios_company::ProblemKind::*;
        let kind = match problem.kind {
            ConnectionEnded | CodeUsed => "ended",
            Unreachable | Unavailable | RateLimited => "unreachable",
            OlderCompany | VersionMismatch | ToolUnavailable => "older",
            WaitingForApproval => "waiting",
            _ => "other",
        };
        Problem {
            kind,
            text: problem.text,
            next_step: problem.next_step,
        }
    }
}

fn host(app: &AppHandle) -> Result<Host, Problem> {
    let broken = || Problem {
        kind: "other",
        text: "LiOS-Surf could not find its own folder on this computer.".into(),
        next_step: "Restart LiOS-Surf and try again.".into(),
    };
    let data = app.path().app_local_data_dir().map_err(|_| broken())?;
    Ok(Host {
        registry: data.join("companies"),
        modules: data.join("modules"),
        command: std::env::current_exe().map_err(|_| broken())?,
    })
}

/// The hidden mode. The engine starts `<this app> company-bridge <id> <registry folder>` as the one server of a Company's Suite;
/// it speaks MCP on standard input and output and exits when the engine closes them. Returns the exit code when this run was that
/// mode (the window is then never built), else `None`. It takes no flag that prints a token: the token goes only into the HTTPS
/// request, and only for the one connection whose id it was given.
pub fn bridge_exit_code() -> Option<i32> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    (args.first().map(String::as_str) == Some("company-bridge"))
        .then(|| lios_company::run_bridge_stdio(&args[1..], &OsTokenStore))
}

/// Tidies after the Suites screen or a move: Suite folders follow this app's binary, and a Company whose Suite was removed is
/// disconnected completely. Reads nothing from Company.
pub fn refresh_at_start(app: &AppHandle) {
    if let Ok(host) = host(app) {
        for id in lios_company::rewrite_all(&host, &OsTokenStore) {
            or_log("renew a Company's Suite folder", Err::<(), _>(id));
        }
    }
}

/// Pasted connection code in; what this Company lets the AI do, in words, out.
#[tauri::command]
pub async fn connect_company(app: AppHandle, code: String) -> Result<Connected, Problem> {
    let host = host(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        lios_company::connect(&host, &OsTokenStore, UreqTransport::default(), &code)
            .map_err(Problem::from)
    })
    .await
    .map_err(|_| Problem::from(CompanyProblem::unreachable()))?
}

/// The connected Companies, as last read from them (no network).
#[tauri::command]
pub fn list_company(app: AppHandle) -> Result<Vec<Connected>, Problem> {
    Ok(lios_company::list(&host(&app)?, &OsTokenStore))
}

/// Asks Company again what this connection can do, and updates the Suite to match.
#[tauri::command]
pub async fn check_company(app: AppHandle, id: String) -> Result<Connected, Problem> {
    let host = host(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        lios_company::check(&host, &OsTokenStore, UreqTransport::default(), &id)
            .map_err(Problem::from)
    })
    .await
    .map_err(|_| Problem::from(CompanyProblem::unreachable()))?
}

/// Takes the connection off this computer (token, entry and Suite). The admin can also switch it off in Company.
#[tauri::command]
pub fn disconnect_company(app: AppHandle, id: String) -> Result<(), Problem> {
    lios_company::disconnect(&host(&app)?, &OsTokenStore, &id).map_err(Problem::from)
}
