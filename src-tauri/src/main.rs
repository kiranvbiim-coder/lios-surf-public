#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // The search reads each PDF, .doc and .xls in a run of this program of its own, which it can end (inside.rs).
    let mut given = std::env::args_os().skip(1);
    if given.next().is_some_and(|a| a == lios_desktop_lib::READ_FILE)
        && let Some(path) = given.next()
    {
        lios_desktop_lib::read_file(std::path::Path::new(&path));
    }
    // First of all: these are read when the window system starts, and nothing else runs yet.
    lios_desktop_lib::window_chrome::before_start();
    lios_desktop_lib::run()
}
