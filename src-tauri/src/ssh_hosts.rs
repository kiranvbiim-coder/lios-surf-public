//! The names of other computers behind `@` in the message box: the `Host` names of the person's own `~/.ssh/config`, which the engine reads too, so
//! `ssh://name/` opens there. Only names leave this file: no address, no user, no key and no path of one; `known_hosts` is never opened.

/// A file longer than this is no list a person keeps.
const MOST: u64 = 1_000_000;

/// The names, in their order and once each. A pattern (`*`, `?`, `!`) names no one computer, and a name with other signs than these fits no link.
fn names(config: &str) -> Vec<String> {
    let mut found: Vec<String> = Vec::new();
    for line in config.lines() {
        let line = line.trim();
        let Some((word, rest)) = line.split_once(|c: char| c.is_whitespace() || c == '=') else { continue };
        if !word.eq_ignore_ascii_case("host") {
            continue;
        }
        for (at, name) in rest.trim_start_matches(|c: char| c.is_whitespace() || c == '=').split('"').enumerate().flat_map(|(at, part)| {
            // Between quotation marks a blank belongs to the name (which then fits no link); outside it ends one.
            let words: Vec<&str> = if at % 2 == 1 { vec![part] } else { part.split_whitespace().collect() };
            words.into_iter().map(move |w| (at, w))
        }) {
            if at % 2 == 0 && name.starts_with('#') {
                break;
            }
            let plain = !name.is_empty() && !name.starts_with('-') && name.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c));
            if plain && !found.iter().any(|f| f == name) {
                found.push(name.to_owned());
            }
        }
    }
    found
}

/// No file, or one that can't be read, is a computer without such names.
#[tauri::command]
pub fn ssh_hosts() -> Vec<String> {
    use std::io::Read as _;
    let Some(file) = lios_engine::home_dir().and_then(|home| std::fs::File::open(home.join(".ssh").join("config")).ok()) else { return Vec::new() };
    let mut text = Vec::new();
    if file.take(MOST).read_to_end(&mut text).is_err() {
        return Vec::new();
    }
    names(&String::from_utf8_lossy(&text))
}

#[cfg(test)]
mod tests {
    use super::names;

    #[test]
    fn only_the_names_of_computers_leave_the_file() {
        let config = "# Host commented\nHost build-box  mail.example.org # office\n  HostName 10.0.0.7\n  User planteduser\n  IdentityFile ~/.ssh/plantedkey\nhost=nas\n\tHOST \"old mac\" build-box \"attic\"\nHost * !secret web?\nMatch host inner\n  ProxyJump jump\nHostKeyAlias alias\nHost -oProxyCommand=evil a/b\nHost\n";
        assert_eq!(names(config), ["build-box", "mail.example.org", "nas", "attic"]);
        assert!(names("").is_empty());
    }
}
