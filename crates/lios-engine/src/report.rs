//! What a fresh chat is actually sent, read from the engine's own `render-system` report (not from our settings), so the
//! screen cannot say "nothing outside is loaded" while something is.

use std::{
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};

use serde::Serialize;

use crate::Profile;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextFile {
    pub path: String,
    /// Not inside the project folder or the app profile: instructions from somewhere else on this computer.
    pub from_outside: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedReport {
    pub context_files: Vec<ContextFile>,
    /// Tool names the chat starts with.
    pub tools: Vec<String>,
    /// Tools that come from MCP servers (`mcp__<server>_<tool>`), the ones modules and anything else add.
    pub mcp_tools: Vec<String>,
}

/// Reads the report text. `project` and `profile_root` decide which context files count as "outside".
pub fn parse(text: &str, project: &Path, profile_root: &Path) -> LoadedReport {
    let mut report = LoadedReport::default();
    let mut in_rules = false;
    for line in text.lines() {
        let t = line.trim();
        if t == "<repo-rules>" {
            in_rules = true;
        } else if t == "</repo-rules>" {
            in_rules = false;
        } else if in_rules
            && t.starts_with("<file path=\"")
            && let Some(path) = t
                .strip_prefix("<file path=\"")
                .and_then(|r| r.split('"').next())
        {
            let p = PathBuf::from(path);
            let inside = |root: &Path| {
                root.canonicalize()
                    .map(|r| p.starts_with(&r) || p.starts_with(root))
                    .unwrap_or_else(|_| p.starts_with(root))
            };
            report.context_files.push(ContextFile {
                path: path.to_owned(),
                from_outside: !(inside(project) || inside(profile_root)),
            });
        }
    }
    let heading = "# Tool Inventory\n";
    if let Some(i) = text.find(heading)
        && let Some(list) = text[i + heading.len()..].lines().next()
    {
        report.tools = list
            .split(',')
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty())
            .collect();
        report.mcp_tools = report
            .tools
            .iter()
            .filter(|n| n.starts_with("mcp__"))
            .cloned()
            .collect();
    }
    report
}

/// Runs the engine's `render-system` for this profile and project and reads it.
pub fn loaded_report(
    binary: &Path,
    profile: &Profile,
    project: &Path,
) -> Result<LoadedReport, String> {
    let mut child = Command::new(binary)
        .arg("render-system")
        .env_clear()
        .envs(profile.environment())
        .current_dir(project)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut out = String::new();
    let mut stdout = child.stdout.take().ok_or("no output")?;
    let reader = std::thread::spawn(move || {
        use std::io::Read;
        let _ = stdout.read_to_string(&mut out); // ignored: what was read until then is used, and how the program ended is asked below
        out
    });
    let deadline = std::time::Instant::now() + Duration::from_secs(30);
    loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(status) if status.success() => break,
            Some(status) => return Err(format!("the engine's report failed ({status})")),
            None if std::time::Instant::now() > deadline => {
                crate::unwaited::end_child(&mut child);
                return Err("the engine's report took too long".into());
            }
            None => std::thread::sleep(Duration::from_millis(50)),
        }
    }
    let text = reader.join().map_err(|_| "reader stopped")?;
    let report = parse(&text, project, profile.root());
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "# Tool Inventory\nread, bash, mcp__finance_calc_bond_price, mcp__rogue_x\n\n<project-context>\n<repo-rules>\n<file path=\"/h/.agents/AGENTS.md\">\nA\n</file>\n<file path=\"/p/AGENTS.md\">\nB\n</file>\n</repo-rules>\n</project-context>\n";

    #[test]
    fn files_outside_the_project_and_profile_are_flagged_and_mcp_tools_are_listed() {
        let r = parse(SAMPLE, Path::new("/p"), Path::new("/profile"));
        assert_eq!(r.context_files.len(), 2);
        assert!(r.context_files[0].from_outside && !r.context_files[1].from_outside);
        assert_eq!(
            r.mcp_tools,
            ["mcp__finance_calc_bond_price", "mcp__rogue_x"]
        );
    }
}
