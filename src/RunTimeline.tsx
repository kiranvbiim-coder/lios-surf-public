import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent } from "react";
import { brand } from "./brand";
import type { Turn } from "./chatState";
import { instead } from "./failed";
import { CHANGE_WORD, type FileChange, type HistoryData, type HistoryStep, confirmText, doneText, goBackTo, loadHistory } from "./historyLogic";
import { Icon } from "./icons";
import { AskFirst } from "./kit/AskFirst";
import { Fold, Notice } from "./kit/parts";
import { StepChange } from "./shell/Page";
import { inFolder, linesOf } from "./shell/workDone";
import { isAddress, writtenFile } from "./stepFilesLogic";
import { type ModuleName, type StepTool, argsOf, stepName, suiteOf } from "./steps";
import { plainLine } from "./toolViews";
import { runUx } from "./uxText";
import "./runTimeline.css";

/** What one step did to one file. `written`: whether the file was there before, the step does not say. */
export interface RunFile { path: string; /** Where it was before it was moved. */ from?: string; change: FileChange["change"] | "written"; /** Lines that came and went; null where the step does not hold them whole. */ lines: { plus: number; minus: number } | null; /** The whole file was written, so its lines are not "new" ones. */ whole: boolean; /** The step, cut down to this file. */ tool: StepTool }
export interface RunStep { id: number; words: string; /** What was looked at or run, in its own letters. */ about?: string; files: RunFile[] }

type Bag = Record<string, unknown>;
const bag = (v: unknown): Bag | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Bag) : null), str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const cutAt = (list: string[] | undefined, at: string) => !!list?.some((p) => p.startsWith(at));

/** The files a step changed, as the engine's own answer names them (one edit may hold several files), else as the call did. */
function filesOf(tool: StepTool, folder: string | null, there: Set<string>): RunFile[] {
  if (tool.name !== "write" && tool.name !== "edit") return [];
  const view = tool.view, details = bag(view?.result?.details), each = (Array.isArray(details?.perFileResults) ? details.perFileResults : []).map(bag).filter((f): f is Bag => !!f && !!str(f.path));
  const one = (path: string, said: Bag | null, own: StepTool, cut: boolean): RunFile[] => {
    if (isAddress(path)) return [];
    const from = str(said?.move) ? inFolder(path, folder) : undefined, now = inFolder(str(said?.move) ?? path, folder), whole = tool.name === "write", removed = said?.op === "delete";
    const change = removed ? "removed" : said?.op === "create" ? "added" : whole && !there.has(now) ? "written" : "changed", found = cut ? null : linesOf(own);
    if (removed) there.delete(now); else there.add(now);
    return [{ path: now, from, change, whole, tool: own, lines: found && { plus: found.filter((l) => l.kind === "added").length, minus: found.filter((l) => l.kind === "removed").length } }];
  };
  if (each.length) return each.flatMap((f, i) => (f.isError === true ? [] : one(str(f.path)!, f, { ...tool, view: { ...view, args: {}, result: { ...view!.result!, details: f } } }, cutAt(view?.resultCut, `/details/perFileResults/${i}/`))));
  const path = tool.lost ? null : writtenFile(tool);
  return path ? one(path, details, tool, str(details?.diff) ? cutAt(view?.resultCut, "/details/diff") : !!view?.argsCut?.length) : [];
}

/** What was done, and what could not be. */
const DID: Record<string, [string, string]> = {
  read: ["Read", "read"], grep: ["Searched in the files", "search in the files"], glob: ["Looked for files", "look for files"], bash: ["Ran a command", "run a command"], python: ["Worked something out", "work something out"], eval: ["Worked something out", "work something out"],
  web_search: ["Searched the web", "search the web"], browser: ["Used a web page", "use a web page"], task: ["Gave work to a helper", "give work to a helper"], wait: ["Waited for work that was running", "wait for work that was running"], todo: ["Kept its list of tasks", "keep its list of tasks"], ask: ["Asked you", "ask you"], write: ["Wrote a file", "write a file"], edit: ["Changed a file", "change a file"],
};
function wordsOf(tool: StepTool, files: number, modules: ModuleName[]): Pick<RunStep, "words" | "about"> {
  const args = argsOf(tool), failed = tool.state === "failed", known = DID[tool.name], path = str(args.path);
  const line = plainLine(tool.name, tool.state, args, tool.view?.result);
  if (line !== null || !known || suiteOf(tool.name, modules)) return { words: line ?? (tool.name.startsWith("mcp__") || known ? stepName(tool, modules) : failed ? `Could not use ${stepName(tool, modules)}` : `Used ${stepName(tool, modules)}`) };
  const what = tool.name === "read" ? (path && isAddress(path) ? " a page" : " a file") : "";
  const words = tool.lost ? `${known[0]}${what}, but its result did not arrive` : failed && !files ? `Could not ${known[1]}${what}` : tool.name === "edit" && files > 1 ? `Changed ${files} files` : `${known[0]}${what}`;
  const about = tool.name === "read" ? path : tool.name === "bash" ? str(args.command)?.split("\n")[0] : tool.name === "web_search" ? str(args.query) : tool.name === "grep" || tool.name === "glob" ? str(args.pattern) : !files ? path : null;
  return { words, about: about ?? undefined };
}

