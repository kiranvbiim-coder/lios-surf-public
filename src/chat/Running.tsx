import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { brand } from "../brand";
import { endCommand, watchCommand, type RunningCommand } from "../ipc";
import { Icon } from "../icons";
import { REST_MS } from "../cardRest";
import { humanErrorOr } from "../humanError";
import { runClock } from "../steps";
import { useSecond } from "./useSecond";
import "./running.css";

export interface Running extends RunningCommand { /** When the window first heard of it. */ since: number }

/** The list as the host tells it, always the whole one; the time of a command counts from when its number was first heard, the host does not know its start. */
export const withRunning = (was: Running[], now: RunningCommand[], at: number): Running[] =>
  now.map((c) => ({ ...c, since: was.find((w) => w.id === c.id)?.since ?? at }));

/** What a command printed last, as the host tells it: few lines, the newest at the end, masked. */
export interface LastLines { id: string; lines: string[] }

/** What became of a press on End. It stays in the row's place for a moment, also when the row itself has gone from the host's list. */
interface Act { c: Running; /** Its place in the list when End was pressed. */ at: number; state: "ending" | "said" | "failed"; words: string; since: number; settled: boolean }
const SAID_MS = 4000;
/** The host's answers in the window's words; any other answer claims nothing. */
const OUTCOME: Record<string, string> = { ended: "Ended.", alreadyFinished: "It had already finished." };

/** The rows to draw: the host's list, and those that left it while their outcome is still being said, each in the place it had. */
export function rowsOf(commands: Running[], acts: Act[]): Running[] {
  const rows = [...commands];
  for (const { c, at } of [...acts].sort((x, y) => x.at - y.at)) if (!rows.some((r) => r.id === c.id)) rows.splice(Math.min(at, rows.length), 0, c);
  return rows;
}

/** Commands of the AI that go on in the background, also after Stop: a row for each over the message box, with how long it runs and a way to end it; opened, a row shows the last lines (docs/ui-needs/running-commands.md). */
export function RunningCommands({ commands, last = null }: { commands: Running[]; last?: LastLines | null }) {
  const [open, setOpen] = useState<string | null>(null);
  const [acts, setActs] = useState<Act[]>([]), box = useRef<HTMLElement>(null), moved = useRef(0), badDown = useRef(false);
  const rows = rowsOf(commands, acts), order = rows.map((r) => r.id).join("\n"), any = rows.length > 0;
  useLayoutEffect(() => { moved.current = performance.now(); }, [order]);
  // The list stands on the message box: whatever changes the height of either moves End.
  useEffect(() => {
    const all = box.current?.closest(".dock") ?? box.current;
    if (!any || !all) return;
    const seen = new ResizeObserver(() => { moved.current = performance.now(); });
    seen.observe(all); return () => seen.disconnect();
  }, [any]);
  // A new list is the host's answer: a failure has been read, and an End that has its answer is over.
  useEffect(() => setActs((all) => all.filter((x) => x.state === "said" ? Date.now() - x.since < SAID_MS || !commands.some((c) => c.id === x.c.id) : x.state === "ending" && !x.settled)), [commands]);
  useEffect(() => {
    const gone = acts.filter((x) => x.settled && !commands.some((c) => c.id === x.c.id));
    if (gone.length === 0) return;
    const t = window.setTimeout(() => setActs((all) => all.filter((x) => !gone.includes(x) || Date.now() - x.since < SAID_MS)), Math.max(0, Math.min(...gone.map((x) => x.since)) + SAID_MS - Date.now()) + 10);
    return () => window.clearTimeout(t);
  }, [acts, commands]);
  if (!any) return null;

  // As a card: right after a row came or the list moved, a press was meant for what stood there before.
  const end = (c: Running) => {
    if (badDown.current || performance.now() - moved.current < REST_MS) return;
    const act: Act = { c, at: rows.findIndex((r) => r.id === c.id), state: "ending", words: "", since: Date.now(), settled: false };
    setActs((all) => [...all.filter((x) => x.c.id !== c.id), act]);
    const settle = (more: Partial<Act>) => setActs((all) => all.map((x) => (x === act ? { ...x, ...more, since: Date.now(), settled: true } : x)));
    endCommand(c.id).then((how: unknown) => { const words = OUTCOME[String(how)]; settle(words ? { state: "said", words } : {}); }, (e) => settle({ state: "failed", words: brand(String(e)) || "This could not be ended." }));
  };
  const down = () => { badDown.current = performance.now() - moved.current < REST_MS; };
  return (
    <section ref={box} className="running" data-testid="running-commands" aria-label="Still running in the background" onPointerDownCapture={down}
      onKeyDownCapture={(e) => { if (e.key !== "Enter" && e.key !== " ") return; if (e.repeat) e.preventDefault(); else down(); }}>
      {commands.length >= 5 && <h3>{commands.length} still running</h3>}
      <ul>{rows.map((c) => <Row key={c.id} c={c} act={acts.find((x) => x.c.id === c.id)} listed={commands.some((x) => x.id === c.id)} open={open === c.id} last={last?.id === c.id ? last.lines : null} onOpen={() => setOpen(open === c.id ? null : c.id)} onEnd={() => end(c)} />)}</ul>
    </section>
  );
}

