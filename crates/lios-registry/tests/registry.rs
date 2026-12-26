//! The registry client against an in-process HTTP server: index handling, download, resume, cancel and every refusal.
mod support;

use std::sync::atomic::{AtomicBool, Ordering};

use lios_registry::{Progress, Registry, RegistryError, format_timestamp};
use support::*;

fn registry(server: &Server, cache: &std::path::Path) -> Registry {
    Registry::new(&server.base(), trust(), cache.to_owned()).with_clock(Box::new(|| NOW + 60))
}

fn no_cancel() -> AtomicBool {
    AtomicBool::new(false)
}

// ------------------------------------------------------------ the index

#[test]
fn the_index_is_fetched_verified_and_relative_urls_are_made_absolute() {
    let (server, cache) = (Server::start(), temp("index"));
    let body = pseudo_random(1000);
    serve_index(&server, &index(5, vec![entry("fin", "1.0.0", artifact_for("fin.zip", &body))]));
    let fetched = registry(&server, &cache).fetch_index().unwrap();
    assert_eq!(fetched.serial, 5);
    let art = fetched.suites[0].artifact_for_this_computer().unwrap();
    assert_eq!(art.url, format!("{}fin.zip", server.base()));
    assert_eq!(art.sha256, sha256_hex(&body));
}

#[test]
fn a_badly_signed_index_is_refused_and_remembers_nothing() {
    let (server, cache) = (Server::start(), temp("badsig"));
    let doc = index(5, vec![]);
    let mut bytes = String::from_utf8(lios_registry::publish::sign_index(&doc, &signing_key())).unwrap();
    bytes = bytes.replace("\"serial\": 5", "\"serial\": 6");
    server.set("/index.json", Route::bytes(bytes.into_bytes()));
    let r = registry(&server, &cache);
    assert_eq!(r.fetch_index().unwrap_err(), RegistryError::BadSignature);
    assert_eq!(RegistryError::BadSignature.to_string(), "This Suite list isn't from Limuria, so it was not used.");
    // A good index with a lower serial than the refused forgery still works: the forgery was not remembered.
    serve_index(&server, &index(1, vec![]));
    assert!(r.fetch_index().is_ok());
}

#[test]
fn an_older_serial_is_refused_the_same_one_is_fine_and_memory_survives_a_restart() {
    let (server, cache) = (Server::start(), temp("serial"));
    serve_index(&server, &index(10, vec![]));
    assert!(registry(&server, &cache).fetch_index().is_ok());
    assert!(registry(&server, &cache).fetch_index().is_ok(), "the same serial again is fine");
    serve_index(&server, &index(9, vec![]));
    // A brand new Registry on the same cache folder (the app was restarted) still knows.
    assert_eq!(registry(&server, &cache).fetch_index().unwrap_err(), RegistryError::Older);
    serve_index(&server, &index(11, vec![]));
    assert!(registry(&server, &cache).fetch_index().is_ok());
}

#[test]
fn an_expired_index_is_refused() {
    let (server, cache) = (Server::start(), temp("expired"));
    serve_index(&server, &index(1, vec![]));
    let late = Registry::new(&server.base(), trust(), cache.clone()).with_clock(Box::new(|| NOW + 31 * 86_400));
    assert_eq!(late.fetch_index().unwrap_err(), RegistryError::Expired);
    let just_in_time = Registry::new(&server.base(), trust(), cache).with_clock(Box::new(|| NOW + 29 * 86_400));
    assert!(just_in_time.fetch_index().is_ok());
    assert!(format_timestamp(NOW).ends_with('Z'));
}

#[test]
fn a_suite_version_may_not_go_down_unless_the_caller_says_so() {
    let (server, cache) = (Server::start(), temp("downgrade"));
    let art = artifact_for("fin.zip", b"x");
    serve_index(&server, &index(1, vec![entry("fin", "2.0.0", art.clone())]));
    let r = registry(&server, &cache);
    r.fetch_index().unwrap();
    serve_index(&server, &index(2, vec![entry("fin", "1.5.0", art)]));
    assert_eq!(r.fetch_index().unwrap_err(), RegistryError::Downgrade);
    let allowed = r.fetch_index_allow_downgrade().unwrap();
    assert_eq!(allowed.suites[0].version, "1.5.0");
    assert!(r.fetch_index().is_ok(), "once the older version was deliberately accepted it is the new floor");

    let e = &allowed.suites[0];
    assert_eq!(r.check_version(e, Some("1.6.0"), false), Err(RegistryError::Downgrade));
    assert!(r.check_version(e, Some("1.6.0"), true).is_ok());
    assert!(r.check_version(e, Some("1.5.0"), false).is_ok());
    assert!(r.check_version(e, Some("1.4.9"), false).is_ok());
    assert!(r.check_version(e, None, false).is_ok());
}

