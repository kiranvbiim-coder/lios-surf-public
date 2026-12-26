//! Connecting a Company on this computer, listing what is connected, checking it again and disconnecting it. Pure file and store
//! work around the client: the host (the app) supplies the folders, its own binary path, the token store and the transport.
//!
//! Where things go: the token only in the token store (the OS password store in the app); everything that is not a secret in
//! `<registry>/<id>.json`; and the Suite folder `<modules>/company-<id>/module.json` that makes the engine and the governance see it.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::capabilities::{ALL_NOUNS, Capabilities, ToolInfo};
use crate::client::{CompanyClient, ListedTool, Transport, redeem};
use crate::code::ConnectionCode;
use crate::module::{Registered, StoredTool, module_id, module_json, valid_id};
use crate::problem::{CompanyProblem, ProblemKind};
use crate::store::{TokenStore, store_problem};

/// Where this computer keeps things for connected Companies.
#[derive(Debug, Clone)]
pub struct Host {
    /// The non-secret registry (`<app data>/companies`).
    pub registry: PathBuf,
    /// The folder Suites live in (`<app data>/modules`).
    pub modules: PathBuf,
    /// This app's own binary: the engine starts the bridge through it.
    pub command: PathBuf,
}

/// One noun in the person's words and what the AI may do with it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    /// "clients", "deals and quotes", …
    pub what: String,
    /// "read" or "read and change".
    pub can: String,
    /// True when Company asks a person to approve changes to this itself.
    pub changes_wait_for_approval: bool,
}

/// What the person is told after connecting (and when checking again): all of it plain words.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Connected {
    pub id: String,
    pub company_name: String,
    pub connection_name: String,
    pub acts_as: String,
    /// "Read only" or "Read and change records".
    pub access: String,
    pub can_change: bool,
    pub expires_at: Option<String>,
    pub items: Vec<Item>,
    /// One sentence about what this Company cannot do for Pi yet (an older Company), or none.
    pub missing: Option<String>,
}

fn io_problem(_: io::Error) -> CompanyProblem {
    CompanyProblem::new(
        ProblemKind::Other,
        "LiOS-Surf could not save this connection on your computer.",
        "Check that your disk has room, then try again.",
    )
}

/// The short id of a connection: eight hex digits of a hash of the Company's address and the code's secret. The same code always
/// gives the same id, so a second try after a half-finished first connect finds the token the first one already stored.
fn short_id(code: &ConnectionCode) -> String {
    let digest = Sha256::digest(format!("{}\n{}", code.address(), code.token().expose()));
    digest.iter().take(4).map(|b| format!("{b:02x}")).collect()
}

fn write_atomic(path: &Path, text: &str) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let temporary = path.with_extension("tmp");
    fs::write(&temporary, text)?;
    fs::rename(&temporary, path)
}

fn registry_file(host: &Host, id: &str) -> PathBuf {
    host.registry.join(format!("{id}.json"))
}

fn module_file(host: &Host, id: &str) -> PathBuf {
    host.modules.join(module_id(id)).join("module.json")
}

fn save(host: &Host, entry: &Registered) -> Result<(), CompanyProblem> {
    let text = serde_json::to_string_pretty(entry).map_err(|_| store_problem())?;
    write_atomic(
        &module_file(host, &entry.id),
        &serde_json::to_string_pretty(&module_json(entry, &host.command, &host.registry))
            .map_err(|_| store_problem())?,
    )
    .map_err(io_problem)?;
    write_atomic(&registry_file(host, &entry.id), &text).map_err(io_problem)
}

fn view(entry: &Registered, capabilities: &Capabilities) -> Connected {
    let items = ALL_NOUNS
        .iter()
        .filter_map(|noun| {
            let access = capabilities.access(*noun);
            access.exists().then(|| Item {
                what: noun.plural().to_string(),
                can: if access.change || access.change_with_approval {
                    "read and change"
                } else {
                    "read"
                }
                .to_string(),
                changes_wait_for_approval: access.change_with_approval,
            })
        })
        .collect();
    Connected {
        id: entry.id.clone(),
        company_name: entry.company_name.clone(),
        connection_name: entry.connection_name.clone(),
        acts_as: entry.acts_as.clone(),
        access: if entry.can_change {
            "Read and change records"
        } else {
            "Read only"
        }
        .to_string(),
        can_change: entry.can_change,
        expires_at: entry.expires_at.clone(),
        items,
        missing: capabilities.describe_all_missing(),
    }
}

