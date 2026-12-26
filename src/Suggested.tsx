import { useSyncExternalStore } from "react";

const KEY = "lios.guess", subs = new Set<() => void>();
/** Words are suggested while one types, unless the person switched it off (Settings, Look). */
export const suggests = (): boolean => typeof localStorage === "undefined" || localStorage.getItem(KEY) !== "0";
export function setSuggests(on: boolean): void { if (on) localStorage.removeItem(KEY); else localStorage.setItem(KEY, "0"); for (const draw of subs) draw(); }
export const useSuggests = (): boolean => useSyncExternalStore((draw) => { subs.add(draw); return () => subs.delete(draw); }, suggests, () => true);

/** What a key does to the grey words. Nothing while there are none, so Tab leaves the box as it always did. */
export function guessKey(e: { key: string; shiftKey: boolean }, at: { shown: boolean; composing: boolean; menu: boolean }): "take" | "away" | null {
  if (!at.shown || at.composing || at.menu || e.shiftKey) return null;
  return e.key === "Tab" || e.key === "ArrowRight" ? "take" : e.key === "Escape" ? "away" : null;
}

/** The grey words, behind what is typed: the same letters stand unseen before them, so they fall in the same place, on the next line too. A screen reader never hears them. */
export const Suggested = ({ typed, words }: { typed: string; words: string }) => <div className="suggested" aria-hidden="true" data-testid="suggested"><span>{typed}</span><em>{words}</em></div>;
