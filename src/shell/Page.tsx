import { newLook } from "../newlook/look";
import { tell } from "../failed";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { brand } from "../brand";
import { type Preview, openLink, previewFile } from "../ipc";
import { Badge, State } from "../kit/parts";
import { Markdown } from "../Markdown";
import type { ModuleName, StepTool } from "../steps";
import { Line } from "./Home";
import { type ChangedLine, type Done, inWords, linesOf, readableNow, tableNow } from "./workDone";
import { OpenFileButtons } from "../StepFiles";
import { StepView } from "../StepView";
import type { ChangedFile } from "./workDone";
import { Button, Fold } from "../kit/parts";
import { Icon } from "../icons";
import { Marks } from "../kit/Marks";
import { stands } from "../motion";

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const placeOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : undefined);

const follow = (url: string) => void openLink(url).catch(tell("The page could not be opened."));

/** How much of each page was already seen being written, so that a page looked at again does not write itself again. */
const seen = new Map<string, string>();
const shared = (a: string, b: string) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };

/** Lets a text come as fast as it is written, whole words at a time. Text that is there already, or is not being written now, is there at once. */
function useWriting(path: string, text: string | null, live: boolean): { shown: string; writing: boolean } {
  const [at, setAt] = useState(() => (text === null ? 0 : live && !stands() ? shared(seen.get(path) ?? "", text) : text.length));
  const started = useRef(live);
  useEffect(() => { if (live) started.current = true; }, [live]);
  const goal = useRef(text); goal.current = text;
  const waits = text !== null && at !== text.length;
  // One clock for as long as words are missing. New text only moves its goal: a clock begun again with every piece that comes would never strike.
  useEffect(() => {
    if (!waits) return;
    let now = goal.current === null ? 0 : shared(seen.get(path) ?? "", goal.current);
    const all = () => { const t = goal.current ?? ""; seen.set(path, t); setAt(t.length); };
    if (!started.current || stands()) { all(); return; }
    const id = setInterval(() => {
      const t = goal.current ?? "";
      now = Math.min(now, shared(seen.get(path) ?? "", t));
      now = Math.min(t.length, now + Math.max(5, Math.ceil((t.length - now) / 26)));
      while (now < t.length && !/\s/.test(t[now])) now++;
      seen.set(path, t.slice(0, now)); setAt(now);
    }, 80);
    return () => clearInterval(id);
  }, [path, waits]);
  const shown = text?.slice(0, at) ?? "";
  return { shown, writing: text !== null && (waits || live) && started.current };
}

/** The text the AI wrote last, as a page to read. While it is being written it is the words that have come so far; after every step it is read from the folder
 *  again, so it is what the file really holds. */
export function WrittenPage({ projectId, path, version, now, live, children }: { projectId: string; path: string; version: number; /** The words of a call that is still being written. */ now: string | null; /** The AI is at work. */ live: boolean; /** What stands there while it cannot be read. */ children: React.ReactNode }) {
  const [found, setFound] = useState<{ path: string; page: Preview | null } | null>(null);
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    let on = true;
    previewFile(projectId, path).then((page) => { if (on) setFound({ path, page }); }, () => { if (on) setFound({ path, page: null }); });
    return () => { on = false; };
  }, [projectId, path, version]);
  const page = found?.path === path ? found.page : null;
  const text = now ?? (page?.kind === "text" ? page.text : null);
  const { shown, writing } = useWriting(path, text, live);
  // Goes along with the writing as long as its end is in view.
  useLayoutEffect(() => {
    const view = box.current?.closest(".stage-body");
    if (writing && live && view && view.scrollHeight - view.scrollTop - view.clientHeight < 240) view.scrollTop = view.scrollHeight;
  }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  // The box that scrolls stands above this page; it is known once the page is drawn.
  const view = useRef<HTMLElement | null>(null), [drawn, setDrawn] = useState(false), long = text !== null && !writing;
  const [cannot, setCannot] = useState<string | null>(null);
  useEffect(() => { view.current = box.current?.closest<HTMLElement>(".stage-body") ?? null; setDrawn(long && !!view.current); }, [long, path]);
  if (text === null) return found?.path === path ? children : <p className="notice late" role="status">Reading the page…</p>;
  return (
    <article ref={box} className="doc" data-testid="page" data-live={(writing && live) || undefined}>
      {newLook() && <header className="page-head"><h1>{brand(nameOf(path))}</h1><OpenFileButtons className="row" projectId={projectId} path={path} onProblem={setCannot} />{cannot && <p role="alert">{cannot}</p>}</header>}
      {/\.(txt)$/i.test(path) ? <pre className="doc-plain">{brand(shown)}</pre> : <Markdown text={brand(writing ? tableNow(readableNow(shown)) : shown)} onLink={follow} writing={writing && live} />}
      {drawn && <Marks key={path} view={view} what=".doc .md > :is(h1, h2)" label="Chapters" least={3} />}
      {page?.kind === "text" && page.truncated && !writing && <p>The file goes on. Open it to read all of it.</p>}
    </article>
  );
}

/** What will change in a file, large enough to be read before a yes. */
function Lines({ lines }: { lines: ChangedLine[] }) {
  const most = 60, big = lines.length <= 6;
  return <div className="lines" data-big={big || undefined} tabIndex={big ? undefined : 0} role="group" aria-label="What changes">{lines.slice(0, most).map((l, i) => <div key={i} data-kind={l.kind}><span className="lines-sign" aria-hidden="true">{l.kind === "added" ? "+" : l.kind === "removed" ? "−" : ""}</span><code>{l.kind && <span className="sr-only">{l.kind === "added" ? "New: " : "Goes: "}</span>}{brand(l.text) || " "}</code></div>)}{lines.length > most && <p>{lines.length - most} more lines</p>}</div>;
}

