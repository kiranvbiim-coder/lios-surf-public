/** "Your sea", a whole screen as the calendar is: every chat and saved job of the folder and every board as a card on a ring that turns; with little
 *  movement or little room, plain cards. */
import { useEffect, useRef, useState } from "react";
import { listProjectSessions, savedJobs, type SavedJob, type SessionSummary } from "../ipc";
import { humanErrorOr } from "../humanError";
import { showJobs } from "../jobs/view";
import { listBoards } from "../board/store";
import type { Board } from "../board/spec";
import { showBoards } from "../board/view";
import { Button, Field, Notice, State } from "../kit/parts";
import { Sheet } from "../kit/Sheet";
import { useBarPage } from "../newlook/barPage";
import { showSea, useSeaOpen } from "./view";
import { things, turned, type Thing } from "./things";
import "./sea.css";

const day = (at: number): string => new Date(at * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
/** Which of the six figures a card carries: a board the lighthouse, a job the compass, a chat one of the others, always the same one for it. */
const figure = (t: Thing): number => (t.kind === "board" ? 1 : t.kind === "job" ? 2 : [3, 4, 5, 0][[...t.id].reduce((n, c) => n + c.charCodeAt(0), 0) % 4]);
const KIND = { chat: "Chat", job: "Saved job", board: "Board" };

export function SeaHost({ projectId, onOpenChat }: { projectId: string | null; onOpenChat: (id: string) => void }) {
  const open = useSeaOpen();
  useBarPage(open ? "Your sea" : null);
  if (!open) return null;
  return (
    <Sheet title="Your sea" size="large" onClose={() => showSea(false)} data-testid="sea-screen">
      <span className="sea-figure" aria-hidden="true" />
      <p className="sea-kicker">Chats, boards and jobs</p>
      {projectId ? <Sea key={projectId} projectId={projectId} onOpenChat={(id) => { showSea(false); onOpenChat(id); }} /> : <State kind="empty" title="Choose a folder first" says="Your sea shows what belongs to a folder." />}
    </Sheet>
  );
}

function Sea({ projectId, onOpenChat }: { projectId: string; onOpenChat: (id: string) => void }) {
  const [read, setRead] = useState<{ chats: SessionSummary[]; jobs: SavedJob[]; boards: Board[] } | null>(null), [problem, setProblem] = useState<string | null>(null), [again, setAgain] = useState(0);
  const [find, setFind] = useState(""), [turnedTo, setAt] = useState<number | null>(null);
  const drag = useRef<number | null>(null), spun = useRef(0);
  useEffect(() => {
    let live = true;
    setProblem(null);
    Promise.all([listProjectSessions(projectId), savedJobs(), listBoards()]).then(([chats, jobs, boards]) => live && setRead({ chats, jobs, boards }), (e) => live && setProblem(humanErrorOr(e, "Your chats, jobs and boards could not be read.")));
    return () => { live = false; };
  }, [projectId, again]);
  const list = read ? things(read.chats, read.jobs, projectId, find, read.boards) : [], /* Until it is turned, one card stands left of the middle, so the ring is filled on both sides. */ at = turnedTo ?? (list.length > 2 ? 1 : 0), front = turned(at, 0, list.length);
  const turn = (by: number) => setAt((was) => turned(was ?? at, by, list.length));
  const open = (t: Thing) => { if (t.kind === "chat") return onOpenChat(t.id); showSea(false); if (t.kind === "board") showBoards(t.id); else showJobs({ kind: "run", id: t.id }); };
  if (problem) return <Notice kind="error" actions={<Button dense onClick={() => setAgain((n) => n + 1)}>Try again</Button>}>{problem}</Notice>;
  if (!read) return <State kind="loading" title="Looking over your sea…" rows={3} />;
  return (
    <div className="sea-page k-stack" data-testid="sea">
      {list.length === 0 ? <State kind="empty" title={find ? "Nothing with these words" : "Nothing floats here yet"} says={find ? undefined : "Chats and saved jobs of this folder, and your boards, show here."} />
        : <>
          <ul className="sea-ring" aria-label="Chats, saved jobs and boards, newest first" tabIndex={-1}
            onKeyDown={(e) => { if (e.key === "ArrowRight") { e.preventDefault(); turn(1); } else if (e.key === "ArrowLeft") { e.preventDefault(); turn(-1); } }}
            onWheel={(e) => { spun.current += e.deltaX + e.deltaY; if (Math.abs(spun.current) > 70) { turn(Math.sign(spun.current)); spun.current = 0; } }}
            onPointerDown={(e) => { drag.current = e.clientX; }}
            onPointerUp={(e) => { const by = drag.current === null ? 0 : e.clientX - drag.current; drag.current = null; if (Math.abs(by) > 40) turn(-Math.sign(by) * Math.max(1, Math.round(Math.abs(by) / 160))); }}>
            {list.map((t, i) => {
              const d = i - front, far = Math.abs(d);
              return (
                <li key={t.key} data-d={Math.max(-3, Math.min(3, d))} data-front={far === 0 || undefined} data-gone={far > 2 || undefined}>
                  <button type="button" onFocus={() => setAt(i)} onClick={() => open(t)}>
                    <i aria-hidden="true" data-figure={figure(t)} />
                    <small>{KIND[t.kind]}{t.at > 0 && ` · ${day(t.at)}`}</small><b>{t.title}</b>{t.words && <span>{t.words}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="sea-hint" aria-hidden="true">Scroll, drag or ← → to turn</p>
          <div className="sea-turn"><Button dense disabled={front === 0} onClick={() => turn(-1)}>Newer</Button><span role="status">{front + 1} of {list.length}</span><Button dense disabled={front >= list.length - 1} onClick={() => turn(1)}>Older</Button></div>
        </>}
      <Field label="Find a chat, a job or a board" labelHidden placeholder="Find a chat, a job or a board" value={find} onChange={(v) => { setFind(v); setAt(null); }} />
    </div>
  );
}
