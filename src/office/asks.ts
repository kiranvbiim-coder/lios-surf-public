// Whether the chat in front waits for an answer: an Office screen covers the chat, so it says so on its button.
import { useSyncExternalStore } from "react";

let asks = false;
const hearing = new Set<() => void>();
export function tellAsks(next: boolean): void {
  if (next === asks) return;
  asks = next;
  for (const hear of hearing) hear();
}
const hear = (again: () => void) => { hearing.add(again); return () => { hearing.delete(again); }; };
export const useAsks = (): boolean => useSyncExternalStore(hear, () => asks);
