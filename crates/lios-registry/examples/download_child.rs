//! Test helper, never shipped: downloads one artifact slowly so a test can kill it part-way.
//! Usage: download_child <base url> <cache dir> <artifact url> <bytes> <sha256>
use std::sync::atomic::AtomicBool;

use lios_engine::signing::TrustStore;
use lios_registry::{Artifact, Registry};

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let registry = Registry::new(&a[1], TrustStore::new(vec![]), a[2].clone().into());
    let artifact = Artifact { url: a[3].clone(), bytes: a[4].parse().unwrap(), sha256: a[5].clone() };
    let result = registry.download(&artifact, &mut |_| {}, &AtomicBool::new(false));
    std::process::exit(if result.is_ok() { 0 } else { 1 });
}
