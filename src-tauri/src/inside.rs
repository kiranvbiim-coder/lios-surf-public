//! Words inside the files of a folder, for the search over everything: Office files old and new, PDF and plain text. Looked through when asked, on
//! this computer; nothing is kept, indexed or sent. A file with a password is named and passed over. Scanned pages and old .ppt files are not read.

use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const MAX_FILE: u64 = 10 * 1024 * 1024;
/// Of one part of an Office file, unpacked: a small file can unpack to any size.
const MAX_PART: u64 = 8 * 1024 * 1024;
const MAX_TIME: Duration = Duration::from_secs(3);
const AROUND: usize = 40;

#[derive(serde::Serialize, Debug, PartialEq)]
pub struct Inside {
    pub path: String,
    /// The words around the first place found.
    pub words: String,
}

/// What was found, and whether that is all there was to find: a search that stopped early or left a file out must not read as "nowhere".
#[derive(serde::Serialize, Debug)]
pub struct Searched {
    pub found: Vec<Inside>,
    pub all: bool,
    /// Files with a password, passed over.
    pub locked: Vec<String>,
    /// PDF files that are pictures only (scanned): no words to search.
    pub pictures: Vec<String>,
}

enum Reading {
    /// The words of a file, and whether that is all of them.
    Words(String, bool),
    Locked,
    /// A PDF without any words: its pages are pictures.
    Pictures,
    No,
}

pub fn search(root: &Path, query: &str, limit: usize) -> Searched {
    let needle = query.trim().to_lowercase();
    if needle.chars().count() < 3 {
        return Searched { found: Vec::new(), all: true, locked: Vec::new(), pictures: Vec::new() };
    }
    // A number is stored without its separators.
    let needle = if needle.chars().all(|c| c.is_ascii_digit() || c == ',' || c == '.') { needle.replace(',', "") } else { needle };
    let end = Instant::now() + MAX_TIME;
    let (mut locked, mut pictures) = (Vec::new(), Vec::new());
    let (mut found, mut stack, mut seen) = (Vec::new(), vec![(root.to_path_buf(), 0usize)], 0usize);
    let mut all = true;
    while let Some((dir, depth)) = stack.pop() {
        let Ok(read) = std::fs::read_dir(&dir) else {
            all = false;
            continue;
        };
        for entry in read.flatten() {
            seen += 1;
            if seen > 20_000 || found.len() >= limit || Instant::now() > end {
                return Searched { found, all: false, locked, pictures };
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') || crate::files::SKIP.contains(&name.as_str()) {
                continue;
            }
            // A link is neither: nothing outside the folder is read.
            let Ok(kind) = entry.file_type() else { continue };
            let path = entry.path();
            if kind.is_dir() {
                if depth < 8 {
                    stack.push((path, depth + 1));
                } else {
                    all = false;
                }
                continue;
            }
            if !kind.is_file() || !readable(&path) {
                continue;
            }
            if entry.metadata().map_or(true, |m| m.len() > MAX_FILE) {
                all = false;
                continue;
            }
            let rel = || path.strip_prefix(root).ok().map(|rel| rel.to_string_lossy().replace('\\', "/"));
            let (text, whole) = match words_of(&path, end) {
                Reading::Words(text, whole) => (text, whole),
                Reading::Locked => {
                    locked.extend(rel());
                    continue;
                }
                Reading::Pictures => {
                    pictures.extend(rel());
                    continue;
                }
                Reading::No => {
                    all = false;
                    continue;
                }
            };
            all &= whole;
            let Some(words) = around(&text, &needle) else { continue };
            let Some(path) = rel() else { continue };
            found.push(Inside { path, words });
        }
    }
    Searched { found, all, locked, pictures }
}

fn ending(path: &Path) -> String {
    path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase()
}
fn readable(path: &Path) -> bool {
    matches!(ending(path).as_str(), "txt" | "md" | "markdown" | "csv" | "docx" | "xlsx" | "pptx" | "doc" | "xls" | "pdf")
}

/// The first bytes of an old Office file, and of a new one that has a password (which is wrapped in the old container).
const OLD_OFFICE: [u8; 4] = [0xD0, 0xCF, 0x11, 0xE0];

