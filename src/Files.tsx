import { orElse } from "./failed";
import { useCallback, useEffect, useMemo, useState } from "react";
import { type FileEntry, type Preview, documentPage, listFiles, previewFile } from "./ipc";
import { brand } from "./brand";
import { Icon } from "./icons";
import { Button, State, Tabs } from "./kit/parts";
import "./pages.css";
import { type Page, firstPage } from "./firstPage";
import { type Sheet, Sheets } from "./scene/Sheets";
import { OpenFileButtons, ProjectVideo, VIDEO_EXTENSION } from "./StepFiles";
import { FullScreen } from "./media/FullScreen";
import { openOffice } from "./office/open";
import { newLook } from "./newlook/look";

/** The folders whose files have settled into the list since the program was opened: it happens once for each. */
const settled = new Set<string>();

function Dir({ projectId, path, version, onOpen, onProblem, depth, shown }: { projectId: string; path: string; version: number; onOpen: (p: string) => void; onProblem: (m: string | null) => void; depth: number; /** The file that is shown. */ shown: string | null }) {
  const [entries, setEntries] = useState<FileEntry[] | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null), [again, setAgain] = useState(0);
  const [settles] = useState(() => depth === 0 && !settled.has(projectId));

  useEffect(() => {
    let live = true;
    listFiles(projectId, path).then((e) => { if (!live) return; settled.add(projectId); setEntries(e); setError(null); }, (e) => live && setError(String(e)));
    return () => { live = false; };
  }, [projectId, path, version, again]);

  if (error) return <div className="k-actions"><p className="k-wrong" role="alert">{error}</p><Button quiet dense onClick={() => setAgain((n) => n + 1)}>Try again</Button></div>;
  if (!entries) return depth === 0 ? <State kind="loading" title="Reading the files…" rows={4} /> : <p className="k-says" role="status">Reading…</p>;
  return (
    <ul className={depth === 0 ? (settles ? "tree settles" : "tree") : "tree inner"}>
      {entries.map((entry) => {
        const child = path ? `${path}/${entry.name}` : entry.name;
        return (
          <li key={entry.name}>
            <button type="button" className={child === shown ? "tree-row on" : "tree-row"} aria-expanded={entry.isDir ? !!open[entry.name] : undefined} onClick={() => (entry.isDir ? setOpen((o) => ({ ...o, [entry.name]: !o[entry.name] })) : onOpen(child))}>
              <Icon name={entry.isDir ? "chevronRight" : "file"} size={16} />
              <span className="ellipsis">{brand(entry.name)}</span>
            </button>
            {newLook() && <span className="files-kind" aria-hidden="true">{entry.isDir ? "Folder" : entry.name.includes(".") ? entry.name.slice(entry.name.lastIndexOf(".") + 1).toUpperCase() : "File"}{entry.modified > 0 ? ` · ${changedOn(entry.modified)}` : ""}</span>}
            <OpenFileButtons className="row" projectId={projectId} path={child} dir={entry.isDir} onProblem={onProblem} />
            {entry.isDir && open[entry.name] && <Dir projectId={projectId} path={child} version={version} onOpen={onOpen} onProblem={onProblem} depth={depth + 1} shown={shown} />}
          </li>
        );
      })}
      {entries.length === 0 && depth === 0 && (newLook() ? <li className="files-none"><Icon name="file" size={28} /><b>This folder is empty.</b><span>Put a file into it, or ask the AI in the message box to make one.</span></li> : <li className="k-says">This folder is empty.</li>)}
    </ul>
  );
}

/** The day a file was last changed; `modified` is in seconds where the number is that small. */
const changedOn = (modified: number) => new Date(modified < 1e11 ? modified * 1000 : modified).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
/** What the first page of a file shows: the page itself where the window can read it, else its name and its kind. */
export function pageOf(path: string, p: Preview | null): Page {
  const name = brand(nameOf(path)), kind = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toUpperCase() : "File";
  if (p?.kind === "text" && p.text.trim()) return { kind: "text", name, text: brand(p.text) };
  if (p?.kind === "image") return { kind: "picture", src: `data:${p.mime};base64,${p.base64}` };
  return { kind: "name", name, says: p?.kind === "text" ? "Empty" : kind };
}

