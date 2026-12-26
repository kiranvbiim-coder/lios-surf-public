/** "Repeat": the engine's own `/loop`, always with a number of times, with Pause and Stop. No React. */
import { quiet } from "../failed";
import { pauseRepeating, stopRepeating, type UiEvent } from "../ipc";

export const MOST_TIMES = 100;
export const MOST_MINUTES = 8 * 60;
/** Sent by the window as a message of the person's own (`App.tsx` hears it). */
export const SEND = "lios-repeat";

export interface Repeat { run: number; paused: boolean; words: string; left?: number | null; until?: number | null }
/** A repeat ends after a number of times or after a time, never neither. */
export type Bound = { times: number } | { minutes: number };

let asked = "";
let list: readonly Repeat[] = [];
const hearing = new Set<() => void>();
const set = (next: readonly Repeat[]) => { list = next; for (const hear of hearing) hear(); };
export const repeats = (): readonly Repeat[] => list;
export function hearRepeats(hear: () => void): () => void {
  hearing.add(hear);
  return () => { hearing.delete(hear); };
}

const send = (words: string) => window.dispatchEvent(new CustomEvent(SEND, { detail: words }));

export function startRepeat(bound: Bound, words: string): void {
  asked = words.trim();
  const within = (n: number, most: number) => Math.min(Math.max(Math.round(n), 1), most);
  send(`/loop ${"times" in bound ? within(bound.times, MOST_TIMES) : `${within(bound.minutes, MOST_MINUTES)}m`} ${asked}`);
}

/** What is still to come, in words; empty when the engine has not said. */
export function stillToCome(repeat: Repeat, now: number): string {
  if (repeat.until != null) return `about ${Math.max(1, Math.ceil((repeat.until - now) / 60_000))} min left`;
  if (repeat.left != null) return repeat.left === 0 ? "the last time" : `${repeat.left} more after this`;
  return "";
}

/** The engine's word about a chat's loop; `null`: it is over. */
export function noteRepeat(event: Extract<UiEvent, { kind: "loop" }> & { run?: number }): void {
  const { run, state } = event;
  if (run === undefined) return;
  const was = list.find((r) => r.run === run);
  const others = list.filter((r) => r.run !== run);
  set(state === null ? others : [...others, { run, paused: state === "paused", words: was?.words ?? asked, left: event.left, until: event.until }]);
}

export const pauseRepeat = (run: number) => void pauseRepeating(run).catch(quiet("the Stop button under the message box does the same"));
export const endRepeat = (run: number) => stopRepeating(run).then(() => noteRepeat({ kind: "loop", state: null, run }));
/** A paused loop takes the next message as what to repeat, and keeps the times that are left. */
export const goOn = (repeat: Repeat) => send(repeat.words);
