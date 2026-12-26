//! The person's own helpers (the engine's word: agents): one text file each in `config/agent/agents`, with a few settings at its top and what the helper is
//! told below. This reads, writes and checks them; the engine reads the folder itself at the next start. What the page does not show (a model, a form for the
//! answer) stays in the file as it is. Which model a helper runs on and whether it is used at all is set elsewhere, in the engine's own settings.

use std::{fs, path::PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::{profile::Profile, redact, safe_file, skills_own::read_text};

/// What a helper that changes nothing gets: the engine's own list for its scout. It is given no tool servers either, because those can change things.
const LOOKING: [&str; 6] = ["read", "find", "grep", "glob", "ast_grep", "web_search"];
/// The engine's own helpers, and the two names it keeps for itself.
const TAKEN: [&str; 7] = ["task", "scout", "reviewer", "security-reviewer", "sonic", "main", "sub"];
const MOST_WORDS: usize = 100 * 1024;
const CHANGED: &str = "This helper was changed outside this page in the meantime. Open the page again to see it as it is now.";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Reach {
    /// What the AI in the chat may do.
    All,
    /// It looks at files and searches the web, and changes nothing.
    Looks,
    /// A list of tools that somebody wrote into the file; it stays.
    Own,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HelperDefinition {
    /// The name of its file.
    pub file: String,
    pub name: String,
    pub description: String,
    pub words: String,
    pub reach: Reach,
    /// The tools of [`Reach::Own`].
    pub tools: Vec<String>,
    /// What else the file sets, by name; it is kept.
    pub kept: Vec<String>,
    /// Which text of the file this is, so that nothing newer is written over.
    pub mark: String,
    /// Why the engine does not take it, or why it is not changed here.
    pub problem: Option<String>,
}

/// What the person typed.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HelperWords {
    pub name: String,
    pub description: String,
    pub words: String,
    pub reach: Reach,
}

fn folder(profile: &Profile) -> PathBuf {
    profile.root().join("config/agent/agents")
}

/// The settings at the top of a file: each with its own lines, as they stand there.
type Tops = Vec<(String, Vec<String>)>;

fn split(text: &str) -> (Tops, String) {
    let mut lines = text.lines();
    let mut tops: Tops = Vec::new();
    if lines.next().map(str::trim_end) != Some("---") {
        return (tops, text.trim().to_owned());
    }
    let rest: Vec<&str> = lines.collect();
    let Some(end) = rest.iter().position(|l| l.trim_end() == "---") else { return (tops, text.trim().to_owned()) };
    for line in &rest[..end] {
        match line.split_once(':').filter(|_| !line.starts_with([' ', '\t', '-', '#'])) {
            Some((key, _)) => tops.push((key.trim().to_owned(), vec![(*line).to_owned()])),
            None => match tops.last_mut() {
                Some((_, lines)) => lines.push((*line).to_owned()),
                None => tops.push((String::new(), vec![(*line).to_owned()])),
            },
        }
    }
    (tops, rest[end + 1..].join("\n").trim().to_owned())
}

/// One value without its quotes.
fn plain(value: &str) -> String {
    let value = value.trim();
    if value.starts_with('"') {
        return serde_json::from_str(value).unwrap_or_else(|_| value.trim_matches('"').to_owned());
    }
    match value.strip_prefix('\'').and_then(|v| v.strip_suffix('\'')) {
        Some(inner) => inner.replace("''", "'"),
        None => value.to_owned(),
    }
}

fn text_of(tops: &Tops, key: &str) -> String {
    let Some((_, lines)) = tops.iter().find(|(k, _)| k == key) else { return String::new() };
    let first = lines[0].split_once(':').map_or("", |(_, v)| v.trim());
    // `>` and `|`, and a plain value that goes on: the words stand in the lines below.
    let below = lines[1..].iter().map(|l| l.trim()).filter(|l| !l.is_empty() && !l.starts_with('#'));
    let first = if first.starts_with(['>', '|']) { "" } else { first };
    plain(&std::iter::once(first).chain(below).filter(|l| !l.is_empty()).collect::<Vec<_>>().join(" "))
}

/// The names in a list, in any of the three ways one is written. `None`: there is no such line.
fn list_of(tops: &Tops, key: &str) -> Option<Vec<String>> {
    let (_, lines) = tops.iter().find(|(k, _)| k == key)?;
    let first = lines[0].split_once(':').map_or("", |(_, v)| v.trim());
    let names: Vec<String> = if first.is_empty() { lines[1..].iter().filter_map(|l| l.trim().strip_prefix('-')).map(plain).collect() } else { first.trim_matches(['[', ']', '"', '\'']).split(',').map(plain).collect() };
    Some(names.into_iter().filter(|n| !n.is_empty()).collect())
}

fn mark(text: &str) -> String {
    Sha256::digest(text.as_bytes()).iter().take(12).map(|b| format!("{b:02x}")).collect()
}

fn definition(file: &str, text: &str) -> HelperDefinition {
    let (tops, words) = split(text);
    let tools = list_of(&tops, "tools");
    let looks = |tools: &Vec<String>| tools.len() == LOOKING.len() && LOOKING.iter().all(|t| tools.iter().any(|x| x == t)) && list_of(&tops, "mcp").is_some_and(|m| m.is_empty());
    let reach = match &tools {
        None => Reach::All,
        Some(tools) if looks(tools) => Reach::Looks,
        Some(_) => Reach::Own,
    };
    let (name, description) = (text_of(&tops, "name"), text_of(&tops, "description"));
    let problem = (name.is_empty() || description.is_empty()).then(|| "The AI does not know this helper: it needs a name and what it is for.".to_owned());
    let kept = tops.iter().map(|(k, _)| k.clone()).filter(|k| !k.is_empty() && !["name", "description", "tools"].contains(&k.as_str()) && !(k == "mcp" && reach == Reach::Looks)).collect();
    HelperDefinition { file: file.to_owned(), name, description, words, reach, tools: if reach == Reach::Own { tools.unwrap_or_default() } else { Vec::new() }, kept, mark: mark(text), problem }
}

/// The person's own helpers, by name.
pub fn helper_definitions(profile: &Profile) -> Result<Vec<HelperDefinition>, String> {
    let entries = match fs::read_dir(folder(profile)) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(redact::redact(&format!("Your helpers could not be read: {e}"))),
    };
    let mut all: Vec<HelperDefinition> = entries
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "md"))
        .map(|e| {
            let file = e.file_name().to_string_lossy().into_owned();
            match read_text(&e.path()) {
                Ok(text) => {
                    let mut found = definition(&file, &text);
                    if e.path().is_symlink() {
                        found.problem = Some("This is a link to a file in another place, so it is not changed here.".into());
                    }
                    found
                }
                Err(_) => HelperDefinition { problem: Some("This file could not be read.".into()), ..definition(&file, "") },
            }
        })
        .collect();
    all.sort_by_key(|d| (d.name.to_lowercase(), d.file.clone()));
    Ok(all)
}

