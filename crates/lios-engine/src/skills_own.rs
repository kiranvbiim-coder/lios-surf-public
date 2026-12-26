//! The person's own skills: a folder with a `SKILL.md` kept for every project of this person (`user`) or inside one project. The engine loads
//! them from its own skills folders (measured on the pinned engine: `config/agent/skills/<name>/SKILL.md` and `<project>/.omp/skills/<name>/`);
//! these functions list them, copy a chosen folder in, and remove one. Whether a skill is on is the engine's setting `skills.ignoredSkills`.

use std::{
    fs,
    path::{Path, PathBuf},
};

use serde::Serialize;

use crate::{mcp_servers::Scope, redact::redact};

const MAX_BYTES: u64 = 5 * 1024 * 1024;
const MAX_FILES: usize = 500;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnSkill {
    pub name: String,
    pub scope: Scope,
    pub description: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum SkillError {
    NoSkillFile,
    BadName,
    Exists,
    TooBig,
    Missing,
    Io(String),
}

impl std::fmt::Display for SkillError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::NoSkillFile => "That folder has no SKILL.md file, so it is not a skill.",
            Self::BadName => "A skill's name uses letters, numbers, dashes and underscores only.",
            Self::Exists => "A skill with that name is already there.",
            Self::TooBig => "That folder is too big to be a skill (5 MB, 500 files at most).",
            Self::Missing => "That skill is no longer there.",
            Self::Io(e) => return write!(f, "The skill could not be changed: {e}"),
        })
    }
}

fn io(e: impl std::fmt::Display) -> SkillError {
    SkillError::Io(redact(&e.to_string()))
}

pub fn user_dir(profile_root: &Path) -> PathBuf {
    profile_root.join("config/agent/skills")
}

pub fn project_dir(project: &Path) -> PathBuf {
    project.join(".omp/skills")
}

/// `name` and `description` from the front matter of a SKILL.md.
pub(crate) fn front_matter(text: &str) -> (Option<String>, String) {
    let mut lines = text.lines();
    if lines.next().map(str::trim) != Some("---") {
        return (None, String::new());
    }
    let (mut name, mut description) = (None, String::new());
    for line in lines {
        if line.trim() == "---" {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            let v = v.trim().trim_matches(['"', '\'']).to_owned();
            match k.trim() {
                "name" => name = Some(v),
                "description" => description = v,
                _ => {}
            }
        }
    }
    (name, description)
}

pub(crate) fn valid_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 64 && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

pub fn list_dir(dir: &Path, scope: Scope) -> Vec<OwnSkill> {
    let Ok(entries) = fs::read_dir(dir) else { return Vec::new() };
    let mut out: Vec<OwnSkill> = entries
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter_map(|e| {
            let text = read_text(&e.path().join("SKILL.md")).ok()?;
            let (name, description) = front_matter(&text);
            Some(OwnSkill { name: name.unwrap_or_else(|| e.file_name().to_string_lossy().into_owned()), scope, description: redact(&description) })
        })
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

fn copy_tree(from: &Path, to: &Path, files: &mut usize, bytes: &mut u64) -> Result<(), SkillError> {
    fs::create_dir_all(to).map_err(io)?;
    for entry in fs::read_dir(from).map_err(io)?.flatten() {
        let name = entry.file_name();
        if name == ".git" || name == ".DS_Store" {
            continue;
        }
        let kind = entry.file_type().map_err(io)?;
        if !kind.is_dir() && !kind.is_file() {
            continue; // never follows a link out of the folder, and never waits for a pipe
        }
        if kind.is_dir() {
            copy_tree(&entry.path(), &to.join(&name), files, bytes)?;
        } else {
            *files += 1;
            *bytes += entry.metadata().map_err(io)?.len();
            if *files > MAX_FILES || *bytes > MAX_BYTES {
                return Err(SkillError::TooBig);
            }
            fs::copy(entry.path(), to.join(&name)).map_err(io)?;
        }
    }
    Ok(())
}

/// The text of a skill or a helper. The engine loads one with a byte that is no text all the same, so the person has to see it too.
pub(crate) fn read_text(file: &Path) -> std::io::Result<String> {
    Ok(String::from_utf8(fs::read(file)?).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned()))
}

