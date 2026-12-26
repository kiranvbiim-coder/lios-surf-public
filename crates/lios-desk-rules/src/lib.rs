//! What the desktop-control helper may do with the one window the person chose. Every step is judged here, from facts read on the computer just before it.
//! Nothing here touches the computer: the Mac and Windows parts collect the facts and carry out what was allowed. Rule numbers: docs/desktop/RULES.md.

/// A rectangle in screen points.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Rect {
    pub fn holds(&self, x: f64, y: f64) -> bool {
        x >= self.x && y >= self.y && x < self.x + self.width && y < self.y + self.height
    }
}

/// A window on the screen. `program` is the bundle id (Mac) or the exe name (Windows), empty when it could not be read.
#[derive(Clone, Debug, PartialEq)]
pub struct Window {
    pub id: u32,
    pub pid: i32,
    pub program: String,
    pub title: String,
    pub bounds: Rect,
}

/// The control at the point of a click, or the one that has the keyboard.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Element {
    pub role: String,
    pub subrole: String,
    pub name: String,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Step {
    Look,
    Click { x: f64, y: f64 },
    Type { text: String },
    Key { key: String, modifiers: Vec<String> },
}

#[derive(Debug, Default)]
pub struct Facts {
    /// Front to back, as the system lists them.
    pub windows: Vec<Window>,
    /// For a click: the program whose control the system reports at that point, over all layers (menus and system dialogs too).
    pub pid_at_point: Option<i32>,
    /// The window of the chosen program that would get the keys.
    pub focused_window: Option<u32>,
    /// For a click: the control under the point. For keys and typing: the control with the keyboard.
    pub element: Option<Element>,
    /// For a click: the nearest control around it that can be pressed. On a web page the deepest thing under the point is often only the word inside a button.
    pub button: Option<Element>,
    pub secure_input: bool,
    pub screen_locked: bool,
    /// The person used mouse or keyboard in the chosen program since the last step, or pressed Escape.
    pub person_took_over: bool,
}

