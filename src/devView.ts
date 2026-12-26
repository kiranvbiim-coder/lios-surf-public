import { orElse } from "./failed";
import { useEffect, useState } from "react";

/** Developer mode: show the raw tool calls and their output instead of the step blocks, the engine's own slash commands and the advanced settings. Off for everyone by default.
 *  (The full terminal is a separate build-time support mode, not this switch.) The switch lives under Settings > Advanced.
 *  An administrator's signed policy can forbid it: then the switch is absent and the mode is off whatever was stored. */
let dataKey = "";
export interface DevAccess { allowed: boolean; forbiddenByAdmin: boolean }
let access: DevAccess = { allowed: false, forbiddenByAdmin: false };
/** The browser storage is shared by every copy of the app on this computer, so the switch is kept under this copy's own data-folder key (set once at start-up). */
export const devStorageKey = (): string => (dataKey ? `lios.dev.${dataKey}` : "lios.dev");
/** What applies: the switch counts only where the policy allows Developer mode. */
export const effectiveDev = (allowed: boolean, stored: string | null): boolean => allowed && stored === "1";
export async function initDevKey(read: () => Promise<{ dataKey?: string }>, readAccess: () => Promise<DevAccess>, tell: (on: boolean) => Promise<unknown>) {
  // If the policy cannot be read, the strictest answer applies.
  const [about, allowed] = await Promise.all([read().catch(orElse(null, "the switch then has the plain key")), readAccess().catch(orElse({ allowed: false, forbiddenByAdmin: false }, "the strictest answer applies"))]);
  dataKey = about?.dataKey ?? "";
  setDevAccess(allowed);
  (window as unknown as { __liosDevStorageKey: string }).__liosDevStorageKey = devStorageKey();
  // The host keeps its own copy of the switch (it refuses the engine's slash commands unless Developer mode is on and allowed).
  const push = () => { void tell(devView()).catch(() => {}); };
  window.addEventListener("lios-dev", push);
  push();
  window.dispatchEvent(new Event("lios-dev"));
}
/** What the policy allows (set at start-up; tests set it directly). */
export const setDevAccess = (a: DevAccess) => { access = a; };
export const devAccess = (): DevAccess => access;
export const devView = (): boolean => effectiveDev(access.allowed, localStorage.getItem(devStorageKey()));
export function setDevView(on: boolean) { localStorage.setItem(devStorageKey(), on ? "1" : "0"); window.dispatchEvent(new Event("lios-dev")); }
export function useDevView(): boolean {
  const [on, setOn] = useState(devView());
  useEffect(() => { const f = () => setOn(devView()); f(); window.addEventListener("lios-dev", f); return () => window.removeEventListener("lios-dev", f); }, []);
  return on;
}
export function useDevAccess(): DevAccess {
  const [a, setA] = useState(devAccess());
  useEffect(() => { const f = () => setA(devAccess()); f(); window.addEventListener("lios-dev", f); return () => window.removeEventListener("lios-dev", f); }, []);
  return a;
}
