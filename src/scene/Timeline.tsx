import { type KeyboardEvent, type PointerEvent, useLayoutEffect, useRef, useState } from "react";
import { type Moment, keyTo, momentAt, momentWords, placeOfMoment, tall } from "./timelineLogic";
import "./timeline.css";

/** The saved states of the work as a line, oldest at the left, with a head to drag. Moving it only looks (`onLook`): the screen shows that moment. Enter or a double press asks
 *  to go there (`onAsk`): the screen then asks its question as it always did. Left and right, Home, End and Page keys move it too. It stands above the list, which stays. */
export function Timeline({ moments, at, now, onLook, onAsk, label = "Saved states" }: { moments: Moment[]; /** Which moment is looked at. */ at: number; /** Which one the files are at now. */ now: number; onLook: (index: number) => void; onAsk?: (index: number) => void; label?: string }) {
  const line = useRef<HTMLDivElement>(null), head = useRef<HTMLElement>(null), [width, setWidth] = useState(0), held = useRef(false), n = moments.length, i = Math.max(0, Math.min(n - 1, at)), m = moments[i];
  useLayoutEffect(() => { const el = line.current!, see = new ResizeObserver(() => setWidth(el.clientWidth)); setWidth(el.clientWidth); see.observe(el); return () => see.disconnect(); }, []);
  const put = (x: number) => { if (head.current) head.current.style.transform = `translateX(${x.toFixed(1)}px)`; };
  useLayoutEffect(() => { if (!held.current) put(placeOfMoment(i, n, width)); }, [i, n, width]);
  if (!m) return null;
  const x = (e: PointerEvent) => Math.max(0, Math.min(width, e.clientX - line.current!.getBoundingClientRect().left));
  const move = (e: PointerEvent) => { put(x(e)); const to = momentAt(x(e), n, width); if (to !== i) onLook(to); };
  const down = (e: PointerEvent<HTMLDivElement>) => { if (e.button) return; held.current = true; e.currentTarget.setPointerCapture(e.pointerId); e.currentTarget.dataset.held = ""; move(e); };
  const up = (e: PointerEvent<HTMLDivElement>) => { if (!held.current) return; held.current = false; delete e.currentTarget.dataset.held; put(placeOfMoment(momentAt(x(e), n, width), n, width)); };
  const keys = (e: KeyboardEvent) => { if (e.metaKey || e.ctrlKey || e.altKey) return; const to = keyTo(e.key, i, n); if (to !== null) { e.preventDefault(); if (to !== i) onLook(to); } else if (e.key === "Enter" && onAsk) { e.preventDefault(); onAsk(i); } };
  const marks = (kinds: Moment["kind"][], past: boolean) => moments.map((k, j) => kinds.includes(k.kind) && (j <= i) === past ? `M${placeOfMoment(j, n, width).toFixed(1)},56 v${(-tall(k) * 40).toFixed(1)}` : "").join("");
  return (
    <div className="timeline">
      <p aria-hidden="true"><b>{m.what}</b><span>{m.when}{m.files ? ` · ${m.files} ${m.files === 1 ? "file" : "files"}` : ""}{i === now ? " · your files now" : ""}</span></p>
      <div ref={line} className="timeline-line" role="slider" tabIndex={0} aria-label={label} aria-valuemin={1} aria-valuemax={n} aria-valuenow={i + 1} aria-valuetext={`${momentWords(m)}${i === now ? ", your files now" : ""}`} onKeyDown={keys} onPointerDown={down} onPointerMove={(e) => { if (held.current) move(e); }} onPointerUp={up} onPointerCancel={up} onDoubleClick={() => onAsk?.(i)}>
        <svg aria-hidden="true" focusable="false">
          {/* yours stand with a foot, the AI's are plain: told apart without colour */}
          <path className="past" d={marks(["assistant", "start"], true)} /><path className="past yours" d={marks(["yours", "back"], true)} />
          <path d={marks(["assistant", "start"], false)} /><path className="yours" d={marks(["yours", "back"], false)} />
          <path className="ground" d={`M0,64 H${width}`} />
          {moments.map((k, j) => k.kind === "back" || k.kind === "start" ? <circle key={k.id} cx={placeOfMoment(j, n, width)} cy={64} r={3} data-past={j <= i || undefined} /> : null)}
          <path className="here" d={`M${placeOfMoment(now, n, width).toFixed(1)},70 l-4,7 h8 z`} />
        </svg>
        <i ref={head as never} />
      </div>
      <div className="timeline-ends" aria-hidden="true"><span>{moments[0].when}</span><span>{moments[n - 1].when}</span></div>
    </div>
  );
}
