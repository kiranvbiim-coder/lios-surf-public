//! Looking at files inside a project. Every path from the view is confined to the project folder, symlinks included.

use std::path::{Component, Path, PathBuf};

use serde::Serialize;

const MAX_ENTRIES: usize = 2000;
const MAX_TEXT_BYTES: u64 = 512 * 1024;
const MAX_IMAGE_BYTES: u64 = 8 * 1024 * 1024;

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified: u64,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Preview {
    Text { text: String, truncated: bool },
    Image { mime: String, base64: String },
    Unsupported { reason: String, size: u64 },
}

pub(crate) const SKIP: [&str; 6] = ["node_modules", "target", ".git", "dist", "build", ".venv"];

/// Paths in the project whose names match `query` (letters in order, any case), best first. Skips hidden and heavy folders.
pub fn search(root: &Path, query: &str, limit: usize) -> Vec<String> {
    let needle: Vec<char> = query.to_lowercase().chars().collect();
    let mut found: Vec<(usize, String)> = Vec::new();
    let mut stack = vec![(root.to_path_buf(), 0usize)];
    let mut seen = 0usize;
    while let Some((dir, depth)) = stack.pop() {
        let Ok(read) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in read.flatten() {
            seen += 1;
            if seen > 20_000 {
                break;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') || SKIP.contains(&name.as_str()) {
                continue;
            }
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            let path = entry.path();
            let Ok(rel) = path.strip_prefix(root) else {
                continue;
            };
            let rel = rel.to_string_lossy().replace('\\', "/");
            let lower = rel.to_lowercase();
            let mut i = 0;
            for ch in lower.chars() {
                if i < needle.len() && ch == needle[i] {
                    i += 1;
                }
            }
            if i == needle.len() {
                let base = name.to_lowercase();
                let rank = if base == query.to_lowercase() {
                    0
                } else if base.starts_with(&query.to_lowercase()) {
                    1
                } else if lower.contains(&query.to_lowercase()) {
                    2
                } else {
                    3
                };
                found.push((
                    rank * 1000 + rel.len(),
                    if kind.is_dir() {
                        format!("{rel}/")
                    } else {
                        rel
                    },
                ));
            }
            if kind.is_dir() && depth < 8 {
                stack.push((path, depth + 1));
            }
        }
    }
    found.sort();
    found.into_iter().take(limit).map(|(_, p)| p).collect()
}

/// Resolves `relative` inside `root`, rejecting anything that leaves it, including through symlinks.
pub fn confine(root: &Path, relative: &str) -> Result<PathBuf, String> {
    let relative = Path::new(relative);
    if relative
        .components()
        .any(|c| !matches!(c, Component::Normal(_) | Component::CurDir))
    {
        return Err("That path is outside the project.".into());
    }
    let root = root.canonicalize().map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    let resolved = root
        .join(relative)
        .canonicalize()
        .map_err(|e| lios_engine::redact::redact(&format!("Cannot open that: {e}")))?;
    if !resolved.starts_with(&root) {
        return Err("That path is outside the project.".into());
    }
    Ok(resolved)
}

