//! A scripted data migration for host tests; never shipped. `fake-migrate <mode>`: `ok` records what it was told and
//! rewrites the data; `half-then-fail` damages the data and exits 7 saying why on stderr; `hang` never finishes.

use std::{env, fs, path::PathBuf, thread, time::Duration};

fn main() {
    let mode = env::args().nth(1).unwrap_or_else(|| "ok".into());
    let data = PathBuf::from(env::var("LIOS_MODULE_DATA").expect("LIOS_MODULE_DATA is set"));
    match mode.as_str() {
        "ok" => {
            let told = format!(
                "from={} to={} id={}",
                env::var("LIOS_FROM_VERSION").unwrap_or_default(),
                env::var("LIOS_TO_VERSION").unwrap_or_default(),
                env::var("LIOS_MODULE_ID").unwrap_or_default()
            );
            fs::write(data.join("migrated.txt"), told).unwrap();
            fs::write(data.join("state.txt"), "v2-format").unwrap();
        }
        "half-then-fail" => {
            fs::write(data.join("state.txt"), "half-migrated").unwrap();
            let _ = fs::remove_file(data.join("keep.txt"));
            eprintln!("boom: cannot convert the old records");
            std::process::exit(7);
        }
        "hang" => loop {
            thread::sleep(Duration::from_secs(60));
        },
        other => panic!("unknown mode {other}"),
    }
}
