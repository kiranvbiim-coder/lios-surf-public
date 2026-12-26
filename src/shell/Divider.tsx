import { type KeyboardEvent, type PointerEvent, useRef } from "react";
import { RAIL } from "./shellSize";

/** The one line between the chat and the work. Dragging and the arrow keys move it, Home or a double click gives the width back to the window, Enter shows the
 *  chat alone. While it is dragged only the numbers of the frame change (`put`), at most once for each picture; React hears of it when the hand lets go. */
export function Divider({ now, most, put, onSet, onAlone }: { /** How wide the chat is. */ now: number; /** The widest it can be here. */ most: () => number; /** Tries a width; gives back the one there is room for. */ put: (width: number) => number; onSet: (width: number | null) => void; onAlone: () => void }) {
  const drag = useRef<{ x: number; width: number; frame: number } | null>(null);
  const done = (e: PointerEvent) => { const d = drag.current; if (!d) return; drag.current = null; cancelAnimationFrame(d.frame); document.documentElement.removeAttribute("data-moving"); if (Math.abs(e.clientX - d.x) > 1) onSet(put(d.width + e.clientX - d.x)); };
  return (
    <div className="divider-line" role="separator" aria-orientation="vertical" aria-label="Width of the chat" aria-valuemin={RAIL.least} aria-valuemax={most()} aria-valuenow={now} aria-valuetext={`${now} pixels`} tabIndex={0}
      title="Drag to resize, double-click to reset"
      onPointerDown={(e: PointerEvent<HTMLDivElement>) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, width: now, frame: 0 }; document.documentElement.setAttribute("data-moving", ""); }}
      onPointerMove={(e) => { const d = drag.current; if (!d) return; const to = d.width + e.clientX - d.x; cancelAnimationFrame(d.frame); d.frame = requestAnimationFrame(() => put(to)); }}
      onPointerUp={done} onPointerCancel={done} onDoubleClick={() => onSet(null)}
      onKeyDown={(e: KeyboardEvent) => {
        const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (step) onSet(put(now + step * (e.shiftKey ? 40 : 8)));
        else if (e.key === "Home") onSet(null);
        else if (e.key === "Enter") onAlone();
        else return;
        e.preventDefault();
      }} />
  );
}
