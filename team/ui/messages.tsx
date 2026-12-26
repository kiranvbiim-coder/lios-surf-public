// Messages: one conversation in the middle, the list at its left, and at its right who can see it.
import { useCallback, useState, type ReactNode } from "react";
import { Composer } from "./composer.tsx";
import { draftsOf } from "./drafts.ts";
import { State } from "./kit/parts.tsx";
import { looksLike } from "./lookalike.ts";
import "./messages.css";
import { Ask, Button, Notice, useAct, useDraft, useTeam } from "./parts.tsx";
import { Readers, SeenLine } from "./readers.tsx";
import { NewRoom, Rooms } from "./rooms.tsx";
import type { MessageView, Person, PersonId, RoomView, TeamSource } from "./source.ts";
import { Thread } from "./thread.tsx";
import { WaitingNote } from "./waiting.tsx";
import { names, seenBy, writeTo } from "./words.ts";

/** call: what stands at the right of the bar in a private chat of two (calls, version 1). */
export function Messages({ source, room, onRoom, onInvite, call }: { /** for someone who may invite: what the first screen of a team of one offers */ onInvite?: () => void; source: TeamSource; room?: string; onRoom: (id: string | undefined) => void; call?: (person: Person) => ReactNode }) {
  useTeam(source); const drafts = draftsOf(source);
  const rooms = source.rooms(), [making, setMaking] = useState(false), waiting = source.waiting(), over = waiting?.kind === "removed", list = Array.isArray(rooms) ? rooms : [];
  useDraft(source, (d) => list.map((r) => d.waiting(r.id)).join());
  const note = waiting && <WaitingNote source={source} waiting={waiting} />;
  return <div className={`talk in-${source.team().colour}`}><div className={`talk-parts${room ? " open" : ""}`}>
    <Rooms rooms={rooms} people={source.people()} me={source.me().id} unsent={(r) => (r.not_sent ? "Not sent" : drafts.waiting(r.id))} at={room} onRoom={(id) => { onRoom(id); requestAnimationFrame(() => writeBox()?.focus()); }} onNew={() => setMaking(true)} over={over} />
    {room ? <Room key={room} source={source} id={room} call={call} onBack={() => onRoom(undefined)} waiting={note} over={over} />
      : <section className="room" aria-label="Conversation">{note}<div className="middle">{rooms === "loading" ? <State kind="loading" title="Opening your conversations" /> : !Array.isArray(rooms) ? <State kind="error" title="Your conversations didn't open" says={rooms.failed}><Button onClick={() => source.reopen()}>Try again</Button></State>
        : onInvite && !over && source.people().filter((p) => !p.removed).length === 1 ? <State kind="empty" title="Your team is ready" says="Invite the first person."><Button main onClick={onInvite}>Invite someone</Button></State>
        : <State kind="empty" title={list.length ? "Choose a conversation" : "No conversation yet"} says={over ? undefined : list.length ? "Or begin a new one." : "Talk to the whole team in a channel, or to one person in private."}>{!over && <Button main={!list.length} onClick={() => setMaking(true)}>New conversation</Button>}</State>}</div></section>}
    {making && <NewRoom source={source} onClose={() => setMaking(false)} onMade={(id) => { setMaking(false); onRoom(id); }} />}
  </div></div>;
}

/** The box you write in: choosing a conversation or a reply puts the cursor there. */
const writeBox = () => document.querySelector<HTMLTextAreaElement>(".talk .bottom textarea");

