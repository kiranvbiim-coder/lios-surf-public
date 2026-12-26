import { type ReactNode, useEffect, useId, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { IconButton } from "./parts";

/** The sheets that are open, the one on top last. */
const open: HTMLElement[] = [];
const FOCUSABLE = "a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex='0']";

/** Something that covers the window takes the keyboard, and nothing under it can be reached by a key, a press or a screen reader until the last such thing is gone. Answers how to
 *  let go; the keyboard then goes back where it was. The title bar stays in reach. */
export function coversPage(me: HTMLElement): () => void {
  const before = document.activeElement as HTMLElement | null, page = document.getElementById("page") ?? document.getElementById("root");
  open.push(me);
  page?.setAttribute("inert", "");
  if (!me.contains(document.activeElement)) me.focus({ preventScroll: true });
  return () => {
    open.splice(open.indexOf(me), 1);
    if (open.length === 0) page?.removeAttribute("inert");
    before?.focus({ preventScroll: true });
  };
}

/** A sheet over the window. The keyboard goes in with it, stays in it and goes back where it was. `tabs` stand still under the head; `foot` at its end.
 *  `head`: a head of its own instead of the title and the cross; the title is then only read out, and Escape or a press beside it closes the sheet.
 *  `small` is as high as what is in it; the other two keep one height, whatever is shown in them. */
export function Sheet({ title, size = "medium", onClose, head, tabs, foot, children, ...rest }: { title: string; head?: ReactNode; size?: "small" | "medium" | "large"; onClose: () => void; tabs?: ReactNode; foot?: ReactNode; children: ReactNode; "data-testid"?: string; "data-added"?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => coversPage(box.current!), []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const me = box.current;
      if (!me || open.at(-1) !== me || e.defaultPrevented) return;
      if (e.key === "Escape") { e.preventDefault(); close.current(); return; }
      if (e.key !== "Tab") return;
      const all = [...me.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.tabIndex >= 0 && el.getClientRects().length > 0), at = document.activeElement;
      if (!all.length || (at instanceof HTMLElement && at.closest(".k-pop"))) return;
      const end = e.shiftKey ? all[0] : all[all.length - 1];
      if (at === end || at === me || !me.contains(at)) { e.preventDefault(); (e.shiftKey ? all[all.length - 1] : all[0]).focus(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return createPortal(
    <div className="k-sheet-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div {...rest} ref={box} className={`k-sheet ${size}`} role="dialog" aria-modal="true" aria-labelledby={head ? undefined : id} aria-label={head ? title : undefined} tabIndex={-1}>
        {head ?? <header className="k-head"><h2 id={id}>{title}</h2><IconButton icon="x" label="Close" onClick={onClose} /></header>}
        {tabs && <div className="k-sheet-tabs">{tabs}</div>}
        <div className="k-body">{children}</div>
        {foot && <footer className="k-end">{foot}</footer>}
      </div>
    </div>, document.body);
}