/** What an answer was based on, as far as the steps themselves say it. */
export function Sources({ read, sources, onFile }: Pick<Done, "read" | "sources"> & { onFile: (path: string) => void }) {
  return <>
    {read.map((path) => <Line key={path} icon="file" title={brand(nameOf(path))} note={placeOf(path) && brand(placeOf(path)!)} more={brand(path)} onClick={() => onFile(path)} />)}
    {sources.map((s) => <Line key={`${s.name}${s.asOf}`} icon="globe" title={s.name} note={s.asOf} more={s.url ?? s.name} disabled={!s.url} onClick={() => { if (s.url) void openLink(s.url).catch(tell("The page could not be opened.")); }} />)}
  </>;
}

/** What came out of the last request when there is no page to read: the files, and what the answer was based on. The words of the answer stay in the chat. */
export function Result({ done, projectId, onFile, onChanges }: { done: Done; projectId: string | null; onFile: (path: string) => void; onChanges: () => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  const file = (path: string) => (
    <div key={path} className="stage-file">
      <Line icon="file" title={brand(nameOf(path))} note={placeOf(path) && brand(placeOf(path)!)} more={brand(path)} onClick={() => onFile(path)} />
      {projectId && <OpenFileButtons className="row" projectId={projectId} path={path} onProblem={setProblem} />}
    </div>
  );
  return (
    <div className="doc" data-testid="result">
      <h1 className="stage-asked" title={done.asked}>{done.asked}</h1>
      <p data-dot="done"><Badge kind={done.stopped ? "warning" : "success"}>{done.stopped ? "Stopped before the end" : "Done"}</Badge></p>
      <section aria-label="Files made"><h2>Files made</h2>
        {done.made.map(file)}
        {done.made.length === 0 ? <p>No file was made or changed. The answer is in the chat.</p> : <Button quiet onClick={onChanges}>See what changed</Button>}
        {problem && <p role="alert">{problem}</p>}
      </section>
      {done.named.length > 0 && <section aria-label="Files in the results"><h2>Files the results speak of</h2>{done.named.map(file)}</section>}
      {done.read.length + done.sources.length > 0 && <section aria-label="Based on"><h2>Based on</h2><Sources read={done.read} sources={done.sources} onFile={onFile} /></section>}
    </div>
  );
}

/** What one step did to a file: its lines, or the step as the chat shows it when the lines cannot be read out of it. */
export function StepChange({ tool, modules, projectId }: { tool: StepTool; modules: ModuleName[]; projectId: string | null }) {
  const lines = linesOf(tool);
  return lines ? <Lines lines={lines} /> : <StepView tool={tool} modules={modules} undoable={false} projectId={projectId} />;
}

/** Every file the AI wrote in this chat with its changes as the chat shows them, and first the one that waits for a yes. */
export function Changes({ waiting, files, also, projectId, modules, onHistory, onGit }: { waiting: ChangedFile | null; files: ChangedFile[]; /** Changed by a command, so there is no step that shows how. */ also: string[]; projectId: string | null; modules: ModuleName[]; onHistory: () => void; onGit: () => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <div className="doc" data-testid="changes">
      {waiting && (() => {
        const lines = linesOf(waiting.steps[0]), added = lines?.filter((l) => l.kind === "added").length ?? 0, gone = lines?.filter((l) => l.kind === "removed").length ?? 0, n = Math.max(added, gone);
        return <><h1>{lines ? <>{inWords(n)} {gone ? "" : "new "}{n === 1 ? "line" : "lines"},<br />waiting for you</> : <>A file,<br />waiting for you</>}</h1><p>{brand(nameOf(waiting.path))}. Nothing has been changed yet.</p>{lines && <Lines lines={lines} />}</>;
      })()}
      {!waiting && files.length + also.length === 0 && newLook() && <h1>Changes</h1>}
      {!waiting && files.length + also.length === 0 && (newLook() ? <p className="files-none" role="status"><Icon name="file" size={28} /><b>Nothing was changed yet</b><span>Every file the AI writes in this chat is listed here with what it changed.</span></p> : <State kind="empty" title="Nothing was changed yet" says="Every file the AI writes in this chat is listed here with what it changed." />)}
      {files.length + also.length > 0 && (waiting ? <h2>Changed before</h2> : <h1>Changes</h1>)}
      {files.map((f, i) => (
        <Fold key={f.path} start={i === 0 && !waiting} title={<span className="stage-path-line" title={brand(f.path)}><Icon name="file" size={16} /><span className="ellipsis">{brand(f.path)}</span></span>} note={f.steps.length > 1 ? `${f.steps.length} times` : undefined}>
          {f.steps.map((s, n) => <StepChange key={s.callId ?? n} tool={s} modules={modules} projectId={projectId} />)}
        </Fold>
      ))}
      {also.length > 0 && projectId && <section aria-label="Changed by a command"><h2>Changed by a command</h2>{also.map((p) => <div key={p} className="stage-file"><span className="ellipsis" title={brand(p)}>{brand(p)}</span><OpenFileButtons className="row" projectId={projectId} path={p} onProblem={setProblem} /></div>)}</section>}
      {problem && <p role="alert">{problem}</p>}
      <p className="stage-foot"><Button quiet={!newLook()} dense icon="clock" onClick={onHistory}>Go back to an earlier state</Button><Button quiet={!newLook()} dense onClick={onGit}>Git</Button></p>
    </div>
  );
}