fn capabilities_of(entry: &Registered) -> Capabilities {
    let tools: Vec<ToolInfo> = entry
        .tools
        .iter()
        .map(|t| {
            ToolInfo::new(
                t.id.clone(),
                if t.change {
                    crate::capabilities::Effect::Change
                } else {
                    crate::capabilities::Effect::Read
                },
            )
        })
        .collect();
    Capabilities::from(&tools)
}

fn entry_from<T: Transport>(
    id: &str,
    address: &str,
    company_name: &str,
    client: &mut CompanyClient<T>,
) -> Result<(Registered, Capabilities), CompanyProblem> {
    let handshake = client.initialize()?;
    let mut listed: Vec<ListedTool> = client.tools()?;
    listed.retain(|t| !crate::module::withheld(&t.info.id) && !crate::module::withheld(&t.name));
    if let Some(problem) = crate::drift::drift(&listed) {
        return Err(problem);
    }
    let capabilities =
        Capabilities::from(&listed.iter().map(|t| t.info.clone()).collect::<Vec<_>>());
    let entry = Registered {
        id: id.to_string(),
        company_name: company_name.to_string(),
        address: address.to_string(),
        connection_name: handshake.connection_name.clone(),
        can_change: handshake.scope.can_change(),
        acts_as: handshake.acts_as_name.clone(),
        expires_at: handshake.expires_at.clone(),
        company_version: handshake.company_version.clone(),
        tools: listed
            .iter()
            .map(|t| StoredTool {
                name: t.name.clone(),
                id: t.info.id.clone(),
                change: t.info.effect != crate::capabilities::Effect::Read,
                external: t.external,
            })
            .collect(),
    };
    Ok((entry, capabilities))
}

/// Connects with what the person pasted: redeems a one-time code (once), keeps the token in the store, reads what this Company
/// lets the AI do and writes the Suite that makes it available. Nothing is written for a Company that cannot be reached or does not
/// speak LiOS-Surf. The token is never in a file, an argument or an answer.
pub fn connect<T: Transport, S: TokenStore + ?Sized>(
    host: &Host,
    store: &S,
    transport: T,
    pasted: &str,
) -> Result<Connected, CompanyProblem> {
    let code = ConnectionCode::parse(pasted)
        .map_err(|e| CompanyProblem::new(ProblemKind::BadInput, &e.0, ""))?;
    let id = short_id(&code);
    let token = if code.needs_redeem() {
        match store.get(&id)? {
            // A first try that redeemed but did not finish: the token is already kept, and the code is spent.
            Some(kept) => kept,
            None => {
                let token = redeem(&transport, &code)?;
                store.set(&id, &token)?;
                token
            }
        }
    } else {
        store.set(&id, code.token())?;
        code.token().clone()
    };
    let mut client = CompanyClient::new(code.endpoint(), token, transport);
    let (entry, capabilities) =
        match entry_from(&id, code.address(), code.company_name(), &mut client) {
            Ok(done) => done,
            Err(problem) => {
                // A connection Company has ended is no use to keep; one that merely could not be reached stays for the next try.
                if problem.kind == ProblemKind::ConnectionEnded {
                    let _ = store.delete(&id); // ignored: Company has ended it, so a key that stays opens nothing
                }
                return Err(problem);
            }
        };
    save(host, &entry)?;
    Ok(view(&entry, &capabilities))
}

/// Every connected Company (what was last read from it), oldest first. A connection whose Suite folder was removed some other way
/// (the Suites screen) is disconnected here: its token is deleted too, so nothing is left behind.
pub fn list<S: TokenStore + ?Sized>(host: &Host, store: &S) -> Vec<Connected> {
    registered(host, store)
        .iter()
        .map(|entry| view(entry, &capabilities_of(entry)))
        .collect()
}