pub fn list(root: &Path, relative: &str) -> Result<Vec<Entry>, String> {
    let dir = confine(root, relative)?;
    let mut entries: Vec<Entry> = std::fs::read_dir(&dir)
        .map_err(|e| lios_engine::redact::redact(&e.to_string()))?
        .flatten()
        .filter(|entry| entry.file_name() != lios_engine::history::HISTORY_DIR) // the app's own saved steps, shown under History
        .take(MAX_ENTRIES)
        .filter_map(|entry| {
            let meta = entry.metadata().ok()?;
            let modified = meta
                .modified()
                .ok()?
                .duration_since(std::time::UNIX_EPOCH)
                .ok()?
                .as_secs();
            Some(Entry {
                name: entry.file_name().to_string_lossy().into_owned(),
                is_dir: meta.is_dir(),
                size: meta.len(),
                modified,
            })
        })
        .collect();
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

/// Documents whose first page the computer can draw (macOS: the same maker of pictures the Finder uses, in a program of its own).
const DOCUMENTS: [&str; 14] = ["pdf", "doc", "docx", "rtf", "odt", "pages", "xls", "xlsx", "ods", "numbers", "ppt", "pptx", "odp", "key"];
const MAX_DOCUMENT_BYTES: u64 = 100 * 1024 * 1024;

/// The first page of a document as a picture; `None` when it is no document, is too large, or this computer cannot draw it.
pub fn first_page(root: &Path, relative: &str) -> Result<Option<Preview>, String> {
    let file = confine(root, relative)?;
    let known = file.extension().and_then(|e| e.to_str()).is_some_and(|e| DOCUMENTS.contains(&e.to_ascii_lowercase().as_str()));
    let fits = file.metadata().is_ok_and(|m| m.is_file() && m.len() <= MAX_DOCUMENT_BYTES);
    if !known || !fits {
        return Ok(None);
    }
    Ok(drawn_first_page(&file).map(|png| Preview::Image { mime: "image/png".into(), base64: base64(&png) }))
}

#[cfg(target_os = "macos")]
fn drawn_first_page(file: &Path) -> Option<Vec<u8>> {
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNT: AtomicU64 = AtomicU64::new(0);
    // The person's own temporary folder of this computer; the picture is gone again as soon as it is read.
    let into = std::env::temp_dir().join(format!("lios-first-page-{}-{}", std::process::id(), COUNT.fetch_add(1, Ordering::Relaxed)));
    std::fs::create_dir(&into).ok()?;
    let page = draw_into(file, &into);
    let _ = std::fs::remove_dir_all(&into); // ignored: a picture in the computer's own temporary folder, which the computer clears itself
    page
}
#[cfg(target_os = "macos")]
fn draw_into(file: &Path, into: &Path) -> Option<Vec<u8>> {
    use std::{
        process::{Command, Stdio},
        time::{Duration, Instant},
    };
    // One after the other: a folder can hold hundreds, and each is a program of its own.
    static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut maker = Command::new("/usr/bin/qlmanage")
        .args(["-t", "-s", "1024", "-o"])
        .arg(into)
        .arg(file)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let end = Instant::now() + Duration::from_secs(12);
    while maker.try_wait().ok()?.is_none() {
        if Instant::now() > end {
            let _ = maker.kill(); // ignored: it can only have ended by itself just now
            let _ = maker.wait(); // ignored: there is no picture either way, and the page says so
            return None;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    let made = std::fs::read_dir(into).ok()?.flatten().next()?;
    if made.metadata().ok()?.len() > MAX_IMAGE_BYTES {
        return None;
    }
    std::fs::read(made.path()).ok()
}
#[cfg(not(target_os = "macos"))]
fn drawn_first_page(_file: &Path) -> Option<Vec<u8>> {
    None
}

pub(crate) fn image_mime(name: &str) -> Option<&'static str> {
    match name.rsplit('.').next()?.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        _ => None,
    }
}

pub(crate) fn base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for group in bytes.chunks(3) {
        let bits = group
            .iter()
            .enumerate()
            .fold(0u32, |bits, (i, &b)| bits | u32::from(b) << (16 - 8 * i));
        for i in 0..4 {
            out.push(if i <= group.len() {
                ALPHABET[(bits >> (18 - 6 * i) & 0x3f) as usize] as char
            } else {
                '='
            });
        }
    }
    out
}

