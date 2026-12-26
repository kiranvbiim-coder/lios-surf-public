//! The directory address and trust path the person (in Developer mode) can set, and the rule that a shipping build
//! never trusts a key from a path.
mod support;

use lios_registry::{Registry, RegistryError, RegistrySettings};
use lios_engine::signing::{TrustStore, hex};
use support::*;

fn trust_file(dir: &std::path::Path) -> std::path::PathBuf {
    let file = dir.join("trust.txt");
    std::fs::write(&file, format!("test-key={}\n", hex(&signing_key().verifying_key().to_bytes()))).unwrap();
    file
}

#[test]
fn settings_survive_a_restart_and_a_missing_or_broken_file_means_nothing_is_set() {
    let dir = temp("settings-save");
    let file = dir.join("registry-settings.json");
    assert_eq!(RegistrySettings::load(&file), RegistrySettings::default());
    RegistrySettings { url: "https://suites.example/".into(), trust_path: "/keys/trust.txt".into() }.save(&file).unwrap();
    let back = RegistrySettings::load(&file);
    assert_eq!((back.url.as_str(), back.trust_path.as_str()), ("https://suites.example/", "/keys/trust.txt"));
    std::fs::write(&file, b"{ not json").unwrap();
    assert_eq!(RegistrySettings::load(&file), RegistrySettings::default());
    assert!(files_in(&dir).iter().all(|n| !n.ends_with(".tmp")), "no half-written file is left behind");
}

#[test]
fn what_is_saved_wins_and_the_environment_only_fills_the_gaps() {
    let saved = RegistrySettings { url: "https://saved/".into(), trust_path: String::new() };
    let got = saved.resolved(Some("https://env/"), Some("/env/trust.txt"));
    assert_eq!((got.url.as_str(), got.trust_path.as_str()), ("https://saved/", "/env/trust.txt"));
    let none = RegistrySettings::default().resolved(None, None);
    assert_eq!(none, RegistrySettings::default());
    let blank = RegistrySettings { url: "  ".into(), trust_path: " ".into() }.resolved(Some(" https://env/ "), None);
    assert_eq!(blank.url, "https://env/");
}

#[test]
fn a_developer_build_trusts_the_keys_in_the_path_and_a_release_build_never_does() {
    let (server, dir) = (Server::start(), temp("settings-trust"));
    serve_index(&server, &index(1, vec![]));
    let settings = RegistrySettings { url: server.base(), trust_path: trust_file(&dir).to_string_lossy().into_owned() };
    let built_in = TrustStore::default(); // the shipped list is empty until the publisher's keys are added

    let developer = Registry::new(&settings.url, settings.trust(false, built_in.clone()), dir.join("c1")).with_clock(Box::new(|| NOW + 60));
    assert!(developer.fetch_index().is_ok(), "developer mode with a trust path accepts an index signed by that key");

    let shipping = Registry::new(&settings.url, settings.trust(true, built_in.clone()), dir.join("c2")).with_clock(Box::new(|| NOW + 60));
    assert_eq!(shipping.fetch_index().unwrap_err(), RegistryError::BadSignature, "a shipping build ignores the trust path");
}

#[test]
fn an_unreadable_trust_path_adds_no_keys_and_never_removes_the_built_in_ones() {
    let (server, dir) = (Server::start(), temp("settings-badpath"));
    serve_index(&server, &index(1, vec![]));
    let settings = RegistrySettings { url: server.base(), trust_path: dir.join("missing.txt").to_string_lossy().into_owned() };
    // The built-in list here holds the test key: it must still work in both kinds of build.
    for (n, release) in [false, true].into_iter().enumerate() {
        let r = Registry::new(&settings.url, settings.trust(release, trust()), dir.join(format!("c{n}"))).with_clock(Box::new(|| NOW + 60));
        assert!(r.fetch_index().is_ok());
    }
}
