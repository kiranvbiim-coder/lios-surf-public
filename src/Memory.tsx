import { humanErrorOr } from "./humanError";
import { useEffect, useState } from "react";
import { brand } from "./brand";
import { changeMemory, memoryList, type RememberedNow, type Remembered } from "./ipc";
import { Button, Field, Notice, State, TextArea } from "./kit/parts";
import { forgetLearned, forgetQuestion, learnedLine, loadLibrary, plainName, waysHere, type Learned } from "./libraryLogic";
import { dayOf, folders, rememberedHere, whereItHolds } from "./memoryLogic";
import { Select } from "./kit/Select";
import { Asks } from "./pageParts";

const SHOWN = 60;

/** One memory: its words, where it holds, and the two things that can be done with it. */
function One({ memory, open, busy, wrong, onOpen, onSave }: { memory: Remembered; open: "change" | "forget" | null; busy: boolean; wrong?: string; onOpen: (what: "change" | "forget" | null) => void; onSave: (text: string | null) => void }) {
  const [text, setText] = useState(memory.text), [all, setAll] = useState(false), long = memory.text.length > 400;
  return (
    <li data-store={memory.store}>
      {open === "change" ? <form onSubmit={(e) => { e.preventDefault(); if (text.trim() && !busy) onSave(text.trim()); }}>
        <TextArea label="What the AI should remember" rows={3} value={text} onChange={setText} autoFocus error={wrong} />
        <div className="k-actions"><Button ink dense type="submit" busy={busy} disabled={!text.trim() || text.trim() === memory.text.trim()}>Save</Button><Button quiet dense onClick={() => onOpen(null)}>Leave it as it was</Button></div>
      </form> : <>
        <p>{brand(long && !all ? `${memory.text.slice(0, 380)}…` : memory.text)}{long && <> <button type="button" className="link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Less" : "All of it"}</button></>}</p>
        <span className="k-actions"><small>{[whereItHolds(memory), dayOf(memory.at)].filter(Boolean).join(", ")}</small>
          {memory.store === "said" && !memory.hidden && <Button quiet dense disabled={busy} aria-label={`Change: ${memory.text.slice(0, 60)}`} onClick={() => { setText(memory.text); onOpen("change"); }}>Change</Button>}
          <Button quiet dense disabled={busy} aria-label={`Forget: ${memory.text.slice(0, 60)}`} onClick={() => onOpen("forget")}>Forget</Button></span>
        {open === "forget" && <Asks label="Forget this" answers={<><Button danger dense busy={busy} onClick={() => onSave(null)}>Forget it</Button><Button quiet dense autoFocus onClick={() => onOpen(null)}>Keep it</Button></>}>
          <p>The AI will not know this any more. It cannot be brought back. The chat it came from stays as it is{memory.store === "said" ? ", and a summary in this list can still speak of it" : ""}.</p>{wrong && <p className="k-wrong" role="alert">{wrong}</p>}</Asks>}
      </>}
    </li>
  );
}

/** The ways of working the AI wrote down for itself (the Library's "Learned by the assistant"), here too: one page holds all that was learnt. */
export function Ways({ all, find = "", onForget }: { all: Learned[]; find?: string; onForget: (name: string) => Promise<unknown> }) {
  const [asking, setAsking] = useState<string | null>(null), [open, setOpen] = useState<string | null>(null), [busy, setBusy] = useState(false), [wrong, setWrong] = useState<string>(), [said, setSaid] = useState("");
  const forget = async (name: string) => {
    setBusy(true); setWrong(undefined);
    try { await onForget(name); setAsking(null); setSaid(`Forgotten: ${plainName(name)}. A chat that is open now may still speak of it until you open it again.`); }
    catch (e) { setWrong(humanErrorOr(e, "That could not be changed. Try again.")); } finally { setBusy(false); }
  };
  const shown = waysHere(all, find);
  if (shown.length === 0 && !said) return null;
  return <section aria-label="Ways of working it has learnt">
    <h3>Ways of working it has learnt</h3>
    {said && <p className="k-says" role="status">{said}</p>}
    <ul className="memories">{shown.map((l) => { const title = plainName(l.name); return <li key={l.name}>
      <p><strong>{title}</strong>: {brand(l.description)}</p>
      {l.hidden && <p className="k-wrong">A key was hidden here: it is still in what LiOS wrote down. Forget removes it.</p>}
      {open === l.name && <p>{brand(l.text)}</p>}
      <span className="k-actions"><small>{brand(learnedLine(l))}</small>
        {l.text && <Button quiet dense aria-expanded={open === l.name} aria-label={`${open === l.name ? "Close" : "Read it all"}: ${title}`} onClick={() => setOpen(open === l.name ? null : l.name)}>{open === l.name ? "Close" : "Read it all"}</Button>}
        <Button quiet dense disabled={busy} aria-label={`Forget: ${title}`} onClick={() => { setWrong(undefined); setSaid(""); setAsking(l.name); }}>Forget</Button></span>
      {asking === l.name && <Asks label="Forget this way of working" answers={<><Button danger dense busy={busy} onClick={() => void forget(l.name)}>Forget it</Button><Button quiet dense autoFocus onClick={() => setAsking(null)}>Keep it</Button></>}>
        <p>{forgetQuestion(title)}</p>{wrong && <p className="k-wrong" role="alert">{wrong}</p>}</Asks>}
    </li>; })}</ul>
  </section>;
}

