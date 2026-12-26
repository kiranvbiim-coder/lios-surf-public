//! A few things the engine can do only in its own terminal, though its code for them is whole: listing its memories, copying a chat of another program. For
//! these it is started once, with a small script of ours that calls that code, and it ends when the script has written its answer. It gets an empty home and
//! an empty configuration, so it knows no sign-in, starts no tool server and asks no model; the script is told which folder it may look into.

use std::{
    ffi::OsString,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

use serde_json::Value;

use crate::{ConfigStore, EngineError, unwaited};

const LIMIT: Duration = Duration::from_secs(90);

/// The folder of one job, gone with it.
pub(crate) struct Job {
    dir: PathBuf,
    pub said: Value,
}

impl Job {
    /// Where the script may leave files.
    pub fn out(&self) -> PathBuf {
        self.dir.join("out")
    }

    /// The engine's own folder during the job: pictures of a chat are kept in it.
    pub fn agent(&self) -> PathBuf {
        self.dir.join("agent")
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        unwaited::clear_scratch(&self.dir);
    }
}

fn wrong(e: std::io::Error) -> EngineError {
    EngineError::Setting(format!("a folder for this could not be made: {e}"))
}

/// Runs `script` with `ask`, to which `out` is added. The script's own complaint goes to the log, `failed` to the person.
pub(crate) fn run(store: &ConfigStore, script: &str, mut ask: Value, failed: &str) -> Result<Job, EngineError> {
    let (binary, profile) = store.engine();
    let dir = profile.root().join("tmp").join(format!("job-{}", crate::engine::new_session_id()));
    let mut job = Job { said: Value::Null, dir };
    for folder in [job.out(), job.agent(), job.dir.join("home"), job.dir.join("work")] {
        std::fs::create_dir_all(folder).map_err(wrong)?;
    }
    let (file, question, answer) = (job.dir.join("job.js"), job.dir.join("ask.json"), job.dir.join("answer.json"));
    ask["out"] = job.out().to_string_lossy().into();
    private(&question, &ask.to_string()).map_err(wrong)?;
    let quoted = |path: &Path| Value::String(path.to_string_lossy().into_owned()).to_string();
    std::fs::write(&file, script.replace("__ASK__", &quoted(&question)).replace("__ANSWER__", &quoted(&answer))).map_err(wrong)?;
    let home = job.dir.join("home").into_os_string();
    // What the engine needs of the profile is where its native parts lie; nothing that belongs to an account goes along.
    let kept = |name: &OsString| !["HOME", "USERPROFILE", "PI_CODING_AGENT_DIR"].iter().any(|n| name == n) && !name.to_string_lossy().to_ascii_uppercase().contains("API_KEY");
    let mut child = Command::new(binary)
        .args(["--mode", "rpc-ui", "--no-session", "--no-skills", "--no-rules", "--no-lsp", "--no-context-files", "--no-extensions", "--extension"])
        .arg(&file)
        .env_clear()
        .envs(profile.environment().into_iter().filter(|(name, _)| kept(name)))
        .envs([("HOME", home.clone()), ("USERPROFILE", home), ("PI_CODING_AGENT_DIR", job.agent().into_os_string())])
        .current_dir(job.dir.join("work"))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(EngineError::Spawn)?;
    let start = Instant::now();
    let ended = loop {
        if answer.exists() {
            break true;
        }
        if child.try_wait().map_err(EngineError::Spawn)?.is_some() {
            // It may have written the answer in the moment before.
            break answer.exists();
        }
        if start.elapsed() > LIMIT {
            break false;
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    unwaited::end_child(&mut child);
    let told: Value = if ended { std::fs::read(&answer).ok().and_then(|t| serde_json::from_slice(&t).ok()).unwrap_or_default() } else { Value::Null };
    if let Some(said) = told.get("said") {
        job.said = said.clone();
        return Ok(job);
    }
    let why = told["wrong"].as_str().unwrap_or("it gave no answer").to_owned();
    drop(unwaited::or_log("a job of the AI program", Err::<(), _>(crate::redact::redact(&why))));
    Err(EngineError::Setting(failed.to_owned()))
}

/// The question can hold words of a memory: only this person may read it.
fn private(file: &Path, text: &str) -> std::io::Result<()> {
    use std::io::Write as _;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(file)?.write_all(text.as_bytes())
}
