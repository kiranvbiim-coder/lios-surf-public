import { useEffect } from "react";

/** The office screens that hold something not saved: the app is not replaced under them (src/updateRun.ts). */
const open = new Set<symbol>();
export const paperUnsaved = (): boolean => open.size > 0;
export function useUnsaved(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    const mine = Symbol();
    open.add(mine);
    return () => void open.delete(mine);
  }, [dirty]);
}
