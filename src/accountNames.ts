import { useSyncExternalStore } from "react";

/** "Hide names and amounts": for a picture of the window, or while others see the screen. Account names and what was spent are the person's own; they are only ever in this
 *  window, and with this on not there either. One choice, with a switch in Settings (How it looks) and one over the accounts. */
const KEY = "lios-hide-names";
const subs = new Set<() => void>();

export const namesHidden = (): boolean => typeof localStorage !== "undefined" && localStorage.getItem(KEY) === "1";
export function setNamesHidden(on: boolean): void {
  if (on) localStorage.setItem(KEY, "1"); else localStorage.removeItem(KEY);
  subs.forEach((s) => s());
}
export const useNamesHidden = (): boolean => useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, namesHidden, () => false);

/** Every amount of money in a text, when they are hidden. Of the window's own words only: what stands in a chat or a file is the person's text. */
export const withoutAmounts = (text: string, hidden: boolean): string => (hidden ? text.replace(/[<~]?\s?\$\s?\d[\d,]*(?:\.\d+)?/g, (all) => `${/^\s/.test(all) ? " " : ""}a hidden amount`) : text);

/** Every email address in a text, when names are hidden. */
export const withoutNames = (text: string, hidden: boolean): string => (hidden ? text.replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu, "a hidden account") : text);
