import { BrowserComing } from "./BrowserComing";
import { brand } from "./brand";
import { usesBrowser } from "./chat/webSteps";
import { quiet, tell } from "./failed";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { canUndoChange, canUndoFileChange, openLink, undoFileChange, undoLastChange } from "./ipc";
import { safeUrl } from "./safeLink";
import { headlineOf, stepName, suiteOf, viewProps, waitsFor, type ModuleName, type StepTool } from "./steps";
import { OpenFileButtons, PictureBox, ResultFileCard, StepPicture, useResultFiles } from "./StepFiles";
import { undoWords, mayUndoFile, pictureRefs, resultFileRefs, writtenFile } from "./stepFilesLogic";
import { RUNS_LONG_MS, stepOpen, useExpandAll } from "./expandAll";
import { PlainStep, plainLine } from "./toolViews";
import { ToolView } from "./vendor/omp-tool-view/collab-web/src/tool-render/ToolView";
import { StepLight } from "./chat/StepLight";
import { cameBack } from "./chat/webSteps";
import "./stepView.css";

type Undo = { at: "none" | "can" | "done" | "gone" } | { at: "ask" | "said"; text: string };

/** One undo for the step's change, whichever kind it was: a Suite's (while no other chat has changed it since) or a file write. */
function useUndo(tool: StepTool, of: string | null): [Undo, (sure: boolean) => void, () => void] {
  const suite = tool.callId ? of : null;
  const [undo, setUndo] = useState<Undo>({ at: "none" });
  const file = tool.callId && mayUndoFile(tool) ? tool.callId : null;
  useEffect(() => {
    if (tool.state !== "done" || (!suite && !file)) return;
    let live = true;
    void (suite ? canUndoChange(suite, tool.callId!) : canUndoFileChange(file!)).then((ok) => { if (live && ok) setUndo((u) => (u.at === "none" ? { at: "can" } : u)); }).catch(quiet("without an answer no Undo is offered"));
    return () => { live = false; };
  }, [suite, file, tool.state, tool.callId]);
  const run = (sure: boolean) => void (suite ? undoLastChange(suite, tool.callId!, sure) : undoFileChange(file!, sure)).then(
    (came) => {
      const words = undoWords(came, !!suite);
      setUndo(came.state === "changedSince" ? { at: "ask", text: words! } : came.state === "nothing" ? { at: "gone" } : words ? { at: "said", text: words } : { at: "done" });
    },
    (reason) => setUndo({ at: "said", text: String(reason) }),
  );
  return [undo, run, () => setUndo({ at: "can" })];
}

