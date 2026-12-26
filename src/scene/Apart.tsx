import { useLayoutEffect, useRef, useState } from "react";
import { BALL, NARROW, type Part, type Placed, type Slab, apart, inWords } from "./partsLogic";
import { HelperSign } from "../HelperSign";
import "./apart.css";

/** One piece of the black sphere: glass, its cut face, and on the face its ring of light, as long as something happens in it. */
const Piece = ({ slab }: { slab: Slab }) => <>
  <path className="part-body" d={slab.outline} />
  <ellipse className="part-face" cx={slab.face.x} rx={slab.face.r * NARROW} ry={slab.face.r} />
  {/* The last piece ends in a point and has no face: its light lies along its edge. */}
  {slab.face.r > 8 ? <ellipse className="part-light" cx={slab.face.x} rx={slab.face.r * .86 * NARROW} ry={slab.face.r * .86} pathLength={100} /> : <path className="part-light" d={slab.outline} pathLength={100} />}
</>;
const SIGN: Record<Part["status"], string> = { working: "Working", waiting: "Waiting", done: "Done", stopped: "Stopped", failed: "Not finished", stuck: "Stuck" };

/** The helpers of one piece of work, seen as the pieces of the scene's own black sphere. A piece whose helper works stands out and carries light; one that is done goes back to
 *  its place and its light goes out; when all are back the sphere is whole and the light stands behind it. It stands beside the cards and lists of the helpers, never instead of them. `parts` come from the engine's own word about
 *  each helper; nothing moves without such a word. */
export function Apart({ task, parts, chosen, onChoose, label = "Helpers" }: { /** What they work on together, when the screen does not say it already. */ task?: string; parts: Part[]; chosen?: string | null; onChoose?: (id: string) => void; label?: string }) {
  const box = useRef<HTMLDivElement>(null), [width, setWidth] = useState(0);
  useLayoutEffect(() => { const el = box.current!, see = new ResizeObserver(() => setWidth(el.clientWidth)); setWidth(el.clientWidth); see.observe(el); return () => see.disconnect(); }, []);
  const { placed, core, more, whole, tilt } = apart(parts, width || 900);
  const at = (x: number, y: number) => (el: Element | null) => { (el as HTMLElement | SVGElement | null)?.style.setProperty("transform", `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`); };
  const wide = width || 900, half = wide / 2, behind = placed.filter((p) => p.middle < 0 && p !== placed.find((q) => q.middle >= 0)), before = placed.filter((p) => !behind.includes(p)), home = placed.filter((p) => p.home);
  const draw = (p: Placed) => <g key={p.id} ref={at(p.x, p.y)} className="part" data-status={p.status} data-chosen={p.id === chosen || undefined}><Piece slab={p.slab} />{!p.home && <path className="part-line" d={`M${p.middle.toFixed(1)},${p.above ? -p.slab.tall : p.slab.tall} V${p.above ? -116 : 116}`} />}<ellipse key={p.what ?? ""} className="part-word" cx={p.slab.face.x} rx={p.slab.face.r * NARROW} ry={p.slab.face.r} /></g>;
  return (
    <section className="apart-all" aria-label={`${label}: ${inWords(parts)}`}>
      {task && <p className="apart-task">{task}</p>}
    <div ref={box} className={whole ? "apart whole" : "apart"}>
      <svg aria-hidden="true" focusable="false" viewBox={`${-half} -220 ${wide} 440`}>
        <defs>
          <radialGradient id="apart-glow"><stop className="glow-in" offset=".5" /><stop className="glow-out" offset="1" /></radialGradient>
          <linearGradient id="apart-edge" x1=".3" y1="0" x2=".6" y2="1"><stop className="edge-top" offset="0" /><stop className="edge-low" offset="1" /></linearGradient>
          <linearGradient id="apart-glass" x1="0" y1="0" x2="0" y2="1"><stop className="glass-top" offset="0" /><stop className="glass-mid" offset=".45" /><stop className="glass-low" offset="1" /></linearGradient>
        </defs>
        <line className="apart-axis" x1={-half} y1={-half * tilt} x2={half} y2={half * tilt} />
        <circle className="apart-glow" r={BALL * 1.9} />
        {behind.map(draw)}
        <g className="part core"><Piece slab={core} /></g>
        {before.map(draw)}
        <circle className="apart-edge" r={BALL + .5} />
      </svg>
      {placed.filter((p) => !p.home).map((p) => <button key={p.id} type="button" ref={at(p.x + p.middle, p.y)} className={p.above ? "part-name above" : "part-name"} data-status={p.status} aria-pressed={p.id === chosen} onClick={() => onChoose?.(p.id)}><b><HelperSign name={p.name} /> {p.name}</b><span>{SIGN[p.status]}{p.what ? `: ${p.what}` : ""}</span></button>)}
      {more > 0 && <p className="apart-more">{more} more in the list</p>}
    </div>
      {home.length > 0 && <div className="apart-home"><span>Done:</span>{home.map((p) => <button key={p.id} type="button" aria-pressed={p.id === chosen} onClick={() => onChoose?.(p.id)}><HelperSign name={p.name} /> {p.name}{p.what ? <small> {p.what}</small> : null}</button>)}</div>}
    </section>
  );
}
