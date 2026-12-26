import { useState } from "react";
import { makeSupportBundle } from "./ipc";
import { Button, Notice } from "./kit/parts";

/** Settings > Help: one file to send when something is wrong. What is in it and what is not: crates/lios-engine/src/support.rs. */
export function SupportFile() {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ fileName: string; folder: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const make = async () => {
    setBusy(true); setError(null); setDone(null);
    try { setDone(await makeSupportBundle()); } catch (e) { setError(String(e)); } finally { setBusy(false); }
  };
  return (
    <section data-testid="help">
      <h3>Support file</h3>
      <p className="k-lead">If something is not working, make a support file and send it to us. It holds no chats, no files and nothing a Suite was asked or answered. Keys, email addresses and the paths of your files are taken out where LiOS knows their form. An error line can still name a file or a person: look through it before you send it.</p>
      <div className="k-actions"><Button disabled={busy} onClick={() => void make()}>{busy ? "Making the file…" : "Make a support file"}</Button></div>
      {done && <Notice data-testid="support-done">Saved in your {done.folder} folder as {done.fileName}.</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
    </section>
  );
}
