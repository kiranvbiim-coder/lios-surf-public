import { inviteTaken, subscribeInvite, waitingInvite } from "./invite";
// The team's own screens (team/ui), in LiOS-Surf's look and in one place: over the chat, under the bar of the window.
import { KeepCopies } from "../together/KeepCopies";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { asking, Frame, mayInvite } from "../../team/ui/frame.tsx";
import { Messages } from "../../team/ui/messages.tsx";
import { Button, Team, useTeam } from "../../team/ui/parts.tsx";
import { People } from "../../team/ui/people.tsx";
import { Start } from "../../team/ui/start.tsx";
import { Tasks } from "../../team/ui/tasks.tsx";
import { Icon } from "../icons";
import { openLink } from "../ipc";
import { aimTaken, connect, leftPlace, sharedTeams, subscribeAim, waitingAim, type Aim } from "../together/offer";
import { State, Tabs } from "../kit/parts";
import { coversPage } from "../kit/Sheet";
import { pressLink } from "../StepView";
import { Select } from "../kit/Select";
import { RescueKey } from "./RescueKey";
import { host, Teams, type Host, type Source } from "./source";
import "./teampart.css";

/** The editor is large; it comes when the first document is looked at. */
const Documents = lazy(() => import("./documents"));

const NEW = "new";
const plain = (e: unknown) => String(e).replace(/^Error: /, "");

/** What a team that did not open says, and the way on if there is one. */
function NotOpen({ error, damaged, onRepair, onAgain }: { error: string; damaged?: true; onRepair: () => Promise<unknown>; onAgain: () => void }) {
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState("");
  const repair = () => { setBusy(true); setFailed(""); onRepair().catch((e: unknown) => setFailed(plain(e))).finally(() => setBusy(false)); };
  return <div className="teampart-middle"><h1>This team did not open</h1><p role="alert">{error}</p>
    {!damaged && <Button onClick={onAgain}>Try again</Button>}
    {damaged && <><p>LiOS can repair it: everything that can still be read is kept, the damaged files are put aside, and the rest comes from your team again.</p><Button main disabled={busy} onClick={repair}>{busy ? "Repairing…" : "Repair"}</Button></>}
    {failed && <p role="alert">{failed}</p>}</div>;
}

const FILEVAULT_OFF = "FileVault is off on this Mac. Whoever takes the Mac can read your team's messages. Turn FileVault on in System Settings, under Privacy & Security.";
const WHILE_UNLOCKED = "While this Mac is unlocked, whoever sits at it can read your team's messages. Lock it when you leave.";
const ON_A_MAC = typeof navigator !== "undefined" && navigator.platform.startsWith("Mac");

/** What the AI does meanwhile in the chat that lies under the team: it can be stopped from here too, and a question of it is not missed. */
export interface AtWork { asks: boolean; paused: boolean; /** What went wrong, if anything did. */ stop: () => Promise<string | null> }

type Tab = "messages" | "documents" | "tasks" | "people";
function Inside({ source, tab, setTab, aim, onAimed }: { source: Source; tab: Tab; setTab: (tab: Tab) => void; aim: Aim | null; onAimed: () => void }) {
  useTeam(source);
  const [room, setRoom] = useState<string | undefined>(), [document, setDocument] = useState<string | undefined>(), [inviting, setInviting] = useState(false);
  useEffect(() => { if (tab !== "people") setInviting(false); }, [tab]);
  useEffect(() => { if (!aim) return; setDocument(aim.document); setInviting(aim.inviting === true); onAimed(); }, [aim, onAimed]);
  return <div className="teampart-screen"><Frame source={source} onPeople={tab === "people" ? undefined : () => setTab("people")}>
    {tab === "messages" ? <Messages source={source} room={room} onRoom={setRoom} onInvite={mayInvite(source) ? () => { setInviting(true); setTab("people"); } : undefined} />
      : tab === "documents" ? <Suspense fallback={<div className="middle"><State kind="loading" title="Opening your documents" /></div>}><Documents source={source} docs={source.docs!} at={document} onOpen={setDocument} /></Suspense>
      : tab === "tasks" ? <Tasks source={source} /> : <People key={String(inviting)} source={source} inviting={inviting} onRoom={(id) => { setRoom(id); setTab("messages"); }} />}
  </Frame></div>;
}