fn words_of(path: &Path, end: Instant) -> Reading {
    let parts: fn(&str) -> bool = match ending(path).as_str() {
        "docx" => |name| name == "word/document.xml",
        "xlsx" => |name| name == "xl/sharedStrings.xml" || (name.starts_with("xl/worksheets/") && name.ends_with(".xml")),
        "pptx" => |name| name.starts_with("ppt/slides/slide") && name.ends_with(".xml"),
        // Read by a run of their own: see `apart`.
        "pdf" | "doc" | "xls" => return outside(path, end),
        _ => return std::fs::read_to_string(path).map_or(Reading::No, |text| Reading::Words(text, true)),
    };
    let zipped = || -> Option<Reading> {
        let mut zip = zip::ZipArchive::new(std::fs::File::open(path).ok()?).ok()?;
        let names: Vec<String> = zip.file_names().filter(|name| parts(name)).map(str::to_owned).collect();
        let (mut text, mut whole) = (String::new(), true);
        for name in names {
            let mut xml = Vec::new();
            let mut part = zip.by_name(&name).ok()?.take(MAX_PART + 1);
            part.read_to_end(&mut xml).ok()?;
            whole &= xml.len() as u64 <= MAX_PART;
            text_of(&String::from_utf8_lossy(&xml), &mut text);
        }
        Some(Reading::Words(text, whole))
    };
    zipped().unwrap_or_else(|| {
        let mut start = [0; 4];
        let old = std::fs::File::open(path).and_then(|mut f| f.read_exact(&mut start)).is_ok() && start == OLD_OFFICE;
        if old { Reading::Locked } else { Reading::No }
    })
}

/// The first argument of a run of this program that only reads one PDF, `.doc` or `.xls` (main.rs).
pub const READ_FILE: &str = "--lios-read-file";
/// What stands before the words such a run prints: a reader may print lines of its own.
const WORDS_FOLLOW: char = '\u{2}';
const LOCKED: i32 = 3;

/// The child's side: prints the words of one file and ends the program.
pub fn read_file(path: &Path) -> ! {
    let read = match ending(path).as_str() {
        "doc" => doc(path).unwrap_or(Reading::No),
        "xls" => xls(path),
        _ => pdf(path),
    };
    let code = match read {
        Reading::Words(text, _) => {
            use std::io::Write;
            let mut out = std::io::stdout().lock();
            if write!(out, "{WORDS_FOLLOW}{text}").and_then(|()| out.flush()).is_ok() { 0 } else { 1 }
        }
        Reading::Locked => LOCKED,
        Reading::Pictures | Reading::No => 1,
    };
    std::process::exit(code)
}

fn pdf(path: &Path) -> Reading {
    let Ok(bytes) = std::fs::read(path) else { return Reading::No };
    match pdf_extract::extract_text_from_mem(&bytes) {
        Ok(text) => Reading::Words(text, true),
        Err(_) if bytes.windows(8).any(|w| w == b"/Encrypt") => Reading::Locked,
        Err(_) => Reading::No,
    }
}

#[cfg(not(test))]
fn reader(path: &Path) -> Option<Command> {
    let mut command = Command::new(std::env::current_exe().ok()?);
    command.arg(READ_FILE).arg(path);
    Some(command)
}

/// In a test this program is the test run: the child is the one test that reads a PDF.
#[cfg(test)]
fn reader(path: &Path) -> Option<Command> {
    let mut command = Command::new(std::env::current_exe().ok()?);
    command.args(["inside::tests::the_reading_run", "--exact", "--nocapture"]).env("LIOS_TEST_READ", path);
    Some(command)
}

/// A PDF, `.doc` or `.xls` is read by a run of this program of its own, so that a damaged or endless one can take down neither the app nor the
/// search: it is ended when the search's time is up.
fn outside(path: &Path, end: Instant) -> Reading {
    let read = reader(path).map_or(Reading::No, |command| apart(command, end));
    // No letter at all in a PDF: its pages are pictures (a scan). An empty old file is only empty.
    match read {
        Reading::Words(text, _) if ending(path) == "pdf" && !text.chars().any(char::is_alphanumeric) => {
            Reading::Pictures
        }
        other => other,
    }
}

