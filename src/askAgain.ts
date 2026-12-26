import { useSyncExternalStore } from "react";

/** What only a running engine can answer is refused until a chat has one, which at the very first start takes many seconds. Whoever asks as soon as it is drawn asks
 *  again when this number grows: a chat has got its engine, or somebody was signed out. */
let times = 0;
const waiting = new Set<() => void>();
const hears = (f: () => void) => { waiting.add(f); return () => void waiting.delete(f); };
export function askAgain(): void { times++; waiting.forEach((f) => f()); }
export const useAskAgain = (): number => useSyncExternalStore(hears, () => times, () => times);
