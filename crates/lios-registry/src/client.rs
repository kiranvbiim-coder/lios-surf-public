use std::{
    cmp::Ordering as Cmp,
    collections::{BTreeMap, BTreeSet},
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use lios_engine::{lifecycle::ConsentNeeded, modules::Manifest, signing::{TrustStore, hex}, unwaited::clear_scratch};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::{Artifact, Index, Progress, Registry, RegistryError, SuiteEntry, parse_timestamp, verify_index, version};

const STATE_FILE: &str = "state.json";
const MAX_INDEX_BYTES: u64 = 2 * 1024 * 1024;
const MAX_HOPS: usize = 5;
const CHUNK: usize = 64 * 1024;

/// What the app remembers between runs so an old or lowered index cannot be replayed.
#[derive(Default, Serialize, Deserialize)]
struct State {
    serial: u64,
    versions: BTreeMap<String, String>,
    hosts: BTreeSet<String>,
}

/// What a fetch does when a Suite's version is lower than one this app has already seen.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Downgrades {
    /// The whole list is refused.
    Refuse,
    /// The list is returned; what is remembered does not go down.
    Show,
    /// The person chose it: the list is returned and the remembered version goes down.
    Choose,
}

pub(crate) struct Settings {
    pub clock: Box<dyn Fn() -> i64 + Send + Sync>,
    pub free_space: Box<dyn Fn(&Path) -> Option<u64> + Send + Sync>,
    pub extra_hosts: BTreeSet<String>,
}

impl Settings {
    pub(crate) fn new() -> Self {
        Settings {
            clock: Box::new(|| {
                std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
            }),
            free_space: Box::new(free_space),
            extra_hosts: BTreeSet::new(),
        }
    }
}

#[cfg(unix)]
fn free_space(path: &Path) -> Option<u64> {
    use std::os::unix::ffi::OsStrExt;
    let c = std::ffi::CString::new(path.as_os_str().as_bytes()).ok()?;
    let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
    // SAFETY: `c` is a valid NUL-terminated path and `stat` is a properly sized, writable statvfs.
    (unsafe { libc::statvfs(c.as_ptr(), &mut stat) } == 0).then(|| (stat.f_bavail as u64).saturating_mul(stat.f_frsize as u64))
}

#[cfg(not(unix))]
fn free_space(_path: &Path) -> Option<u64> {
    None // unknown: the check is skipped rather than guessed
}

// ------------------------------------------------------------------ addresses

#[derive(Clone)]
struct Url {
    scheme: String,
    host: String,
    authority: String,
    rest: String,
}

impl Url {
    fn parse(text: &str) -> Option<Url> {
        let (scheme, after) = text.split_once("://")?;
        let (authority, rest) = match after.find(['/', '?']) {
            Some(i) => (&after[..i], after[i..].to_owned()),
            None => (after, "/".to_owned()),
        };
        // Two programs reading "user@host" differently is how an address gets past a check: no such addresses at all.
        if authority.contains('@') || text.bytes().any(|b| b <= b' ' || b == b'\\' || b == 0x7f) {
            return None;
        }
        let host = if let Some(v6) = authority.strip_prefix('[') {
            v6.split(']').next()?.to_owned()
        } else {
            authority.split(':').next()?.to_owned()
        };
        let scheme = scheme.to_ascii_lowercase();
        (!host.is_empty() && matches!(scheme.as_str(), "http" | "https")).then(|| Url {
            scheme,
            host: host.to_ascii_lowercase(),
            authority: authority.to_owned(),
            rest,
        })
    }

    fn loopback(&self) -> bool {
        matches!(self.host.as_str(), "localhost" | "127.0.0.1" | "::1")
    }

    fn text(&self) -> String {
        format!("{}://{}{}", self.scheme, self.authority, self.rest)
    }

    /// `href` as a redirect target or an index entry may give it: absolute, `//host/..`, `/path` or relative.
    fn join(&self, href: &str) -> String {
        if href.contains("://") {
            href.to_owned()
        } else if let Some(rest) = href.strip_prefix("//") {
            format!("{}://{rest}", self.scheme)
        } else if href.starts_with('/') {
            format!("{}://{}{href}", self.scheme, self.authority)
        } else {
            let path = self.rest.split(['?', '#']).next().unwrap_or("/");
            let dir = &path[..path.rfind('/').map(|i| i + 1).unwrap_or(0)];
            format!("{}://{}{dir}{href}", self.scheme, self.authority)
        }
    }
}