#[derive(Debug, PartialEq)]
pub enum Verdict {
    Go,
    /// A card first; the yes is for this step on this control, once.
    Ask(&'static str),
    No(&'static str),
}

/// Programs that are never looked at and never pressed (rule 3): they hold the keys to the computer, to money or to LiOS itself, or have a command line inside,
/// which would go round the gate on commands, or show another computer. Matched by the start of the id (Mac) or of the program's file name (Windows).
const FORBIDDEN: &[&str] = &[
    "com.examplecompany.",
    "com.apple.systempreferences", "com.apple.SystemSettings", "com.apple.keychainaccess", "com.apple.Passwords", "com.apple.Terminal", "com.apple.installer",
    "com.apple.SecurityAgent", "com.apple.loginwindow", "com.apple.ScriptEditor2", "com.apple.Automator", "com.apple.shortcuts", "com.apple.DiskUtility",
    "com.googlecode.iterm2", "dev.warp.", "com.mitchellh.ghostty", "net.kovidgoyal.kitty", "com.github.wez.wezterm", "org.alacritty", "io.alacritty", "co.zeit.hyper",
    "com.microsoft.VSCode", "com.vscodium", "com.exafunction.windsurf", "com.todesktop.230313mzl4w4u92", "dev.zed.", "com.apple.dt.Xcode", "com.jetbrains.", "com.google.android.studio", "com.docker.",
    "com.apple.ScreenSharing", "com.apple.RemoteDesktop", "com.microsoft.rdc.", "com.teamviewer.", "com.philandro.anydesk", "com.carriez.", "com.realvnc.", "com.parallels.", "com.vmware.", "com.utmapp.",
    "com.1password.", "com.agilebits.", "com.bitwarden.", "com.lastpass.", "org.keepassxc.", "com.dashlane.", "me.proton.pass", "com.nordpass.", "in.sinew.Enpass",
    "com.openai.", "com.anthropic.",
    // Windows, for the day the helper no longer refuses it.
    "cmd.exe", "powershell", "pwsh.exe", "WindowsTerminal", "conhost.exe", "Code.exe", "devenv.exe", "mstsc.exe", "1Password", "KeePass", "Bitwarden", "LiOS", "SystemSettings.exe", "regedit.exe",
];

/// The only names a button, link or menu line may have and be pressed without a card (rule 5): words that only move about. Every other one asks, in every
/// language: a list of dangerous words never ends.
const HARMLESS: &[&str] = &[
    "back", "go back", "forward navigation", "next", "next page", "previous", "previous page", "search", "close", "close tab", "new tab", "show more", "show less",
    "more", "less", "expand", "collapse", "zoom in", "zoom out", "refresh", "reload", "scroll up", "scroll down", "help", "home",
];

/// Words that ask even on a row or a line of text.
const TELLING: &[&str] = &[
    "send", "pay", "payment", "buy", "order", "purchase", "checkout", "delete", "remove", "erase", "trash", "bin", "discard", "submit", "post", "publish", "share",
    "transfer", "withdraw", "confirm", "accept", "agree", "allow", "approve", "install", "uninstall", "sign", "reset", "empty", "unsubscribe", "book", "donate",
    "reply", "forward", "ok", "yes", "continue", "replace", "clear", "turn", "bid",
];

/// Roles that only open something: a list of choices, a part of the page.
const OPENS: &[&str] = &["AXMenuButton", "AXPopUpButton", "AXMenuBarItem", "AXDisclosureTriangle"];
/// Roles that do something when pressed.
const PRESSED: &[&str] = &["AXButton", "AXLink", "AXMenuItem", "AXCheckBox", "AXMenuButton", "AXPopUpButton", "AXMenuBarItem", "AXDisclosureTriangle"];
/// Roles that only hold other things.
const HOLDS: &[&str] = &["AXScrollArea", "AXScrollBar", "AXTabGroup", "AXOutline", "AXTable", "AXList"];
/// Roles that choose a line or a tab.
const CHOOSES: &[&str] = &["AXRow", "AXCell", "AXRadioButton"];

/// Whether a press on this role does something: the parts that walk up from the point stop here.
pub fn pressable(role: &str) -> bool {
    PRESSED.contains(&role)
}

pub fn forbidden(program: &str) -> bool {
    program.is_empty() || FORBIDDEN.iter().any(|start| program.to_lowercase().starts_with(&start.to_lowercase()))
}

fn tells(name: &str) -> bool {
    name.split(|c: char| !c.is_alphabetic()).any(|word| TELLING.iter().any(|t| word.eq_ignore_ascii_case(t)))
}

/// A name whose words we can judge: it has one, in Latin letters, and it says nothing of the telling kind.
fn quiet(name: &str) -> bool {
    !name.trim().is_empty() && name.chars().all(|c| !c.is_alphabetic() || c.is_ascii()) && !tells(name)
}

fn harmless(name: &str) -> bool {
    let name = name.trim().trim_end_matches(['…', '.']).to_lowercase();
    HARMLESS.contains(&name.as_str())
}

fn password(element: &Element) -> bool {
    element.role == "AXSecureTextField" || element.subrole == "AXSecureTextField"
}

fn writes(element: &Element) -> bool {
    matches!(element.role.as_str(), "AXTextField" | "AXTextArea" | "AXComboBox") || element.subrole == "AXSearchField"
}

/// A click on what is under the point, or on the button around it.
fn press(element: Option<&Element>, button: Option<&Element>) -> Verdict {
    const UNKNOWN: Verdict = Verdict::Ask("What this does is not known from its name.");
    if element.into_iter().chain(button).any(password) {
        return Verdict::No("This is a password field. Type it yourself.");
    }
    if element.is_some_and(writes) {
        return Verdict::Go;
    }
    if let Some(around) = button.or_else(|| element.filter(|e| pressable(&e.role))) {
        // The button's own name, else the word drawn inside it.
        let name = if around.name.trim().is_empty() { element.map(|e| e.name.as_str()).unwrap_or_default() } else { &around.name };
        let inside_tells = element.is_some_and(|e| tells(&e.name));
        let goes = if OPENS.contains(&around.role.as_str()) { quiet(name) } else { harmless(name) };
        return if goes && !inside_tells { Verdict::Go } else { UNKNOWN };
    }
    match element {
        Some(e) if HOLDS.contains(&e.role.as_str()) && !tells(&e.name) => Verdict::Go,
        Some(e) if CHOOSES.contains(&e.role.as_str()) && quiet(&e.name) => Verdict::Go,
        _ => UNKNOWN,
    }
}

/// The step on the window `chosen`, with these facts. The first rule that says no wins.
pub fn judge(step: &Step, chosen: u32, facts: &Facts) -> Verdict {
    if facts.screen_locked {
        return Verdict::No("The screen is locked.");
    }
    let Some(window) = facts.windows.iter().find(|w| w.id == chosen) else {
        return Verdict::No("The chosen window is gone.");
    };
    if forbidden(&window.program) {
        return Verdict::No("LiOS never works in this program.");
    }
    if facts.person_took_over {
        return Verdict::No("You took over. Press Go on to let the AI continue.");
    }
    match step {
        Step::Look => Verdict::Go,
        Step::Click { x, y } => {
            if !window.bounds.holds(*x, *y) {
                return Verdict::No("That point is outside the chosen window.");
            }
            if facts.pid_at_point != Some(window.pid) || facts.windows.iter().find(|w| w.bounds.holds(*x, *y)).is_none_or(|top| top.id != chosen) {
                return Verdict::No("Another window lies over that point.");
            }
            if facts.secure_input {
                return Verdict::No("A password is being asked for. Type it yourself.");
            }
            press(facts.element.as_ref(), facts.button.as_ref())
        }
        Step::Type { text } => keyboard(chosen, facts).unwrap_or_else(|| {
            // Only plain words. Return asks; Tab and the other control characters are keys, and keys are judged one by one.
            if text.chars().any(|c| c.is_control() && !matches!(c, '\n' | '\r')) {
                Verdict::No("Tab and other keys are pressed one at a time, not typed.")
            } else if !facts.element.as_ref().is_some_and(writes) {
                Verdict::Ask("The keyboard is not in a text field, where typing can do anything.")
            } else if text.contains(['\n', '\r']) {
                Verdict::Ask("The text presses Return, which may send it.")
            } else {
                Verdict::Go
            }
        }),
        Step::Key { key, modifiers } => keyboard(chosen, facts).unwrap_or_else(|| judge_key(key, modifiers, facts.element.as_ref().is_some_and(writes))),
    }
}

/// A key's name as the part that presses it reads it (platform-macos `canonical_key_name` at the pin).
fn canonical(key: &str) -> String {
    let lower = key.to_lowercase();
    if lower.chars().count() < 2 {
        return lower;
    }
    let compact: String = lower.chars().filter(|c| !matches!(c, ' ' | '_' | '-')).collect();
    match compact.as_str() {
        "pgdn" | "pgdown" => "pagedown",
        "pgup" => "pageup",
        "arrowleft" | "leftarrow" => "left",
        "arrowright" | "rightarrow" => "right",
        "arrowup" | "uparrow" => "up",
        "arrowdown" | "downarrow" => "down",
        "forwarddelete" | "fwddelete" | "deleteforward" | "del" => "forwarddelete",
        "bksp" => "backspace",
        "esc" => "escape",
        "kpenter" | "numpadenter" => "enter",
        other => other,
    }
    .to_owned()
}

/// Keys: those that only move about go; a single character goes only into a text field; the rest asks; a name nobody knows is refused.
fn judge_key(key: &str, modifiers: &[String], writing: bool) -> Verdict {
    let mut shortcut = false;
    for m in modifiers {
        match m.to_lowercase().as_str() {
            "shift" => {}
            "cmd" | "command" | "ctrl" | "control" | "option" | "alt" | "fn" | "meta" | "super" => shortcut = true,
            _ => return Verdict::No("That modifier is not known."),
        }
    }
    let name = canonical(key);
    let function = name.strip_prefix('f').and_then(|n| n.parse::<u8>().ok()).is_some_and(|n| (1..=12).contains(&n));
    let single = key.chars().count() == 1 && !key.chars().any(char::is_control);
    let known = single || function || matches!(name.as_str(), "up" | "down" | "left" | "right" | "pageup" | "pagedown" | "home" | "end" | "tab" | "escape" | "return" | "enter" | "space" | "delete" | "backspace" | "forwarddelete");
    if !known {
        Verdict::No("That key is not known.")
    } else if shortcut {
        Verdict::Ask("A keyboard shortcut can do anything the program can.")
    } else if matches!(name.as_str(), "return" | "enter") {
        Verdict::Ask("Return may send or confirm.")
    } else if matches!(name.as_str(), "up" | "down" | "left" | "right" | "pageup" | "pagedown" | "home" | "end" | "tab" | "escape") || ((single || matches!(name.as_str(), "space" | "delete" | "backspace" | "forwarddelete")) && writing) {
        Verdict::Go
    } else {
        Verdict::Ask("Outside a text field this key may do something at once.")
    }
}

/// What stops keys and typing whatever they are.
fn keyboard(chosen: u32, facts: &Facts) -> Option<Verdict> {
    if facts.secure_input || facts.element.as_ref().is_some_and(password) {
        return Some(Verdict::No("A password is being asked for. Type it yourself."));
    }
    (facts.focused_window != Some(chosen)).then_some(Verdict::No("The keys would go to another window."))
}

/// How long a yes to a card holds.
pub const YES_HOLDS: std::time::Duration = std::time::Duration::from_secs(120);

/// What a yes is for: this step on this control in this window under this title. Anything else asks again.
pub fn yes_for(step: &Step, chosen: u32, facts: &Facts) -> String {
    let title = facts.windows.iter().find(|w| w.id == chosen).map(|w| w.title.as_str());
    format!("{chosen}|{title:?}|{step:?}|{:?}|{:?}", facts.element, facts.button)
}

/// Whether the yes to the card `number` stands for what is about to be done, `age` after it was asked.
pub fn agreed(asked: (u64, &str), number: Option<u64>, now: &str, age: std::time::Duration) -> bool {
    number == Some(asked.0) && asked.1 == now && age <= YES_HOLDS
}

/// How the helper is started: a socket and the file with this run's word. Who may command it is built into the program and is not an option: whoever starts
/// it must not be able to say who it obeys.
pub fn options(mut args: impl Iterator<Item = String>) -> Result<(String, String), String> {
    let (mut socket, mut word_file) = (None, None);
    while let Some(flag) = args.next() {
        let value = args.next().ok_or_else(|| format!("{flag} needs a value"))?;
        match flag.as_str() {
            "--socket" => socket = Some(value),
            "--word-file" => word_file = Some(value),
            _ => return Err(format!("unknown option {flag}")),
        }
    }
    Ok((socket.ok_or("--socket is missing")?, word_file.ok_or("--word-file is missing")?))
}

#[cfg(test)]
mod tests;
