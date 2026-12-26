//! Module data: where it lives, what a module is told, export and restore, removal, and migrations on update
//! (backup first, undo the whole update when the migration fails or hangs).

use std::{
    fs,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use lios_engine::{
    Profile,
    lifecycle::{InstallOptions, LifecycleError},
};

const MIGRATE: &str = env!("CARGO_BIN_EXE_fake-migrate");

fn world(name: &str) -> (PathBuf, Profile) {
    let root = std::env::temp_dir().join(format!("lios-data-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let profile = Profile::create(&root.join("profile")).unwrap();
    (root, profile)
}

/// A module source folder. `migration` is the manifest fragment (or empty); `files` the permission.
fn source(root: &Path, version: &str, files: &str, migration: &str) -> PathBuf {
    let dir = root.join(format!("src-{version}"));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    fs::write(
        dir.join("module.json"),
        format!(
            r#"{{"schema":1,"id":"fin","name":"F","version":"{version}","publisher":"P",
                "permissions":{{"files":"{files}"}}{migration},
                "servers":[{{"name":"s","command":"python3"}}]}}"#
        ),
    )
    .unwrap();
    dir
}

fn migration(mode: &str, extra: &str) -> String {
    format!(
        r#","migration":{{"command":{},"args":["{mode}"]{extra}}}"#,
        serde_json::to_string(MIGRATE).unwrap()
    )
}

fn seed(profile: &Profile) {
    let data = profile.module_data_dir("fin");
    fs::create_dir_all(data.join("cache")).unwrap();
    fs::write(data.join("state.txt"), "v1-format").unwrap();
    fs::write(data.join("keep.txt"), "important").unwrap();
    fs::write(data.join("cache/a.bin"), [1u8, 2, 3]).unwrap();
}

fn read(path: PathBuf) -> String {
    fs::read_to_string(path).unwrap()
}

#[test]
fn a_module_is_told_its_data_folder_only_if_it_asked_for_file_access() {
    let (root, profile) = world("env");
    profile
        .install_module_from_folder(
            &source(&root, "1.0.0", "module-data", ""),
            &InstallOptions::unsigned_ok(),
        )
        .unwrap();
    let written: serde_json::Value =
        serde_json::from_str(&read(root.join("profile/config/agent/.mcp.json"))).unwrap();
    let env = &written["mcpServers"]["fin-s"]["env"];
    assert_eq!(
        env["LIOS_MODULE_DATA"],
        profile.module_data_dir("fin").to_string_lossy().as_ref()
    );
    assert_eq!(env["LIOS_MODULE_ID"], "fin");
    assert!(
        profile.module_data_dir("fin").is_dir(),
        "the folder exists before the first run"
    );

    let (root2, profile2) = world("env-none");
    profile2
        .install_module_from_folder(
            &source(&root2, "1.0.0", "none", ""),
            &InstallOptions::unsigned_ok(),
        )
        .unwrap();
    let written: serde_json::Value =
        serde_json::from_str(&read(root2.join("profile/config/agent/.mcp.json"))).unwrap();
    assert!(
        written["mcpServers"]["fin-s"]["env"]
            .get("LIOS_MODULE_DATA")
            .is_none()
    );
    assert!(!profile2.module_data_dir("fin").exists());
    let _ = (fs::remove_dir_all(root), fs::remove_dir_all(root2));
}

#[test]
fn a_manifest_cannot_set_the_names_the_app_sets() {
    let (root, profile) = world("reserved");
    let src = source(&root, "1.0.0", "none", "");
    let manifest = read(src.join("module.json")).replace(
        r#""command":"python3""#,
        r#""command":"python3","env":{"LIOS_MODULE_DATA":"/etc"}"#,
    );
    fs::write(src.join("module.json"), manifest).unwrap();
    let error = profile
        .install_module_from_folder(&src, &InstallOptions::unsigned_ok())
        .unwrap_err();
    assert!(
        error
            .to_string()
            .contains("servers[0].env.LIOS_MODULE_DATA"),
        "{error}"
    );
    let _ = fs::remove_dir_all(root);
}

#[test]
fn data_survives_updates_and_removal_unless_deletion_is_asked_for() {
    let (root, profile) = world("survive");
    profile
        .install_module_from_folder(
            &source(&root, "1.0.0", "module-data", ""),
            &InstallOptions::unsigned_ok(),
        )
        .unwrap();
    seed(&profile);
    profile
        .install_module_from_folder(
            &source(&root, "1.1.0", "module-data", ""),
            &InstallOptions::unsigned_ok(),
        )
        .unwrap();
    assert_eq!(
        read(profile.module_data_dir("fin").join("keep.txt")),
        "important"
    );
    profile.uninstall_module("fin", false).unwrap();
    assert_eq!(
        read(profile.module_data_dir("fin").join("keep.txt")),
        "important",
        "removing a module keeps the person's data"
    );
    assert!(profile.module_data_size("fin") >= 9 + 9 + 3);
    profile
        .install_module_from_folder(
            &source(&root, "1.1.0", "module-data", ""),
            &InstallOptions::unsigned_ok(),
        )
        .unwrap();
    profile.uninstall_module("fin", true).unwrap();
    assert!(!profile.module_data_dir("fin").exists());
    let _ = fs::remove_dir_all(root);
}

#[test]
fn export_and_restore_round_trip_the_data() {
    let (root, profile) = world("export");
    profile
        .install_module_from_folder(
            &source(&root, "1.0.0", "module-data", ""),
            &InstallOptions::unsigned_ok(),
        )
        .unwrap();
    seed(&profile);
    let archive = root.join("backup.zip");
    assert!(profile.export_module_data("fin", &archive).unwrap() > 0);
    fs::write(profile.module_data_dir("fin").join("keep.txt"), "damaged").unwrap();
    fs::remove_file(profile.module_data_dir("fin").join("cache/a.bin")).unwrap();
    fs::write(
        profile.module_data_dir("fin").join("stray.txt"),
        "not in the backup",
    )
    .unwrap();
    profile.restore_module_data("fin", &archive).unwrap();
    let data = profile.module_data_dir("fin");
    assert_eq!(read(data.join("keep.txt")), "important");
    assert_eq!(fs::read(data.join("cache/a.bin")).unwrap(), [1, 2, 3]);
    assert!(
        !data.join("stray.txt").exists(),
        "a restore replaces, it does not merge"
    );
    assert!(
        profile
            .export_module_data("ghost", &root.join("x.zip"))
            .is_err()
    );
    let _ = fs::remove_dir_all(root);
}

#[test]
fn an_update_runs_its_migration_after_a_backup_and_tells_it_the_versions() {
    let (root, profile) = world("migrate-ok");
    profile
        .install_module_from_folder(
            &source(&root, "1.0.0", "module-data", &migration("ok", "")),
            &InstallOptions::unsigned_ok(),
        )
        .unwrap();
    assert!(
        !profile.module_data_dir("fin").join("migrated.txt").exists(),
        "a first install has nothing to migrate"
    );
    seed(&profile);
    profile
        .install_module_from_folder(
            &source(&root, "2.0.0", "module-data", &migration("ok", "")),
            &InstallOptions::unsigned_ok(),
        )
        .unwrap();
    let data = profile.module_data_dir("fin");
    assert_eq!(
        read(data.join("migrated.txt")),
        "from=1.0.0 to=2.0.0 id=fin"
    );
    assert_eq!(read(data.join("state.txt")), "v2-format");
    let backup = profile
        .module_data_root()
        .join(".backups/fin-1.0.0-to-2.0.0.zip");
    assert!(
        backup.is_file(),
        "the data was backed up before it was touched"
    );
    let _ = fs::remove_dir_all(root);
}

#[test]
fn a_failed_migration_undoes_the_update_and_puts_the_data_back() {
    let (root, profile) = world("migrate-fail");
    profile
        .install_module_from_folder(
            &source(&root, "1.0.0", "module-data", ""),
            &InstallOptions::unsigned_ok(),
        )
        .unwrap();
    seed(&profile);
    let error = profile
        .install_module_from_folder(
            &source(
                &root,
                "2.0.0",
                "module-data",
                &migration("half-then-fail", ""),
            ),
            &InstallOptions::unsigned_ok(),
        )
        .unwrap_err();
    let LifecycleError::MigrationFailed(message) = &error else {
        panic!("{error:?}")
    };
    assert!(
        message.contains("boom: cannot convert the old records") && message.contains("put back"),
        "{message}"
    );
    let data = profile.module_data_dir("fin");
    assert_eq!(
        read(data.join("state.txt")),
        "v1-format",
        "the half-migrated data is gone"
    );
    assert_eq!(
        read(data.join("keep.txt")),
        "important",
        "the file the migration deleted is back"
    );
    assert_eq!(fs::read(data.join("cache/a.bin")).unwrap(), [1, 2, 3]);
    let manifest = read(profile.modules_dir().join("fin/module.json"));
    assert!(
        manifest.contains(r#""version":"1.0.0""#),
        "the old version is live again"
    );
    let written = read(root.join("profile/config/agent/.mcp.json"));
    assert!(written.contains("fin-s"));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn a_migration_that_hangs_is_stopped_and_undone() {
    let (root, profile) = world("migrate-hang");
    profile
        .install_module_from_folder(
            &source(&root, "1.0.0", "module-data", ""),
            &InstallOptions::unsigned_ok(),
        )
        .unwrap();
    seed(&profile);
    let begun = Instant::now();
    let error = profile
        .install_module_from_folder(
            &source(
                &root,
                "2.0.0",
                "module-data",
                &migration("hang", r#","timeoutSeconds":1"#),
            ),
            &InstallOptions::unsigned_ok(),
        )
        .unwrap_err();
    assert!(begun.elapsed() < Duration::from_secs(15));
    assert!(
        error.to_string().contains("did not finish in 1 seconds"),
        "{error}"
    );
    assert_eq!(
        read(profile.module_data_dir("fin").join("state.txt")),
        "v1-format"
    );
    assert!(read(profile.modules_dir().join("fin/module.json")).contains(r#""version":"1.0.0""#));
    let _ = fs::remove_dir_all(root);
}

#[test]
fn only_the_newest_three_backups_are_kept() {
    let (root, profile) = world("prune");
    profile
        .install_module_from_folder(
            &source(&root, "1.0.0", "module-data", ""),
            &InstallOptions::unsigned_ok(),
        )
        .unwrap();
    seed(&profile);
    for version in ["1.1.0", "1.2.0", "1.3.0", "1.4.0", "1.5.0"] {
        profile
            .install_module_from_folder(
                &source(&root, version, "module-data", &migration("ok", "")),
                &InstallOptions::unsigned_ok(),
            )
            .unwrap();
        std::thread::sleep(Duration::from_millis(1100)); // file times have one-second resolution on some systems
    }
    let kept = fs::read_dir(profile.module_data_root().join(".backups"))
        .unwrap()
        .count();
    assert_eq!(kept, 3);
    let _ = fs::remove_dir_all(root);
}
