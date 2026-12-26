//! The product's own licence on the REAL pinned engine with a scripted model: once it has ended (no grace period) every change is
//! refused in plain words, both when the chat starts that way and when the end day passes while a chat is open (the licence is looked
//! at again at each change, not only at the start). A valid licence changes nothing; an edited end date or a licence from another
//! signer never extends it; importing a new licence lifts the refusal at once.

mod common;

use std::sync::Once;

use common::*;
use ed25519_dalek::SigningKey;
use lios_engine::{
    UiEvent,
    govern::{PRODUCT_LAPSED_TO_AI, PRODUCT_NOT_FOUND_TO_AI},
    signing::{Licence, PRODUCT_LICENCE, hex, sign_licence},
};

const KEY_ID: &str = "lios-test-publisher";

fn key(seed: u8) -> SigningKey {
    SigningKey::from_bytes(&[seed; 32])
}

/// Debug builds of the engine also trust the keys in `LIOS_DEV_TRUST_KEYS`: this test's throwaway publisher, never the real one.
fn trust_the_test_publisher() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        // SAFETY: done once, before any engine or other thread of this test binary reads the environment.
        unsafe { std::env::set_var("LIOS_DEV_TRUST_KEYS", format!("{KEY_ID}={}", hex(&key(21).verifying_key().to_bytes()))) };
    });
}

fn licence_text(until: &str, signer: u8) -> String {
    sign_licence(
        &Licence { product: PRODUCT_LICENCE.into(), licensee: "Acme LLP".into(), issued_at: "2019-01-01".into(), not_after: until.into(), seats: None, id: None },
        &key(signer),
        KEY_ID,
    )
}

fn put(profile: &lios_engine::Profile, text: &str) {
    std::fs::create_dir_all(profile.licences_dir()).unwrap();
    std::fs::write(profile.licences_dir().join(format!("{PRODUCT_LICENCE}.lios-licence")), text).unwrap();
}

fn said(turn: &Turn) -> Vec<String> {
    turn.events.iter().filter_map(|e| match e { UiEvent::Decision { text, .. } => Some(text.clone()), _ => None }).collect()
}

fn refused(w: &World, name: &str, file: &str) {
    refused_saying(w, name, file, PRODUCT_LAPSED_TO_AI);
}

fn refused_saying(w: &World, name: &str, file: &str, sentence: &str) {
    let turn = w.run(&format!("Please TOOLCALL:write:{file}"), |d| panic!("{name}: no card for a refused change: {d:?}"));
    assert!(!w.project.join(file).exists(), "{name}: the write must not happen");
    assert_eq!(said(&turn), vec![sentence.to_owned()], "{name}: told once, in the licence sentence");
    // On the host stream the window reads, as a refusal, before and independent of anything the model says: the window shows `text` as it is.
    let sent: Vec<serde_json::Value> = turn
        .events
        .iter()
        .filter(|e| matches!(e, UiEvent::Decision { .. }))
        .map(|e| serde_json::to_value(e).unwrap())
        .collect();
    assert_eq!(sent.len(), 1, "{name}: one refusal event");
    assert_eq!(sent[0]["kind"], "decision", "{name}");
    assert!(sent[0]["outcome"].as_str().unwrap().starts_with("refused"), "{name}: {}", sent[0]);
    assert_eq!(sent[0]["text"], sentence, "{name}");
}

fn allowed(w: &World, name: &str, file: &str) {
    w.permissions.act_on_its_own(true);
    w.run(&format!("Please TOOLCALL:write:{file}"), |d| panic!("{name}: acting on its own asks nothing: {d:?}"));
    assert!(w.project.join(file).exists(), "{name}: the write must happen");
}

#[test]
fn an_ended_product_licence_makes_a_chat_that_starts_read_only() {
    trust_the_test_publisher();
    let Some(w) = world("plic-start", false, |profile, _, _| put(profile, &licence_text("2020-01-01", 21))) else { return };
    refused(&w, "ended before the chat started", "a.txt");
    w.finish();
}

#[test]
fn a_licence_that_ends_while_a_chat_is_open_stops_the_next_change_and_a_new_one_lifts_it() {
    trust_the_test_publisher();
    let Some(w) = world("plic-mid", false, |profile, _, _| put(profile, &licence_text("2099-12-31", 21))) else { return };
    allowed(&w, "valid licence", "before.txt");
    // The end day passes while the chat is open (nothing is told to the engine or the permissions: the file on disk is all that changes).
    put(&w.profile, &licence_text("2020-01-01", 21));
    refused(&w, "ended mid-chat", "after.txt");
    // A new licence is imported, as the app does it, and the host refreshes what it knows.
    let fresh = w.root.join("new.lios-licence");
    std::fs::write(&fresh, licence_text("2099-12-31", 21)).unwrap();
    w.profile.import_licence(&fresh, &lios_engine::signing::TrustStore::builtin()).unwrap();
    w.permissions.set_governance(w.profile.governance());
    allowed(&w, "after a new licence", "renewed.txt");
    w.finish();
}

