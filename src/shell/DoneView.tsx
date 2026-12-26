import { quiet } from "../failed";
import { useEffect, useState } from "react";
import { brand } from "../brand";
import { type Preview, openProjectFile, previewFile } from "../ipc";
import { Markdown } from "../Markdown";
import { FileUndo } from "../StepView";
import { canKeepWork, keepWork } from "../jobs/offer";
import { type ChangedFile, inWords, type Done } from "./workDone";

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** The first page of the true file, as a sheet of paper. Not to be used, only to be looked at; what cannot be drawn here says its name. */
function Paper({ projectId, path }: { projectId: string; path: string }) {
  const [page, setPage] = useState<Preview | null>(null);
  useEffect(() => { let live = true; previewFile(projectId, path).then((p) => { if (live) setPage(p); }, quiet("the card stands without a small view of the page")); return () => { live = false; }; }, [projectId, path]);
  return (
    <div className="done-paper" aria-hidden="true" inert>
      {page?.kind === "text" ? (/\.(md|markdown)$/i.test(path) ? <Markdown text={brand(page.text.slice(0, 6000))} onLink={() => {}} /> : <pre>{brand(page.text.slice(0, 4000))}</pre>)
        : page?.kind === "image" ? <img src={`data:${page.mime};base64,${page.base64}`} alt="" /> : <h1>{brand(nameOf(path).replace(/\.[^.]+$/, ""))}</h1>}
      <i className="done-sheen" />
    </div>
  );
}

/** The end of a piece of work that left a file: the thing itself, in the light, in the frame beside the chat. The chat is not touched by it; any other tab, a new piece of
 *  work or the button takes it away. */
export function DoneView({ done, change, path, projectId, seconds, onGo, onProblem }: { done: Done; /** The step that made it: it can be taken back from here. */ change?: ChangedFile["steps"][number]; /** The file that was made. */ path: string; projectId: string; seconds: number; onGo: () => void; onProblem: (text: string) => void }) {
  const others = done.made.filter((p) => p !== path).length, based = done.read.length + done.sources.length;
  const time = seconds < 60 ? `${Math.round(seconds)} seconds` : `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`;
  return (
    <div className="done-view" data-testid="done">
      <div className="done-words" role="status">
        <h1>The AI says it is done.</h1>
        <p><span>{brand(nameOf(path))}, made in {time}.</span>{others > 0 && <span>{inWords(others)} more {others === 1 ? "file" : "files"} changed.</span>}{based > 0 && <span>Based on {inWords(based).toLowerCase()} {based === 1 ? "source" : "sources"}.</span>}</p>
        <button type="button" className="big-button" onClick={() => void openProjectFile(projectId, path).catch((e) => onProblem(String(e)))}>Open</button>
        <button type="button" className="big-button quiet" onClick={onGo}>Show the page</button>
        {canKeepWork() && <button type="button" className="big-button quiet" data-added="" onClick={keepWork}>Do this every time</button>}
        {change && <span className="done-undo" data-added=""><FileUndo tool={change} className="big-button quiet" /></span>}
      </div>
      {Array.from({ length: Math.min(others, 4) }, (_, i) => <i key={i} className="done-behind" data-at={i + 1} aria-hidden="true" />)}
      <Paper projectId={projectId} path={path} />
    </div>
  );
}