/// Plain `https`, or `http` only for this computer and only if nothing earlier in the chain was `https`.
fn scheme_allowed(url: &Url, came_from_https: bool) -> bool {
    url.scheme == "https" || (url.loopback() && !came_from_https)
}

// ------------------------------------------------------------------ the client

impl Registry {
    pub fn new(base_url: &str, trust: TrustStore, cache_dir: PathBuf) -> Self {
        // A second install is harmless (it only means one is already in place).
        #[allow(deprecated)]
        // ignored: see the first line
        let _ = rustls::crypto::ring::default_provider().install_default();
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_connect(Some(Duration::from_secs(15)))
            .timeout_recv_response(Some(Duration::from_secs(30)))
            .timeout_per_read(Some(Duration::from_secs(30)))
            .http_status_as_error(false)
            .max_redirects(0)
            .user_agent(concat!("LiOS-Surf/", env!("CARGO_PKG_VERSION")))
            .build()
            .into();
        Registry {
            base_url: base_url.trim().to_owned(),
            trust,
            cache_dir,
            agent,
            settings: Settings::new(),
            lock: Mutex::new(()),
        }
    }

    pub fn with_allowed_hosts(mut self, hosts: Vec<String>) -> Self {
        self.settings.extra_hosts.extend(hosts.into_iter().map(|h| h.to_ascii_lowercase()));
        self
    }

    #[doc(hidden)]
    pub fn with_clock(mut self, now: Box<dyn Fn() -> i64 + Send + Sync>) -> Self {
        self.settings.clock = now;
        self
    }

    #[doc(hidden)]
    pub fn with_free_space(mut self, free: Box<dyn Fn(&Path) -> Option<u64> + Send + Sync>) -> Self {
        self.settings.free_space = free;
        self
    }

    fn base(&self) -> Result<Url, RegistryError> {
        if self.base_url.is_empty() {
            return Err(RegistryError::NoDirectory);
        }
        let with_slash = if self.base_url.ends_with('/') { self.base_url.clone() } else { format!("{}/", self.base_url) };
        Url::parse(&with_slash).ok_or(RegistryError::Insecure)
    }

    fn state_path(&self) -> PathBuf {
        self.cache_dir.join(STATE_FILE)
    }

