/** The switch for the suggested next message (F08b): one more request to the AI after an answer. Off until switched on: it costs the person's own allowance. */
import { useSyncExternalStore } from "react";

const KEY = "lios-next-on";
const hearing = new Set<() => void>();
export const nextSuggests = (): boolean => localStorage.getItem(KEY) !== null;
export function setNextSuggests(on: boolean): void {
  if (on) localStorage.setItem(KEY, "1"); else localStorage.removeItem(KEY);
  for (const hear of hearing) hear();
}
export const useNextSuggests = (): boolean => useSyncExternalStore((hear) => { hearing.add(hear); return () => { hearing.delete(hear); }; }, nextSuggests, () => false);
