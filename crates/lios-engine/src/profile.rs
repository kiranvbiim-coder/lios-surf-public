//! An isolated engine profile: every directory the engine writes lives under one app-owned root, and the child gets
//! an allowlisted environment, never the user's own `~/.omp` or ambient variables.

use std::{
    ffi::OsString,
    fs, io,
    path::{Path, PathBuf},
};

/// A model the engine is told to use, as `provider/model`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModelRef {
    pub provider: String,
    pub id: String,
}

impl ModelRef {
    pub fn selector(&self) -> String {
        format!("{}/{}", self.provider, self.id)
    }
}

/// A secret that never prints. One that belongs to an endpoint never reaches the engine either (`key_wall.rs`).
#[derive(Clone, PartialEq, Eq)]
pub struct Secret {
    value: String,
    belongs_to: Option<String>,
}

impl Secret {
    pub fn new(value: impl Into<String>) -> Self {
        Self { value: value.into(), belongs_to: None }
    }

    /// The key of the endpoint at `base_url`: it is sent there and nowhere else.
    pub fn for_endpoint(value: impl Into<String>, base_url: impl Into<String>) -> Self {
        Self { value: value.into(), belongs_to: Some(base_url.into()) }
    }

    pub(crate) fn belongs_to(&self) -> Option<&str> {
        self.belongs_to.as_deref()
    }

    pub(crate) fn expose(&self) -> &str {
        &self.value
    }
}

impl std::fmt::Debug for Secret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Secret(<redacted>)")
    }
}

/// The engine's base folder name under the home folder.
pub const BASE_DIR_NAME: &str = ".lios-surf";

/// The environment variable the profile's model configuration names for the key. For an own endpoint it holds the word of `key_wall.rs`, never the key.
pub(crate) const API_KEY_VARIABLE: &str = "LIOS_MODEL_API_KEY";

/// A model endpoint the profile registers. Only an OpenAI-compatible server is modelled here.
#[derive(Debug, Clone)]
pub struct EndpointConfig {
    pub provider: String,
    pub model_id: String,
    pub model_name: String,
    pub base_url: String,
    pub context_window: u32,
    pub max_tokens: u32,
}

impl EndpointConfig {
    /// The same endpoint as the engine is told it: at the forwarder's address (`key_wall.rs`). Goes together with [`Secret::for_endpoint`].
    pub fn behind_the_wall(&self) -> io::Result<Self> {
        Ok(Self { base_url: crate::key_wall::address(&self.base_url)?, ..self.clone() })
    }
}

#[derive(Debug, Clone)]
pub struct Profile {
    root: PathBuf,
    chats: Option<PathBuf>,
}