/** What can be shown of a file: what the window reads itself, else the first page of a document as the computer draws it. */
const seen = async (projectId: string, path: string): Promise<Preview> => {
  const own = await previewFile(projectId, path);
  return own.kind === "unsupported" ? (await documentPage(projectId, path).catch(orElse(null, "the document then shows its name"))) ?? own : own;
};

/** The files of one folder as their first pages, side by side. A folder is gone into by its name; the list is one key away. */
function Pages({ projectId, version, onOpen, onList }: { projectId: string; version: number; onOpen: (path: string) => void; onList: () => void }) {
  const [again, setAgain] = useState(0), [path, setPath] = useState(""), [entries, setEntries] = useState<FileEntry[] | null>(null), [error, setError] = useState<string | null>(null), [at, setAt] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    listFiles(projectId, path).then((e) => live && (setEntries(e), setError(null)), (e) => live && setError(String(e)));
    return () => { live = false; };
  }, [projectId, path, version, again]);
  const child = (name: string) => (path ? `${path}/${name}` : name);
  const sheets = useMemo<Sheet[]>(() => (entries ?? []).filter((e) => !e.isDir).map((e) => ({ id: path ? `${path}/${e.name}` : e.name, name: brand(e.name), says: e.name.includes(".") ? e.name.slice(e.name.lastIndexOf(".") + 1).toUpperCase() : undefined })), [entries]); // eslint-disable-line react-hooks/exhaustive-deps
  const picture = useCallback((s: Sheet, width: number) => (VIDEO_EXTENSION.test(s.id) ? Promise.resolve(null) : seen(projectId, s.id).catch(orElse(null, "the sheet then shows the name and the kind"))).then((p) => firstPage(pageOf(s.id, p), width)), [projectId, version]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="files-pages" data-testid="files-pages">
      <div className="k-actions">
        {path && <Button quiet dense icon="arrowLeft" onClick={() => { setPath(path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ""); setAt(null); }}>Back</Button>}
        {path && <strong>{brand(nameOf(path))}</strong>}
        {(entries ?? []).filter((e) => e.isDir).map((e) => <Button key={e.name} dense icon="folder" onClick={() => { setPath(child(e.name)); setAt(null); }}>{brand(e.name)}</Button>)}
      </div>
      {error && <div className="k-actions"><p className="k-wrong" role="alert">{error}</p><Button quiet dense onClick={() => setAgain((n) => n + 1)}>Try again</Button></div>}
      {!entries && !error && <State kind="loading" title="Reading the files…" rows={2} />}
      {entries && sheets.length === 0 && <p className="k-says">{path || entries.length ? "No files in this folder." : "This folder is empty."}</p>}
      {sheets.length > 0 && <div className="files-row"><Sheets motion="calm" key={path} sheets={sheets} picture={picture} chosen={at ?? sheets[0].id} onChoose={setAt} onOpen={onOpen} onList={onList} label="First pages of the files. Arrow keys move, Enter opens, L goes to the list." /></div>}
    </div>
  );
}

/** An opened document: its first page, and that the rest is in its own program. */
function DocumentPage({ projectId, path, reason }: { projectId: string; path: string; reason: string }) {
  const [page, setPage] = useState<Preview | null | undefined>(undefined);
  useEffect(() => { let live = true; void documentPage(projectId, path).catch(orElse(null, "the words of the preview say why")).then((p) => live && setPage(p)); return () => { live = false; }; }, [projectId, path]);
  if (page === undefined) return <State kind="loading" title="Reading this file…" rows={3} />;
  return page?.kind === "image" ? <><p className="k-says">The first page. Open the file to see all of it.</p><img alt={`First page of ${brand(path)}`} src={`data:${page.mime};base64,${page.base64}`} /></> : <p className="k-says">{reason}</p>;
}

