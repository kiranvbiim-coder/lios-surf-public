// What was said in one conversation, with what can be done with each message.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { EditMessage } from "./composer.tsx";
import { State } from "./kit/parts.tsx";
import { pieces } from "./mentions.ts";
import { AiFace, Ask, Button, Face, useRoving } from "./parts.tsx";
import type { FileView, MessageView, Person, PersonId, RoomView, TeamSource } from "./source.ts";
import { clock, dayWords, fileWords, names, readers, saveWords, seenBy, beganHere } from "./words.ts";

/** Messages drawn at once; more come when someone scrolls up to them. */
const PART = 100;

const atEnd = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight < 40;

/** The real site of a link, which its words may hide. */
const site = (link: string): string => { try { return new URL(link).host; } catch { return link; } };
export function Thread({ source, room, people, me, over, editing, show, onEdit, onEditText, onEdited, onReply, act }: {
  source: TeamSource; room: RoomView; people: readonly Person[]; me: PersonId; over: boolean; editing?: { id: string; text: string }; /** go to this one */ show?: { id: string };
  onEdit: (m: MessageView) => void; onEditText: (id: string, text: string) => void; onEdited: () => void; onReply: (m: MessageView) => void; act: (f: () => Promise<unknown>) => Promise<boolean>;
}) {
  const box = useRef<HTMLDivElement>(null), low = useRef(true), [unseen, setUnseen] = useState(0), [said, setSaid] = useState("");
  const [mark] = useState(room.first_unread); // stays where it was when the room was opened
  const all = room.messages, last = all.at(-1), [begin, setBegin] = useState<string>(); // the first one drawn; "top": all of them
  const index = (id: string | undefined) => (id ? all.findIndex((m) => m.id === id) : -1), had = begin === "top" ? 0 : index(begin), unread = index(mark), edited = index(editing?.id);
  const fresh = had >= 0 ? had : Math.max(0, Math.min(all.length - PART, unread < 0 ? Infinity : unread - PART / 4)), at = edited >= 0 ? Math.min(fresh, edited) : fresh, shown = useMemo(() => (at ? all.slice(at) : all), [all, at]);
  const from = (i: number) => setBegin(i <= 0 ? "top" : all[i]!.id), first = shown[0]?.id, list = useRef<HTMLOListElement>(null), went = useRef(show), before = useRef<{ first?: string; last?: string; height: number; room: number; count: number }>({ height: 0, room: 0, count: 0 });
  const rove = useRoving(last?.id), read = useCallback(() => { if (last && low.current && document.hasFocus()) { source.read(room.id, last.id); setUnseen(0); } }, [source, room.id, last]);

  useLayoutEffect(() => { // first showing: the unread line, else the end. Later: keep the place; follow only someone who was at the end.
    const el = box.current!, was = before.current;
    if (was.count === 0 && all.length) { const line = el.querySelector(".day.new"); if (line) line.scrollIntoView({ block: "start" }); else el.scrollTop = el.scrollHeight; low.current = atEnd(el); }
    else if (first !== was.first && last?.id === was.last) el.scrollTop += el.scrollHeight - was.height;
    else if (last?.id !== was.last && (low.current || last?.from === me)) { el.scrollTop = el.scrollHeight; low.current = true; }
    if (was.count && last && last.id !== was.last && last.from !== me) {
      setSaid(last.unreadable ? "A message that can't be opened yet" : `${names([last.from], people)}: ${last.text || "sent a file"}`);
      if (!low.current) { const from = all.findIndex((m) => m.id === was.last); setUnseen((n) => n + (from < 0 ? 1 : all.length - 1 - from)); }
    }
    before.current = { first, last: last?.id, height: el.scrollHeight, room: el.clientHeight, count: all.length };
    if (all.length && begin !== "top" && begin !== first) from(at);
  }, [all, first, me]);
  useLayoutEffect(() => { // something opened above or below, a picture came: whoever was at the end stays there
    const el = box.current!, w = new ResizeObserver(() => { if (low.current) el.scrollTop = el.scrollHeight; before.current.height = el.scrollHeight; before.current.room = el.clientHeight; });
    w.observe(el); if (list.current) w.observe(list.current); return () => w.disconnect();
  }, [!all.length]);
  useLayoutEffect(() => {
    const i = show === went.current ? -1 : index(show?.id); if (i < 0) return;
    if (i < at) { from(i); return; }
    went.current = show; const el = [...box.current!.querySelectorAll<HTMLElement>(".msg")].find((x) => x.dataset.rove === show!.id); low.current = false; el?.scrollIntoView({ block: "center" }); el?.focus();
  }, [show, at]);
  useEffect(() => { read(); window.addEventListener("focus", read); return () => window.removeEventListener("focus", read); }, [read]);

  const rows = useMemo(() => shown.map((m, i) => {
    const prev = all[at + i - 1], newDay = !prev || new Date(prev.time).toDateString() !== new Date(m.time).toDateString(), line = m.id === mark;
    const joined = !newDay && !line && !m.unproven && !prev.unproven && prev.from === m.from && prev.ai_for === m.ai_for && !m.reply_to && !prev.deleted && Date.parse(m.time) - Date.parse(prev.time) < 300_000;
    const next = all[at + i + 1], told = !!m.mine && !!next?.mine && !next.deleted && JSON.stringify(next.mine) === JSON.stringify(m.mine); // say how safe a run of my messages is once, under the last
    return { m, newDay, line, joined, told };
  }), [all, shown, at, mark]);

  if (!all.length) return <div className="thread"><div className="msgs" ref={box}><div className="middle"><State kind="empty" title="Nothing here yet" says={!room.can_write ? undefined : room.kind === "channel" ? "Say what this channel is for." : `Write the first message. ${seenBy(room, people, me)}.`} /></div></div></div>;
  const all_of = readers(room, people).length, whom = all_of === 2 ? "both of you" : all_of < 2 ? "good" : `all ${all_of}`;
  return <div className="thread">
    <div className="msgs" ref={box} role="region" aria-label="Messages" onKeyDown={rove.onKeyDown} onScroll={(e) => { const el = e.currentTarget; const now = before.current; if (el.scrollHeight !== now.height || el.clientHeight !== now.room) return; /* not a person: something opened around it, see the observer */ low.current = atEnd(el); if (low.current) read(); if (at > 0 && el.scrollTop < el.clientHeight) from(at - PART); }}>
      {at > 0 && <p className="older mut small">Scroll up for earlier messages</p>}
      {at === 0 && room.older === "more" && <Button className="older" onClick={() => void act(() => source.older(room.id))}>Show earlier messages</Button>}
      {at === 0 && room.older === "loading" && <p className="older mut small" role="status">Getting earlier messages</p>}
      {at === 0 && room.older === "elsewhere" && <p className="older mut small">Earlier messages are still on other computers. They appear here when one of them is on.</p>}
      <ol ref={list}>{at === 0 && room.older === "none" && <li className="began mut small">{beganHere(room, people, me)}</li>}{rows.map(({ m, newDay, line, joined, told }) => <li key={m.id}>
        {newDay && <div className="day">{dayWords(m.time)}</div>}{line && <div className="day new">New</div>}
        {editing?.id === m.id ? <EditMessage message={m} text={editing.text} onText={(text) => onEditText(m.id, text)} onClose={onEdited} onDelete={() => { onEdited(); void act(() => source.deleteMessage(room.id, m.id)); }} onSave={(text) => act(() => source.editMessage(room.id, m.id, text))} />
          : <Message m={m} joined={joined} told={told} people={people} me={me} tab={rove.tab(m.id)} onFocus={rove.setAt} source={source} room={room.id} onReply={onReply} onEdit={onEdit} act={act} canWrite={room.can_write} mayChange={!over} whom={whom} />}
      </li>)}</ol>
    </div>
    {unseen > 0 && <Button className="jump" onClick={() => { const el = box.current!; el.scrollTop = el.scrollHeight; low.current = true; read(); }}>{unseen} new {unseen === 1 ? "message" : "messages"} below</Button>}
    <p className="sr" role="status">{said}</p>
  </div>;
}

