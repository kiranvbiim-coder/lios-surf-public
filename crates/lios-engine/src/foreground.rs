//! "Open it" means the page shows up on the person's screen. The engine's browser relay opens a tab in the person's own Chrome and can make it the
//! active tab of its window (`page.bringToFront()`), but that never raises the Chrome app itself: LiOS-Surf stays in front and nothing seems to happen.
//! After a finished browser step this brings the browser that owns the tab to the front. The decision is plain text in, answer out (`decide`); only
//! `bring_forward` touches the machine (macOS: `ps`, then `open -a`). Nothing here reads a page, a cookie or a credential.

use std::{collections::HashMap, path::Path, process::{Command, Stdio}};

use crate::ui_event::UiEvent;

/// The tools whose steps can open or raise a browser tab (browser work happens inside the engine's `eval`).
const BROWSER_STEP_TOOLS: [&str; 2] = ["eval", "browser"];

/// Chromium-family apps the relay extension can live in, most likely first.
const RELAY_BROWSERS: [&str; 7] = ["Google Chrome", "Chromium", "Brave Browser", "Microsoft Edge", "Arc", "Vivaldi", "Opera"];

/// What to bring to the front.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Bring {
    /// An application, by the path of its `.app`.
    App(String),
    /// A web or local page, opened in the computer's default browser (which comes to the front).
    Url(String),
}

/// One finished browser step: the cell as the engine was given it and what it answered.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Step {
    pub code: String,
    pub result: String,
}

/// Remembers the code of each running `eval` call, and hands back the step when it ends without an error.
#[derive(Debug, Default)]
pub struct Tracker {
    code: HashMap<String, String>,
}

impl Tracker {
    pub fn observe(&mut self, event: &UiEvent) -> Option<Step> {
        match event {
            UiEvent::ToolStart { id, name, audit_args, .. } if BROWSER_STEP_TOOLS.contains(&name.as_str()) => {
                if self.code.len() > 32 {
                    self.code.clear();
                }
                self.code.insert(id.clone(), audit_args.clone().unwrap_or_default());
                None
            }
            UiEvent::ToolEnd { id, is_error, audit_output, .. } => {
                let code = self.code.remove(id)?;
                (!is_error).then(|| Step { code, result: audit_output.clone().unwrap_or_default() })
            }
            _ => None,
        }
    }
}

/// The cell's text as written, not as it sits inside the JSON of the call.
fn unescaped(code: &str) -> String {
    code.replace("\\\"", "\"").replace("\\'", "'").replace("\\n", "\n")
}

/// Whether the step opened, navigated or raised a tab. The engine's own sentence for an open ("Opened tab ..." / "Reused tab ...") counts even when the
/// cell is too long to have been kept whole.
pub fn touches_browser(code: &str, result: &str) -> bool {
    let code = unescaped(code);
    result.starts_with("Opened tab \"")
        || result.contains("\nOpened tab \"")
        || result.starts_with("Reused tab \"")
        || ["browser.open(", "bringToFront", ".goto(", ".focus("].iter().any(|m| code.contains(m))
}

/// The relay port in "Opened tab "x" on relay http://127.0.0.1:54188".
pub fn relay_port(result: &str) -> Option<u16> {
    let rest = result.split("on relay http://127.0.0.1:").nth(1)?;
    let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
    digits.parse().ok()
}

/// The `.app` an executable path lives in: `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` is `/Applications/Google Chrome.app`.
pub fn app_of(exe: &str) -> Option<String> {
    let end = exe.find(".app/").map(|i| i + 4).or_else(|| exe.ends_with(".app").then_some(exe.len()))?;
    Some(exe[..end].to_owned())
}

fn is_relay_browser(app: &str) -> bool {
    let name = Path::new(app).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    RELAY_BROWSERS.contains(&name.as_str())
}

/// The app a cell asked for by path (`app: "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"`).
fn named_app(code: &str) -> Option<String> {
    let text = unescaped(code);
    let at = text.find("app:")?;
    let rest = text[at + 4..].trim_start().strip_prefix(['"', '\''])?;
    let value = &rest[..rest.find(['"', '\''])?];
    value.starts_with('/').then(|| app_of(value)).flatten()
}

