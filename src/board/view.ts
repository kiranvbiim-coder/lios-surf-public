// Whether the Surf board is over the window, and which board it shows.
import { useSyncExternalStore } from "react";

export interface View { open: boolean; /** Null: the gallery. */ board: string | null }
let view: View = { open: false, board: null };
const hearing = new Set<() => void>();
export const showBoards = (board: string | null = null, open = true): void => { view = { open, board }; for (const hear of hearing) hear(); };
export const closeBoards = (): void => showBoards(null, false);
export const useBoardView = (): View => useSyncExternalStore((hear) => { hearing.add(hear); return () => { hearing.delete(hear); }; }, () => view, () => view);
