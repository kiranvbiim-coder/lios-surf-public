//! The no-exposure rule for module packages (docs/NO-EXPOSURE.md): a package must not carry our own source or build
//! inputs. Fail closed: everything is ours unless it sits under an allow-listed open-source tree.

use std::path::Path;

/// Open-source trees inside a module, by exact path prefix. Add nothing without a licence-ledger entry.
pub const ALLOWED_PREFIXES: [&str; 3] = ["runtime/", "server/third_party/", "notices/"];

const SOURCE_EXTENSIONS: [&str; 16] = [
    "py", "pyc", "pyo", "pyx", "pxd", "ts", "tsx", "js", "mjs", "rs", "map", "c", "h", "go", "java", "cpp",
];
const BUILD_FILES: [&str; 7] = [
    "setup.py", "Makefile", "package.json", "tsconfig.json", "Cargo.toml", "Cargo.lock", "build-requirements.txt",
];

/// Paths (relative, `/`-separated) in a module folder that must not ship.
pub fn findings(module_dir: &Path) -> Vec<String> {
    let mut out = Vec::new();
    let mut stack = vec![module_dir.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(rel) = path.strip_prefix(module_dir) else { continue };
            let rel = rel.to_string_lossy().replace('\\', "/");
            if ALLOWED_PREFIXES.iter().any(|p| rel.starts_with(p) || format!("{rel}/") == *p) {
                continue;
            }
            if entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                if matches!(entry.file_name().to_str(), Some(".git" | "docs" | "tests" | "__pycache__")) {
                    out.push(format!("{rel}/"));
                } else {
                    stack.push(path);
                }
                continue;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
            if SOURCE_EXTENSIONS.contains(&ext.as_str())
                || BUILD_FILES.contains(&name.as_str())
                || (name.starts_with("requirements") && name.ends_with(".txt"))
                || name.ends_with(".lock")
                || name.starts_with("test_")
            {
                out.push(rel);
            }
        }
    }
    out.sort();
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn our_source_and_build_files_are_found_and_open_source_trees_are_left_alone() {
        let root = std::env::temp_dir().join(format!("lios-exposure-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        for (path, body) in [
            ("module.json", "{}"),
            ("notices/LICENSE.md", "x"),
            ("runtime/lib/site-packages/numpy/x.py", "x"),
            ("server/third_party/donors/a.py", "x"),
            ("server/engine/calc.cpython-313-darwin.so", "x"),
            ("server/engine/calc.py", "ours"),
            ("server/engine/__pycache__/calc.pyc", "ours"),
            ("server/engine/lios_sdk/lios/_rpc.py", "ours"),
            ("server/requirements.txt", "deps"),
            ("bin/lios-data", "binary"),
        ] {
            let file = root.join(path);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, body).unwrap();
        }
        let found = findings(&root);
        assert_eq!(
            found,
            vec![
                "server/engine/__pycache__/",
                "server/engine/calc.py",
                "server/engine/lios_sdk/lios/_rpc.py",
                "server/requirements.txt",
            ]
        );
        let _ = fs::remove_dir_all(&root);
    }
}
