use std::cmp::Ordering;

/// `major.minor.patch` with an optional `-pre` tail.
pub(crate) fn parse(text: &str) -> Option<(u64, u64, u64, bool)> {
    let (core, pre) = match text.split_once('-') {
        Some((core, pre)) if !pre.is_empty() => (core, true),
        Some(_) => return None,
        None => (text, false),
    };
    let mut parts = core.split('.');
    let mut number = || {
        let part = parts.next()?;
        (!part.is_empty() && part.bytes().all(|b| b.is_ascii_digit())).then(|| part.parse::<u64>().ok())?
    };
    let (a, b, c) = (number()?, number()?, number()?);
    parts.next().is_none().then_some((a, b, c, pre))
}

/// A pre-release sorts before its release.
pub(crate) fn compare(a: &str, b: &str) -> Option<Ordering> {
    let (a, b) = (parse(a)?, parse(b)?);
    Some((a.0, a.1, a.2, !a.3).cmp(&(b.0, b.1, b.2, !b.3)))
}
