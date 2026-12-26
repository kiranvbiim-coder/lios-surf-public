import { useSyncExternalStore } from "react";

const KEY = "lios.expand";
/** `turn` counts the presses: a press speaks for every step in the chat, over what was opened or closed by hand before it. */
export type AllSteps = { open: boolean; turn: number };
let all: AllSteps = { open: typeof localStorage === "undefined" || localStorage.getItem(KEY) !== "0", turn: 0 };
const readers = new Set<() => void>();
const subscribe = (f: () => void) => { readers.add(f); return () => void readers.delete(f); };

/** Show the work (the owner, 24 December 2026): everything, unless the person chose short: thoughts stay to be read when they are thought, every step shows what it did. Settings and Ctrl+O, as in the terminal. */
export function toggleExpandAll() { all = { open: !all.open, turn: all.turn + 1 }; if (typeof localStorage !== "undefined") localStorage.setItem(KEY, all.open ? "1" : "0"); readers.forEach((f) => f()); }
export const showsAll = (): boolean => all.open;
export const setShowsAll = (open: boolean): void => { if (open !== all.open) toggleExpandAll(); };
export const useExpandAll = () => useSyncExternalStore(subscribe, () => all, () => all);

/** Steps whose work is worth reading without a click once they are done. */
const SHOWN_WHEN_DONE = new Set(["bash", "edit", "write", "ask", "todo"]);

/** Whether a step shows its details. What the person last asked for (this step's header, or Ctrl+O for all) stands, also when the step ends; without that a
 *  step is open when it failed and when its kind is worth reading done, also while it runs; any other kind only once it `runsLong`, so quick reads in a row
 *  do not open and shut. */
export function stepOpen(tool: { name: string; state: "running" | "done" | "failed" }, asked: boolean | null, runsLong: boolean): boolean {
  return asked ?? (tool.state === "failed" || SHOWN_WHEN_DONE.has(tool.name) || (tool.state === "running" && runsLong));
}
export const RUNS_LONG_MS = 1000;
