// Which sheet of the saved jobs is open. Nothing is imported: the search over everything and the Home screen call these.
import type { SavedJob } from "../ipc";

export type JobsView =
  | null
  | { kind: "list" }
  | { kind: "past" }
  | { kind: "change"; id: string }
  | { kind: "new"; job: SavedJob }
  | { kind: "run"; id: string };

let now: JobsView = null;
const hearing = new Set<() => void>();

export const jobsView = (): JobsView => now;
export function showJobs(view: JobsView): void {
  now = view;
  for (const hear of hearing) hear();
}
export function hearView(hear: () => void): () => void {
  hearing.add(hear);
  return () => { hearing.delete(hear); };
}

export const openSavedJobs = () => showJobs({ kind: "list" });
export const openPastWork = () => showJobs({ kind: "past" });
/** Shows the saved job for changing. */
export const openJob = (id: string) => showJobs({ kind: "change", id });
/** The inputs step, then a new ordinary chat. */
export const runAgain = (id: string) => showJobs({ kind: "run", id });
