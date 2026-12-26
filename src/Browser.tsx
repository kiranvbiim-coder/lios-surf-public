import { useEffect, useState } from "react";
import { browserConnect, browserDisconnect, browserHideBar, browserStatus, type BrowserStatus } from "./ipc";
import { Button, Notice, State } from "./kit/parts";
import { type Heard, clock, forget, hear, heard } from "./lastAnswer";
import { Asks, Status } from "./pageParts";

const LAST = "browser";
/** Lets the AI work in the person's own Chrome tabs. */
export function BrowserTab() {
  const [s, setS] = useState<BrowserStatus | null>(null);
  const [note, setNote] = useState<Heard<string> | null>(() => heard<string>(LAST));
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const say = (words: string) => setNote(hear(LAST, words));
  const [unread, setUnread] = useState<string | null>(null);
  const refresh = () => browserStatus().then((now) => { setUnread(null); setS(now); }, (e) => setUnread(String(e)));
  useEffect(() => { void refresh(); }, []);
  const act = async (f: () => Promise<unknown>) => {
    setBusy(true);
    try { const r = await f(); if (r && typeof r === "object" && "message" in r) say(String((r as { message: string }).message)); else if (typeof r === "string") say(r); else { forget(LAST); setNote(null); } }
    catch (e) { say(String(e)); } finally { setBusy(false); setConfirm(false); void refresh(); }
  };
  const answer = note && <div className="p-last" data-added=""><p className="k-says">Last answer, {clock(note.at)}</p><pre className="p-out" data-testid="browser-note">{note.said}</pre></div>;
  const failed = unread && <Notice kind="error" actions={<Button dense onClick={() => void refresh()}>Try again</Button>}>How it stands could not be read. {unread}</Notice>;
  if (!s) return <div className="k-stack">{failed || <State kind="loading" title="Checking…" />}{answer}</div>;
  const on = s.enabled && s.registered;
  return (
    <div className="k-stack" data-testid="browser-tab">
      <p className="p-state" data-testid="browser-state"><Status tone={on ? (s.connected ? "ok" : "warn") : "off"}>{on ? (s.connected ? "On, Chrome connected" : "On, waiting for Chrome") : "Off"}</Status></p>
      <p className="k-lead">Let the AI open pages, click and type in your own Chrome, with your logins. It works in any tab while this is on.</p>
      {failed}
      {!s.chromeFound && <Notice kind="warning">Chrome was not found on this computer.</Notice>}
      {!on && !confirm && <div className="k-actions"><Button disabled={busy || !s.chromeFound} onClick={() => (s.registered ? void act(browserConnect) : setConfirm(true))}>Connect my Chrome</Button></div>}
      {confirm && <Asks answers={<><Button main disabled={busy} onClick={() => void act(browserConnect)}>Connect and restart Chrome</Button><Button quiet onClick={() => setConfirm(false)}>Cancel</Button></>}>
        <p>Chrome will close and reopen once, with your tabs restored. Save anything you are typing first.</p></Asks>}
      {on && <div className="k-actions"><Button disabled={busy} onClick={() => void act(browserDisconnect)}>Turn off</Button>
        <Button disabled={busy} title="Chrome restarts without the “started debugging this browser” bar" onClick={() => void act(browserHideBar)}>Hide Chrome’s debugging bar</Button></div>}
      {busy && <p className="k-says" role="status">Working…</p>}
      {answer}
    </div>
  );
}