const VIEWS = [{ id: "list", label: "List" }, { id: "pages", label: "Pages" }] as const;

export function Files({ projectId, version, reveal }: { projectId: string | null; version: number; reveal: { path: string; n: number } | null }) {
  const [file, setFile] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openProblem, setOpenProblem] = useState<string | null>(null);
  const [view, setView] = useState<"list" | "pages">("list");

  useEffect(() => { setFile(null); setPreview(null); setOpenProblem(null); }, [projectId]);
  useEffect(() => { setPreview(null); setError(null); }, [file]); // never the words of the file before
  useEffect(() => {
    if (!projectId || !file || VIDEO_EXTENSION.test(file)) return;
    let live = true;
    previewFile(projectId, file).then((p) => live && (setPreview(p), setError(null)), (e) => live && setError(String(e)));
    return () => { live = false; };
  }, [projectId, file, version]);

  // A file the AI just created or changed is previewed straight away.
  useEffect(() => { if (reveal) setFile(reveal.path); }, [reveal]);

  if (!projectId) return <aside className="files">{newLook() ? <p className="files-none"><Icon name="file" size={28} /><b>Files appear here.</b><span>Choose a folder to work in.</span></p> : <p className="k-says">Files appear here.</p>}</aside>;
  return (
    <aside className="files" aria-label="Project files" data-shows={file ? "" : undefined}>
      <div className="files-tree">
        {newLook() && <h2 className="files-title">Files</h2>}
        <div data-added=""><Tabs label="How the files are shown" tabs={VIEWS} value={view} onChange={setView} /></div>
        {view === "list" ? <Dir key={projectId} projectId={projectId} path="" version={version} onOpen={setFile} onProblem={setOpenProblem} depth={0} shown={file} />
          : <Pages projectId={projectId} version={version} onOpen={setFile} onList={() => { setView("list"); requestAnimationFrame(() => document.querySelector<HTMLElement>(".files .tree-row")?.focus()); }} />}
        {openProblem && <p className="k-wrong" role="alert">{brand(openProblem)}</p>}
      </div>
      {file && (
        <div className="preview">
          <div className="preview-head"><strong className="ellipsis" title={brand(file)}>{brand(file)}</strong><OpenFileButtons projectId={projectId} path={file} onProblem={setOpenProblem} />{/\.pptx$/i.test(file) && <span data-added=""><Button dense onClick={() => openOffice({ kind: "slides", from: "file", file: { projectId, path: file } })}>Open slides</Button></span>}{/\.(xlsx|csv)$/i.test(file) && <span data-added=""><Button dense onClick={() => openOffice({ kind: "sheet", from: "file", file: { projectId, path: file } })}>Open sheet</Button></span>}{/\.(docx|md|markdown)$/i.test(file) && <span data-added=""><Button dense onClick={() => openOffice({ kind: "doc", from: "file", file: { projectId, path: file } })}>Open document</Button></span>}<Button quiet dense onClick={() => setFile(null)}>Close</Button></div>
          {error && <p className="k-wrong" role="alert">{error}</p>}
          {!error && !preview && !VIDEO_EXTENSION.test(file) && <State kind="loading" title="Reading this file…" rows={3} />}
          {VIDEO_EXTENSION.test(file) && <FullScreen><ProjectVideo key={`${projectId}/${file}/${version}`} projectId={projectId} path={file} /></FullScreen>}
          {!VIDEO_EXTENSION.test(file) && preview?.kind === "text" && <pre tabIndex={0}>{preview.text}{preview.truncated ? "\n… (shortened)" : ""}</pre>}
          {!VIDEO_EXTENSION.test(file) && preview?.kind === "image" && <FullScreen><img alt={brand(file)} src={`data:${preview.mime};base64,${preview.base64}`} /></FullScreen>}
          {!VIDEO_EXTENSION.test(file) && preview?.kind === "unsupported" && <DocumentPage key={`${projectId}/${file}/${version}`} projectId={projectId} path={file} reason={preview.reason} />}
        </div>
      )}
    </aside>
  );
}
