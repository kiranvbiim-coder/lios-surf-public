import type { HomeRow } from "../shell/Home";
import { ago } from "../shell/workDone";

/** A saved job as src/jobs tells it (session 61252). `lastRunAt` is in milliseconds. */
export interface JobCard { id: string; title: string; lastRunAt: number | null; state: "idle" | "running" | "waiting" | "failed"; waiting: string | null; byTime?: boolean; /** Why its time passed without a run. */ notRun?: string | null; /** Its last run was still going when the program closed. */ cutOff?: boolean; missed?: number }

/** The saved jobs that belong on Home: every one that waits for the person, then what runs or broke off, then the last ones used. */
export function jobRows(jobs: JobCard[], nowSeconds: number, open: (id: string) => void): HomeRow[] {
  const note = (job: JobCard) => {
    if (job.state === "waiting") return "Needs you";
    if (job.state === "running") return "Working";
    if (job.notRun) return `Not run: ${job.notRun}`;
    if (job.cutOff) return "Cut off when LiOS-Surf closed";
    if (job.state === "failed") return "Did not finish";
    if (job.lastRunAt === null) return "Saved job";
    return `${job.byTime ? "Ran by time, " : ""}${ago(Math.floor(job.lastRunAt / 1000), nowSeconds)}`;
  };
  const row = (job: JobCard): HomeRow => ({
    id: `job ${job.id}`,
    title: job.title,
    note: note(job),
    waits: job.state === "waiting",
    onClick: () => open(job.id),
  });
  const of = (state: JobCard["state"]) => jobs.filter((job) => job.state === state && !job.notRun);
  return [...of("waiting"), ...of("running"), ...jobs.filter((job) => job.notRun), ...of("failed"), ...of("idle").slice(0, 2)].map(row);
}
