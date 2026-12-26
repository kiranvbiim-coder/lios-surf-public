import { type KeyboardEvent, type PointerEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Guest, theScene } from "./engine";
import { orElse } from "../failed";
import { stands } from "../motion";
import { Row } from "./row";
import "./sheets.css";

export interface Sheet { id: string; name: string; /** One short line under the name: when, how long. */ says?: string }
export interface SheetsProps {
  sheets: Sheet[];
  /** The first page as a picture about so many points wide; null when it has none. Asked only for sheets near the eye. */
  picture: (sheet: Sheet, width: number) => Promise<HTMLCanvasElement | ImageBitmap | null>;
  chosen: string | null; onChoose: (id: string) => void; onOpen: (id: string) => void;
  /** The key L: to the plain list of the screen. */
  onList?: () => void;
  label: string; motion?: "full" | "calm" | "off";
}
const SMALL = 512, LARGE = 1024;

/** What was made, as a curved row of its real first pages that stands before the land, in the box this part is given: nothing is drawn outside it, so the chat beside it stays free. Arrow keys, wheel and hand turn it, Enter or a second press opens. Without WebGL or
 *  with less motion it is a plain grid of the same pictures. The plain list is the screen's own (one key away). */
export function Sheets(props: SheetsProps) {
  const flat = (props.motion ?? "full") !== "full" || stands(), [lost, setLost] = useState(() => !theScene?.gl);
  return flat || lost ? <Grid {...props} /> : <Curve {...props} onLost={() => setLost(true)} />;
}

function Curve({ sheets, picture, chosen, onChoose, onOpen, onList, label, onLost }: SheetsProps & { onLost: () => void }) {
  const box = useRef<HTMLDivElement>(null), row = useMemo(() => new Row(sheets.length, Math.max(0, sheets.findIndex((s) => s.id === chosen))), [sheets]), wanted = useRef(() => {}), hand = useRef<{ x: number; far: number } | null>(null), wheel = useRef(0);
  const live = useRef({ onChoose, onLost, picture }); live.current = { onChoose, onLost, picture };
  const index = Math.max(0, sheets.findIndex((s) => s.id === chosen)), now = sheets[index];
  useLayoutEffect(() => {
    const scene = theScene, g = scene?.gl; if (!scene || !g) { live.current.onLost(); return; }
    let guest: Guest | null = null, gone = false; const asked = new Map<number, number>(); let busy = 0;
    const area = () => { const el = box.current!, s = scene.box.getBoundingClientRect(), r = el.getBoundingClientRect(); return { x: r.left - s.left, y: r.top - s.top, w: r.width || 1, h: r.height || 1 }; };
    const size = new ResizeObserver(() => scene.room(area())); size.observe(box.current!);
    const lost = () => live.current.onLost(); scene.leave.add(lost);
    void import("./sheetsGl").then((m) => {
      if (gone || scene.gl !== g) return;
      guest = { row, sheets: m.sheets(g), area: area() };
      // Two pictures at a time, the nearest first; the chosen one a second time, finer, once the row stands.
      const next = () => {
        if (gone || !guest || busy >= 2) return;
        const near = row.wanted(), still = !row.moving; guest.sheets.keepOnly(near);
        for (const i of [...asked.keys()]) if (!near.includes(i)) asked.delete(i);
        const i = near.find((n) => !asked.has(n)) ?? (still && (asked.get(row.chosen) ?? 0) < LARGE ? row.chosen : undefined); if (i === undefined) return;
        const width = asked.has(i) ? LARGE : SMALL; asked.set(i, width); busy++;
        void live.current.picture(sheets[i], width).catch(orElse(null, "the sheet stays blank with its name")).then((p) => { busy--; if (gone || !guest) return; if (p && asked.has(i)) { guest.sheets.hold(i, p); scene.again(); } next(); });
        next();
      };
      wanted.current = next; row.open.set(0); row.open.go([1, 1.25]); scene.receive(guest); next();
    }, lost);
    return () => { gone = true; size.disconnect(); scene.leave.delete(lost); wanted.current = () => {}; if (guest) { scene.receive(null); if (scene.gl === g) guest.sheets.free(); } };
  }, [row, sheets]);
  const go = (i: number) => { row.choose(i); theScene?.again(); wanted.current(); const s = sheets[row.chosen]; if (s && s.id !== chosen) onChoose(s.id); };
  useEffect(() => { const i = sheets.findIndex((s) => s.id === chosen); if (i >= 0 && i !== row.chosen) go(i); });
  const settle = () => { row.rest(); go(row.chosen); };
  // The finer picture of the chosen sheet, once it stands.
  useEffect(() => { const id = setTimeout(() => wanted.current(), 700); return () => clearTimeout(id); }, [chosen]);
  useEffect(() => {
    const el = box.current!; const on = (e: WheelEvent) => { e.preventDefault(); row.push((Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) / 180); theScene?.again(); clearTimeout(wheel.current); wheel.current = window.setTimeout(settle, 140); wanted.current(); };
    el.addEventListener("wheel", on, { passive: false }); return () => { el.removeEventListener("wheel", on); clearTimeout(wheel.current); };
  });
  const keys = (e: KeyboardEvent) => {
    const to = { ArrowLeft: row.chosen - 1, ArrowUp: row.chosen - 1, ArrowRight: row.chosen + 1, ArrowDown: row.chosen + 1, Home: 0, End: sheets.length - 1, PageUp: row.chosen - 5, PageDown: row.chosen + 5 }[e.key];
    if (to !== undefined) { e.preventDefault(); go(to); } else if (e.key.toLowerCase() === "l" && onList && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); onList(); } else if ((e.key === "Enter" || e.key === " ") && now) { e.preventDefault(); onOpen(now.id); }
  };
  const down = (e: PointerEvent) => { if (e.button) return; hand.current = { x: e.clientX, far: 0 }; e.currentTarget.setPointerCapture(e.pointerId); };
  const move = (e: PointerEvent) => { const h = hand.current; if (!h) return; const by = e.clientX - h.x; h.x = e.clientX; h.far += Math.abs(by); if (h.far > 4) { row.push(-by / (box.current!.clientHeight * .36)); theScene?.again(); wanted.current(); } };
  const up = (e: PointerEvent) => {
    const h = hand.current; hand.current = null; if (!h) return; if (h.far > 4) { settle(); return; }
    const r = box.current!.getBoundingClientRect(), i = row.under((e.clientX - r.left - r.width / 2) / r.height, (r.top + r.height / 2 - e.clientY) / r.height);
    if (i === null) return; if (i === row.chosen) onOpen(sheets[i].id); else go(i);
  };
  return (
    <div ref={box} className="sheets" role="listbox" tabIndex={0} aria-label={label} aria-activedescendant={now ? `sheet-${now.id}` : undefined} onKeyDown={keys} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { hand.current = null; settle(); }}>
      {sheets.map((s, i) => Math.abs(i - index) <= 30 && <span key={s.id} id={`sheet-${s.id}`} role="option" aria-selected={i === index} aria-setsize={sheets.length} aria-posinset={i + 1} className="sheets-heard">{s.name}{s.says ? `, ${s.says}` : ""}</span>)}
      {now && <p className="sheets-name" aria-hidden="true" key={now.id}><b>{now.name}</b>{now.says && <span>{now.says}</span>}<small>{index + 1} / {sheets.length}</small></p>}
    </div>
  );
}