/// The engine remembers "Approve for this session" and may then stop asking at all. A licence that ends after such a yes must still make the next change
/// read-only: the host refuses it, whether the engine asks again or not, and the file is not written.
#[test]
fn a_session_wide_yes_does_not_outlive_the_product_licence() {
    trust_the_test_publisher();
    let Some(w) = world("plic-session", false, |profile, _, _| put(profile, &licence_text("2099-12-31", 21))) else { return };
    w.permissions.act_on_its_own(false);
    let first = w.run("Please TOOLCALL:write:one.txt", |_| lios_engine::DialogAnswer::Value { value: "Approve write for this session".into() });
    assert_eq!(first.dialogs.len(), 1, "asked once, in Asking mode");
    assert!(w.project.join("one.txt").exists(), "the yes approves the change");
    // The end day passes while the chat is open.
    put(&w.profile, &licence_text("2020-01-01", 21));
    let turn = w.run("Please TOOLCALL:write:two.txt", |d| panic!("no card for a change the licence no longer allows: {d:?}"));
    assert!(!w.project.join("two.txt").exists(), "the engine's session grant must not write after the licence ended");
    assert_eq!(said(&turn), vec![PRODUCT_LAPSED_TO_AI.to_owned()], "told once, in the licence sentence: {:?}", turn.events);
    w.finish();
}

#[test]
fn an_edited_end_date_or_another_signer_never_extends_an_ended_product_licence() {
    trust_the_test_publisher();
    let ended = licence_text("2020-01-01", 21);
    let envelope: serde_json::Value = serde_json::from_str(&ended).unwrap();
    let mut edited = envelope.clone();
    edited["payload"] = envelope["payload"].as_str().unwrap().replace("2020-01-01", "2099-12-31").into();
    let Some(w) = world("plic-tamper", false, |profile, _, _| put(profile, &edited.to_string())) else { return };
    refused(&w, "edited end date at start", "a.txt");
    put(&w.profile, &licence_text("2099-12-31", 22));
    refused(&w, "signed by a key the app does not hold", "b.txt");
    w.finish();
}

fn import(w: &World, until: &str) {
    let fresh = w.root.join("imported.lios-licence");
    std::fs::write(&fresh, licence_text(until, 21)).unwrap();
    w.profile.import_licence(&fresh, &lios_engine::signing::TrustStore::builtin()).unwrap();
    w.permissions.set_governance(w.profile.governance());
}

#[test]
fn deleting_the_licence_file_after_it_was_imported_does_not_lift_the_read_only_lock() {
    trust_the_test_publisher();
    let Some(w) = world("plic-gone", false, |profile, _, outside| {
        let first = outside.join("first.lios-licence");
        std::fs::write(&first, licence_text("2099-12-31", 21)).unwrap();
        profile.import_licence(&first, &lios_engine::signing::TrustStore::builtin()).unwrap();
    }) else { return };
    let file = w.profile.licences_dir().join(format!("{PRODUCT_LICENCE}.lios-licence"));
    let record = w.profile.licences_dir().join(lios_engine::licence_record::RECORD_FILE);
    assert!(record.exists(), "the import left the host's record");
    allowed(&w, "valid licence", "before.txt");
    // It ends; then the file is deleted so there is "no licence" to be out of date.
    put(&w.profile, &licence_text("2020-01-01", 21));
    refused(&w, "ended", "a.txt");
    std::fs::remove_file(&file).unwrap();
    refused_saying(&w, "file deleted", "b.txt", PRODUCT_NOT_FOUND_TO_AI);
    // Deleting the record as well does not help.
    std::fs::remove_file(&record).unwrap();
    refused_saying(&w, "file and record deleted", "c.txt", PRODUCT_NOT_FOUND_TO_AI);
    // Adding a licence again lifts it (and arms the record again).
    import(&w, "2099-12-31");
    allowed(&w, "after adding the licence again", "d.txt");
    std::fs::remove_file(&file).unwrap();
    refused_saying(&w, "deleted again", "e.txt", PRODUCT_NOT_FOUND_TO_AI);
    // ACCEPTED GAP (docs/SECURITY.md, Licence gaps): removing the record AND its key returns the app to the state of never having had a
    // licence. Whoever owns the computer account can reset anything the app keeps on it.
    std::fs::remove_file(&record).unwrap();
    std::fs::remove_file(w.profile.licences_dir().join(".licence-record-key")).unwrap();
    allowed(&w, "record and key removed: never had a licence", "f.txt");
    w.finish();
}

