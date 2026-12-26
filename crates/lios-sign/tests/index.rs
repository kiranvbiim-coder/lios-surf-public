//! `lios-sign index` and `lios-sign verify-index`: a signed directory is made from real module zips, checks out with the
//! public key, and every kind of damage or mistake is caught.

use std::{fs, path::Path, process::Command};

use sha2::{Digest, Sha256};

const TOOL: &str = env!("CARGO_BIN_EXE_lios-sign");

fn run(dir: &Path, args: &[&str]) -> (bool, String) {
    let out = Command::new(TOOL).current_dir(dir).args(args).output().unwrap();
    (out.status.success(), format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr)))
}

fn module_zip(root: &Path, id: &str, version: &str, zip_name: &str) {
    let folder = root.join(format!("src-{zip_name}"));
    fs::create_dir_all(folder.join("bin")).unwrap();
    fs::write(
        folder.join("module.json"),
        format!(
            r#"{{"schema":1,"id":"{id}","name":"Suite {id}","version":"{version}","description":"Does {id} things.","publisher":"Limuria","permissions":{{"network":["data.sec.gov"],"files":"module-data"}},"licence":{{"kind":"licensed","product":"{id}"}},"servers":[{{"name":"s","command":"./bin/tool"}}]}}"#
        ),
    )
    .unwrap();
    fs::write(folder.join("bin/tool"), "program").unwrap();
    assert!(run(root, &["pack", &format!("src-{zip_name}"), "--out", zip_name]).0);
}