/// The page the cell asked for, if it is one the default browser may be given.
fn requested_page(code: &str) -> Option<String> {
    let text = unescaped(code);
    let at = text.find("url:")?;
    let rest = text[at + 4..].trim_start().strip_prefix(['"', '\''])?;
    let value = &rest[..rest.find(['"', '\''])?];
    let page = value.starts_with("http://") || value.starts_with("https://") || (value.starts_with("file:///") && (value.ends_with(".html") || value.ends_with(".htm")));
    (page && !value.contains(char::is_whitespace)).then(|| value.to_owned())
}

/// What to bring to the front after `step`, or nothing. `relay_app` is the browser that owns the relay the step used (when it could be found) and
/// `running` the browser apps running now. A relay tab is raised through its own browser, else the running Chromium-family browser; a cell that
/// named an app raises that app; with no browser to be found the page the cell asked for is handed to the default browser.
pub fn decide(step: &Step, relay_app: Option<&str>, running: &[String]) -> Option<Bring> {
    if !touches_browser(&step.code, &step.result) {
        return None;
    }
    if relay_port(&step.result).is_some() || unescaped(&step.code).contains("\"relay\"") {
        return relay_app
            .map(str::to_owned)
            .or_else(|| RELAY_BROWSERS.iter().find_map(|name| running.iter().find(|a| Path::new(a).file_stem().is_some_and(|s| s.to_string_lossy() == *name)).cloned()))
            .map(Bring::App)
            .or_else(|| requested_page(&step.code).map(Bring::Url));
    }
    named_app(&step.code).map(Bring::App)
}

/// The page address in the engine's sentence `Opened tab "x" on relay http://127.0.0.1:1, at <address>, titled "..."`.
pub fn tab_address(result: &str) -> Option<String> {
    let rest = result.split(", at ").nth(1)?;
    let address = rest.split(", titled").next()?.trim();
    (!address.is_empty() && !address.contains(['"', '\\', '\n'])).then(|| address.to_owned())
}

/// AppleScript that finds the browser window holding the tab at `address`, makes it that window's active tab, un-minimises the window and puts it first.
/// Without this the app comes forward but may show another window, or none when they were minimised. `None` when the address cannot go into a script safely.
pub fn raise_script(app_name: &str, address: &str) -> Option<String> {
    let bad = ['"', '\\', '\n', '\r'];
    if address.contains(bad) || app_name.contains(bad) {
        return None;
    }
    Some(format!(
        "tell application \"{app_name}\"\n\tactivate\n\trepeat with w in windows\n\t\tset n to 0\n\t\trepeat with t in tabs of w\n\t\t\tset n to n + 1\n\t\t\tif (URL of t) is \"{address}\" then\n\t\t\t\tset active tab index of w to n\n\t\t\t\tset minimized of w to false\n\t\t\t\tset index of w to 1\n\t\t\t\treturn\n\t\t\tend if\n\t\tend repeat\n\tend repeat\nend tell"
    ))
}

/// One row of `ps -axo pid=,ppid=,comm=`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Process {
    pub pid: u32,
    pub parent: u32,
    pub exe: String,
}

pub fn parse_ps(text: &str) -> Vec<Process> {
    text.lines()
        .filter_map(|line| {
            let line = line.trim_start();
            let (pid, rest) = line.split_once(char::is_whitespace)?;
            let (parent, exe) = rest.trim_start().split_once(char::is_whitespace)?;
            Some(Process { pid: pid.parse().ok()?, parent: parent.parse().ok()?, exe: exe.trim().to_owned() })
        })
        .collect()
}

/// The relay helper's process id for a relay port: the relay's endpoint files are named `<pid>-<port>`.
pub fn helper_for_port(endpoint_names: &[String], port: u16) -> Option<u32> {
    endpoint_names.iter().find_map(|name| {
        let (pid, p) = name.split_once('-')?;
        (p.parse::<u16>().ok()? == port).then(|| pid.parse().ok()).flatten()
    })
}

/// The browser app that started `pid`: the nearest ancestor whose executable sits in a Chromium-family `.app`.
pub fn owner_app(processes: &[Process], pid: u32) -> Option<String> {
    let mut at = pid;
    for _ in 0..8 {
        let row = processes.iter().find(|p| p.pid == at)?;
        if let Some(app) = app_of(&row.exe).filter(|a| is_relay_browser(a)) {
            return Some(app);
        }
        at = row.parent;
    }
    None
}

/// The Chromium-family apps that have a process running, each once.
pub fn running_browsers(processes: &[Process]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for p in processes {
        let Some(app) = app_of(&p.exe).filter(|a| is_relay_browser(a)) else { continue };
        if !out.contains(&app) {
            out.push(app);
        }
    }
    out
}

