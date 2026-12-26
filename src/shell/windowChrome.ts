/** What the page has to know about its own window: which system draws it, whether it fills the screen and whether it is in front.
 *  Written on `<html>` (`data-os`, `data-fullscreen`, `data-maximized`, `data-behind`), so the style sheets need no script, and read by `useWindowState`. */
import { quiet } from "../failed";
import { useSyncExternalStore } from "react";
import { oneAtATime } from "./oneAtATime";
import { newLook } from "../newlook/look";

export type Os = "macos" | "windows" | "linux";
export interface WindowState { os: Os; fullscreen: boolean; maximized: boolean; behind: boolean }

/** The three web views name their system truthfully, so nothing has to be asked for before the first drawing. */
export function osFrom(userAgent: string): Os {
  return /Macintosh|Mac OS X/.test(userAgent) ? "macos" : /Windows/.test(userAgent) ? "windows" : "linux";
}

const inPage = typeof document !== "undefined";
/** Development only: `?os=windows` shows that system's bar in a browser. */
const asked = inPage && import.meta.env?.DEV ? new URLSearchParams(location.search).get("os") : null;
let state: WindowState = { os: (asked as Os | null) ?? osFrom(inPage ? navigator.userAgent : ""), fullscreen: false, maximized: false, behind: false };
const heard = new Set<() => void>();

function write(patch: Partial<WindowState>) {
  const next = { ...state, ...patch };
  if (next.fullscreen === state.fullscreen && next.maximized === state.maximized && next.behind === state.behind && document.documentElement.dataset.os) return;
  state = next;
  const root = document.documentElement;
  root.dataset.os = state.os;
  root.toggleAttribute("data-fullscreen", state.fullscreen);
  root.toggleAttribute("data-maximized", state.maximized);
  root.toggleAttribute("data-behind", state.behind);
  for (const tell of heard) tell();
}

async function watch() {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const me = getCurrentWindow();
  const size = oneAtATime(() => Promise.all([me.isFullscreen(), me.isMaximized()]), ([full, max]) => write({ fullscreen: full === true, maximized: max === true }), { after: 800 });
  await me.onResized(size);
  // The system's own word: on Linux a page is never told that its window is behind another one.
  let told = false;
  await me.onFocusChanged(({ payload }) => { told = true; write({ behind: !payload }); });
  void me.isFocused().then((front) => { if (!told) write({ behind: front === false }); }, quiet("the window counts as being in front")); // it may open behind another one
  size();
  // What the system draws goes with the page: menus, file choices, the frame on Linux. Light in the new look.
  void me.setTheme(newLook() ? "light" : "dark").catch(quiet("the colours of the page are set anyway"));
}

if (inPage) {
  write({});
  if ("__TAURI_INTERNALS__" in window) void watch().catch(() => { /* the practice window of the browser has no frame */ });
}

export function useWindowState(): WindowState {
  return useSyncExternalStore((tell) => { heard.add(tell); return () => heard.delete(tell); }, () => state);
}

/** How many questions wait for the person, on the icon. */
export const marksIcon = (questions: number): Promise<void> => import("@tauri-apps/api/window")
  .then(({ getCurrentWindow }) => getCurrentWindow().setBadgeCount(questions || undefined))
  .catch(quiet("the window says the same inside"));
/** The icon in the Dock or the task bar moves once, or, when a question waits, until the window is looked at. */
export const callsForAttention = (asks: boolean): Promise<void> => import("@tauri-apps/api/window")
  .then(({ getCurrentWindow, UserAttentionType }) => getCurrentWindow().requestUserAttention(asks ? UserAttentionType.Critical : UserAttentionType.Informational))
  .catch(quiet("the window says the same inside"));
