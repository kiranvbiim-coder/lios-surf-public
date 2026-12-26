//! "Export as a web page": a saved chat as one self-contained HTML file the person can keep or send. It is written here from the chat file,
//! every piece of text masked first (secrets, the engine's name, paths shown as the window shows them). The engine's own `export_html` is not
//! used: its page embeds the whole chat unmasked (with the engine's name and instructions) and loads its viewer from a third party's web
//! address, so it would neither stay private nor open offline.

use std::{
    fs::File,
    io::{BufRead, BufReader},
    path::Path,
};

use serde_json::Value;

use crate::{display_path::MaskContext, mask_stream::mask_text, mask_value::{mask_json, mask_tool_text}, sessions::without_reminders};

/// Why a typed command must not reach the engine: `/export` writes the whole chat unmasked into the person's folder, `/share` sends it unmasked to
/// a server; `/dump` writes the model's whole request, or a zip of the chat, unmasked into the temp folder; `/stats` and `/trace` start the engine's own web server on port 3847 (`--host` can open it to the network) and a page titled with
/// its name, over every chat on this computer (pin `slash-commands/helpers/stats-dashboard.ts`, `stats/build.ts`). The window does its own export; whatever route such a message takes (sent, queued, steered), the host stops it here.
/// The name ends at the first space or `:`, as the engine reads it (pin `utils/src/slash-command.ts`).
pub(crate) fn refuse_engine_pages(message: &str) -> Result<(), crate::EngineError> {
    let Some(name) = crate::typed_command::name(message) else { return Ok(()) };
    let words = if name.eq_ignore_ascii_case("export") {
        "Nothing was exported this way. Use Export as a web page in the chat's menu."
    } else if name.eq_ignore_ascii_case("share") {
        "This chat was not shared: a share link would send all of it, with nothing hidden, to another company's server. Use Export as a web page in the chat's menu and send that page yourself."
    } else if name.eq_ignore_ascii_case("dump") {
        "Nothing was written. Use Export as a web page in the chat's menu: it hides passwords and keys."
    } else if name.eq_ignore_ascii_case("stats") || name.eq_ignore_ascii_case("trace") {
        "The statistics web page is not available here. Type /session to see this chat's figures."
    } else {
        return Ok(());
    };
    Err(crate::EngineError::Refused(words.to_owned()))
}

const RESULT_CHARS: usize = 8_000;
const ARGS_CHARS: usize = 2_000;

fn esc(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

fn cut(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_owned();
    }
    format!("{}\n… ({} more characters not shown)", text.chars().take(max).collect::<String>(), text.chars().count() - max)
}

fn texts(content: Option<&Value>) -> String {
    match content {
        Some(Value::String(t)) => t.clone(),
        Some(Value::Array(parts)) => parts.iter().filter(|p| p.get("type").and_then(Value::as_str) == Some("text")).filter_map(|p| p.get("text").and_then(Value::as_str)).collect::<Vec<_>>().join("\n"),
        _ => String::new(),
    }
}

