//! The two tools LiOS fetches into the app's own folder after the person's yes, never installed in the system: the video tool a recording needs (ffmpeg)
//! and the hidden browser (Chrome for Testing). Version, size and SHA-256 per computer stand in `engineering/ffmpeg.lock.json` and `browser.lock.json`; a
//! file that does not match is deleted and nothing is unpacked. The engine finds the video tool because its folder stands at the end of its `PATH`, so a
//! `ffmpeg` of the person's own comes first; it is told where the browser is, and so fetches none itself (profile.rs).

use std::{
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    process::Command,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use serde::Deserialize;
use sha2::{Digest, Sha256};

const LOCK: &str = include_str!("../../../engineering/ffmpeg.lock.json");
const BROWSER_LOCK: &str = include_str!("../../../engineering/browser.lock.json");
const NOT_FETCHED: &str = "The tool could not be fetched. Nothing was kept. Try again, or go on without it.";
const WRONG: &str = "What arrived is not the file LiOS expects, so it was deleted.";
/// One fetch at a time: they share the folder the file is built in. One that waited finds the tool there.
static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());
const STOPPED: &str = "Stopped. Nothing was kept.";
const PROGRAM: &str = if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" };

#[derive(Debug, Clone, Deserialize)]
pub struct Build {
    os: String,
    arch: String,
    file: String,
    pub size: u64,
    sha256: String,
}

#[derive(Deserialize)]
struct Lock {
    version: String,
    source: String,
    builds: Vec<Build>,
}

/// The build for this computer and where it comes from; `None`: there is none ("not on this computer").
pub fn here() -> Option<(Build, String)> {
    let lock: Lock = serde_json::from_str(LOCK).ok()?;
    let build = lock.builds.into_iter().find(|b| b.os == std::env::consts::OS && b.arch == std::env::consts::ARCH)?;
    let address = format!("{}/{}", lock.source.replace("/releases/tag/", "/releases/download/"), build.file);
    Some((build, address))
}

/// The browser build for this computer, where it comes from, and where its program lies once fetched; `None`: there is none for this computer.
pub fn browser(data: &Path) -> Option<(Build, String, PathBuf)> {
    let lock: Lock = serde_json::from_str(BROWSER_LOCK).ok()?;
    let build = lock.builds.into_iter().find(|b| b.os == std::env::consts::OS && b.arch == std::env::consts::ARCH)?;
    let address = format!("{}/{}", lock.source, build.file);
    // The archive holds one folder, named like itself.
    let top = data.join("tools").join(format!("chrome-{}", lock.version)).join(Path::new(&build.file).file_stem()?);
    let program = match std::env::consts::OS {
        "macos" => "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
        "windows" => "chrome.exe",
        _ => "chrome",
    };
    Some((build, address, top.join(program)))
}

/// The folder the program is kept in, under the app's data folder.
pub fn folder(data: &Path) -> PathBuf {
    data.join("tools").join("bin")
}

/// The fetched program, when it is there.
pub fn installed(data: &Path) -> Option<PathBuf> {
    Some(folder(data).join(PROGRAM)).filter(|p| p.is_file())
}

/// Takes one of them away again: the browser (`"browser"`), else the video tool with its licence.
pub fn remove(data: &Path, tool: &str) -> io::Result<()> {
    let tools = data.join("tools");
    let gone: Vec<PathBuf> = if tool == "browser" {
        browsers(&tools)
    } else {
        vec![folder(data)]
    };
    for folder in gone {
        match fs::remove_dir_all(folder) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            other => other?,
        }
    }
    Ok(())
}

/// The folders of fetched browsers, of this pin and of earlier ones.
fn browsers(tools: &Path) -> Vec<PathBuf> {
    fs::read_dir(tools).into_iter().flatten().flatten().filter(|e| e.file_name().to_string_lossy().starts_with("chrome-")).map(|e| e.path()).collect()
}

/// Fetches, checks and unpacks. `progress` hears the bytes that arrived; `stop` ends it. Nothing is left behind when it does not succeed.
pub fn fetch(data: &Path, build: &Build, address: &str, stop: &AtomicBool, progress: impl FnMut(u64)) -> Result<PathBuf, String> {
    let _one = ONE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(there) = installed(data) {
        return Ok(there);
    }
    let work = data.join("tools").join("part");
    let done = fetch_into(&work, data, build, address, stop, progress);
    crate::unwaited::clear_scratch(&work);
    done
}

