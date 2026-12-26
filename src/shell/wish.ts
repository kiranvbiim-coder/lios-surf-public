import { useEffect, useRef } from "react";

/** Some parts of the window keep a small thing of their own: the message box its bigger editor, the list of chats the name that is being written. The search over everything asks them for it
 *  by name (`wish`) and they do what their own button does (`useWish`), so there is one handler for each thing. A part that is only now being drawn (the list was closed) hears it when it comes. */
type Act = (what?: string) => void;
const heard = new Map<string, Act>(), waiting = new Map<string, { what?: string; at: number }>();
/** A wish nobody came for is forgotten: it must not happen later, out of nowhere. */
const HOLDS_MS = 2000;

export function wish(name: string, what?: string, now = Date.now()): void {
  const act = heard.get(name);
  if (act) act(what); else waiting.set(name, { what, at: now });
}
/** Hears `name` from now on; what was wished a moment ago is done at once. Gives back how to stop. */
export function hearWish(name: string, act: Act, now = Date.now()): () => void {
  heard.set(name, act);
  const kept = waiting.get(name);
  waiting.delete(name);
  if (kept && now - kept.at < HOLDS_MS) act(kept.what);
  return () => { if (heard.get(name) === act) heard.delete(name); };
}
export function useWish(name: string, act: Act): void {
  const last = useRef(act);
  last.current = act;
  useEffect(() => hearWish(name, (what) => last.current(what)), [name]);
}