/// The file of one of them, when it is still the one the person saw.
pub fn helper_file(profile: &Profile, file: &str, mark: &str) -> Result<PathBuf, String> {
    let found = helper_definitions(profile)?.into_iter().find(|d| d.file == file).ok_or("That helper is not there any more.")?;
    if found.mark == mark { Ok(folder(profile).join(&found.file)) } else { Err(CHANGED.into()) }
}

/// Writes one: a new file, or `was` (its file and mark) with the new words. Whatever else the file sets stays.
pub fn save_helper(profile: &Profile, was: Option<(&str, &str)>, typed: &HelperWords) -> Result<HelperDefinition, String> {
    let name = typed.name.trim();
    let description = typed.description.split_whitespace().collect::<Vec<_>>().join(" ");
    let words = typed.words.trim();
    if name.is_empty() || name.len() > 40 || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("A helper's name uses letters, numbers, dashes and underscores only (up to 40).".into());
    }
    if description.is_empty() {
        return Err("Say what the helper is for: the AI chooses it by that.".into());
    }
    if words.is_empty() {
        return Err("Say what the helper should do.".into());
    }
    if words.len() > MOST_WORDS || description.len() > 1000 {
        return Err("That is too long for a helper.".into());
    }
    if redact::holds_a_key(words) || redact::holds_a_key(&description) {
        return Err("There is a key in these words. A helper's words go to the AI each time, so take the key out.".into());
    }
    let all = helper_definitions(profile)?;
    let before = was.map(|(file, _)| all.iter().find(|d| d.file == file).ok_or("That helper is not there any more.")).transpose()?;
    let same = |a: &str, b: &str| a.eq_ignore_ascii_case(b);
    if !before.is_some_and(|b| same(&b.name, name)) {
        if TAKEN.iter().any(|t| same(t, name)) {
            return Err(format!("There is already a helper called {name} that comes with the app. Choose another name."));
        }
        if all.iter().any(|d| Some(&d.file) != before.map(|b| &b.file) && (same(&d.name, name) || same(d.file.trim_end_matches(".md"), name))) {
            return Err(format!("You already have a helper called {name}."));
        }
    }
    let (file, mut tops) = match was {
        Some((file, mark)) => {
            let path = helper_file(profile, file, mark)?;
            if path.is_symlink() {
                return Err("This is a link to a file in another place, so it is not changed here.".into());
            }
            let text = read_text(&path).map_err(|e| redact::redact(&e.to_string()))?;
            (path, split(&text).0)
        }
        None => (folder(profile).join(format!("{name}.md")), Tops::new()),
    };
    let looked = before.is_some_and(|b| b.reach == Reach::Looks);
    tops.retain(|(key, _)| !(key == "name" || key == "description" || key == "tools" && typed.reach != Reach::Own || key == "mcp" && (looked || typed.reach == Reach::Looks)));
    // JSON's way to write a text in quotes is YAML's too.
    let mut top = vec![format!("name: {}", serde_json::json!(name)), format!("description: {}", serde_json::json!(description))];
    if typed.reach == Reach::Looks {
        top.extend([format!("tools: [{}]", LOOKING.join(", ")), "mcp: []".to_owned()]);
    }
    top.extend(tops.into_iter().flat_map(|(_, lines)| lines));
    let text = format!("---\n{}\n---\n\n{words}\n", top.join("\n"));
    safe_file::write(&file, text.as_bytes()).map_err(|e| redact::redact(&format!("The helper could not be saved: {e}")))?;
    Ok(definition(&file.file_name().unwrap_or_default().to_string_lossy(), &text))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn profile(name: &str) -> Profile {
        let root = std::env::temp_dir().join(format!("lios-definitions-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        Profile::create(&root).unwrap()
    }
    fn typed(name: &str, reach: Reach) -> HelperWords {
        HelperWords { name: name.into(), description: "Reads \"letters\": all\nof them".into(), words: "Be short.\n\n---\nAnd kind.".into(), reach }
    }

    #[test]
    fn what_the_page_does_not_show_stays_in_the_file() {
        let p = profile("kept");
        fs::create_dir_all(folder(&p)).unwrap();
        fs::write(folder(&p).join("old.md"), "---\nname: old\ndescription: >\n  Looks at\n  bills\ntools: read, bash\nmodel: \"@smol\"\noutput:\n  properties:\n    a: { type: string }\n---\nDo it.\n").unwrap();
        let was = helper_definitions(&p).unwrap().remove(0);
        assert_eq!((was.name.as_str(), was.description.as_str(), was.words.as_str(), was.reach), ("old", "Looks at bills", "Do it.", Reach::Own));
        assert_eq!((was.tools.clone(), was.kept.clone()), (vec!["read".to_owned(), "bash".into()], vec!["model".to_owned(), "output".into()]));
        let now = save_helper(&p, Some((&was.file, &was.mark)), &typed("old", Reach::Own)).unwrap();
        assert_eq!((now.description.as_str(), now.words.as_str()), ("Reads \"letters\": all of them", "Be short.\n\n---\nAnd kind."));
        assert_eq!(helper_definitions(&p).unwrap(), std::slice::from_ref(&now));
        let text = fs::read_to_string(folder(&p).join("old.md")).unwrap();
        assert!(text.contains("tools: read, bash\nmodel: \"@smol\"\noutput:\n  properties:\n    a: { type: string }\n---\n"), "{text}");
        assert_eq!(save_helper(&p, Some((&was.file, &was.mark)), &typed("old", Reach::All)).unwrap_err(), CHANGED);
        // To looking only and back: the two lines of that come and go.
        let looks = save_helper(&p, Some((&now.file, &now.mark)), &typed("letters", Reach::Looks)).unwrap();
        assert_eq!((looks.name.as_str(), looks.file.as_str(), looks.reach, looks.kept.len()), ("letters", "old.md", Reach::Looks, 2));
        save_helper(&p, Some((&looks.file, &looks.mark)), &typed("letters", Reach::All)).unwrap();
        let text = fs::read_to_string(folder(&p).join("old.md")).unwrap();
        assert!(!text.contains("tools:") && !text.contains("mcp:") && text.contains("model: \"@smol\""), "{text}");
        let _ = fs::remove_dir_all(p.root());
    }

    #[test]
    fn a_name_that_is_taken_an_empty_one_and_a_key_are_refused_in_words() {
        let p = profile("refused");
        save_helper(&p, None, &typed("letters", Reach::All)).unwrap();
        for (name, why) in [("Letters", "already have"), ("scout", "comes with the app"), ("Main", "comes with the app"), ("../x", "letters, numbers"), ("", "letters, numbers")] {
            assert!(save_helper(&p, None, &typed(name, Reach::All)).unwrap_err().contains(why), "{name}");
        }
        for (description, words, why) in [(" ", "x", "what the helper is for"), ("x", "\n", "should do"), ("x", "Use sk-abcdefghijklmnopqrstuvwxyz123456", "a key in these words")] {
            assert!(save_helper(&p, None, &HelperWords { name: "new".into(), description: description.into(), words: words.into(), reach: Reach::All }).unwrap_err().contains(why), "{why}");
        }
        assert_eq!(fs::read_dir(folder(&p)).unwrap().count(), 1);
        assert!(helper_file(&p, "../../models.yml", "x").is_err());
        let _ = fs::remove_dir_all(p.root());
    }
}