/** The steps of one run in their order, each in plain words with the files it changed. Empty for a run in which no step changed a file. */
export function timeline(turns: Turn[], folder: string | null, modules: ModuleName[] = []): RunStep[] {
  const there = new Set<string>(), steps: RunStep[] = [];
  for (const { id, tool } of turns) {
    if (!tool || tool.state === "running") continue;
    const files = filesOf(tool, folder, there), path = str(argsOf(tool).path), { words, about } = wordsOf(tool, files.length, modules);
    // What was read was there before.
    if (tool.name === "read" && tool.state === "done" && path && !isAddress(path)) there.add(inFolder(path.replace(/:[\d,\-+]+$/, ""), folder));
    steps.push({ id, words, about: about && inFolder(about, folder), files });
  }
  return steps.some((s) => s.files.length) ? steps : [];
}

const asks = (t: Turn) => t.role === "user" && !t.queued;
const mayChange = ({ tool }: Turn) => !!tool && (tool.name === "write" || tool.name === "edit") && tool.state !== "running";
/** The runs that are over and may have changed a file: the lines of each, by the place of its last one. A run is what followed one message of the person; while the AI works, the newest is not
 *  over, nor is the one before it when the person's word came in the middle of it. */
export function finishedRuns(turns: Turn[], working: boolean): Map<number, Turn[]> {
  const starts = turns.flatMap((t, i) => (asks(t) ? [i] : [])), out = new Map<number, Turn[]>();
  let end = turns.findIndex((t) => t.queued); if (end < 0) end = turns.length;
  let open = working;
  for (const start of [...starts].reverse()) {
    const run = turns.slice(start, end), last = run.at(-1);
    if (open) open = turns[start - 1]?.role === "tool" || turns[start - 1]?.role === "thinking";
    else if (last && run.some(mayChange)) out.set(end - 1, run);
    end = start;
  }
  return out;
}

// ---- The save point of a run. The saved steps of a folder carry no number of a chat, so which one belongs to a run is known only by having been there: the last step saved before the run
// began, and the next one, saved after its last change, with its words and with its files. What was seen is kept, so that the chat opened again still knows it.

/** `at`: the step a run left. `before`: the one it began from. */
export interface SavePoint { at: string; before: string }
export interface SeenRun { /** When the AI began. */ start: number; /** When its last change was there. */ changed: number; asked: string; /** Inside the folder. */ files: string[] }

/** Whether a step's name is made of these words, as the host makes it (history.rs `label_from`). Words with a secret in them are named otherwise there, and then no step is found. */
export function namedAfter(label: string, asked: string): boolean {
  const words = (asked.split("\n").map((l) => l.trim()).find(Boolean) ?? "").split(/\s+/).join(" ");
  return words !== "" && (label.endsWith("…") && words !== label ? words.startsWith(label.slice(0, -1)) : words === label);
}
/** The save point of a run that was seen from its beginning to its end; null when it is not certain. */
export function savePoint(steps: HistoryStep[], run: SeenRun): SavePoint | null {
  const i = steps.findIndex((s) => s.time * 1000 <= run.start) - 1, at = steps[i], before = steps[i + 1];
  if (!at || !before || at.kind !== "assistant" || at.time * 1000 + 1000 <= run.changed || !run.files.length || !namedAfter(at.label, run.asked)) return null;
  // Another chat's step of the very second in which this run began may lie on either side of it.
  if (before.kind === "assistant" && before.time * 1000 + 1000 > run.start) return null;
  return run.files.every((f) => at.files.some((x) => x.path === f)) ? { at: at.id, before: before.id } : null;
}

const KEPT = "lios.run-points", MOST = 200;
let points: Record<string, SavePoint> = {};
try { points = JSON.parse(localStorage.getItem(KEPT) ?? "{}") as typeof points; } catch { /* no window, or not to be read: nothing is known then */ }
let shared: { folder: string | null; working: boolean; points: typeof points } = { folder: null, working: false, points };
const readers = new Set<() => void>(), tellAll = (next: Partial<typeof shared>) => { shared = { ...shared, ...next }; readers.forEach((f) => f()); };
const useShared = () => useSyncExternalStore((f) => { readers.add(f); return () => void readers.delete(f); }, () => shared, () => shared);