fn registered<S: TokenStore + ?Sized>(host: &Host, store: &S) -> Vec<Registered> {
    let Ok(files) = fs::read_dir(&host.registry) else {
        return Vec::new();
    };
    let mut found: Vec<(std::time::SystemTime, Registered)> = Vec::new();
    for file in files.filter_map(Result::ok) {
        let path = file.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let Ok(entry) = fs::read_to_string(&path)
            .map_err(drop)
            .and_then(|t| serde_json::from_str::<Registered>(&t).map_err(drop))
        else {
            continue;
        };
        if !valid_id(&entry.id)
            || path.file_stem().and_then(|s| s.to_str()) != Some(entry.id.as_str())
        {
            continue;
        }
        if !module_file(host, &entry.id).exists() {
            let _ = store.delete(&entry.id); // ignored: tried again whenever the list is read
            let _ = fs::remove_file(&path); // ignored: the same
            continue;
        }
        let modified = file
            .metadata()
            .and_then(|m| m.modified())
            .unwrap_or(std::time::UNIX_EPOCH);
        found.push((modified, entry));
    }
    found.sort_by_key(|(modified, entry)| (*modified, entry.id.clone()));
    found.into_iter().map(|(_, entry)| entry).collect()
}

/// Rewrites every Suite folder from the registry, so it names this app's binary as it is now (an update or a move changes the
/// path) and carries the current contract rules. Reads nothing from Company and needs no token. Returns the ids of those that
/// could not be written: they still name the old binary.
pub fn rewrite_all<S: TokenStore + ?Sized>(host: &Host, store: &S) -> Vec<String> {
    registered(host, store).into_iter().filter(|entry| save(host, entry).is_err()).map(|entry| entry.id).collect()
}

/// Reads what this connection can do now (an admin may have changed it, or Company was updated), rewrites the Suite to match and
/// says what it found. An ended connection comes back as the "ask your admin for a new code" sentence.
pub fn check<T: Transport, S: TokenStore + ?Sized>(
    host: &Host,
    store: &S,
    transport: T,
    id: &str,
) -> Result<Connected, CompanyProblem> {
    let entry = registered(host, store)
        .into_iter()
        .find(|e| e.id == id)
        .ok_or_else(|| {
            CompanyProblem::new(
                ProblemKind::BadInput,
                "That Company is not connected on this computer.",
                "",
            )
        })?;
    let token = store.get(id)?.ok_or_else(|| {
        CompanyProblem::new(
            ProblemKind::ConnectionEnded,
            "This connection is no longer signed in on this computer.",
            "Connect to your company again with a new code from your admin.",
        )
    })?;
    let endpoint = format!("{}/api/mcp", entry.address);
    let mut client = CompanyClient::new(endpoint, token, transport);
    let (updated, capabilities) = entry_from(id, &entry.address, &entry.company_name, &mut client)?;
    save(host, &updated)?;
    Ok(view(&updated, &capabilities))
}

/// Removes the connection from this computer: the token, the registry entry and the Suite. Company itself is told nothing; the
/// admin can also switch the connection off there.
pub fn disconnect<S: TokenStore + ?Sized>(
    host: &Host,
    store: &S,
    id: &str,
) -> Result<(), CompanyProblem> {
    if !valid_id(id) {
        return Err(CompanyProblem::new(
            ProblemKind::BadInput,
            "That Company is not connected on this computer.",
            "",
        ));
    }
    store.delete(id)?;
    let gone = |removed: io::Result<()>| match removed {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(CompanyProblem::new(
            ProblemKind::Other,
            "The key of this Company is deleted, but its files on this computer could not be removed.",
            "Close anything that has them open, then press Disconnect again.",
        )),
        _ => Ok(()),
    };
    gone(fs::remove_dir_all(host.modules.join(module_id(id))))?;
    gone(fs::remove_file(registry_file(host, id)))
}

/// What the bridge needs to know about one connection (its address): read from the registry only, by a validated id.
pub fn load(registry: &Path, id: &str) -> Option<Registered> {
    if !valid_id(id) {
        return None;
    }
    let text = fs::read_to_string(registry.join(format!("{id}.json"))).ok()?;
    let entry: Registered = serde_json::from_str(&text).ok()?;
    (entry.id == id).then_some(entry)
}

/// The raw JSON of the registry entry, for tests.
#[doc(hidden)]
pub fn registry_json(host: &Host, id: &str) -> Option<Value> {
    serde_json::from_str(&fs::read_to_string(registry_file(host, id)).ok()?).ok()
}