#[test]
fn nothing_set_up_or_nobody_home_gives_plain_sentences() {
    let cache = temp("offline");
    assert_eq!(Registry::new("", trust(), cache.clone()).fetch_index().unwrap_err().to_string(), "No Suite directory is set up yet.");
    // A port nothing listens on.
    let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let r = Registry::new(&format!("http://127.0.0.1:{port}/"), trust(), cache.clone());
    let error = r.fetch_index().unwrap_err();
    assert_eq!(error, RegistryError::Offline);
    assert_eq!(error.to_string(), "Couldn't reach the Suite directory. Check your internet connection and try again.");
    let art = lios_registry::Artifact { url: format!("http://127.0.0.1:{port}/a.zip"), bytes: 10, sha256: "0".repeat(64) };
    assert_eq!(r.download(&art, &mut |_| {}, &no_cancel()).unwrap_err(), RegistryError::Offline);
}

// ------------------------------------------------------------ download

#[test]
fn a_full_download_arrives_whole_with_progress_and_leaves_one_file() {
    let (server, cache) = (Server::start(), temp("full"));
    let body = pseudo_random(300_000);
    server.set("/fin.zip", Route::bytes(body.clone()));
    let art = lios_registry::Artifact { url: format!("{}fin.zip", server.base()), bytes: body.len() as u64, sha256: sha256_hex(&body) };
    let mut seen: Vec<Progress> = vec![];
    let path = registry(&server, &cache).download(&art, &mut |p| seen.push(p), &no_cancel()).unwrap();
    assert_eq!(std::fs::read(&path).unwrap(), body);
    assert_eq!(files_in(&cache), vec![format!("{}.zip", sha256_hex(&body))]);
    assert!(seen.windows(2).all(|w| w[0].done <= w[1].done));
    assert!(seen.iter().all(|p| p.total == body.len() as u64));
    assert_eq!(seen.last().unwrap().done, body.len() as u64);
    // Asking again does not download again.
    let before = server.requests_for("/fin.zip").len();
    registry(&server, &cache).download(&art, &mut |_| {}, &no_cancel()).unwrap();
    assert_eq!(server.requests_for("/fin.zip").len(), before);
}

#[test]
fn a_cut_connection_resumes_with_range_and_ends_with_the_same_bytes() {
    let (server, cache) = (Server::start(), temp("resume"));
    let body = pseudo_random(400_000);
    server.set("/fin.zip", Route::bytes(body.clone()).cut_once_after(150_000));
    let art = lios_registry::Artifact { url: format!("{}fin.zip", server.base()), bytes: body.len() as u64, sha256: sha256_hex(&body) };
    let r = registry(&server, &cache);
    assert_eq!(r.download(&art, &mut |_| {}, &no_cancel()).unwrap_err(), RegistryError::Offline);
    let part = cache.join(format!("{}.part", art.sha256));
    let kept = std::fs::metadata(&part).unwrap().len();
    assert!(kept > 0 && kept < body.len() as u64, "the partial file is kept for resuming ({kept} bytes)");

    let mut first_seen = None;
    let path = r.download(&art, &mut |p| { first_seen.get_or_insert(p.done); }, &no_cancel()).unwrap();
    assert_eq!(sha256_hex(&std::fs::read(path).unwrap()), art.sha256);
    let asked = server.requests_for("/fin.zip");
    assert_eq!(asked.last().unwrap().range.as_deref(), Some(format!("bytes={kept}-").as_str()));
    assert!(first_seen.unwrap() >= kept, "progress continues from where it stopped, not from zero");
    assert!(!part.exists());
}

#[test]
fn a_server_that_ignores_range_still_gives_a_correct_file() {
    let (server, cache) = (Server::start(), temp("norange"));
    let body = pseudo_random(200_000);
    let mut route = Route::bytes(body.clone()).cut_once_after(50_000);
    route.honour_range = false;
    server.set("/fin.zip", route);
    let art = lios_registry::Artifact { url: format!("{}fin.zip", server.base()), bytes: body.len() as u64, sha256: sha256_hex(&body) };
    let r = registry(&server, &cache);
    assert!(r.download(&art, &mut |_| {}, &no_cancel()).is_err());
    let path = r.download(&art, &mut |_| {}, &no_cancel()).unwrap();
    assert_eq!(std::fs::read(path).unwrap(), body);
}