fn apart(mut command: Command, end: Instant) -> Reading {
    let Ok(mut child) = command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn() else { return Reading::No };
    let Some(out) = child.stdout.take() else { return Reading::No };
    let (said, hear) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut printed = Vec::new();
        // Words beyond the limit are left in the pipe, and the child is ended below.
        let read = out.take(MAX_PART).read_to_end(&mut printed);
        drop(said.send(read.map(|_| printed)));
    });
    let printed = hear.recv_timeout(end.saturating_duration_since(Instant::now()));
    let Ok(Ok(printed)) = printed else {
        lios_engine::unwaited::end_child(&mut child);
        return Reading::No;
    };
    let whole = (printed.len() as u64) < MAX_PART;
    if !whole {
        lios_engine::unwaited::end_child(&mut child);
    }
    let code = child.wait().ok().and_then(|status| status.code());
    let printed = String::from_utf8_lossy(&printed);
    match (code, printed.rsplit_once(WORDS_FOLLOW)) {
        (Some(LOCKED), _) => Reading::Locked,
        (code, Some((_, text))) if code == Some(0) || !whole => {
            Reading::Words(text.to_owned(), whole)
        }
        _ => Reading::No,
    }
}

/// An old Excel file: every cell as it is stored.
fn xls(path: &Path) -> Reading {
    use calamine::Reader;
    let mut book: calamine::Xls<_> = match calamine::open_workbook(path) {
        Ok(book) => book,
        Err(calamine::XlsError::Password) => return Reading::Locked,
        Err(_) => return Reading::No,
    };
    let mut text = String::new();
    for (_, sheet) in book.worksheets() {
        for row in sheet.rows() {
            for cell in row {
                let cell = cell.to_string();
                if !cell.is_empty() {
                    text.push_str(&cell);
                    text.push('\n');
                }
            }
        }
    }
    Reading::Words(text, true)
}

/// An old Word file: the pieces its table of text names (MS-DOC 2.4.1), one byte or two to a character.
fn doc(path: &Path) -> Option<Reading> {
    let mut file = cfb::open(path).ok()?;
    let mut main = Vec::new();
    file.open_stream("WordDocument").ok()?.read_to_end(&mut main).ok()?;
    let number = |bytes: &[u8], at: usize| Some(u32::from_le_bytes(bytes.get(at..at + 4)?.try_into().ok()?) as usize);
    let flags = u16::from_le_bytes(main.get(0x0A..0x0C)?.try_into().ok()?);
    if flags & 0x0100 != 0 {
        return Some(Reading::Locked);
    }
    let mut table = Vec::new();
    file.open_stream(if flags & 0x0200 != 0 { "1Table" } else { "0Table" }).ok()?.read_to_end(&mut table).ok()?;
    let (from, length) = (number(&main, 0x1A2)?, number(&main, 0x1A6)?);
    let mut pieces = table.get(from..from.checked_add(length)?)?;
    while pieces.first() == Some(&1) {
        let skip = u16::from_le_bytes(pieces.get(1..3)?.try_into().ok()?) as usize;
        pieces = pieces.get(3 + skip..)?;
    }
    let list = pieces.get(5..)?.get(..number(pieces, 1)?)?;
    let count = list.len().checked_sub(4)? / 12;
    let mut text = String::new();
    for i in 0..count {
        let characters = number(list, (i + 1) * 4)?.checked_sub(number(list, i * 4)?)?;
        let place = number(list, (count + 1) * 4 + i * 8 + 2)?;
        if place & 0x4000_0000 != 0 {
            let at = (place & 0x3FFF_FFFF) / 2;
            text.extend(main.get(at..at.checked_add(characters)?)?.iter().map(|&b| b as char));
        } else {
            let at = place;
            let two = main.get(at..at.checked_add(characters.checked_mul(2)?)?)?;
            text.extend(char::decode_utf16(two.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]]))).map(|c| c.unwrap_or(' ')));
        }
    }
    Some(Reading::Words(text.replace(['\r', '\x07'], "\n"), true))
}

