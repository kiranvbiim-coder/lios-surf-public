// Whether Group Surf shows its chats side by side or one at a time: the person's choice, kept on this computer.
import { useEffect, useState } from "react";
import { orElse } from "../failed";
import { memoryNow } from "../ipc";

const KEY = "lios.groupsurf.side";
export const sideChoice = (): boolean => localStorage.getItem(KEY) !== "one";
export const keepSide = (on: boolean): boolean => { localStorage.setItem(KEY, on ? "side" : "one"); return on; };
/** The window is at least this wide: under it there is one tab at a time. */
export function useWide(least: number): boolean {
  const [wide, setWide] = useState(() => innerWidth >= least);
  useEffect(() => { const f = () => setWide(innerWidth >= least); addEventListener("resize", f); return () => removeEventListener("resize", f); }, [least]);
  return wide;
}

const TEN_MINUTES = 600_000;
/** When a chat heard from another one: the messages that really arrived, in this window. */
const heard: number[] = [];
export const notePeer = (at = Date.now()) => { heard.push(at); };
export function messagesLately(now = Date.now()): number {
  while (heard.length > 0 && now - heard[0] >= TEN_MINUTES) heard.shift();
  return heard.length;
}
export interface Figures { messages: number; /** Null: the system does not say. */ memory: "fine" | "low" | null }
export function useGroupFigures(on: boolean): Figures {
  const [figures, setFigures] = useState<Figures>({ messages: 0, memory: null });
  useEffect(() => {
    if (!on) return;
    let live = true;
    const read = () => void memoryNow().catch(orElse("unread" as const, "memory is then not drawn")).then((m) => {
      if (!live) return;
      const next: Figures = { messages: messagesLately(), memory: m === "plenty" ? "fine" : m === "low" || m === "out" ? "low" : null };
      setFigures((was) => (was.messages === next.messages && was.memory === next.memory ? was : next));
    });
    read();
    const id = setInterval(read, 5000);
    return () => { live = false; clearInterval(id); };
  }, [on]);
  return figures;
}