export function TeamScreens({ teams, onClose, work = null }: { teams: Teams; onClose: () => void; work?: AtWork | null }) {
  const at = useSyncExternalStore(teams.subscribe, () => teams.at, () => teams.at);
  useTeam(teams.source(null)); // draws again with every news
  const given = useSyncExternalStore(subscribeInvite, waitingInvite, waitingInvite);
  const [chosen, choose] = useState<string | null>(null), [tab, setTab] = useState<Tab>("messages"), [vaultSaid, setVaultSaid] = useState(false), [keyFailed, setKeyFailed] = useState(""), [stopFailed, setStopFailed] = useState("");
  useEffect(() => { if (given) choose(NEW); }, [given]); // into another team than the one shown
  const wanted = useSyncExternalStore(subscribeAim, waitingAim, waitingAim);
  const [aim, setAim] = useState<Aim | null>(null), aimed = useCallback(() => setAim(null), []);
  useEffect(() => { if (!wanted) return; choose(wanted.team); setTab(wanted.tab); setAim(wanted); aimTaken(); }, [wanted]);
  const list = teams.list(), start = teams.start(), way = start.step !== "choose";
  const now = chosen === NEW ? null : list.find((t) => t.id === chosen) ?? (way && chosen === null ? null : list[0] ?? null);
  // The form of whoever pressed here stays under the wait: a refusal is said in it, and what was typed is still there. A page opened meanwhile has no form.
  const making = now === null && teams.entering && !way, asked = useRef(false);
  if (now !== null) asked.current = false; else if (!making) asked.current = true;
  const away = at === "keys" || at === "again" || at === "broken";
  useEffect(() => { if (now && now.error === undefined) teams.shown = now.id; }, [teams, now]);
  const key = teams.rescue, waits = !key && now !== null && teams.rescueWaits(now.id);
  // Nothing from the keyboard in here reaches the chat that lies under it: Escape there stops the AI.
  const page = useRef<HTMLElement>(null), [linkFailed, setLinkFailed] = useState("");
  const working = work !== null, asks = work?.asks === true;
  useEffect(() => { if (!working || asks) setStopFailed(""); }, [working, asks]); // it was about the work of then
  useLayoutEffect(() => coversPage(page.current!), []);
  return <section ref={page} tabIndex={-1} className="teampart" data-away={away ? "" : undefined} aria-label="Your team" onKeyDown={(e) => e.stopPropagation()}
    onClickCapture={(e) => { pressLink(e, (url) => { setLinkFailed(""); openLink(url).catch((why: unknown) => setLinkFailed(plain(why))); }); }}><Team>
    <header className="teampart-top"><Button quiet onClick={onClose}><Icon name="arrowLeft" size={15} /> Back to your chats</Button>
      {now && now.error === undefined && !key ? <Tabs<Tab> label={now.name} value={tab} onChange={setTab} tabs={[{ id: "messages", label: "Messages" }, { id: "documents", label: "Documents" }, { id: "tasks", label: "Tasks" }, { id: "people", label: "People", count: asking(teams.source(now.id)).length || undefined }]} /> : <span className="t-grow" />}
      {list.length > 0 && !key && <Select label="Which team" value={now?.id ?? NEW} onChange={choose} choices={[...list.map((t) => ({ id: t.id, label: t.name })), { id: NEW, label: way ? "On the way into another team" : "Another team…" }]} />}</header>
    {work && <div className="teampart-line" role="status"><p>{stopFailed || (work.asks ? "The AI waits for an answer from you." : work.paused ? "The AI is paused: it can still read and answer." : "The AI is working in your chat.")}</p>{work.asks && <Button main onClick={onClose}>See the question</Button>}<Button onClick={() => { setStopFailed(""); void work.stop().then((why) => setStopFailed(why ?? "")); }}>Stop the AI</Button></div>}
    {away && <div className="teampart-line" role="alert"><p>{teams.says ?? "The team part of LiOS stopped. It starts again by itself in a moment."}</p><Button onClick={() => teams.tryAgain()}>Try again</Button></div>}
    {((at === "starting" && list.length === 0) || (now !== null && now.error === undefined && teams.opening(now.id))) && <p className="teampart-line" role="status">Opening your team…</p>}
    {(linkFailed || teams.troubleOf(now?.id ?? null)) && <div className="teampart-line" role="status"><p>{linkFailed || teams.troubleOf(now?.id ?? null)}</p><Button quiet onClick={() => { setLinkFailed(""); teams.troubleSeen(now?.id ?? null); }}>Close</Button></div>}
    {teams.filevaultOff && now !== null && !key && !vaultSaid && <div className="teampart-line" role="status"><p>{FILEVAULT_OFF}</p><Button onClick={() => setVaultSaid(true)}>Not now</Button></div>}
    {now && !key && tab === "people" && at === "running" && Object.values(teams.source(now.id).computers?.() ?? {}).flat().length === 1 && <p className="teampart-line" role="note">This team is on this computer only: there is no second copy of its work, and a backup leaves it out. Add a second computer, or keep copies of your own of what you must not lose. The rescue key alone does not bring the work back. <KeepCopies source={teams.source(now.id)} docs={teams.source(now.id).docs!} /></p>}
    {waits && <div className="teampart-line" role="status"><p>{keyFailed || "Your rescue key is not kept safe yet."}</p><Button main onClick={() => { setKeyFailed(""); teams.rescueShow(now.id).catch((e: unknown) => setKeyFailed(plain(e))); }}>Keep it now</Button></div>}
    {key ? <div className="teampart-screen teampart-roll"><RescueKey key={key.key.slice(-12)} again={key.again} team={list.find((x) => x.id === key.team)?.name ?? "your team"} secret={key.key} save={() => teams.rescueSave(key.team)} qr={() => teams.rescueQr(key.team)} print={() => teams.print()} onDone={() => teams.rescueDone(key.team)} onLater={() => teams.rescueLater()} /></div>
      : now === null ? <>
        {making && <div className="teampart-screen teampart-first"><div className="middle"><State kind="loading" title="Your team is being made" says="Wait a moment. If this computer asks for your password, that is for the key of your team." /></div></div>}
        {asked.current && <div className="teampart-screen teampart-first" hidden={making}><Start source={teams.source(null)} view={start} given={given} onGiven={inviteTaken} />{ON_A_MAC && <p className="teampart-foot">{WHILE_UNLOCKED}</p>}</div>}
      </>
      : now.error !== undefined ? <NotOpen key={now.id} error={now.error} damaged={now.damaged} onRepair={() => teams.repair(now.id)} onAgain={() => teams.tryAgain()} />
      : <Inside key={now.id} source={teams.source(now.id)} tab={tab} setTab={setTab} aim={aim?.team === now.id ? aim : null} onAimed={aimed} />}
  </Team></section>;
}

export function TeamPart({ onClose, work, to = host }: { onClose: () => void; work: AtWork | null; to?: Host }) {
  const teams = sharedTeams(to);
  useEffect(() => { connect(to); return () => leftPlace(to); }, [to]);
  return <TeamScreens teams={teams} onClose={onClose} work={work} />;
}
