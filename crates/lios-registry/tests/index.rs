//! The signed index: what a good one gives, and every way a bad one is refused.
use std::collections::BTreeMap;

use ed25519_dalek::SigningKey;
use lios_engine::signing::{TrustStore, TrustedKey};
use lios_registry::{
    Artifact, Index, LicenceInfo, Reaches, RegistryError, SuiteEntry, publish::sign_index, verify_index,
};

pub fn key(seed: u8) -> SigningKey {
    SigningKey::from_bytes(&[seed; 32])
}

pub fn trust(id: &str, key: &SigningKey) -> TrustStore {
    TrustStore::new(vec![TrustedKey {
        id: id.into(),
        publisher: "Limuria".into(),
        public: key.verifying_key().to_bytes(),
    }])
}

pub fn sample_index() -> Index {
    let mut platforms = BTreeMap::new();
    platforms.insert(
        "darwin-arm64".to_owned(),
        Artifact {
            url: "finance-1.0.0-darwin-arm64.zip".into(),
            bytes: 1234,
            sha256: "ab".repeat(32),
        },
    );
    Index {
        schema: 1,
        serial: 7,
        key_id: "limuria-test".into(),
        generated_at: "2026-12-19T10:00:00Z".into(),
        issued_at: "2026-12-19T10:00:00Z".into(),
        expires_at: "2027-01-18T10:00:00Z".into(),
        suites: vec![SuiteEntry {
            id: "finance".into(),
            name: "LiOS Finance".into(),
            summary: "Bonds, valuation and filings.".into(),
            version: "1.0.0".into(),
            min_app_version: "0.1.0".into(),
            licence: LicenceInfo { kind: "licensed".into(), product: Some("finance".into()) },
            reaches: Reaches { network: vec!["data.sec.gov".into()], files: "module-data".into() },
            packs: vec![],
            platforms,
        }],
    }
}

#[test]
fn a_correctly_signed_index_is_accepted_and_read_back_exactly() {
    let k = key(1);
    let bytes = sign_index(&sample_index(), &k);
    assert_eq!(verify_index(&bytes, &trust("limuria-test", &k)).unwrap(), sample_index());
}

#[test]
fn changing_any_signed_part_is_refused() {
    let k = key(1);
    let good = String::from_utf8(sign_index(&sample_index(), &k)).unwrap();
    for (from, to) in [
        ("\"bytes\": 1234", "\"bytes\": 1235"),
        ("data.sec.gov", "evil.example.com"),
        ("module-data", "project"),
        ("\"serial\": 7", "\"serial\": 8"),
        ("\"version\": \"1.0.0\"", "\"version\": \"0.9.0\""),
        ("2027-01-18", "2037-01-18"),
        ("\"kind\": \"licensed\"", "\"kind\": \"free\""),
    ] {
        assert!(good.contains(from), "test fixture lost {from}");
        let bad = good.replacen(from, to, 1);
        assert_eq!(verify_index(bad.as_bytes(), &trust("limuria-test", &k)), Err(RegistryError::BadSignature), "{from}");
    }
}

#[test]
fn an_index_signed_by_a_key_the_app_does_not_trust_is_refused() {
    let (mine, theirs) = (key(1), key(2));
    // Wrong key under the right id, and a right key under an unknown id.
    let forged = sign_index(&sample_index(), &theirs);
    assert_eq!(verify_index(&forged, &trust("limuria-test", &mine)), Err(RegistryError::BadSignature));
    let genuine = sign_index(&sample_index(), &mine);
    assert_eq!(verify_index(&genuine, &trust("another-id", &mine)), Err(RegistryError::BadSignature));
    assert_eq!(verify_index(&genuine, &TrustStore::new(vec![])), Err(RegistryError::BadSignature));
}

#[test]
fn a_missing_or_garbled_signature_is_refused() {
    let k = key(1);
    let good: serde_json::Value = serde_json::from_slice(&sign_index(&sample_index(), &k)).unwrap();
    let t = trust("limuria-test", &k);
    let mut none = good.clone();
    none.as_object_mut().unwrap().remove("signature");
    assert_eq!(verify_index(none.to_string().as_bytes(), &t), Err(RegistryError::BadSignature));
    let mut junk = good;
    junk["signature"] = "zz".into();
    assert_eq!(verify_index(junk.to_string().as_bytes(), &t), Err(RegistryError::BadSignature));
    assert_eq!(verify_index(b"not json", &t), Err(RegistryError::Malformed));
}

#[test]
fn a_signed_but_malformed_entry_is_refused() {
    let k = key(1);
    let t = trust("limuria-test", &k);
    let mut bad_sha = sample_index();
    bad_sha.suites[0].platforms.get_mut("darwin-arm64").unwrap().sha256 = "not-a-hash".into();
    assert_eq!(verify_index(&sign_index(&bad_sha, &k), &t), Err(RegistryError::Malformed));
    let mut upper = sample_index();
    upper.suites[0].platforms.get_mut("darwin-arm64").unwrap().sha256 = "AB".repeat(32);
    assert_eq!(verify_index(&sign_index(&upper, &k), &t), Err(RegistryError::Malformed));
    let mut twice = sample_index();
    twice.suites.push(twice.suites[0].clone());
    assert_eq!(verify_index(&sign_index(&twice, &k), &t), Err(RegistryError::Malformed));
    let mut reaches = sample_index();
    reaches.suites[0].reaches.files = "everything".into();
    assert_eq!(verify_index(&sign_index(&reaches, &k), &t), Err(RegistryError::Malformed));
    let mut dates = sample_index();
    dates.expires_at = "2026-12-01T10:00:00Z".into();
    assert_eq!(verify_index(&sign_index(&dates, &k), &t), Err(RegistryError::Malformed));
}

#[test]
fn timestamps_round_trip() {
    for s in [0i64, 1_766_138_400, 951_782_400, 4_102_444_799] {
        assert_eq!(lios_registry::parse_timestamp(&lios_registry::format_timestamp(s)), Some(s));
    }
    assert_eq!(lios_registry::format_timestamp(1_766_138_400), "2025-12-19T10:00:00Z");
    assert_eq!(lios_registry::parse_timestamp("2026-13-01T00:00:00Z"), None);
    assert_eq!(lios_registry::parse_timestamp("2026-12-19"), None);
}
