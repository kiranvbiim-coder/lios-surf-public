import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { type HelperView, stopAllHelpers, stopHelper } from "./ipc";
import {
  activityLine, announcements, canStopAll, canStopOne, cardSpoken, figures, isActive, liveElapsedMs, orderHelpers, resultNeedsMore,
  statusWord, stepText, stepsView, summaryText, type HelpersState,
} from "./helpersLogic";
import { useNamesHidden } from "./accountNames";
import { HelpersChat } from "./HelpersChat";
import { HelperSign } from "./HelperSign";
import { Button, State } from "./kit/parts";
import "./pages.css";
import { Apart } from "./scene/Apart";
import type { Part } from "./scene/partsLogic";
import type { ModuleName } from "./steps";
import { ux } from "./uxText";
import { TellAll } from "./jobs/TellAll";

/** What the host last said about the helpers, and when it arrived (the clock on a card counts on from there). */

/** One tick a second while anything is still going, so the times on the cards move. */
function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running]);
  return now;
}

type Where = { projectId: string | null; sessionId: string | null; onProblem: (m: string) => void };

function StopButton({ h, projectId, sessionId, onProblem }: { h: HelperView } & Where) {
  const [stopping, setStopping] = useState(false);
  useEffect(() => { if (!isActive(h)) setStopping(false); }, [h.status]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!canStopOne(h) || projectId === null || sessionId === null) return null;
  return (
    <Button quiet dense data-stop aria-label={stopping ? ux.helpersStopping : ux.helpersStopOne(h.name)} disabled={stopping} onClick={() => {
      setStopping(true);
      stopHelper(projectId, sessionId, h.id).catch(() => { setStopping(false); onProblem(ux.helpersStopFailed); });
    }}>{stopping ? ux.helpersStopping : ux.helpersStop}</Button>
  );
}

/** The line in the chat while helpers exist. A button: it brings the Helpers tab forward. In Team mode there is also
 *  one line per helper: its name, its job, how it is doing, and Stop. */
