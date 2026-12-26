/** F22: Chrome is offered once, after the first opening's steps, never needed. "Later" is one press and the offer never comes back by itself. */
import { useEffect, useState } from "react";
import { browserConnect, browserStatus } from "../ipc";
import { quiet } from "../failed";
import { humanErrorOr } from "../humanError";
import { firstStart } from "./AppShell";
import { answerChrome, chromeDue } from "./chromeDue";

export function ChromeOffer() {
  const [show, setShow] = useState(false), [sure, setSure] = useState(false), [busy, setBusy] = useState(false), [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    if (!chromeDue(firstStart())) return;
    void browserStatus().then((s) => setShow(s.chromeFound && !(s.enabled && s.registered)), quiet("Chrome is then not offered here; it stays under its own page"));
  }, []);
  if (!show) return null;
  const answer = (as: string) => { answerChrome(as); setShow(false); };
  const connect = () => {
    setBusy(true); setSaid(null);
    browserConnect().then((r) => { answerChrome("done"); setSure(false); setSaid(r.message); }, (e) => setSaid(humanErrorOr(e, "Chrome could not be connected. Try again from the browser page."))).finally(() => setBusy(false));
  };
  return (
    <div className="home-first home-chrome" data-testid="chrome-offer">
      {said ? <p role="status">{said}</p> : <p>{sure ? "Chrome will close and reopen once, with your tabs restored. Save anything you are typing first." : "With Chrome connected, LiOS works in your own tabs, with your logins. You can do without. Chrome may restart once."}</p>}
      <div className="home-chrome-do">
        {said ? <button type="button" className="home-later" onClick={() => setShow(false)}>Close</button> : <>
          <button type="button" className="big-button" disabled={busy} onClick={() => (sure ? connect() : setSure(true))}>{busy ? "Connecting…" : sure ? "Connect and restart Chrome" : "Connect Chrome"}</button>
          <button type="button" className="home-later" disabled={busy} onClick={() => answer("later")}>Later</button></>}
      </div>
    </div>
  );
}
