//! The person's own tool servers, written by the host's `mcp_servers` functions, on the REAL pinned engine: an added server's tools are offered
//! to the model, a switched-off one is not, a removed one is gone, and a server added while the chat runs is picked up by `/mcp reload`.

mod common;

use std::time::Duration;

use common::*;
use lios_engine::mcp_servers::{self as mcp};

const FAKE: &str = env!("CARGO_BIN_EXE_fake-mcp");

/// Asks until the model is offered a tool of this server (servers start in the background) or about 40 s pass.
fn offered(w: &World, server: &str) -> bool {
    for _ in 0..20 {
        w.run("hello", |d| panic!("{d:?}"));
        if w.offered_tools().iter().any(|t| t.starts_with(&format!("mcp__{server}_"))) {
            return true;
        }
        std::thread::sleep(Duration::from_secs(2));
    }
    false
}

#[test]
fn a_server_added_by_the_host_is_offered_a_switched_off_one_is_not_and_reload_picks_up_a_new_one() {
    let Some(w) = world("own-servers", false, |profile, _project, _| {
        let user = mcp::user_file(profile.root());
        mcp::add_program(&user, "mine", FAKE, &["ok".into()]).unwrap();
        mcp::add_program(&user, "paused", FAKE, &["ok".into()]).unwrap();
        mcp::set_enabled(&user, "paused", false).unwrap();
    }) else { return };
    assert!(offered(&w, "mine"), "an added server is offered: {:?}", w.offered_tools());
    assert!(!w.offered_tools().iter().any(|t| t.starts_with("mcp__paused_")), "a switched-off server is not offered: {:?}", w.offered_tools());
    // Added while the chat is running: the engine's own list shows it (and the switched-off one as disabled) after its own reload. Measured on 19.8.2:
    // a reload does not add a new server's tools to the chat that is already running, they arrive with the next chat.
    let user = mcp::user_file(w.profile.root());
    mcp::add_program(&user, "later", FAKE, &["ok".into()]).unwrap();
    let handle = w.process.handle();
    let _ = handle.prompt("/mcp reload", Duration::from_secs(30));
    std::thread::sleep(Duration::from_secs(3));
    let _ = handle.prompt("/mcp list", Duration::from_secs(30));
    std::thread::sleep(Duration::from_secs(2));
    let mut said = String::new();
    while let Some(e) = w.events.try_recv() {
        if let lios_engine::UiEvent::CommandOutput { text, .. } = e {
            said.push_str(&text);
        }
    }
    assert!(said.contains("later | stdio | enabled"), "{said}");
    assert!(said.contains("paused | stdio | disabled"), "the engine reads the switched-off flag the host wrote: {said}");
    w.finish();
}

#[test]
fn a_project_scope_server_lives_in_the_engines_project_folder_and_nowhere_else() {
    let Some(w) = world("own-servers-project", false, |profile, project, _| {
        mcp::add_program(&mcp::project_file(project), "aomp", FAKE, &["ok".into()]).unwrap();
        for (dir, name) in [(".lios-surf", "blios"), ("", "croot")] {
            mcp::add_program(&project.join(dir).join("mcp.json"), name, FAKE, &["ok".into()]).unwrap();
        }
        common::trust_folder(profile, project);
    }) else { return };
    assert!(offered(&w, "aomp"), "{:?}", w.offered_tools());
    let tools = w.offered_tools();
    assert!(!tools.iter().any(|t| t.starts_with("mcp__blios_") || t.starts_with("mcp__croot_")), "only the engine's project folder is read: {tools:?}");
    w.finish();
}
