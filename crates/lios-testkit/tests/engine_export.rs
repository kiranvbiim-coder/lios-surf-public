//! The engine's own export writes the whole chat unmasked into the person's folder, and its share sends it to a server, and its statistics page shows every chat under its own name. No route may reach them.

mod common;

use common::*;

#[test]
fn no_route_reaches_the_engines_own_export_share_or_web_pages() {
    let Some(w) = world("engine-export", false, |_, _, _| {}) else { return };
    w.run("Please say hello", approve);
    let handle = w.process.handle();
    let files = || std::fs::read_dir(&w.project).unwrap().map(|e| e.unwrap().file_name()).collect::<Vec<_>>();
    let before = (files(), w.provider.requests().len());
    for typed in ["/export", "/export ", "/export:page.html", "/export page.html", "/export --themes\tpage.html", " /export", "/share", "/share now", "/dump", "/dump all", "/dump anon"] {
        let sent = handle.prompt(typed, std::time::Duration::from_secs(20)).unwrap_err().to_string();
        assert!(sent.contains("Export"), "{typed}: plain words say what to do instead: {sent}");
        assert_eq!(handle.steer(typed, &[]).unwrap_err().to_string(), sent, "{typed} while the AI works");
        assert_eq!(handle.follow_up(typed, &[]).unwrap_err().to_string(), sent, "{typed} queued");
    }
    for typed in ["/stats", "/stats --host 0.0.0.0", "/trace"] {
        let sent = handle.prompt(typed, std::time::Duration::from_secs(20)).unwrap_err().to_string();
        assert!(sent.contains("/session"), "{typed}: plain words say what to do instead: {sent}");
        assert_eq!(handle.steer(typed, &[]).unwrap_err().to_string(), sent, "{typed} while the AI works");
        assert_eq!(handle.follow_up(typed, &[]).unwrap_err().to_string(), sent, "{typed} queued");
    }
    assert!(handle.command("export_html", serde_json::json!({})).is_err(), "nor by the protocol command");
    assert_eq!((files(), w.provider.requests().len()), before, "no page in the folder, nothing sent anywhere");
    // A command that only begins alike, and ordinary words, still go through.
    let turn = w.run("How do I /export a report?", approve);
    assert!(!turn.events.is_empty());
    w.finish();
}