/// The chat in `file` as an HTML page titled `title`.
pub fn html_transcript(file: &Path, title: &str, ctx: &MaskContext) -> std::io::Result<String> {
    let m = |t: &str| esc(&mask_text(t, ctx));
    let mut body = String::new();
    for line in BufReader::new(File::open(file)?).lines() {
        let Ok(entry) = serde_json::from_str::<Value>(&line?) else { continue };
        if entry.get("type").and_then(Value::as_str) != Some("message") {
            continue;
        }
        let Some(message) = entry.get("message") else { continue };
        match message.get("role").and_then(Value::as_str) {
            Some("user") => {
                let said = without_reminders(&texts(message.get("content")));
                if !said.is_empty() {
                    body.push_str(&format!("<section class=\"msg user\"><h2>You</h2><p>{}</p></section>\n", m(&said).replace('\n', "<br>")));
                }
            }
            Some("assistant") => {
                let mut html = String::new();
                for part in message.get("content").and_then(Value::as_array).into_iter().flatten() {
                    match part.get("type").and_then(Value::as_str) {
                        Some("text") => html.push_str(&format!("<p>{}</p>", m(part.get("text").and_then(Value::as_str).unwrap_or_default()).replace('\n', "<br>"))),
                        Some("thinking") => {
                            let t = part.get("thinking").and_then(Value::as_str).unwrap_or_default();
                            if !t.trim().is_empty() {
                                html.push_str(&format!("<details><summary>Reasoning</summary><p>{}</p></details>", m(t).replace('\n', "<br>")));
                            }
                        }
                        Some("toolCall") => {
                            let name = part.get("name").and_then(Value::as_str).unwrap_or_default();
                            let args = part.get("arguments").map(|a| serde_json::to_string_pretty(&mask_json(a, ctx)).unwrap_or_default()).unwrap_or_default();
                            html.push_str(&format!("<div class=\"step\"><b>{}</b><pre>{}</pre></div>", m(name), esc(&cut(&args, ARGS_CHARS))));
                        }
                        _ => {}
                    }
                }
                if !html.is_empty() {
                    body.push_str(&format!("<section class=\"msg assistant\"><h2>Assistant</h2>{html}</section>\n"));
                }
            }
            Some("toolResult") => {
                let name = message.get("toolName").and_then(Value::as_str).unwrap_or("step");
                let out = mask_tool_text(&texts(message.get("content")), ctx);
                body.push_str(&format!("<section class=\"msg result\"><h2>Result of {}</h2><pre>{}</pre></section>\n", m(name), esc(&cut(&out, RESULT_CHARS))));
            }
            _ => {}
        }
    }
    Ok(format!(
        "<!DOCTYPE html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>{t}</title>\n<style>body{{font:16px/1.5 -apple-system,system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#1a1a1a}}h1{{font-size:1.4rem}}h2{{font-size:.8rem;text-transform:uppercase;letter-spacing:.05em;color:#666;margin:1.4rem 0 .2rem}}.msg.user p{{background:#eef2fb;padding:.6rem .8rem;border-radius:.6rem}}pre{{background:#f5f5f5;padding:.6rem;border-radius:.4rem;overflow:auto;white-space:pre-wrap}}.step{{margin:.4rem 0}}details{{color:#555}}@media(prefers-color-scheme:dark){{body{{background:#171717;color:#e8e8e8}}pre{{background:#232323}}.msg.user p{{background:#1f2a40}}h2{{color:#999}}}}</style></head>\n<body><h1>{t}</h1>\n{body}</body></html>\n",
        t = m(title)
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_chat_becomes_one_page_with_secrets_the_engines_name_and_markup_dealt_with() {
        let dir = std::env::temp_dir().join(format!("lios-html-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("c.jsonl");
        let lines = [
            r#"{"type":"title","v":1,"title":"","pad":""}"#.to_owned(),
            r#"{"type":"session","id":"a","cwd":"/work/project"}"#.to_owned(),
            serde_json::json!({"type":"message","message":{"role":"user","content":[{"type":"text","text":"<system-reminder>Today</system-reminder>Read /Users/zed_user/Documents/plan.txt <script>alert(1)</script>"}]}}).to_string(),
            serde_json::json!({"type":"message","message":{"role":"assistant","content":[{"type":"thinking","thinking":"use key sk-proj-abcdefghijklmnopqrstuvwxyz012345"},{"type":"toolCall","name":"read","arguments":{"path":"/work/project/a.txt"}},{"type":"text","text":"Done by omp & friends"}]}}).to_string(),
            serde_json::json!({"type":"message","message":{"role":"toolResult","toolName":"read","content":[{"type":"text","text":"word ".repeat(1800)}]}}).to_string(),
            "not json".to_owned(),
        ];
        std::fs::write(&file, lines.join("\n")).unwrap();
        let ctx = MaskContext::with_home(Path::new("/work/project"), Some("/Users/zed_user"));
        let html = html_transcript(&file, "Plan <b>review</b>", &ctx).unwrap();
        assert!(html.contains("<title>Plan &lt;b&gt;review&lt;/b&gt;</title>"));
        assert!(html.contains("~/Documents/plan.txt") && !html.contains("/Users/zed_user"), "{html}");
        assert!(!html.contains("<script>alert") && html.contains("&lt;script&gt;alert(1)&lt;/script&gt;"));
        assert!(!html.contains("sk-proj-abcdef") && html.contains("Reasoning"));
        assert!(!html.contains("Today") && html.contains("a.txt") && html.contains("&amp; friends"));
        assert!(!html.to_lowercase().contains("omp"), "the engine's name is masked");
        assert!(html.contains("more characters not shown"));
        assert!(!html.contains("http://") && !html.contains("https://"), "nothing loads from the web");
    }

    #[test]
    fn a_secret_named_in_a_steps_arguments_or_result_is_not_in_the_page() {
        let dir = std::env::temp_dir().join(format!("lios-html-named-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("c.jsonl");
        let secret = serde_json::json!({"password": {"now": "plantedvalue"}, "env": [{"name": "API_KEY", "value": "plantedvalue"}], "argv": ["--token", "plantedvalue"], "cookie": "plantedvalue", "maxTokens": 4096});
        let lines = [
            serde_json::json!({"type":"message","message":{"role":"assistant","content":[{"type":"toolCall","name":"mcp__a_b","arguments":secret}]}}).to_string(),
            serde_json::json!({"type":"message","message":{"role":"toolResult","toolName":"mcp__a_b","content":[{"type":"text","text":secret.to_string()}]}}).to_string(),
        ];
        std::fs::write(&file, lines.join("\n")).unwrap();
        let html = html_transcript(&file, "t", &MaskContext::with_home(Path::new("/work/project"), None)).unwrap();
        assert!(!html.contains("plantedvalue"), "{html}");
        assert_eq!(html.matches("4096").count(), 2, "{html}");
        let _ = std::fs::remove_dir_all(dir);
    }
}