/** What the AI keeps from chat to chat: to read, to correct, to take away. */
export function Memory({ start = null, startWays = [], startFind = "", projectId = null }: { start?: RememberedNow | null; startWays?: Learned[]; startFind?: string; projectId?: string | null }) {
  const [ways, setWays] = useState<Learned[]>(startWays), [waysProblem, setWaysProblem] = useState<string | null>(null);
  const readWays = () => loadLibrary(projectId).then((l) => { setWays(l.learned); setWaysProblem(null); }, (e) => setWaysProblem(String(e).replace(/^Error: /, "")));
  useEffect(() => { if (!start) void readWays(); }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [now, setNow] = useState<RememberedNow | null>(start), [problem, setProblem] = useState<string | null>(null);
  const [find, setFind] = useState(startFind), [folder, setFolder] = useState(""), [most, setMost] = useState(SHOWN);
  const [open, setOpen] = useState<{ id: string; what: "change" | "forget" } | null>(null), [busy, setBusy] = useState(false), [wrong, setWrong] = useState<string>(), [said, setSaid] = useState("");
  const read = () => { setProblem(null); return memoryList().then(setNow, (e) => setProblem(humanErrorOr(e, "What LiOS remembers could not be read."))); };
  useEffect(() => { if (!start) void read(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (m: Remembered, text: string | null) => {
    setBusy(true); setWrong(undefined);
    try {
      const done = await changeMemory({ bank: m.bank, store: m.store, id: m.id, was: m.hidden ? null : m.text, text });
      setSaid(done ? (text === null ? "Forgotten." : "Saved. The AI knows the new words from its next look.") : "This changed in the meantime. Here is how it is now.");
      setOpen(null); await read();
    } catch (e) { setWrong(humanErrorOr(e, "That could not be changed. Try again.")); } finally { setBusy(false); }
  };
  if (problem) return <Notice kind="error" actions={<Button dense onClick={() => void read()}>Try again</Button>}>{problem}</Notice>;
  if (!now) return <State kind="loading" title="Reading what the AI remembers…" rows={4} />;
  const all = rememberedHere(now.memories, find, folder), names = folders(now.memories);
  return (
    <div className="k-stack" data-added="" data-testid="memory">
      <p className="k-lead">The AI keeps some facts from one chat to the next: what you told it, what it learned about your work. They stay on this computer; what fits is given to the AI with your messages.</p>
      {waysProblem && <Notice kind="error" actions={<Button dense onClick={() => void readWays()}>Try again</Button>}>{waysProblem}</Notice>}
      {now.memories.length === 0 && ways.length === 0 && <State kind="empty" title="Nothing is remembered yet" says="Say to the AI in a chat: remember that…" />}
      {now.memories.length === 0 && ways.length > 0 && <div className="p-find"><Field label="Find in what is remembered" labelHidden placeholder="Find" value={find} onChange={setFind} /></div>}
      {now.memories.length > 0 && <>
        <div className="p-find"><Field label="Find in what is remembered" labelHidden placeholder="Find" value={find} onChange={(v) => { setFind(v); setMost(SHOWN); }} />
          {names.length > 1 && <Select label="Which folder" value={folder} choices={[{ id: "", label: "All folders" }, ...names.map((n) => ({ id: n, label: n }))]} onChange={(f) => { setFolder(f); setMost(SHOWN); }} />}</div>
        <p className="k-says" role="status">{said || `${all.length === now.memories.length ? all.length : `${all.length} of ${now.memories.length}`} remembered${now.more ? ". There are more; the newest are here" : ""}.`}</p>
        {all.length === 0 ? null : <ul className="memories" aria-label="What LiOS remembers">
          {all.slice(0, most).map((m) => { const is = open?.id === `${m.bank}/${m.id}`; return <One key={`${m.bank}/${m.id}`} memory={m} open={is ? open.what : null} busy={busy} wrong={is ? wrong : undefined} onOpen={(what) => { setWrong(undefined); setSaid(""); setOpen(what && { id: `${m.bank}/${m.id}`, what }); }} onSave={(text) => void save(m, text)} />; })}
        </ul>}
        {all.length > most && <Button onClick={() => setMost(most + SHOWN)}>Show more</Button>}
      </>}
      {(find.trim() || folder) && all.length === 0 && waysHere(ways, find).length === 0 && <State kind="empty" title="Nothing found" />}
      <Ways all={ways} find={find} onForget={async (name) => { await forgetLearned(name); await readWays(); }} />
    </div>
  );
}
