// The list of conversations, and beginning a new one. It stands at the left; in LiOS-Surf it goes into the sidebar.
import { useEffect, useId, useState } from "react";
import { Icon } from "./kit/icons.tsx";
import { Radios, Tick } from "./kit/parts.tsx";
import { SEARCH_FROM } from "./kit/Select.tsx";
import { looksLike } from "./lookalike.ts";
import { Button, Dialog, Face, Notice, useAct, useRoving } from "./parts.tsx";
import type { Person, PersonId, RoomSummary, TeamSource } from "./source.ts";
import { names } from "./words.ts";

export function Rooms({ rooms, people, me, unsent, at, onRoom, onNew, over }: { rooms: ReturnType<TeamSource["rooms"]>; people: readonly Person[]; me: PersonId; unsent: (r: RoomSummary) => string; at?: string; onRoom: (id: string) => void; onNew: () => void; /** no longer in the team */ over: boolean }) {
  const [find, setFind] = useState(""), every = Array.isArray(rooms) ? rooms : [], q = find.trim().toLocaleLowerCase(), many = every.length >= SEARCH_FROM;
  const list = many && q ? every.filter((r) => r.name.toLocaleLowerCase().includes(q)) : every, newest = [...list].sort((a, b) => b.recent - a.recent), groups = [["Channels", newest.filter((r) => r.kind === "channel" && !r.left)], ["Private", newest.filter((r) => r.kind === "private" && !r.left)], ["Left", newest.filter((r) => r.left)]] as const;
  const order = groups.flatMap((g) => g[1]), rove = useRoving(order.some((r) => r.id === at) ? at : order[0]?.id);
  useEffect(() => { if (at) rove.setAt(at); }, [at]);
  const other = (r: RoomSummary) => (r.kind === "private" && r.people.length === 2 ? people.find((p) => p.id !== me && r.people.includes(p.id)) : undefined);
  return <nav className="rooms" aria-label="Conversations" onKeyDown={rove.onKeyDown}>
    <header className="topbar"><h2 className="t-grow">Messages</h2>{!over && <Button quiet icon="plus" label="New conversation" onClick={onNew} />}</header>
    {many && <div className="find"><input className="t-input" value={find} aria-label="Find a conversation" placeholder="Find a conversation" onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape" && find) { e.preventDefault(); setFind(""); } }} /></div>}
    {rooms === "loading" && <div className="ghosts" role="status"><i /><i /><i /><span className="sr">Opening your conversations</span></div>}
    {typeof rooms === "object" && "failed" in rooms && <p className="find bad" role="status">They didn't open.</p>}
    <div className="rooms-body">{many && !list.length && <p className="find mut" role="status">No conversation by that name.</p>}{groups.map(([title, items]) => items.length > 0 && <section key={title}><h3 id={`g-${title}`}>{title}</h3><ul aria-labelledby={`g-${title}`}>{items.map((r) => {
      const failed = unsent(r) === "Not sent", say = r.id !== at || failed ? unsent(r) : "", face = other(r);
      return <li key={r.id}><button type="button" className={`roomb${r.unread ? " unread" : ""}`} data-rove={r.id} tabIndex={rove.tab(r.id)} aria-current={r.id === at ? "page" : undefined} onFocus={() => rove.setAt(r.id)} onClick={() => onRoom(r.id)}>
        {face ? <Face person={face} size="s" /> : <span className="mark" aria-hidden="true">{r.kind === "channel" ? "#" : <Icon name="team" size={16} />}</span>}<bdi title={r.name}>{r.name}</bdi>{say && <span className={failed ? "bad" : "mut"}>{say}</span>}
        {r.unread > 0 && <span className={`count${r.mentions_me ? " me" : ""}`}><span aria-hidden="true">{r.mentions_me ? "@" : ""}{r.unread > 99 ? "99+" : r.unread}</span><span className="sr">{r.unread} new{r.mentions_me ? ", you are mentioned" : ""}</span></span>}
      </button></li>; })}</ul></section>)}</div>
  </nav>;
}

export function NewRoom({ source, onClose, onMade }: { source: TeamSource; onClose: () => void; onMade: (id: string) => void }) {
  const me = source.me().id, team = source.people().filter((p) => !p.removed), people = team.filter((p) => p.id !== me), act = useAct(), form = useId();
  const [kind, setKind] = useState<"private" | "channel">("private"), [name, setName] = useState(""), [who, setWho] = useState<PersonId[]>([]), [find, setFind] = useState("");
  const channel = kind === "channel", ready = channel ? name.trim().length > 0 && name.trim().length <= 80 : who.length > 0;
  const rooms = source.rooms(), alike = channel && Array.isArray(rooms) ? looksLike(name, rooms.filter((r) => r.kind === "channel" && !r.left).map((r) => r.name)) : undefined;
  const shown = people.filter((p) => p.name.toLocaleLowerCase().includes(find.trim().toLocaleLowerCase()));
  const make = async () => { if (!ready || act.busy) return; let id = ""; if (await act.run(async () => { id = await source.createRoom({ kind, ...(channel ? { name: name.trim() } : {}), people: channel ? team.map((p) => p.id) : [me, ...who] }); })) onMade(id); };
  return <Dialog title="New conversation" onClose={onClose} dirty={!!name.trim() || who.length > 0} foot={<Button type="submit" form={form} main disabled={!ready || act.busy}>{channel ? "Make the channel" : who.length ? `Start with ${names(who, people)}` : "Start"}</Button>}><form id={form} onSubmit={(e) => { e.preventDefault(); void make(); }}>
    <Radios label="Who can read it?" value={kind} onChange={(k) => setKind(k as typeof kind)} choices={[{ id: "private", label: "Only people I choose", detail: "Nobody can be added to it later." }, { id: "channel", label: "The whole team", detail: team.length === 1 ? "You, and whoever joins the team later." : `All ${team.length} of you, and whoever joins the team later.` }]} />
    {channel ? <label className="field">Name of the channel<input value={name} maxLength={80} placeholder="For example, Shop opening" autoComplete="off" onChange={(e) => setName(e.target.value)} /></label>
      : people.length === 0 ? <p className="mut">Nobody else is in your team yet. Invite someone first.</p>
      : <fieldset><legend>People</legend>{people.length >= SEARCH_FROM && <input className="t-input" value={find} aria-label="Find a person" placeholder="Find a person" onChange={(e) => setFind(e.target.value)} />}
        <ul className="ticks">{shown.map((p) => <li key={p.id}><Tick on={who.includes(p.id)} onChange={(on) => setWho(on ? [...who, p.id] : who.filter((x) => x !== p.id))}><span className="named"><Face person={p} size="s" /><bdi>{p.name}</bdi></span></Tick></li>)}</ul>{!shown.length && <p className="mut">Nobody by that name.</p>}</fieldset>}
    {alike && <Notice tone="warn" title={`There is already a channel called “${alike}”`}>People may mix them up.</Notice>}
    {act.error && <Notice tone="bad" title="It was not made">{act.error}</Notice>}
  </form></Dialog>;
}
