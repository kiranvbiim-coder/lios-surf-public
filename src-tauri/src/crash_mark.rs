//! Whether LiOS-Surf was closed properly the last time (F57). A mark is written at the start and taken away at an ordinary end; one that is still
//! there at the next start means a crash, a forced end or a computer switched off. It is said once, the support file is offered, nothing is sent.
//! A fault inside the program also writes its own line into the app's log, which the support file carries (cleaned there).

use std::{
    fs,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};

use tauri::{AppHandle, Manager};

static FAILED: AtomicBool = AtomicBool::new(false);

fn mark(data_dir: &Path) -> PathBuf {
    data_dir.join("running")
}

/// Leaves the mark and answers whether the one of a run before was still there.
fn started(data_dir: &Path) -> bool {
    let was = mark(data_dir).exists();
    lios_engine::unwaited::or_log("leave the mark of this run", fs::create_dir_all(data_dir).and_then(|()| fs::write(mark(data_dir), b"")));
    was
}

pub fn at_start(data_dir: &Path) {
    FAILED.store(started(data_dir), Ordering::SeqCst);
    let (dir, before) = (data_dir.to_owned(), std::panic::take_hook());
    std::panic::set_hook(Box::new(move |fault| {
        lios_engine::support::note(&dir, &format!("the app hit a fault: {fault}"));
        before(fault);
    }));
}

pub fn ended(app: &AppHandle) {
    if let Ok(dir) = app.path().app_local_data_dir() {
        lios_engine::unwaited::or_log("take the mark of this run away", fs::remove_file(mark(&dir)));
    }
}

/// Once: `true` only the first time it is asked after such a start.
#[tauri::command]
pub fn last_close_failed() -> bool {
    FAILED.swap(false, Ordering::SeqCst)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_mark_left_behind_is_seen_at_the_next_start_and_a_clean_end_leaves_none() {
        let dir = std::env::temp_dir().join(format!("lios-mark-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        assert!(!started(&dir), "the first start of all");
        assert!(started(&dir), "no clean end in between");
        fs::remove_file(mark(&dir)).unwrap();
        assert!(!started(&dir));
        fs::remove_dir_all(&dir).unwrap();
    }
}