const Message = memo(function Message({ m, joined, told, people, me, tab, onFocus, source, room, onReply, onEdit, act, canWrite, mayChange, whom }: {
  m: MessageView; joined: boolean; told: boolean; people: readonly Person[]; me: PersonId; tab: number; onFocus: (id: string) => void; source: TeamSource; room: string;
  onReply: (m: MessageView) => void; onEdit: (m: MessageView) => void; act: (f: () => Promise<unknown>) => Promise<boolean>; canWrite: boolean; mayChange: boolean; whom: string;
}) {
  const mine = m.from === me && !m.ai_for, from = people.find((p) => p.id === m.from), who = m.ai_for ? "AI" : mine ? "You" : names([m.from], people), [sure, setSure] = useState(false);
  const save = m.mine && !m.deleted && !told ? saveWords(m.mine.save, people) : undefined, gone = m.deleted || m.unreadable;
  const spoken = [`${who}, ${clock(m.time)}`, m.deleted ? "deleted" : m.unreadable ? "can't be opened yet" : m.text, ...(gone ? [] : m.files.map((f) => `File ${f.name}, ${fileWords(f).text}`)), m.unproven && "from a new computer that is not confirmed yet", m.mine?.failed ? `Not sent: ${m.mine.failed.why}` : save?.text].filter(Boolean).join(". ");
  return <article className={`msg${joined ? "" : " first"}`} data-rove={m.id} tabIndex={tab} aria-label={spoken} onFocus={() => onFocus(m.id)}
    onKeyDown={(e) => { if (e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey || gone) return; if (e.key === "r" && canWrite) { e.preventDefault(); onReply(m); } else if (e.key === "e" && mine && mayChange) { e.preventDefault(); onEdit(m); } }}>
    {joined ? <span /> : m.ai_for ? <AiFace /> : <Face person={from} />}
    <div className="t-grow">
      {!joined && <div className="who"><b title={who}><bdi>{who}</bdi></b>{m.ai_for && <span className="mut tiny">asked by {names([m.ai_for], people, me)}</span>}<time className="mut tiny" dateTime={m.time}>{clock(m.time)}</time></div>}
      {m.unproven && <p className="warnt tiny">{mine || m.from === me ? "From a new computer of yours, not confirmed yet. Confirm it on another computer of yours." : `From a new computer of ${names([m.from], people)}, not confirmed yet. Only ${names([m.from], people)} or the owner can do that.`}</p>}
      {m.reply_to && !gone && <p className="quote"><bdi>{names([m.reply_to.from], people, me)}</bdi>: {m.reply_to.text}</p>}
      {m.deleted ? <p className="mut small">{mine ? "You deleted this message." : "This message was deleted."}</p>
        : m.unreadable ? <p className="mut small">This message can't be opened on your computer yet. It opens when {names(m.unreadable.ask, people)} next {m.unreadable.ask.length === 1 ? "has" : "have"} LiOS open.</p>
        : m.text && <p className="txt" dir="auto">{pieces(m.text, people.filter((p) => m.mentions.includes(p.id))).map((x, i) => x.person ? <span key={i} className={`at${m.mentions.includes(me) && x.text === `@${people.find((p) => p.id === me)?.name}` ? " me" : ""}`}>{x.text}</span> : x.link ? <a key={i} tabIndex={tab} href={x.link} title={site(x.link)} target="_blank" rel="noreferrer noopener">{x.text}</a> : x.text)}{m.edited && <span className="mut tiny"> (changed)</span>}</p>}
      {!gone && m.files.map((f) => <FileRow key={f.id} f={f} tab={tab} source={source} act={act} retry={() => act(() => source.retry(room, m.id))} />)}
      {m.mine?.failed ? <p className="bad small t-row" role="alert">Not sent: {m.mine.failed.why}{m.mine.failed.retry && <Button onClick={() => void act(() => source.retry(room, m.id))}>Try again</Button>}</p>
        : save?.text && <p className={`tiny ${save.bad ? "bad" : "mut"}`}>{save.text}</p>}
      {sure && <Ask question={`Delete it for ${whom}? People who already read it may remember it, and it stays in History.`} yes="Delete" no="Keep it" onNo={() => setSure(false)} onYes={() => { setSure(false); void act(() => source.deleteMessage(room, m.id)); }} />}
    </div>
    {!gone && !sure && (canWrite || (mine && mayChange)) && <div className="tools">{canWrite && <Button quiet dense tabIndex={tab} onClick={() => onReply(m)}>Reply</Button>}{mine && mayChange && <><Button quiet dense tabIndex={tab} onClick={() => onEdit(m)}>Change</Button><Button quiet dense tabIndex={tab} onClick={() => setSure(true)}>Delete</Button></>}</div>}
  </article>;
});

function FileRow({ f, tab, source, act, retry }: { f: FileView; tab: number; source: TeamSource; act: (f: () => Promise<unknown>) => Promise<boolean>; retry: () => void }) {
  const w = fileWords(f), at = f.state.at;
  return <div className="file"><span className="t-grow"><b title={f.name}><bdi>{f.name}</bdi></b><span className={`tiny ${w.bad ? "bad" : "mut"}`}>{w.text}</span>{at === "sending" && <progress className="sr" value={f.state.at === "sending" ? f.state.done : 0} max={f.bytes} aria-label={`Sending ${f.name}`} />}</span>
    {at === "ready" && <Button dense tabIndex={tab} aria-label={`Open ${f.name}`} onClick={() => void act(() => source.openFile(f.id))}>Open</Button>}
    {(at === "sending" || at === "waiting") && <Button dense tabIndex={tab} aria-label={`Cancel ${f.name}`} onClick={() => void act(() => source.cancelFile(f.id))}>Cancel</Button>}
    {f.state.at === "failed" && f.state.retry && <Button dense tabIndex={tab} aria-label={`Send ${f.name} again`} onClick={retry}>Try again</Button>}
  </div>;
}