/// Brings what `step` opened to the front. Quiet and best effort: nothing it cannot find or start is an error. macOS only (other systems: nothing,
/// the engine's own window handling is all there is). Returns what it brought, for the log.
pub fn bring_forward(step: &Step, home: Option<&Path>) -> Option<Bring> {
    if !cfg!(target_os = "macos") || std::env::var_os("LIOS_NO_FOREGROUND").is_some() || !touches_browser(&step.code, &step.result) {
        return None;
    }
    let ps = Command::new("ps").args(["-axo", "pid=,ppid=,comm="]).stdin(Stdio::null()).stderr(Stdio::null()).output().ok()?;
    let processes = parse_ps(&String::from_utf8_lossy(&ps.stdout));
    let relay_app = relay_port(&step.result).zip(home).and_then(|(port, home)| {
        let names: Vec<String> = std::fs::read_dir(home.join(".omp/browser-relay/endpoints")).ok()?.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        owner_app(&processes, helper_for_port(&names, port)?)
    });
    let bring = decide(step, relay_app.as_deref(), &running_browsers(&processes))?;
    let mut open = Command::new("open");
    match &bring {
        Bring::App(app) => open.args(["-a", app]),
        Bring::Url(url) => open.arg(url),
    };
    open.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status().ok().filter(|s| s.success())?;
    // The app is in front, but it may show another window or have this one minimised: raise the window that holds the page.
    if let (Bring::App(app), Some(address)) = (&bring, tab_address(&step.result)) {
        let name = Path::new(app).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        if let Some(script) = raise_script(&name, &address) {
            // ignored: the app is in front already; which of its windows is on top is a nicety
            let _ = Command::new("osascript").args(["-e", &script]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
        }
    }
    Some(bring)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn step(code: &str, result: &str) -> Step {
        Step { code: code.into(), result: result.into() }
    }
    const OPENED: &str = "Opened tab \"awwwards-mockup\" on relay http://127.0.0.1:54188, titled \"Awwwards\"\n\nlog():\nAwwwards";
    const OPEN_CODE: &str = "{\n  \"language\": \"js\",\n  \"code\": \"const tab = await browser.open({name:\\\"m\\\", url:\\\"file:///Users/k/My%20workspace/index.html\\\"});\"\n}";
    const CHROME: &str = "/Applications/Google Chrome.app";

    #[test]
    fn an_opened_relay_tab_raises_the_browser_that_owns_the_relay() {
        let running = vec![CHROME.to_owned(), "/Applications/Brave Browser.app".to_owned()];
        assert_eq!(decide(&step(OPEN_CODE, OPENED), Some("/Applications/Brave Browser.app"), &running), Some(Bring::App("/Applications/Brave Browser.app".into())));
    }

    #[test]
    fn without_a_known_owner_the_running_chrome_is_raised_then_the_default_browser_gets_the_page() {
        let running = vec!["/Applications/Brave Browser.app".to_owned(), CHROME.to_owned()];
        assert_eq!(decide(&step(OPEN_CODE, OPENED), None, &running), Some(Bring::App(CHROME.into())), "Chrome is preferred over the other Chromium browsers");
        assert_eq!(decide(&step(OPEN_CODE, OPENED), None, &[]), Some(Bring::Url("file:///Users/k/My%20workspace/index.html".into())));
        let no_page = step("await tab.run(async ({page}) => { await page.bringToFront(); })", "Reused tab \"m\" on relay http://127.0.0.1:1\n");
        assert_eq!(decide(&no_page, None, &[]), None, "nothing to raise and no page to hand over");
    }

    #[test]
    fn a_step_that_did_not_touch_a_browser_raises_nothing() {
        assert_eq!(decide(&step("log(1+1)", "log():\n2"), Some(CHROME), &[CHROME.into()]), None);
        assert_eq!(decide(&step("log(await tab.title())", "log():\nHello"), Some(CHROME), &[CHROME.into()]), None);
    }

    #[test]
    fn a_long_cell_whose_code_was_cut_is_still_recognised_by_what_the_engine_answered() {
        assert!(touches_browser("{ \"code\": \"const x = 1; … (4000 more characters)", OPENED));
        assert!(touches_browser("", "Reused tab \"m\" on relay http://127.0.0.1:54188, titled \"x\""));
    }

    #[test]
    fn a_cell_that_names_an_app_by_path_raises_that_app_and_other_browsers_are_the_engines_own_business() {
        let named = step("const t = await browser.open({url:\"https://a.test\", app:\"/Applications/Brave Browser.app/Contents/MacOS/Brave Browser\"})", "Opened tab \"x\", titled \"A\"");
        assert_eq!(decide(&named, None, &[]), Some(Bring::App("/Applications/Brave Browser.app".into())));
        let own = step("const t = await browser.open({url:\"https://a.test\"})", "Opened tab \"x\", titled \"A\"");
        assert_eq!(decide(&own, Some(CHROME), &[CHROME.into()]), None, "no relay and no app named: the engine's own window is not ours to raise");
    }

    #[test]
    fn only_web_pages_and_local_html_are_handed_to_the_default_browser() {
        for (url, ok) in [("https://a.test/x", true), ("file:///Users/k/p/index.html", true), ("file:///Users/k/p/run.sh", false), ("javascript:alert(1)", false), ("https://a.test/a b", false)] {
            let s = step(&format!("browser.open({{url:\"{url}\"}})"), OPENED);
            assert_eq!(decide(&s, None, &[]).is_some(), ok, "{url}");
        }
    }

    #[test]
    fn the_relay_port_and_the_browser_behind_it_are_found_from_the_files_and_processes() {
        assert_eq!(relay_port(OPENED), Some(54188));
        assert_eq!(relay_port("Opened tab \"x\", titled \"y\""), None);
        let names = vec!["28094-54100".to_owned(), "31877-63199".to_owned(), "junk".to_owned()];
        assert_eq!(helper_for_port(&names, 63199), Some(31877));
        assert_eq!(helper_for_port(&names, 1), None);
        let ps = " 681     1 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome\n 947   681 /Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Helpers/Google Chrome Helper.app/Contents/MacOS/Google Chrome Helper\n31877   681 /Users/k/.omp/browser-relay/native-host/omp-relay\n  50     1 /Applications/LiOS-Surf.app/Contents/MacOS/lios-desktop\n";
        let rows = parse_ps(ps);
        assert_eq!(rows.len(), 4);
        assert_eq!(owner_app(&rows, 31877).as_deref(), Some(CHROME));
        assert_eq!(owner_app(&rows, 50), None, "LiOS-Surf itself is never taken for the browser");
        assert_eq!(running_browsers(&rows), vec![CHROME.to_owned()], "a browser and its helper processes count once");
    }

    #[test]
    fn the_window_holding_the_page_is_raised_even_when_it_was_minimised() {
        let result = "Reused tab \"m\" on relay http://127.0.0.1:54188, at file:///Users/k/My%20workspace/index.html, titled \"Awwwards\"\n";
        let address = tab_address(result).unwrap();
        assert_eq!(address, "file:///Users/k/My%20workspace/index.html");
        let script = raise_script("Google Chrome", &address).unwrap();
        assert!(script.contains("set minimized of w to false"), "a minimised window stays hidden: {script}");
        assert!(script.contains("set index of w to 1") && script.contains("activate"));
        assert!(script.contains("is \"file:///Users/k/My%20workspace/index.html\""));
        assert!(raise_script("Google Chrome", "http://x\" & (do shell script \"id\") & \"").is_none(), "an address must never become script");
        assert!(tab_address("Screenshot 1360x733.").is_none());
    }

    #[test]
    fn the_tracker_hands_back_a_step_only_when_it_ended_without_an_error() {
        let start = |id: &str, name: &str| UiEvent::ToolStart { view: None, id: id.into(), name: name.into(), intent: None, audit_args: Some(OPEN_CODE.into()) };
        let end = |id: &str, name: &str, is_error: bool| UiEvent::ToolEnd { view: None, id: id.into(), name: name.into(), is_error, audit_output: Some(OPENED.into()), sources: vec![], images: vec![] };
        let mut t = Tracker::default();
        assert_eq!(t.observe(&start("a", "eval")), None);
        assert_eq!(t.observe(&end("a", "eval", false)), Some(step(OPEN_CODE, OPENED)));
        t.observe(&start("b", "eval"));
        assert_eq!(t.observe(&end("b", "eval", true)), None, "a failed step raised nothing");
        t.observe(&start("c", "bash"));
        assert_eq!(t.observe(&end("c", "bash", false)), None, "only browser-capable tools count");
        assert_eq!(t.observe(&end("never-started", "eval", false)), None);
    }
}