fn fetch_into(work: &Path, data: &Path, build: &Build, address: &str, stop: &AtomicBool, mut progress: impl FnMut(u64)) -> Result<PathBuf, String> {
    let failed = |_| NOT_FETCHED.to_owned();
    fs::create_dir_all(work).map_err(failed)?;
    let part = work.join(&build.file);
    download(&part, build, address, stop, &mut progress)?;
    checked(&part, build)?;
    let unpacked = work.join("unpacked");
    let (program, licence) = unpack(&part, &unpacked).map_err(|_| NOT_FETCHED.to_owned())?;
    if stop.load(Ordering::SeqCst) {
        return Err(STOPPED.into());
    }
    let into = folder(data);
    fs::create_dir_all(&into).map_err(failed)?;
    if let Some(licence) = licence {
        fs::rename(licence, into.join("ffmpeg-LICENSE.txt")).map_err(failed)?;
    }
    fs::rename(program, into.join(PROGRAM)).map_err(failed)?;
    Ok(into.join(PROGRAM))
}

/// The hidden browser: fetched, checked and only then unpacked, so that nothing unchecked is ever started. `program`: where it lies afterwards.
fn fetch_browser(data: &Path, build: &Build, address: &str, program: &Path, stop: &AtomicBool, mut progress: impl FnMut(u64)) -> Result<(), String> {
    let _one = ONE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if program.is_file() {
        return Ok(());
    }
    let tools = data.join("tools");
    let work = tools.join("part");
    let failed = |_| NOT_FETCHED.to_owned();
    let done = (|| {
        fs::create_dir_all(&work).map_err(failed)?;
        let part = work.join("browser.zip");
        download(&part, build, address, stop, &mut progress)?;
        checked(&part, build)?;
        let unpacked = work.join("unpacked");
        unpack_all(&part, &unpacked).map_err(failed)?;
        if stop.load(Ordering::SeqCst) {
            return Err(STOPPED.into());
        }
        // The pin's own folder: `tools/chrome-<version>`.
        let into = program.strip_prefix(&tools).ok().and_then(|p| p.components().next()).map(|c| tools.join(c)).ok_or_else(|| NOT_FETCHED.to_owned())?;
        for old in browsers(&tools) {
            fs::remove_dir_all(old).map_err(failed)?;
        }
        fs::rename(&unpacked, &into).map_err(failed)?;
        if program.is_file() { Ok(()) } else { Err(NOT_FETCHED.to_owned()) }
    })();
    crate::unwaited::clear_scratch(&work);
    done
}

/// The whole of a checked archive, with its links and rights to run. On a Mac the system's own tool, which keeps an app as it was signed.
fn unpack_all(archive: &Path, into: &Path) -> io::Result<()> {
    if cfg!(target_os = "macos") {
        let run = Command::new("/usr/bin/ditto").args(["-x", "-k"]).arg(archive).arg(into).status()?;
        return if run.success() { Ok(()) } else { Err(io::Error::other("it would not unpack")) };
    }
    zip::ZipArchive::new(fs::File::open(archive)?).and_then(|mut all| all.extract(into)).map_err(io::Error::other)
}

fn download(part: &Path, build: &Build, address: &str, stop: &AtomicBool, progress: &mut impl FnMut(u64)) -> Result<(), String> {
    let failed = || NOT_FETCHED.to_owned();
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(20)))
        .timeout_recv_response(Some(Duration::from_secs(30)))
        .timeout_global(Some(Duration::from_secs(30 * 60)))
        .tls_config(ureq::tls::TlsConfig::builder().unversioned_rustls_crypto_provider(provider).build())
        .build();
    let mut answer = ureq::Agent::new_with_config(config).get(address).call().map_err(|_| failed())?;
    // One byte more than the pinned size is read, so that a longer file is told from the right one.
    let mut body = answer.body_mut().with_config().limit(build.size + 1).reader();
    let mut file = fs::File::create(part).map_err(|_| failed())?;
    let (mut arrived, mut chunk) = (0u64, vec![0u8; 1 << 16]);
    loop {
        if stop.load(Ordering::SeqCst) {
            return Err(STOPPED.into());
        }
        let n = body.read(&mut chunk).map_err(|_| failed())?;
        if n == 0 {
            break;
        }
        arrived += n as u64;
        if arrived > build.size {
            return Err(WRONG.into());
        }
        file.write_all(&chunk[..n]).map_err(|_| failed())?;
        progress(arrived);
    }
    file.sync_all().map_err(|_| failed())
}

