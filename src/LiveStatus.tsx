import { useEffect, useState } from "react";
import type { WorkingRow } from "./extrasLogic";
import { brand } from "./brand";
import { ux } from "./uxText";
import { silent, statusLine, workingLine } from "./liveTurn";
import { stands } from "./motion";

/** A clock that ticks while `active`: four times a second normally, once a second under reduced motion (text updates only). */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), stands() ? 1000 : 250);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

/** The line that fills the wait. Before anything real has arrived it is the big "Thinking… 3 s" (it is on screen before the engine
 *  has said a word); afterwards it stays as a calm footer with what the AI is doing and the time the whole turn has taken. What the
 *  engine is busy with itself (`row`: a retry, making room) takes the line's place while it lasts, always as the calm line. `thought`: the newest line of what
 *  the AI is thinking, said in place of the bare "Thinking…". */
export function LiveStatus({ since, activity, first, row, heard = 0, thought }: { since: number; heard?: number; activity: string | null; first: boolean; row?: WorkingRow; thought?: string }) {
  const now = useNow(true);
  const still = stands();
  return (
    <div className={`livestatus ${first && !row ? "first" : "foot"}`} data-testid="live-status" data-first={first ? "1" : "0"} role="status">
      <span className={`livedot ${still ? "still" : ""}`} aria-hidden="true" />
      <span className="livetext">{row ? brand(workingLine(row, now)) : statusLine((activity === "Thinking…" && thought) || activity, now - since)}</span>
      {!row && silent(activity, now - Math.max(since, heard)) && <span className="livetext" data-added="">{ux.nothingHeard}</span>}
    </div>
  );
}