/// Copies the folder `source` (it must hold a SKILL.md) into `dest_dir` and returns the skill's name (from its front matter, else the folder's).
pub fn add_from_folder(dest_dir: &Path, source: &Path) -> Result<String, SkillError> {
    let text = read_text(&source.join("SKILL.md")).map_err(|_| SkillError::NoSkillFile)?;
    let folder = source.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let name = front_matter(&text).0.unwrap_or(folder);
    if !valid_name(&name) {
        return Err(SkillError::BadName);
    }
    let target = dest_dir.join(&name);
    if target.exists() {
        return Err(SkillError::Exists);
    }
    let (mut files, mut bytes) = (0, 0);
    if let Err(e) = copy_tree(source, &target, &mut files, &mut bytes) {
        crate::unwaited::clear_scratch(&target);
        return Err(e);
    }
    Ok(name)
}

pub fn remove(dest_dir: &Path, name: &str) -> Result<(), SkillError> {
    if !valid_name(name) {
        return Err(SkillError::BadName);
    }
    let target = dest_dir.join(name);
    if !target.join("SKILL.md").is_file() {
        return Err(SkillError::Missing);
    }
    fs::remove_dir_all(target).map_err(io)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("lios-skills-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn skill(dir: &Path, folder: &str, body: &str) -> PathBuf {
        let d = dir.join(folder);
        fs::create_dir_all(d.join("scripts")).unwrap();
        fs::write(d.join("SKILL.md"), body).unwrap();
        fs::write(d.join("scripts/run.sh"), "echo hi").unwrap();
        d
    }

    #[test]
    fn a_chosen_folder_becomes_a_skill_is_listed_with_its_words_and_can_be_removed() {
        let (src, dest) = (scratch("src"), scratch("dest").join("skills"));
        let folder = skill(&src, "my-download", "---\nname: bond-pricing\ndescription: \"Use when pricing a bond. Key sk-proj-abcdefghijklmnopqrstuvwxyz012345\"\n---\nBody\n");
        fs::create_dir_all(folder.join(".git")).unwrap();
        fs::write(folder.join(".git/config"), "x").unwrap();
        assert_eq!(add_from_folder(&dest, &folder).unwrap(), "bond-pricing", "the name comes from the front matter");
        assert!(dest.join("bond-pricing/scripts/run.sh").is_file() && !dest.join("bond-pricing/.git").exists());
        let rows = list_dir(&dest, Scope::User);
        assert_eq!(rows.len(), 1);
        assert!(rows[0].description.starts_with("Use when pricing a bond") && !rows[0].description.contains("sk-proj-abcdef"), "{rows:?}");
        assert_eq!(add_from_folder(&dest, &folder), Err(SkillError::Exists));
        remove(&dest, "bond-pricing").unwrap();
        assert!(list_dir(&dest, Scope::User).is_empty());
        assert_eq!(remove(&dest, "bond-pricing"), Err(SkillError::Missing));
        assert_eq!(remove(&dest, "../x"), Err(SkillError::BadName));
    }

    #[test]
    fn a_folder_without_a_skill_file_a_bad_name_or_a_huge_one_is_refused_and_leaves_nothing_behind() {
        let (src, dest) = (scratch("bad-src"), scratch("bad-dest").join("skills"));
        let empty = src.join("empty");
        fs::create_dir_all(&empty).unwrap();
        assert_eq!(add_from_folder(&dest, &empty), Err(SkillError::NoSkillFile));
        let odd = skill(&src, "odd", "---\nname: ../../escape\n---\n");
        assert_eq!(add_from_folder(&dest, &odd), Err(SkillError::BadName));
        let big = skill(&src, "big", "---\nname: big\n---\n");
        fs::write(big.join("blob.bin"), vec![0u8; (MAX_BYTES + 1) as usize]).unwrap();
        assert_eq!(add_from_folder(&dest, &big), Err(SkillError::TooBig));
        assert!(!dest.join("big").exists(), "a half-copied skill is removed");
        let plain = skill(&src, "plain-name", "no front matter at all");
        assert_eq!(add_from_folder(&dest, &plain).unwrap(), "plain-name", "the folder's name when there is no front matter");
    }
}
