//! What the AI is told about the Suites that are on, in the Suites' own words. A Suite may say, per tool, `when`: the ways a person
//! asks for what that tool does ("DCF", "discounted cash flow", "bond price"). The host turns every enabled Suite's lines into one
//! neutral paragraph per Suite, `Use <Suite> for: ...`, and hands them to the engine as an appended instruction file. Nothing here
//! knows any Suite by name: the same rule serves Finance, a Notes Suite or a Company.
//!
//! The lines are one short phrase each, bounded in length and number, and never carry a control character or a line break, so a
//! Suite can say what it is for and nothing else ([`problems`] is part of `lios-sign conform`).

use std::{
    collections::BTreeMap,
    fs, io,
    path::{Path, PathBuf},
};

use sha2::{Digest, Sha256};

use crate::{
    signing::TrustStore,
    capabilities::plain_problem,
    modules::{Manifest, Module},
    profile::Profile,
};

/// The longest one `when` phrase.
pub const MAX_PHRASE: usize = 120;
/// The longest all of one Suite's phrases may be together.
pub const MAX_TOTAL: usize = 1_500;
const FILE: &str = "config/suite-hints.md";

/// The phrases of one Suite, in tool-name order, each once.
fn phrases(manifest: &Manifest) -> Vec<&str> {
    let mut seen = std::collections::BTreeSet::new();
    manifest
        .tools
        .iter()
        .filter(|(name, _)| !name.contains('*'))
        .filter_map(|(_, c)| c.when.as_deref())
        .map(str::trim)
        .filter(|p| !p.is_empty() && seen.insert(p.to_lowercase()))
        .collect()
}

/// What is wrong with a manifest's `when` lines, each starting with where it is (`tools.bond_price.when`).
pub fn problems(manifest: &Manifest) -> Vec<String> {
    let tool_names: Vec<&str> = manifest.tools.keys().filter(|k| !k.contains('*')).map(String::as_str).collect();
    let mut out = Vec::new();
    for (tool, contract) in &manifest.tools {
        let Some(when) = &contract.when else { continue };
        let at = format!("tools.{tool}.when");
        let text = when.trim();
        if text.is_empty() {
            out.push(format!("{at}: must not be empty (leave it out instead)"));
        } else if text.chars().count() > MAX_PHRASE {
            out.push(format!("{at}: is too long ({MAX_PHRASE} letters at most): list the few ways a person asks, not a paragraph"));
        } else if when.chars().any(char::is_control) {
            out.push(format!("{at}: must be one line of plain text, with no line break or control character"));
        } else if let Some(why) = plain_problem(text, &tool_names) {
            out.push(format!("{at}: '{text}' {why}"));
        }
    }
    let total: usize = phrases(manifest).iter().map(|p| p.chars().count() + 2).sum();
    if total > MAX_TOTAL {
        out.push(format!("tools: the `when` lines together are {total} letters; at most {MAX_TOTAL} (keep the phrases a person really types)"));
    }
    out
}

/// The paragraph for the Suites in `modules`, or `None` when no Suite says anything about when to use it.
pub fn text(modules: &[Module]) -> Option<String> {
    let mut lines = Vec::new();
    for module in modules {
        let list = phrases(&module.manifest);
        if list.is_empty() || !problems(&module.manifest).is_empty() {
            continue;
        }
        lines.push(format!(
            "Use {} for: {}. When a request fits, call that Suite's tool instead of working the figures out yourself or running a command.",
            module.manifest.name,
            list.join("; ")
        ));
    }
    (!lines.is_empty()).then(|| format!("# Suites you can use\n\n{}\n", lines.join("\n\n")))
}

/// Writes the paragraph for the Suites that are on into the profile and returns the engine flag that hands it over (nothing to
/// hand over: no file is left behind and no flag).
pub fn args(profile: &Profile) -> io::Result<Vec<String>> {
    let modules = profile.governance().modules;
    let mut args = write_args(profile.root(), text(&modules))?;
    args.extend(skills(&modules, &crate::signing::TrustStore::builtin()));
    Ok(args)
}

