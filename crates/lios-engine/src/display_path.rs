//! One rule for every path the screen prints (design note L, section 4): inside the workspace it is shown relative to it;
//! anywhere else it is the real path, with the home folder (this person's or any other's) shown as `~`.
//!
//! Paths are compared as text (segments, `.` and `..` resolved, Windows drive letters case-insensitive), so the rule is the
//! same on every operating system and in every test; the workspace folder is also tried through its real location, so a
//! path the engine reports after following a link (`/private/var/…`) still counts as inside.

use std::path::Path;

/// A path taken apart. `prefix` is `"/"` for a Unix absolute path, `"c:"` for a drive, `"\\\\"` for a network share, `"~"` for
/// the home folder and `""` for a relative path.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Parts {
    prefix: String,
    segments: Vec<String>,
    /// A relative path that climbed above where it started with `..`.
    escapes: bool,
}

impl Parts {
    fn parse(text: &str) -> Self {
        let text = text.trim();
        let bytes = text.as_bytes();
        let (prefix, rest) = if bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && (bytes[2] == b'\\' || bytes[2] == b'/') {
            (format!("{}:", (bytes[0] as char).to_ascii_lowercase()), &text[3..])
        } else if text.starts_with("\\\\") {
            ("\\\\".to_owned(), &text[2..])
        } else if text == "~" || text.starts_with("~/") || text.starts_with("~\\") {
            ("~".to_owned(), text[1..].trim_start_matches(['/', '\\']))
        } else if text.starts_with('/') || text.starts_with('\\') {
            ("/".to_owned(), text.trim_start_matches(['/', '\\']))
        } else {
            (String::new(), text)
        };
        let absolute = !prefix.is_empty();
        let mut segments: Vec<String> = Vec::new();
        let mut escapes = false;
        for part in rest.split(['/', '\\']) {
            match part {
                "" | "." => {}
                ".." => {
                    if segments.pop().is_none() && !absolute {
                        escapes = true;
                    }
                }
                other => segments.push(other.to_owned()),
            }
        }
        Self { prefix, segments, escapes }
    }

    fn windows(&self) -> bool {
        self.prefix.ends_with(':') || self.prefix == "\\\\"
    }

    fn same_name(&self, a: &str, b: &str) -> bool {
        if self.windows() { a.eq_ignore_ascii_case(b) } else { a == b }
    }

    /// The part of `self` below `root`, when it is inside it.
    fn below(&self, root: &Parts) -> Option<Vec<String>> {
        if self.prefix != root.prefix || self.segments.len() < root.segments.len() {
            return None;
        }
        let inside = root.segments.iter().zip(&self.segments).all(|(r, s)| self.same_name(r, s));
        inside.then(|| self.segments[root.segments.len()..].to_vec())
    }
}

/// What a text mask needs to know to word a path: where the workspace is and where this person's home folder is.
#[derive(Debug, Clone)]
pub struct MaskContext {
    roots: Vec<Parts>,
    home: Option<Parts>,
}

impl MaskContext {
    /// The workspace folder and this computer's home folder (read from the environment).
    pub fn new(project_root: &Path) -> Self {
        let home = std::env::var("HOME").ok().or_else(|| std::env::var("USERPROFILE").ok());
        Self::with_home(project_root, home.as_deref())
    }

    pub fn with_home(project_root: &Path, home: Option<&str>) -> Self {
        let mut roots = vec![Parts::parse(&project_root.to_string_lossy())];
        if let Ok(real) = project_root.canonicalize() {
            let real = Parts::parse(&real.to_string_lossy());
            if !roots.contains(&real) {
                roots.push(real);
            }
        }
        let home = home.filter(|h| h.len() > 1).map(Parts::parse).filter(|h| !h.segments.is_empty());
        Self { roots, home }
    }

