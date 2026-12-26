//! The hidden browser as a person gets it: the card, the fetch from Google, the check, the unpacking, and the REAL pinned engine opening a page with it
//! (a scripted model, never a real one). It takes about 200 MB over the network and 450 MB of disk for its run, so it is started by name:
//! `cargo test -p lios-testkit --test browser_real -- --ignored --nocapture`

mod common;

use std::time::Duration;

use common::*;
use lios_engine::{Dialog, DialogAnswer, UiEvent};

#[test]
#[ignore = "fetches the real browser from Google"]
fn the_fetched_and_checked_browser_is_the_one_the_pinned_engine_opens_a_page_with() {
    assert!(std::env::var_os("PUPPETEER_EXECUTABLE_PATH").is_none(), "a browser named from outside would be used instead of ours");
    let Some(w) = world("browser-real", false, |profile, _, _| {
        std::fs::write(profile.root().join("config/agent/config.yml"), "browser:\n  webkit: false\n  headless: true\n").unwrap();
    }) else {
        return;
    };
    let (.., program) = lios_engine::video_tool::browser(&w.root).expect("a pinned build for this computer");
    assert!(!program.exists(), "nothing is there before the yes");
    let address = w.provider.base_url().replace("/v1", "/page");
    let code = format!("const tab = await browser.open({{ name: \"p\", url: \"{address}\" }}); print(\"AGENT=\" + await tab.evaluate(() => navigator.userAgent));");
    let handle = w.process.handle();
    let prompt = format!("Please TOOLCALL:call:eval {}", serde_json::json!({ "language": "js", "title": "Look at the page", "timeout": 120, "code": code }));
    handle.send_with_its_key(&prompt);
    let worker = std::thread::spawn({
        let (handle, prompt) = (handle.clone(), prompt.clone());
        move || handle.prompt(&prompt, Duration::from_secs(600))
    });
    let mut asked = Vec::new();
    loop {
        match w.events.recv_timeout(Duration::from_secs(300)).expect("the turn stalled") {
            UiEvent::Dialog { id, dialog } => {
                asked.push(format!("{dialog:?}"));
                // A card of ours is answered with its yes, which stands first; the engine's own with its Approve.
                let answer = match &dialog {
                    Dialog::Select { options, .. } => DialogAnswer::Value { value: options[0].clone() },
                    Dialog::Confirm { .. } => DialogAnswer::Confirm { confirmed: true },
                    other => approve(other),
                };
                handle.answer_dialog(&id, answer).unwrap();
            }
            UiEvent::PromptResult { .. } => break,
            _ => {}
        }
    }
    worker.join().unwrap().unwrap();
    let said = w.provider.requests().last().unwrap().body.to_string();
    let seen = said.find("AGENT=Mozilla").map(|at| said[at..].chars().take(160).collect::<String>());
    // What the step itself answered, for a failure to be read.
    let results: Vec<String> = serde_json::from_str::<serde_json::Value>(&said).ok().and_then(|body| body["messages"].as_array().map(|all| all.iter().filter(|m| m["role"] == "tool").map(|m| m["content"].to_string().chars().take(1500).collect()).collect())).unwrap_or_default();
    println!("cards: {}\nthe page was opened by: {seen:?}", asked.len());
    assert!(asked.iter().any(|a| a.contains("Get the hidden browser?")), "the card came: {asked:?}");
    assert!(program.is_file(), "the fetched program is at {}", program.display());
    assert!(seen.is_some_and(|agent| agent.contains("Chrome/157.")), "the pinned engine opened a page with it: {results:?}");
    w.finish();
}
