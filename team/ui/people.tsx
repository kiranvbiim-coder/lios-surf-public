// People: who is in the team and on which computers, who waits at the door, who is invited, and taking someone out.
import { useId, useState } from "react";
import { Computers } from "./computers.tsx";
import { digits } from "./digits.ts";
import { FolderAccess, SharedFolderPart } from "./folder.tsx";
import { asking } from "./frame.tsx";
import { SEARCH_FROM } from "./kit/Select.tsx";
import { State } from "./kit/parts.tsx";
import { differing, looksLike, type Piece } from "./lookalike.ts";
import { Ask, Badge, Button, copyText, Dialog, Face, More, Notice, Pane, useAct, useRoving, useTeam } from "./parts.tsx";
import "./people.css";
import type { DoorView, PeopleSource, Person, PersonId, Role } from "./source.ts";
import { waitingWords } from "./words.ts";

const ROLE: Record<Role, string> = { owner: "Owner", admin: "Admin", member: "" };
type Open = { what: "invite"; name?: string } | { what: "look" | "text"; id: string } | { what: "remove" | "role"; person: Person } | { what: "leave" | "delete" | "answer" } | null;

/** onRoom: opens a conversation; without it nothing here offers to write to someone. */
export function People({ source, onRoom, inviting }: { /** begins with the invitation open */ inviting?: boolean; source: PeopleSource; onRoom?: (id: string) => void }) {
  useTeam(source); const door = source.door(), me = source.me().id, waiting = source.waiting(), over = waiting?.kind === "removed", act = useAct();
  const [open, setOpen] = useState<Open>(inviting ? { what: "invite" } : null), [who, setWho] = useState<PersonId>(), [find, setFind] = useState(""), [came, setCame] = useState<{ name: string; had: Set<PersonId> }>();
  const all = source.people(), team = all.filter((p) => !p.removed).sort((a, b) => Number(b.id === me) - Number(a.id === me) || a.name.localeCompare(b.name)), gone = all.filter((p) => p.removed), q = find.trim().toLocaleLowerCase(), shown = team.filter((p) => p.name.toLocaleLowerCase().includes(q));
  const rove = useRoving(shown[0]?.id), at = team.find((p) => p.id === who), may = door !== "loading" && door.role !== "member" && !over, alone = team.length === 1 && may, note = waiting && waitingWords(waiting), leave = source.leaving(), leaving = leave.state;
  const write = (id: PersonId) => void act.run(async () => onRoom!(await privateRoom(source, id))), invite = (main: boolean) => <Button main={main} onClick={() => setOpen({ what: "invite" })}>Invite someone</Button>;
  if (door === "loading") return <div className="spot"><div className="spot-parts"><section className="sheet" aria-label="People"><header className="topbar"><h1>People</h1></header><div className="ghosts" role="status"><i /><i /><i /><span className="sr">Opening your team</span></div></section></div></div>;
  const atDoor = asking(source), invited = may ? door.invited.filter((i) => !i.asking || !door.asking.some((a) => a.invited_as === i.name)) : [], newcomer = came && team.find((p) => !came.had.has(p.id));
  return <div className="spot"><div className="spot-parts"><section className="sheet" aria-label="People">
    <header className="topbar"><div className="titles"><h1>People</h1><p className="mut tiny">{`${team.length === 1 ? "1 person" : `${team.length} people`} in ${door.company}`}{source.team().disputed && ". This list can differ on other computers until it is settled who the owner is."}</p></div>{may && !alone && invite(!atDoor.length)}</header>
    <div className="sheet-body">
      {note && <Notice tone="warn" title={note.title}>{note.text}</Notice>}
      {leave.state === "waits" && <Notice tone="warn" title={leave.why ?? "You leave as soon as this computer reaches your team"} actions={<Button disabled={act.busy} onClick={() => void act.run(() => source.stayInTeam())}>Stay in the team</Button>}>What you wrote goes out first. Until then you are still in the team.</Notice>}
      {act.error && <Notice tone="bad" title="That didn't work">{act.error}</Notice>}
      {came && <Notice title={`${came.name} is in`} actions={<>{newcomer && onRoom && <Button onClick={() => write(newcomer.id)}>Say hello</Button>}<Button quiet onClick={() => setCame(undefined)}>Close</Button></>} />}
      <FolderAccess source={source} />
      {may && atDoor.length > 0 && <section aria-label="At the door"><h2>At the door</h2>
        {door.invited.filter((i) => i.asking > 1).map((i) => <TooMany key={i.id} source={source} i={i} onPaste={() => setOpen({ what: "answer" })} onAgain={() => setOpen({ what: "invite", name: i.name })} />)}
        <ul className="plain plist">{door.asking.map((a, i) => <li key={a.id}><div className="prow"><span className="t-grow"><b className="name" title={a.name}>{a.name}</b><span className="mut tiny">{a.answered ? "You pasted this computer's answer. Ask for the numbers by phone." : a.invited_as ? `With the invitation for ${a.invited_as}` : "With an invitation of your team"}</span></span></div>
        <Button main={i === 0} onClick={() => { setOpen({ what: "look", id: a.id }); void act.run(() => source.look(a.id)); }}>Check who it is</Button></li>)}</ul>
        </section>}
      {may && door.calling?.map((c) => <Notice key={c.name} tone={c.failed ? "warn" : undefined} title={c.failed ? `${c.name}'s computer could not be reached` : `Calling ${c.name}'s computer`}>{c.failed ? "These two networks don't let your computers call each other. Come in once in the same Wi-Fi." : "Both keep LiOS open. When it answers, you check who it is, as always."}</Notice>)}
      <section aria-label="In the team">{team.length >= SEARCH_FROM && <input className="t-input" value={find} aria-label="Find a person" placeholder="Find a person" onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape" && find) { e.preventDefault(); setFind(""); } }} />}
        <ul className="plain plist" onKeyDown={rove.onKeyDown}>{shown.map((p) => { const role = door.roles[p.id] ?? "member", fresh = (source.computers()[p.id] ?? []).some((c) => !c.confirmed); return <li key={p.id}>
          <Button className="prow" data-rove={p.id} tabIndex={rove.tab(p.id)} onFocus={() => rove.setAt(p.id)} aria-expanded={who === p.id} onClick={() => setWho(who === p.id ? undefined : p.id)}><Face person={p} /><bdi className="name" title={p.name}>{p.name}</bdi>{p.id === me && <span className="mut"> (you)</span>}{ROLE[role] && <Badge>{ROLE[role]}</Badge>}{fresh && <Badge warn>New computer</Badge>}<span className="t-grow" />{p.here ? <Badge here>Here now</Badge> : <span className="mut tiny">Away</span>}</Button>
          {may && (p.id !== me && role !== "owner" ? <More label={`More for ${p.name}`} tabIndex={rove.tab(p.id)} items={[...(onRoom ? [{ says: `Write to ${p.name}`, go: () => write(p.id) }] : []), ...(door.role === "owner" ? [{ says: role === "admin" ? "Make a member" : "Make an admin", go: () => setOpen({ what: "role", person: p }) }] : []), { says: "Take out of the team", danger: true, go: () => setOpen({ what: "remove", person: p }) }]} /> : <span className="no-more" />)}</li>; })}</ul>
        {!shown.length && <p className="mut" role="status">Nobody by that name.</p>}</section>
      {alone && !invited.length && !atDoor.length && <State kind="empty" title="Your team is ready" says="Invite the first person.">{invite(true)}</State>}
      {alone && (invited.length > 0 || atDoor.length > 0) && <div>{invite(false)}</div>}
      {invited.length > 0 && <section aria-label="Invited"><h2>Invited</h2>{door.invited.filter((i) => i.moved).map((i) => <Notice key={i.id} tone="warn" title={`Send ${i.name} the invitation again`} actions={<Button onClick={() => setOpen({ what: "text", id: i.id })}>Show the invitation</Button>}>Your internet connection has changed, so the one you sent may no longer reach this computer.</Notice>)}<ul className="plain plist">{invited.map((i) => <Invited key={i.id} source={source} i={i} onCopy={() => setOpen({ what: "text", id: i.id })} />)}</ul></section>}
      {may && door.invited.length > 0 && <p className="mut">Did they send you an answer back? Then your two computers need it to find each other. <Button quiet dense onClick={() => setOpen({ what: "answer" })}>Paste an answer</Button></p>}
      {!over && <SharedFolderPart source={source} />}
      {gone.length > 0 && <section aria-label="No longer in the team"><h2>No longer in the team</h2><ul className="plain plist">{gone.map((p) => <li key={p.id}><div className="prow"><Face person={p} /><bdi className="name mut" title={p.name}>{p.name}</bdi></div></li>)}</ul></section>}
      {(leaving === "possible" || (leaving === "not_yet" && team.length > 1)) && <section aria-label="Leaving"><Button quiet onClick={() => setOpen({ what: "leave" })}>Leave this team</Button></section>}
      {leaving === "telling" && <p className="mut" role="status">Keep LiOS open for a moment: your team has not heard it yet.</p>}
      {(leaving === "out" || (leave.state === "not_yet" && leave.here)) && <section aria-label="Deleting"><Button quiet onClick={() => setOpen({ what: "delete" })}>Delete this team from this computer</Button></section>}
    </div></section>
    {at && <Pane key={at.id} title={at.name} onClose={() => setWho(undefined)}>
      <div className="t-row"><Face person={at} />{ROLE[door.roles[at.id] ?? "member"] && <Badge>{ROLE[door.roles[at.id] ?? "member"]}</Badge>}{at.here ? <Badge here>Here now</Badge> : <span className="mut tiny">Away</span>}</div>
      {onRoom && at.id !== me && !over && <Button onClick={() => write(at.id)}>Write to {at.name}</Button>}
      {source.wayBack && at.id !== me && !over && door.roles[at.id] === "owner" && <HelpBack source={source} name={at.name} />}
      {source.handOver && at.id !== me && !over && !at.removed && door.role === "owner" && <HandOver source={source} person={at} />}
      {source.nextOwner && at.id === me && !over && door.role !== "owner" && <NextOwner source={source} />}
      {source.newRescue && at.id === me && !over && door.role === "owner" && <NewRescue source={source} />}
      <Computers source={source} person={at} mine={at.id === me} /></Pane>}
    {(open?.what === "invite" || open?.what === "text") && <Invite source={source} name={open.what === "invite" ? open.name : undefined} again={open.what === "text" ? door.invited.find((i) => i.id === open.id) : undefined} onClose={() => setOpen(null)} />}
    {open?.what === "look" && <LetIn source={source} ask={door.asking.find((a) => a.id === open.id)} onIn={(name) => setCame({ name, had: new Set(all.map((p) => p.id)) })} onClose={() => setOpen(null)} />}
    {open?.what === "remove" && <TakeOut source={source} person={open.person} onClose={() => setOpen(null)} />}
    {open?.what === "leave" && <Leave source={source} company={door.company} onClose={() => setOpen(null)} />}
    {open?.what === "answer" && <PasteAnswer source={source} onClose={() => setOpen(null)} />}
    {open?.what === "delete" && <DeleteHere source={source} company={door.company} onClose={() => setOpen(null)} />}
    {open?.what === "role" && <ChangeRole source={source} person={open.person} admin={door.roles[open.person.id] !== "admin"} onClose={() => setOpen(null)} />}
  </div></div>;
}

/** The private chat between the two of us: the one that is there, else a new one. */
async function privateRoom(source: PeopleSource, who: PersonId): Promise<string> {
  const me = source.me().id, rooms = source.rooms(), had = Array.isArray(rooms) && rooms.find((r) => r.kind === "private" && !r.grows && !r.left && r.people.length === 2 && r.people.includes(who) && r.people.includes(me));
  return had ? had.id : source.createRoom({ kind: "private", people: [me, who] });
}

const cancelling = (name: string) => `Cancel the invitation for ${name}? Nobody can use it any more. ${name} would need a new one.`;
function Invited({ source, i, onCopy }: { source: PeopleSource; i: DoorView["invited"][number]; onCopy: () => void }) {
  const [sure, setSure] = useState(false), act = useAct();
  if (sure) return <li><Ask question={act.error ?? cancelling(i.name)} yes="Cancel it" no="Keep it" busy={act.busy} onNo={() => setSure(false)} onYes={() => void act.run(() => source.cancelInvite(i.id))} /></li>;
  return <li><div className="prow"><span className="t-grow"><b className="name" title={i.name}>{i.name}</b><span className="mut tiny">Has not come yet</span></span></div><Button dense aria-label={`Copy the invitation for ${i.name} again`} onClick={onCopy}>Copy again</Button><Button quiet dense aria-label={`Cancel the invitation for ${i.name}`} onClick={() => setSure(true)}>Cancel</Button></li>;
}
/** More than one computer uses one invitation: at most one of them is the person it was made for. */
function TooMany({ source, i, onPaste, onAgain }: { source: PeopleSource; i: DoorView["invited"][number]; onPaste: () => void; onAgain: () => void }) {
  const [sure, setSure] = useState(false), act = useAct();
  return sure ? <Ask question={act.error ?? cancelling(i.name)} yes="Cancel it" no="Keep it" busy={act.busy} onNo={() => setSure(false)} onYes={() => void act.run(() => source.cancelInvite(i.id)).then((ok) => ok && i.crowded && onAgain())} />
    : i.crowded ? <Notice tone="warn" title="Many unknown requests for this invitation" actions={<><Button onClick={() => setSure(true)}>Cancel it and send a new one</Button><Button quiet onClick={onPaste}>Paste an answer</Button></>}>It looks as if someone else has the invitation for {i.name} too. Cancel it and send a new one. Or ask {i.name} for the answer LiOS shows there, and paste it here.</Notice>
    : <Notice tone="warn" title={`${i.asking} use the invitation for ${i.name}`} actions={<Button onClick={() => setSure(true)}>Cancel the invitation</Button>}>Only one of them can be {i.name}. If you are not sure who, cancel it and make a new one.</Notice>;
}

function Invite({ source, name: before = "", again, onClose }: { source: PeopleSource; name?: string | undefined; again?: DoorView["invited"][number] | undefined; onClose: () => void }) {
  const [name, setName] = useState(again?.name ?? before), [text, setText] = useState(""), [copied, setCopied] = useState(false), { run, busy, error } = useAct(), form = useId(), who = name.trim();
  const make = () => run(async () => { setText(again ? await source.invitation(again.id) : await source.invite(who)); });
  const copy = () => run(async () => { await copyText(text); setCopied(true); });
  return <Dialog title={text || again ? `Invitation for ${who}` : "Invite someone"} onClose={onClose} foot={text ? <Button main disabled={busy} onClick={() => void copy()}>{copied ? "Copied" : "Copy invitation"}</Button> : <Button type="submit" form={form} main disabled={busy || !who}>{again ? "Show it" : "Make the invitation"}</Button>}>
    {!text ? <form id={form} onSubmit={(e) => { e.preventDefault(); if (who) void make(); }}>{again ? <p>It is the same invitation as before. Send it only to {who}.</p> : <label className="field">Their name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="For example, Priya" maxLength={80} autoComplete="off" /></label>}</form>
      : <><textarea className="invite" readOnly value={text} rows={8} aria-label={`Message for ${who}`} onFocus={(e) => e.target.select()} /><p className="mut" role="status">Send it only to {who}. Whoever has it can ask to come in, but nobody gets in before you have checked who it is.</p></>}
    {error && <Notice tone="bad" title="That didn't work">{error}</Notice>}
  </Dialog>;
}

const Marked = ({ of }: { of: Piece[] }) => <b>{of.map((x, i) => (x.other ? <mark key={i}>{x.text}</mark> : x.text))}</b>;
/** The inviter types what is read out. "Are they the same?" would get a yes too easily; and a thief on the line would have other numbers.
 *  A name like one that is in the team already: both side by side, no Enter, and letting in is not the button that calls. */
function LetIn({ source, ask, onIn, onClose }: { source: PeopleSource; ask: DoorView["asking"][number] | undefined; onIn: (name: string) => void; onClose: () => void }) {
  const [typed, setTyped] = useState(""), [was] = useState(ask?.name ?? "They"), { run, busy, error, clear } = useAct(), form = useId(), name = ask?.name ?? was, like = looksLike(name, source.people().filter((p) => !p.removed).map((p) => p.name)), pair = like === undefined ? undefined : differing(like, name), same = !pair?.flat().some((x) => x.other);
  const ready = !!ask?.ready && digits(typed).length === 12, letIn = () => void (ask && run(() => source.letIn(ask.id, typed)).then((ok) => { if (ok) { onIn(ask.name); onClose(); } })), refuse = () => void (ask && run(() => source.refuse(ask.id)).then((ok) => ok && onClose()));
  if (!ask) return <Dialog title={name} onClose={onClose}>{error ? <Notice tone="bad" title="Not let in">{error}</Notice> : <p>{name} is no longer waiting. Either they are in now, or they closed LiOS. Look in the list of people.</p>}</Dialog>;
  return <Dialog title={pair ? (same ? `Is this a second ${name}?` : "Who is this really?") : `Is this ${name}?`} onClose={onClose} foot={pair ? <><Button danger disabled={busy || !ready} onClick={letIn}>Let this other person in</Button><Button main disabled={busy} onClick={refuse}>Don't let in</Button></> : <><Button disabled={busy} onClick={refuse}>It isn't {name}</Button><Button type="submit" form={form} main disabled={busy || !ready}>Let {name} in</Button></>}>
    <form id={form} onSubmit={(e) => { e.preventDefault(); if (!pair && ready && !busy) letIn(); }}>
      {pair && <><div className="twins"><div><span className="mut tiny">In your team already</span><Marked of={pair[0]} /></div><div><span className="mut tiny">Wants to come in</span><Marked of={pair[1]} /></div></div>
        <p className="warnt">{same ? `If it is the same ${name} with a new computer, don't let them in here: a second person would stand in the list.` : "These are two different names. The marked letters are not the same, even where they look the same. Someone may want to be taken for the other."}</p></>}
      <p>Call {name} or meet face to face. Type the three numbers {name} reads out from the other screen.</p>
      <label className="field">The three numbers<input className="numbers" value={typed} onChange={(e) => { setTyped(e.target.value); clear(); }} inputMode="numeric" autoComplete="off" placeholder="0000 0000 0000" aria-describedby={`${form}-why`} aria-invalid={!!error} disabled={!ask.ready} /></label>
      <p className={error ? "bad" : "mut"} id={`${form}-why`} role={error ? "alert" : "status"}>{error ?? (ask.ready ? "Don't take them from a message: someone else could have written it." : "One moment, the two computers are getting ready.")}</p>
      <p className="mut">{name} will be able to open everything the whole team shares, also older messages. Private conversations stay private.</p></form>
  </Dialog>;
}

function TakeOut({ source, person, onClose }: { source: PeopleSource; person: Person; onClose: () => void }) {
  const { run, busy, error } = useAct();
  return <Dialog title={`Take ${person.name} out of the team?`} onClose={onClose} foot={<><Button danger disabled={busy} onClick={() => void run(() => source.removePerson(person.id)).then((ok) => ok && onClose())}>Take {person.name} out</Button><Button data-first="" onClick={onClose}>Keep {person.name}</Button></>}>
    <p>{person.name} gets nothing new from now on, on any computer of theirs that is still connected or connects later. What is already on their computers stays there: LiOS can't delete it.</p>
    <p className="mut">What {person.name} wrote stays with the team. They can only come back with a new invitation.</p>
    {error && <Notice tone="bad" title={`${person.name} is still in the team`}>{error}</Notice>}
  </Dialog>;
}

function PasteAnswer({ source, onClose }: { source: PeopleSource; onClose: () => void }) {
  const [text, setText] = useState(""), { run, busy, error, clear } = useAct(), form = useId();
  return <Dialog title="Paste the answer" onClose={onClose} foot={<Button type="submit" form={form} main disabled={busy || !text.trim()}>Call their computer</Button>}>
    <form id={form} onSubmit={(e) => { e.preventDefault(); if (text.trim() && !busy) void run(() => source.takeAnswer(text)).then((ok) => ok && onClose()); }}>
      <label className="field">The answer you were sent back<textarea value={text} onChange={(e) => { setText(e.target.value); clear(); }} rows={5} placeholder="Paste the whole message here" spellCheck={false} aria-invalid={!!error} aria-describedby={error ? `${form}-bad` : undefined} /></label>
      {error && <p className="bad" id={`${form}-bad`} role="alert">{error}</p>}
      <p className="mut">Both of you keep LiOS open. Nobody comes in by this alone: you still check who it is.</p></form>
  </Dialog>;
}
function Leave({ source, company, onClose }: { source: PeopleSource; company: string; onClose: () => void }) {
  const { run, busy, error } = useAct(), l = source.leaving();
  if (l.state === "not_yet") return <Dialog title="You can't leave yet" onClose={onClose} foot={<Button data-first="" onClick={onClose}>Close</Button>}><p>{l.why}</p></Dialog>;
  return <Dialog title={`Leave ${company}?`} onClose={onClose} foot={<><Button danger disabled={busy} onClick={() => void run(() => source.leaveTeam()).then((ok) => ok && onClose())}>Leave the team</Button><Button data-first="" onClick={onClose}>Stay in the team</Button></>}>
    <p>Once this computer reaches your team, you are out and get nothing new, on any of your computers. What is here stays readable on this computer.</p>
    <p className="mut">What you wrote stays with the team. You can only come back with a new invitation.</p>
    {error && <Notice tone="bad" title="You are still in the team">{error}</Notice>}
  </Dialog>;
}
function DeleteHere({ source, company, onClose }: { source: PeopleSource; company: string; onClose: () => void }) {
  const { run, busy, error } = useAct(), l = source.leaving(), owner = l.state === "not_yet" ? l.here : undefined;
  return <Dialog title={`Delete ${company} from this computer?`} onClose={onClose} foot={<><Button danger disabled={busy} onClick={() => void run(() => source.deleteHere()).then((ok) => ok && onClose())}>Delete it here</Button><Button data-first="" onClick={onClose}>Keep it</Button></>}>
    <p>All messages and tasks of this team, and the keys that open them, go from this computer, also a rescue key you have not kept yet. Nobody can bring them back here, not even with a new invitation for you.</p>
    {owner ? owner.map((x) => <p key={x} className="warnt">{x}</p>) : <p className="mut">Nothing changes on the computers of the others.</p>}
    {error && <Notice tone="bad" title="It is still here">{error}</Notice>}
  </Dialog>;
}

/** Only the owner. The keyboard starts on the answer that changes nothing. */
function ChangeRole({ source, person, admin, onClose }: { source: PeopleSource; person: Person; /** what they become; false: a member */ admin: boolean; onClose: () => void }) {
  const { run, busy, error } = useAct(), [to] = useState(admin);
  return <Dialog title={to ? `Make ${person.name} an admin?` : `Make ${person.name} a member again?`} onClose={onClose} foot={<><Button data-first="" onClick={onClose}>Leave it as it is</Button><Button main disabled={busy} onClick={() => void run(() => source.setRole(person.id, to ? "admin" : "member")).then((ok) => ok && onClose())}>{to ? "Make an admin" : "Make a member"}</Button></>}>
    <p>{to ? `${person.name} can then invite and take out people.` : `${person.name} can then no longer invite or take out people. Everything else stays.`}</p>
    {error && <Notice tone="bad" title="Nothing was changed">{error}</Notice>}
  </Dialog>;
}

/** The owner's computer is gone. This message says where the team is; without the rescue key it opens nothing. */
function HelpBack({ source, name }: { source: PeopleSource; name: string }) {
  const [text, setText] = useState<string>(), [copied, setCopied] = useState(false), { run, busy, error } = useAct();
  return <div className="pane-part"><Button disabled={busy} onClick={() => void run(async () => { setText(await source.wayBack!()); setCopied(false); })}>Help {name} back in</Button>
    {text === undefined && <p className="mut tiny">If {name}'s computer is lost or broken.</p>}{error && <p className="bad" role="alert">{error}</p>}
    {text !== undefined && <Dialog title={`Help ${name} back in`} onClose={() => setText(undefined)} foot={<Button main disabled={busy} onClick={() => void run(async () => { await copyText(text); setCopied(true); })}>{copied ? "Copied" : "Copy the message"}</Button>}>
      <p>Send this to {name}, and keep LiOS open. {name} pastes it on the new computer, together with the rescue key. The message alone lets nobody in.</p>
      <p>Never ask {name} for the rescue key. Nobody but {name} needs it.</p>
      <textarea className="invite" readOnly value={text} rows={6} aria-label={`Message for ${name}`} onFocus={(e) => e.target.select()} />{error && <p className="bad" role="alert">{error}</p>}</Dialog>}</div>;
}

/** The owner's part: the text of the next owner and her own rescue key, so that a thief at this computer can't do it. */
function HandOver({ source, person }: { source: PeopleSource; person: Person }) {
  const [open, setOpen] = useState(false), [text, setText] = useState(""), [key, setKey] = useState(""), [sure, setSure] = useState(false), { run, busy, error, clear } = useAct(), { name } = person, close = () => { setOpen(false); setText(""); setKey(""); setSure(false); clear(); };
  return <div className="pane-part"><Button quiet onClick={() => setOpen(true)}>Hand the team over to {name}</Button>
    {open && <Dialog key={sure ? "sure" : "texts"} title={`Hand the team over to ${name}`} onClose={close} foot={sure ? <><Button disabled={busy} data-first onClick={() => setSure(false)}>Go back</Button><Button className="danger" disabled={busy} onClick={() => void run(async () => { await source.handOver!(person.id, text, key); close(); }).then((ok) => { if (!ok) setSure(false); })}>Hand it over</Button></>
      : <Button main disabled={!text.trim() || !key.trim()} onClick={() => { clear(); setSure(true); }}>Next</Button>}>
      {sure ? <><p><b>{name} owns the team from then on, and you become a member.</b></p><ul><li>{name}'s computer becomes the main computer, so it should be on while others work.</li><li>Your rescue key is dead then. Only {name}'s new one counts.</li><li>You can't take it back. Only {name} can hand it over again.</li><li>You stay in the team until you leave it yourself.</li></ul></>
        : <><p>Ask {name} to open LiOS on their own computer: People, their own name, "Get ready to own this team". They send you a message.</p>
          <label className="field">The message from {name}<textarea value={text} onChange={(e) => { setText(e.target.value); clear(); }} rows={5} placeholder="Paste the whole message here" spellCheck={false} /></label>
          <label className="field">Your rescue key<textarea value={key} onChange={(e) => { setKey(e.target.value); clear(); }} rows={4} placeholder="It begins with lios-rescue1" spellCheck={false} autoComplete="off" /></label><p className="mut">It proves that it is you, and not somebody at your computer.</p></>}
      {error && <p className="bad" role="alert">{error}</p>}</Dialog>}</div>;
}
/** The other part, on the next owner's own computer. */
function NextOwner({ source }: { source: PeopleSource }) {
  const [text, setText] = useState<string>(), [copied, setCopied] = useState(false), { run, busy, error } = useAct();
  return <div className="pane-part"><Button quiet disabled={busy} onClick={() => void run(async () => { setText(await source.nextOwner!()); setCopied(false); })}>Get ready to own this team</Button>{error && <p className="bad" role="alert">{error}</p>}
    {text !== undefined && <Dialog title="Get ready to own this team" onClose={() => setText(undefined)} foot={<Button main disabled={busy} onClick={() => void run(async () => { await copyText(text); setCopied(true); })}>{copied ? "Copied" : "Copy the message"}</Button>}>
      <p>Send this to the owner. Nothing changes until the owner pastes it and says yes. It is no secret.</p><textarea className="invite" readOnly value={text} rows={6} aria-label="Message for the owner" onFocus={(e) => e.target.select()} />
      <p className="mut">When the team is yours, LiOS shows you your own rescue key. Print it or save it then, away from this computer.</p>{error && <p className="bad" role="alert">{error}</p>}</Dialog>}</div>;
}
/** With the old key only: whoever just sits at this computer can't. */
function NewRescue({ source }: { source: PeopleSource }) {
  const [open, setOpen] = useState(false), [old, setOld] = useState(""), { run, busy, error } = useAct(), close = () => { setOpen(false); setOld(""); };
  return <div className="pane-part"><Button quiet onClick={() => setOpen(true)}>Make a new rescue key</Button>
    {open && <Dialog title="Make a new rescue key" onClose={close} foot={<Button main disabled={busy || !old.trim()} onClick={() => void run(async () => { await source.newRescue!(old); close(); })}>Next</Button>}>
      <p>For example when somebody may have seen the old one. You need the old key for it: this computer alone can't make a new one, so a thief can't either.</p>
      <label className="field">Your rescue key as it is now<textarea value={old} onChange={(e) => setOld(e.target.value)} rows={4} placeholder="It begins with lios-rescue1" spellCheck={false} autoComplete="off" /></label>
      <p className="mut">The old key works until you have the new one on paper and have typed its end. Then the old one is dead.</p>{error && <p className="bad" role="alert">{error}</p>}</Dialog>}</div>;
}
