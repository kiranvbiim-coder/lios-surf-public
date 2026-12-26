//! Which chats are valuation runs (E1, docs/E1-ENGINE-FILLS-DCF.md). The person's press starts a new chat for one sheet and the host
//! marks it here, before its first message. `before-tool.js` asks this file, never the chat's words: a line that was typed, pasted or
//! read in a page gives no right. A marked chat writes into that sheet only and may follow links of pages it read (ten, same host).

use std::{collections::BTreeMap, io, path::Path};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::Profile;

/// In the profile: chat id → the sheet (screen id) its run is bound to.
pub(crate) const FILE: &str = "valuation-runs.json";

#[derive(Serialize, Deserialize)]
struct Run {
    sheet: String,
    /// Which lines of the finance add-on each cell of the sheet takes, as JSON, from the screen that opened the run.
    cells: String,
    by: String,
}

fn read(file: &Path) -> BTreeMap<String, Run> {
    crate::safe_file::read::<Option<_>>(file).ok().flatten().unwrap_or_default()
}

/// The chat is deleted: its mark goes with it.
pub fn forget(profile: &Profile, chat: &str) -> io::Result<()> {
    let file = profile.root().join(FILE);
    let mut runs = read(&file);
    match runs.remove(chat) {
        Some(_) => crate::safe_file::write(&file, &serde_json::to_vec(&runs)?),
        None => Ok(()),
    }
}
/// `word`: the word of this engine's start, which the hook of that engine knows too. The mark is signed with it, so that nobody else can
/// make one and it ends with the engine: a chat opened again later asks like any other.
pub(crate) fn mark(profile: &Profile, word: &str, chat: &str, sheet: &str, cells: &str) -> io::Result<()> {
    let plain = |text: &str| !text.is_empty() && text.len() <= 80 && text.chars().all(|c| c.is_ascii_alphanumeric() || "-_:.".contains(c));
    if word.is_empty() || !plain(chat) || !plain(sheet) || cells.len() > 8_000 {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "This run could not be started."));
    }
    let file = profile.root().join(FILE);
    let mut runs = read(&file);
    let by: String = Sha256::digest(format!("{word}\n{chat}\n{sheet}\n{cells}")).iter().map(|b| format!("{b:02x}")).collect();
    runs.insert(chat.to_owned(), Run { sheet: sheet.to_owned(), cells: cells.to_owned(), by });
    crate::safe_file::write(&file, &serde_json::to_vec(&runs)?)
}