fn setup(name: &str) -> (std::path::PathBuf, String) {
    let root = std::env::temp_dir().join(format!("lios-sign-index-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(&root).unwrap();
    let (ok, said) = run(&root, &["keygen", "pub-key"]);
    assert!(ok, "{said}");
    let public = said.lines().find_map(|l| l.strip_prefix("Public key: ")).unwrap().trim().to_owned();
    (root, public)
}

#[test]
fn a_signed_index_is_made_from_real_zips_and_verifies() {
    let (root, public) = setup("ok");
    module_zip(&root, "finance", "1.2.0", "finance-1.2.0-darwin-arm64.zip");
    module_zip(&root, "finance", "1.2.0", "finance-1.2.0-windows-x86_64.zip");
    module_zip(&root, "notes", "0.3.0", "notes-0.3.0-darwin-arm64.zip");
    let (ok, said) = run(
        &root,
        &[
            "index", "--key", "pub-key.key", "--out", "index.json", "--base-url", "https://suites.example.com/", "--serial", "42", "--valid-days", "10",
            "finance-1.2.0-darwin-arm64.zip", "finance-1.2.0-windows-x86_64.zip", "notes-0.3.0-darwin-arm64.zip",
        ],
    );
    assert!(ok, "{said}");
    let (ok, said) = run(&root, &["verify-index", "index.json", "--trust", &format!("pub-key={public}")]);
    assert!(ok && said.contains("serial 42") && said.contains("2 Suites"), "{said}");
    // A bare public key works too: the key id is read from the index.
    assert!(run(&root, &["verify-index", "index.json", "--trust", &public]).0);

    let index: serde_json::Value = serde_json::from_slice(&fs::read(root.join("index.json")).unwrap()).unwrap();
    assert_eq!(index["serial"], 42);
    let finance = index["suites"].as_array().unwrap().iter().find(|s| s["id"] == "finance").unwrap();
    assert_eq!(finance["version"], "1.2.0");
    assert_eq!(finance["summary"], "Does finance things.");
    assert_eq!(finance["licence"]["kind"], "licensed");
    assert_eq!(finance["reaches"]["network"][0], "data.sec.gov");
    assert_eq!(finance["reaches"]["files"], "module-data");
    let mac = &finance["platforms"]["darwin-arm64"];
    let bytes = fs::read(root.join("finance-1.2.0-darwin-arm64.zip")).unwrap();
    assert_eq!(mac["bytes"], bytes.len());
    assert_eq!(mac["sha256"], lios_engine::signing::hex(&Sha256::digest(&bytes)));
    assert_eq!(mac["url"], "https://suites.example.com/finance-1.2.0-darwin-arm64.zip");
    assert!(finance["platforms"]["windows-x86_64"].is_object());
}

#[test]
fn a_changed_index_a_wrong_key_and_an_old_index_are_all_caught() {
    let (root, public) = setup("bad");
    module_zip(&root, "finance", "1.0.0", "finance-darwin-arm64.zip");
    assert!(run(&root, &["index", "--key", "pub-key.key", "--out", "index.json", "finance-darwin-arm64.zip"]).0);
    let trust = format!("pub-key={public}");
    assert!(run(&root, &["verify-index", "index.json", "--trust", &trust]).0);

    // One digit of the size changed after signing.
    let good = fs::read_to_string(root.join("index.json")).unwrap();
    let bytes_line = good.lines().find(|l| l.contains("\"bytes\"")).unwrap().to_owned();
    fs::write(root.join("tampered.json"), good.replacen(&bytes_line, &bytes_line.replace(char::is_numeric, "9"), 1)).unwrap();
    let (ok, said) = run(&root, &["verify-index", "tampered.json", "--trust", &trust]);
    assert!(!ok && said.contains("isn't from Limuria"), "{said}");

    // Somebody else's key.
    let (other_ok, other) = run(&root, &["keygen", "other"]);
    assert!(other_ok);
    let other_public = other.lines().find_map(|l| l.strip_prefix("Public key: ")).unwrap().trim().to_owned();
    let (ok, said) = run(&root, &["verify-index", "index.json", "--trust", &format!("pub-key={other_public}")]);
    assert!(!ok && said.contains("isn't from Limuria"), "{said}");

    // A validity of zero days is not a real index.
    let (ok, said) = run(&root, &["index", "--key", "pub-key.key", "--out", "x.json", "--valid-days", "0", "finance-darwin-arm64.zip"]);
    assert!(!ok && said.contains("--valid-days"), "{said}");
}

#[test]
fn a_zip_that_does_not_say_which_computer_it_is_for_is_refused_unless_told() {
    let (root, public) = setup("platform");
    module_zip(&root, "finance", "1.0.0", "finance.zip");
    let (ok, said) = run(&root, &["index", "--key", "pub-key.key", "--out", "index.json", "finance.zip"]);
    assert!(!ok && said.contains("--platform"), "{said}");
    assert!(!root.join("index.json").exists(), "nothing is written on failure");
    let (ok, said) = run(&root, &["index", "--key", "pub-key.key", "--out", "index.json", "--platform", "linux-x86_64", "finance.zip"]);
    assert!(ok, "{said}");
    assert!(run(&root, &["verify-index", "index.json", "--trust", &public]).0);
}

#[test]
fn zips_that_disagree_or_repeat_are_refused() {
    let (root, _) = setup("disagree");
    module_zip(&root, "finance", "1.0.0", "finance-darwin-arm64.zip");
    module_zip(&root, "finance", "1.1.0", "finance-linux-x86_64.zip");
    let (ok, said) = run(&root, &["index", "--key", "pub-key.key", "--out", "i.json", "finance-darwin-arm64.zip", "finance-linux-x86_64.zip"]);
    assert!(!ok && said.contains("disagrees"), "{said}");
    module_zip(&root, "finance", "1.0.0", "finance-copy-darwin-arm64.zip");
    let (ok, said) = run(&root, &["index", "--key", "pub-key.key", "--out", "i.json", "finance-darwin-arm64.zip", "finance-copy-darwin-arm64.zip"]);
    assert!(!ok && said.contains("darwin-arm64"), "{said}");
    let (ok, said) = run(&root, &["index", "--key", "pub-key.key", "--out", "i.json", "nothing-darwin-arm64.zip"]);
    assert!(!ok, "{said}");
}

#[test]
fn an_expired_index_fails_verification() {
    let (root, public) = setup("expired");
    module_zip(&root, "finance", "1.0.0", "finance-darwin-arm64.zip");
    // Issued in 2020 for 30 days, by a key we hold.
    let (ok, said) = run(&root, &["index", "--key", "pub-key.key", "--out", "old.json", "--issued-at", "2020-01-01T00:00:00Z", "--valid-days", "30", "finance-darwin-arm64.zip"]);
    assert!(ok, "{said}");
    let (ok, said) = run(&root, &["verify-index", "old.json", "--trust", &public]);
    assert!(!ok && said.contains("out of date"), "{said}");
}
