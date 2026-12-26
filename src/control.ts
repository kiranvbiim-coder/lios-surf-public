import { useEffect, useState } from "react";
import { type PermissionMode, getAiPaused, getAutonomy, getAutonomyLabel, getPermissionMode, setAutonomy, setPermissionMode } from "./ipc";
import { untilKnown } from "./unknown";

/** What the AI may do on its own and whether it is paused, as the host says it. `null`: the host did not answer; `undefined`: it was only just asked. */
export interface Control { paused: boolean | null | undefined; level: "ask" | "auto" | null | undefined; label: string | null | undefined; permission: PermissionMode | null | undefined }

/** Read at the start, after every change in the window, and again by itself while something is not known. */
export function useControl(): Control & { put: (part: Partial<Control>) => void } {
  const [now, setNow] = useState<Control>({ paused: undefined, level: undefined, label: undefined, permission: undefined });
  const put = (part: Partial<Control>) => setNow((was) => ({ ...was, ...part }));
  useEffect(() => {
    let ends: (() => void)[] = [];
    const stop = () => ends.forEach((end) => end());
    const read = () => {
      stop();
      ends = [
        untilKnown(getAiPaused, (paused) => put({ paused }), () => put({ paused: null })),
        untilKnown(getAutonomy, (level) => put({ level }), () => put({ level: null })),
        untilKnown(getAutonomyLabel, (label) => put({ label }), () => put({ label: null })),
        untilKnown(getPermissionMode, (permission) => put({ permission }), () => put({ permission: null })),
      ];
    };
    read(); window.addEventListener("lios-control-changed", read);
    return () => { stop(); window.removeEventListener("lios-control-changed", read); };
  }, []);
  return { ...now, put };
}

/** What a person chooses: ask first, act on its own, or only talk. Reading and answering only is a way of permitting, above the choice between asking and acting. */
export type May = "ask" | "auto" | "talk";
export const mayNow = (level: Control["level"], permission: Control["permission"]): May | null | undefined => (permission === "plan" ? "talk" : level);
export const mayAfter = (v: May, was: Control["permission"]): Partial<Control> => (v === "talk" ? { permission: "plan" } : was === "plan" ? { level: v, label: undefined, permission: v === "auto" ? "auto" : "project" } : { level: v, label: undefined });
/** `was` not known yet: the host is asked first, for a chat that may only talk leaves that by its way of permitting alone. */
export async function setMay(v: May, was: Control["permission"]): Promise<void> {
  if (v === "talk") return void (await setPermissionMode("plan"));
  await ((was ?? (await getPermissionMode())) === "plan" ? setPermissionMode(v === "auto" ? "auto" : "project") : setAutonomy(v));
}
