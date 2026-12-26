// Dragging a chat of the left list onto the tabs, with the pointer: the app window takes the browser's own drag-and-drop for dropped files.
import type { PointerEvent as Down } from "react";

export interface Dragged { projectId: string; sessionId: string; title: string }
/** Put on the element a chat may be let go over. */
export const DROP = { "data-surf-drop": "" };
const FAR = 6;

/** From a press on a row: nothing until the pointer moved; then a name follows it, and letting go over the tabs gives the chat to `drop`. Esc ends it. */
export function dragChat(e: Down, chat: Dragged, drop: (chat: Dragged) => void): void {
  if (e.button !== 0) return;
  const from = { x: e.clientX, y: e.clientY };
  let ghost: HTMLElement | null = null;
  const over = (x: number, y: number) => document.elementFromPoint(x, y)?.closest("[data-surf-drop]") ?? null;
  let lit: Element | null = null;
  const light = (to: Element | null) => { lit?.removeAttribute("data-over"); lit = to; lit?.setAttribute("data-over", ""); };
  const move = (m: PointerEvent) => {
    if (!ghost) {
      if (Math.hypot(m.clientX - from.x, m.clientY - from.y) < FAR) return;
      ghost = document.body.appendChild(document.createElement("div"));
      ghost.className = "surf-ghost";
      ghost.textContent = chat.title;
      document.documentElement.setAttribute("data-surf-dragging", "");
      getSelection()?.removeAllRanges();
    }
    m.preventDefault();
    ghost.style.transform = `translate(${m.clientX + 12}px, ${m.clientY + 8}px)`;
    light(over(m.clientX, m.clientY));
  };
  const end = (lands: PointerEvent | null) => {
    window.removeEventListener("pointermove", move, true); window.removeEventListener("pointerup", up, true); window.removeEventListener("pointercancel", cancel, true); window.removeEventListener("keydown", key, true);
    light(null);
    if (!ghost) return;
    ghost.remove(); document.documentElement.removeAttribute("data-surf-dragging");
    // The press that ends a drag is no press on the row it started on.
    const eat = (c: Event) => { c.preventDefault(); c.stopPropagation(); };
    window.addEventListener("click", eat, true); setTimeout(() => window.removeEventListener("click", eat, true), 0);
    if (lands && over(lands.clientX, lands.clientY)) drop(chat);
  };
  const up = (u: PointerEvent) => end(u), cancel = () => end(null);
  const key = (k: KeyboardEvent) => { if (k.key === "Escape") { k.preventDefault(); k.stopPropagation(); end(null); } };
  window.addEventListener("pointermove", move, true); window.addEventListener("pointerup", up, true); window.addEventListener("pointercancel", cancel, true); window.addEventListener("keydown", key, true);
}
