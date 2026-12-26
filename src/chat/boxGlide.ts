import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";

/** The message box is on its way from the start to the chat (shell/ViewChange.tsx starts it). Until it stands, nothing new comes that could be pressed, and a press at the way of the box means the box. */
interface Glide { anim: Animation; form: HTMLElement; from: DOMRect; to: DOMRect }
let now: Glide | null = null;
const told = new Set<() => void>();
const tell = () => { for (const f of told) f(); };
/** The longest way is 1.57 s; on a machine that is late the box is put in its place then, so a question never waits longer. */
const LONGEST_MS = 1700;

export function boxGlides(anim: Animation, form: HTMLElement, from: DOMRect, to: DOMRect) {
  if (Math.abs(from.left - to.left) < 1 && Math.abs(from.bottom - to.bottom) < 1) return; // in a narrow window the box stands where it stood: nothing to wait for
  now = { anim, form, from, to }; tell();
  const late = window.setTimeout(() => anim.finish(), LONGEST_MS);
  const over = () => { window.clearTimeout(late); if (now?.anim === anim) { now = null; tell(); } };
  anim.finished.then(over, over);
}
const gliding = () => now !== null && !document.hidden; // nobody sees it: nothing to wait for
const listen = (f: () => void) => { told.add(f); document.addEventListener("visibilitychange", f); return () => { told.delete(f); document.removeEventListener("visibilitychange", f); }; };

/** The list as it may be shown: while the box glides nothing new comes into it; what was there stays, what is over goes. */
export const mayShow = <T extends { id: string }>(all: T[], glides: boolean, shown: ReadonlySet<string>): T[] =>
  glides && all.some((x) => !shown.has(x.id)) ? all.filter((x) => shown.has(x.id)) : all;
export function useOnceBoxStands<T extends { id: string }>(all: T[]): T[] {
  const glides = useSyncExternalStore(listen, gliding), shown = useRef<ReadonlySet<string>>(new Set()), may = mayShow(all, glides, shown.current);
  useEffect(() => { shown.current = new Set(may.map((x) => x.id)); });
  return may;
}

const CONTROL = "button, a[href], input, textarea, select, summary, label, [role=button], [role=tab], [role=option], [role^=menuitem], [role=switch], [role=checkbox], [role=radio], [role=separator]";
/** Whom a press means while the box glides over the place. A control means itself, and so do the list of chats, the bar and the work beside the chat; what stands in the chat, and what is just
 *  leaving, means nothing for this moment; only the box and the empty ground on its way mean the box. */
export function meant(at: Element | null, form: Element): "itself" | "nothing" | "box" {
  if (!at) return "box";
  const control = at.closest(CONTROL);
  if (form.contains(at)) return control && form.contains(control) ? "itself" : "box";
  if (at.closest("[data-leaving]")) return control ? "nothing" : "box";
  if (at.closest(".scroll > .col > *, .dialogs, .banner, .running")) return "nothing";
  return control || at.closest(".list-column, .titlebar, .stage") ? "itself" : "box";
}
/** While the box glides, a press on its way is given to the one it means. */
export function useBoxCatchesPresses() {
  useLayoutEffect(() => {
    let caught = false;
    const inside = (r: DOMRect, e: MouseEvent) => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    const on = (e: MouseEvent) => {
      if (e.type === "pointerdown") {
        const g = gliding() ? now : null, who = g && [g.from, g.to, g.form.getBoundingClientRect()].some((r) => inside(r, e)) ? meant(e.target instanceof Element ? e.target : null, g.form) : "itself";
        caught = who !== "itself";
        if (who === "box") g!.form.querySelector("textarea")?.focus({ preventScroll: true });
      }
      if (caught) { e.preventDefault(); e.stopPropagation(); }
      if (e.type === "mouseup") setTimeout(() => { caught = false; }, 0); // the click of this press comes before that; a later one, also by key, is free
    };
    const all = ["pointerdown", "mousedown", "mouseup", "click"] as const;
    for (const t of all) document.addEventListener(t, on, true);
    return () => { for (const t of all) document.removeEventListener(t, on, true); };
  }, []);
}