function Grid({ sheets, picture, chosen, onChoose, onOpen, onList, label }: SheetsProps) {
  const columns = useRef<HTMLUListElement>(null);
  const keys = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key.toLowerCase() === "l" && onList && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); onList(); return; }
    const all = [...columns.current!.querySelectorAll("button")], at = all.indexOf(document.activeElement as HTMLButtonElement), wide = all.filter((b) => b.offsetTop === all[0]?.offsetTop).length;
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, ArrowUp: at - wide, ArrowDown: at + wide, Home: 0, End: all.length - 1 }[e.key]; if (to === undefined || at < 0) return;
    e.preventDefault(); all[Math.max(0, Math.min(all.length - 1, to))].focus();
  };
  return <ul ref={columns} className="sheets-grid" aria-label={label} onKeyDown={keys}>{sheets.map((s) => <li key={s.id}><button type="button" tabIndex={s.id === (chosen ?? sheets[0]?.id) ? 0 : -1} aria-current={s.id === chosen || undefined} onFocus={() => onChoose(s.id)} onClick={() => onOpen(s.id)}><Page sheet={s} picture={picture} /><b>{s.name}</b>{s.says && <span>{s.says}</span>}</button></li>)}</ul>;
}
/** A picture of the grid: drawn when it comes near the window, let go when it is far away again. */
function Page({ sheet, picture }: { sheet: Sheet; picture: SheetsProps["picture"] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = canvas.current!; let here = false;
    const see = new IntersectionObserver(([e]) => { here = e.isIntersecting; if (!here) { c.width = c.height = 1; return; } void picture(sheet, SMALL).catch(orElse(null, "the sheet stays blank with its name")).then((p) => { if (!here || !p) return; c.width = p.width; c.height = p.height; c.getContext("2d")!.drawImage(p, 0, 0); }); }, { rootMargin: "200px" });
    see.observe(c); return () => { here = false; see.disconnect(); c.width = c.height = 1; };
  }, [sheet, picture]);
  return <canvas ref={canvas} />;
}
