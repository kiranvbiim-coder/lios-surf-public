//! Words the paths in a piece of text and runs every rule for the screen over it (kept apart from `redact.rs`, which the
//! gateway program also compiles on its own and so cannot depend on the rest of this crate).

use crate::{
    display_path::MaskContext,
    redact::{brand_text, redact_with_home},
};

fn path_stop(c: char) -> bool {
    c.is_whitespace() || matches!(c, '"' | '\'' | '`' | '<' | '>' | '|' | '*' | '?' | ';' | ',' | '(' | ')' | '[' | ']' | '{' | '}' | '=' | '&')
}

const SYSTEM_TOP: &[&str] = &["Users", "home", "private", "var", "tmp", "etc", "opt", "usr", "Applications", "Library", "Volumes", "System", "mnt", "root", "srv", "proc", "dev", "bin", "sbin", "Windows"];

/// Finds the paths in `text` and words each as [`MaskContext::display_path`] does. A path starts where a word could start
/// (`/…`, `~/…`, `C:\…`, `\\share\…`), is cut at a quote, bracket, `;`, `,` or space, and keeps its closing full stop or colon
/// outside. One slash word (`/compact`) or `and/or` is not a path.
pub fn mask_paths(text: &str, ctx: &MaskContext) -> String {
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < chars.len() {
        let (at, c) = chars[i];
        let prev = if i == 0 { None } else { Some(chars[i - 1].1) };
        let next = chars.get(i + 1).map(|x| x.1);
        let next2 = chars.get(i + 2).map(|x| x.1);
        let free_before = prev.is_none_or(|p| !(p.is_alphanumeric() || matches!(p, '_' | '.' | '-' | '~' | ':' | '/' | '\\')));
        // A home folder or `~/` is a path wherever it begins in a word (`file:/Users/x`, `see~/x`), except inside a web address.
        let in_web_address = || {
            let word_start = chars[..i].iter().rposition(|x| x.1.is_whitespace()).map_or(0, |p| p + 1);
            text[chars[word_start].0..at].contains("://")
        };
        let home_form = || {
            let tail = &text[at..];
            ["/Users/", "/home/"].iter().any(|h| tail.starts_with(h)) && !in_web_address()
        };
        // `C:\Users\…` begins a path even when glued to the word before it.
        let windows_home = || text.get(at + 3..at + 9).is_some_and(|u| u.eq_ignore_ascii_case("users\\") || u.eq_ignore_ascii_case("users/"));
        let start = match c {
            '/' => (free_before && next.is_some_and(|n| n != '/' && !n.is_whitespace())) || (prev != Some('/') && prev != Some('.') && home_form()),
            '~' => matches!(next, Some('/' | '\\')) && (free_before || !in_web_address()),
            '\\' => free_before && next == Some('\\') && next2.is_some_and(char::is_alphanumeric),
            c if c.is_ascii_alphabetic() => (free_before || windows_home()) && next == Some(':') && matches!(next2, Some('\\' | '/')),
            _ => false,
        };
        if !start {
            out.push(c);
            i += 1;
            continue;
        }
        let windows = c.is_ascii_alphabetic() || c == '\\';
        let mut end = i + 1;
        while end < chars.len() {
            let ch = chars[end].1;
            if path_stop(ch) || (ch == ':' && !(windows && c.is_ascii_alphabetic() && end == i + 1)) {
                break;
            }
            end += 1;
        }
        let from = at;
        let mut to = chars.get(end).map_or(text.len(), |x| x.0);
        // Closing punctuation belongs to the sentence, not to the path.
        while to > from && matches!(text.as_bytes()[to - 1], b'.' | b'!' | b':') {
            to -= 1;
        }
        let candidate = &text[from..to];
        let separators = candidate.chars().filter(|c| matches!(c, '/' | '\\')).count();
        let first = candidate.trim_start_matches(['/', '\\']).split(['/', '\\']).next().unwrap_or("");
        let is_path = if c == '/' { separators >= 2 || SYSTEM_TOP.contains(&first) } else { true };
        if is_path {
            out.push_str(&ctx.display_path(candidate));
            while end > i && chars[end - 1].0 >= to {
                end -= 1;
            }
            i = end;
        } else {
            out.push(c);
            i += 1;
        }
    }
    out
}

/// One unit of text for the screen: paths worded for the workspace (home as `~`), secrets hidden, the engine's name replaced.
/// The order matters: paths first (a home folder must not become `~` before the workspace can be recognised).
pub fn mask_unit(unit: &str, ctx: &MaskContext) -> String {
    // The engine's stand-in for a key it keeps from the model (secrets.enabled): to the person it is a hidden key, not a code of its own.
    static STAND_IN: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"\$\$(?:[A-Z0-9]+_)?[A-Z0-9]{12}(?::[ULCM])?\$\$").expect("a fixed pattern"));
    let text = mask_paths(&STAND_IN.replace_all(unit, "[key hidden]"), ctx);
    let text = redact_with_home(&text, None);
    brand_text(&text)
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_engines_stand_in_for_a_key_reads_as_a_hidden_key() {
        let ctx = MaskContext::with_home(std::path::Path::new("/Users/quinn/proj"), Some("/Users/quinn"));
        let m = |t: &str| crate::mask_stream::mask_text(t, &ctx);
        assert_eq!(m("use $$CREDENTIAL_3P8W5JH1TK2Q:L$$ or `$$3P8W5JH1TK2Q$$`, token: $$GITHUBTOKEN_3P8W5JH1TK2Q$$."), "use [key hidden] or `[key hidden]`, token: [key hidden].");
        assert_eq!(m("the sum $$x^2$$ and $$E=mc^2$$"), "the sum $$x^2$$ and $$E=mc^2$$");
    }

    #[test]
    fn paths_in_text_become_workspace_relative_or_the_real_path_with_home_as_tilde() {
        let ctx = MaskContext::with_home(std::path::Path::new("/Users/quinn/proj"), Some("/Users/quinn"));
        let m = |t: &str| mask_paths(t, &ctx);
        assert_eq!(m("read /Users/quinn/proj/src/a.rs."), "read src/a.rs.");
        assert_eq!(m("read (/Users/quinn/Documents/tax.pdf), then \"~/.omp/x\""), "read (~/Documents/tax.pdf), then \"~/.lios/x\"");
        assert_eq!(m("at /etc/hosts:12"), "at /etc/hosts:12");
        assert_eq!(m("C:\\Users\\Lee\\a.txt, D:/x/y"), "~\\a.txt, D:/x/y");
        assert_eq!(m("--out=/tmp/x/y"), "--out=/tmp/x/y");
        for plain in ["/compact now", "and/or 1/2 a/b", "https://example.com/a/b", "file.txt:12", "a:b", "x ~ y", "//comment"] {
            assert_eq!(m(plain), plain, "{plain}");
        }
    }
}
