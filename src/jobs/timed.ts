// The jobs that have a time of day. It lives in the window because a run begins in the window (App's `runJob`, the path of "Run again"), so the host would
// only have had to call it. The timer is there only while some job has a time.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { quiet } from "../failed";
import { getUsageLimit, nightStop, type Project, type SavedJob } from "../ipc";
import { dayKey, dueNow, GRACE_MS } from "./due";
import { promptFor } from "./model";
import { allJobs, besideSent, hasTimedJob, hearJobs, markMissed, markTimed, someJobAtWork, startedRun } from "./store";

const LOOK_MS = 30_000;
const ASLEEP = "LiOS was not open, or the computer was asleep";
/** The first line is read by the host's check of each step (before-tool.js): without a yes such a run only reads, searches and makes new files in Results. */
const UNWATCHED = "[LiOS: nobody is watching this run]";
let since = Date.now(), looked = Date.now();

/** Null: there is no place for it now. The promise ends when the sending does, and fails when it never went. */
type Run = (projectId: string, words: string, name?: string) => Promise<void> | null;

/** One look: notes what was missed and begins at most one job. */
async function look(run: () => Run, projects: () => Project[]): Promise<void> {
  const now = Date.now();
  if (now - looked > GRACE_MS) since = now;
  looked = now;
  const all = await allJobs();
  // The list of folders is not read yet.
  if (projects().length === 0) return;
  const waiting: { job: SavedJob; day: string }[] = [];
  for (const job of all) {
    const due = dueNow(job, now, since);
    if (due.what !== "nothing" && due.earlier) markMissed(job.id, due.earlier, ASLEEP);
    if (due.what === "missed") markTimed(job.id, due.day, ASLEEP);
    else if (due.what === "run") waiting.push({ job, day: due.day });
  }
  for (const { job, day } of waiting.sort((a, b) => (a.job.dailyAt ?? 0) - (b.job.dailyAt ?? 0))) {
    // One at a time. It waits, however long: the time has not passed unseen.
    if (someJobAtWork()) return;
    const folder = projects().find((p) => p.id === job.projectId);
    if (!folder) { markTimed(job.id, day, "its folder is not in your list"); continue; }
    const limit = await getUsageLimit(folder.id, null);
    if (limit.stopCents === null && limit.stopRequests === null) { markTimed(job.id, day, "its folder has no usage limit"); continue; }
    const night = await nightStop();
    const spent = all.filter((j) => j.timedDay === dayKey(now) && !j.notRun).reduce((sum, j) => sum + (j.lastCostMicro ?? 0), 0);
    if (night !== null && spent >= night * 10_000) { markTimed(job.id, day, "the night's money level was reached"); continue; }
    const words = `${UNWATCHED}\n${promptFor(job, job.inputs.map((i) => i.value), "")}\n\nPut every new file into the Results/ folder inside this folder.`;
    const sent = run()(folder.id, words, job.title);
    if (sent === null) return;
    startedRun(job.id, words, true);
    sent.then(() => besideSent(job.id, true), () => { besideSent(job.id, false); markTimed(job.id, day, "it could not be started"); });
    markTimed(job.id, day, null);
    return;
  }
}

export function useTimedJobs(run: Run, projects: Project[]): void {
  const latest = useRef({ run, projects });
  latest.current = { run, projects };
  const timed = useSyncExternalStore(hearJobs, hasTimedJob);
  useEffect(() => {
    if (!timed) return;
    let busy = false;
    const id = setInterval(() => {
      if (busy) return;
      busy = true;
      void look(() => latest.current.run, () => latest.current.projects).catch(quiet("a job with a time is looked at again in half a minute")).finally(() => { busy = false; });
    }, LOOK_MS);
    return () => clearInterval(id);
  }, [timed]);
}
