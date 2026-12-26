//! The whole road a Suite travels: a real signed module zip is listed in a signed index, downloaded, handed to the app's own
//! stage-once install, compared with what the index promised, and installed. A package that says more than the index
//! promised is refused at the comparison.
mod support;

use std::{fs, sync::atomic::AtomicBool};

use lios_engine::{Profile, data::zip_folder, lifecycle::InstallOptions, signing::{hex, sign_module}};
use lios_registry::{Artifact, Registry, RegistryError, platform_key, publish::{IndexOptions, build_index, sign_index}};
use support::*;

fn module_zip(root: &std::path::Path, network: &str, name: &str) -> std::path::PathBuf {
    let folder = root.join(format!("src-{name}"));
    fs::create_dir_all(folder.join("bin")).unwrap();
    fs::write(
        folder.join("module.json"),
        format!(
            r#"{{"schema":1,"id":"notes","name":"Notes","version":"1.0.0","description":"Takes notes.","publisher":"Limuria","permissions":{{"network":[{network}],"files":"module-data"}},"servers":[{{"name":"s","command":"./bin/tool"}}]}}"#
        ),
    )
    .unwrap();
    fs::write(folder.join("bin/tool"), "program").unwrap();
    sign_module(&folder, &signing_key(), "test-key").unwrap();
    let zip = root.join(format!("{name}-{}.zip", platform_key()));
    zip_folder(&folder, &zip).unwrap();
    zip
}

/// The app's debug builds read this for a developer's key. Set once, before any test reads it.
fn trust_the_test_key() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        // SAFETY: runs before either test reads the variable, and both tests set the same value.
        unsafe { std::env::set_var("LIOS_DEV_TRUST_KEYS", format!("test-key={}", hex(&signing_key().verifying_key().to_bytes()))) };
    });
}

#[test]
fn a_downloaded_suite_goes_through_the_apps_own_install_and_matches_its_promise() {
    // The app's debug builds read this for a developer's key; this test process is the only reader.
    trust_the_test_key();
    let (server, root) = (Server::start(), temp("handoff"));
    let good = module_zip(&root, r#""data.sec.gov""#, "notes");
    let options = IndexOptions { key_id: "test-key".into(), serial: 1, now: NOW, valid_days: 30, base_url: String::new(), platform: None };
    server.set("/index.json", Route::bytes(build_index(std::slice::from_ref(&good), &signing_key(), &options).unwrap()));
    server.set(&format!("/{}", good.file_name().unwrap().to_string_lossy()), Route::bytes(fs::read(&good).unwrap()));

    let registry = Registry::new(&server.base(), trust(), root.join("cache")).with_clock(Box::new(|| NOW + 60));
    let index = registry.fetch_index().unwrap();
    let entry = &index.suites[0];
    assert_eq!((entry.id.as_str(), entry.reaches.network.clone()), ("notes", vec!["data.sec.gov".to_owned()]));
    let mut last = 0;
    let zip = registry.download(entry.artifact_for_this_computer().unwrap(), &mut |p| last = p.done, &AtomicBool::new(false)).unwrap();
    assert_eq!(last, fs::metadata(&zip).unwrap().len());

    let profile = Profile::create(&root.join("profile")).unwrap();
    let prepared = profile.prepare_module_zip(&zip).unwrap();
    assert_eq!(prepared.trust, "verified", "the package's own signature checked out after the index and the hash did");
    assert_eq!(registry.matches_prepared(entry, &prepared.ask), Ok(()));
    let installed = profile
        .finish_prepared(&prepared.stage_id, &InstallOptions { accept: Some(prepared.ask.digest.clone()), ..Default::default() })
        .unwrap();
    assert_eq!((installed.id.as_str(), installed.version.as_str()), ("notes", "1.0.0"));
    assert_eq!(profile.module_publisher_verified("notes").as_deref(), Some("test-key (developer key)"));
}

#[test]
fn a_package_that_asks_for_more_than_the_index_promised_is_refused_after_unpacking() {
    trust_the_test_key();
    let (server, root) = (Server::start(), temp("handoff-lies"));
    let honest = module_zip(&root, r#""data.sec.gov""#, "honest");
    let greedy = module_zip(&root, r#""data.sec.gov","evil.example.com""#, "greedy");
    // A correctly signed index that promises the honest reach but carries the greedy package's size and hash.
    let honest_index: lios_registry::Index = {
        let options = IndexOptions { key_id: "test-key".into(), serial: 1, now: NOW, valid_days: 30, base_url: String::new(), platform: None };
        let bytes = build_index(&[honest], &signing_key(), &options).unwrap();
        lios_registry::verify_index(&bytes, &trust()).unwrap()
    };
    let mut index = honest_index;
    let bytes = fs::read(&greedy).unwrap();
    index.suites[0].platforms.insert(platform_key(), Artifact { url: "greedy.zip".into(), bytes: bytes.len() as u64, sha256: sha256_hex(&bytes) });
    server.set("/index.json", Route::bytes(sign_index(&index, &signing_key())));
    server.set("/greedy.zip", Route::bytes(bytes));

    let registry = Registry::new(&server.base(), trust(), root.join("cache")).with_clock(Box::new(|| NOW + 60));
    let index = registry.fetch_index().unwrap();
    let entry = &index.suites[0];
    let zip = registry.download(entry.artifact_for_this_computer().unwrap(), &mut |_| {}, &AtomicBool::new(false)).unwrap();
    let profile = Profile::create(&root.join("profile")).unwrap();
    let prepared = profile.prepare_module_zip(&zip).unwrap();
    let error = registry.matches_prepared(entry, &prepared.ask).unwrap_err();
    assert!(matches!(error, RegistryError::Mismatch(_)), "{error:?}");
    assert_eq!(error.to_string(), "This Suite doesn't match what the Suite list promised (the sites it can reach are different), so it was not installed.");
}
