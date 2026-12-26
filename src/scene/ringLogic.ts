/** Tasks as the parts of one ring: numbers only. */
export type TaskState = "done" | "running" | "waiting" | "failed" | "dropped";
export interface Task { name: string; state: TaskState }
/** The words of the engine for a task (`todoPhases`), as the ring says them. */
export const taskState = (status: string): TaskState => ({ completed: "done", in_progress: "running", abandoned: "dropped", failed: "failed", skipped: "dropped", doing: "running", done: "done" } as Record<string, TaskState>)[status] ?? "waiting";
export interface Arc { from: number; to: number; state: TaskState; /** How many tasks this arc stands for. */ tasks: number; index: number }

/** The arcs, in degrees from the top. When the parts would be thinner than `least` pixels, neighbours in the same state are drawn as one part: nothing is said wrongly, only less finely. */
export function arcs(tasks: Task[], size: number, least = 3): Arc[] {
  const n = tasks.length; if (!n) return [];
  const round = Math.PI * size * .86, gap = n === 1 ? 0 : Math.max(2.4 / round, Math.min(.012, .22 / n)) * 360, one = 360 / n, together = one / 360 * round - gap / 360 * round < least;
  const out: Arc[] = [];
  tasks.forEach((t, i) => { const last = out.at(-1); if (together && last?.state === t.state) { last.to = (i + 1) * one; last.tasks++; } else out.push({ from: i * one, to: (i + 1) * one, state: t.state, tasks: 1, index: i }); });
  if (out.length > 1 || n > 1) for (const a of out) { const g = Math.min(gap, (a.to - a.from) * .5); a.from += g / 2; a.to -= g / 2; }
  return out;
}
const at = (deg: number, r: number): string => { const a = (deg - 90) * Math.PI / 180; return `${(Math.cos(a) * r).toFixed(3)},${(Math.sin(a) * r).toFixed(3)}`; };
export const arcPath = ({ from, to }: Pick<Arc, "from" | "to">, r: number): string => to - from >= 359.99 ? `M${at(0, r)} A${r},${r} 0 1 1 ${at(180, r)} A${r},${r} 0 1 1 ${at(360, r)}` : `M${at(from, r)} A${r},${r} 0 ${to - from > 180 ? 1 : 0} 1 ${at(to, r)}`;
/** "3 of 7 done, 1 running, 1 failed": the ring for who hears it. */
export function ringWords(tasks: Task[]): string {
  const n = (s: TaskState) => tasks.filter((t) => t.state === s).length, running = tasks.find((t) => t.state === "running");
  return [`${n("done")} of ${tasks.length} done`, running && `now: ${running.name}`, n("failed") && `${n("failed")} failed`, n("dropped") && `${n("dropped")} dropped`].filter(Boolean).join(", ");
}
