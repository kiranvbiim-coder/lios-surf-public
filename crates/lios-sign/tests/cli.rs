//! The publisher tool end to end: make a key, sign and pack a module, make a licence, and have the app's own install and
//! licence checks accept exactly those (and reject a changed copy).

use std::{fs, path::Path, process::Command};

use lios_engine::{
    Profile,
    lifecycle::{InstallOptions, LifecycleError},
    signing::{LicenceState, TrustStore, TrustedKey, parse_date, unhex},
};

const TOOL: &str = env!("CARGO_BIN_EXE_lios-sign");

fn run(dir: &Path, args: &[&str]) -> (bool, String) {
    let out = Command::new(TOOL)
        .current_dir(dir)
        .args(args)
        .output()
        .unwrap();
    (
        out.status.success(),
        format!(
            "{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        ),
    )
}

#[test]
fn what_the_publisher_signs_is_exactly_what_the_app_accepts() {
    let root = std::env::temp_dir().join(format!("lios-sign-cli-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let module = root.join("fin");
    fs::create_dir_all(module.join("bin")).unwrap();
    fs::write(module.join("module.json"), r#"{"schema":1,"id":"fin","name":"F","version":"1.0.0","publisher":"Limuria","licence":{"kind":"licensed","product":"finance"},"servers":[{"name":"s","command":"./bin/tool"}]}"#).unwrap();
    fs::write(module.join("bin/tool"), "program").unwrap();

    // A key is made once and never overwritten.
    let (ok, said) = run(&root, &["keygen", "test-key"]);
    assert!(ok, "{said}");
    let public = said
        .lines()
        .find_map(|l| l.strip_prefix("Public key: "))
        .unwrap()
        .trim()
        .to_owned();
    assert_eq!(public.len(), 64);
    assert!(
        !run(&root, &["keygen", "test-key"]).0,
        "an existing key file is not overwritten"
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(root.join("test-key.key"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
    }
    let trust_arg = format!("test-key={public}");

    // Sign, verify, pack.
    assert!(
        run(
            &root,
            &[
                "sign",
                "fin",
                "--key",
                "test-key.key",
                "--key-id",
                "test-key"
            ]
        )
        .0
    );
    let (ok, said) = run(&root, &["verify", "fin", "--trust", &trust_arg]);
    assert!(ok && said.contains("every file matches"), "{said}");
    assert!(run(&root, &["pack", "fin", "--out", "fin.zip"]).0);

    // The app's own checks accept the package and the licence made by the tool.
    let trust = TrustStore::new(vec![TrustedKey {
        id: "test-key".into(),
        publisher: "Test".into(),
        public: unhex(&public).unwrap().try_into().unwrap(),
    }]);
    let profile = Profile::create(&root.join("app/profile")).unwrap();
    let options = InstallOptions {
        trust: Some(trust.clone()),
        ..Default::default()
    };
    profile
        .install_module_from_zip(&root.join("fin.zip"), &options)
        .unwrap();
    assert_eq!(
        profile.module_publisher_verified("fin").as_deref(),
        Some("Test")
    );

    let (ok, said) = run(
        &root,
        &[
            "licence",
            "--key",
            "test-key.key",
            "--key-id",
            "test-key",
            "--product",
            "finance",
            "--licensee",
            "Acme LLP",
            "--from",
            "2026-01-01",
            "--until",
            "2026-12-31",
            "--seats",
            "4",
            "--out",
            "finance.lios-licence",
        ],
    );
    assert!(ok, "{said}");
    assert!(
        run(
            &root,
            &["verify", "finance.lios-licence", "--trust", &trust_arg]
        )
        .0
    );
    profile
        .import_licence(&root.join("finance.lios-licence"), &trust)
        .unwrap();
    let scan = profile
        .sync_modules_at(&trust, parse_date("2026-06-01").unwrap())
        .unwrap();
    assert_eq!((scan.modules.len(), scan.unlicensed.len()), (1, 0));
    let scan = profile
        .sync_modules_at(&trust, parse_date("2027-03-01").unwrap())
        .unwrap();
    // Past the grace month the Suite keeps running and working (owner rule, 20 Dec 2026); it is not hidden.
    assert!(scan.unlicensed.is_empty(), "an ended licence does not hide or stop the Suite");
    assert_eq!(scan.modules.len(), 1);
    assert!(matches!(profile.module_licence_state(&scan.modules[0].manifest, &trust, parse_date("2027-03-01").unwrap()), LicenceState::Expired { .. }));

    // A changed copy fails everywhere.
    fs::write(module.join("bin/tool"), "backdoor").unwrap();
    let (ok, said) = run(&root, &["verify", "fin", "--trust", &trust_arg]);
    assert!(
        !ok && said.contains("TAMPERED") && said.contains("bin/tool"),
        "{said}"
    );
    assert!(
        !run(
            &root,
            &[
                "licence",
                "--key",
                "test-key.key",
                "--key-id",
                "test-key",
                "--product",
                "x",
                "--licensee",
                "y",
                "--from",
                "2026-02-30",
                "--until",
                "2026-12-31",
                "--out",
                "bad.lios-licence"
            ]
        )
        .0,
        "an impossible date is refused"
    );
    let profile2 = Profile::create(&root.join("app2/profile")).unwrap();
    let damaged = root.join("damaged.zip");
    assert!(run(&root, &["pack", "fin", "--out", "damaged.zip"]).0);
    assert!(matches!(
        profile2.install_module_from_zip(&damaged, &options),
        Err(LifecycleError::Tampered(_))
    ));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn the_template_passes_the_definition_of_done_check_and_a_link_fails_it() {
    let root = std::env::temp_dir().join(format!("lios-check-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let module = root.join("example");
    let template = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../templates/module");
    fs::create_dir_all(module.join("server")).unwrap();
    fs::create_dir_all(module.join("notices")).unwrap();
    for f in [
        "module.json",
        "README.md",
        "server/server.py",
        "notices/NOTICES.md",
    ] {
        fs::copy(template.join(f), module.join(f)).unwrap();
    }
    let (ok, said) = run(&root, &["check", "example", "--allow-source"]);
    assert!(ok && said.contains("PASS server 'tools' starts"), "{said}");
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink("/tmp", module.join("link")).unwrap();
        let (ok, said) = run(&root, &["check", "example"]);
        assert!(!ok && said.contains("FAIL no links"), "{said}");
    }
    let _ = fs::remove_dir_all(root);
}

fn code(dir: &Path, args: &[&str]) -> (i32, String) {
    let out = Command::new(TOOL).current_dir(dir).args(args).output().unwrap();
    (
        out.status.code().expect("lios-sign ended normally"),
        format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr)),
    )
}

/// The template as a folder named `example`, with `edit` applied to its manifest.
fn template_with(root: &Path, edit: impl FnOnce(&mut serde_json::Value)) -> std::path::PathBuf {
    let template = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../templates/module");
    let module = root.join("example");
    for dir in ["server", "notices"] {
        fs::create_dir_all(module.join(dir)).unwrap();
    }
    for f in ["README.md", "server/server.py", "notices/NOTICES.md"] {
        fs::copy(template.join(f), module.join(f)).unwrap();
    }
    let mut manifest: serde_json::Value = serde_json::from_str(&fs::read_to_string(template.join("module.json")).unwrap()).unwrap();
    edit(&mut manifest);
    fs::write(module.join("module.json"), serde_json::to_string_pretty(&manifest).unwrap()).unwrap();
    module
}

#[test]
fn conform_exits_0_for_a_suite_that_keeps_the_contract_and_1_naming_each_broken_rule() {
    let root = std::env::temp_dir().join(format!("lios-conform-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    template_with(&root, |_| {});
    let (status, said) = code(&root, &["conform", "example"]);
    assert_eq!(status, 0, "{said}");
    for rule in ["PASS tools", "PASS marks", "PASS undo", "PASS words", "PASS version"] {
        assert!(said.contains(rule), "missing {rule}\n{said}");
    }
    assert!(said.contains("conforms to the module contract"), "{said}");

    // A change with no undo, and an undo that runs a tool nobody declared.
    fs::remove_dir_all(root.join("example")).unwrap();
    template_with(&root, |m| {
        m["tools"] = serde_json::json!({
            "add_note": {"access": "write", "reach": "local"},
            "edit_note": {"access": "write", "reach": "local", "undo": {"tool": "restore_note"}},
        });
    });
    let (status, said) = code(&root, &["conform", "example"]);
    assert_eq!(status, 1, "{said}");
    for expected in [
        "FAIL undo",
        "'add_note' changes things but does not say how to undo it",
        "FAIL undo-target",
        "'edit_note' undoes with 'restore_note'",
        "FAIL words",
    ] {
        assert!(said.contains(expected), "missing {expected}\n{said}");
    }
    assert!(said.contains("PASS version") && !said.contains("FAIL version"), "{said}");

    // Not a Suite at all, or no folder given: it could not run, which is not "breaks the contract".
    assert_eq!(code(&root, &["conform", "nowhere"]).0, 2);
    fs::create_dir_all(root.join("empty")).unwrap();
    assert_eq!(code(&root, &["conform", "empty"]).0, 2);
    assert_eq!(code(&root, &["conform"]).0, 2);
    // A broken module.json is a broken rule (1), not a crash.
    fs::write(root.join("example/module.json"), "{ nope").unwrap();
    let (status, said) = code(&root, &["conform", "example"]);
    assert_eq!(status, 1, "{said}");
    assert!(said.contains("FAIL manifest"), "{said}");
    let _ = fs::remove_dir_all(root);
}

#[test]
fn check_refuses_a_change_with_no_undo() {
    let root = std::env::temp_dir().join(format!("lios-check-undo-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    template_with(&root, |m| {
        m["tools"] = serde_json::json!({"add": {"access": "write", "reach": "local"}});
        m["screens"] = serde_json::json!([]);
    });
    let (status, said) = code(&root, &["check", "example", "--allow-source"]);
    assert_ne!(status, 0, "{said}");
    assert!(said.contains("FAIL undo: 'add' changes things but does not say how to undo it"), "{said}");
    let _ = fs::remove_dir_all(root);
}

#[test]
fn a_screen_action_with_no_tool_fails_conform_and_check() {
    let root = std::env::temp_dir().join(format!("lios-screens-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    template_with(&root, |m| {
        m["screens"] = serde_json::json!([{"id": "main", "title": "Main", "actions": [
            {"id": "wipe", "title": "Wipe all", "tool": "wipe_all"},
            {"id": "ask", "title": "Ask"},
        ]}]);
    });
    let (status, said) = code(&root, &["conform", "example"]);
    assert_eq!(status, 1, "{said}");
    assert!(said.contains("FAIL screens") && said.contains("screens[0].actions[0].tool: 'wipe_all'") && said.contains("screens[0].actions[1]: 'ask' needs a tool"), "{said}");
    let (status, said) = code(&root, &["check", "example", "--allow-source"]);
    assert_ne!(status, 0, "{said}");
    assert!(said.contains("FAIL manifest: screens[0].actions[0].tool: 'wipe_all'"), "{said}");

    // The same screen, honest: a declared tool, or the reason only a person may do it.
    fs::remove_dir_all(root.join("example")).unwrap();
    template_with(&root, |m| {
        m["tools"] = serde_json::json!({"add": {"access": "read", "reach": "local", "doing": "Adding"}});
        m["screens"] = serde_json::json!([{"id": "main", "title": "Main", "actions": [
            {"id": "add", "title": "Add", "tool": "add"},
            {"id": "accept", "title": "Accept", "humanOnly": "Only the person can accept the terms."},
        ]}]);
    });
    let (status, said) = code(&root, &["conform", "example"]);
    assert_eq!(status, 0, "{said}");
    assert!(said.contains("PASS screens"), "{said}");
    let _ = fs::remove_dir_all(root);
}

#[test]
fn the_template_is_a_complete_contract_v2_suite() {
    let root = std::env::temp_dir().join(format!("lios-template-v2-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    template_with(&root, |_| {});
    let (status, said) = code(&root, &["conform", "example"]);
    assert_eq!(status, 0, "{said}");
    for rule in ["tools", "marks", "undo", "undo-target", "confirm", "words", "provides", "screens", "secrets"] {
        assert!(said.contains(&format!("PASS {rule}:")), "missing PASS {rule}\n{said}");
    }
    assert!(!said.contains("WARN"), "the template is the example to copy, so it has no warnings: {said}");
    let manifest: serde_json::Value = serde_json::from_str(&fs::read_to_string(root.join("example/module.json")).unwrap()).unwrap();
    for (tool, c) in manifest["tools"].as_object().unwrap() {
        assert!(c["access"].is_string() && c["reach"].is_string() && c["doing"].is_string() && c["done"].is_string(), "{tool} says access, reach, doing and done");
        if c["access"] == "write" {
            assert!(c["confirm"].is_string() && (c["undo"].is_string() || c["undo"].is_object()), "{tool} is a change: it has a card and an undo");
        }
    }
    assert!(manifest["provides"].as_array().is_some_and(|p| !p.is_empty()) && manifest["examples"].as_array().is_some_and(|p| !p.is_empty()), "provides and examples are shown");
    let actions = manifest["screens"][0]["actions"].as_array().unwrap();
    assert!(actions.iter().any(|a| a["tool"].is_string()) && actions.iter().any(|a| a["humanOnly"].is_string()), "one action through a tool, one only a person may do");
    let _ = fs::remove_dir_all(root);
}

#[test]
fn a_pack_that_claims_the_finance_capabilities_fails_conform_and_a_human_only_reason_in_code_words_fails_too() {
    let root = std::env::temp_dir().join(format!("lios-reserved-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    template_with(&root, |m| {
        m["provides"] = serde_json::json!(["finance.calc", "example.notes"]);
    });
    let (status, said) = code(&root, &["conform", "example"]);
    assert_eq!(status, 1, "{said}");
    assert!(said.contains("FAIL provides") && said.contains("provides[0]: 'finance.calc' belongs to the Suite 'finance'"), "{said}");
    assert!(!said.contains("provides[1]"), "only the claimed capability is named: {said}");
    let (status, said) = code(&root, &["check", "example", "--allow-source"]);
    assert_ne!(status, 0, "{said}");
    assert!(said.contains("FAIL manifest: provides[0]: 'finance.calc' belongs to the Suite 'finance'"), "{said}");
    fs::remove_dir_all(root.join("example")).unwrap();
    template_with(&root, |m| {
        m["screens"][0]["actions"][2]["humanOnly"] = serde_json::json!("Blocked: the add_note tool refuses {anything}.");
    });
    let (status, said) = code(&root, &["conform", "example"]);
    assert_eq!(status, 1, "{said}");
    assert!(said.contains("FAIL screens") && said.contains("screens[0].actions[2].humanOnly") && said.contains("is not in plain words"), "{said}");
    // The Suite that really is Finance may provide them.
    fs::remove_dir_all(root.join("example")).unwrap();
    let module = template_with(&root, |m| {
        m["id"] = serde_json::json!("finance");
        m["provides"] = serde_json::json!(["finance.calc"]);
    });
    fs::rename(&module, root.join("finance")).unwrap();
    let (status, said) = code(&root, &["conform", "finance"]);
    assert_eq!(status, 0, "{said}");
    let _ = fs::remove_dir_all(root);
}

#[test]
fn a_suite_that_asks_for_keys_must_name_them_properly_to_conform() {
    let root = std::env::temp_dir().join(format!("lios-keys-conform-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    template_with(&root, |m| {
        m["secrets"] = serde_json::json!([
            {"id": "notes api key", "label": "Notes key"},
            {"id": "PATH", "label": "Path"},
            {"id": "GOOD_KEY", "label": " "},
        ]);
    });
    let (status, said) = code(&root, &["conform", "example"]);
    assert_eq!(status, 1, "{said}");
    assert!(said.contains("FAIL secrets"), "{said}");
    for expected in ["secrets[0].id: 'notes api key' must be capitals", "secrets[1].id: 'PATH' is a name the app uses itself", "secrets[2].label"] {
        assert!(said.contains(expected), "missing '{expected}':\n{said}");
    }
    fs::remove_dir_all(root.join("example")).unwrap();
    template_with(&root, |m| {
        m["secrets"] = serde_json::json!([
            {"id": "NOTES_API_KEY", "label": "Notes service key", "help": "Under Developer settings."},
            {"id": "NOTES_TEAM", "label": "Team number", "required": false},
        ]);
    });
    let (status, said) = code(&root, &["conform", "example"]);
    assert_eq!(status, 0, "{said}");
    assert!(said.contains("PASS secrets"), "{said}");
    let _ = fs::remove_dir_all(root);
}
