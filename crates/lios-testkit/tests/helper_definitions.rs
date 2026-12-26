//! A helper the person wrote on the page (`lios_engine::helper_definitions`), on the real engine with a scripted model: the AI is told of it, it can be started
//! by its name, it works by its own words, and one that only looks is given nothing to change things with.

mod common;

use std::time::{Duration, Instant};

use common::{approve, world};
use lios_engine::helper_definitions::{HelperWords, Reach, helper_definitions, helper_file, save_helper};

fn typed(name: &str, description: &str, words: &str, reach: Reach) -> HelperWords {
    HelperWords { name: name.into(), description: description.into(), words: words.into(), reach }
}

#[test]
fn a_helper_definition_is_written_and_the_engine_knows_it() {
    let Some(w) = world("definitions", true, |profile, _, _| {
        let first = save_helper(profile, None, &typed("letter-reader", "FIRST-PURPOSE", "x", Reach::All)).unwrap();
        // Changed once more before the chat: the engine has to take the file as it is now.
        save_helper(profile, Some((&first.file, &first.mark)), &typed("letter-reader", "Reads \"letters\": LETTER-PURPOSE", "LETTER-WORDS: be short.", Reach::Looks)).unwrap();
        save_helper(profile, None, &typed("letter-writer", "WRITER-PURPOSE", "WRITER-WORDS", Reach::All)).unwrap();
        let gone = save_helper(profile, None, &typed("gone", "GONE-PURPOSE", "GONE-WORDS", Reach::All)).unwrap();
        std::fs::remove_file(helper_file(profile, &gone.file, &gone.mark).unwrap()).unwrap();
        assert_eq!(helper_definitions(profile).unwrap().len(), 2);
    }) else { return };

    w.run("Please STARTHELPER:letter-reader|one|do the work;;letter-writer|two|do the work", approve);
    let posts = || w.provider.requests().into_iter().filter(|r| r.method == "POST").collect::<Vec<_>>();
    // The first that offers tools: the request for a name of the chat may come before it.
    let told = posts().into_iter().find(|r| r.body["tools"].as_array().is_some_and(|t| !t.is_empty())).unwrap().body.to_string();
    assert!(told.contains("letter-reader") && told.contains("LETTER-PURPOSE") && told.contains("letter-writer") && told.contains("WRITER-PURPOSE"), "the AI is not told of them");
    assert!(!told.contains("FIRST-PURPOSE") && !told.contains("GONE-PURPOSE") && !told.contains("LETTER-WORDS"), "an old text, or the helper's own words, reach the AI of the chat");

    let of = |words: &str| {
        let until = Instant::now() + Duration::from_secs(40);
        loop {
            if let Some(r) = posts().into_iter().find(|r| r.body.to_string().contains(words)) {
                return r.body["tools"].as_array().unwrap().iter().filter_map(|t| t["function"]["name"].as_str().map(str::to_owned)).collect::<Vec<_>>();
            }
            assert!(Instant::now() < until, "no helper was given {words}");
            std::thread::sleep(Duration::from_millis(200));
        }
    };
    let (reader, writer) = (of("LETTER-WORDS"), of("WRITER-WORDS"));
    assert!(reader.iter().any(|t| t == "read"), "{reader:?}");
    for tool in ["write", "edit", "bash", "eval", "ast_edit", "task"] {
        assert!(!reader.iter().any(|t| t == tool), "one that only looks was given {tool}: {reader:?}");
    }
    assert!(writer.iter().any(|t| t == "write") || writer.iter().any(|t| t == "edit"), "{writer:?}");
    w.finish();
}
