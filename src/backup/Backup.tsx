import { newLook } from "../newlook/look";
import { useState } from "react";
import { humanErrorOr } from "../humanError";
import { open, save } from "../dialog";
import { makeBackup, restartApp, restoreBackup } from "../ipc";
import { AskFirst } from "../kit/AskFirst";
import { Button, Notice, Switch } from "../kit/parts";

const ZIP = [{ name: "LiOS-Surf backup", extensions: ["zip"] }];

/** What of the window goes into a backup: the learnt words only on a yes. */
export function forBackup(window: Record<string, string>, words: boolean): Record<string, string> {
  const { "lios-learnt": learnt, ...rest } = window;
  return words && learnt !== undefined ? { ...rest, "lios-learnt": learnt } : rest;
}

/** Settings > Help: everything of the person's own in one file, and putting it back on this or a new computer. */
export function Backup() {
  const [busy, setBusy] = useState<string | null>(null);
  // The learnt words are the person's own words: in a backup only where they say so, each time.
  const [words, setWords] = useState(false);
  const [said, setSaid] = useState<{ text: string; wrong?: boolean; restart?: boolean } | null>(null);
  const run = async (doing: string, job: () => Promise<string | null>, restart = false) => {
    setBusy(doing); setSaid(null);
    try { const text = await job(); if (text) setSaid({ text, restart }); } catch (e) { setSaid({ text: humanErrorOr(e, "That did not work. Try another folder."), wrong: true }); } finally { setBusy(null); }
  };
  const make = () => run("Saving your backup…", async () => {
    const path = await save({ defaultPath: `LiOS-Surf backup ${new Date().toISOString().slice(0, 10)}.zip`, filters: ZIP });
    if (!path) return null;
    const done = await makeBackup(path, forBackup({ ...localStorage }, words));
    return `Saved: ${done.files} files, ${Math.ceil(done.bytes / 1048576)} MB.${done.left ? ` Links and downloaded program parts were left out: ${done.left}.` : ""}${done.missed.length ? ` NOT saved, because they could not be read: ${done.missed.slice(0, 10).join(", ")}${done.missed.length > 10 ? ` and ${done.missed.length - 10} more` : ""}.` : ""}`;
  });
  const back = () => run("Putting your work back…", async () => {
    const path = await open({ filters: ZIP, multiple: false, directory: false });
    if (typeof path !== "string") return null;
    const done = await restoreBackup(path);
    // Like the files: what is already chosen here stays.
    for (const [key, value] of Object.entries(done.window)) if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
    return `Put back ${done.files} files${done.kept ? `; ${done.kept} were already there and were left as they are` : ""}${done.setAside ? ". Your own helpers and instructions are in Documents, in LiOS-Surf restored, and are not switched on" : ""}${done.jobsUnread ? ". Your saved jobs could not be read from this backup. The file is in Documents, in LiOS-Surf restored, in From your backup (not switched on)" : ""}. Close LiOS-Surf and open it again.`;
  }, true);
  return (
    <section data-testid="backup" data-added="">
      <h3>Backup and moving to a new computer</h3>
      <p className="k-lead"><strong>Saved in one file:</strong> your chats and their pictures, what the AI has learned, your saved jobs, your Company watch list, your name, unsaved sheets and documents, your main settings and the files in your folders.</p>
      <p className="k-lead"><strong>Not saved:</strong> the work of a team, also documents shared with you (keep a copy of your own of what you must not lose), sign-ins, AI keys, the address and key of your own AI server, the Company watch key, team keys, permissions, usage limits, your calendar link, recordings and installed Suites. Sign in, set your limits and add them again. A team that is on one computer only has no second copy of its work: add a second computer to it. A project's connection to GitHub has to be set up again. Saved jobs come back without their times of day: set those again. Skills the AI wrote down itself are put beside your helpers, not switched on. Only your model choice and a few behaviour settings come back; folders this computer does not know are put in Documents, in LiOS-Surf restored.</p>
      <p className="k-lead"><strong>Keep the file private:</strong> it is not locked. Anyone who has it can read it, also any password or key written in your files or chats.</p>
      <p className="k-says">Put the words learnt for suggestions into the backup too <Switch label="Put the learnt words into the backup" on={words} onChange={setWords} /></p>
      <div className="k-actions"><Button disabled={!!busy} onClick={() => void make()}>Save a backup</Button>{!busy && <AskFirst quiet={!newLook()} label="Put a backup back" question="Only put back a backup you made yourself: what the AI learned and your saved jobs come back with it, and it will follow them." yes="Choose the file" no="Cancel" onYes={() => void back()} />}</div>
      {busy && <Notice>{busy}</Notice>}
      {said && <Notice kind={said.wrong ? "error" : undefined} actions={said.restart ? <Button dense ink onClick={() => void restartApp()}>Close and open again</Button> : undefined}>{said.text}</Notice>}
    </section>
  );
}
