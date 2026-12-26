//! Two chats and one file. The first chat that changes a file has it until its turn (and its helpers) have ended; another chat's change of that file is
//! refused meanwhile, with a sentence for the AI. In memory only: after a restart or a crash every file is free. A command can write anything, and which
//! files that will be nobody knows before; those are not held.

use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, PoisonError, atomic::{AtomicU64, Ordering}},
};

/// Which chat has which file. One for the whole app.
#[derive(Debug, Default, Clone)]
pub(crate) struct Busy(Arc<Mutex<HashMap<PathBuf, u64>>>);

/// What one engine holds. It lets go when it is dropped, so an engine that dies keeps nothing.
#[derive(Default)]
pub(crate) struct Held {
    of: Option<(Busy, u64)>,
    /// The person was told of these in this turn.
    told: HashSet<PathBuf>,
}

/// One name for one file: links are followed, and where the disk makes no difference between large and small letters, neither is made here. A file that is
/// not there yet goes by its folder.
fn one_name(path: &Path) -> PathBuf {
    let real = path.canonicalize().ok().or_else(|| Some(path.parent()?.canonicalize().ok()?.join(path.file_name()?))).unwrap_or_else(|| path.to_path_buf());
    if cfg!(target_os = "linux") { real } else { PathBuf::from(real.to_string_lossy().to_lowercase()) }
}

impl Held {
    /// Takes these files for this chat, all of them or none. `Err`: another chat has this one; `true` when the person has not heard of it in this turn.
    pub fn take(&mut self, busy: &Busy, files: &[PathBuf]) -> Result<(), (PathBuf, bool)> {
        static NEXT: AtomicU64 = AtomicU64::new(1);
        let me = self.of.get_or_insert_with(|| (busy.clone(), NEXT.fetch_add(1, Ordering::SeqCst))).1;
        let names: Vec<PathBuf> = files.iter().map(|f| one_name(f)).collect();
        let mut all = busy.0.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(at) = names.iter().position(|n| all.get(n).is_some_and(|who| *who != me)) {
            return Err((files[at].clone(), self.told.insert(names[at].clone())));
        }
        all.extend(names.into_iter().map(|n| (n, me)));
        Ok(())
    }

    /// The turn has ended and no helper works any more.
    pub fn let_go(&mut self) {
        self.told.clear();
        if let Some((busy, me)) = self.of.take() {
            busy.0.lock().unwrap_or_else(PoisonError::into_inner).retain(|_, who| *who != me);
        }
    }
}

impl Drop for Held {
    fn drop(&mut self) {
        self.let_go();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_belongs_to_one_chat_until_its_turn_has_ended_whatever_it_is_called() {
        let dir = std::env::temp_dir().join(format!("lios-busy-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("in")).unwrap();
        std::fs::write(dir.join("totals.csv"), "1").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(dir.join("totals.csv"), dir.join("in/link.csv")).unwrap();
        let (busy, mut a, mut b) = (Busy::default(), Held::default(), Held::default());
        a.take(&busy, &[dir.join("totals.csv"), dir.join("new.csv")]).unwrap();
        a.take(&busy, &[dir.join("totals.csv")]).expect("its own again");
        let mut others = vec![dir.join("in/../totals.csv"), dir.join("new.csv")];
        for file in &others {
            assert_eq!(b.take(&busy, &[dir.join("free.csv"), file.clone()]).unwrap_err(), (file.clone(), true), "refused, and the person hears of it");
            assert!(!b.take(&busy, std::slice::from_ref(file)).unwrap_err().1, "once in a turn");
        }
        if cfg!(unix) {
            others.push(dir.join("in/link.csv"));
            assert!(b.take(&busy, &others[2..]).is_err(), "a link to it is the same file");
        }
        // All or none: what was free in a refused change is not held.
        a.take(&busy, &[dir.join("free.csv")]).unwrap();
        a.let_go();
        b.take(&busy, &others).expect("the turn has ended");
        drop(b);
        a.take(&busy, &others).expect("an engine that dies holds nothing");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
