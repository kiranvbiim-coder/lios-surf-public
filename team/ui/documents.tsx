// Shared documents: the list, making and sharing one, and the open document with what an AI proposes and who changed what beside it.
import { useEffect, useId, useState, type ReactNode } from "react";
import { DocDesk, type Moment } from "./doc/desk.ts";
import { DocumentScreen } from "./doc/screen.tsx";
import "./doc/doc.css";
import "./documents.css";
import { Fold, Radios, State, Tick } from "./kit/parts.tsx";
import { SEARCH_FROM } from "./kit/Select.tsx";
import { Ask, Badge, Button, Dialog, Face, More, Notice, Pane, useAct, useTeam } from "./parts.tsx";
import type { DocsSource, DocumentRow, Person, PersonId, SuggestionView, TeamSource } from "./source.ts";
import { names, saveWords, waitingWords } from "./words.ts";

/** The day too, unless it is today. */
const when = (iso: string): string => { const d = new Date(iso), today = d.toDateString() === new Date().toDateString(); return d.toLocaleString([], { ...(today ? {} : { day: "numeric", month: "short" }), hour: "numeric", minute: "2-digit" }); };
type Side = "share" | "ai" | "history";
const here = (row: DocumentRow, people: readonly Person[], me: PersonId): string => { const l = row.here.filter((p) => p !== me); return l.length ? `${names(l, people)} ${l.length === 1 ? "is" : "are"} in it now` : ""; };
const forWhom = (row: DocumentRow, people: readonly Person[], me: PersonId): string => row.team || row.everyone ? "The whole team" : row.people.length === 1 ? "Only you" : names([me, ...row.people.filter((p) => p !== me)], people, me).replace(/^you/, "You");