pub fn preview(root: &Path, relative: &str) -> Result<Preview, String> {
    let path = confine(root, relative)?;
    let meta = std::fs::metadata(&path).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    if meta.is_dir() {
        return Err("That is a folder.".into());
    }
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    if let Some(mime) = image_mime(&name) {
        if meta.len() > MAX_IMAGE_BYTES {
            return Ok(Preview::Unsupported {
                reason: "The image is too large to preview.".into(),
                size: meta.len(),
            });
        }
        let bytes = std::fs::read(&path).map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
        return Ok(Preview::Image {
            mime: mime.into(),
            base64: base64(&bytes),
        });
    }
    let mut buffer = Vec::new();
    std::io::Read::read_to_end(
        &mut std::io::Read::take(
            std::fs::File::open(&path).map_err(|e| lios_engine::redact::redact(&e.to_string()))?,
            MAX_TEXT_BYTES,
        ),
        &mut buffer,
    )
    .map_err(|e| lios_engine::redact::redact(&e.to_string()))?;
    match String::from_utf8(buffer) {
        Ok(text) => Ok(Preview::Text {
            text,
            truncated: meta.len() > MAX_TEXT_BYTES,
        }),
        Err(error) => {
            // A cut in the middle of a multi-byte character is still text.
            let valid = error.utf8_error().valid_up_to();
            if meta.len() > MAX_TEXT_BYTES && error.as_bytes().len() - valid < 4 {
                let text = String::from_utf8_lossy(&error.as_bytes()[..valid]).into_owned();
                return Ok(Preview::Text {
                    text,
                    truncated: true,
                });
            }
            Ok(Preview::Unsupported {
                reason: "This kind of file has no preview yet.".into(),
                size: meta.len(),
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project() -> PathBuf {
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!("lios-files-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        std::fs::create_dir_all(dir.join(lios_engine::history::HISTORY_DIR)).unwrap();
        std::fs::write(dir.join("a.txt"), "hello").unwrap();
        std::fs::write(dir.join("sub/b.md"), "# b").unwrap();
        std::fs::write(dir.join("bin.dat"), [0u8, 159, 146, 150]).unwrap();
        std::fs::write(dir.join("pic.png"), [137u8, 80, 78, 71]).unwrap();
        dir
    }

    #[test]
    fn lists_folders_first_and_previews_text_images_and_unknown_binaries() {
        let root = project();
        let names: Vec<_> = list(&root, "")
            .unwrap()
            .into_iter()
            .map(|e| (e.name, e.is_dir))
            .collect();
        assert_eq!(names[0], ("sub".to_owned(), true));
        assert!(names.iter().all(|(name, _)| name != lios_engine::history::HISTORY_DIR), "the saved steps are not files of the person's");
        assert!(names.contains(&("a.txt".to_owned(), false)));
        assert_eq!(
            preview(&root, "a.txt").unwrap(),
            Preview::Text {
                text: "hello".into(),
                truncated: false
            }
        );
        assert!(matches!(
            preview(&root, "pic.png").unwrap(),
            Preview::Image { .. }
        ));
        assert!(matches!(
            preview(&root, "bin.dat").unwrap(),
            Preview::Unsupported { .. }
        ));
        assert_eq!(list(&root, "sub").unwrap().len(), 1);
    }

    #[test]
    fn nothing_outside_the_project_can_be_reached() {
        let root = project();
        let outside = root
            .parent()
            .unwrap()
            .join(format!("lios-outside-{}", std::process::id()));
        std::fs::write(&outside, "secret").unwrap();
        for bad in ["../x", "sub/../../x", "/etc/passwd", "sub/../..", ".."] {
            assert!(
                preview(&root, bad).is_err() && list(&root, bad).is_err(),
                "{bad}"
            );
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&outside, root.join("link.txt")).unwrap();
            std::os::unix::fs::symlink(root.parent().unwrap(), root.join("linkdir")).unwrap();
            assert!(
                preview(&root, "link.txt").is_err(),
                "a symlink out of the project must not be followed"
            );
            assert!(list(&root, "linkdir").is_err());
        }
        let _ = std::fs::remove_file(outside);
    }

    #[test]
    fn large_text_is_cut_and_marked() {
        let root = project();
        std::fs::write(root.join("big.txt"), "é".repeat(400_000)).unwrap();
        let Preview::Text { text, truncated } = preview(&root, "big.txt").unwrap() else {
            panic!("text expected")
        };
        assert!(truncated && text.len() as u64 <= MAX_TEXT_BYTES);
    }
}

#[cfg(test)]
mod search_tests {
    use super::*;
    #[test]
    fn finds_files_by_letters_in_order_and_skips_heavy_folders() {
        let dir = std::env::temp_dir().join(format!("lios-search-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("src/deep")).unwrap();
        std::fs::create_dir_all(dir.join("node_modules/x")).unwrap();
        std::fs::write(dir.join("src/report.txt"), "").unwrap();
        std::fs::write(dir.join("src/deep/rp.md"), "").unwrap();
        std::fs::write(dir.join("node_modules/x/report.js"), "").unwrap();
        let hits = search(&dir, "report", 10);
        assert_eq!(hits, vec!["src/report.txt".to_string()]);
        assert_eq!(
            search(&dir, "rp", 10)[0],
            "src/deep/rp.md",
            "an exact file name ranks first"
        );
        assert!(search(&dir, "", 10).len() >= 2);
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod first_page_tests {
    use super::*;

    #[test]
    fn only_a_document_of_the_project_is_drawn() {
        let dir = std::env::temp_dir().join(format!("lios-first-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("inside/folder.pdf")).unwrap();
        std::fs::write(dir.join("inside/notes.txt"), "words").unwrap();
        std::fs::write(dir.join("outside.pdf"), "%PDF-1.4").unwrap();
        // A real page, as small as one can be, and one that is no PDF at all.
        let page = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 300]>>endobj\ntrailer<</Root 1 0 R>>\n";
        std::fs::write(dir.join("inside/-t report.PDF"), page).unwrap();
        std::fs::write(dir.join("inside/broken.docx"), "not a document").unwrap();
        let root = dir.join("inside");
        assert!(first_page(&root, "../outside.pdf").is_err());
        assert_eq!(first_page(&root, "notes.txt"), Ok(None));
        assert_eq!(first_page(&root, "folder.pdf"), Ok(None));
        // It may be drawn or not, but it never fails the row.
        assert!(first_page(&root, "broken.docx").is_ok());
        let drawn = first_page(&root, "-t report.PDF").unwrap();
        if cfg!(target_os = "macos") {
            assert!(matches!(&drawn, Some(Preview::Image { mime, base64 }) if mime == "image/png" && base64.starts_with("iVBOR")), "{drawn:?}");
        } else {
            assert_eq!(drawn, None);
        }
        let left = std::fs::read_dir(std::env::temp_dir()).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with(&format!("lios-first-page-{}-", std::process::id()))).count();
        assert_eq!(left, 0, "a picture was left in the temporary folder");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
