// Group Surf side by side (new look): every tab's chat in a column of its own, the very chats the window holds. Each column carries the number of ITS chat: what is
// written, stopped or answered there goes to that chat and never to the one in front.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AiWaits } from "../AiWaits";
import { Line } from "../kit/parts";
import { turnsFromHistory, working, type Turn } from "../chatState";
import { composing } from "../composing";
import { DialogView, type Pending } from "../Dialogs";
import { flushDrafts, loadDraft, onGivenBack, saveDraft } from "../drafts";
import { Icon } from "../icons";
import { readChat, type DialogAnswer } from "../ipc";
import { KeyInMessage, type KeyAsk } from "../KeyInMessage";
import { orElse } from "../failed";
import type { Chats } from "../severalChats";
import type { ModuleName } from "../steps";
import { Transcript } from "../Transcript";
import { heldKey, stateOf, type Tab } from "./tabs";

export interface ColumnAct {
  /** This column was pressed or written in: it is the chat meant by keys, Search and Menu. */
  mean: (tab: Tab, key: number | null) => void;
  /** Words written in a column, to its own chat. `key` is null for a chat that sleeps: it is started first. False: nothing was taken, the words stay in the box. */
  send: (tab: Tab, key: number | null, words: string) => Promise<boolean>;
  stop: (key: number, tab: Tab) => void;
  /** "Try again" under a turn that did not finish. */ retry: (key: number) => void;
  answer: (key: number, id: string, answer: DialogAnswer, note?: string) => void;
  keyAsk: (key: number) => KeyAsk | undefined; keyDone: (key: number) => void;
  /** Words sent before an AI was chosen stand in this chat's box. */ waitsForAi: (sessionId: string) => boolean;
  /** To the one-tab view of this chat, where everything about it is. */ open: (tab: Tab) => void;
}

export function SideBySide({ tabs, chats, names, noRoom, opening, modules, act, meant = null, paused = false, box = null }: {
  tabs: Tab[]; chats: Chats; names: Map<string, string>; noRoom: ReadonlySet<string>; opening: string | null; modules: ModuleName[]; act: ColumnAct; meant?: string | null; paused?: boolean; /** The window's message box, for the column that is meant. */ box?: ReactNode;
}) {
  return (
    <div className="surf-side" data-testid="surf-side">
      {tabs.map((tab) => {
        const key = heldKey(chats, tab.sessionId);
        return <Column key={tab.sessionId} tab={tab} name={names.get(tab.sessionId) ?? tab.title} chatKey={key} chat={key === null ? null : chats.held[key]!.chat}
          state={stateOf(chats, tab, noRoom, opening)} modules={modules} act={act} meant={tab.sessionId === meant} paused={paused} box={tab.sessionId === meant && key !== null ? box : null} />;
      })}
    </div>
  );
}

/** A chat that sleeps is read from its file; writing in its box starts it. */
function useSaved(tab: Tab, sleeps: boolean): Turn[] | null {
  const [turns, setTurns] = useState<Turn[] | null>(null);
  useEffect(() => {
    if (!sleeps) return;
    let live = true;
    void readChat(tab.projectId, tab.sessionId).then(turnsFromHistory, orElse([], "the column stands empty and can still be written in")).then((t) => { if (live) setTurns(t); });
    return () => { live = false; };
  }, [tab.projectId, tab.sessionId, sleeps]);
  return sleeps ? turns : null;
}

