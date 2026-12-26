//! `lios-sign`: the publisher's tool. Makes a signing key, signs a module folder, packs it into a zip, and signs a licence
//! file. The private key is a file the publisher keeps offline; the app only ever holds the matching public key.
//!
//!   lios-sign keygen <name>                       writes <name>.key (private, keep it safe) and prints the public key
//!   lios-sign keygen <name> --keychain            keeps the private key ONLY in the computer's password store (macOS Keychain, service
//!                                                 "LiOS Pi publisher key", account <name>): no file, never printed; prints the public key and fingerprint
//!   lios-sign export-key <name> | <encrypt>       for the backup in docs/KEY-BACKUP.md only: writes the stored private key to a PIPE (refuses a screen, a file and anything else that is not a pipe), for the encryption command
//!   lios-sign import-key <name> [--expect-fingerprint F] < decrypted   puts a restored key back into the password store (reads it from stdin, never an argument)
//!   lios-sign pubkey --key F|keychain:<name>      prints the public key and its fingerprint (sha256 of the key bytes, first 16 hex)
//!   lios-sign sign <folder> --key F --key-id ID   signs the folder in place (module.files.json, module.sig.json)
//!                                                 (everywhere a key is asked for, `--key keychain:<name>` reads it from the password store)
//!   lios-sign pack <folder> --out FILE.zip        zips a folder
//!   lios-sign licence --key F --key-id ID --product P --licensee NAME --from YYYY-MM-DD --until YYYY-MM-DD
//!                     [--seats N] --out FILE      writes a signed licence file
//!   lios-sign check <folder> [--allow-source]                   the definition-of-done check: contract, servers start, tool rules, notices, signature
//!   lios-sign conform <folder>                                  the module contract alone, no server started: tools block, read/write marks, undo on changes, window words, version, capabilities (the finance family is reserved), screens and their actions.
//!                                                               Exit 0 conforms, 1 breaks a rule (each named), 2 could not run (no folder, unreadable)
//!   lios-sign index --key F [--key-id ID] --out index.json [--base-url https://host/] [--serial N] [--valid-days D] [--platform P] <zip>...
//!                     makes the signed Suite directory (serial defaults to the time now, 30 days valid, key id to the key file's name)
//!   lios-sign verify-index <index.json> --trust ID=PUBLICKEYHEX | --trust PUBLICKEYHEX   signature, shape and end date
//!   lios-sign verify <folder|licence file> --trust ID=PUBLICKEYHEX [--product P]

use std::{env, fs, io::IsTerminal, io::Read, path::PathBuf, process::ExitCode};

use ed25519_dalek::SigningKey;
use lios_engine::signing::{
    Licence, TrustStore, TrustedKey, Verification, hex, parse_date, sign_licence, sign_module,
    unhex, verify_licence, verify_module,
};
use rand_core::OsRng;
use sha2::{Digest, Sha256};

fn fail(message: impl std::fmt::Display) -> ExitCode {
    eprintln!("lios-sign: {message}");
    ExitCode::from(2)
}

fn option(args: &[String], name: &str) -> Option<String> {
    args.iter()
        .position(|a| a == name)
        .and_then(|i| args.get(i + 1))
        .cloned()
}

/// Where private keys can live besides a file. The real one is the computer's password store; tests use memory.
trait KeyStore {
    fn get(&self, account: &str) -> Result<Option<String>, String>;
    fn put(&self, account: &str, secret: &str) -> Result<(), String>;
}

const KEYCHAIN_SERVICE: &str = "LiOS Pi publisher key";

struct OsKeychain;

impl OsKeychain {
    fn entry(account: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(KEYCHAIN_SERVICE, account).map_err(|e| format!("the computer's password store is not available: {e}"))
    }
}

impl KeyStore for OsKeychain {
    fn get(&self, account: &str) -> Result<Option<String>, String> {
        match Self::entry(account)?.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(format!("the password store could not be read: {e}")),
        }
    }

    // The secret goes to the store in this process (the Security framework): never on a command line, in a file or in a log.
    fn put(&self, account: &str, secret: &str) -> Result<(), String> {
        Self::entry(account)?.set_password(secret).map_err(|e| format!("the password store could not keep the key: {e}"))
    }
}