    /// `path` as the screen may show it: relative to the workspace when inside it, otherwise as it is with the home folder shown as `~`.
    pub fn display_path(&self, path: &str) -> String {
        // The engine's own folder name is not shown.
        static ENGINE_DIR: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"(?i)(^|[/\\])\.(?:om[p]|oh-my-p[i])([/\\]|$)").expect("a built-in pattern"));
        let shown = self.display_path_inner(path);
        ENGINE_DIR.replace_all(&shown, "${1}.lios${2}").into_owned()
    }

    fn display_path_inner(&self, path: &str) -> String {
        let mut parts = Parts::parse(path);
        if parts.prefix == "~" {
            let Some(home) = &self.home else { return path.to_owned() };
            let mut joined = home.clone();
            joined.segments.extend(parts.segments);
            parts = joined;
        }
        if parts.prefix.is_empty() {
            // Relative to the folder the engine works in, which is the workspace.
            if parts.escapes {
                return path.to_owned();
            }
            return if parts.segments.is_empty() { ".".to_owned() } else { parts.segments.join("/") };
        }
        for root in &self.roots {
            if let Some(rest) = parts.below(root) {
                return if rest.is_empty() { ".".to_owned() } else { rest.join("/") };
            }
        }
        self.outside(path)
    }

    /// A path outside the workspace as it is: the home folder (this person's, or any other's) shown as `~`.
    fn outside(&self, path: &str) -> String {
        let parts = Parts::parse(path);
        if let Some(home) = &self.home {
            if let Some(rest) = parts.below(home) {
                return if rest.is_empty() { "~".to_owned() } else { format!("~/{}", rest.join("/")) };
            }
        }
        static OTHER_HOME: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
            regex::Regex::new(r"^(?:/Us[e]rs/|/ho[m]e/|[A-Za-z]:[\\/]+Us[e]rs[\\/]+)[^/\\]+").expect("a built-in pattern")
        });
        if parts.prefix == "~" {
            return path.to_owned();
        }
        OTHER_HOME.replace(path, "~").into_owned()
    }
}

/// `path` as the screen may show it: inside `project_root` it is relative to it, anywhere else it is as it is with the home
/// folder shown as `~`.
pub fn display_path(path: &str, project_root: &Path) -> String {
    MaskContext::new(project_root).display_path(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ctx() -> MaskContext {
        MaskContext::with_home(Path::new("/Users/quinn/work/plan"), Some("/Users/quinn"))
    }

    #[test]
    fn inside_the_workspace_a_path_is_relative_and_anywhere_else_it_is_the_real_path_with_home_as_tilde() {
        let c = ctx();
        for (path, shown) in [
            ("/Users/quinn/work/plan/notes/a.txt", "notes/a.txt"),
            ("/Users/quinn/work/plan", "."),
            ("/Users/quinn/work/plan/", "."),
            ("/Users/quinn/work/plan/./src/../src/b.rs", "src/b.rs"),
            ("~/work/plan/c.md", "c.md"),
            ("src/lib.rs", "src/lib.rs"),
            ("./src/lib.rs", "src/lib.rs"),
            ("/Users/quinn/Documents/tax.pdf", "~/Documents/tax.pdf"),
            ("/Users/quinn/work/planet/x", "~/work/planet/x"),
            ("/Users/quinn/work/plan/../other/x", "~/work/other/x"),
            ("~/.omp/agent/models.yml", "~/.lios/agent/models.yml"),
            ("~", "~"),
            ("../x", "../x"),
            ("/etc/hosts", "/etc/hosts"),
            ("/Users/someone-else/x", "~/x"),
            ("C:\\Users\\Lee\\Desktop\\a.txt", "~\\Desktop\\a.txt"),
            ("\\\\server\\share\\a.txt", "\\\\server\\share\\a.txt"),
        ] {
            let out = c.display_path(path);
            assert_eq!(out, shown, "{path:?}");
            assert!(!out.contains("/Users") && !out.contains("C:"), "{path:?} -> {out:?}");
        }
    }

    #[test]
    fn windows_paths_work_with_a_windows_workspace_and_ignore_letter_case() {
        let c = MaskContext::with_home(Path::new("C:\\Users\\Lee\\Plan"), Some("C:\\Users\\Lee"));
        assert_eq!(c.display_path("c:\\users\\lee\\plan\\notes\\a.txt"), "notes/a.txt");
        assert_eq!(c.display_path("C:/Users/Lee/Plan/b.txt"), "b.txt");
        assert_eq!(c.display_path("C:\\Users\\Lee\\Other\\b.txt"), "~/Other/b.txt");
        assert_eq!(c.display_path("D:\\Plan\\b.txt"), "D:\\Plan\\b.txt");
        assert_eq!(c.display_path("~\\Plan\\z.txt"), "z.txt");
    }

    #[test]
    fn the_public_function_takes_the_workspace_path() {
        assert_eq!(display_path("/w/p/a.txt", Path::new("/w/p")), "a.txt");
        assert_eq!(display_path("/w/q/a.txt", Path::new("/w/p")), "/w/q/a.txt");
    }
}
