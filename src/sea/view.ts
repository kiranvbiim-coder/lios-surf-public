// Whether "Your sea" is over the window.
import { useSyncExternalStore } from "react";

let open = false;
const hearing = new Set<() => void>();
export const showSea = (next = true): void => { open = next; for (const hear of hearing) hear(); };
export const useSeaOpen = (): boolean => useSyncExternalStore((hear) => { hearing.add(hear); return () => { hearing.delete(hear); }; }, () => open, () => open);