/// The skills our own finance add-on brings (`skills/<name>/SKILL.md`), handed to the engine. They speak to the AI in our name, so the
/// signature over them is checked at every start, not only when the add-on was installed; what a manifest says of itself counts for nothing.
/// Another Suite says what it is for in its `when` lines, never in whole instructions of its own.
fn skills(modules: &[Module], trust: &TrustStore) -> Vec<String> {
    our_skills(modules, trust).into_iter().flat_map(|d| ["--skill".to_owned(), d.to_string_lossy().into_owned()]).collect()
}

fn our_skills(modules: &[Module], trust: &TrustStore) -> Vec<PathBuf> {
    let ours = modules.iter().filter(|m| {
        m.manifest.id == crate::suite_call::FINANCE && crate::suite_call::finance_signer(crate::signing::verify_part(&m.dir, "skills", trust).as_deref()).is_some()
    });
    let mut found: Vec<_> = ours.filter_map(|m| fs::read_dir(m.dir.join("skills")).ok()).flatten().flatten().map(|d| d.path()).filter(|d| d.join("SKILL.md").is_file()).collect();
    found.sort();
    found
}

/// The finance add-on's prepared programs (`programs/*.js` of the two skills that carry them), each with the digest of what stands in it now, after the
/// signature over the skills was checked. The gate runs exactly these unasked and nothing that was changed since.
pub(crate) fn programs(modules: &[Module], trust: &TrustStore) -> BTreeMap<String, String> {
    our_skills(modules, trust)
        .into_iter()
        .filter(|d| d.file_name().is_some_and(|n| n == "value-a-company" || n == "finance-programs"))
        .filter_map(|d| fs::read_dir(d.join("programs")).ok())
        .flatten()
        .flatten()
        .map(|f| f.path())
        .filter(|f| f.extension().is_some_and(|e| e == "js") && f.is_file())
        .filter_map(|f| Some((f.to_string_lossy().into_owned(), digest(&f)?)))
        .collect()
}

fn digest(file: &Path) -> Option<String> {
    Some(crate::signing::hex(&Sha256::digest(fs::read(file).ok()?)))
}

/// Is this call of the engine's code cell exactly one prepared program with plain JSON put in (`before-tool.js`, `programOf`, says the same)?
pub(crate) fn program_call(args: &serde_json::Value, programs: &BTreeMap<String, String>) -> bool {
    let text = |key: &str| args.get(key).and_then(serde_json::Value::as_str);
    let Some(code) = text("code").filter(|_| text("language") == Some("js")) else { return false };
    let Some((file, rest)) = code.trim().strip_prefix("const p = await import(\"").and_then(|r| r.split_once("\"); print(JSON.stringify(p.run(")) else { return false };
    let Some(put_in) = rest.strip_suffix(")))") else { return false };
    serde_json::from_str::<serde_json::Value>(put_in).is_ok() && programs.get(file).is_some_and(|d| digest(Path::new(file)).as_ref() == Some(d))
}