/// Is the finished file on disk the pinned one? Asked of the file that will be unpacked, not of what came over the line.
fn checked(part: &Path, build: &Build) -> Result<(), String> {
    let failed = |_| NOT_FETCHED.to_owned();
    let mut file = fs::File::open(part).map_err(failed)?;
    let (mut sum, mut size, mut chunk) = (Sha256::new(), 0u64, vec![0u8; 1 << 16]);
    loop {
        let n = file.read(&mut chunk).map_err(failed)?;
        if n == 0 {
            break;
        }
        size += n as u64;
        sum.update(&chunk[..n]);
    }
    let sum: String = sum.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if size != build.size || sum != build.sha256 {
        return Err(WRONG.into());
    }
    Ok(())
}

/// A new fetch begins with no Stop pressed. A step that only asks for the card's words leaves a pressed Stop as it is.
pub fn begins(get: bool, stop: &AtomicBool) {
    if get {
        stop.store(false, Ordering::SeqCst);
    }
}

/// The program and its licence out of the archive, nothing else of it.
fn unpack(archive: &Path, into: &Path) -> io::Result<(PathBuf, Option<PathBuf>)> {
    fs::create_dir_all(into)?;
    if archive.extension().is_some_and(|e| e == "zip") {
        let mut zip = zip::ZipArchive::new(fs::File::open(archive)?).map_err(io::Error::other)?;
        let (mut program, mut licence) = (None, None);
        for at in 0..zip.len() {
            let mut entry = zip.by_index(at).map_err(io::Error::other)?;
            // Only the two names the app looks for, under its own names: a path inside the archive is never followed.
            let (slot, name) = match entry.name().split_once('/').map(|(_, rest)| rest) {
                Some("bin/ffmpeg.exe" | "bin/ffmpeg") => (&mut program, PROGRAM),
                Some("LICENSE.txt") => (&mut licence, "LICENSE.txt"),
                _ => continue,
            };
            let to = into.join(name);
            io::copy(&mut entry, &mut fs::File::create(&to)?)?;
            *slot = Some(to);
        }
        return program.map(|p| (p, licence)).ok_or_else(|| io::Error::other("no program in it"));
    }
    // The Linux builds are `.tar.xz`: the system's own tar reads them.
    let run = Command::new("tar").arg("-xJf").arg(archive).arg("-C").arg(into).args(["--strip-components=1", "--wildcards", "--no-anchored", "bin/ffmpeg", "LICENSE.txt"]).status()?;
    let program = into.join("bin").join(PROGRAM);
    if !run.success() || !program.is_file() {
        return Err(io::Error::other("no program in it"));
    }
    Ok((program, Some(into.join("LICENSE.txt")).filter(|p| p.is_file())))
}

/// Is there a `ffmpeg`: ours, or one of the person's own in the places where installers put it. The PATH is not searched: the shipping app never looks for a
/// program there (scripts/check-release-clean.sh). One in an unusual place is not seen, and the card then comes although it need not.
fn found(data: &Path) -> bool {
    let mut places: Vec<PathBuf> = ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin", "/usr/bin"].map(PathBuf::from).into();
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        places.push(PathBuf::from(local).join("Microsoft/WinGet/Links"));
    }
    installed(data).is_some() || places.iter().any(|dir| dir.join(PROGRAM).is_file())
}

/// Is there a browser the engine will use: one the person named to it, or ours.
fn browser_there(data: &Path) -> bool {
    std::env::var_os("PUPPETEER_EXECUTABLE_PATH").is_some() || browser(data).is_none_or(|(.., program)| program.is_file())
}

/// F16: the card before a known tool is fetched: what, from where, how large. `None`: nothing to fetch (it is there, or there is none for this computer).
pub fn card(data: &Path, tool: &str) -> Option<(String, String)> {
    match tool {
        "browser" if !browser_there(data) => {
            let (build, ..) = browser(data)?;
            Some((
                "Get the hidden browser?".into(),
                format!("This step needs a browser of its own, apart from yours.\n\nWhat: Chrome for Testing\nFrom: Google (storage.googleapis.com)\nSize: {} MB to download, about 450 MB on disk\nWhere: LiOS-Surf's own folder, nothing is installed on the computer\n\nIt is checked against the expected file before it is started. You can stop it, and remove it afterwards.", build.size.div_ceil(1_000_000)),
            ))
        }
        "ffmpeg" if !found(data) => {
            let (build, address) = here()?;
            let from = address.split('/').take(5).collect::<Vec<_>>().join("/");
            Some((
                "Get the video tool?".into(),
                format!("This step needs ffmpeg, which this computer does not have.\n\nWhat: ffmpeg (LGPL)\nFrom: {from}\nSize: {} MB to download\nWhere: LiOS-Surf's own folder, nothing is installed on the computer\n\nIt is checked against the expected file before it is used. You can stop it, and remove it afterwards.", build.size.div_ceil(1_000_000)),
            ))
        }
        _ => None,
    }
}

