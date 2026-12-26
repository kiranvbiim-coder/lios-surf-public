//! The person's word on signing in with a plan (F23): that they read the risk and agreed, per AI company, and a switch for each company.
//! A switched-off company keeps its sign-in; nothing is sent to it, from a chat or a saved job, until it is switched on again.

use std::{collections::BTreeMap, fs, io, path::Path, sync::Mutex};

use serde::{Deserialize, Serialize};
use serde_json::Value;

const FILE: &str = "signins.json";
static LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Agreed {
    /// Seconds since 1970.
    pub at: u64,
    /// Which wording they agreed to; a new wording is asked again.
    pub words: u32,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Signins {
    #[serde(default)]
    pub agreed: BTreeMap<String, Agreed>,
    #[serde(default)]
    pub off: Vec<String>,
}

/// What is kept. A file that is there and cannot be read is an error, so that a switch never comes back on by itself.
pub fn read(root: &Path) -> io::Result<Signins> {
    match fs::read(root.join(FILE)) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(io::Error::other),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Signins::default()),
        Err(e) => Err(e),
    }
}

fn change(root: &Path, change: impl FnOnce(&mut Signins)) -> io::Result<()> {
    let _one = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut all = read(root)?;
    change(&mut all);
    fs::create_dir_all(root)?;
    let next = root.join(format!("{FILE}.next"));
    fs::write(&next, serde_json::to_vec_pretty(&all)?)?;
    fs::rename(next, root.join(FILE))
}

pub fn agree(root: &Path, company: &str, words: u32, now: u64) -> io::Result<()> {
    change(root, |all| {
        all.agreed.insert(company.to_owned(), Agreed { at: now, words });
    })
}

pub fn switch(root: &Path, company: &str, on: bool) -> io::Result<()> {
    change(root, |all| {
        all.off.retain(|c| c != company);
        if !on {
            all.off.push(company.to_owned());
        }
    })
}

/// The model provider a sign-in of the engine's login list serves. Almost every sign-in serves the provider of its own name (`openai` is not
/// `openai-codex`, `google` is not `google-ai-ultra`, `xai` is not `xai-oauth`); these few are a second door to another one.
pub fn provider_of(login: &str) -> &str {
    match login {
        "openai-codex-device" => "openai-codex",
        "anthropic-long-lived" => "anthropic",
        "zai-coding-plan" => "zai",
        "kimi-code-global" => "kimi-code",
        "devin-cli" | "devin-windsurf" => "devin",
        other => other,
    }
}

/// The switched-off sign-in that serves a provider or a sign-in of this name.
pub fn switched_off<'a>(all: &'a Signins, id: &str) -> Option<&'a str> {
    all.off.iter().map(String::as_str).find(|off| provider_of(off) == provider_of(id))
}

/// The engine's list of left-out providers: the person's own, what `base` adds, and the switched-off companies. A later list replaces an earlier one,
/// so every list handed to the engine goes through here.
pub fn left_out(base: Vec<Value>, own: Option<&Value>, off: &[String]) -> Vec<Value> {
    let mut all = base;
    let theirs = own.and_then(Value::as_array).into_iter().flatten().cloned();
    for one in theirs.chain(off.iter().map(|c| Value::from(provider_of(c)))) {
        if !all.contains(&one) {
            all.push(one);
        }
    }
    all
}

/// The start arguments that keep every switched-off company out of the engine altogether: its models are not there for the chat, a fallback, a helper,
/// a second opinion, the naming of chats or any small job. Nothing when no company is off.
pub fn launch_args(off: &[String], own: Option<&Value>, overlay: &Path) -> io::Result<Vec<String>> {
    if off.is_empty() {
        return Ok(vec![]);
    }
    // JSON is YAML.
    fs::write(overlay, serde_json::to_vec_pretty(&serde_json::json!({ "disabledProviders": left_out(vec![], own, off) }))?)?;
    Ok(vec!["--config".to_owned(), overlay.to_string_lossy().into_owned()])
}

/// What is said to a chat that was started before a company was switched off: its engine still knows that company.
pub fn reopen_refusal(company: &str) -> String {
    format!("{} This chat was started before that. Start a new chat, or quit LiOS-Surf and open it again.", refusal(company).split(". Switch").next().unwrap_or(company).to_owned() + ".")
}

/// What is said when something would go to a switched-off company.
pub fn refusal(company: &str) -> String {
    let name = match company {
        "openai-codex" => "ChatGPT",
        "anthropic" => "Claude",
        "github-copilot" => "GitHub Copilot",
        "google-ai-ultra" => "Google AI Ultra",
        other => other,
    };
    format!("{name} is switched off. Switch it on under Account and model, or choose another model.")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_switched_off_company_is_left_out_of_the_engine_beside_what_the_person_left_out() {
        let file = std::env::temp_dir().join(format!("lios-signins-args-{}.yml", std::process::id()));
        assert!(launch_args(&[], None, &file).unwrap().is_empty());
        let own = serde_json::json!(["codex", "anthropic"]);
        let args = launch_args(&["anthropic".to_owned(), "openai-codex".to_owned()], Some(&own), &file).unwrap();
        assert_eq!(args[0], "--config");
        let written: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        assert_eq!(written["disabledProviders"], serde_json::json!(["codex", "anthropic", "openai-codex"]));
        assert_eq!(left_out(vec!["native".into()], Some(&own), &[]), vec![Value::from("native"), "codex".into(), "anthropic".into()]);
        assert_eq!(reopen_refusal("anthropic"), "Claude is switched off. This chat was started before that. Start a new chat, or quit LiOS-Surf and open it again.");
        let _ = fs::remove_file(file);
    }

    #[test]
    fn agreement_and_switch_are_kept_per_company_and_a_broken_file_is_not_all_on() {
        let root = std::env::temp_dir().join(format!("lios-signins-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        assert_eq!(read(&root).unwrap(), Signins::default());
        agree(&root, "anthropic", 1, 42).unwrap();
        switch(&root, "openai-codex", false).unwrap();
        let all = read(&root).unwrap();
        assert_eq!(all.agreed["anthropic"], Agreed { at: 42, words: 1 });
        assert_eq!(switched_off(&all, "openai-codex"), Some("openai-codex"));
        assert_eq!(switched_off(&all, "openai-codex-device"), Some("openai-codex"));
        assert_eq!(switched_off(&all, "openai"), None);
        assert_eq!(switched_off(&all, "anthropic"), None);
        // Separate providers that only begin alike stay untouched; a second door of one company is closed with it.
        let off = |login: &str| Signins { off: vec![login.to_owned()], ..Signins::default() };
        for (login, other) in [("openai", "openai-codex"), ("google", "google-ai-ultra"), ("minimax", "minimax-code"), ("xai-oauth", "xai")] {
            assert_eq!(switched_off(&off(login), other), None, "{login} off");
        }
        assert_eq!(switched_off(&off("xai-oauth"), "xai-oauth"), Some("xai-oauth"));
        assert_eq!(switched_off(&off("openai-codex-device"), "openai-codex"), Some("openai-codex-device"));
        assert_eq!(left_out(vec![], None, &["anthropic-long-lived".to_owned()]), vec![Value::from("anthropic")]);
        switch(&root, "openai-codex", true).unwrap();
        assert!(read(&root).unwrap().off.is_empty());
        fs::write(root.join(FILE), "{").unwrap();
        assert!(read(&root).is_err());
        let _ = fs::remove_dir_all(&root);
    }
}