    fn load_state(&self) -> State {
        fs::read(self.state_path()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    fn save_state(&self, state: &State) -> Result<(), RegistryError> {
        fs::create_dir_all(&self.cache_dir)?;
        let temporary = self.cache_dir.join("state.json.tmp");
        fs::write(&temporary, serde_json::to_vec_pretty(state).expect("serialisable"))?;
        fs::rename(&temporary, self.state_path())?;
        Ok(())
    }

    fn allowed_hosts(&self, base: Option<&Url>) -> BTreeSet<String> {
        let mut hosts = self.settings.extra_hosts.clone();
        hosts.extend(self.load_state().hosts);
        hosts.extend(base.map(|b| b.host.clone()));
        hosts
    }

    /// One request; redirects are followed by hand so every hop is checked: secure, never down from https, and only to a
    /// host that is allowed.
    fn get(&self, first: &str, range_from: Option<u64>, base: Option<&Url>) -> Result<ureq::http::Response<ureq::Body>, RegistryError> {
        let allowed = self.allowed_hosts(base);
        let mut current = Url::parse(first).ok_or(RegistryError::Insecure)?;
        let mut came_from_https = false;
        for _ in 0..=MAX_HOPS {
            if !scheme_allowed(&current, came_from_https) {
                return Err(RegistryError::Insecure);
            }
            if !allowed.contains(&current.host) {
                return Err(RegistryError::WrongHost);
            }
            let mut request = self.agent.get(current.text());
            if let Some(from) = range_from {
                request = request.header("Range", format!("bytes={from}-"));
            }
            let response = request.call().map_err(|error| match error {
                ureq::Error::Rustls(_) | ureq::Error::Tls(_) => RegistryError::Insecure,
                ureq::Error::BadUri(_) => RegistryError::Server,
                _ => RegistryError::Offline,
            })?;
            let status = response.status().as_u16();
            if (300..400).contains(&status) && status != 304 {
                let location = response.headers().get("location").and_then(|v| v.to_str().ok()).ok_or(RegistryError::Server)?;
                came_from_https |= current.scheme == "https";
                current = Url::parse(&current.join(location)).ok_or(RegistryError::Insecure)?;
                continue;
            }
            return Ok(response);
        }
        Err(RegistryError::Server)
    }

    pub fn fetch_index(&self) -> Result<Index, RegistryError> {
        self.fetch(Downgrades::Refuse)
    }

    pub fn fetch_index_allow_downgrade(&self) -> Result<Index, RegistryError> {
        self.fetch(Downgrades::Choose)
    }

    /// For showing what the directory offers (Developer mode, to offer "reinstall an older version"): an older Suite version
    /// is listed, but it is not remembered as the new lowest; only choosing it on purpose does that.
    pub fn fetch_index_for_listing(&self) -> Result<Index, RegistryError> {
        self.fetch(Downgrades::Show)
    }

    fn fetch(&self, downgrades: Downgrades) -> Result<Index, RegistryError> {
        let _one_at_a_time = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let base = self.base()?;
        let mut response = self.get(&base.join("index.json"), None, Some(&base))?;
        if response.status().as_u16() != 200 {
            return Err(RegistryError::Server);
        }
        let bytes = response
            .body_mut()
            .with_config()
            .limit(MAX_INDEX_BYTES)
            .read_to_vec()
            .map_err(|e| match e {
                ureq::Error::BodyExceedsLimit(_) => RegistryError::Malformed,
                _ => RegistryError::Offline,
            })?;
        let mut index = verify_index(&bytes, &self.trust)?;

        let ends = parse_timestamp(&index.expires_at).ok_or(RegistryError::Malformed)?;
        if (self.settings.clock)() >= ends {
            return Err(RegistryError::Expired);
        }
        let mut state = self.load_state();
        if index.serial < state.serial {
            return Err(RegistryError::Older);
        }
        if downgrades == Downgrades::Refuse {
            for suite in &index.suites {
                let seen = state.versions.get(&suite.id);
                if seen.is_some_and(|seen| version::compare(&suite.version, seen) == Some(Cmp::Less)) {
                    return Err(RegistryError::Downgrade);
                }
            }
        }
        // Everything passed: addresses in the index become absolute, and the memory moves forward.
        for suite in &mut index.suites {
            for artifact in suite.platforms.values_mut() {
                artifact.url = base.join(&artifact.url);
                if let Some(url) = Url::parse(&artifact.url) {
                    state.hosts.insert(url.host);
                }
            }
            let floor = state.versions.entry(suite.id.clone()).or_insert_with(|| suite.version.clone());
            if downgrades == Downgrades::Choose || version::compare(&suite.version, floor) == Some(Cmp::Greater) {
                *floor = suite.version.clone();
            }
        }
        state.serial = index.serial;
        self.save_state(&state)?;
        Ok(index)
    }

    pub fn download(&self, artifact: &Artifact, progress: &mut dyn FnMut(Progress), cancel: &AtomicBool) -> Result<PathBuf, RegistryError> {
        let hash_ok = artifact.sha256.len() == 64 && artifact.sha256.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
        if !hash_ok || artifact.bytes == 0 {
            return Err(RegistryError::Malformed);
        }
        let base = self.base().ok();
        let url = match &base {
            Some(base) => base.join(&artifact.url),
            None => artifact.url.clone(),
        };
        // Refuse before touching the disk or the network.
        let parsed = Url::parse(&url).ok_or(RegistryError::Insecure)?;
        if !scheme_allowed(&parsed, false) {
            return Err(RegistryError::Insecure);
        }
        if !self.allowed_hosts(base.as_ref()).contains(&parsed.host) {
            return Err(RegistryError::WrongHost);
        }

        fs::create_dir_all(&self.cache_dir)?;
        let total = artifact.bytes;
        let finished = self.cache_dir.join(format!("{}.zip", artifact.sha256));
        let part = self.cache_dir.join(format!("{}.part", artifact.sha256));
        if finished.exists() {
            if hash_file(&finished)?.0 == artifact.sha256 {
                progress(Progress { done: total, total });
                return Ok(finished);
            }
            clear_scratch(&finished);
        }
        let mut have = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
        if have > total {
            clear_scratch(&part);
            have = 0;
        }

        // Room for the zip and what it unpacks to, said in words before anything is fetched.
        let need = total.saturating_mul(3);
        if let Some(free) = (self.settings.free_space)(&self.cache_dir)
            && free.saturating_add(have) < need
        {
            return Err(RegistryError::LowDisk { need, have: free });
        }
        if cancel.load(Ordering::SeqCst) {
            clear_scratch(&part);
            return Err(RegistryError::Cancelled);
        }

        let result = self.fetch_into(&url, base.as_ref(), artifact, &part, have, progress, cancel);
        match &result {
            // A partial file is kept only when the connection broke (so a retry can resume); anything else removes it.
            Err(RegistryError::Offline) | Err(RegistryError::Disk(_)) | Ok(_) => {}
            Err(_) => {
                clear_scratch(&part);
            }
        }
        result?;
        fs::rename(&part, &finished)?;
        Ok(finished)
    }

    #[allow(clippy::too_many_arguments)]
    fn fetch_into(
        &self,
        url: &str,
        base: Option<&Url>,
        artifact: &Artifact,
        part: &Path,
        mut have: u64,
        progress: &mut dyn FnMut(Progress),
        cancel: &AtomicBool,
    ) -> Result<(), RegistryError> {
        let total = artifact.bytes;
        let mut hasher = Sha256::new();
        if have > 0 {
            let mut old = fs::File::open(part)?;
            let mut buffer = vec![0u8; 1 << 20];
            loop {
                let n = old.read(&mut buffer)?;
                if n == 0 {
                    break;
                }
                hasher.update(&buffer[..n]);
            }
        }
        if have < total {
            let mut response = self.get(url, (have > 0).then_some(have), base)?;
            let status = response.status().as_u16();
            match status {
                206 if have > 0 => {
                    let range = response.headers().get("content-range").and_then(|v| v.to_str().ok()).unwrap_or("");
                    let ok = range
                        .strip_prefix(&format!("bytes {have}-"))
                        .and_then(|r| r.split('/').nth(1))
                        .is_some_and(|t| t.trim() == total.to_string());
                    if !ok {
                        return Err(RegistryError::Damaged);
                    }
                }
                200 => {
                    // The server did not honour Range (or this is the first try): start from the beginning.
                    if response.headers().get("content-length").and_then(|v| v.to_str().ok()).and_then(|v| v.parse::<u64>().ok()) != Some(total) {
                        return Err(RegistryError::Damaged);
                    }
                    if have > 0 {
                        have = 0;
                        hasher = Sha256::new();
                    }
                }
                416 => {
                    clear_scratch(part);
                    return Err(RegistryError::Offline); // a retry starts clean
                }
                _ => return Err(RegistryError::Server),
            }
            let mut file = if have == 0 { fs::File::create(part)? } else { fs::OpenOptions::new().append(true).open(part)? };
            let mut reader = response.body_mut().as_reader();
            let mut buffer = vec![0u8; CHUNK];
            progress(Progress { done: have, total });
            while have < total {
                if cancel.load(Ordering::SeqCst) {
                    drop(file);
                    clear_scratch(part);
                    return Err(RegistryError::Cancelled);
                }
                let n = match reader.read(&mut buffer) {
                    Ok(0) | Err(_) => return Err(RegistryError::Offline), // cut short; the partial file stays for a resume
                    Ok(n) => n,
                };
                if have + n as u64 > total {
                    return Err(RegistryError::Damaged);
                }
                hasher.update(&buffer[..n]);
                file.write_all(&buffer[..n])?;
                have += n as u64;
                progress(Progress { done: have, total });
            }
            file.sync_all()?;
            // More bytes than promised is as wrong as fewer.
            if reader.read(&mut buffer).map(|n| n > 0).unwrap_or(false) {
                return Err(RegistryError::Damaged);
            }
        }
        if hex(&hasher.finalize()) == artifact.sha256 { Ok(()) } else { Err(RegistryError::Damaged) }
    }

    /// Call once at startup: removes every unfinished or unclaimed download (`.part`, `.zip`, `.tmp`) and keeps the memory.
    pub fn clean_cache(&self) -> Result<(), RegistryError> {
        let Ok(entries) = fs::read_dir(&self.cache_dir) else {
            return Ok(());
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let stray = path.is_file() && matches!(path.extension().and_then(|e| e.to_str()), Some("part" | "zip" | "tmp"));
            if stray {
                fs::remove_file(&path)?;
            }
        }
        Ok(())
    }

    /// After the package is unpacked (`Profile::prepare_module_zip`), compares what the signed index promised with what the
    /// package's own manifest says. A difference refuses the install.
    pub fn matches_module(&self, entry: &SuiteEntry, manifest: &Manifest) -> Result<(), RegistryError> {
        let files = serde_json::to_value(manifest.permissions.files).ok().and_then(|v| v.as_str().map(str::to_owned)).unwrap_or_default();
        compare_promise(
            entry,
            &manifest.id,
            &manifest.version,
            &manifest.permissions.network,
            &files,
            matches!(manifest.licence.kind, lios_engine::modules::LicenceKind::Licensed),
            Some(manifest.licence.product.as_deref()),
        )
    }

    /// The same comparison using what the person is about to be asked to accept (everything but the licence product).
    pub fn matches_prepared(&self, entry: &SuiteEntry, ask: &ConsentNeeded) -> Result<(), RegistryError> {
        let files = serde_json::to_value(ask.files).ok().and_then(|v| v.as_str().map(str::to_owned)).unwrap_or_default();
        compare_promise(entry, &ask.id, &ask.version, &ask.network, &files, ask.licensed, None)
    }

    /// Refuses installing `entry` over `installed` when that would lower the version, unless `allow_downgrade`.
    pub fn check_version(&self, entry: &SuiteEntry, installed: Option<&str>, allow_downgrade: bool) -> Result<(), RegistryError> {
        match installed {
            Some(have) if !allow_downgrade && version::compare(&entry.version, have) == Some(Cmp::Less) => Err(RegistryError::Downgrade),
            _ => Ok(()),
        }
    }
}

fn compare_promise(
    entry: &SuiteEntry,
    id: &str,
    version: &str,
    network: &[String],
    files: &str,
    licensed: bool,
    product: Option<Option<&str>>,
) -> Result<(), RegistryError> {
    let hosts = |list: &[String]| {
        let mut list: Vec<String> = list.iter().map(|h| h.to_ascii_lowercase()).collect();
        list.sort();
        list.dedup();
        list
    };
    let mismatch = |what: &str| Err(RegistryError::Mismatch(what.to_owned()));
    if entry.id != id {
        return mismatch("its name is different");
    }
    if entry.version != version {
        return mismatch("its version is different");
    }
    if hosts(&entry.reaches.network) != hosts(network) {
        return mismatch("the sites it can reach are different");
    }
    if entry.reaches.files != files {
        return mismatch("the files it can reach are different");
    }
    let promised_licensed = entry.licence.kind == "licensed";
    if promised_licensed != licensed || product.is_some_and(|p| p != entry.licence.product.as_deref()) {
        return mismatch("its licence is different");
    }
    Ok(())
}

impl SuiteEntry {
    /// The package for the computer the app is running on.
    pub fn artifact_for_this_computer(&self) -> Result<&Artifact, RegistryError> {
        self.platforms.get(&platform_key()).ok_or(RegistryError::NoPlatform)
    }
}

/// `darwin-arm64`, `darwin-x86_64`, `windows-x86_64`, `linux-x86_64` (and the arm variants of the last two).
pub fn platform_key() -> String {
    let os = match std::env::consts::OS {
        "macos" => "darwin",
        other => other,
    };
    let arch = match std::env::consts::ARCH {
        "aarch64" => "arm64",
        other => other,
    };
    format!("{os}-{arch}")
}

fn hash_file(path: &Path) -> Result<(String, u64), RegistryError> {
    let mut file = fs::File::open(path)?;
    let (mut hasher, mut size, mut buffer) = (Sha256::new(), 0u64, vec![0u8; 1 << 20]);
    loop {
        let n = file.read(&mut buffer)?;
        if n == 0 {
            return Ok((hex(&hasher.finalize()), size));
        }
        hasher.update(&buffer[..n]);
        size += n as u64;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn urls_resolve_and_loopback_is_recognised() {
        let base = Url::parse("https://suites.example.com/dir/index.json").unwrap();
        assert_eq!(base.join("a.zip"), "https://suites.example.com/dir/a.zip");
        assert_eq!(base.join("/a.zip"), "https://suites.example.com/a.zip");
        assert_eq!(base.join("//cdn.example.com/a.zip"), "https://cdn.example.com/a.zip");
        assert_eq!(base.join("http://x.example.com/a.zip"), "http://x.example.com/a.zip");
        assert!(Url::parse("http://[::1]:8080/x").unwrap().loopback());
        assert!(Url::parse("http://LocalHost/x").unwrap().loopback());
        assert!(!Url::parse("http://localhost.evil.example.com/x").unwrap().loopback());
        assert!(Url::parse("http://evil.example.com:80@127.0.0.1/x").is_none());
        assert!(Url::parse("http://127.0.0.1\\@evil.example.com/x").is_none());
        assert!(Url::parse("https://example.com/a b").is_none());
        assert!(Url::parse("ftp://example.com/x").is_none());
    }

    #[test]
    fn a_secure_connection_is_never_moved_down_to_plain_http() {
        let local = Url::parse("http://127.0.0.1:9/x").unwrap();
        let remote = Url::parse("http://example.com/x").unwrap();
        let secure = Url::parse("https://example.com/x").unwrap();
        assert!(scheme_allowed(&local, false));
        assert!(!scheme_allowed(&local, true), "https -> http, even to this computer, is a downgrade");
        assert!(!scheme_allowed(&remote, false));
        assert!(scheme_allowed(&secure, true));
    }
}