#[test]
fn cancel_stops_at_once_and_leaves_no_file_behind() {
    let (server, cache) = (Server::start(), temp("cancel"));
    let body = pseudo_random(500_000);
    server.set("/fin.zip", Route::bytes(body.clone()));
    let art = lios_registry::Artifact { url: format!("{}fin.zip", server.base()), bytes: body.len() as u64, sha256: sha256_hex(&body) };
    let cancel = AtomicBool::new(false);
    let mut calls_after_cancel = 0;
    let error = registry(&server, &cache)
        .download(&art, &mut |p| {
            if cancel.load(Ordering::SeqCst) {
                calls_after_cancel += 1;
            }
            if p.done > 100_000 {
                cancel.store(true, Ordering::SeqCst);
            }
        }, &cancel)
        .unwrap_err();
    assert_eq!(error, RegistryError::Cancelled);
    assert!(calls_after_cancel <= 1, "stops at the next chunk");
    assert_eq!(files_in(&cache), Vec::<String>::new(), "no final file and no .part");
}

#[test]
fn bytes_that_do_not_match_the_signed_hash_are_thrown_away() {
    let (server, cache) = (Server::start(), temp("badsha"));
    let body = pseudo_random(50_000);
    let mut wrong = body.clone();
    wrong[1234] ^= 1;
    server.set("/fin.zip", Route::bytes(wrong));
    let art = lios_registry::Artifact { url: format!("{}fin.zip", server.base()), bytes: body.len() as u64, sha256: sha256_hex(&body) };
    let error = registry(&server, &cache).download(&art, &mut |_| {}, &no_cancel()).unwrap_err();
    assert_eq!(error, RegistryError::Damaged);
    assert_eq!(error.to_string(), "The download was damaged, so it was thrown away. Try again.");
    assert_eq!(files_in(&cache), Vec::<String>::new());
}

#[test]
fn a_download_longer_than_the_index_said_is_stopped_and_discarded() {
    let (server, cache) = (Server::start(), temp("long"));
    let body = pseudo_random(60_000);
    server.set("/fin.zip", Route::bytes(body.clone()));
    let art = lios_registry::Artifact { url: format!("{}fin.zip", server.base()), bytes: 30_000, sha256: sha256_hex(&body[..30_000]) };
    assert_eq!(registry(&server, &cache).download(&art, &mut |_| {}, &no_cancel()).unwrap_err(), RegistryError::Damaged);
    assert_eq!(files_in(&cache), Vec::<String>::new());
}

#[test]
fn too_little_disk_is_said_in_words_before_anything_is_fetched() {
    let (server, cache) = (Server::start(), temp("disk"));
    let body = pseudo_random(1000);
    server.set("/fin.zip", Route::bytes(body.clone()));
    let big = lios_registry::Artifact { url: format!("{}fin.zip", server.base()), bytes: 1_000_000_000, sha256: sha256_hex(&body) };
    let r = registry(&server, &cache).with_free_space(Box::new(|_| Some(2_500_000_000)));
    let error = r.download(&big, &mut |_| {}, &no_cancel()).unwrap_err();
    assert_eq!(error, RegistryError::LowDisk { need: 3_000_000_000, have: 2_500_000_000 });
    assert_eq!(error.to_string(), "This needs about 3.0 GB free and you have 2.5 GB.");
    assert!(server.requests_for("/fin.zip").is_empty(), "nothing was requested");
    assert_eq!(files_in(&cache), Vec::<String>::new());
    // Enough room: the check does not get in the way.
    let ok = registry(&server, &cache).with_free_space(Box::new(|_| Some(10_000_000_000)));
    let small = lios_registry::Artifact { url: big.url.clone(), bytes: 1000, sha256: sha256_hex(&body) };
    assert!(ok.download(&small, &mut |_| {}, &no_cancel()).is_ok());
}

#[test]
fn insecure_addresses_are_refused_unless_they_are_this_computer() {
    let cache = temp("insecure");
    let r = Registry::new("http://suites.example.com/", trust(), cache.clone());
    assert_eq!(r.fetch_index().unwrap_err(), RegistryError::Insecure);
    let art = lios_registry::Artifact { url: "http://suites.example.com/a.zip".into(), bytes: 1, sha256: "0".repeat(64) };
    assert_eq!(r.download(&art, &mut |_| {}, &no_cancel()).unwrap_err(), RegistryError::Insecure);
    let secure_base = Registry::new("https://suites.example.com/", trust(), cache);
    let downgrade = lios_registry::Artifact { url: "http://suites.example.com/a.zip".into(), bytes: 1, sha256: "0".repeat(64) };
    assert_eq!(secure_base.download(&downgrade, &mut |_| {}, &no_cancel()).unwrap_err(), RegistryError::Insecure);
}

