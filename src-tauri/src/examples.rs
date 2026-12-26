//! F67: the folder of an example job: made-up files the window hands over, written into a new folder `Documents/LiOS-Surf examples/<name>`
//! (`<name> 2` and so on when one is there), so nothing of the person's is ever written over.

use std::{
    io::Write as _,
    path::{Component, Path, PathBuf},
};

#[derive(serde::Deserialize)]
pub struct Sample {
    name: String,
    content: String,
}

/// One plain name: no folders, no `..`, nothing hidden.
fn plain(name: &str) -> bool {
    let mut parts = Path::new(name).components();
    matches!((parts.next(), parts.next()), (Some(Component::Normal(_)), None)) && !name.starts_with('.') && !name.contains(['/', '\\'])
}

pub fn write(documents: &Path, name: &str, files: &[Sample]) -> std::io::Result<PathBuf> {
    if !plain(name) || !files.iter().all(|f| plain(&f.name)) {
        return Err(std::io::Error::other("not a plain file name"));
    }
    let all = documents.join("LiOS-Surf examples");
    std::fs::create_dir_all(&all)?;
    let folder = (1..100).map(|n| if n == 1 { all.join(name) } else { all.join(format!("{name} {n}")) }).find_map(|folder| match std::fs::create_dir(&folder) {
        Ok(()) => Some(Ok(folder)),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => None,
        Err(e) => Some(Err(e)),
    });
    let folder = folder.unwrap_or_else(|| Err(std::io::Error::other("there are too many folders of this example")))?;
    for file in files {
        std::fs::OpenOptions::new().write(true).create_new(true).open(folder.join(&file.name))?.write_all(file.content.as_bytes())?;
    }
    Ok(folder)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_that_is_there_stays_and_no_name_leaves_it() {
        let documents = std::env::temp_dir().join(format!("lios-examples-{}", std::process::id()));
        let sample = |name: &str, content: &str| Sample { name: name.into(), content: content.into() };
        let folder = write(&documents, "Bills", &[sample("a.csv", "made up")]).unwrap();
        std::fs::write(folder.join("a.csv"), "the person changed it").unwrap();
        let second = write(&documents, "Bills", &[sample("a.csv", "made up")]).unwrap();
        assert_eq!(second.file_name().unwrap(), "Bills 2");
        assert_eq!(std::fs::read_to_string(folder.join("a.csv")).unwrap(), "the person changed it");
        assert_eq!(std::fs::read_to_string(second.join("a.csv")).unwrap(), "made up");
        for bad in ["../x", "a/b", ".hidden", "", "/etc/passwd"] {
            assert!(write(&documents, "Bills", &[sample(bad, "x")]).is_err(), "{bad}");
            assert!(write(&documents, bad, &[]).is_err(), "{bad}");
        }
        std::fs::remove_dir_all(&documents).unwrap();
    }
}
