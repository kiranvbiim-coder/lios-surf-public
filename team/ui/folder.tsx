// The shared folder of a team, on the screen People: choosing it, what is wrong with it and what helps, who uses it, and whose access has to be taken away.
import { useId, useState } from "react";
import { Ask, Button, Dialog, Notice, useAct } from "./parts.tsx";
import type { FolderView, PeopleSource } from "./source.ts";

/** Somebody was taken out: LiOS can't close the folder itself to them. It stays until somebody says that it is done. */
export function FolderAccess({ source }: { source: PeopleSource }) {
  const act = useAct(), all = source.folder?.()?.access ?? [];
  return <>{all.map((a) => <Notice key={a.id} tone="warn" title={`Take ${a.name}'s access to the shared folder away`} actions={<Button disabled={act.busy} onClick={() => void act.run(() => source.accessTaken!(a.id))}>I have done it</Button>}>{a.text}</Notice>)}{act.error && <Notice tone="bad" title="That didn't work">{act.error}</Notice>}</>;
}
export function SharedFolderPart({ source }: { source: PeopleSource }) {
  const f = source.folder?.(), act = useAct(), [open, setOpen] = useState<"choose" | "leave" | "again" | null>(null); if (!f) return null;
  const people = f.people.filter((p) => p.last), never = f.people.filter((p) => !p.last), names = (l: FolderView["people"]) => new Intl.ListFormat("en").format(l.map((p) => p.name));
  return <section aria-label="Shared folder"><h2>Shared folder</h2>
    {!f.path ? <><p className="mut">For computers that can't reach each other or are never on together. It is a folder you all have: in Google Drive, OneDrive, Dropbox or on a server. LiOS puts everything in it locked: only people in your team can read it. Somebody who leaves can still read what was there before, but nothing new.</p><div><Button onClick={() => setOpen("choose")}>Use a shared folder</Button></div></>
      : <><p className="mut tiny" title={f.path}><bdi>{f.path}</bdi></p>
        {f.title && (f.wrong ? <Notice tone="warn" title={f.title} actions={f.state === "emptied" ? <Button onClick={() => setOpen("again")}>Write everything again</Button> : undefined}>{f.text}</Notice> : <p className="mut" role="status">{f.title}. {f.text}</p>)}
        {open === "again" && <Ask question="Write everything again?" yes="Write it again" no="Not now" busy={act.busy} onNo={() => setOpen(null)} onYes={() => void act.run(() => source.writeFolderAgain!()).then((ok) => ok && setOpen(null))}><p className="mut">If the files are still in the bin of your Drive, OneDrive or Dropbox, putting them back is quicker.</p></Ask>}
        {f.more.map((m) => <p key={m} className="mut">{m}</p>)}
        {f.lost.map((l) => <Notice key={l.id} tone="warn" title="A file is lost" actions={<Button disabled={act.busy} onClick={() => void act.run(() => source.lostFile!(l.id))}>OK</Button>}>{l.text}</Notice>)}
        {people.length > 0 && <p className="mut">Also used by {people.map((p) => `${p.name} (last time: ${new Date(p.last!).toLocaleString([], { day: "numeric", month: "long", hour: "numeric", minute: "2-digit" })})`).join(", ")}.</p>}
        {never.length > 0 && !f.wrong && <p className="mut">Not seen there yet: {names(never)}. Each of you chooses the folder once on every computer.</p>}
        {open === "leave" ? <Ask question="Stop using the shared folder on this computer?" yes="Stop using it" no="Keep it" busy={act.busy} onNo={() => setOpen(null)} onYes={() => void act.run(() => source.leaveFolder!()).then((ok) => ok && setOpen(null))}><p className="mut">What LiOS has put in stays there for the others. This computer then gets news only from computers it reaches directly.</p></Ask>
          : <div className="t-row"><Button dense disabled={act.busy} onClick={() => void act.run(() => source.lookInFolder!())}>Look now</Button><Button dense quiet onClick={() => setOpen("choose")}>Choose another folder</Button><Button dense quiet onClick={() => setOpen("leave")}>Stop using it</Button></div>}</>}
    {act.error && <Notice tone="bad" title="That didn't work">{act.error}</Notice>}
    {open === "choose" && <Choose source={source} had={!!f.path} onClose={() => setOpen(null)} />}
  </section>;
}
/** With `pickFolder` the system's own window asks for it; without, the path is typed. */
function Choose({ source, had, onClose }: { source: PeopleSource; had: boolean; onClose: () => void }) {
  const [path, setPath] = useState(""), { run, busy, error, clear } = useAct(), form = useId(), pick = source.pickFolder;
  const go = () => run(async () => { const p = pick ? await pick() : path.trim(); if (!p) return false; await source.chooseFolder!(p); onClose(); return true; });
  return <Dialog title={had ? "Choose another folder" : "Use a shared folder"} onClose={onClose} foot={<Button type="submit" form={form} main disabled={busy || (!pick && !path.trim())}>{pick ? "Choose the folder" : "Use this folder"}</Button>}>
    <form id={form} onSubmit={(e) => { e.preventDefault(); if (!busy) void go(); }}>
      <ol><li>One of you makes an empty folder only for this team, in Google Drive, OneDrive, Dropbox or on a server.</li><li>Share it with everybody in the team, with the right to change files.</li><li>Each of you chooses it here, on every computer you use.</li></ol>
      {!pick && <label className="field">Where it is on this computer<input value={path} onChange={(e) => { setPath(e.target.value); clear(); }} spellCheck={false} autoComplete="off" aria-invalid={!!error} /></label>}
      {error && <p className="bad" role="alert">{error}</p>}
      <p className="mut">The company that keeps the folder can see how many computers use it, when and about how much. It can't read anything.</p></form>
  </Dialog>;
}