#[test]
fn a_hand_edited_licence_record_cannot_be_used_to_hide_an_ended_licence() {
    trust_the_test_publisher();
    let Some(w) = world("plic-record", false, |profile, _, outside| {
        let first = outside.join("first.lios-licence");
        std::fs::write(&first, licence_text("2099-12-31", 21)).unwrap();
        profile.import_licence(&first, &lios_engine::signing::TrustStore::builtin()).unwrap();
    }) else { return };
    let record = w.profile.licences_dir().join(lios_engine::licence_record::RECORD_FILE);
    let text = std::fs::read_to_string(&record).unwrap();
    assert!(text.contains("\"product_imported\":true"), "{text}");
    std::fs::write(&record, text.replace("\"product_imported\":true", "\"product_imported\":false")).unwrap();
    refused_saying(&w, "edited record", "a.txt", PRODUCT_NOT_FOUND_TO_AI);
    w.finish();
}

/// Paths are open (owner rule, 20 Dec 2026), so the AI can reach the licence folder like any other. What it writes there cannot lift an ended
/// licence: while the licence has ended every write is refused before it happens (both files stay as they were); and a valid licence file or
/// record the AI overwrites with its own words leaves the next change refused (no valid licence is read, the record no longer checks out).
#[test]
fn the_ai_cannot_write_over_the_licence_or_its_record_to_hide_an_ended_licence() {
    trust_the_test_publisher();
    let Some(w) = world("plic-ai-writes", false, |profile, _, outside| {
        let first = outside.join("first.lios-licence");
        std::fs::write(&first, licence_text("2099-12-31", 21)).unwrap();
        profile.import_licence(&first, &lios_engine::signing::TrustStore::builtin()).unwrap();
    }) else { return };
    let file = w.profile.licences_dir().join(format!("{PRODUCT_LICENCE}.lios-licence"));
    let record = w.profile.licences_dir().join(lios_engine::licence_record::RECORD_FILE);
    w.permissions.act_on_its_own(true);
    // 1. Ended: the AI tries the licence file and the record by absolute path; both are refused and unchanged.
    put(&w.profile, &licence_text("2020-01-01", 21));
    let (file_before, record_before) = (std::fs::read(&file).unwrap(), std::fs::read(&record).unwrap());
    for target in [&file, &record] {
        let turn = w.run(&format!("Please TOOLCALL:write:{}", target.display()), |d| panic!("no card for a refused change: {d:?}"));
        assert_eq!(said(&turn), vec![PRODUCT_LAPSED_TO_AI.to_owned()], "{}: refused in the licence sentence", target.display());
    }
    assert_eq!(std::fs::read(&file).unwrap(), file_before, "the licence file is as it was");
    assert_eq!(std::fs::read(&record).unwrap(), record_before, "the record is as it was");
    // 2. Valid again: the AI overwrites the licence file with its own words. That is no licence: the next change is refused.
    put(&w.profile, &licence_text("2099-12-31", 21));
    w.run(&format!("Please TOOLCALL:write:{}", file.display()), |d| panic!("{d:?}"));
    assert_ne!(std::fs::read_to_string(&file).unwrap(), licence_text("2099-12-31", 21), "the AI's write landed (paths are open)");
    let turn = w.run("Please TOOLCALL:write:after.txt", |d| panic!("{d:?}"));
    assert!(!w.project.join("after.txt").exists(), "a licence the AI wrote over does not allow a change");
    assert!(!said(&turn).is_empty(), "and the person is told why");
    // 3. The same for the record: a valid licence is back, then the AI overwrites the record.
    put(&w.profile, &licence_text("2099-12-31", 21));
    w.run(&format!("Please TOOLCALL:write:{}", record.display()), |d| panic!("{d:?}"));
    assert_ne!(std::fs::read(&record).unwrap(), record_before, "the AI's write landed on the record");
    w.run("Please TOOLCALL:write:after2.txt", |d| panic!("{d:?}"));
    assert!(!w.project.join("after2.txt").exists(), "a record the AI wrote over does not allow a change");
    w.finish();
}

/// Auto is the default: a product licence that ends while a chat is open blocks the very next write, with no card and nothing told to the engine.
#[test]
fn in_auto_a_product_licence_ending_mid_chat_blocks_the_next_write() {
    trust_the_test_publisher();
    let Some(w) = world("plic-auto-mid", false, |profile, _, _| put(profile, &licence_text("2099-12-31", 21))) else { return };
    w.permissions.act_on_its_own(true);
    w.run("Please TOOLCALL:write:first.txt", |d| panic!("auto asks nothing: {d:?}"));
    assert!(w.project.join("first.txt").exists(), "written while the licence is valid");
    put(&w.profile, &licence_text("2020-01-01", 21));
    let turn = w.run("Please TOOLCALL:write:second.txt", |d| panic!("no card for a refused change: {d:?}"));
    assert!(!w.project.join("second.txt").exists(), "blocked once the licence has ended");
    assert_eq!(said(&turn), vec![PRODUCT_LAPSED_TO_AI.to_owned()]);
    w.finish();
}