/// The first 16 hex characters of the SHA-256 of the 32 public key bytes: how a key is named in conversation.
fn fingerprint(public: &[u8; 32]) -> String {
    hex(&Sha256::digest(public))[..16].to_owned()
}

fn key_from_hex(text: &str, what: &str) -> Result<SigningKey, String> {
    let seed: [u8; 32] = unhex(text).and_then(|b| b.try_into().ok()).ok_or(format!("{what} is not a key"))?;
    Ok(SigningKey::from_bytes(&seed))
}

/// `--key FILE`, or `--key keychain:NAME` for a key kept in the password store.
fn read_key_with(store: &dyn KeyStore, args: &[String]) -> Result<SigningKey, String> {
    let spec = option(args, "--key").ok_or("--key FILE (or --key keychain:NAME) is required")?;
    if let Some(account) = spec.strip_prefix("keychain:") {
        let secret = store.get(account)?.ok_or(format!("no key named '{account}' in the password store"))?;
        return key_from_hex(&secret, &format!("the stored key '{account}'"));
    }
    let text = fs::read_to_string(&spec).map_err(|e| format!("cannot read {spec}: {e}"))?;
    key_from_hex(&text, &spec)
}

/// Puts a restored private key (64 hex characters, as `export-key` wrote it) into the store under `name`, never over an existing key.
fn import_into_store(store: &dyn KeyStore, name: &str, text: &str, expect: Option<&str>) -> Result<Vec<String>, String> {
    if name.is_empty() || name.contains(':') || name.contains('/') {
        return Err("the key name must be a plain word like limuria-suites-2026".into());
    }
    let key = key_from_hex(text.trim(), "what was read")?;
    let public = key.verifying_key().to_bytes();
    if let Some(want) = expect
        && fingerprint(&public) != want.trim()
    {
        return Err(format!("this is not the expected key: its fingerprint is {}, not {}. Nothing was stored.", fingerprint(&public), want.trim()));
    }
    if store.get(name)?.is_some() {
        return Err(format!("a key named '{name}' is already in the password store; it is not overwritten"));
    }
    store.put(name, &hex(&key.to_bytes()))?;
    Ok(vec![format!("Key restored into the password store as '{name}'."), format!("Public key:  {}", hex(&public)), format!("Fingerprint: {}", fingerprint(&public))])
}

fn read_key(args: &[String]) -> Result<SigningKey, String> {
    read_key_with(&OsKeychain, args)
}

/// Makes a key and keeps its private half in the password store only. Returns the lines to show (public facts only).
fn keygen_in_store(store: &dyn KeyStore, name: &str) -> Result<Vec<String>, String> {
    if name.is_empty() || name.contains(':') || name.contains('/') {
        return Err("the key name must be a plain word like limuria-suites-2026".into());
    }
    if store.get(name)?.is_some() {
        return Err(format!("a key named '{name}' is already in the password store; it is not overwritten"));
    }
    let key = SigningKey::generate(&mut OsRng);
    store.put(name, &hex(&key.to_bytes()))?;
    let public = key.verifying_key().to_bytes();
    Ok(vec![
        format!("Private key kept in the password store (service \"{KEYCHAIN_SERVICE}\", account \"{name}\"). No file was written and it was not shown."),
        format!("Key id:      {name}"),
        format!("Public key:  {}", hex(&public)),
        format!("Fingerprint: {}", fingerprint(&public)),
        "Back it up now: docs/KEY-BACKUP.md. Add the id, publisher name and public key to BUILTIN_KEYS in crates/lios-engine/src/signing.rs.".into(),
    ])
}

fn trust_from(args: &[String]) -> Result<TrustStore, String> {
    let mut keys = Vec::new();
    for (i, a) in args.iter().enumerate() {
        if a == "--trust" {
            let pair = args.get(i + 1).ok_or("--trust needs ID=PUBLICKEYHEX")?;
            let (id, key) = pair
                .split_once('=')
                .ok_or("--trust needs ID=PUBLICKEYHEX")?;
            let public: [u8; 32] = unhex(key)
                .and_then(|b| b.try_into().ok())
                .ok_or("the public key must be 64 hex characters")?;
            keys.push(TrustedKey {
                id: id.to_owned(),
                publisher: id.to_owned(),
                public,
            });
        }
    }
    Ok(TrustStore::new(keys))
}