#[test]
fn an_address_on_a_host_nobody_listed_is_refused() {
    let (server, cache) = (Server::start(), temp("wronghost"));
    let art = lios_registry::Artifact { url: format!("http://localhost:{}/a.zip", server.port), bytes: 1, sha256: "0".repeat(64) };
    assert_eq!(registry(&server, &cache).download(&art, &mut |_| {}, &no_cancel()).unwrap_err(), RegistryError::WrongHost);
    assert!(server.requests_for("/a.zip").is_empty());
}

#[test]
fn a_redirect_to_another_host_is_refused_but_one_the_index_or_caller_names_is_followed() {
    let (server, cache) = (Server::start(), temp("redirect"));
    let body = pseudo_random(20_000);
    server.set("/real.zip", Route::bytes(body.clone()));
    server.set("/fin.zip", Route::redirect_to(&format!("http://localhost:{}/real.zip", server.port)));
    let art = lios_registry::Artifact { url: format!("{}fin.zip", server.base()), bytes: body.len() as u64, sha256: sha256_hex(&body) };
    assert_eq!(registry(&server, &cache).download(&art, &mut |_| {}, &no_cancel()).unwrap_err(), RegistryError::WrongHost);
    assert!(server.requests_for("/real.zip").is_empty(), "the other host was never contacted");
    assert_eq!(files_in(&cache), Vec::<String>::new());
    // The same host is fine, and so is one the caller listed on purpose.
    server.set("/fin.zip", Route::redirect_to("/real.zip"));
    assert!(registry(&server, &cache).download(&art, &mut |_| {}, &no_cancel()).is_ok());
    let cache2 = temp("redirect2");
    server.set("/fin.zip", Route::redirect_to(&format!("http://localhost:{}/real.zip", server.port)));
    assert!(registry(&server, &cache2).with_allowed_hosts(vec!["localhost".into()]).download(&art, &mut |_| {}, &no_cancel()).is_ok());
}

#[test]
fn a_server_error_is_one_sentence_not_a_stack_trace() {
    let (server, cache) = (Server::start(), temp("500"));
    let mut broken = Route::bytes(vec![]);
    broken.status = 503;
    server.set("/index.json", broken);
    let error = registry(&server, &cache).fetch_index().unwrap_err();
    assert_eq!(error, RegistryError::Server);
    assert_eq!(error.to_string(), "The Suite directory had a problem. Try again in a little while.");
}

// ------------------------------------------------------------ what the index promised

fn manifest(json: &str) -> lios_engine::modules::Manifest {
    serde_json::from_str(json).unwrap()
}

const MODULE: &str = r#"{"schema":1,"id":"fin","name":"Fin","version":"1.0.0","publisher":"Limuria",
 "permissions":{"network":["data.sec.gov","api.example.com"],"files":"module-data"},
 "licence":{"kind":"licensed","product":"finance"},"servers":[{"name":"s","command":"./bin/tool"}]}"#;

fn promised() -> lios_registry::SuiteEntry {
    let mut e = entry("fin", "1.0.0", artifact_for("fin.zip", b"x"));
    e.reaches = lios_registry::Reaches { network: vec!["api.example.com".into(), "data.sec.gov".into()], files: "module-data".into() };
    e.licence = lios_registry::LicenceInfo { kind: "licensed".into(), product: Some("finance".into()) };
    e
}

#[test]
fn the_unpacked_module_must_say_what_the_signed_index_said() {
    let r = Registry::new("", trust(), temp("matches"));
    assert_eq!(r.matches_module(&promised(), &manifest(MODULE)), Ok(()), "network order does not matter");
    for (from, to) in [
        ("\"id\":\"fin\"", "\"id\":\"other\""),
        ("\"version\":\"1.0.0\"", "\"version\":\"1.0.1\""),
        ("\"data.sec.gov\",\"api.example.com\"", "\"data.sec.gov\""),
        ("\"data.sec.gov\",\"api.example.com\"", "\"data.sec.gov\",\"api.example.com\",\"evil.example.com\""),
        ("\"module-data\"", "\"project\""),
        ("\"kind\":\"licensed\",\"product\":\"finance\"", "\"kind\":\"free\""),
        ("\"product\":\"finance\"", "\"product\":\"other\""),
    ] {
        let text = MODULE.replace('\n', "").replace(" \"", "\"").replace(from, to);
        assert_ne!(text, MODULE, "fixture lost {from}");
        let error = r.matches_module(&promised(), &manifest(&text)).unwrap_err();
        assert!(matches!(error, RegistryError::Mismatch(_)), "{from}: {error:?}");
        assert!(error.to_string().ends_with("so it was not installed."), "{error}");
    }
}

