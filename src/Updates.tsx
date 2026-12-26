import { useEffect, useState } from "react";
import { quiet } from "./failed";
import { checkUpdate, updatesSetUp } from "./ipc";
import { Button, Notice } from "./kit/parts";
import { dailyLook, installAndOpenAgain, looked } from "./updateRun";

const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Settings > Help: a newer version, looked for on the person's press (src-tauri/src/app_update.rs). */
export function Updates() {
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [newer, setNewer] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; wrong?: boolean } | null>(null);
  useEffect(() => { void updatesSetUp().then(setOn, quiet("the part then stays away")); }, []);
  const run = async (doing: string, job: () => Promise<void>) => {
    setBusy(doing); setSaid(null);
    try { await job(); } catch (e) { setSaid({ text: words(e), wrong: true }); } finally { setBusy(null); }
  };
  const look = () => run("Looking…", async () => { const version = await checkUpdate(); setNewer(version); if (!version) setSaid({ text: "You have the newest version." }); });
  if (on === null) return null;
  return (
    <section data-testid="updates">
      <h3>Updates</h3>
      {!on ? <p className="k-lead">Updates are not set up in this build.</p> : <>
        <p className="k-lead">LiOS-Surf looks for a newer version once a day, and when you press. It never puts one in by itself.{newer && ` Version ${newer} is ready.`}</p>
        <div className="k-actions"><Button disabled={!!busy} onClick={() => void (newer ? run("Fetching and checking it…", installAndOpenAgain) : look())}>{newer ? "Install and open again" : "Look for a new version"}</Button></div>
      </>}
      {busy && <Notice>{busy}</Notice>}
      {said && <Notice kind={said.wrong ? "error" : undefined}>{said.text}</Notice>}
    </section>
  );
}

/** Over the message box, when the daily look found a newer version. A build without updates asks nobody. */
export function UpdateOffer() {
  const [newer, setNewer] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined, gone = false;
    const look = () => void dailyLook().then((version) => { if (!gone && version) setNewer(version); }, quiet("no answer now: asked again within the hour"));
    void updatesSetUp().then((on) => { if (on && !gone) { look(); timer = setInterval(look, 3_600_000); } }, quiet("no updates then"));
    return () => { gone = true; clearInterval(timer); };
  }, []);
  if (!newer) return null;
  const install = () => { setBusy(true); setSaid(null); void installAndOpenAgain().catch((e: unknown) => setSaid(words(e))).finally(() => setBusy(false)); };
  return (
    <div className="banner" role="status" data-testid="update-offer">
      {said ?? (busy ? "Fetching and checking the new version…" : `Version ${newer} of LiOS-Surf is ready.`)}{" "}
      <button type="button" className="link" disabled={busy} onClick={install}>Install and open again</button>{" "}
      <button type="button" className="link" disabled={busy} onClick={() => { looked(); setNewer(null); }}>Later</button>
    </div>
  );
}
