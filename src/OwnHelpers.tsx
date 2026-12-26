import { useEffect, useState } from "react";
import { brand } from "./brand";
import { type HelperReach, type HelperWords, type OwnHelper, ownHelpers, removeOwnHelper, saveOwnHelper } from "./ipc";
import { Button, Card, Field, Notice, Row, State, TextArea } from "./kit/parts";
import { Select } from "./kit/Select";
import { Asks } from "./pageParts";

const EMPTY: HelperWords = { name: "", description: "", words: "", reach: "all" };
const REACH: { id: HelperReach; label: string; detail: string }[] = [
  { id: "all", label: "Everything the AI may do", detail: "The same rules about asking you first hold for it." },
  { id: "looks", label: "Only look", detail: "It reads files and searches the web. It changes nothing and uses no Suites and no tool servers." },
];
const badName = (name: string) => (name && !/^[A-Za-z0-9_-]{1,40}$/.test(name) ? "A name uses letters, numbers, dashes and underscores only, no spaces (up to 40)." : undefined);

/** One helper to write or to change. What was typed stays when it could not be saved. */
function Form({ was, onSaved, onClose }: { was: OwnHelper | null; onSaved: (saved: OwnHelper) => void; onClose: () => void }) {
  const [typed, setTyped] = useState<HelperWords>(was ? { name: was.name, description: was.description, words: was.words, reach: was.reach } : EMPTY), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const set = (part: Partial<HelperWords>) => { setTyped((t) => ({ ...t, ...part })); setProblem(null); };
  const save = async () => {
    setBusy(true); setProblem(null);
    try { onSaved(await saveOwnHelper(was, { ...typed, name: typed.name.trim(), description: typed.description.trim(), words: typed.words.trim() })); } catch (e) { setProblem(String(e).replace(/^Error: /, "")); setBusy(false); }
  };
  const choices = was?.reach === "own" ? [...REACH, { id: "own" as const, label: "Its own list", detail: `Written in its file: ${was.tools.join(", ") || "nothing"}.` }] : REACH;
  return (
    <Card title={was ? `Change ${was.name}` : "A new helper"}>
      <form className="k-stack" onSubmit={(e) => { e.preventDefault(); if (!busy) void save(); }}>
        <Field label="Name" value={typed.name} placeholder="letter-reader" error={badName(typed.name)} onChange={(name) => set({ name })} autoFocus />
        <Field label="What it is for" value={typed.description} placeholder="Reads letters and says what they ask for" says="By this the AI chooses it for a part of its work." onChange={(description) => set({ description })} />
        <TextArea label="What it should do" value={typed.words} rows={10} placeholder="Read the letter. Say in three lines what it asks for and until when." says="It is told this each time it starts. Write no keys or passwords here." onChange={(words) => set({ words })} />
        <div className="k-field"><span className="p-label" aria-hidden="true">What it may do</span><Select label="What it may do" value={typed.reach} choices={choices.map(({ id, label }) => ({ id, label }))} onChange={(reach) => set({ reach: reach as HelperReach })} /><p className="k-says">{choices.find((c) => c.id === typed.reach)?.detail}</p></div>
        {was && was.kept.length > 0 && <p className="k-says">Kept as it is in its file: {was.kept.join(", ")}.</p>}
        {problem && <Notice kind="error">{brand(problem)}</Notice>}
        <div className="k-actions"><Button type="submit" ink busy={busy} disabled={!typed.name.trim() || !!badName(typed.name.trim()) || !typed.description.trim() || !typed.words.trim()}>Save</Button><Button quiet onClick={onClose}>Not now</Button></div>
      </form>
    </Card>
  );
}

/** Helpers the person wrote: the AI in a chat can give them a part of its work. Which model each uses, and whether it is used, stands with all the others under "Each helper". */
export function OwnHelpers({ onEach, onBack }: { onEach: () => void; onBack: () => void }) {
  const [list, setList] = useState<OwnHelper[] | null>(null), [problem, setProblem] = useState<string | null>(null), [note, setNote] = useState<string | null>(null);
  const [open, setOpen] = useState<OwnHelper | "new" | null>(null), [asking, setAsking] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const failed = (e: unknown) => setProblem(String(e).replace(/^Error: /, "")), load = () => ownHelpers().then((l) => { setList(l); }, failed);
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const show = (what: OwnHelper | "new" | null) => { setOpen(what); setAsking(null); setNote(null); setProblem(null); };
  const remove = async (h: OwnHelper) => {
    setBusy(true); setProblem(null); setNote(null);
    try { await removeOwnHelper(h); setNote(`${h.name || h.file} is in the Trash. A chat that is open now still knows it.`); await load(); } catch (e) { failed(e); } finally { setBusy(false); setAsking(null); }
  };
  return (
    <div className="k-stack" data-testid="own-helpers">
      <p className="k-lead">A helper does a part of the work beside the chat. Here you write your own: a name, what it is for, and what it should do.</p>
      {note && <Notice>{note}</Notice>}
      {problem && <Notice kind="error" actions={list === null && <Button dense onClick={() => { setProblem(null); void load(); }}>Try again</Button>}>{brand(problem)}</Notice>}
      {open ? <Form key={open === "new" ? "new" : open.file} was={open === "new" ? null : open} onClose={() => show(null)} onSaved={(saved) => { show(null); setNote(`${saved.name} is saved. The AI can use it from your next chat on.`); void load(); }} /> : <>
        {list === null && !problem && <State kind="loading" title="Reading your helpers…" rows={2} />}
        {list?.length === 0 && <State kind="empty" title="You have not written a helper yet" />}
        {list?.map((h) => { const name = h.name || h.file; return <div key={h.file} className="setting-row">
          <Row title={name}><Button dense disabled={busy} aria-label={`Change ${name}`} onClick={() => show(h)}>Change</Button><Button dense quiet disabled={busy} aria-label={`Remove ${name}`} onClick={() => setAsking(h.file)}>Remove</Button></Row>
          <p className="k-says">{brand(h.description)}</p>
          {h.problem && <p className="k-wrong">{h.problem}</p>}
          {asking === h.file && <Asks label={`Remove ${name}`} answers={<><Button danger dense busy={busy} onClick={() => void remove(h)}>Yes, remove it</Button><Button dense quiet autoFocus onClick={() => setAsking(null)}>Keep it</Button></>}><p>Put the helper {name} into the Trash?</p></Asks>}
        </div>; })}
        {list && <div className="k-actions"><Button ink onClick={() => show("new")}>New helper</Button><Button onClick={onEach}>Each helper: model, on or off</Button><Button quiet onClick={onBack}>Back to the Library</Button></div>}
      </>}
    </div>
  );
}
