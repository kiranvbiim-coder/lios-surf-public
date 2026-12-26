// Sharing on one page: tick who, read below what that means (the words follow the ticks), press the yes. Nothing is shared before it.
import { useState } from "react";
import { Button, Field, Notice, Tick } from "../kit/parts";
import { Sheet } from "../kit/Sheet";
import type { PersonId } from "../../team/ui/source.ts";
import type { Together } from "./together";
import { andList } from "./who";

export function ShareSheet({ to, name, leftOut = [], share, onClose }: { to: Together; name: string; /** What the file holds that the shared one will not. */ leftOut?: readonly string[]; /** Makes the shared one and answers its id. */ share: (title: string, people: PersonId[]) => Promise<string>; onClose: () => void }) {
  const [title, setTitle] = useState(name), [chosen, setChosen] = useState<PersonId[]>([]), [busy, setBusy] = useState(false), [wrong, setWrong] = useState("");
  const me = to.source.me().id, people = to.source.people().filter((p) => p.id !== me && !p.removed);
  const label = (id: PersonId) => { const p = people.find((x) => x.id === id); return `${p?.name ?? "someone"}${p?.about ? ` (${p.about})` : ""}${to.checked(id) ? "" : " · Not checked yet"}`; };
  // Only those who are still there: a person may have left while the question stood.
  const still = chosen.filter((id) => people.some((p) => p.id === id));
  // Who besides the sharer can let further people in (CONTRACT, scope_add): a named owner or admin.
  const door = to.source.door(), adders = door === "loading" ? [] : still.filter((id) => door.roles[id] === "owner" || door.roles[id] === "admin");
  const adds = andList(["You", ...adders.map((id) => people.find((p) => p.id === id)!.name)]);
  const yes = () => {
    setBusy(true); setWrong("");
    share(title.trim(), still).then((id) => { onClose(); to.show(id); }, (cause: unknown) => { setWrong(cause instanceof Error ? cause.message : String(cause)); setBusy(false); });
  };
  const foot = <><Button quiet disabled={busy} onClick={onClose}>Cancel</Button><Button main busy={busy} disabled={!title.trim() || !still.length || door === "loading"} onClick={yes}>Yes, share it</Button></>;
  return <Sheet title="Share" size="small" onClose={busy ? () => {} : onClose} foot={people.length ? foot : undefined} data-testid="share">
    {!people.length ? <><p>Nobody to share with yet. Invite a person first; until then this stays with you alone.</p>{to.invite && <Button ink onClick={() => { onClose(); to.invite!(); }}>Invite someone</Button>}</>
      : <><Field label="Name the others will see" value={title} onChange={setTitle} />
        {people.map((p) => <Tick key={p.id} on={chosen.includes(p.id)} disabled={busy} onChange={(on) => setChosen((was) => (on ? [...was, p.id] : was.filter((x) => x !== p.id)))}>{label(p.id)}</Tick>)}
        {still.length > 0 && <><p>Share <q>{title.trim()}</q> with {andList(still.map(label))}?</p>
        <p>Only you and they can open it, on all your computers and theirs. Nobody else can, also not whoever runs your group. {adds} can add others, who then read all of it.</p>
        <p>A rescue key does not bring it back: if everybody who has it loses their computers, it is gone.</p>
        <p>They can read it and change it. What has reached their computer stays with them, also if you take them off later. The shared one is a copy: yours stays as it is, and later changes here do not go to them.</p>
        {leftOut.length > 0 && <p>Not in the shared copy: {leftOut.join(", ")}.</p>}</>}</>}
    {wrong && <Notice kind="error">{wrong}</Notice>}
  </Sheet>;
}