export function Documents({ source, docs, at, onOpen }: { source: TeamSource; docs: DocsSource; at?: string; onOpen: (id: string | undefined) => void }) {
  useTeam(source); const all = docs.documents(), people = source.people(), me = source.me().id, waiting = source.waiting(), out = waiting?.kind === "removed", [making, setMaking] = useState<"new" | DocumentRow>(), [asking, setAsking] = useState<DocumentRow>(), [naming, setNaming] = useState<DocumentRow>(), act = useAct();
  if (at) return <Opened key={at} source={source} docs={docs} id={at} onBack={() => onOpen(undefined)} onOpen={onOpen} />;
  const list = Array.isArray(all) ? [...all].sort((a, b) => b.recent - a.recent || a.title.localeCompare(b.title)) : [], groups = [["", list.filter((d) => !d.left)], ["You are no longer in these", list.filter((d) => d.left)]] as const, make = <Button main onClick={() => setMaking("new")}>New document</Button>;
  return <section className="sheet doclist" aria-label="Documents">
    <header className="topbar"><h1 className="t-grow">Documents</h1>{!out && list.length > 0 && make}</header>
    {waiting && <Notice tone="warn" title={waitingWords(waiting).title}>{waitingWords(waiting).text}</Notice>}{act.error && <Notice tone="bad" title="That didn't work" actions={<Button quiet onClick={act.clear}>Close</Button>}>{act.error}</Notice>}
    {asking && <Ask question={asking.team ? `Take “${asking.title}” off your list?` : `Leave “${asking.title}”?`} yes={asking.team ? "Take it off my list" : "Leave"} no="Stay" busy={act.busy} onNo={() => setAsking(undefined)} onYes={() => void act.run(() => docs.leaveDocument(asking.id)).then(() => setAsking(undefined))}><p>{asking.team ? "It belongs to the whole team, so it stays here for all of you. Open it again to have it back in your list." : "You keep what you have. Nothing new arrives, and only someone who shares it can bring you back."}</p></Ask>}
    <div className="docs-body">{all === "loading" ? <div className="ghosts" role="status"><i /><i /><i /><span className="sr">Opening your documents</span></div> : !Array.isArray(all) ? <State kind="error" title="Your documents didn't open" says={all.failed}><Button onClick={() => source.reopen()}>Try again</Button></State>
      : !list.length ? <State kind="empty" title="No documents yet" says="Write one together. What one of you writes, the others see a few seconds later, as soon as your computers reach each other.">{!out && make}</State>
      : groups.map(([title, rows]) => rows.length > 0 && <section key={title}>{title && <h2>{title}</h2>}<ul>{rows.map((d) => { const now = here(d, people, me), save = saveWords(d.save, people); return <li key={d.id} className="docrow">
        <Button className="docopen" onClick={() => onOpen(d.id)}><b dir="auto">{d.title}</b><span className="mut tiny">{d.left ? d.left === "by me" ? "You left. What you have stays readable here." : "You were taken off. What you have stays readable here." : forWhom(d, people, me)}{save.text && !d.not_shared && !d.left && ` · ${save.text}`}</span></Button>
        {now && <Badge here>{now}</Badge>}{d.not_shared && <Badge warn>Not shared yet</Badge>}{d.not_added && <Badge warn>Some of your words were not added</Badge>}{d.unreadable && <Badge warn>A part can't be opened yet</Badge>}{d.suggestions > 0 && <Badge>{d.suggestions === 1 ? "1 proposal waits" : `${d.suggestions} proposals wait`}</Badge>}
        {!d.left && <More label={`More for ${d.title}`} items={[...(d.can_write ? [{ says: "Rename", go: () => setNaming(d) }] : []), { says: "Make a copy", go: () => setMaking(d) }, ...(d.not_shared ? [] : [{ says: d.team ? "Take it off my list" : "Leave", danger: !d.team, go: () => setAsking(d) }])]} />}
      </li>; })}</ul></section>)}</div>
    {making && <DocumentForm source={source} docs={docs} from={making === "new" ? undefined : making} onClose={() => setMaking(undefined)} onMade={(id) => { setMaking(undefined); onOpen(id); }} />}
    {naming && <Rename docs={docs} row={naming} onClose={() => setNaming(undefined)} />}
  </section>;
}

function Rename({ docs, row, onClose }: { docs: DocsSource; row: DocumentRow; onClose: () => void }) {
  const [title, setTitle] = useState(row.title), act = useAct(), form = useId();
  return <Dialog title="Rename" onClose={onClose} foot={<Button type="submit" form={form} main disabled={!title.trim() || act.busy}>Rename</Button>}><form id={form} onSubmit={(e) => { e.preventDefault(); void act.run(() => docs.renameDocument(row.id, title)).then((ok) => { if (ok) onClose(); }); }}>
    <label className="field">Name<input value={title} maxLength={80} autoComplete="off" onChange={(e) => setTitle(e.target.value)} /></label><p className="mut tiny">Everybody in it sees the new name.</p>{act.error && <Notice tone="bad" title="It was not renamed">{act.error}</Notice>}</form></Dialog>;
}
function People({ people, who, onWho }: { people: readonly Person[]; who: PersonId[]; onWho: (who: PersonId[]) => void }) {
  const [find, setFind] = useState(""), shown = people.filter((p) => p.name.toLocaleLowerCase().includes(find.trim().toLocaleLowerCase()));
  return <fieldset><legend>People</legend>{people.length >= SEARCH_FROM && <input className="t-input" value={find} aria-label="Find a person" placeholder="Find a person" onChange={(e) => setFind(e.target.value)} />}
    <ul className="ticks">{shown.map((p) => <li key={p.id}><Tick on={who.includes(p.id)} onChange={(on) => onWho(on ? [...who, p.id] : who.filter((x) => x !== p.id))}><span className="named"><Face person={p} size="s" /><bdi>{p.name}</bdi></span></Tick></li>)}</ul>{!shown.length && <p className="mut">Nobody by that name.</p>}</fieldset>;
}
/** `from`: a copy of it. */
export function DocumentForm({ source, docs, from, onClose, onMade }: { source: TeamSource; docs: DocsSource; from?: DocumentRow; onClose: () => void; onMade: (id: string) => void }) {
  const me = source.me().id, team = source.people().filter((p) => !p.removed), others = team.filter((p) => p.id !== me), act = useAct(), form = useId(), [title, setTitle] = useState(from ? `${from.title.slice(0, 70)} (copy)` : ""), [kind, setKind] = useState<"some" | "team">(from ? "some" : "team"), [who, setWho] = useState<PersonId[]>([]);
  const make = async () => { let id = ""; if (await act.run(async () => { const d = { title, ...(kind === "some" ? { people: who } : {}) }; id = await (from ? docs.copyDocument(from.id, d) : docs.createDocument(d)); })) onMade(id); };
  return <Dialog title={from ? "Make a copy" : "New document"} onClose={onClose} dirty={!from && !!title.trim()} foot={<Button type="submit" form={form} main disabled={!title.trim() || act.busy}>{from ? "Make the copy" : "Make the document"}</Button>}><form id={form} onSubmit={(e) => { e.preventDefault(); if (title.trim() && !act.busy) void make(); }}>
    <label className="field">Name<input value={title} maxLength={80} placeholder="For example, Launch plan" autoComplete="off" onChange={(e) => setTitle(e.target.value)} /></label>
    <Radios label="Who can read and write it?" value={kind} onChange={(k) => setKind(k as typeof kind)} choices={[{ id: "team", label: "The whole team", detail: team.length === 1 ? "You, and whoever joins the team later." : `All ${team.length} of you, and whoever joins the team later. Nobody can be left out afterwards.` }, { id: "some", label: "Only people I choose", detail: "You can add more later. They then read all of it, from the beginning." }]} />
    {kind === "some" && (others.length ? <People people={others} who={who} onWho={setWho} /> : <p className="mut">Nobody else is in your team yet.</p>)}{from && <p className="mut tiny">The words come along as yours. Who wrote what, and the history, stay in “{from.title}”.</p>}
    {act.error && <Notice tone="bad" title="It was not made">{act.error}</Notice>}</form></Dialog>;
}

/** Windows of a document that are still bringing their last words onto the disk. The same one is not opened again before that. */
const closing = new Map<string, Promise<void>>();
function Opened({ source, docs, id, onBack, onOpen }: { source: TeamSource; docs: DocsSource; id: string; onBack: () => void; onOpen: (id: string) => void }) {
  const [desk, setDesk] = useState<DocDesk>(), [failed, setFailed] = useState(""), [again, setAgain] = useState(0), [side, setSide] = useState<Side>();
  useEffect(() => {
    let gone = false, d: DocDesk | undefined; setFailed(""); const close = (x: DocDesk) => { const p = x.close().catch(() => {}).then(() => { if (closing.get(id) === p) closing.delete(id); }); closing.set(id, p); };
    void (closing.get(id) ?? Promise.resolve()).then(() => DocDesk.open(source, docs, id)).then((x) => { d = x; if (gone) close(x); else setDesk(x); }, (e: Error) => { if (!gone) setFailed(e.message); });
    return () => { gone = true; setDesk(undefined); if (d) close(d); };
  }, [source, docs, id, again]);
  const v = docs.document(id), row = typeof v === "object" && "id" in v ? v : undefined, settled = !!row?.settled && desk?.doc === id; // made while nothing could be shared: now it can
  useEffect(() => { if (settled) setAgain((n) => n + 1); }, [settled]);
  if (failed) return <div className="middle"><State kind="error" title="This document didn't open" says={failed}><Button onClick={() => setAgain(again + 1)}>Try again</Button><Button onClick={onBack}>All documents</Button></State></div>;
  if (!desk) return <div className="middle"><State kind="loading" title="Opening the document" /></div>;
  const waits = row?.suggestions ?? 0, turn = (s: Side) => setSide(side === s ? undefined : s), button = (s: Side, name: string) => <Button quiet={side !== s} aria-pressed={side === s} onClick={() => turn(s)}>{name}</Button>;
  return <div className={`docside${side ? " open" : ""}`}><DocumentScreen source={desk} actions={<>{(docs.aiHere?.() !== false || waits > 0 || side === "ai") && button("ai", waits ? `AI (${waits})` : "AI")}{button("history", "History")}{row && !row.left && !row.not_shared && button("share", "Share")}<Button quiet onClick={onBack}>All documents</Button></>} />
    {side === "share" && row && <Share source={source} docs={docs} row={row} onClose={() => setSide(undefined)} onCopy={onOpen} />}{side === "ai" && row && <AskPane source={source} docs={docs} desk={desk} row={row} onClose={() => setSide(undefined)} />}{side === "history" && <History source={source} desk={desk} onClose={() => setSide(undefined)} />}</div>;
}

function Share({ source, docs, row, onClose, onCopy }: { source: TeamSource; docs: DocsSource; row: DocumentRow; onClose: () => void; onCopy: (id: string) => void }) {
  const people = source.people(), me = source.me().id, act = useAct(), [who, setWho] = useState<PersonId[]>([]), [off, setOff] = useState<PersonId>(), [copying, setCopying] = useState(false), more = people.filter((p) => !p.removed && !row.people.includes(p.id) && !row.adding?.includes(p.id));
  return <Pane title="Share" onClose={onClose}>
    <p className="mut">{row.team ? "This document belongs to the whole team. Whoever joins later reads it too, and nobody can be left out." : row.everyone ? "Shared with the whole team. Whoever joins later is added by itself." : "Only these people can read and write it."}</p>
    {off && <Ask question={`Take ${names([off], people)} off this document?`} yes="Take off" no="Keep" busy={act.busy} onNo={() => setOff(undefined)} onYes={() => void act.run(() => docs.takeOffDocument(row.id, off)).then(() => setOff(undefined))}><p>Nothing you write from now on reaches them. What is already on their computer stays there.</p></Ask>}
    <ul className="names">{row.people.map((id) => <li key={id}><Face person={people.find((p) => p.id === id)} size="s" /><bdi>{names([id], people)}</bdi>{id === me && <span> (you)</span>}<span className="mut tiny">{row.here.includes(id) ? "in it now" : id === row.by ? "made it" : ""}</span>{row.can_share && id !== me && <Button quiet dense onClick={() => setOff(id)} aria-label={`Take ${names([id], people)} off`}>Take off</Button>}</li>)}{row.adding?.map((id) => <li key={id}><Face person={people.find((p) => p.id === id)} size="s" /><bdi>{names([id], people)}</bdi><span className="mut tiny">is being added</span></li>)}</ul>
    {row.can_share && more.length > 0 && <><People people={more} who={who} onWho={setWho} /><p className="mut tiny">They will read all of it, from the beginning.</p><div className="t-row"><Button main disabled={!who.length || act.busy} onClick={() => void act.run(() => docs.shareDocument(row.id, who)).then((ok) => { if (ok) setWho([]); })}>Add {who.length ? names(who, people) : "people"}</Button>{!row.everyone && <Button disabled={act.busy} onClick={() => void act.run(() => docs.shareDocument(row.id, "team"))}>Share with the whole team</Button>}</div></>}
    {!row.can_share && !row.team && <p className="mut tiny">Only {row.by === me ? "you" : names([row.by], people)}, who made it, or an admin who is in it can add people or take them off.</p>}
    <div className="t-row"><Button quiet onClick={() => setCopying(true)}>Make a copy for other people</Button></div>{act.error && <Notice tone="bad" title="That didn't work">{act.error}</Notice>}{copying && <DocumentForm source={source} docs={docs} from={row} onClose={() => setCopying(false)} onMade={onCopy} />}
  </Pane>;
}

const STATE = { open: "", taken: "Taken in", undone: "Taken out again", left: "Left out", past: "Everything it would change has been changed since" } as const;
function AskPane({ source, docs, desk, row, onClose }: { source: TeamSource; docs: DocsSource; desk: DocDesk; row: DocumentRow; onClose: () => void }) {
  const people = source.people(), me = source.me().id, act = useAct(), [question, setQuestion] = useState(""), [also, setAlso] = useState<string[]>([]), [label, setLabel] = useState(""), [text, setText] = useState(""), [said, setSaid] = useState(""), [past, setPast] = useState(0), form = useId(), working = desk.ai(), list = desk.suggestions().reverse(), all = !!row.team || !!row.everyone;
  const rooms = source.rooms(), others = docs.documents(), fits = (who: readonly PersonId[], grows: boolean) => (all ? grows : row.people.every((p) => who.includes(p))), given = [...(Array.isArray(rooms) ? rooms.filter((r) => !r.left && fits(r.people, r.kind === "channel")).map((r) => ({ id: r.id, name: r.kind === "channel" ? `#${r.name}` : r.name })) : []), ...(Array.isArray(others) ? others.filter((d) => d.id !== row.id && !d.left && !d.not_shared && fits(d.people, d.team)).map((d) => ({ id: d.id, name: d.title })) : [])];
  const ask = async () => { setSaid(""); if (await act.run(async () => { const r = await docs.askAi(row.id, { question, ...(also.length ? { also } : {}), ...(text.trim() ? { by_hand: [{ label: label.trim() || "Something of mine", text }] } : {}) }); setSaid(r.suggestion ? "" : r.say ?? ""); })) { setQuestion(""); setText(""); setLabel(""); setAlso([]); } };
  return <Pane title="AI" onClose={onClose}>
    {docs.aiHere?.() === false ? <p className="mut">There is no AI here yet.</p> : row.can_write && !row.not_shared && <form id={form} onSubmit={(e) => { e.preventDefault(); if (question.trim() && !act.busy) void ask(); }}>
      <label className="field">What should it do?<textarea rows={3} value={question} maxLength={2000} placeholder="For example, make the second part shorter" onChange={(e) => setQuestion(e.target.value)} /></label><p className="mut tiny">It reads this document and what you give it below, nothing else of yours. Its answer is a proposal that everybody here sees. Nothing changes until one of you takes it.</p>
      {given.length > 0 && <Fold title="Let it read more">{<><p className="mut tiny">Only what everybody in this document can read.</p><ul className="ticks">{given.map((g) => <li key={g.id}><Tick on={also.includes(g.id)} onChange={(on) => setAlso(on ? [...also, g.id] : also.filter((x) => x !== g.id))}><bdi>{g.name}</bdi></Tick></li>)}</ul></>}</Fold>}
      <Fold title="Give it something of yours"><label className="field">What is it?<input value={label} maxLength={80} placeholder="For example, my notes" autoComplete="off" onChange={(e) => setLabel(e.target.value)} /></label><label className="field">The words<textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} /></label><p className="mut tiny">Everybody here sees what you called it and what the AI makes of it, which can repeat your words.</p></Fold>
      <div className="t-row"><Button type="submit" main disabled={!question.trim() || act.busy || !!working}>Ask the AI</Button>{working && <Button onClick={() => void docs.stopAi(row.id)}>Stop</Button>}</div></form>}
    {act.error && <Notice tone="bad" title="That didn't work">{act.error}</Notice>}{said && <Notice title="The AI says, only to you">{said}</Notice>}{past > 0 && <Notice title={past === 1 ? "1 change was left out" : `${past} changes were left out`}>Somebody had written there since.</Notice>}
    <ul className="props">{list.map(({ s, state, by }) => <li key={s.id} className="t-card"><p className="tiny mut">AI, asked by {s.asked === me ? "you" : names([s.asked], people)} · proposed {when(s.at)}</p><p dir="auto"><b>{s.question}</b></p>{s.say && <p dir="auto">{s.say}</p>}{s.given.length > 0 && <p className="tiny mut">It was also given: {s.given.join(", ")}</p>}
      <Fold title={s.edits.length === 1 ? "1 change" : `${s.edits.length} changes`} open={state === "open"}><Edits s={s} /></Fold>
      {state === "open" && row.can_write ? <div className="t-row"><Button main disabled={act.busy} onClick={() => void act.run(async () => setPast(await desk.take(s.id)))}>Take it</Button><Button disabled={act.busy} onClick={() => void act.run(() => desk.leave(s.id))}>Leave it out</Button></div> : <p className="tiny mut">{STATE[state]}{by && state !== "past" ? ` by ${by === me ? "you" : names([by], people)}` : ""}</p>}{state === "undone" && row.can_write && by === me && <Button quiet disabled={act.busy} onClick={() => void act.run(async () => setPast(await desk.take(s.id)))}>Take it after all</Button>}</li>)}</ul>{!list.length && <p className="mut">No proposals yet.</p>}
  </Pane>;
}
const Edits = ({ s }: { s: SuggestionView }) => <ul className="edits">{s.edits.map((e, i) => <li key={i} dir="auto">{"was" in e ? <>{e.was && <del>{e.was}</del>} {e.put ? <ins>{e.put}</ins> : <span className="mut tiny">taken away</span>}</> : <ins>{e.put}</ins>}</li>)}</ul>;

