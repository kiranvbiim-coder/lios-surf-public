// "At this time each day": whether a job's time has come or was missed. No React, no host; the clock is handed in.

/** So long after its time a job still starts, also when LiOS was only just opened; a gap between two looks longer than this means LiOS did not look. */
export const GRACE_MS = 10 * 60_000;

export interface Timing { /** Minutes since midnight, local. */ dailyAt?: number | null; /** The day it last ran by its time or was skipped. */ timedDay?: string | null; /** When the time was set (ms): nothing before that is due. */ timedFrom?: number | null }
export type Due = { what: "nothing" } | { what: "run" | "missed"; day: string; /** Days before that one whose time passed while LiOS did not look, the oldest first; 14 at most. */ earlier?: string[] };

export function dayKey(at: number): string {
  const d = new Date(at), two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** The latest time of this job that has passed (today's, else yesterday's), and what is to happen with it. `watchingSince`: since when LiOS has looked without a
 *  gap: a time that passed while it looked waited only for other work, so it still starts. The clock of the wall counts, also where it is put forward or back. */
export function dueNow(job: Timing, now: number, watchingSince: number): Due {
  if (job.dailyAt === null || job.dailyAt === undefined) return { what: "nothing" };
  const today = new Date(now), at = (back: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - back, Math.floor(job.dailyAt! / 60), job.dailyAt! % 60).getTime();
  const time = at(0) <= now ? at(0) : at(1), day = dayKey(time);
  if (time < (job.timedFrom ?? 0) || (job.timedDay ?? "") >= day) return { what: "nothing" };
  const earlier: string[] = [];
  // Only where it is known since when the time stands: nothing before that was ever due.
  for (let back = at(0) <= now ? 1 : 2; earlier.length < 14; back++) {
    const before = at(back);
    if (before < (job.timedFrom ?? time) || dayKey(before) <= (job.timedDay ?? "")) break;
    if (watchingSince > before + GRACE_MS) earlier.unshift(dayKey(before));
  }
  return { what: now - time <= GRACE_MS || watchingSince <= time + GRACE_MS ? "run" : "missed", day, ...(earlier.length ? { earlier } : {}) };
}