/// True only when the descriptor is a pipe (fstat says FIFO). A terminal, a file, a device and a socket are all refused: a file would leave the
/// private key on disk in the clear.
#[cfg(unix)]
fn stdout_is_pipe(fd: &impl std::os::fd::AsFd) -> bool {
    use std::os::unix::fs::FileTypeExt;
    fd.as_fd().try_clone_to_owned().and_then(|own| fs::File::from(own).metadata()).map(|m| m.file_type().is_fifo()).unwrap_or(false)
}

/// Where there is no pipe type to ask for, anything but a terminal is accepted.
#[cfg(not(unix))]
fn stdout_is_pipe(_: &std::io::Stdout) -> bool {
    !std::io::stdout().is_terminal()
}

fn run(args: Vec<String>) -> Result<(), String> {
    let command = args.first().map(String::as_str).unwrap_or("");
    let rest = &args[1.min(args.len())..];
    match command {
        "keygen" => {
            let name = rest.first().ok_or("keygen needs a name, for example: lios-sign keygen limuria-2026")?;
            if rest.iter().any(|a| a == "--keychain") {
                for line in keygen_in_store(&OsKeychain, name)? {
                    println!("{line}");
                }
                return Ok(());
            }
            let file = PathBuf::from(format!("{name}.key"));
            if file.exists() {
                return Err(format!("{} already exists; it is not overwritten", file.display()));
            }
            let key = SigningKey::generate(&mut OsRng);
            fs::write(&file, hex(&key.to_bytes())).map_err(|e| e.to_string())?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).map_err(|e| e.to_string())?;
            }
            println!("Private key written to {} (keep it offline and backed up; anyone who has it can sign as you).", file.display());
            println!("Key id:     {name}");
            println!("Public key: {}", hex(&key.verifying_key().to_bytes()));
            println!("Fingerprint: {}", fingerprint(&key.verifying_key().to_bytes()));
            println!("Add the id, your publisher name and the public key to BUILTIN_KEYS in crates/lios-engine/src/signing.rs.");
            Ok(())
        }
        "export-key" => {
            let name = rest.first().ok_or("export-key needs the key's name")?;
            if !stdout_is_pipe(&std::io::stdout()) {
                return Err("export-key only writes to a pipe, never to the screen or a file: pipe it straight into the encryption command in docs/KEY-BACKUP.md".into());
            }
            let secret = OsKeychain.get(name)?.ok_or(format!("no key named '{name}' in the password store"))?;
            print!("{secret}");
            Ok(())
        }
        "import-key" => {
            let name = rest.first().ok_or("import-key needs the name to keep the key under")?;
            if std::io::stdin().is_terminal() {
                return Err("import-key reads the key from a pipe: decrypt the backup into it (docs/KEY-BACKUP.md)".into());
            }
            let mut text = String::new();
            std::io::stdin().take(1024).read_to_string(&mut text).map_err(|e| e.to_string())?;
            for line in import_into_store(&OsKeychain, name, &text, option(rest, "--expect-fingerprint").as_deref())? {
                println!("{line}");
            }
            Ok(())
        }
        "pubkey" => {
            let public = read_key(rest)?.verifying_key().to_bytes();
            println!("Public key:  {}", hex(&public));
            println!("Fingerprint: {}", fingerprint(&public));
            Ok(())
        }
        "sign" => {
            let folder = PathBuf::from(rest.first().ok_or("sign needs a folder")?);
            let key = read_key(rest)?;
            let id = option(rest, "--key-id").ok_or("--key-id is required")?;
            sign_module(&folder, &key, &id).map_err(|e| e.to_string())?;
            println!("Signed {} with key '{id}'.", folder.display());
            Ok(())
        }
        "pack" => {
            let folder = PathBuf::from(rest.first().ok_or("pack needs a folder")?);
            let out = PathBuf::from(option(rest, "--out").ok_or("--out FILE.zip is required")?);
            lios_engine::data::zip_folder(&folder, &out).map_err(|e| e.to_string())?;
            println!("Wrote {}.", out.display());
            Ok(())
        }
        "licence" => {
            let key = read_key(rest)?;
            let id = option(rest, "--key-id").ok_or("--key-id is required")?;
            let get = |name: &str| option(rest, name).ok_or(format!("{name} is required"));
            let (from, until) = (get("--from")?, get("--until")?);
            if parse_date(&from).is_none() || parse_date(&until).is_none() {
                return Err("--from and --until must be real dates like 2026-12-31".into());
            }
            let licence = Licence {
                product: get("--product")?,
                licensee: get("--licensee")?,
                issued_at: from,
                not_after: until,
                seats: option(rest, "--seats").map(|s| s.parse().map_err(|_| "--seats must be a number")).transpose()?,
                id: None,
            };
            let out = PathBuf::from(get("--out")?);
            fs::write(&out, sign_licence(&licence, &key, &id)).map_err(|e| e.to_string())?;
            println!("Wrote {} for '{}' ({} to {}).", out.display(), licence.licensee, licence.issued_at, licence.not_after);
            Ok(())
        }
        "index" => {
            let key = read_key(rest)?;
            let key_file = option(rest, "--key").unwrap_or_default();
            let key_id = option(rest, "--key-id").unwrap_or_else(|| {
                if let Some(account) = key_file.strip_prefix("keychain:") {
                    return account.to_owned();
                }
                std::path::Path::new(&key_file).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default()
            });
            let out = PathBuf::from(option(rest, "--out").ok_or("--out index.json is required")?);
            let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
            // Taking the issue time from the command line is for tests of old indexes only.
            let issued = match option(rest, "--issued-at") {
                Some(text) => lios_registry::parse_timestamp(&text).ok_or("--issued-at must look like 2026-12-19T10:00:00Z")?,
                None => now,
            };
            let valid_days: u32 = match option(rest, "--valid-days") {
                Some(text) => text.parse().ok().filter(|d| (1..=3650).contains(d)).ok_or("--valid-days must be a whole number from 1 to 3650")?,
                None => 30,
            };
            let serial: u64 = match option(rest, "--serial") {
                Some(text) => text.parse().map_err(|_| "--serial must be a whole number")?,
                None => now as u64,
            };
            // Everything that is not an option or an option's value is a zip.
            let takes_value = ["--key", "--key-id", "--out", "--base-url", "--serial", "--valid-days", "--platform", "--issued-at"];
            let mut zips = Vec::new();
            let mut skip = false;
            for a in rest {
                if std::mem::take(&mut skip) {
                    continue;
                }
                if takes_value.contains(&a.as_str()) {
                    skip = true;
                } else if a.starts_with("--") {
                    return Err(format!("unknown option {a}"));
                } else {
                    zips.push(PathBuf::from(a));
                }
            }
            let options = lios_registry::publish::IndexOptions {
                key_id: key_id.clone(),
                serial,
                now: issued,
                valid_days,
                base_url: option(rest, "--base-url").unwrap_or_default(),
                platform: option(rest, "--platform"),
            };
            let bytes = lios_registry::publish::build_index(&zips, &key, &options)?;
            fs::write(&out, bytes).map_err(|e| format!("cannot write {}: {e}", out.display()))?;
            println!("Wrote {} (serial {serial}, signed by '{key_id}', valid {valid_days} days).", out.display());
            Ok(())
        }
        "verify-index" => {
            let target = PathBuf::from(rest.first().ok_or("verify-index needs an index file")?);
            let bytes = fs::read(&target).map_err(|e| format!("cannot read {}: {e}", target.display()))?;
            let value = option(rest, "--trust").ok_or("--trust ID=PUBLICKEYHEX or --trust PUBLICKEYHEX is required")?;
            let trust = if value.contains('=') {
                trust_from(rest)?
            } else {
                // A bare public key: take the key id the index names, and trust that key only under it.
                let id = serde_json::from_slice::<serde_json::Value>(&bytes)
                    .ok()
                    .and_then(|v| v.get("keyId").and_then(|k| k.as_str().map(str::to_owned)))
                    .unwrap_or_default();
                trust_from(&["--trust".to_owned(), format!("{id}={value}")])?
            };
            let index = lios_registry::verify_index(&bytes, &trust).map_err(|e| e.to_string())?;
            let ends = lios_registry::parse_timestamp(&index.expires_at).unwrap_or(0);
            let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
            if ends <= now {
                return Err(lios_registry::RegistryError::Expired.to_string());
            }
            println!(
                "OK: serial {}, {} Suites, signed by '{}', valid until {}.",
                index.serial, index.suites.len(), index.key_id, index.expires_at
            );
            Ok(())
        }
        "check" => {
            let folder = PathBuf::from(rest.first().ok_or("check needs a module folder")?);
            // Development builds may carry source; anything handed to a customer may not (docs/NO-EXPOSURE.md).
            check(&folder, rest.iter().any(|a| a == "--allow-source"))
        }
        "verify" => {
            let target = PathBuf::from(rest.first().ok_or("verify needs a folder or a licence file")?);
            let trust = trust_from(rest)?;
            if target.is_dir() {
                match verify_module(&target, &trust) {
                    Verification::Verified { key_id, publisher } => println!("OK: signed by '{publisher}' (key '{key_id}'); every file matches."),
                    Verification::Unsigned => return Err("not signed".into()),
                    Verification::UnknownKey { key_id } => return Err(format!("signed with key '{key_id}', which is not in --trust")),
                    Verification::Tampered(why) => return Err(format!("TAMPERED: {why}")),
                }
            } else {
                let text = fs::read_to_string(&target).map_err(|e| e.to_string())?;
                let licence = verify_licence(&text, &trust)?;
                println!("OK: '{}' licensed to '{}' from {} to {}.", licence.product, licence.licensee, licence.issued_at, licence.not_after);
            }
            Ok(())
        }
        _ => Err("commands: keygen, sign, pack, licence, index, verify-index, check, conform, verify (see the top of crates/lios-sign/src/main.rs)".into()),
    }
}