const inside = (path: string) => !/^([/~]|\.\.\/|[A-Za-z]:)/.test(path);
const filesIn = (steps: RunStep[]) => [...new Set(steps.flatMap((s) => s.files.flatMap((f) => [f.path, ...(f.from ? [f.from] : [])])))].filter(inside);
/** A run by its chat, its place in it and its steps that changed something. */
const nameOf = (chat: string, place: number, run: Turn[]) => `${chat}|${place}|${run.filter(mayChange).map((t) => t.tool!.callId).join()}`;

/** Told by the window what goes on in the chat in front: which folder it is in, whether the AI works, and so which save point a run left. */
export function useRuns({ projectId, folder, sessionId, turns, working, runSince, turnStart }: { projectId: string | null; folder: string | null; sessionId: string | null; turns: Turn[]; working: boolean; runSince: number | null; turnStart: number }): void {
  const met = useRef<{ chat: string | null; since: number | null }>({ chat: sessionId, since: runSince }), seen = useRef<{ since: number; start: number; asked: number; changes: number; changed: number } | null>(null);
  useEffect(() => tellAll({ folder, working }), [folder, working]);
  useEffect(() => {
    // Of a run that was under way when its chat came to the front the beginning was not seen.
    if (met.current.chat !== sessionId) { met.current = { chat: sessionId, since: runSince }; seen.current = null; }
    const at = turns.findLastIndex(asks), run = turns.slice(at), changes = run.filter(mayChange).length;
    if (working) {
      if (runSince !== null && runSince !== met.current.since && turnStart >= runSince && at >= 0) {
        met.current.since = runSince;
        // Tried again, it goes on after steps of an earlier run: "before this" would be before only a part of it.
        seen.current = run.every((t) => !t.tool || (t.tool.startedAt ?? 0) >= turnStart) ? { since: runSince, start: turnStart, asked: turns[at].id, changes: 0, changed: 0 } : null;
      }
      if (seen.current && seen.current.changes !== changes) { seen.current.changes = changes; seen.current.changed = Date.now(); }
      return;
    }
    const was = seen.current; seen.current = null;
    if (!was || !projectId || !sessionId || !changes || turns[at]?.id !== was.asked) return;
    const files = filesIn(timeline(run, folder)), key = nameOf(sessionId, turns.slice(0, at).filter(asks).length, run);
    const look = (wait: number[]) => setTimeout(() => void loadHistory(projectId).then((data) => {
      const found = savePoint(data.steps, { start: was.start, changed: was.changed, asked: turns[at].text, files });
      if (!found) { if (wait.length > 1) look(wait.slice(1)); return; }
      const kept = Object.fromEntries([...Object.entries(shared.points).filter(([k]) => k !== key), [key, found] as const].slice(-MOST));
      localStorage.setItem(KEPT, JSON.stringify(kept)); tellAll({ points: kept });
    }, instead(() => {}, null, "no way back is offered under the run")), wait[0]);
    look([300, 1500, 5000, 15000]); // the host saves the step beside the chat, and in a large folder that takes its time
  }, [projectId, folder, sessionId, turns, working, runSince, turnStart]);
}

const LINES = (f: RunFile) => (!f.lines ? "" : f.whole ? `, ${f.lines.plus} ${f.lines.plus === 1 ? "line" : "lines"}` : [f.lines.plus && ` +${f.lines.plus}`, f.lines.minus && ` −${f.lines.minus}`].filter(Boolean).join(""));
const said = (f: RunFile, change: RunFile["change"]) => `${f.from ? runUx.moved : change === "written" ? runUx.written : CHANGE_WORD[change]}${change === "removed" ? "" : LINES(f)}`;
const PathLine = ({ path }: { path: string }) => <span className="stage-path-line" title={brand(path)}><Icon name="file" size={16} /><span className="ellipsis">{brand(path)}</span></span>;

/** What was opened at the end of the chat grows down behind the message box: while it grows the chat goes up with it, so far that its own line stays in sight. */
function bringUp(what: Element) {
  const box = what.closest(".scroll"), dock = box?.parentElement?.querySelector(":scope > .dock"), until = performance.now() + 700;
  if (!box) return;
  // Whoever scrolls meanwhile goes where they want.
  let theirs = false;
  for (const act of ["wheel", "touchmove", "pointerdown", "keydown"]) box.addEventListener(act, () => { theirs = true; }, { passive: true, signal: AbortSignal.timeout(700) });
  const more = () => {
    if (theirs || !what.isConnected) return;
    const seen = box.getBoundingClientRect(), is = what.getBoundingClientRect(), by = Math.min(is.bottom + 12 - Math.min(seen.bottom, dock?.getBoundingClientRect().top ?? Infinity), is.top - seen.top - 12);
    if (by > 0) box.scrollBy({ top: by, behavior: "instant" });
    if (performance.now() < until) requestAnimationFrame(more);
  };
  requestAnimationFrame(more);
}
const opened = (e: MouseEvent) => { const head = (e.target as Element).closest(".k-fold-head"); if (head?.getAttribute("aria-expanded") === "false") bringUp(head.parentElement!); else if (!head) { const asks = (e.currentTarget as Element).querySelector(".k-actions"); if (asks) bringUp(asks); } }; // the question is higher than its button

