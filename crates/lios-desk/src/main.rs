//! LiOS-Surf's desktop-control helper. It listens on a socket in a folder only this user can read, answers only the app that started it (checked by its code
//! signature and a word of this run), and does one judged step per request on the one window the person chose. The rules are in `lios-desk-rules`.
//! usage: lios-desk --socket PATH --word-file PATH      (who may command it is built in, see mac.rs)

#[cfg(target_os = "macos")]
mod mac;

#[cfg(target_os = "macos")]
fn main() {
    if let Err(why) = mac::serve() {
        eprintln!("lios-desk: {why}");
        std::process::exit(1);
    }
}

#[cfg(not(target_os = "macos"))]
fn main() {
    eprintln!("lios-desk: desktop control is built for the Mac first.");
    std::process::exit(1);
}