/// The checks every module must pass before it is offered to anyone. Prints each line; fails if any must-have fails.
fn check(folder: &std::path::Path, allow_source: bool) -> Result<(), String> {
    // Servers are started from their own folder, so the path must not depend on where this was run from.
    let folder = &folder
        .canonicalize()
        .map_err(|e| format!("{}: {e}", folder.display()))?;
    let mut failures = 0;
    let mut line = |ok: bool, must: bool, text: String| {
        println!(
            "{} {text}",
            if ok {
                "PASS"
            } else if must {
                "FAIL"
            } else {
                "WARN"
            }
        );
        if !ok && must {
            failures += 1;
        }
    };
    let module = match lios_engine::modules::load_folder(folder) {
        Ok(m) => m,
        Err(problem) => {
            for e in &problem.errors {
                println!("FAIL manifest: {e}");
            }
            return Err("the manifest is not valid".into());
        }
    };
    line(
        true,
        true,
        format!(
            "manifest valid: {} {}",
            module.manifest.id, module.manifest.version
        ),
    );
    // Notices and links.
    let notices = folder.join("notices");
    let has_notice = fs::read_dir(&notices)
        .map(|d| d.flatten().count() > 0)
        .unwrap_or(false);
    line(
        has_notice,
        true,
        "notices/ holds the licence notices of everything shipped".into(),
    );
    let mut links = 0;
    let mut stack = vec![folder.to_path_buf()];
    while let Some(d) = stack.pop() {
        for e in fs::read_dir(&d).map_err(|e| e.to_string())?.flatten() {
            let t = e.file_type().map_err(|e| e.to_string())?;
            if t.is_symlink() {
                links += 1;
            } else if t.is_dir() {
                stack.push(e.path());
            }
        }
    }
    line(
        links == 0,
        true,
        format!("no links inside the package ({links} found)"),
    );
    // Nothing of ours readable: no source, no bytecode, no build inputs (open-source trees are allow-listed by path).
    let exposed = lios_engine::exposure::findings(folder);
    line(
        exposed.is_empty(),
        !allow_source,
        format!(
            "no source of ours is shipped ({} found{}{})",
            exposed.len(),
            if exposed.is_empty() { "" } else { ", for example " },
            exposed.iter().take(3).cloned().collect::<Vec<_>>().join(", ")
        ),
    );
    // Contract v2: the host can only control what the Suite declares.
    for rule in lios_engine::modules::conformance(&module.manifest, folder).iter().filter(|r| r.id != "manifest") {
        line(rule.passed(), true, format!("contract, {}: {}", rule.id, rule.says));
        for failure in &rule.failures {
            line(false, true, format!("{}: {failure}", rule.id));
        }
        for warning in &rule.warnings {
            line(false, false, format!("{}: {warning}", rule.id));
        }
    }
    line(
        folder.join("README.md").exists() || folder.join("notices").join("README.md").exists(),
        false,
        "README.md explains what it does and what it needs".into(),
    );
    // Signature.
    let sig = verify_module(folder, &TrustStore::builtin());
    line(
        !matches!(sig, Verification::Tampered(_)),
        true,
        "no file changed after signing".into(),
    );
    line(
        matches!(sig, Verification::Verified { .. }),
        false,
        "signed by a publisher this app trusts".into(),
    );
    // Servers: start, speak MCP, tools within the limit, described.
    for report in
        lios_engine::doctor::check_module(&module, None, std::time::Duration::from_secs(90))
    {
        let name = format!("server '{}'", report.server);
        line(
            report.ok,
            true,
            format!(
                "{name} starts and lists its tools in {} ms ({} tools){}",
                report.total_ms,
                report.tools.len(),
                report.error.map(|e| format!(": {e}")).unwrap_or_default()
            ),
        );
        line(
            report.tools.len() <= lios_engine::doctor::TYPED_TOOL_LIMIT,
            true,
            format!(
                "{name} offers at most {} tools",
                lios_engine::doctor::TYPED_TOOL_LIMIT
            ),
        );
        for w in report.warnings {
            line(false, false, format!("{name}: {w}"));
        }
        for c in report.contradictions {
            line(false, true, format!("{name}: {c}"));
        }
    }
    println!(
        "Still to be shown by you, not checkable here: known-answer tests, evals with a real model, panel, docs (docs/MODULE-CHECKLIST.md)."
    );
    if failures > 0 {
        Err(format!("{failures} required check(s) failed"))
    } else {
        Ok(())
    }
}

