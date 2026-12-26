import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { webKind } from "./chat/webSteps";
import { type ReadLines, settled, type Turn } from "./chatState";
import { activityLine, isActive, statusWord } from "./helpersLogic";
import { HelperSign } from "./HelperSign";
import { frontRun, hearHelpers, type HelperView, type HistoryEntry, helperChat, watchHelper } from "./ipc";
import { instead, quiet } from "./failed";
import { helperHeard, helperRead, helperShown, NO_LINES } from "./helpersLive";
import { Button, Notice } from "./kit/parts";
import { keepPlace } from "./readingPlace";
import type { ModuleName } from "./steps";
import { Transcript } from "./Transcript";
import { ux } from "./uxText";

/** How long to wait before a helper that works is asked for what it has written since: longer when the answer took long. Nothing is asked while its chat is not open. */
export const lookAgainIn = (took: number) => Math.max(1000, 5 * took);
/** The host cuts the words on a card here (`HELPER_RESULT_CHARS`). */
const CARD_CHARS = 600;

/** What a helper's file says, as lines of a chat. While it works its last turn is not finished, and that is no fault; a step nobody answered yet is running.
 *  An answer it gave in another way than as words is on its card: that is then the last line, and it says that it may be only a part. */
export function helperLines(read: ReadLines | null, entries: HistoryEntry[], h: Pick<HelperView, "status" | "result">): ReadLines {
  const over = h.status === "stopped" || h.status === "failed", kept = entries.filter((e) => over || e.role !== "ended");
  if (h.status === "done" && h.result && kept.at(-1)?.role !== "assistant") kept.push({ role: "assistant", text: h.result, footer: [...h.result].length >= CARD_CHARS ? ux.helperAnswerCut : ux.helperAnswerCard });
  return { entries: kept, turns: settled(read, kept) };
}
/** As much as a reopened chat loads (`HISTORY_TEXT`, `HISTORY_PICTURES` in engine.rs): over that, the oldest steps keep what they were asked and say that the rest is not loaded. */
const MOST = { text: 4 << 20, pictures: 32 << 20 };
const sizes = new WeakMap<HistoryEntry, { text: number; pictures: number }>();
function sizeOf(e: HistoryEntry) {
  let size = sizes.get(e);
  if (!size) sizes.set(e, size = { text: e.view?.result ? JSON.stringify(e.view.result).length : 0, pictures: (e.images ?? []).reduce((n, i) => n + i.data.length, 0) });
  return size;
}
export function within(entries: HistoryEntry[], most = MOST): HistoryEntry[] {
  let text = 0, pictures = 0, first = entries.length;
  while (first > 0) {
    const size = sizeOf(entries[first - 1]);
    text += size.text; pictures += size.pictures;
    if (first < entries.length && (text > most.text || pictures > most.pictures)) break;
    first--;
  }
  return first === 0 ? entries : entries.map((e, k) => (k >= first || e.role !== "tool" || (!e.images?.length && sizeOf(e).text < 200) ? e
    : { ...e, images: undefined, view: { ...e.view, result: { content: [{ type: "text" as const, text: "… not loaded, this chat is very long" }], isError: !!e.failed } } }));
}
export const withRunning = (turns: Turn[], active: boolean): Turn[] => (active ? turns.map((t) => (t.tool && t.tool.state === "done" && !t.tool.view?.result ? { ...t, tool: { ...t.tool, state: "running" as const } } : t)) : turns);
export const searchesIn = (turns: Turn[]) => turns.filter((t) => t.tool && webKind(t.tool) === "search").length;

