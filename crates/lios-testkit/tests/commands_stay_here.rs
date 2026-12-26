//! A typed `/command` never becomes a message to the model, on the REAL pinned engine: some carry a key or a link, and all of them would be paid for.

mod common;

use std::time::Duration;

use common::*;

fn asked(w: &World) -> Vec<String> {
    w.provider.requests().into_iter().filter(|r| r.method == "POST").map(|r| r.body.to_string()).collect()
}

#[test]
fn a_command_with_a_key_or_a_link_is_refused_on_every_route_and_the_model_hears_nothing() {
    let Some(w) = world("commands-stay", false, |_, _, _| {}) else { return };
    w.run("hello", approve);
    while w.events.recv_timeout(Duration::from_secs(1)).is_ok() {}
    let before = asked(&w).len();
    let handle = w.process.handle();
    for line in ["/secrets add MAIL plantedvalue", "/login https://x.example/cb?code=plantedvalue", "/join plantedvalue", "/providers", "/fork now"] {
        assert!(handle.prompt(line, Duration::from_secs(20)).is_err(), "{line} was sent");
        assert!(handle.steer(line, &[]).is_err() && handle.follow_up(line, &[]).is_err() && handle.instead(line).is_err(), "{line} went into the turn");
    }
    // A command the engine runs itself, given to a running turn, would be words as well.
    assert!(handle.steer("/fast on", &[]).is_err());
    std::thread::sleep(Duration::from_secs(1));
    assert_eq!(asked(&w).len(), before, "the model was asked");
    // What is no command goes on as before.
    w.run("/etc/hosts is a file, what is it for?", approve);
    assert!(asked(&w).last().unwrap().contains("/etc/hosts is a file"));
    assert!(!asked(&w).iter().any(|body| body.contains("plantedvalue")));
    w.finish();
}

/// The host's list says of every command whether the engine runs it without a terminal; the engine is asked.
#[test]
fn the_list_of_commands_is_the_engines_own() {
    let list: Vec<serde_json::Value> = serde_json::from_str(include_str!("../../../engineering/engine-registry.json")).unwrap();
    let Some(w) = world("commands-list", false, |_, _, _| {}) else { return };
    let offered = w.process.handle().available_commands().unwrap();
    let runs = |name: &str| list.iter().find(|k| k["name"] == name).map(|k| k["runs"] == true);
    for command in offered.iter().filter(|c| c.source.as_deref() == Some("builtin")) {
        assert_eq!(runs(&command.name), Some(true), "{}", command.name);
        let known = list.iter().find(|k| k["name"] == command.name.as_str()).unwrap();
        for alias in &command.aliases {
            assert!(known["aliases"].as_array().unwrap().iter().any(|a| a == alias.trim_end_matches(':')) || alias.trim_end_matches(':') == command.name, "{alias}");
        }
    }
    for k in list.iter().filter(|k| k["runs"] == true) {
        assert!(offered.iter().any(|c| c.name == k["name"]), "{} is said to run here, and the engine does not offer it", k["name"]);
    }
    w.finish();
}