/** Under a run that is over: one line, and under it, once pressed, what it changed. `run`: its lines in the chat, the person's message first; `place`: how many messages of the person came before it. */
export function RunTimeline({ run, place, modules, projectId, sessionId }: { run: Turn[]; place: number; modules: ModuleName[]; projectId: string | null; sessionId: string | null }) {
  const { folder, working, points } = useShared(), [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null);
  const steps = useMemo(() => timeline(run, folder, modules), [run, folder, modules]);
  if (!steps.length) return null;
  // A browser gives the keyboard to no button that the mouse presses: closed, the line has it, wherever in the list it was.
  const toggle = () => { if (open) box.current?.querySelector<HTMLElement>(".k-fold-head")?.focus({ preventScroll: true }); setOpen(!open); };
  return (
    <div ref={box} className="run-timeline" data-added="" data-testid="run-timeline" onClickCapture={opened}>
      <Fold title={runUx.line} open={open} onToggle={toggle}>
        <RunSteps steps={steps} modules={modules} projectId={projectId} working={working} point={sessionId ? points[nameOf(sessionId, place, run)] : undefined} />
      </Fold>
    </div>
  );
}

function RunSteps({ steps, modules, projectId, working, point }: { steps: RunStep[]; modules: ModuleName[]; projectId: string | null; working: boolean; point?: SavePoint }) {
  const [saved, setSaved] = useState<HistoryData | null>(null), [busy, setBusy] = useState(false), [done, setDone] = useState<string | null>(null), [problem, setProblem] = useState<string | null>(null);
  useEffect(() => { if (projectId && point) void loadHistory(projectId).then(setSaved, instead(setSaved, null, "no way back is offered under the run")); }, [projectId, point]);
  const at = point && saved ? saved.steps.findIndex((s) => s.id === point.at) : -1, own = saved?.steps[at], before = own && saved!.steps[at + 1]?.id === point!.before ? saved!.steps[at + 1] : null;
  const shown = filesIn(steps), also = before ? own!.files.filter((f) => !shown.includes(f.path)) : [], met = new Set<string>();
  const back = () => {
    if (!projectId || !before) return;
    setBusy(true); setProblem(null);
    void goBackTo(projectId, before.id).then((data) => { setSaved(data); setDone(doneText(before, new Date())); }, (e) => setProblem(String(e))).finally(() => setBusy(false));
  };
  return <>
    <ol className="run-steps">
      {steps.map((s) => (
        <li key={s.id}>
          <p>{brand(s.words)}{s.about && <code title={brand(s.about)}>{brand(s.about)}</code>}</p>
          {s.files.map((f, i) => {
            // The save point knows whether a file was there before the run; of its first change only.
            const first = !met.has(f.path), known = first && f.change === "written" && before ? own!.files.find((x) => x.path === f.path)?.change : undefined; met.add(f.path);
            const change = known && known !== "removed" ? known : f.change;
            return <Fold key={`${f.path} ${i}`} title={<PathLine path={f.path} />} note={said(f, change)}>
              {f.from && <p className="k-says">{runUx.before(brand(f.from))}</p>}
              {change === "removed" && !linesOf(f.tool)?.length ? <p className="k-says">{runUx.gone}</p> : <StepChange tool={f.tool} modules={modules} projectId={projectId} />}
            </Fold>;
          })}
        </li>
      ))}
    </ol>
    {also.length > 0 && <section className="run-also" aria-label={runUx.also}><p>{runUx.also}</p><ul>{also.map((f) => <li key={f.path}><PathLine path={f.path} /><small>{CHANGE_WORD[f.change]}</small></li>)}</ul>{own!.moreFiles > 0 && <p>{runUx.more(own!.moreFiles)}</p>}</section>}
    {done && <Notice>{done}</Notice>}
    {problem && <Notice kind="error">{brand(problem)}</Notice>}
    {busy ? <p className="k-says" role="status">Putting your files back…</p> : before && !done && !working && <div className="k-actions"><AskFirst quiet label={runUx.back} question={`${at > 0 ? `${runUx.later} ` : ""}${confirmText(before, new Date())}`} yes="Go back" no="Cancel" onYes={back} /></div>}
  </>;
}