function Room({ source, id, call, onBack, waiting, over }: { source: TeamSource; id: string; call?: (person: Person) => ReactNode; onBack: () => void; waiting: ReactNode; over: boolean }) {
  const got = source.room(id), room = over && typeof got === "object" && "messages" in got ? { ...got, can_write: false, left: got.left ?? ("removed" as const), typing: [] } : got, people = source.people(), me = source.me().id;
  const drafts = draftsOf(source), editing = useDraft(source, (d) => d.editing(id)), [show, setShow] = useState<{ id: string }>(), [seen, setSeen] = useState(false), act = useAct(), back = <Button quiet className="back" onClick={onBack}>Back</Button>;
  const onReply = useCallback((m: MessageView) => { drafts.set(id, { reply: m }); writeBox()?.focus(); }, [drafts, id]), onEdit = useCallback((m: MessageView) => drafts.edit(id, { id: m.id, text: m.text }), [drafts, id]);
  const onEditText = useCallback((m: string, text: string) => drafts.edit(id, { id: m, text }), [drafts, id]), onEdited = useCallback(() => { drafts.edit(id, undefined); writeBox()?.focus(); }, [drafts, id]);
  if (room === "loading") return <section className="room" aria-label="Conversation"><header className="topbar">{back}</header><div className="middle"><State kind="loading" title="Opening the conversation" /></div></section>;
  if ("failed" in room) return <section className="room" aria-label="Conversation"><header className="topbar">{back}</header><div className="middle"><State kind="error" title="This conversation didn't open" says={room.failed}><Button onClick={() => source.reopen(id)}>Try again</Button></State></div></section>;
  const last = room.messages.findLast((m) => m.from === me && !m.ai_for && !m.deleted && !m.unreadable), title = room.kind === "channel" ? `# ${room.name}` : room.name;
  const typing = room.typing.filter((p) => p !== me), other = room.kind === "private" && room.people.length === 2 ? people.find((p) => p.id !== me && room.people.includes(p.id)) : undefined;
  const rooms = source.rooms(), alike = room.kind === "channel" && Array.isArray(rooms) && looksLike(room.name, rooms.filter((r) => r.kind === "channel" && r.id !== id && !r.left).map((r) => r.name));
  const failed = room.messages.filter((m) => m.from === me && (m.mine?.failed || m.files.some((f) => f.state.at === "failed")));
  return <><section className="room" aria-label={title}>
    <header className="topbar">{back}<div className="titles"><h1><bdi>{title}</bdi></h1><SeenLine open={seen} onOpen={() => setSeen(!seen)}>{seenBy(room, people, me)}</SeenLine></div>{other && call?.(other)}</header>
    {waiting}
    {alike && <Notice tone="warn" title="Two channels look alike">Another channel has the same name or one that looks like it. Check that this is the right one.</Notice>}
    {act.error && <Notice tone="bad" title="That didn't happen" actions={<Button onClick={act.clear}>Close</Button>}>{act.error}</Notice>}
    <Thread source={source} room={room} people={people} me={me} over={over} editing={editing} show={show} onEditText={onEditText} onEdit={onEdit} act={act.run} onReply={onReply} onEdited={onEdited} />
    <div className="bottom">
      {failed.length > 0 && <Button danger className="unsent" onClick={() => setShow({ id: failed[0]!.id })}>{failed.length === 1 ? "1 message was not sent. Show it" : `${failed.length} messages were not sent. Show them`}</Button>}
      <p className="typing" aria-hidden="true">{typing.length > 0 && `${names(typing, people)} ${typing.length === 1 ? "is" : "are"} typing`}</p>
      {room.can_write ? <Composer source={source} room={id} label={writeTo(room, people, me)} people={people.filter((p) => room.people.includes(p.id))} onEditLast={() => last && onEdit(last)} />
        : <p className="mut">{over ? "What you have stays readable. You can't write here any more." : room.left ? "Nothing new arrives here, and you can't write in it any more." : "You can read this conversation, but not write in it."}</p>}
    </div>
  </section>{seen && <Seen source={source} room={room} people={people} me={me} over={over} onClose={() => setSeen(false)} onLeft={onBack} />}</>;
}

/** Who can see this conversation, by name, and leaving it. */
function Seen({ source, room, people, me, over, onClose, onLeft }: { source: TeamSource; room: RoomView; over: boolean; people: readonly Person[]; me: PersonId; onClose: () => void; onLeft: () => void }) {
  const act = useAct(), [sure, setSure] = useState(false);
  return <Readers ids={room.people} people={people} me={me} onClose={onClose} says={room.kind === "channel" ? "These people can read all of it, also what was written before they came. Whoever joins the team later can too." : room.grows ? "This is a group, not a private chat between you. More people can be added, and they can then read all of it, also what was written before they came." : "Only these people can read this. Others in the team can see that private chats are in use, not whose or what is said."}>
    {act.error && <Notice tone="bad" title="You are still in it">{act.error}</Notice>}
    {sure ? <Ask question={`Leave it? You get nothing new from here${room.kind === "private" && !room.grows ? ", and you can't come back into it" : ""}. What you have stays on this computer.`} yes="Leave" no="Stay" busy={act.busy} onNo={() => setSure(false)} onYes={async () => { if (await act.run(() => source.leaveRoom(room.id))) onLeft(); }} />
      : !room.left && !over && <Button danger onClick={() => setSure(true)}>Leave this conversation</Button>}
  </Readers>;
}