/** The button, or what became of it. */
function UndoNow({ undo, run, className = "link" }: { undo: Undo; run: (sure: boolean) => void; className?: string }) {
  return <>
    {undo.at === "can" && <button type="button" className={className} onClick={() => run(false)}>Undo</button>}
    {undo.at === "done" && <span className="fine" role="status">Undone</span>}
    {undo.at === "gone" && <span className="fine" role="status">Can't undo any more</span>}
  </>;
}
/** What the host asks or says before it puts anything back. */
function UndoSays({ undo, run, keep }: { undo: Undo; run: (sure: boolean) => void; keep: () => void }) {
  return <>
    {undo.at === "ask" && (
      <p className="stepproblem" role="alert" data-testid="undo-ask">{undo.text} <button type="button" onClick={() => run(true)}>Undo anyway</button> <button type="button" onClick={keep}>Keep it as it is</button></p>
    )}
    {undo.at === "said" && <p className="stepproblem fine" role="status">{undo.text}</p>}
  </>;
}
/** The same Undo beside the finished file. */
export function FileUndo({ tool, className }: { tool: StepTool; className?: string }) {
  const [undo, run, keep] = useUndo(tool, null);
  return <><UndoNow undo={undo} run={run} className={className} /><UndoSays undo={undo} run={run} keep={keep} /></>;
}

/** Whether the step is open, kept here and handed to the engine's view, which holds its own switch: when the two differ its header is pressed for it, so
 *  nothing is drawn anew (the keyboard stays on the step, a list stays unfolded). A press by the person is theirs to keep. */
function useStepOpen(name: string, state: StepTool["state"], onOpened?: () => void) {
  const all = useExpandAll();
  const [asked, setAsked] = useState<{ open: boolean | null; turn: number }>({ open: all.open ? true : null, turn: all.turn });
  const now = asked.turn === all.turn ? asked.open : all.open;
  const [runsLong, setRunsLong] = useState(false);
  const running = state === "running";
  useEffect(() => {
    if (!running) return;
    const t = setTimeout(() => setRunsLong(true), RUNS_LONG_MS);
    return () => clearTimeout(t);
  }, [running]);
  const open = stepOpen({ name, state }, now, runsLong);
  // Opened by the clock, not by news from the host: the chat has to be told that it grew.
  useEffect(() => { if (!runsLong) return; const f = requestAnimationFrame(() => onOpened?.()); return () => cancelAnimationFrame(f); }, [runsLong, onOpened]);
  const box = useRef<HTMLDivElement>(null);
  const ours = useRef(false);
  const head = () => box.current?.querySelector<HTMLButtonElement>(":scope > .tv-card > button.tv-head") ?? null;
  useLayoutEffect(() => {
    const button = head();
    if (!button || (button.getAttribute("aria-expanded") === "true") === open) return;
    ours.current = true;
    button.click();
    ours.current = false;
  });
  /** Heard on the way up, together with the header's own switch: heard on the way down the two are drawn one after the other, and a real press (not one made by a script) opened the step
   *  and shut it again. */
  const pressed = (target: Element) => {
    if (ours.current) return;
    const button = target.closest("button.tv-head");
    if (button && button === head()) setAsked({ open: button.getAttribute("aria-expanded") !== "true", turn: all.turn });
  };
  return { open, box, pressed };
}

/** A link in a tool's result is text from outside, as a link in the model's answer is: the window never follows it by itself, and only a plain web or mail
 *  address is opened, by the host. True when the press was on a link. */
export function pressLink(e: Pick<MouseEvent, "target" | "preventDefault" | "stopPropagation">, open: (url: string) => void): boolean {
  const link = (e.target as Element).closest("a[href]");
  if (!link) return false;
  e.preventDefault();
  e.stopPropagation();
  const url = safeUrl(link.getAttribute("href"));
  if (url) open(url);
  return true;
}
const follow = (e: MouseEvent) => pressLink(e, (url) => void openLink(url).catch(tell("The page could not be opened.")));

/** One step: the engine's own view of the tool, and under it what this app adds: a Suite's headline
 *  figures, Undo, Open and Show in folder, pictures and files the step made. This is the only place that draws the engine's views, and all it hands
 *  them has been through the brand wording (`viewProps`). */
export const StepView = memo(function StepView({ tool, modules, undoable, newest = false, projectId, onOpened }: { tool: StepTool; modules: ModuleName[]; undoable: boolean; /** The chat's newest change: what can be done with it shows without pointing at it. */ newest?: boolean; projectId?: string | null; /** The step opened by itself while running. */ onOpened?: () => void }) {
  const suite = suiteOf(tool.name, modules);
  const [undo, runUndo, keepIt] = useUndo(tool, undoable ? suite : null);
  // A search that was refused and a page that did not open are no green step, whatever the engine calls them.
  const lost = tool.state === "done" && !cameBack(tool), state = lost ? "failed" : tool.state;
  const view = useMemo(() => { const v = viewProps(tool); return lost && v.result ? { ...v, result: { ...v.result, isError: true } } : v; }, [tool, lost]);
  const name = stepName(tool, modules);
  const headline = useMemo(() => (tool.state === "done" ? headlineOf(tool, modules) : null), [tool, modules]);
  const written = projectId ? writtenFile(tool) : null;
  const named = projectId ? pictureRefs(tool) : [];
  const made = useResultFiles(projectId, projectId ? resultFileRefs(tool) : []);
  const shortened = !!(tool.view?.argsCut?.length || tool.view?.resultCut?.length);
  const [problem, setProblem] = useState<string | null>(null);
  const running = tool.state === "running", waits = brand(waitsFor(tool) ?? "");
  const { open, box, pressed } = useStepOpen(tool.name, state, onOpened);
  const line = view.known ? plainLine(tool.name, tool.lost ? "running" : tool.state, view.args, view.result) : null;
  return (
    <div ref={box} className="stepview" onClickCapture={follow} onClick={(e) => pressed(e.target as Element)} onAuxClickCapture={follow} data-testid="step" data-dot={running ? "step" : undefined} data-cut={tool.view?.argsCut?.length ? true : undefined} data-state={state} data-undone={undo.at === "done" || undefined} data-newest={newest || undefined}>
      {running && <StepLight since={tool.startedAt} output={view.partial} />}
      {line !== null ? <PlainStep defaultOpen={open} name={name} line={line} args={view.args} result={view.result} state={tool.state} partial={view.partial} intent={view.intent} />
        : view.known ? <ToolView defaultOpen={open} name={name} args={view.args} result={view.result} running={running} partial={view.partial} intent={view.intent} />
        : <NameOnly name={name} state={tool.state} partial={view.partial} />}
      {tool.lost && <p className="stepproblem fine" role="status">Its result did not arrive.</p>}
      {headline && <table className="steptable"><tbody>{headline.map(([k, v]) => <tr key={k}><th scope="row">{k}</th><td>{v}</td></tr>)}</tbody></table>}
      {(undo.at !== "none" || written) && (
        <div className="stepextras">
          <UndoNow undo={undo} run={runUndo} />
          {written && projectId && undo.at !== "done" && <OpenFileButtons projectId={projectId} path={written} onProblem={setProblem} />}
        </div>
      )}
      <UndoSays undo={undo} run={runUndo} keep={keepIt} />
      {waits && <p className="stepproblem fine" data-added="">{waits}</p>}
      {running && usesBrowser(tool) && <BrowserComing />}
      {lost && tool.name === "read" && <p className="stepproblem" data-added="">This page did not open.</p>}
      {open && shortened && <p className="stepproblem fine">Long text in this step is shortened here.</p>}
      {problem && <p className="stepproblem fine" role="alert">{problem}</p>}
      {(tool.images ?? []).map((im, i) => <PictureBox key={i} state={{ kind: "ready", src: `data:${im.mimeType};base64,${im.data}` }} alt="Picture from this step" />)}
      {projectId && named.map((path) => <StepPicture key={path} projectId={projectId} path={path} />)}
      {projectId && made.map((f) => <ResultFileCard key={f.path} projectId={projectId} file={f} />)}
    </div>
  );
});

/** A step whose arguments are not here: the model is still writing the call (its text so far shows under the name), or the chat was saved without them. */
function NameOnly({ name, state, partial }: { name: string; state: StepTool["state"]; partial?: string }) {
  return (
    <div className={`tv-card${state === "failed" ? " tv-card--error" : ""}`}>
      <div className="tv-head">
        {state === "running" ? <span className="tv-spin" aria-label="running" /> : <span className={`tv-status tv-status--${state === "failed" ? "err" : "ok"}`} aria-hidden="true" />}
        <span className="tv-name">{name}</span>
      </div>
      {partial && <pre className="tv-partial">{partial.length > 2048 ? `…${partial.slice(-2048)}` : partial}</pre>}
    </div>
  );
}