/// What stands in the `t` elements (`w:t`, `a:t`, `t`), a line for each paragraph or cell, and the numbers of a sheet's cells. Runs of one word stay
/// one word.
fn text_of(xml: &str, into: &mut String) {
    // A cell of the kind `s` holds the number of a shared word, which is no number of the person's.
    let mut shared = false;
    for piece in xml.split('<').skip(1) {
        let Some((tag, text)) = piece.split_once('>') else { continue };
        let name = tag.split([' ', '\n']).next().unwrap_or_default();
        if name == "c" {
            shared = tag.contains("t=\"s\"");
        }
        if (name == "t" || name.ends_with(":t")) && !tag.ends_with('/') {
            into.push_str(&text.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&"));
        } else if name == "v" && !shared && !text.is_empty() {
            into.push_str(text);
            into.push('\n');
        } else if matches!(name, "/w:p" | "/a:p" | "/si" | "/is") {
            into.push('\n');
        }
    }
}

fn around(text: &str, needle: &str) -> Option<String> {
    for line in text.lines() {
        let lower = line.to_lowercase();
        let Some(at) = lower.find(needle) else { continue };
        let before = lower[..at].chars().count().saturating_sub(AROUND);
        return Some(line.chars().skip(before).take(needle.chars().count() + 2 * AROUND).collect::<String>().trim().to_owned());
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn office(path: &Path, part: &str, xml: &str) {
        let mut zip = zip::ZipWriter::new(std::fs::File::create(path).unwrap());
        zip.start_file(part, zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(xml.as_bytes()).unwrap();
        zip.finish().unwrap();
    }

    #[test]
    fn words_inside_documents_sheets_and_slides_are_found() {
        let root = std::env::temp_dir().join(format!("lios-inside-{}", std::process::id()));
        std::fs::create_dir_all(root.join("deep")).unwrap();
        office(&root.join("a.docx"), "word/document.xml", "<w:document><w:p><w:r><w:t>Quarterly Rev</w:t></w:r><w:r><w:t xml:space=\"preserve\">enue &amp; costs</w:t></w:r></w:p></w:document>");
        office(&root.join("deep/b.xlsx"), "xl/sharedStrings.xml", "<sst><si><t>Revenue of Pune</t></si></sst>");
        office(&root.join("c.pptx"), "ppt/slides/slide2.xml", "<p:sld><a:p><a:r><a:t>revenue plan</a:t></a:r></a:p></p:sld>");
        std::fs::write(root.join("d.md"), "no such word here").unwrap();
        std::fs::write(root.join("broken.docx"), "not a zip").unwrap();
        let searched = search(&root, "Revenue", 10);
        assert!(!searched.all, "a broken file was left out and that is said");
        let mut found = searched.found;
        found.sort_by(|a, b| a.path.cmp(&b.path));
        assert_eq!(found.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["a.docx", "c.pptx", "deep/b.xlsx"]);
        assert_eq!(found[0].words, "Quarterly Revenue & costs");
        // A tag's own name is no word of the file.
        assert!(search(&root, "sharedStrings", 10).found.is_empty());
        std::fs::remove_file(root.join("broken.docx")).unwrap();
        assert!(search(&root, "Revenue", 10).all);
        assert!(!search(&root, "Revenue", 1).all, "it stopped at the limit");
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn numbers_old_office_and_pdf_are_searched_and_a_password_is_said() {
        let root = std::env::temp_dir().join(format!("lios-inside-old-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        office(&root.join("sums.xlsx"), "xl/worksheets/sheet1.xml", "<sheetData><row><c r=\"A1\" t=\"s\"><v>73519</v></c><c r=\"B1\"><v>482150</v></c></row></sheetData>");
        assert_eq!(search(&root, "4,82,150", 10).found.len(), 1);
        assert!(search(&root, "73519", 10).found.is_empty(), "the number of a shared word is not one of the person's");
        // A new Office file with a password is wrapped in the old container.
        std::fs::write(root.join("secret.docx"), [&OLD_OFFICE[..], &[0; 600]].concat()).unwrap();
        // An old Word file of one piece, one byte to a character.
        let words = b"The lease of Kothrud ends in May.\r";
        let mut main = vec![0u8; 0x400];
        main[0x200..0x200 + words.len()].copy_from_slice(words);
        let mut clx = vec![2u8, 16, 0, 0, 0];
        for n in [0u32, words.len() as u32] {
            clx.extend(n.to_le_bytes());
        }
        clx.extend([0, 0]);
        clx.extend((0x400u32 | 0x4000_0000).to_le_bytes());
        clx.extend([0, 0]);
        main[0x1A6..0x1AA].copy_from_slice(&(clx.len() as u32).to_le_bytes());
        for (name, flags) in [("old.doc", 0u16), ("shut.doc", 0x0100)] {
            main[0x0A..0x0C].copy_from_slice(&flags.to_le_bytes());
            let mut file = cfb::create(root.join(name)).unwrap();
            file.create_stream("WordDocument").unwrap().write_all(&main).unwrap();
            file.create_stream("0Table").unwrap().write_all(&clx).unwrap();
            file.flush().unwrap();
        }
        std::fs::write(root.join("bill.pdf"), pdf_of("Invoice for Kothrud shop")).unwrap();
        std::fs::write(root.join("damaged.pdf"), "%PDF-1.4 nothing more").unwrap();
        // A damaged old sheet and old document beside good files: the good ones are still found.
        for name in ["damaged.xls", "damaged.doc"] {
            std::fs::write(root.join(name), [&OLD_OFFICE[..], &[0xFF; 700]].concat()).unwrap();
        }
        std::fs::write(root.join("scan.pdf"), pdf_of("")).unwrap();
        let searched = search(&root, "kothrud", 10);
        let mut found: Vec<_> = searched.found.iter().map(|f| f.path.as_str()).collect();
        found.sort_unstable();
        assert_eq!(found, ["bill.pdf", "old.doc"]);
        let mut locked = searched.locked;
        locked.sort();
        assert_eq!(locked, ["secret.docx", "shut.doc"]);
        assert_eq!(searched.pictures, ["scan.pdf"]);
        assert!(!searched.all, "the damaged one was left out");
        std::fs::remove_dir_all(&root).unwrap();
    }

    /// A small whole PDF of one page with these words.
    fn pdf_of(words: &str) -> Vec<u8> {
        let page = format!("BT /F1 12 Tf 72 720 Td ({words}) Tj ET");
        let objects = [
            "<</Type/Catalog/Pages 2 0 R>>".to_owned(),
            "<</Type/Pages/Kids[3 0 R]/Count 1>>".to_owned(),
            "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>".to_owned(),
            format!("<</Length {}>>stream\n{page}\nendstream", page.len()),
            "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>".to_owned(),
        ];
        let mut out = b"%PDF-1.4\n".to_vec();
        let mut places = Vec::new();
        for (i, object) in objects.iter().enumerate() {
            places.push(out.len());
            out.extend(format!("{} 0 obj\n{object}\nendobj\n", i + 1).bytes());
        }
        let table = out.len();
        out.extend(format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1).bytes());
        for at in places {
            out.extend(format!("{at:010} 00000 n \n").bytes());
        }
        out.extend(format!("trailer\n<</Size {}/Root 1 0 R>>\nstartxref\n{table}\n%%EOF", objects.len() + 1).bytes());
        out
    }

    #[test]
    fn the_reading_run() {
        if let Some(path) = std::env::var_os("LIOS_TEST_READ") {
            read_file(Path::new(&path));
        }
    }

    #[test]
    #[cfg(unix)]
    fn a_reader_that_never_ends_or_crashes_is_given_up_and_ended() {
        let sh = |script: &str| {
            let mut command = Command::new("/bin/sh");
            command.args(["-c", script]);
            command
        };
        let started = Instant::now();
        assert!(matches!(apart(sh("exec sleep 30"), Instant::now() + Duration::from_millis(300)), Reading::No));
        assert!(started.elapsed() < Duration::from_secs(5), "ended, not waited for");
        assert!(matches!(apart(sh("kill -ABRT $$"), Instant::now() + Duration::from_secs(5)), Reading::No));
    }
}