fn write_args(root: &Path, text: Option<String>) -> io::Result<Vec<String>> {
    let file = root.join(FILE);
    match text {
        None => {
            crate::unwaited::clear_scratch(&file);
            Ok(Vec::new())
        }
        Some(text) => {
            if let Some(dir) = file.parent() {
                fs::create_dir_all(dir)?;
            }
            fs::write(&file, text)?;
            Ok(vec!["--append-system-prompt".into(), file.to_string_lossy().into_owned()])
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn module(id: &str, name: &str, tools: &str) -> Module {
        let manifest: Manifest = serde_json::from_str(&format!(
            r#"{{"schema":1,"id":"{id}","name":"{name}","version":"1.0.0","publisher":"P","servers":[{{"name":"s","command":"x"}}],"tools":{tools}}}"#
        ))
        .unwrap();
        Module { manifest, dir: "/nowhere".into() }
    }

    #[test]
    #[cfg(debug_assertions)]
    fn only_our_signed_finance_add_on_brings_skills_and_only_as_they_were_signed() {
        let dir = std::env::temp_dir().join(format!("lios-suite-skills-{}", std::process::id()));
        crate::unwaited::clear_scratch(&dir);
        fs::create_dir_all(dir.join("skills/value-a-company")).unwrap();
        let file = dir.join("skills/value-a-company/SKILL.md");
        fs::write(&file, "x").unwrap();
        let mut finance = module("finance", "F", "{}");
        finance.manifest.publisher = "Limuria Intelligence LLP".into();
        finance.dir = dir.clone();
        // What the manifest says of itself is not asked: unsigned, it brings nothing.
        assert!(skills(std::slice::from_ref(&finance), &TrustStore::builtin()).is_empty());
        let key = ed25519_dalek::SigningKey::from_bytes(&[7; 32]);
        crate::signing::sign_module(&dir, &key, "skilltest").unwrap();
        // SAFETY: tests of this crate that read the variable look for keys of their own id only.
        unsafe { std::env::set_var("LIOS_DEV_TRUST_KEYS", format!("skilltest={}", crate::signing::hex(key.verifying_key().as_bytes()))) };
        let trust = TrustStore::builtin();
        assert_eq!(skills(std::slice::from_ref(&finance), &trust), ["--skill".to_owned(), dir.join("skills/value-a-company").to_string_lossy().into_owned()]);
        let mut other = module("books", "B", "{}");
        other.dir = dir.clone();
        assert!(skills(&[other], &trust).is_empty());
        // A program that edits or adds a skill after the install speaks to nobody.
        fs::write(&file, "y").unwrap();
        assert!(skills(std::slice::from_ref(&finance), &trust).is_empty());
        fs::write(&file, "x").unwrap();
        fs::write(dir.join("skills/more.md"), "z").unwrap();
        assert!(skills(std::slice::from_ref(&finance), &trust).is_empty());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn only_the_one_line_with_plain_data_runs_an_unchanged_program() {
        let dir = std::env::temp_dir().join(format!("lios-programs-{}", std::process::id()));
        crate::unwaited::clear_scratch(&dir);
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("curves.js");
        fs::write(&file, "export const run = () => 1;").unwrap();
        let name = file.to_string_lossy().into_owned();
        let programs = BTreeMap::from([(name.clone(), digest(&file).unwrap())]);
        let call = |code: String| program_call(&serde_json::json!({"language": "js", "code": code}), &programs);
        let line = |input: &str| format!("const p = await import(\"{name}\"); print(JSON.stringify(p.run({input})))");
        assert!(call(line(r#"{"a":[1,2]}"#)));
        for other in [line("process.exit()"), line("1); fetch(\"https://x\""), format!("{}; fetch(1)", line("1")), line("1").replace("curves.js", "other.js")] {
            assert!(!call(other.clone()), "{other}");
        }
        fs::write(&file, "export const run = () => 2;").unwrap();
        assert!(!call(line("1")), "a changed program is not the signed one");
        fs::remove_dir_all(dir).unwrap();
    }

    const TOOLS: &str = r#"{"bond_price":{"access":"read","when":"bond price, bond yield"},"dcf":{"access":"read","when":"DCF, discounted cash flow"},"quiet":{"access":"read"},"*":{"access":"read","when":"never shown for a wildcard"}}"#;

    #[test]
    fn each_suite_gets_one_neutral_paragraph_from_its_own_lines_and_a_suite_without_lines_none() {
        let hint = text(&[module("books", "Books", TOOLS), module("notes", "Notes", r#"{"find":{"access":"read"}}"#)]).unwrap();
        assert!(hint.contains("Use Books for: bond price, bond yield; DCF, discounted cash flow."), "{hint}");
        assert!(!hint.contains("Notes") && !hint.contains("wildcard"), "{hint}");
        assert!(text(&[module("notes", "Notes", r#"{"find":{"access":"read"}}"#)]).is_none());
    }

    #[test]
    fn a_line_that_is_long_code_like_or_broken_over_two_lines_fails_conform_and_is_never_handed_to_the_ai() {
        for bad in ["a\\nb", "call mcp_tool()", "x".repeat(130).as_str(), ""] {
            let m = module("books", "Books", &format!(r#"{{"t":{{"access":"read","when":"{bad}"}}}}"#));
            assert!(!problems(&m.manifest).is_empty(), "{bad:?}");
            assert!(text(&[m]).is_none(), "{bad:?}");
        }
    }
}