export function HelpersStrip({ helpers, team = false, onOpen, projectId = null, sessionId = null, onProblem = () => {} }: { helpers: HelperView[]; team?: boolean; onOpen: () => void } & Partial<Where>) {
  const text = summaryText(helpers);
  if (!text) return null;
  const busy = helpers.some(isActive);
  return (
    <>
      <div className="helpers-strip" data-testid="helpers-strip">
        <span className={`h-dot ${busy ? "s-working" : helpers.some((h) => h.status === "failed") ? "s-failed" : helpers.every((h) => h.status === "stopped") ? "s-stopped" : "s-done"}`} aria-hidden="true" />
        <span className="helpers-strip-text" role="status" aria-live="polite">{text}</span>
        <Button quiet dense onClick={onOpen}>{ux.helpersShow}</Button>
      </div>
      {busy && team && (
        <ul className="team-strip" data-testid="team-strip" aria-label={ux.teamStripLabel}>
          {orderHelpers(helpers).map((h) => (
            <li key={h.id} className="helpers-strip">
              <span className={`h-dot s-${h.status}`} aria-hidden="true" />
              <HelperSign name={h.name} /><strong title={h.name}>{h.name}</strong>
              <span className="team-job" title={h.job}>{h.job}</span>
              <span className="h-status">{statusWord(h)}</span>
              <span className="team-stop"><StopButton h={h} projectId={projectId} sessionId={sessionId} onProblem={onProblem} /></span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** One helper, after the engine's agent row and drawer head: its name, its kind, where it is, what it does now, and the engine's figures. */
function Card({ h, ms, chosen, nowMs, projectId, sessionId, onProblem, onRead }: { h: HelperView; ms: number; nowMs: number; /** Its piece of the picture was pressed. */ chosen: boolean; onRead: () => void } & Where) {
  const [more, setMore] = useState(false);
  const active = isActive(h), hidden = useNamesHidden();
  const facts = h.status === "waiting" ? [] : figures(h, ms).filter((f) => !hidden || !f.includes("$"));
  const now = activityLine(h, nowMs);
  const steps = stepsView(h.steps, active && h.tool !== null);
  return (
    <li className={`helper s-${h.status}${chosen ? " chosen" : ""}`} data-testid="helper-card" data-helper={h.name} aria-label={cardSpoken(h, ms)}>
      <div className="h-head">
        <span className={`h-dot s-${h.status}`} aria-hidden="true" />
        <HelperSign name={h.name} /><strong className="h-agent" title={h.name}>{h.name}</strong>
        {h.agent !== "task" && <span className="h-kind">{h.agent}</span>}
        <span className="h-status">{statusWord(h)}</span>
        {canStopOne(h) && <StopButton h={h} projectId={projectId} sessionId={sessionId} onProblem={onProblem} />}
      </div>
      {h.job !== h.name && h.job !== h.agent && <p className="h-job" title={h.job}>{h.job}</p>}
      {now && <p className="h-now" title={now.what}><span className="ellipsis">{now.what}</span>{now.time && <span className="h-now-time">· {now.time}</span>}</p>}
      {steps.shown.length > 0 && (
        <ul className="h-steps">
          {steps.shown.map((s, i) => <li key={`${i}-${s.text}`} className={s.failed ? "failed" : undefined} title={stepText(s)}>{stepText(s)}{s.failed && <span className="sr-only"> failed</span>}</li>)}
          {steps.earlierText && <li className="h-earlier">{steps.earlierText}</li>}
        </ul>
      )}
      {h.retry && <p className={active ? "h-why warn" : "h-why"}>{h.retry}</p>}
      {h.stopReason && <p className="h-why">{h.stopReason}</p>}
      {h.status === "stuck" && <p className="h-why">{ux.helpersStuckAsk}</p>}
      {h.status === "done" && h.result && (
        <div className="h-result">
          <p className={more ? "open" : "clamped"}>{h.result}</p>
          {resultNeedsMore(h.result) && <Button quiet dense aria-expanded={more} onClick={() => setMore((m) => !m)}>{more ? ux.helpersShowLess : ux.helpersShowMore}</Button>}
        </div>
      )}
      {facts.length > 0 && <p className="h-figures" title={h.model ?? undefined}>{facts.map((f) => <span key={f}>{f}</span>)}</p>}
      <p className="h-open"><Button quiet dense data-read="" data-added="" aria-label={ux.helperChatOf(h.name)} onClick={onRead}>{ux.helperChatOpen}</Button></p>
    </li>
  );
}

/** Stops every helper of the chat. `failed`: it did not happen; the chat says so already. */
export const stopEveryHelper = (projectId: string, sessionId: string, onProblem: (m: string) => void, failed?: () => void) => void stopAllHelpers(projectId, sessionId).catch(() => { failed?.(); onProblem(ux.helpersStopFailed); });

/** The Helpers tab: a header with the count and Stop all, then one card for each helper; in their place the chat of the one that is opened. */
export function HelpersPane({ state, modules = [], projectId, sessionId, onProblem }: { state: HelpersState; modules?: ModuleName[]; projectId: string | null; sessionId: string | null; onProblem: (m: string) => void }) {
  const { list, at } = state;
  const now = useNow(list.some(isActive));
  const [stoppingAll, setStoppingAll] = useState(false);
  const [said, setSaid] = useState("");
  const before = useRef<HelperView[]>(list);
  useEffect(() => {
    const lines = announcements(before.current, list);
    before.current = list;
    if (lines.length > 0) setSaid(lines.join(" "));
    if (!canStopAll(list)) setStoppingAll(false);
  }, [list]);
  const head = summaryText(list), box = useRef<HTMLUListElement>(null), [chosen, setChosen] = useState<string | null>(null);
  // Beside the cards, from the engine's own word about each: who works stands out, who is done goes back into the whole.
  const parts = list.map((h): Part => ({ id: h.id, name: h.name, status: h.status, what: activityLine(h, now)?.what ?? h.stopReason ?? undefined }));
  const look = (id: string) => { setChosen(id); const at = orderHelpers(list).findIndex((h) => h.id === id); box.current?.children[at]?.scrollIntoView({ block: "nearest" }); };
  // Back from a helper's chat: the list stands where it stood, with the keyboard on the button that opened it.
  const pane = useRef<HTMLDivElement>(null), [read, setRead] = useState<{ id: string; name: string; top: number } | null>(null), from = useRef<typeof read>(null);
  const open = (h: HelperView) => setRead(from.current = { id: h.id, name: h.name, top: pane.current?.parentElement?.scrollTop ?? 0 });
  useLayoutEffect(() => {
    const el = pane.current, was = from.current;
    if (read || !el || !was) return;
    if (el.parentElement) el.parentElement.scrollTop = was.top;
    [...el.querySelectorAll<HTMLElement>("[data-helper]")].find((card) => card.dataset.helper === was.name)?.querySelector<HTMLElement>("[data-read]")?.focus({ preventScroll: true });
  }, [read]);
  if (read) {
    const h = list.find((one) => one.id === read.id) ?? null;
    return <HelpersChat key={read.id} h={h} name={read.name} now={now} stop={h && <StopButton h={h} projectId={projectId} sessionId={sessionId} onProblem={onProblem} />} modules={modules} projectId={projectId} sessionId={sessionId} onBack={() => setRead(null)} />;
  }
  return (
    <div className="helpers" data-testid="helpers-pane" ref={pane}>
      <div className="helpers-head">
        <h2 className="helpers-title">{head ?? ux.helpersTab}</h2>
        {list.length > 0 && (
          <Button disabled={!canStopAll(list) || stoppingAll || projectId === null || sessionId === null} onClick={() => {
            if (!projectId || !sessionId) return;
            setStoppingAll(true);
            stopEveryHelper(projectId, sessionId, onProblem, () => setStoppingAll(false));
          }}>{stoppingAll ? ux.helpersStopping : ux.helpersStopAll}</Button>
        )}
        <TellAll list={list} onProblem={onProblem} />
      </div>
      <span className="sr-only" role="status" aria-live="polite">{said}</span>
      {list.length === 0 ? <State kind="empty" title={ux.helpersEmpty} /> : <div className="helpers-both">
        {list.length > 1 && <div className="helpers-picture" data-added=""><Apart parts={parts} chosen={chosen} onChoose={look} label={ux.helpersListLabel} /></div>}
        <ul ref={box} className="helper-list" aria-label={ux.helpersListLabel}>
          {orderHelpers(list).map((h) => <Card key={h.id} h={h} chosen={h.id === chosen} ms={liveElapsedMs(h, at, now)} nowMs={now} projectId={projectId} sessionId={sessionId} onProblem={onProblem} onRead={() => open(h)} />)}
        </ul>
      </div>}
    </div>
  );
}