/** One helper's own chat, only to be read: what it was asked, its steps, what it found and its answer. `h` is null once the helper is not among the chat's helpers any more. */
export function HelpersChat({ h, name, now, stop, modules, projectId, sessionId, onBack }: { h: HelperView | null; name: string; now: number; /** Its Stop button. */ stop: ReactNode; modules: ModuleName[]; projectId: string | null; sessionId: string | null; onBack: () => void }) {
  const id = h?.id, status = h?.status, active = h !== null && isActive(h);
  const [answer, setAnswer] = useState<HistoryEntry[] | null>(null), [problem, setProblem] = useState<string | null>(null), seen = useRef(0);
  const [live, setLive] = useState(NO_LINES), run = frontRun(), named = useRef(modules);
  named.current = modules;
  // While the helper works its own events are asked for, and only while its chat is open: apart from the reading, so that nothing is asked again when
  // only its status changes (the host then says what it is in the middle of once more, and the words would stand twice).
  const [polls, setPolls] = useState(false), readAgain = useRef(() => {});
  useEffect(() => {
    if (id === undefined || !active) return;
    const deaf = hearHelpers((of, helper, event) => {
      if (of !== run || helper !== id) return;
      setLive((was) => helperHeard(was, event, named.current));
      if (event.kind === "toolStart") readAgain.current();
    });
    void watchHelper(id, run).catch(instead(setPolls, true, "a host without the events: the file is read again instead"));
    return () => { deaf(); void watchHelper(null, run).catch(quiet("a host without the command sends nothing anyway")); };
  }, [id, active, run]);
  // Its file is read for what happened before, again whenever it starts a step (what it said before that is written by then), and when it is over.
  // A host that sends no events: the file is read again and again.
  useEffect(() => {
    if (id === undefined) return;
    let on = true, timer = 0, last = false, busy = false, again = false, closed = false;
    const look = () => {
      if (busy) { again = true; return; }
      busy = true;
      clearTimeout(timer);
      const asked = performance.now();
      void helperChat(id, seen.current).then((chat) => {
        if (!on) return;
        closed = !!chat?.closed;
        if (chat && !closed) { seen.current = chat.seen; setAnswer((was) => within(chat.from > 0 ? [...(was ?? []).slice(0, chat.from), ...chat.entries] : chat.entries)); }
        setProblem(chat?.closed ?? null);
      }, (e) => on && setProblem(String(e))).finally(() => {
        busy = false;
        if (!on || closed) return;
        if (again) { again = false; look(); return; }
        // Its last line may be written just after it says that it is over.
        if (active ? polls : !last) { last = !active; timer = window.setTimeout(look, lookAgainIn(performance.now() - asked)); }
      });
    };
    readAgain.current = look;
    look();
    return () => { on = false; clearTimeout(timer); };
  }, [id, status, active, polls]);
  const had = useRef<ReadLines | null>(null), result = h?.result ?? null;
  const lines = useMemo(() => (answer && status ? (had.current = helperLines(had.current, answer, { status, result })) : had.current), [answer, status, result]);
  useEffect(() => { if (lines) setLive((was) => helperRead(was, lines.turns)); }, [lines]);
  const turns = useMemo(() => (lines || live.all.length > 0 ? withRunning(helperShown(live), active) : null), [lines, live, active]);
  // At its newest line, and with it while somebody stands there; further up what is read stays where it is.
  const box = useRef<HTMLDivElement | null>(null), end = useRef(true), stand = useCallback((el: HTMLDivElement | null) => { box.current = el; return keepPlace(el); }, []);
  useLayoutEffect(() => { if (end.current && box.current) box.current.scrollTo({ top: box.current.scrollHeight, behavior: "instant" }); }, [turns]);
  // The button that led here is gone: the keyboard goes on from the way back.
  const page = useRef<HTMLElement>(null);
  useLayoutEffect(() => page.current?.querySelector<HTMLElement>("[data-back]")?.focus({ preventScroll: true }), []);
  const doing = h && activityLine(h, now), searches = turns ? searchesIn(turns) : 0;
  const why = h && (h.status === "stuck" ? ux.helpersStuckAsk : h.stopReason ?? h.retry);
  return (
    <section ref={page} className="helper-chat" data-testid="helper-chat" data-added="" aria-label={ux.helperChatOf(name)}>
      <div className="helper-chat-head">
        <div className="helper-chat-bar"><Button quiet dense icon="arrowLeft" data-back="" onClick={onBack}>{ux.helperChatBack}</Button>{stop}</div>
        <div className="h-head">
          <span className={`h-dot s-${status ?? "stopped"}`} aria-hidden="true" />
          <HelperSign name={name} /><h2 className="h-agent" title={name}>{name}</h2>
          {h && <span className="h-status" role="status">{statusWord(h)}</span>}
        </div>
        {doing && <p className="h-now" title={doing.what}><span className="ellipsis">{doing.what}</span>{doing.time && <span className="h-now-time">· {doing.time}</span>}</p>}
        {why && <p className="h-why">{why}</p>}
        {searches > 0 && <p className="h-why" data-testid="helper-searches">{ux.helperSearched(searches)}</p>}
      </div>
      {!h ? <Notice kind="quiet">{ux.helperGone}</Notice> : problem && status !== "waiting" && <Notice kind="error">{problem}</Notice>}
      <div className="scroll" ref={stand} onScroll={(e) => { const b = e.currentTarget; end.current = b.scrollHeight - b.scrollTop - b.clientHeight < 40; }} tabIndex={0} aria-label={ux.helperChatOf(name)}>
        <div className="col">
          {turns && turns.length > 0 ? <Transcript turns={turns} modules={modules} projectId={projectId} sessionId={sessionId} />
            : h && !problem || status === "waiting" ? <p className="notice">{status === "waiting" ? ux.helperNotStarted : turns ? ux.nothingSaid : ux.openingChat}</p> : null}
        </div>
      </div>
    </section>
  );
}