/// `lios-sign conform <folder>`: every contract rule for one Suite, PASS/FAIL/WARN per rule. 0 conforms, 1 breaks a rule.
fn conform(folder: &std::path::Path) -> ExitCode {
    let Ok(folder) = folder.canonicalize() else {
        return fail(format!("{}: no such folder", folder.display()));
    };
    if !folder.join("module.json").is_file() {
        return fail(format!("{}: there is no module.json here", folder.display()));
    }
    let results = lios_engine::modules::conform_folder(&folder);
    let mut broken = 0;
    for rule in &results {
        println!("{} {}: {}", if rule.passed() { "PASS" } else { "FAIL" }, rule.id, rule.says);
        for failure in &rule.failures {
            println!("     {failure}");
            broken += 1;
        }
        for warning in &rule.warnings {
            println!("WARN {}: {warning}", rule.id);
        }
    }
    if broken == 0 {
        println!("conforms to the module contract");
        ExitCode::SUCCESS
    } else {
        println!("{broken} problem(s) break the module contract");
        ExitCode::from(1)
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("conform") {
        return match args.get(1) {
            Some(folder) => conform(&PathBuf::from(folder)),
            None => fail("conform needs a module folder"),
        };
    }
    match run(args) {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => fail(message),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::RefCell, collections::HashMap};

    #[cfg(unix)]
    #[test]
    fn a_private_key_goes_only_to_a_pipe_not_a_file_or_a_device() {
        use std::process::{Command, Stdio};
        let mut child = Command::new("cat").stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        assert!(stdout_is_pipe(child.stdout.as_ref().unwrap()), "the read end of a pipe is a pipe");
        assert!(stdout_is_pipe(child.stdin.as_ref().unwrap()), "so is the write end");
        drop(child.stdin.take());
        let _ = child.wait();
        let file = std::fs::File::create(std::env::temp_dir().join(format!("lios-sign-pipe-test-{}", std::process::id()))).unwrap();
        assert!(!stdout_is_pipe(&file), "a file would leave the key on disk in the clear");
        let _ = std::fs::remove_file(std::env::temp_dir().join(format!("lios-sign-pipe-test-{}", std::process::id())));
        assert!(!stdout_is_pipe(&std::fs::File::open("/dev/null").unwrap()), "a device or a screen is not a pipe");
    }

    #[derive(Default)]
    struct Memory(RefCell<HashMap<String, String>>);

    impl KeyStore for Memory {
        fn get(&self, account: &str) -> Result<Option<String>, String> {
            Ok(self.0.borrow().get(account).cloned())
        }
        fn put(&self, account: &str, secret: &str) -> Result<(), String> {
            self.0.borrow_mut().insert(account.to_owned(), secret.to_owned());
            Ok(())
        }
    }

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| (*s).to_owned()).collect()
    }

    #[test]
    fn a_keychain_key_is_made_once_shown_only_as_a_public_key_and_signs_like_a_file_key() {
        let store = Memory::default();
        let shown = keygen_in_store(&store, "pub-2026").unwrap();
        let secret = store.get("pub-2026").unwrap().expect("the key is in the store");
        assert_eq!(secret.len(), 64);
        assert!(shown.iter().all(|l| !l.contains(&secret)), "the private key is never in what is shown: {shown:?}");
        let public = hex(&key_from_hex(&secret, "k").unwrap().verifying_key().to_bytes());
        assert!(shown.iter().any(|l| l.contains(&public)), "the public key is shown");
        let fp = fingerprint(&key_from_hex(&secret, "k").unwrap().verifying_key().to_bytes());
        assert_eq!(fp.len(), 16);
        assert!(shown.iter().any(|l| l.ends_with(&fp)), "the fingerprint is shown");
        assert!(keygen_in_store(&store, "pub-2026").unwrap_err().contains("not overwritten"), "an existing key is never replaced");
        assert_eq!(store.get("pub-2026").unwrap().unwrap(), secret, "and was left as it was");
        // The same key is what `--key keychain:NAME` signs with.
        let key = read_key_with(&store, &args(&["--key", "keychain:pub-2026"])).unwrap();
        assert_eq!(hex(&key.verifying_key().to_bytes()), public);
        assert!(read_key_with(&store, &args(&["--key", "keychain:nobody"])).unwrap_err().contains("no key named 'nobody'"));
        assert!(keygen_in_store(&store, "a:b").is_err() && keygen_in_store(&store, "").is_err());
    }

    #[test]
    fn a_restored_key_must_match_the_fingerprint_and_never_replaces_a_key() {
        let source = Memory::default();
        keygen_in_store(&source, "pub-2026").unwrap();
        let backup = source.get("pub-2026").unwrap().unwrap();
        let fp = fingerprint(&key_from_hex(&backup, "k").unwrap().verifying_key().to_bytes());
        let fresh = Memory::default();
        assert!(import_into_store(&fresh, "pub-2026", &backup, Some("0000000000000000")).unwrap_err().contains("not the expected key"));
        assert!(fresh.get("pub-2026").unwrap().is_none(), "a wrong key stores nothing");
        assert!(import_into_store(&fresh, "pub-2026", "not a key", None).is_err());
        let said = import_into_store(&fresh, "pub-2026", &format!("{backup}\n"), Some(&fp)).unwrap();
        assert!(said.iter().all(|l| !l.contains(&backup)), "the private key is not echoed");
        assert_eq!(fresh.get("pub-2026").unwrap().unwrap(), backup, "restored exactly");
        assert!(import_into_store(&fresh, "pub-2026", &backup, None).unwrap_err().contains("not overwritten"));
    }

    #[test]
    fn the_fingerprint_is_the_first_sixteen_hex_of_the_sha256_of_the_public_key_bytes() {
        // sha256 of 32 zero bytes
        assert_eq!(fingerprint(&[0u8; 32]), "66687aadf862bd77");
    }
}
