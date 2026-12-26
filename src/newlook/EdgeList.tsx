import { type ReactNode, useEffect, useRef, useState } from "react";
import { pinChats } from "./look";
import { showOnce } from "./showOnce";

/** The list of chats out of sight: it slides out when the mouse reaches the left edge and goes when the mouse leaves it. 
 *  and Cmd/Ctrl+B and the Menu open it too. It stays while something in it is being done: a name written, a row's menu open, a chat dragged. */
export function EdgeList({ open, toggle, waiting, children }: { open: boolean; toggle: () => void; /** Chats that wait for an answer. */ waiting: number; children: ReactNode }) {
  const column = useRef<HTMLDivElement>(null), leaving = useRef<number>(undefined), coming = useRef<number>(undefined), latest = useRef(toggle);
  latest.current = toggle;
  /** It goes as it came: it stays drawn while it slides away. */
  const [leavingShown, setLeavingShown] = useState(false);
  useEffect(() => { if (open) { setLeavingShown(true); return; } const id = window.setTimeout(() => setLeavingShown(false), 450); return () => clearTimeout(id); }, [open]);
  const openNow = useRef(open);
  openNow.current = open;
  useEffect(() => showOnce({
    target: window, seen: () => !!localStorage.getItem("lios-edge-shown"), mark: () => localStorage.setItem("lios-edge-shown", "1"),
    narrow: () => innerWidth <= 700, covered: () => !!document.querySelector(".nl-opening"),
    isOpen: () => openNow.current, held: () => !!column.current?.matches(":hover, :focus-within"), toggle: () => latest.current(),
  }), []);
  const stay = () => clearTimeout(leaving.current);
  useEffect(() => () => { clearTimeout(coming.current); }, [open]);
  const leave = () => {
    stay();
    leaving.current = window.setTimeout(() => {
      const at = column.current;
      if (!at || at.querySelector('[aria-expanded="true"], .row-menu, .rename') || (at.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement)) return;
      toggle();
    }, 350);
  };
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!column.current?.contains(e.target as Node) && !(e.target as Element).closest(".nl-edge")) toggle(); };
    window.addEventListener("pointerdown", away, true);
    return () => { window.removeEventListener("pointerdown", away, true); stay(); };
  }, [open, toggle]); // eslint-disable-line react-hooks/exhaustive-deps
  // NOTHING is drawn at the left edge (Quinn, his last word): no tab, no sign, no count. Do not put a handle back. The mouse going there brings the list;
  // the button is only for keyboard, touch and screen readers. That a chat waits is said on Home and in the bar.
  return (<>
    {!open && <button type="button" className="nl-edge" data-waiting={waiting > 0 || undefined} aria-label={waiting > 0 ? "Show your chats. One needs an answer" : "Show your chats"} onClick={toggle}
      onPointerEnter={(e) => { if (e.pointerType === "mouse" && !e.buttons) coming.current = window.setTimeout(() => latest.current(), 100); }} onPointerLeave={() => clearTimeout(coming.current)}>Your chats</button>}
    {(open || leavingShown) && <div ref={column} className="list-column" data-closing={!open || undefined} inert={!open} onPointerEnter={stay} onPointerLeave={(e) => { if (!e.buttons) leave(); }} onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); toggle(); } }}>
      {children}<button type="button" className="nl-pin" aria-pressed="false" onClick={() => pinChats(true)}>Keep the list open</button>
    </div>}
  </>);
}