function Column({ tab, name, chatKey, chat, state, modules, act, meant, paused, box }: {
  tab: Tab; name: string; chatKey: number | null; chat: Chats["held"][number]["chat"] | null; state: string; modules: ModuleName[]; act: ColumnAct; meant: boolean; paused: boolean; box: ReactNode;
}) {
  const saved = useSaved(tab, chat === null);
  const turns = chat?.turns ?? saved ?? [], busy = !!chat && working(chat), pending: Pending | undefined = chat?.pending[0], more = (chat?.pending.length ?? 1) - 1;
  const [words, setWords] = useState(() => loadDraft(tab.sessionId));
  const [sending, setSending] = useState(false);
  // The window's own box takes this column's place: the person was writing here, so the keyboard goes on there.
  const section = useRef<HTMLElement>(null), had = useRef(false);
  const full = box !== null;
  useLayoutEffect(() => {
    if (!full) { setWords(loadDraft(tab.sessionId)); return; }
    if (!had.current) return;
    had.current = false;
    // After the press is over: what it was on is gone, and its end would take the keyboard away again.
    const id = setTimeout(() => section.current?.querySelector<HTMLTextAreaElement>(".surf-col-full textarea")?.focus(), 60);
    return () => clearTimeout(id);
  }, [full, tab.sessionId]);
  useEffect(() => onGivenBack((of, text) => { if (of === tab.sessionId) setWords(text); }), [tab.sessionId]);
  useEffect(() => () => flushDrafts(), []);
  const write = (text: string) => { setWords(text); saveDraft(tab.sessionId, text); };
  const send = async () => {
    const said = words.trim();
    if (!said || sending) return;
    setSending(true); write("");
    if (!(await act.send(tab, chatKey, said).catch(orElse(false, "the words go back into the box")))) write(said);
    setSending(false);
  };
  // The newest words stay in sight, unless the person has scrolled up to read.
  const scroll = useRef<HTMLDivElement>(null), follows = useRef(true);
  useLayoutEffect(() => { const el = scroll.current; if (el && follows.current) el.scrollTop = el.scrollHeight; }, [turns, pending?.id]);
  const tasks = chat?.view?.todoPhases?.flatMap((p) => p.tasks) ?? [], done = tasks.filter((t) => t.status === "completed").length;
  const ask = chatKey === null ? undefined : act.keyAsk(chatKey);
  return (
    <section ref={section} className="surf-col" data-state={state} data-meant={meant || undefined} aria-label={name} data-chat={tab.sessionId}
      // A card takes the keyboard by itself when it appears: that is not the person choosing this chat.
      onFocusCapture={(e) => { if (!(e.target as Element).closest(".card-in-flow")) act.mean(tab, chatKey); }} onPointerDownCapture={(e) => { if ((e.target as Element).closest(".surf-col-box, .surf-col-set")) had.current = true; act.mean(tab, chatKey); }}
      onKeyDownCapture={(e) => { if ((e.target as Element).closest(".surf-col-box")) had.current = true; }}>
      <header>
        <i className="surf-dot" aria-hidden="true" />
        <button type="button" className="surf-col-name ellipsis" title={`Open ${name} alone`} onClick={() => act.open(tab)}>{name}</button>
        {paused ? <span className="surf-paused">paused</span> : <span className="fine">{state}</span>}
        {tasks.length > 0 && <span className="fine figures">Tasks {done}/{tasks.length}</span>}
      </header>
      {tasks.length > 0 && <Line className="surf-col-tasks" label={`Tasks of ${name}`} max={tasks.length} value={done} />}
      <div className="surf-col-scroll" ref={scroll} onScroll={(e) => { const el = e.currentTarget; follows.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
        <div className="col">
          <Transcript turns={turns} modules={modules} projectId={tab.projectId} sessionId={tab.sessionId} working={busy} onRetry={chatKey !== null && chat?.phase === "ready" && !busy ? () => act.retry(chatKey) : undefined} />
          {pending && chatKey !== null && <div className="card-in-flow" data-dot="question">
            <DialogView key={`${pending.run}:${pending.id}`} pending={pending} modules={modules} projectId={tab.projectId} answer={(a, note) => act.answer(chatKey, pending.id, a, note)} />
            {more > 0 && <p className="hint-small">{more} more waiting in this chat</p>}
          </div>}
          {chat === null && saved && <p className="hint-small">{state === "no room" ? "No room to start it: it sleeps until another chat is done." : "A saved chat. It starts when you write."}</p>}
        </div>
      </div>
      {ask && chatKey !== null && <KeyInMessage ask={ask} onDone={() => act.keyDone(chatKey)} />}
      {act.waitsForAi(tab.sessionId) && <AiWaits />}
      {full ? <div className="surf-col-full">{box}</div> : <>
      {/* What the chat is set to; pressing one brings this column's own box with all its buttons. */}
      {chatKey !== null && chat?.view && <div className="surf-col-set">
        {chat.view.model?.name && <button type="button" onClick={() => act.mean(tab, chatKey)}><span className="ellipsis">{chat.view.model.name}</span></button>}
        {(chat.view.configuredThinkingLevel ?? chat.view.thinkingLevel) && <button type="button" onClick={() => act.mean(tab, chatKey)}>Thinking: {chat.view.configuredThinkingLevel ?? chat.view.thinkingLevel}</button>}
      </div>}
      <form className="surf-col-box" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <textarea rows={2} value={words} aria-label={`Message ${name}`} placeholder={`Message ${name}`} onChange={(e) => write(e.target.value)} onBlur={flushDrafts}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !composing(e)) { e.preventDefault(); void send(); } }} />
        {busy && chatKey !== null && <button type="button" className="send-round stop" data-stop aria-label={`Stop ${name}`} title="Stop" onClick={() => act.stop(chatKey, tab)}><Icon name="stop" size={14} /></button>}
        <button type="submit" className="send-round" aria-label={`Send to ${name}`} title={busy ? "Waits until it is done with this" : "Send"} disabled={!words.trim() || sending}><Icon name="arrowUp" size={16} /></button>
      </form>
      </>}
    </section>
  );
}
