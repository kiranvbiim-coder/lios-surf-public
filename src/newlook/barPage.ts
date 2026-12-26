// The bar names the page that is open over the window, or nothing: each such page says its name while it is open.
import { useEffect, useSyncExternalStore } from "react";

const open: { name: string }[] = [];
const heard = new Set<() => void>();
const tell = () => { for (const f of heard) f(); };
const hear = (f: () => void) => { heard.add(f); return () => void heard.delete(f); };

export function useBarPage(name: string | null): void {
  useEffect(() => {
    if (!name) return;
    const mine = { name };
    open.push(mine); tell();
    return () => { open.splice(open.indexOf(mine), 1); tell(); };
  }, [name]);
}
/** The page opened last; null when none is. */
export const usePageName = (): string | null => useSyncExternalStore(hear, () => open.at(-1)?.name ?? null);
