import { type Follow, afterScroll } from "./scrollLogic";

/** Does the person move the chat just now? Only then can a scrolling mean that they leave the newest line, or are back at it. Every other scrolling is ours or the browser's: WebKit
 *  scrolls in a process of its own, moves the box by itself when its width changes, and tells places late that no longer hold. */
export class Acts {
  private until = 0; private down = false;
  /** Something that is over at once but moves the chat for a while: a turn of the wheel, a key. */
  begin(now: number, long: number): void { this.until = Math.max(this.until, now + long); }
  /** Pressed: a scroll bar that is dragged, text that is marked over the edge, a finger. */
  hold(): void { this.down = true; }
  release(now: number, long: number): void { if (!this.down) return; this.down = false; this.begin(now, long); }
  get held(): boolean { return this.down; }
  on(now: number): boolean { return this.down || now < this.until; }
}

export interface Box { scrollHeight: number; scrollTop: number; clientHeight: number }
/** What holds after a scrolling. A chat that has room for all its words is always at its newest line. */
export function afterMove(box: Box, acting: boolean, was: Follow & { top: number; height: number }): Follow {
  if (acting || box.scrollHeight <= box.clientHeight + 1) return afterScroll(box.scrollHeight, box.scrollTop, box.clientHeight, was);
  return { stick: was.stick, away: !was.stick };
}

const KEYS = new Set(["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown", " "]), ANYWHERE = new Set(["PageUp", "PageDown", "Tab"]);
/** Can this key move the chat? Home, the arrows and Space do it only when the keyboard is in the chat, or nowhere (then the browser scrolls what was pressed last): at the border or in
 *  the list they move that, and the chat that changes its width under it is not the person leaving. Tab takes the keyboard into the chat from outside. */
export function movesChat(e: { key: string; ctrlKey?: boolean; target: unknown }, box: { contains(n: Node): boolean }): boolean {
  if (ANYWHERE.has(e.key)) return true;
  if (e.ctrlKey && (e.key === "Home" || e.key === "End") && (e.target as { value?: unknown } | null)?.value === "" && (e.target as unknown as Element).closest?.(".composer")) return true; // the message box moves the chat with these while it is empty
  if (!KEYS.has(e.key)) return false;
  const at = e.target as (Node & { nodeName?: string; closest?: (s: string) => unknown }) | null;
  if (!at || at.nodeName === "BODY" || at.nodeName === "HTML") return true;
  return box.contains(at) && !at.closest?.("textarea, input, select, [contenteditable]");
}
/** Hears every act that can move the box. The slide of a trackpad sends wheel events until it stands. Gives back how to end it. */
export function watchActs(box: HTMLElement, acts: Acts): () => void {
  const now = () => performance.now(), ends: (() => void)[] = [];
  const on = <K extends keyof WindowEventMap>(at: HTMLElement | Window, name: K, f: (e: WindowEventMap[K]) => void) => { at.addEventListener(name, f as EventListener, { passive: true, capture: true }); ends.push(() => at.removeEventListener(name, f as EventListener, { capture: true })); };
  on(box, "wheel", (e) => { if (e.deltaY && !e.ctrlKey) acts.begin(now(), 250); });
  on(box, "pointerdown", () => acts.hold());
  on(window, "pointerup", () => acts.release(now(), 250));
  on(window, "pointercancel", () => acts.release(now(), 250));
  // Over a scroll bar the browser may keep the end of the press for itself.
  on(window, "pointermove", (e) => { if (e.buttons === 0) acts.release(now(), 250); });
  on(window, "blur", () => acts.release(now(), 250));
  on(box, "touchstart", () => acts.hold());
  on(window, "touchend", () => acts.release(now(), 2000));
  // The way of a key is drawn in some hundred milliseconds.
  on(window, "keydown", (e) => { if (movesChat(e, box)) acts.begin(now(), 700); });
  return () => { for (const f of ends) f(); };
}