function Row({ c, act, listed, open, last, onOpen, onEnd }: { c: Running; act?: Act; /** The host still names it. */ listed: boolean; open: boolean; /** Null until the host has told them. */ last: string[] | null; onOpen: () => void; onEnd: () => void }) {
  const ran = useSecond(c.since) - c.since, shown = brand(c.command), ending = act?.state === "ending", said = act?.state === "said", runs = listed && !said, id = useId();
  return (
    <li data-over={!runs || undefined}>
      {runs ? <Minute seconds={Math.floor(ran / 1000) % 60} /> : <i />}
      <span className="running-what">{runs ? <button type="button" className="link" aria-expanded={open} aria-controls={open ? id : undefined} title={open ? "Hide its last lines" : "Show its last lines"} onClick={onOpen}>Still running: <code>{shown}</code><Icon name="chevronRight" size={12} /></button> : <code>{shown}</code>}</span>
      {runs ? <time>{runClock(ran)}</time> : <i />}
      <span className="running-end">
        {(runs || ending) && <button type="button" className="link" aria-label={ending ? undefined : `End ${shown}`} disabled={ending} onClick={onEnd}>{ending ? "Ending…" : "End"}</button>}
        <span role="status">{said && act.words}</span>
      </span>
      {act?.state === "failed" && <p role="alert">{act.words}</p>}
      {runs && open && <Lines id={id} of={c.id} last={last} />}
    </li>
  );
}

/** The last lines of a command, asked for as long as they are on the screen. The box keeps its height, so that End stays where it is while lines come. */
export function Lines({ id, of, last }: { id?: string; of: string; last: string[] | null }) {
  const [failed, setFailed] = useState("");
  useEffect(() => { setFailed(""); return watchCommand(of, (e) => setFailed(brand(humanErrorOr(e, "Its last lines could not be read.")))); }, [of]);
  return (
    <div id={id} className="running-lines" role="region" aria-label="Its last lines">
      {failed ? <span role="alert">{failed}</span> : last === null ? null : last.length === 0 ? <span>It has printed nothing yet.</span> : <pre>{last.map(brand).join("\n")}</pre>}
    </div>
  );
}

/** A ring of sixty marks, lit as far as the running minute has come: one new picture a second, nothing turns. */
const Minute = ({ seconds }: { seconds: number }) => (
  <svg viewBox="0 0 20 20" aria-hidden="true">
    <circle cx="10" cy="10" r="8" pathLength="60" strokeDasharray=".5 .5" />
    {seconds > 0 && <circle className="lit" cx="10" cy="10" r="8" pathLength="60" strokeDasharray={`${seconds} 60`} transform="rotate(-90 10 10)" />}
  </svg>
);
