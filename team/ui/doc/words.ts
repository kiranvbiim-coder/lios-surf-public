// Every sentence of the document screen in one place (CONTRACT 6.5). Never on screen: keeper, term, peer, sync, ids.
import type { Person } from "../source.ts";
import { clock, names, saveWords } from "../words.ts";
import type { DocSave, DocSource } from "./source.ts";

/** The team program's two answers to a window it does not know: another one has the document; or LiOS was started again meanwhile, and the window comes back by itself. */
export const TAKEN = "This document is open in another window of LiOS now. Close this one.", STARTED_AGAIN = "LiOS was started again.";
/** A document says it always: people come here to ask "is my work safe?". */
export function docSaveWords(save: DocSave, offline: boolean, people: readonly Person[]): { text: string; bad: boolean; warn: boolean } {
  if (save.at === "drive_full" || save.at === "not_saved") return { text: "Not saved", bad: true, warn: true };
  if (save.at === "saving") return { text: "Saving…", bad: false, warn: false };
  if (offline) return { text: "Saved here · you're offline", bad: false, warn: true };
  if (save.at === "everyone") return { text: "Saved for everyone", bad: false, warn: false };
  if (save.at === "sending") return { text: "Saved here · sending", bad: false, warn: false };
  if (save.at === "catching_up") return { text: "Saved here · catching up", bad: false, warn: false };
  return { ...saveWords(save, people), warn: true };
}
export const aiWords = (ai: NonNullable<ReturnType<DocSource["ai"]>>) => (ai.doing === "reading" ? "AI is reading" : `AI is writing${ai.where ? ` in ${ai.where}` : ""}`);
export function answerWords(name: string, when: string | undefined, now = Date.now()): string {
  const who = `AI, asked by ${name}`;
  if (when === undefined) return who;
  if (when === "writing") return `${who} · writing…`;
  const min = Math.floor((now - new Date(when).getTime()) / 60_000);
  return `${who} · ${min < 1 ? "just now" : min === 1 ? "1 minute ago" : min < 60 ? `${min} minutes ago` : clock(when)}`;
}
export const stayedWords = (who: string) => `${who} wrote this inside the AI's text, so it stays.`;
export function hereWords(ids: readonly string[], people: readonly Person[], me: string, offline: boolean): string {
  const others = ids.filter((id) => id !== me);
  if (offline) return "Only you, you are offline";
  if (!others.length) return "Only you are here";
  return `${names(others, people)} ${others.length === 1 ? "is" : "are"} here`;
}