/// Fetches the known tool after the yes. `said` hears where it stands, as the words of the `lios-tool` status.
pub fn get(data: &Path, tool: &str, stop: &AtomicBool, said: impl Fn(String)) -> Result<(), String> {
    let (what, size) = match tool {
        "browser" => ("browser", browser(data).ok_or_else(|| NOT_FETCHED.to_owned())?.0.size),
        "ffmpeg" => ("video", here().ok_or_else(|| NOT_FETCHED.to_owned())?.0.size),
        _ => return Ok(()),
    };
    let mut shown = u64::MAX;
    let progress = |got: u64| {
        let now = got * 100 / size.max(1);
        if now != shown {
            shown = now;
            said(serde_json::json!({ "what": what, "got": got, "total": size }).to_string());
        }
    };
    let done = if what == "browser" {
        browser(data).ok_or_else(|| NOT_FETCHED.to_owned()).and_then(|(build, address, program)| fetch_browser(data, &build, &address, &program, stop, progress))
    } else {
        here().ok_or_else(|| NOT_FETCHED.to_owned()).and_then(|(build, address)| fetch(data, &build, &address, stop, progress).map(drop))
    };
    // The one the engine once fetched itself, unchecked, is not used any more.
    if what == "browser" && done.is_ok() && let Some(home) = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }) {
        crate::unwaited::clear_scratch(&Path::new(&home).join(crate::profile::BASE_DIR_NAME).join("puppeteer"));
    }
    said(if done.is_ok() { serde_json::json!({ "what": what, "here": true }).to_string() } else { String::new() });
    done
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    /// Serves `body` to the next request.
    fn serve(body: Vec<u8>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/tool.zip", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut to, _) = listener.accept().unwrap();
            let _ = to.read(&mut [0; 2048]);
            write!(to, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len()).unwrap();
            let _ = to.write_all(&body);
        });
        address
    }

    fn archive() -> Vec<u8> {
        let mut out = io::Cursor::new(Vec::new());
        let mut zip = zip::ZipWriter::new(&mut out);
        for (name, words) in [("build/bin/ffmpeg.exe", "the program"), ("build/bin/ffplay.exe", "not wanted"), ("build/LICENSE.txt", "LGPL"), ("../outside", "never")] {
            zip.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(words.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
        out.into_inner()
    }

    fn build_of(body: &[u8]) -> Build {
        let sha256 = Sha256::digest(body).iter().map(|b| format!("{b:02x}")).collect();
        Build { os: String::new(), arch: String::new(), file: "tool.zip".into(), size: body.len() as u64, sha256 }
    }

    fn files_under(dir: &Path) -> Vec<String> {
        let mut all = Vec::new();
        for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
            if entry.path().is_dir() {
                all.extend(files_under(&entry.path()));
            } else {
                all.push(entry.file_name().to_string_lossy().into_owned());
            }
        }
        all.sort();
        all
    }

    #[test]
    fn only_the_pinned_file_is_unpacked_only_the_program_is_kept_and_it_can_be_taken_away() {
        let data = std::env::temp_dir().join(format!("lios-video-tool-{}", std::process::id()));
        let _ = fs::remove_dir_all(&data);
        let body = archive();
        let right = build_of(&body);
        let going = AtomicBool::new(false);

        let mut other = body.clone();
        other[40] ^= 1;
        assert_eq!(fetch(&data, &right, &serve(other), &going, |_| {}), Err(WRONG.to_owned()), "one byte differs");
        assert_eq!(fetch(&data, &right, &serve([body.clone(), vec![0]].concat()), &going, |_| {}), Err(WRONG.to_owned()), "longer");
        assert_eq!(fetch(&data, &right, &serve(body.clone()), &AtomicBool::new(true), |_| {}), Err(STOPPED.to_owned()));
        assert!(files_under(&data).is_empty() && installed(&data).is_none(), "nothing is left: {:?}", files_under(&data));

        let mut heard = 0;
        let program = fetch(&data, &right, &serve(body), &going, |n| heard = n).unwrap();
        assert_eq!(fs::read_to_string(&program).unwrap(), "the program");
        assert_eq!(heard, right.size);
        assert_eq!(files_under(&data), [PROGRAM.to_owned(), "ffmpeg-LICENSE.txt".to_owned()].into_iter().collect::<std::collections::BTreeSet<_>>().into_iter().collect::<Vec<_>>());
        assert_eq!(installed(&data), Some(program));
        remove(&data, "ffmpeg").unwrap();
        assert!(installed(&data).is_none());
        let _ = fs::remove_dir_all(&data);
    }

    #[test]
    fn a_card_names_what_from_where_and_how_large_and_none_for_a_tool_that_is_there() {
        let data = std::env::temp_dir().join(format!("lios-known-tools-{}", std::process::id()));
        let _ = fs::remove_dir_all(&data);
        let (title, text) = card(&data, "browser").expect("no browser yet");
        assert!(title.contains("hidden browser") && text.contains("From: Google") && text.contains("MB") && text.contains("checked"), "{text}");
        let (.., program) = browser(&data).unwrap();
        fs::create_dir_all(program.parent().unwrap()).unwrap();
        fs::write(&program, "x").unwrap();
        assert!(card(&data, "browser").is_none());
        fs::create_dir_all(folder(&data)).unwrap();
        fs::write(folder(&data).join(PROGRAM), "x").unwrap();
        assert!(card(&data, "ffmpeg").is_none() && card(&data, "other").is_none());
        remove(&data, "ffmpeg").unwrap();
        assert!(installed(&data).is_none() && program.is_file(), "taking the video tool away leaves the browser");
        remove(&data, "browser").unwrap();
        assert!(!program.exists());
        let _ = fs::remove_dir_all(&data);
    }

    #[test]
    fn a_browser_that_is_not_the_pinned_file_is_deleted_and_said_and_the_pinned_one_is_unpacked_whole() {
        let data = std::env::temp_dir().join(format!("lios-browser-tool-{}", std::process::id()));
        let _ = fs::remove_dir_all(&data);
        let mut out = io::Cursor::new(Vec::new());
        let mut zip = zip::ZipWriter::new(&mut out);
        for (name, words) in [("chrome-test/chrome", "the browser"), ("chrome-test/res/a.pak", "with its parts")] {
            zip.start_file(name, zip::write::SimpleFileOptions::default().unix_permissions(0o755)).unwrap();
            zip.write_all(words.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
        let body = out.into_inner();
        let right = build_of(&body);
        let program = data.join("tools/chrome-1/chrome-test/chrome");
        let going = AtomicBool::new(false);
        let mut other = body.clone();
        other[40] ^= 1;
        assert_eq!(fetch_browser(&data, &right, &serve(other), &program, &going, |_| {}), Err(WRONG.to_owned()));
        assert!(files_under(&data).is_empty(), "nothing is left: {:?}", files_under(&data));
        fetch_browser(&data, &right, &serve(body), &program, &going, |_| {}).unwrap();
        assert_eq!(fs::read_to_string(&program).unwrap(), "the browser");
        assert_eq!(files_under(&data), ["a.pak", "chrome"]);
        let _ = fs::remove_dir_all(&data);
    }

    #[test]
    fn the_file_on_disk_is_what_is_checked_and_a_second_fetch_finds_the_tool_there() {
        let data = std::env::temp_dir().join(format!("lios-video-tool-twice-{}", std::process::id()));
        let _ = fs::remove_dir_all(&data);
        fs::create_dir_all(&data).unwrap();
        let body = archive();
        let build = build_of(&body);
        // Another writer in the same file: the bytes that came over the line were right, the file is not.
        let mixed = data.join("mixed");
        fs::write(&mixed, [&body[..10], &body[..]].concat()).unwrap();
        assert_eq!(checked(&mixed, &build), Err(WRONG.to_owned()));
        let going = AtomicBool::new(false);
        let (one, two) = (serve(body.clone()), serve(body));
        std::thread::scope(|s| {
            let both = [one, two].map(|address| {
                let (data, build, going) = (&data, &build, &going);
                s.spawn(move || fetch(data, build, &address, going, |_| {}))
            });
            for one in both {
                assert_eq!(fs::read_to_string(one.join().unwrap().unwrap()).unwrap(), "the program");
            }
        });
        let _ = fs::remove_dir_all(&data);
    }

    #[test]
    fn asking_for_the_cards_words_leaves_a_pressed_stop() {
        let stop = AtomicBool::new(true);
        begins(false, &stop);
        assert!(stop.load(Ordering::SeqCst));
        begins(true, &stop);
        assert!(!stop.load(Ordering::SeqCst));
    }

    #[test]
    fn every_pin_is_whole() {
        let lock: Lock = serde_json::from_str(LOCK).unwrap();
        assert_eq!(lock.builds.len(), 4);
        for b in &lock.builds {
            assert!(b.sha256.len() == 64 && b.size > 1_000_000 && b.file.contains("-lgpl-"), "{}", b.file);
        }
    }
}
