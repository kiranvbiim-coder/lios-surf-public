import type { Remembered } from "./ipc";

/** The folders the memories belong to, by name. */
export const folders = (all: Remembered[]): string[] => [...new Set(all.map((m) => m.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b));
/** What is left of the list when words are looked for (every word, in any order) and a folder is chosen. */
export function rememberedHere(all: Remembered[], find: string, folder: string): Remembered[] {
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  return all.filter((m) => (!folder || m.folder === folder) && words.every((w) => m.text.toLowerCase().includes(w)));
}
export const whereItHolds = (m: Remembered): string => `${m.store === "summary" ? "A summary the AI wrote" : "A fact"}${m.folder ? `, folder ${m.folder}` : ""}`;
/** `2026-12-24 10:00:00` is world time in the engine's book. "" when it cannot be read. */
export function dayOf(at: string): string {
  const when = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(at) ? at : `${at.replace(" ", "T")}Z`);
  return Number.isNaN(when.getTime()) ? "" : when.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}
