import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { openProjectFile, projectMediaInfo, projectVideo, revealProjectFile, stepPicture, type MediaInfo, type Preview } from "./ipc";
import { MOST_RESULT_CARDS } from "./stepFilesLogic";
import { Modal } from "./Modal";
import { FullScreen } from "./media/FullScreen";

export type PicState = { kind: "loading" } | { kind: "ready"; src: string } | { kind: "gone"; message: string };

/** What the host sent for a picture, as something to draw. */
export function picStateOf(p: Preview): PicState {
  return p.kind === "image" ? { kind: "ready", src: `data:${p.mime};base64,${p.base64}` } : { kind: "gone", message: "That is not a picture the window can show." };
}

/** A picture in a step: click to enlarge. When it cannot be drawn or is not there any more it says so in words, never an empty box. */
export function PictureBox({ state, alt }: { state: PicState; alt: string }) {
  const [broken, setBroken] = useState(false);
  const [big, setBig] = useState(false);
  if (state.kind === "loading") return <p className="fine" role="status">Loading the picture…</p>;
  if (state.kind === "gone" || broken) return <p className="fine" role="status">{state.kind === "gone" ? state.message : "This picture could not be drawn."}</p>;
  return (
    <>
      <button type="button" className="stepimage-btn" aria-label="Enlarge this picture" title="Click to enlarge" onClick={() => setBig(true)}>
        <img className="stepimage" src={state.src} alt={alt} onError={() => setBroken(true)} />
      </button>
      {/* In the window itself: a part of a long chat that rests would cut it at its edge. */}
      {big && createPortal(<Modal title={alt} wide onClose={() => setBig(false)}><FullScreen><img className="stepimage-big" src={state.src} alt={alt} onError={() => { setBig(false); setBroken(true); }} /></FullScreen></Modal>, document.body)}
    </>
  );
}

/** A picture the step named by path: the host reads it (only from the project or the engine's screenshot folder). */
export function StepPicture({ projectId, path }: { projectId: string; path: string }) {
  const [state, setState] = useState<PicState>({ kind: "loading" });
  useEffect(() => {
    let live = true;
    stepPicture(projectId, path).then((p) => live && setState(picStateOf(p)), (e) => live && setState({ kind: "gone", message: String(e) }));
    return () => { live = false; };
  }, [projectId, path]);
  return <PictureBox state={state} alt="Picture from this step" />;
}

/** Open (the person's own app for that kind of file) and Show in folder, for a file of the project. A folder can only be shown. */
export function OpenFileButtons({ projectId, path, dir, onProblem, className }: { projectId: string; path: string; dir?: boolean; onProblem?: (message: string | null) => void; className?: string }) {
  const [own, setOwn] = useState<string | null>(null);
  const report = onProblem ?? setOwn;
  const run = (call: (projectId: string, path: string) => Promise<void>) => void call(projectId, path).then(() => report(null), (e) => report(String(e)));
  return (
    <span className={`filebtns ${className ?? ""}`}>
      {!dir && <button type="button" className="link" onClick={() => run(openProjectFile)} title="Open in your own app">Open</button>}
      <button type="button" className="link" onClick={() => run(revealProjectFile)} title="Show where it is saved">Show in folder</button>
      {own && <span className="fine" role="alert">{own}</span>}
    </span>
  );
}

/** A video up to this size is loaded as soon as its card is shown; a larger one waits for a click, so a long recording does not fill memory unasked. */
export const AUTO_PLAY_BYTES = 48 * 1024 * 1024;

export function megabytes(size: number): string {
  return size < 1024 * 1024 ? "under 1 MB" : `${Math.round(size / (1024 * 1024))} MB`;
}

export const VIDEO_EXTENSION = /\.(?:mp4|m4v|mov|webm)$/i;

type VideoState = { kind: "waiting" } | { kind: "loading" } | { kind: "ready"; url: string } | { kind: "gone"; message: string };

/**
 * A video saved in the project, played in the window with the player's own controls (play, pause, seek, full screen). The host reads the file (only a
 * video inside the project, up to its size limit) and the window makes a playable object of the bytes; nothing is fetched from the network.
 */
export function ProjectVideo({ projectId, path, size }: { projectId: string; path: string; size?: number }) {
  const [state, setState] = useState<VideoState>(size !== undefined && size > AUTO_PLAY_BYTES ? { kind: "waiting" } : { kind: "loading" });
  const [wanted, setWanted] = useState(size === undefined || size <= AUTO_PLAY_BYTES);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    let url: string | null = null;
    setState({ kind: "loading" });
    projectVideo(projectId, path).then(
      (bytes) => {
        if (!live) return;
        const mime = /\.webm$/i.test(path) ? "video/webm" : /\.mov$/i.test(path) ? "video/quicktime" : "video/mp4";
        url = URL.createObjectURL(new Blob([bytes], { type: mime }));
        setState({ kind: "ready", url });
      },
      (e) => live && setState({ kind: "gone", message: String(e) }),
    );
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [projectId, path, wanted]);
  if (state.kind === "waiting") return <button type="button" className="link" onClick={() => setWanted(true)}>Play here{size !== undefined ? ` (${megabytes(size)})` : ""}</button>;
  if (state.kind === "loading") return <p className="fine" role="status">Loading the video…</p>;
  if (state.kind === "gone") return <p className="fine" role="status">{state.message}</p>;
  return (
    <video className="stepvideo" controls playsInline preload="metadata" src={state.url} aria-label="Video made in this step"
      onError={() => setState({ kind: "gone", message: "The window cannot play this video. Use Open to play it in your own player." })} />
  );
}

export interface ResultFile { path: string; info: MediaInfo }

/** Which of the paths a step named are a page, picture or video inside the project: the host decides, and a path it refuses is simply not shown. */
export function useResultFiles(projectId: string | null | undefined, paths: string[]): ResultFile[] {
  const [files, setFiles] = useState<ResultFile[]>([]);
  const key = paths.join("\n");
  useEffect(() => {
    if (!projectId || paths.length === 0) { setFiles([]); return; }
    let live = true;
    void Promise.all(paths.map((path) => projectMediaInfo(projectId, path).then((info) => ({ path, info }), () => null /* the host refuses it: it is not shown */))).then((all) => {
      if (live) setFiles(all.filter((f): f is ResultFile => f !== null).slice(0, MOST_RESULT_CARDS));
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, key]);
  return files;
}

/** One file a step made: its name, Open and Show in folder, and a player for a video or the picture itself. */
export function ResultFileCard({ projectId, file }: { projectId: string; file: ResultFile }) {
  const name = file.path.split("/").pop() ?? file.path;
  const what = { video: "Video", image: "Picture", page: "Page", document: "Document" }[file.info.kind];
  return (
    <div className="resultfile" data-testid="result-file" data-kind={file.info.kind}>
      <div className="resultfile-head"><span className="ellipsis" title={file.path}>{what}: {name}</span><OpenFileButtons projectId={projectId} path={file.path} /></div>
      {file.info.kind === "video" && (file.info.playable ? <ProjectVideo projectId={projectId} path={file.path} size={file.info.size} /> : <p className="fine">This video is too large to play here. Use Open to play it in your own player.</p>)}
      {file.info.kind === "image" && <StepPicture projectId={projectId} path={file.path} />}
    </div>
  );
}