function History({ source, desk, onClose }: { source: TeamSource; desk: DocDesk; onClose: () => void }) {
  const people = source.people(), me = source.me().id, act = useAct(), [open, setOpen] = useState<Moment>(), [sure, setSure] = useState(false), list = desk.history(), last = list.at(-1), who = (p: PersonId) => (p === me ? "You" : names([p], people)); let before: ReactNode = null;
  if (open) try { before = desk.before(open.id).map((b, i) => <p key={i} dir="auto" className={b.kind === "p" ? undefined : "head"}>{b.text || "\u00a0"}</p>); } catch (e) { before = <p className="bad">{(e as Error).message}</p>; }
  return <Pane title={open ? "How it was then" : "History"} onClose={onClose}>{act.error && <Notice tone="bad" title="That didn't work">{act.error}</Notice>}
    {open ? <><p className="mut tiny">After what {open.by === me ? "you" : who(open.by)} wrote{open.came ? `, ${when(open.came)}` : ""}.</p>{sure && <Ask question="Make the document read like this again?" yes="Go back to this" no="Keep it as it is" busy={act.busy} onNo={() => setSure(false)} onYes={() => void act.run(() => desk.goBack(open.id)).then((ok) => { setSure(false); if (ok) setOpen(undefined); })}><p>It is written as a new change of yours, for everybody. Nothing is lost: what is there now stays in the history.</p></Ask>}
      <div className="t-row"><Button onClick={() => { setOpen(undefined); setSure(false); }}>Back to the list</Button>{desk.canWrite() && open.id !== last?.id && <Button main onClick={() => setSure(true)}>Go back to this</Button>}</div><div className="then">{before}</div></>
      : !list.length ? <p className="mut">Nothing has been written yet.</p> : <><p className="mut tiny">The times say when it came to this computer.</p><ul className="hist">{[...list].reverse().map((m) => <li key={m.ids[0]}><p><Face person={people.find((p) => p.id === m.by)} size="s" /> <b>{m.ai ? `AI, asked by ${m.ai === me ? "you" : names([m.ai], people)}, taken in by ${m.by === me ? "you" : names([m.by], people)}` : who(m.by)}</b> <span className="mut tiny">{m.came ? when(m.came) : "now"}</span></p>
        {m.undo ? <p className="mut">Undid something, or put it back</p> : <p dir="auto">{m.removed && <del>{m.removed}</del>} {m.added && <ins>{m.added}</ins>}{!m.added && !m.removed && <span className="mut">Changed how it looks</span>}</p>}{m.gone && !m.undo && <p className="mut tiny">Taken out again</p>}
        <div className="t-row"><Button quiet dense onClick={() => setOpen(m)}>See how it was</Button>{desk.canWrite() && !m.undo && !m.gone && <Button quiet dense disabled={act.busy} onClick={() => void act.run(() => desk.takeOut(m.ids))}>Take this out</Button>}</div></li>)}</ul></>}
  </Pane>;
}
