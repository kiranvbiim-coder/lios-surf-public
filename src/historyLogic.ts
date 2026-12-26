import { invoke } from "./host";

/** Mirrors `lios_engine::history`. Plain words only: nothing here names the tool that stores the steps. */
export type FileChange = { path: string; change: "added" | "changed" | "removed" };
export type HistoryStep = {
  id: string;
  /** Seconds since 1970. */
  time: number;
  label: string;
  kind: "start" | "yours" | "assistant" | "back";
  files: FileChange[];
  moreFiles: number;
};
export type HistoryData = { enabled: boolean; reason: string | null; steps: HistoryStep[] };

export const loadHistory = (projectId: string) => invoke<HistoryData>("history_view", { projectId });
export const compareWith = (projectId: string, step: string) => invoke<string>("history_compare", { projectId, step });
export const goBackTo = (projectId: string, step: string) => invoke<HistoryData>("history_go_back", { projectId, step });

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const two = (n: number) => String(n).padStart(2, "0");
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** When a step was saved, in the person's own clock: "14:05 today", "09:12 yesterday", "09:12 on 21 December" (the year is added for another year). */
export function whenText(seconds: number, now: Date): string {
  const at = new Date(seconds * 1000);
  const clock = `${two(at.getHours())}:${two(at.getMinutes())}`;
  if (sameDay(at, now)) return `${clock} today`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (sameDay(at, yesterday)) return `${clock} yesterday`;
  const date = `${at.getDate()} ${MONTHS[at.getMonth()]}${at.getFullYear() === now.getFullYear() ? "" : ` ${at.getFullYear()}`}`;
  return `${clock} on ${date}`;
}

/** The sentence on the card that asks before going back. */
export const confirmText = (step: HistoryStep, now: Date) => `Your files will be put back as they were at ${whenText(step.time, now)}. Your current files are saved first.`;

export const doneText = (step: HistoryStep, now: Date) => `Done. Your files are as they were at ${whenText(step.time, now)}. That change is in the list too, so you can undo it the same way.`;

export const CHANGE_WORD: Record<FileChange["change"], string> = { added: "new", changed: "changed", removed: "removed" };

/** The line under a step: how many files it touched. */
export function filesSummary(step: HistoryStep): string {
  const n = step.files.length + step.moreFiles;
  if (n === 0) return "No files changed";
  return n === 1 ? "1 file" : `${n} files`;
}

/** The files the assistant's steps saved since `since` (seconds) added or changed, by name. */
export const changedSince = (data: HistoryData, since: number): string[] =>
  [...new Set(data.steps.filter((s) => s.kind === "assistant" && s.time >= since).flatMap((s) => s.files.filter((f) => f.change !== "removed").map((f) => f.path)))];

/** What to call a step, never empty. */
export function stepTitle(step: HistoryStep): string {
  return step.label.trim() === "" ? "Changes by the assistant" : step.label;
}

export const NOTHING_YET = "Nothing yet. After the assistant changes your files, each change is listed here and you can go back to it.";
export const GO_BACK = "Go back to here";
export const NOW_LABEL = "Now";
