use std::collections::BTreeSet;

use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use lios_engine::signing::{TrustStore, days_from_civil, unhex};
use serde_json::Value;

use crate::{Index, RegistryError};

pub(crate) const SCHEMA: u32 = 1;

/// The bytes that are signed: the document without its `signature` field, objects with sorted keys, no whitespace.
pub(crate) fn canonical(value: &Value) -> String {
    fn write(value: &Value, out: &mut String) {
        match value {
            Value::Object(map) => {
                let mut keys: Vec<&String> = map.keys().collect();
                keys.sort();
                out.push('{');
                for (i, key) in keys.into_iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    out.push_str(&Value::String(key.clone()).to_string());
                    out.push(':');
                    write(&map[key], out);
                }
                out.push('}');
            }
            Value::Array(items) => {
                out.push('[');
                for (i, item) in items.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    write(item, out);
                }
                out.push(']');
            }
            other => out.push_str(&other.to_string()),
        }
    }
    let mut out = String::new();
    write(value, &mut out);
    out
}

pub(crate) fn signed_bytes(document: &Value) -> String {
    let mut unsigned = document.clone();
    if let Some(map) = unsigned.as_object_mut() {
        map.remove("signature");
    }
    canonical(&unsigned)
}

/// Checks the signature first, then the shape. Expiry and rollback need a clock and memory, so they live in `Registry`.
pub fn verify_index(bytes: &[u8], trust: &TrustStore) -> Result<Index, RegistryError> {
    let document: Value = serde_json::from_slice(bytes).map_err(|_| RegistryError::Malformed)?;
    let signature = document
        .get("signature")
        .and_then(Value::as_str)
        .and_then(unhex)
        .and_then(|b| Signature::from_slice(&b).ok())
        .ok_or(RegistryError::BadSignature)?;
    let key = document
        .get("keyId")
        .and_then(Value::as_str)
        .and_then(|id| trust.find(id))
        .ok_or(RegistryError::BadSignature)?;
    VerifyingKey::from_bytes(&key.public)
        .ok()
        .filter(|v| v.verify(signed_bytes(&document).as_bytes(), &signature).is_ok())
        .ok_or(RegistryError::BadSignature)?;

    let mut unsigned = document;
    unsigned.as_object_mut().map(|m| m.remove("signature"));
    let index: Index = serde_json::from_value(unsigned).map_err(|_| RegistryError::Malformed)?;
    validate(&index)?;
    Ok(index)
}

fn is_sha256(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn validate(index: &Index) -> Result<(), RegistryError> {
    let (issued, expires) = (
        parse_timestamp(&index.issued_at),
        parse_timestamp(&index.expires_at),
    );
    match (issued, expires) {
        (Some(i), Some(e)) if e > i => {}
        _ => return Err(RegistryError::Malformed),
    }
    if index.schema != SCHEMA {
        return Err(RegistryError::Malformed);
    }
    let mut ids = BTreeSet::new();
    for suite in &index.suites {
        if suite.id.is_empty() || !ids.insert(suite.id.as_str()) {
            return Err(RegistryError::Malformed);
        }
        if !matches!(suite.licence.kind.as_str(), "free" | "licensed")
            || !matches!(suite.reaches.files.as_str(), "none" | "module-data" | "project")
            || crate::version::parse(&suite.version).is_none()
        {
            return Err(RegistryError::Malformed);
        }
        for artifact in suite.platforms.values() {
            if !is_sha256(&artifact.sha256) || artifact.bytes == 0 || artifact.url.is_empty() {
                return Err(RegistryError::Malformed);
            }
        }
    }
    Ok(())
}

/// `2026-12-19T10:30:00Z` to seconds since 1970. Only this exact form is accepted.
pub fn parse_timestamp(text: &str) -> Option<i64> {
    let b = text.as_bytes();
    if b.len() != 20 || !text.is_ascii() || b[4] != b'-' || b[7] != b'-' || b[10] != b'T' || b[13] != b':' || b[16] != b':' || b[19] != b'Z' {
        return None;
    }
    let n = |from: usize, to: usize| text[from..to].parse::<i64>().ok();
    let (y, mo, d, h, mi, s) = (n(0, 4)?, n(5, 7)?, n(8, 10)?, n(11, 13)?, n(14, 16)?, n(17, 19)?);
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || s > 59 {
        return None;
    }
    Some(days_from_civil(y, mo, d) * 86_400 + h * 3600 + mi * 60 + s)
}

pub fn format_timestamp(seconds: i64) -> String {
    let days = seconds.div_euclid(86_400);
    let rest = seconds.rem_euclid(86_400);
    // civil_from_days (Howard Hinnant)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z", rest / 3600, rest % 3600 / 60, rest % 60)
}