#[test]
fn it_is_unusable_without_a_package_for_this_computer() {
    let mut e = promised();
    e.platforms.clear();
    assert_eq!(e.artifact_for_this_computer().unwrap_err(), RegistryError::NoPlatform);
    assert_eq!(RegistryError::NoPlatform.to_string(), "This Suite isn't available for this computer yet.");
}

// ------------------------------------------------------------ clean up

#[test]
fn clean_cache_removes_every_unfinished_or_unclaimed_file_and_keeps_its_memory() {
    let (server, cache) = (Server::start(), temp("clean"));
    serve_index(&server, &index(3, vec![]));
    let r = registry(&server, &cache);
    r.fetch_index().unwrap();
    for name in ["abc.part", "abc.zip", "abc.tmp"] {
        std::fs::write(cache.join(name), b"stray").unwrap();
    }
    r.clean_cache().unwrap();
    assert_eq!(files_in(&cache), vec!["state.json".to_owned()]);
    serve_index(&server, &index(2, vec![]));
    assert_eq!(r.fetch_index().unwrap_err(), RegistryError::Older, "the memory of the highest serial survived");
}

#[test]
fn a_download_killed_part_way_leaves_nothing_after_clean_cache_and_a_fresh_one_works() {
    let (server, cache) = (Server::start(), temp("crash"));
    let body = pseudo_random(6_000_000);
    let mut slow = Route::bytes(body.clone());
    slow.chunk_delay_ms = 15;
    server.set("/big.zip", slow);
    let sha = sha256_hex(&body);
    let exe = std::env::current_exe().unwrap();
    let child_exe = exe.parent().unwrap().parent().unwrap().join("examples").join("download_child");
    let mut child = std::process::Command::new(child_exe)
        .args([&server.base(), &cache.to_string_lossy().into_owned(), &format!("{}big.zip", server.base()), &body.len().to_string(), &sha])
        .spawn()
        .expect("the example download_child is built by cargo test");
    let part = cache.join(format!("{sha}.part"));
    let started = std::time::Instant::now();
    while std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0) < 200_000 {
        assert!(started.elapsed().as_secs() < 20, "the child never started downloading");
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    child.kill().unwrap(); // a crash: no chance to tidy up
    child.wait().unwrap();
    assert!(part.exists(), "the crash really left a partial file behind");

    let r = registry(&server, &cache);
    r.clean_cache().unwrap();
    assert_eq!(files_in(&cache), Vec::<String>::new());
    let art = lios_registry::Artifact { url: format!("{}big.zip", server.base()), bytes: body.len() as u64, sha256: sha };
    let mut fast = Route::bytes(body.clone());
    fast.chunk_delay_ms = 0;
    server.set("/big.zip", fast);
    let path = r.download(&art, &mut |_| {}, &no_cancel()).unwrap();
    assert_eq!(std::fs::read(path).unwrap(), body);
}

#[test]
fn a_listing_for_developer_mode_shows_an_older_version_without_lowering_what_is_remembered() {
    let (server, cache) = (Server::start(), temp("peek"));
    let art = artifact_for("fin.zip", b"x");
    serve_index(&server, &index(1, vec![entry("fin", "2.0.0", art.clone())]));
    let r = registry(&server, &cache);
    r.fetch_index().unwrap();
    serve_index(&server, &index(2, vec![entry("fin", "1.5.0", art)]));
    assert_eq!(r.fetch_index().unwrap_err(), RegistryError::Downgrade);
    let seen = r.fetch_index_for_listing().unwrap();
    assert_eq!(seen.suites[0].version, "1.5.0");
    assert_eq!(r.fetch_index().unwrap_err(), RegistryError::Downgrade, "looking did not make 1.5.0 the new floor");
    assert!(r.fetch_index_allow_downgrade().is_ok(), "choosing it on purpose still does");
    assert!(r.fetch_index().is_ok());
}
