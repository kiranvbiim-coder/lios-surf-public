//! A picture the AI made is kept in the chat's folder. The engine's picture tool saves into the computer's temporary folder, where the person
//! never finds it; the host copies each file the tool's result names. Nothing that stands there is written over.

use std::{
    fs::OpenOptions,
    io::{self, Write as _},
    path::Path,
};

use serde_json::Value;

/// The engine's picture tool (pin `tools/image-gen.ts`: `details.imagePaths`).
pub(crate) const TOOL: &str = "generate_image";

/// Whether a ChatGPT sign-in can make pictures, by its plan: one on the Free plan has no way to (26 December 2026), a paid one should, an unknown one is
/// tried. Who else can is not listed here: the engine says it itself (`accounts::picture_providers`), for sign-ins and keys alike.
pub fn chatgpt(plan: Option<&str>) -> &'static str {
    match plan.map(str::to_ascii_lowercase).as_deref() {
        Some("free") => "no",
        Some(_) => "should",
        None => "unknown",
    }
}

const CHATGPT: &str = "openai-codex";

/// Said to the person and to the AI. The first words are what the window knows it by.
pub const NONE_CAN: &str = "pictures: Your ChatGPT plan (Free) can't make pictures here, and no other account or key of yours can. These can: an OpenAI API key, a Google Gemini key, an OpenRouter key, an xAI key or sign-in, a Google Antigravity sign-in, or a paid ChatGPT plan. I can draw it as a simple SVG file instead. Trying again later changes nothing.";

/// Before the tool runs. `who`: the providers the engine can make pictures with (`None`: not known); `plans`: the plan of each ChatGPT account. `Err` with
/// the words only where ChatGPT is all there is and every account of it is Free; `Ok` with a line to say where another one takes its place. Not knowing
/// never stops the step, and an empty list goes on too: the engine says then what is missing.
pub fn decide(who: Option<&[String]>, plans: &[Option<&str>]) -> Result<Option<String>, &'static str> {
    let all_free = !plans.is_empty() && plans.iter().all(|plan| chatgpt(*plan) == "no");
    let Some(who) = who.filter(|who| all_free && who.iter().any(|w| w == CHATGPT)) else { return Ok(None) };
    match who.iter().find(|w| *w != CHATGPT) {
        Some(other) => Ok(Some(format!("pictures: Your ChatGPT plan (Free) can't make pictures here, so your {} account is used; it counts there.", company(other)))),
        None => Err(NONE_CAN),
    }
}

fn company(provider: &str) -> &str {
    match provider {
        "openai" => "OpenAI",
        "google" => "Google Gemini",
        "openrouter" => "OpenRouter",
        "xai" | "xai-oauth" => "xAI",
        "google-antigravity" => "Google Antigravity",
        "deepinfra" => "DeepInfra",
        other => other,
    }
}

/// Copies the made pictures into `folder` under their own names. Answers how many could not be kept.
pub(crate) fn keep(result: &Value, folder: &Path) -> usize {
    let Some(made) = result["details"]["imagePaths"].as_array() else { return 0 };
    made.iter().filter_map(Value::as_str).filter(|from| copy(Path::new(from), folder).is_err()).count()
}

/// Under its own name, or under "name (2).png" and so on where another picture stands there already.
fn copy(from: &Path, folder: &Path) -> io::Result<()> {
    let picture = std::fs::read(from)?;
    let name = from.file_stem().ok_or(io::ErrorKind::InvalidInput)?.to_string_lossy();
    let ending = from.extension().map_or_else(String::new, |e| format!(".{}", e.to_string_lossy()));
    for n in 1..100 {
        let to = folder.join(if n == 1 { format!("{name}{ending}") } else { format!("{name} ({n}){ending}") });
        match OpenOptions::new().write(true).create_new(true).open(&to) {
            Ok(mut target) => {
                return target.write_all(&picture).inspect_err(|_| {
                    // Half a picture is worse than none.
                    crate::unwaited::or_log("take back a half copied picture", std::fs::remove_file(&to));
                });
            }
            // This very picture is there already: the AI saved it in the folder itself, or it was copied before.
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists && std::fs::read(&to).is_ok_and(|there| there == picture) => return Ok(()),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e),
        }
    }
    Err(io::ErrorKind::AlreadyExists.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_free_chatgpt_with_nothing_else_is_stopped_and_not_knowing_never_stops() {
        let who = |names: &[&str]| names.iter().map(|n| (*n).to_owned()).collect::<Vec<_>>();
        let free = [Some("free"), Some("Free")];
        assert_eq!(decide(Some(&who(&["openai-codex"])), &free), Err(NONE_CAN));
        assert!(decide(Some(&who(&["openai-codex", "google"])), &free).unwrap().unwrap().contains("Google Gemini"));
        for (list, plans) in [(Some(who(&["openai-codex"])), vec![Some("free"), Some("team")]), (Some(who(&["openai-codex"])), vec![None]), (Some(who(&["openai-codex"])), vec![]),
            (Some(who(&["google"])), vec![]), (Some(who(&[])), vec![Some("free")]), (None, vec![Some("free")])] {
            assert_eq!(decide(list.as_deref(), &plans), Ok(None), "{list:?} {plans:?}");
        }
        assert!(NONE_CAN.starts_with("pictures: ") && !NONE_CAN.contains("try again"));
    }
}
