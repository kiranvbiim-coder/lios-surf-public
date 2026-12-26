// The row of tabs above the chat, and the questions of all of them. The chat under it is the window's one chat: a tab only says which one is in front.
import { useEffect, useRef, useState } from "react";
import { Menu, type MenuItem } from "../kit/Menu";
import { IconButton } from "../kit/parts";
import { DialogView, type Pending } from "../Dialogs";
import { setAiPaused, type DialogAnswer } from "../ipc";
import { useControl } from "../control";
import { AskFirst } from "../kit/AskFirst";
import { useGroupFigures } from "./side";
import { tell } from "../failed";
import type { ModuleName } from "../steps";
import type { Chats } from "../severalChats";
import { DROP } from "./drag";
import { heldKey, stateOf, type Tab } from "./tabs";
import "./surf.css";

export interface Offer { projectId: string; sessionId: string; title: string; folder: string }

export function Surf({ tabs, chats, names, front, frontKey, opening, noRoom, note, modules, onOpen, onClose, onNew, onAdd, offers, onOffers, onAnswer, onDismiss, side = null, onSide, onStopAll = null }: {
  tabs: Tab[]; chats: Chats; names: Map<string, string>; /** The tab whose chat is under the row. */ front: string | null; /** The chat whose own cards stand under the row, in their own place. */ frontKey: number | null; /** The chat being started just now. */ opening: string | null; noRoom: ReadonlySet<string>;
  /** A word about a tab that went away. */ note: string | null; modules: ModuleName[];
  onOpen: (tab: Tab) => void; onClose: (tab: Tab) => void; onNew: () => void; onAdd: (offer: Offer) => void;
  offers: Offer[]; /** The + menu is about to open: the chats of all folders are read. */ onOffers: () => void;
  onAnswer: (key: number, id: string, answer: DialogAnswer, note?: string) => void; onDismiss: () => void;
  /** The chats side by side; null where there is no choice (old look, a narrow window, one tab). */ side?: boolean | null; onSide?: (on: boolean) => void;
  /** Stops every chat of the group that is at work, one after another; null when none is. */ onStopAll?: (() => void) | null;
}) {
  const { paused } = useControl();
  const figures = useGroupFigures(side !== null);
  const [at, setAt] = useState(0);
  // The tab in front is kept in sight in a narrow row; only the row is moved, never the window around it.
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = row.current, tab = box?.querySelector("[data-front]");
    if (!box || !tab) return;
    const b = box.getBoundingClientRect(), t = tab.getBoundingClientRect();
    if (t.right > b.right) box.scrollLeft += t.right - b.right; else if (t.left < b.left) box.scrollLeft -= b.left - t.left;
  }, [front, tabs.length]); // only then: a row scrolled by hand stays where it is while words arrive
  const items: (MenuItem | "line")[] = [{ id: "new", label: "New chat", icon: "pencil", onPick: onNew }, "line",
    ...offers.filter((o) => !tabs.some((t) => t.sessionId === o.sessionId)).map((o) => ({ id: o.sessionId, label: o.title, value: o.folder, onPick: () => onAdd(o) }))];
  const asks: Ask[] = tabs.flatMap((tab) => {
    const key = heldKey(chats, tab.sessionId), waiting = key === null ? [] : chats.held[key].chat.pending;
    return key !== null && key !== frontKey && waiting.length > 0 ? [{ tab, key, pending: waiting[0], more: waiting.length - 1 }] : [];
  });
  const keys = (e: React.KeyboardEvent, i: number) => {
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); onClose(tabs[i]); return; }
    const to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    const next = (to + tabs.length) % tabs.length;
    setAt(next);
    (e.currentTarget.closest("[role=tablist]")?.querySelectorAll<HTMLElement>("[role=tab]")[next])?.focus();
  };
  const stop = tabs.findIndex((t) => t.sessionId === front);
  // The app's one pause: it holds changes in every chat, not only these, and says so.
  const pause = () => void setAiPaused(!paused).then(() => window.dispatchEvent(new Event("lios-control-changed")), tell("The AI could not be paused."));
  return (
    <div className="surf" data-testid="surf" {...DROP}>
      <div className="surf-row">
        <div ref={row} className="surf-tabs" role="tablist" aria-label="Chats in Group Surf">
          {tabs.map((t, i) => {
            const state = stateOf(chats, t, noRoom, opening), name = names.get(t.sessionId) ?? t.title;
            return (
              <span key={t.sessionId} className="surf-tab" data-state={state} data-front={t.sessionId === front || undefined}>
                <button type="button" role="tab" aria-selected={t.sessionId === front} tabIndex={i === (stop < 0 ? Math.min(at, tabs.length - 1) : stop) ? 0 : -1} title={`${name}: ${state}`} onClick={() => onOpen(t)} onKeyDown={(e) => keys(e, i)}>
                  <span className="ellipsis">{name}</span> <span className="fine">{state}</span>
                </button>
                <IconButton dense icon="x" label={`Close the tab of ${name}. The chat stays`} tabIndex={-1} onClick={() => onClose(t)} />
              </span>
            );
          })}
        </div>
        <span className="surf-add" onClickCapture={onOffers} onKeyDownCapture={onOffers}><Menu label="Add a chat" icon="plus" items={items} /></span>
        {side !== null && <span className="surf-head" data-added="">
          <span className="surf-figures fine" title="Messages the chats sent each other in the last ten minutes. The engine holds them back when there are too many.">{figures.messages === 1 ? "1 message" : `${figures.messages} messages`} between chats in 10 minutes</span>
          {figures.memory && <span className="surf-figures fine" data-memory={figures.memory}>{figures.memory === "low" ? "Memory is getting low: close a tab you do not need" : "Memory fine"}</span>}
          <span className="surf-switch" role="group" aria-label="How the chats are shown">
            <button type="button" aria-pressed={side} onClick={() => onSide?.(true)}>Side by side</button>
            <button type="button" aria-pressed={!side} onClick={() => onSide?.(false)}>One tab</button>
          </span>
          <button type="button" className="surf-pause" aria-pressed={paused === true} disabled={paused !== true && paused !== false} title="In every chat, not only these, until you end it: nothing is changed meanwhile" onClick={pause}>{paused ? "Resume" : "Pause every chat"}</button>
          {onStopAll && <AskFirst label="Stop all" title="Stops every chat of this group that is at work" question="Stop the AI in every chat of this group?" yes="Yes, stop all" no="Keep working" onYes={onStopAll} />}
        </span>}
      </div>
      {note && <p className="banner surf-note" role="status">{note} <button type="button" className="link" onClick={onDismiss}>Dismiss</button></p>}
      {asks.length > 0 && !side && <Asks asks={asks} names={names} modules={modules} onAnswer={onAnswer} />}
    </div>
  );
}

interface Ask { tab: Tab; key: number; pending: Pending; more: number }
/** One card whole, so that its Yes and No are seen; the others of all tabs are counted under it and come in their turn. */
function Asks({ asks, names, modules, onAnswer }: { asks: Ask[]; names: Map<string, string>; modules: ModuleName[]; onAnswer: (key: number, id: string, answer: DialogAnswer, note?: string) => void }) {
  const [{ tab, key, pending }] = asks, others = asks.reduce((n, a) => n + a.more + 1, -1);
  return (
    <div className="surf-asks" data-testid="surf-asks" data-dot="question">
      <section key={`${key}:${pending.id}`} aria-label={`${names.get(tab.sessionId)} asks`} data-chat={tab.sessionId}>
        <p className="fine"><strong>{names.get(tab.sessionId)}</strong></p>
        <DialogView pending={pending} modules={modules} projectId={tab.projectId} answer={(a, said) => onAnswer(key, pending.id, a, said)} />
      </section>
      {others > 0 && <p className="hint-small">{others} more waiting{asks.length > 1 ? `: ${asks.slice(1).map((a) => names.get(a.tab.sessionId)).join(", ")}` : ""}</p>}
    </div>
  );
}
