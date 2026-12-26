import { useSyncExternalStore } from "react";
/** The one switch between the two looks, and the two ways of showing the chats that are tried in the new one.
 *  On this branch the new look is on; `?look=old` (kept) or localStorage "lios-look" = "old" shows today's. `?chats=hide|side` the same way. */
const kept = (name: string, key: string): string | null => {
  try {
    const asked = new URLSearchParams(location.search).get(name);
    if (asked) localStorage.setItem(key, asked);
    return localStorage.getItem(key);
  } catch { return null; /* No address or storage to ask: the built choice holds. */ }
};
let look: boolean | null = null, hide: boolean | null = null;
/** Read once: a change of look or of the list takes a reload, so nothing has to be drawn twice. */
export const newLook = (): boolean => (look ??= typeof window !== "undefined" && kept("look", "lios-look") !== "old");
/** The list of chats is out of sight until it is asked for (`hide`), or pinned at the left (`side`). The pin changes it while the window is open. */
export const chatsHide = (): boolean => (hide ??= newLook() && kept("chats", "lios-chats") !== "side");
const hearing = new Set<() => void>();
export function pinChats(pinned: boolean): void {
  hide = !pinned;
  try { localStorage.setItem("lios-chats", pinned ? "side" : "hide"); } catch { /* kept for this window only */ }
  for (const hear of hearing) hear();
}
export const useChatsHide = (): boolean => useSyncExternalStore((hear) => { hearing.add(hear); return () => { hearing.delete(hear); }; }, chatsHide);
