// My day, as the window holds it: whether it is open, the notes to oneself, what was ticked off, and the mails that wait. No React here but the hook.
// Notes and ticks stay in this computer's window storage, which a backup takes.
import { useSyncExternalStore } from "react";
import { quiet } from "../failed";
import { invoke } from "../host";
import { mailNow } from "../mail/store";

export interface Note { id: string; text: string; /** Who wrote it down. */ by: "person" | "ai"; /** Text from outside the writing chat had read: the note is marked when the AI reads it. */ from?: string }
export interface WaitingMail { id: string; messageId: string; from: { name: string; address: string }; subject: string; date: string }
/** A run of a saved job as the host's log has it (`saved_jobs.rs` `RunNote`). */
export interface RunNote { job: string; at: number; day: string | null; end: "begun" | "done" | "failed" | "not run" | "cut off"; why: string | null; chat: string | null }

interface Day {
  open: boolean;
  notes: Note[];
  /** The message ids the person said need no answer. */
  noAnswer: string[];
  /** Calendar entries ticked off, of `tickedDay`. */
  ticked: string[];
  tickedDay: string;
  /** What was taken away last, to put back. */
  undo: { what: string; back: () => void } | null;
  /** The mails that wait, of the account `mailFor`; another account's are never shown. */
  mail: WaitingMail[] | null;
  mailFor: string | null;
  mailWrong: string | null;
}

const NOTES = "lios-day-notes", NO_ANSWER = "lios-day-no-answer", TICKED = "lios-day-ticked";
function kept<T>(key: string, fallback: T): T {
  try { return (JSON.parse(localStorage.getItem(key) ?? "null") as T | null) ?? fallback; } catch (e) { quiet("an unreadable line begins empty")(e); return fallback; }
}
const keep = (key: string, value: unknown) => { localStorage.setItem(key, JSON.stringify(value)); };

let now: Day | null = null;
const hearing = new Set<() => void>();
export function dayNow(): Day {
  if (!now) {
    const ticks = kept<{ day: string; ids: string[] }>(TICKED, { day: "", ids: [] });
    now = { open: false, notes: kept<Note[]>(NOTES, []), noAnswer: kept<string[]>(NO_ANSWER, []), ticked: ticks.ids, tickedDay: ticks.day, undo: null, mail: null, mailFor: null, mailWrong: null };
  }
  return now;
}
function set(next: Partial<Day>): void { now = { ...dayNow(), ...next }; for (const hear of hearing) hear(); }
const hear = (h: () => void) => { hearing.add(h); return () => { hearing.delete(h); }; };
export const useDay = () => useSyncExternalStore(hear, dayNow);
export const showMyDay = (open = true) => set({ open, undo: null });

/** The longest a note is kept, and how many there may be. */
const NOTE = 500, NOTES_MOST = 200;
/** Writes a note down; answers how to take it back. */
export function addNote(text: string, by: Note["by"] = "person", from?: string): () => void {
  const words = text.replace(/\s+/g, " ").trim().slice(0, NOTE);
  if (!words) throw new Error("A note needs some words.");
  if (dayNow().notes.length >= NOTES_MOST) throw new Error("There are too many notes. Tick some away first.");
  const note: Note = { id: crypto.randomUUID(), text: words, by, ...(from ? { from } : {}) };
  const save = (notes: Note[]) => { keep(NOTES, notes); set({ notes }); };
  try { save([...dayNow().notes, note]); } catch (e) { throw new Error("The note could not be kept: the storage of this window is full.", { cause: e }); }
  return () => save(dayNow().notes.filter((n) => n.id !== note.id));
}
/** The person's tick: the note is gone, and can be put back until the next tick or the page is shut. The AI has no way to this. */
export function tickNote(id: string): void {
  const before = dayNow().notes, at = before.findIndex((n) => n.id === id);
  if (at < 0) return;
  const gone = before[at];
  const save = (notes: Note[]) => { keep(NOTES, notes); set({ notes }); };
  save(before.filter((n) => n.id !== id));
  set({ undo: { what: `Ticked off: ${gone.text}`, back: () => { const all = [...dayNow().notes]; all.splice(at, 0, gone); save(all); set({ undo: null }); } } });
}
export function noAnswerNeeded(mail: WaitingMail): void {
  const save = (noAnswer: string[]) => { keep(NO_ANSWER, noAnswer); set({ noAnswer }); };
  save([...dayNow().noAnswer, mail.messageId].slice(-500));
  set({ undo: { what: `No answer needed: ${mail.subject}`, back: () => { save(dayNow().noAnswer.filter((m) => m !== mail.messageId)); set({ undo: null }); } } });
}
/** A tick on a calendar entry holds for that day. */
export function tickEntry(id: string, day: string): void {
  const before = dayNow().tickedDay === day ? dayNow().ticked : [];
  const ticked = before.includes(id) ? before.filter((i) => i !== id) : [...before, id];
  keep(TICKED, { day, ids: ticked });
  set({ ticked, tickedDay: day });
}

/** How long one look at the mail is believed. There is no timer: it is looked at only when My day is opened. */
export const MAIL_KEPT_MS = 10 * 60_000;
let looked: { at: number; address: string } | null = null, looking = false;
export const forgetMail = () => { looked = null; };
export async function lookAtMail(address: string, again = false): Promise<void> {
  if (dayNow().mailFor !== address) { looked = null; set({ mail: null, mailFor: address, mailWrong: null }); }
  if (looking || (!again && looked && Date.now() - looked.at < MAIL_KEPT_MS)) return;
  looking = true;
  set({ mailWrong: null });
  // The account may be another one by the time the answer is here: then the answer is nobody's.
  const still = () => mailNow().address === address;
  try {
    const mail = await invoke<WaitingMail[]>("mail_waiting");
    if (still()) { set({ mail, mailFor: address }); looked = { at: Date.now(), address }; }
  } catch (e) {
    if (still()) set({ mailWrong: String(e).replace(/^Error: /, "") });
  } finally {
    looking = false;
    const connected = mailNow().address;
    if (connected && connected !== address) void lookAtMail(connected);
  }
}

export const jobRuns = () => invoke<RunNote[] | null>("job_runs").then((r) => r ?? []);
