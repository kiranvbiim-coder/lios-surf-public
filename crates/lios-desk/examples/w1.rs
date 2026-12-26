//! The small proof W1: does a command started below an app that may control the computer get that permission too? Run from a small app bundle that the person
//! switched on under Privacy & Security > Accessibility. It starts `/bin/bash`, which starts this program again as the grandchild, and writes what that one may do.
//! The grandchild only ASKS the system what it may do (control, screen recording); it moves and records nothing.
//! usage: w1 <result file>            (the app)      w1 --ask <result file>   (below bash)

#[cfg(target_os = "macos")]
#[link(name = "ApplicationServices", kind = "framework")]
unsafe extern "C" {
    fn AXIsProcessTrusted() -> u8;
}
#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGPreflightScreenCaptureAccess() -> u8;
}

#[cfg(target_os = "macos")]
fn main() {
    use std::io::Write;
    let mut args = std::env::args().skip(1);
    let first = args.next().unwrap_or_else(|| "/tmp/w1.txt".into());
    let trusted = || unsafe { AXIsProcessTrusted() != 0 };
    let sees = || unsafe { CGPreflightScreenCaptureAccess() != 0 };
    let note = |file: &str, line: String| {
        let _ = std::fs::OpenOptions::new().create(true).append(true).open(file).and_then(|mut f| writeln!(f, "{line}"));
    };
    if first == "--ask" {
        let file = args.next().unwrap_or_else(|| "/tmp/w1.txt".into());
        note(&file, format!("command below bash may control the computer: {}; may see the screen: {}", trusted(), sees()));
        return;
    }
    let _ = std::fs::remove_file(&first);
    note(&first, format!("the app itself may control the computer: {}; may see the screen: {}", trusted(), sees()));
    let me = std::env::current_exe().expect("own path");
    let status = std::process::Command::new("/bin/bash").args(["-c", "\"$0\" --ask \"$1\"; true"]).arg(&me).arg(&first).status();
    note(&first, format!("bash ran: {status:?}"));
}

#[cfg(not(target_os = "macos"))]
fn main() {}
