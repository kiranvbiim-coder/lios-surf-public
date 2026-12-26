// The window's side of the notices (F06, notices.ts): looks at the chats after each change and hands the host what to show and take away.
import { useEffect, useRef, useState } from "react";
import { quiet } from "./failed";
import { clearNotices, onNotice, showNotice } from "./ipc";
import { NOTHING, step, type Look } from "./notices";

const KEY = "lios.notices", NAMED = "lios.notices.name", CHANGED = "lios-notices";
const isOn = (key: string): boolean => { try { return localStorage.getItem(key) !== "off"; } catch { return true; /* No storage to ask: on, as a new computer has it. */ } };
function keep(key: string, on: boolean): void {
  try { if (on) localStorage.removeItem(key); else localStorage.setItem(key, "off"); } catch { /* then it stays on until the app ends */ }
  window.dispatchEvent(new Event(CHANGED));
}
export const noticesOn = (): boolean => isOn(KEY);
export const setNoticesOn = (on: boolean): void => keep(KEY, on);
export const noticesNamed = (): boolean => isOn(NAMED);
export const setNoticesNamed = (on: boolean): void => keep(NAMED, on);

/** `open` is told the key of a clicked notice: a chat's number, or `GROUP`. */
export function useNotices(looks: readonly Look[], shown: string | null, surf: boolean, open: (key: string) => void): void {
  const state = useRef(NOTHING);
  // Coming to the front looks at the chat on the screen; leaving it changes what may be said.
  const [seen, setSeen] = useState(0);
  useEffect(() => {
    const again = () => setSeen((n) => n + 1);
    const heard = ["focus", "blur", CHANGED];
    for (const event of heard) window.addEventListener(event, again);
    return () => { for (const event of heard) window.removeEventListener(event, again); };
  }, []);
  useEffect(() => {
    const next = step(state.current, looks, { front: document.hasFocus(), shown, surf, on: noticesOn(), named: noticesNamed() });
    state.current = next.state;
    if (next.clear.length > 0) void clearNotices(next.clear).catch(quiet("the notice stays until it is looked at"));
    for (const { key, text } of next.show) void showNotice(key, text).catch(quiet("the sign on the icon says it"));
  }, [looks, shown, surf, seen]);
  const goes = useRef(open);
  goes.current = open;
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    const stop = onNotice((key) => goes.current(key));
    return () => { void stop.then((off) => off(), quiet("nothing to take off")); };
  }, []);
}