impl Profile {
    /// Creates the directory layout under `root`. Existing contents are kept so a session can be reopened.
    pub fn create(root: &Path) -> io::Result<Self> {
        let root = root.to_owned();
        for part in ["home", "config/agent", "sessions", "tmp", "project"] {
            fs::create_dir_all(root.join(part))?;
        }
        let profile = Self { root, chats: None };
        // Only when the engine has to unpack its native add-on here (development, tests, non-macOS). Where the app ships it,
        // nothing is created or written in the profile for it.
        if profile.natives_dir() == profile.default_natives_dir() {
            fs::create_dir_all(profile.default_natives_dir())?;
        }
        #[cfg(unix)]
        profile.write_opener()?;
        Ok(profile)
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn project_dir(&self) -> PathBuf {
        self.root.join("project")
    }

    /// With the place where the chats of one folder lie. The engine is told it at its start: opening a saved chat does not tell it, and what goes on from
    /// one (a copy, a branch, a new chat) would be written into a folder of its own, where nobody finds it.
    pub fn with_chats_in(mut self, chats: PathBuf) -> Self {
        self.chats = Some(chats);
        self
    }

    pub(crate) fn chats(&self) -> Option<&Path> {
        self.chats.as_deref()
    }

    pub fn sessions_dir(&self) -> PathBuf {
        self.root.join("sessions")
    }

    /// Registers an OpenAI-compatible endpoint in the profile's model configuration. Every value is written as a quoted
    /// string, and the key is a reference to an environment variable, never the key itself.
    pub fn write_endpoint(&self, endpoint: &EndpointConfig) -> io::Result<String> {
        self.write_endpoint_priced(endpoint, None)
    }

    /// Like [`Self::write_endpoint`], with the model's price in USD per million tokens as the engine's `cost` field (input, output).
    /// The engine computes a step's cost from this table; without it a custom endpoint reports no cost at all. Returns the name the provider has in the
    /// file: another one than asked for when the person has a provider by that name.
    pub fn write_endpoint_priced(&self, endpoint: &EndpointConfig, price_per_million: Option<(f64, f64)>) -> io::Result<String> {
        let file = self.root.join("config/agent/models.yml");
        let old = match fs::read_to_string(&file) {
            Ok(old) => old,
            Err(e) if e.kind() == io::ErrorKind::NotFound => String::new(),
            Err(e) => return Err(e),
        };
        let theirs = other_providers(&old);
        let provider = (1..).map(|n| if n == 1 { endpoint.provider.clone() } else { format!("{}-{n}", endpoint.provider) }).find(|name| !theirs.contains(name)).expect("a free name");
        let quote = |value: &str| serde_json::Value::String(value.to_owned()).to_string();
        let cost = price_per_million
            .map(|(input, output)| format!("        cost:\n          input: {input}\n          output: {output}\n          cacheRead: 0\n          cacheWrite: 0\n"))
            .unwrap_or_default();
        let text = format!(
            "providers:\n  {provider}:\n    baseUrl: {base_url}\n    apiKey: {key_ref}\n    api: openai-completions\n    models:\n      - id: {id}\n        name: {name}\n        reasoning: false\n        supportsTools: true\n        contextWindow: {context}\n        maxTokens: {max}\n{cost}",
            provider = quote(&provider),
            base_url = quote(&endpoint.base_url),
            key_ref = quote(API_KEY_VARIABLE),
            id = quote(&endpoint.model_id),
            name = quote(&endpoint.model_name),
            context = endpoint.context_window,
            max = endpoint.max_tokens,
        );
        let Some(text) = with_our_provider(&old, &text) else {
            return Err(io::Error::other("Your file of own models (models.yml) is written in a way the app cannot add to, so it was left alone. Add the model there yourself, or put `providers:` on a line of its own."));
        };
        if text != old {
            crate::safe_file::write(&file, text.as_bytes())?;
        }
        Ok(provider)
    }

    pub(crate) fn default_natives_dir(&self) -> PathBuf {
        self.root.join("natives")
    }

    /// Where the engine finds its native add-on. The folder shipped with the app when there is one (the engine then
    /// unpacks nothing and nothing is written for it), otherwise a folder inside this profile. A development or test
    /// build may instead set `LIOS_NATIVES_DIR` (absolute) or use the folder `scripts/stage-engine.mjs` staged, to share one
    /// already-extracted copy between throwaway profiles; a shipping build ignores both, so a person's environment can never
    /// redirect what the engine loads.
    pub fn natives_dir(&self) -> PathBuf {
        pick_natives_dir(
            crate::natives::bundled_dir(),
            std::env::var_os("LIOS_NATIVES_DIR"),
            cfg!(debug_assertions).then(crate::natives::staged_dir).flatten(),
            cfg!(debug_assertions),
            self.default_natives_dir(),
        )
    }

    /// The few variables that point the engine at this app's own sign-in, settings and chats, so they stay apart from
    /// any other OMP on the computer. Everything else about the environment is the person's own.
    pub fn overrides(&self) -> Vec<(OsString, OsString)> {
        let at = |part: &str| self.root.join(part).into_os_string();
        vec![
            // A folder name inside the home folder (not a path): the engine's caches, logs, helper process and browser
            // connection live in ~/.lios-surf, separate from any ~/.omp of the person's own OMP.
            ("PI_CONFIG_DIR".into(), BASE_DIR_NAME.into()),
            ("PI_CODING_AGENT_DIR".into(), at("config/agent")),
            ("PI_NATIVES_DIR".into(), self.natives_dir().into_os_string()),
            ("OTEL_SDK_DISABLED".into(), "true".into()),
            ("PI_AUTO_QA".into(), "0".into()),
        ]
    }

    /// Opening something hands the opener's settings on to the program that opens it (`man open`), so a browser started from here would carry ours, and an
    /// OMP of the person's own that this browser starts would then work in this app's folders. Our `open` comes first on the engine's path, takes the
    /// settings off and calls the real one.
    #[cfg(unix)]
    fn write_opener(&self) -> io::Result<()> {
        use std::os::unix::fs::PermissionsExt;
        let (name, real) = if cfg!(target_os = "macos") { ("open", "/usr/bin/open") } else { ("xdg-open", "/usr/bin/xdg-open") };
        let names = self.overrides().into_iter().map(|(n, _)| n.to_string_lossy().into_owned()).chain([API_KEY_VARIABLE.to_owned()]);
        let off: String = names.map(|n| format!(" -u {n}")).collect();
        let text = format!("#!/bin/sh\nexec /usr/bin/env{off} {real} \"$@\"\n");
        let file = self.opener_dir().join(name);
        if fs::read_to_string(&file).is_ok_and(|old| old == text) {
            return Ok(());
        }
        fs::create_dir_all(self.opener_dir())?;
        crate::safe_file::write(&file, text.as_bytes())?;
        fs::set_permissions(&file, fs::Permissions::from_mode(0o755))
    }

    #[cfg(unix)]
    fn opener_dir(&self) -> PathBuf {
        self.root.join("bin")
    }

    /// What the engine runs with: the person's own environment (home folder, tools, PATH as their shell sees it), with
    /// [`Self::overrides`] on top. The engine behaves as it does in their terminal; only its sign-in and chats are kept here.
    pub fn environment(&self) -> Vec<(OsString, OsString)> {
        let overridden: Vec<OsString> = self.overrides().into_iter().map(|(n, _)| n).collect();
        let mut variables: Vec<(OsString, OsString)> = std::env::vars_os()
            .filter(|(name, _)| {
                let n = name.to_string_lossy();
                !overridden.contains(name)
                    && n != "PI_CONFIG_DIR"
                    && n != "PI_PROFILE"
                    && n != "OMP_PROFILE"
            })
            .collect();
        if let Some(path) = login_shell_path() {
            variables.retain(|(name, _)| !name.eq_ignore_ascii_case("PATH"));
            variables.push(("PATH".into(), path));
        }
        #[cfg(unix)]
        if let Some((_, path)) = variables.iter_mut().find(|(name, _)| name == "PATH") {
            let mut ours = self.opener_dir().into_os_string();
            ours.push(":");
            ours.push(&*path);
            *path = ours;
        }
        // At the end, so that a tool of the person's own comes first: what LiOS fetched at their yes (video_tool.rs). Always there, so that a chat
        // that is open finds a tool fetched after it started.
        if let Some(data) = self.root.parent()
            && let Some((_, path)) = variables.iter_mut().find(|(name, _)| name.eq_ignore_ascii_case("PATH"))
        {
            path.push(if cfg!(windows) { ";" } else { ":" });
            path.push(crate::video_tool::folder(data));
        }
        variables.extend(self.overrides());
        // The browser LiOS fetched and checked, so that the engine fetches none of its own. One the person named stays.
        if std::env::var_os(BROWSER_VARIABLE).is_none()
            && let Some((.., program)) = self.root.parent().and_then(crate::video_tool::browser)
        {
            variables.push((BROWSER_VARIABLE.into(), program.into_os_string()));
        }
        variables
    }
}

/// Where the engine looks for a browser before it fetches one.
const BROWSER_VARIABLE: &str = "PUPPETEER_EXECUTABLE_PATH";

/// What a command of the AI must not have: the own endpoint's key, and the settings that would send an OMP of the person's own into this app's folders.
/// The engine puts this variable's text in front of every command it runs (it does the same itself for a folder's direnv). One of the person's own stays.
pub(crate) fn keep_from_commands() -> (OsString, OsString) {
    const NAME: &str = "PI_SHELL_PREFIX";
    let own = [NAME, "CLAUDE_CODE_SHELL_PREFIX"].into_iter().find_map(|n| std::env::var_os(n).filter(|v| !v.is_empty())).unwrap_or_default();
    let mut names = vec![API_KEY_VARIABLE, "PI_CONFIG_DIR", "PI_CODING_AGENT_DIR", "PI_NATIVES_DIR", "PI_AUTO_QA", "OTEL_SDK_DISABLED"];
    // Ours, so a command of the AI does not have it either: a project's own browser tests would else look in the wrong place.
    if std::env::var_os(BROWSER_VARIABLE).is_none() {
        names.push(BROWSER_VARIABLE);
    }
    let mut text = OsString::from(format!("unset -v {} {NAME};", names.join(" ")));
    if !own.is_empty() {
        text.push(" ");
        text.push(own);
    }
    (NAME.into(), text)
}

/// The names of the providers in a models file that are not ours.
fn other_providers(text: &str) -> Vec<String> {
    let mut names: Vec<(usize, String, bool)> = Vec::new();
    for line in text.lines().skip_while(|l| !l.starts_with("providers:")).skip(1) {
        let depth = line.len() - line.trim_start_matches(' ').len();
        if line.trim().is_empty() || line.trim_start().starts_with('#') {
            continue;
        }
        if depth == 0 {
            break;
        }
        if names.first().is_none_or(|(first, ..)| depth == *first)
            && let Some((name, _)) = line.trim().split_once(':')
        {
            names.push((depth, name.trim().trim_matches(['"', '\'']).to_owned(), false));
        } else if line.trim_start().starts_with("apiKey:") && line.contains(API_KEY_VARIABLE)
            && let Some(last) = names.last_mut()
        {
            last.2 = true;
        }
    }
    names.into_iter().filter(|(_, _, ours)| !ours).map(|(_, name, _)| name).collect()
}

/// `old` with our provider (`ours`, a whole file with one provider) in it: an earlier one of ours goes, everything the person wrote stays, comments
/// included. Ours is told by its key, the variable only this app fills. `None`: the providers are not written one per line, so nothing can be added safely.
fn with_our_provider(old: &str, ours: &str) -> Option<String> {
    let depth = |line: &str| line.len() - line.trim_start_matches(' ').len();
    let empty = |line: &str| line.trim().is_empty() || line.trim_start().starts_with('#');
    let lines: Vec<&str> = old.lines().collect();
    let entry: Vec<&str> = ours.lines().skip(1).collect();
    let Some(head) = lines.iter().position(|l| l.starts_with("providers:")) else {
        // A JSON-like file, or one with no providers yet.
        if lines.iter().any(|l| l.starts_with(['{', '[', '"'])) {
            return None;
        }
        let gap = if old.is_empty() || old.ends_with('\n') { "" } else { "\n" };
        return Some(format!("{old}{gap}{ours}"));
    };
    let rest = lines[head]["providers:".len()..].trim();
    if !(rest.is_empty() || rest.starts_with('#')) {
        return None;
    }
    let end = (head + 1..lines.len()).find(|&i| !empty(lines[i]) && depth(lines[i]) == 0).unwrap_or(lines.len());
    let inner = (head + 1..end).find(|&i| !empty(lines[i])).map_or(2, |i| depth(lines[i]));
    if lines[head + 1..end].iter().any(|l| l.contains('\t')) {
        return None;
    }
    // Split into providers; ours is left out.
    let mut kept: Vec<&str> = Vec::new();
    let mut at = head + 1;
    while at < end {
        let next = (at + 1..end).find(|&i| !empty(lines[i]) && depth(lines[i]) == inner).unwrap_or(end);
        let block = &lines[at..next];
        if !block.iter().any(|l| l.trim_start().starts_with("apiKey:") && l.contains(API_KEY_VARIABLE)) {
            kept.extend(block);
        }
        at = next;
    }
    let pad = " ".repeat(inner);
    let mut out: Vec<String> = lines[..=head].iter().map(|l| (*l).to_owned()).collect();
    out.extend(entry.iter().map(|l| format!("{pad}{}", &l[2..])));
    out.extend(kept.into_iter().map(str::to_owned));
    out.extend(lines[end..].iter().map(|l| (*l).to_owned()));
    Some(out.join("\n") + "\n")
}

/// Order: the folder shipped with the app, then (development and test builds only) the override, then the staged folder,
/// then the profile's own. The override must be an absolute path.
fn pick_natives_dir(
    bundled: Option<PathBuf>,
    override_dir: Option<OsString>,
    staged: Option<PathBuf>,
    dev_allowed: bool,
    default: PathBuf,
) -> PathBuf {
    if let Some(dir) = bundled {
        return dir;
    }
    if dev_allowed
        && let Some(dir) = override_dir.filter(|d| Path::new(d).is_absolute())
    {
        return PathBuf::from(dir);
    }
    staged.unwrap_or(default)
}

/// The PATH the person's login shell builds (Homebrew, nvm and so on), which an app started from the desktop does not
/// inherit. Asked once; `None` when the shell does not answer, in which case the inherited PATH is used. It is read to its end mark and not to the
/// end of the output: something the shell settings start and leave running (`something &`) keeps that open for as long as it lives.
pub fn login_shell_path() -> Option<OsString> {
    #[cfg(unix)]
    {
        static PATH: std::sync::OnceLock<Option<OsString>> = std::sync::OnceLock::new();
        PATH.get_or_init(|| {
            use std::{io::Read, os::unix::ffi::OsStringExt};
            let shell = std::env::var("SHELL")
                .ok()
                .filter(|s| std::path::Path::new(s).exists())?;
            let mut child = std::process::Command::new(shell)
                .args([
                    "-i",
                    "-l",
                    "-c",
                    "printf '__LIOS_PATH__%s__LIOS_END__' \"$PATH\"",
                ])
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::piped())
                .stderr(std::process::Stdio::null())
                .spawn()
                .ok()?;
            let mut out = child.stdout.take()?;
            let (tell, told) = std::sync::mpsc::channel();
            std::thread::spawn(move || {
                let find = |text: &[u8], mark: &[u8]| text.windows(mark.len()).position(|w| w == mark);
                let (mut text, mut piece) = (Vec::new(), [0; 4096]);
                let path = loop {
                    match out.read(&mut piece) {
                        Ok(n) if n > 0 && text.len() < 1 << 20 => text.extend_from_slice(&piece[..n]), // no PATH is that long: something writes on for ever
                        Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                        _ => break None,
                    }
                    let Some(from) = find(&text, b"__LIOS_PATH__").map(|at| at + b"__LIOS_PATH__".len()) else { continue };
                    if let Some(long) = find(&text[from..], b"__LIOS_END__") {
                        break Some(text[from..from + long].to_vec());
                    }
                };
                let _ = tell.send(path); // ignored: after six seconds nobody waits for it any more
            });
            let path = told.recv_timeout(std::time::Duration::from_secs(6)).ok().flatten();
            crate::unwaited::end_child(&mut child);
            path.filter(|path| !path.is_empty()).map(OsString::from_vec)
        })
        .clone()
    }
    #[cfg(not(unix))]
    {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_providers_a_person_wrote_into_models_yml_stay_when_the_app_adds_its_own() {
        let root = std::env::temp_dir().join(format!("lios-models-yml-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let profile = Profile::create(&root).unwrap();
        let file = root.join("config/agent/models.yml");
        let endpoint = |provider: &str, model: &str| EndpointConfig { provider: provider.into(), model_id: model.into(), model_name: "M".into(), base_url: "http://127.0.0.1:9/v1".into(), context_window: 1, max_tokens: 1 };
        let mine = "# my models\nproviders:\n    ollama:   # at home\n        baseUrl: http://localhost:11434/v1\n        models:\n          - id: llama\nequivalence: {}\n";
        fs::write(&file, mine).unwrap();
        profile.write_endpoint(&endpoint("lios-signin", "choose-a-model")).unwrap();
        profile.write_endpoint(&endpoint("custom", "gpt")).unwrap();
        let now = fs::read_to_string(&file).unwrap();
        for line in ["# my models", "    ollama:   # at home", "          - id: llama", "equivalence: {}", "    \"custom\":", "      baseUrl: \"http://127.0.0.1:9/v1\""] {
            assert!(now.lines().any(|l| l == line), "{line:?} is not in\n{now}");
        }
        assert!(!now.contains("lios-signin"), "our own earlier one goes: {now}");
        profile.write_endpoint(&endpoint("custom", "gpt")).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), now, "the same again changes nothing");
        // The person has a provider by our name: two of one name would make the engine refuse the whole file.
        for theirs in ["custom", "\"custom\"", "'custom'"] {
            fs::write(&file, format!("providers:\n  {theirs}:\n    baseUrl: http://mine/v1\n    apiKey: MINE\n")).unwrap();
            assert_eq!(profile.write_endpoint(&endpoint("custom", "gpt")).unwrap(), "custom-2");
            assert_eq!(profile.write_endpoint(&endpoint("custom", "gpt")).unwrap(), "custom-2");
            let now = fs::read_to_string(&file).unwrap();
            assert!(now.contains("http://mine/v1") && now.matches("custom-2").count() == 1, "{now}");
        }
        fs::write(&file, "providers: {ollama: {baseUrl: x}}\n").unwrap();
        assert!(profile.write_endpoint(&endpoint("custom", "gpt")).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "providers: {ollama: {baseUrl: x}}\n", "left alone rather than spoiled");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn natives_folder_order_and_the_dev_only_override() {
        let default = PathBuf::from("/p/natives");
        // Absolute on this system: `/shared` is not on Windows.
        const SHARED: &str = if cfg!(windows) { r"C:\shared\natives" } else { "/shared/natives" };
        let shared = || Some(OsString::from(SHARED));
        let staged = || Some(PathBuf::from("/repo/.engine/x/natives"));
        let bundle = || Some(PathBuf::from("/App/Resources/natives"));
        let pick = |b, o, s, allowed| pick_natives_dir(b, o, s, allowed, default.clone());
        assert_eq!(pick(bundle(), shared(), staged(), true), PathBuf::from("/App/Resources/natives"), "the app's own folder wins");
        assert_eq!(pick(None, shared(), staged(), true), PathBuf::from(SHARED));
        assert_eq!(pick(None, shared(), None, false), default, "a shipping build ignores the override");
        assert_eq!(pick(None, Some("relative/dir".into()), None, true), default);
        assert_eq!(pick(None, Some("".into()), None, true), default);
        assert_eq!(pick(None, None, staged(), true), PathBuf::from("/repo/.engine/x/natives"));
        assert_eq!(pick(None, None, None, true), default);
    }

    #[test]
    fn hostile_values_stay_inside_their_quoted_strings() {
        let root = std::env::temp_dir().join(format!("lios-profile-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let profile = Profile::create(&root).unwrap();
        profile
            .write_endpoint(&EndpointConfig {
                provider: "custom".into(),
                model_id: "m\"\nproviders:\n  evil: {}".into(),
                model_name: "name: x\n    apiKey: stolen".into(),
                base_url: "http://127.0.0.1:1/v1\"\n    apiKey: stolen".into(),
                context_window: 1,
                max_tokens: 1,
            })
            .unwrap();
        let text = fs::read_to_string(root.join("config/agent/models.yml")).unwrap();
        // Exactly the lines we wrote: injected newlines are escaped, so no extra provider or key line can appear.
        assert_eq!(text.lines().count(), 12, "{text}");
        assert_eq!(
            text.lines()
                .filter(|line| line.starts_with("    apiKey:"))
                .count(),
            1
        );
        assert_eq!(
            text.lines()
                .filter(|line| line.starts_with("  ") && !line.starts_with("   "))
                .count(),
            1,
            "one provider only"
        );
        let _ = fs::remove_dir_all(root);
    }

    /// SECURITY.md, "a page the engine itself opens": the engine finds our small `open` before the system's, and through it goes nothing of ours. The
    /// system's program at its end is exchanged for one that writes down what it was handed.
    #[cfg(unix)]
    #[test]
    fn a_page_the_engine_opens_is_handed_none_of_our_settings_and_no_key() {
        use std::os::unix::fs::PermissionsExt;
        let root = std::env::temp_dir().join(format!("lios-opener-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let profile = Profile::create(&root).unwrap();
        let mut environment = profile.environment();
        environment.push((API_KEY_VARIABLE.into(), "lios-run-a-word".into()));
        environment.push(("OF_THE_PERSON".into(), "stays".into()));
        let path = environment.iter().find(|(name, _)| name == "PATH").unwrap().1.clone();
        let (name, real) = if cfg!(target_os = "macos") { ("open", "/usr/bin/open") } else { ("xdg-open", "/usr/bin/xdg-open") };
        let first = path.to_str().unwrap().split(':').map(|dir| Path::new(dir).join(name)).find(|file| file.is_file()).expect("one is found");
        let text = fs::read_to_string(&first).expect("it is ours, a script");
        assert!(first.starts_with(profile.root()) && text.contains(real), "{}", first.display());
        let told = root.join("told");
        fs::write(&told, text.replace(real, "/usr/bin/env")).unwrap();
        fs::set_permissions(&told, fs::Permissions::from_mode(0o755)).unwrap();
        let out = std::process::Command::new(&told).env_clear().envs(environment).output().unwrap();
        let handed = String::from_utf8_lossy(&out.stdout).into_owned();
        assert!(handed.contains("OF_THE_PERSON=stays"), "it did run: {handed}");
        let ours: Vec<String> = profile.overrides().into_iter().map(|(name, _)| name.to_string_lossy().into_owned()).chain([API_KEY_VARIABLE.to_owned()]).collect();
        let seen: Vec<&str> = handed.lines().filter_map(|line| line.split_once('=')).map(|(name, _)| name).filter(|name| ours.iter().any(|o| o == name)).collect();
        assert!(seen.is_empty(), "handed on: {seen:?}");
        let _ = fs::remove_dir_all(&root);
    }
}
