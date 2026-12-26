import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { type Place, inView, thin } from "./marksLogic";
import "./marks.css";

/** The line lies over the right edge of the box, wherever its own frame of reference is. */
function lay(line: HTMLElement | null, box: HTMLElement): void {
  if (!line?.offsetParent) return;
  const r = box.getBoundingClientRect(), o = line.offsetParent.getBoundingClientRect();
  for (const [name, px] of [["top", r.top - o.top], ["right", o.right - Math.min(r.right, innerWidth)], ["high", box.clientHeight]] as const) line.style.setProperty(`--marks-${name}`, `${px}px`);
}

/** Where a part begins. In a piece of a long chat that rests (Transcript.tsx) it is reckoned by its place among its neighbours: asked for exactly, the browser would lay out the whole chat. */
function topOf(e: HTMLElement): number {
  const rests = e.closest<HTMLElement>("[data-rests]");
  if (!rests) return e.getBoundingClientRect().top;
  const r = rests.getBoundingClientRect();
  return r.top + r.height * [...rests.children].indexOf(e) / rests.children.length;
}

/** A thin line at the edge of something long to read, with a mark for each of its parts: the questions of a chat, the chapters of a report. A mark says its name when the pointer or the keyboard
 *  is on it, and a press goes there. It is there only when there are `least` parts and the whole is longer than two and a half windows; it looks again only when the length has been still for a moment. */
export function Marks({ view, what, label, least, onGo }: { /** The box that scrolls. */ view: RefObject<HTMLElement | null>; what: string; label: string; least: number; /** Told before the box is moved. */ onGo?: () => void }) {
  const [places, setPlaces] = useState<Place[]>([]), [now, setNow] = useState(0), [host, setHost] = useState<HTMLElement | null>(null);
  const line = useRef<HTMLElement>(null), kept = useRef<Place[]>([]), parts = useRef<HTMLElement[]>([]);
  useEffect(() => {
    const box = view.current, inner = box?.firstElementChild;
    if (!box || !inner) return;
    setHost(box.parentElement);
    let timer: ReturnType<typeof setTimeout> | undefined, frame = 0;
    const follow = () => { frame = 0; if (kept.current.length) setNow(inView(kept.current, box.scrollTop / box.scrollHeight, box.clientHeight / box.scrollHeight)); };
    const measure = () => {
      const all = box.clientHeight && box.scrollHeight > box.clientHeight * 2.5 ? thin([...box.querySelectorAll<HTMLElement>(what)], 60) : [];
      const top = box.getBoundingClientRect().top - box.scrollTop, next = all.length < least ? [] : all.map((e) => ({ at: (topOf(e) - top) / box.scrollHeight, name: (e.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 90) || label }));
      parts.current = all; kept.current = next;
      setPlaces((was) => (was.length === next.length && was.every((p, i) => p.name === next[i].name && Math.abs(p.at - next[i].at) < .002) ? was : next));
      lay(line.current, box);
      follow();
    };
    const soon = () => { clearTimeout(timer); timer = setTimeout(measure, 400); };
    const moved = () => { frame ||= requestAnimationFrame(follow); };
    const sizes = new ResizeObserver(soon); sizes.observe(box); sizes.observe(inner);
    box.addEventListener("scroll", moved, { passive: true });
    return () => { clearTimeout(timer); cancelAnimationFrame(frame); sizes.disconnect(); box.removeEventListener("scroll", moved); };
  }, [view, what, label, least]);
  // The line is drawn after the first measuring, so it is told its place then.
  useEffect(() => { const box = view.current; if (box) { lay(line.current, box); line.current?.querySelectorAll("button").forEach((b, i) => b.style.setProperty("--at", String(places[i]?.at ?? 0))); } }, [places, view]);
  const go = (i: number) => {
    const box = view.current, part = parts.current[i];
    if (!box || !part?.isConnected) return;
    onGo?.();
    box.scrollTo({ top: box.scrollTop + part.getBoundingClientRect().top - box.getBoundingClientRect().top - 24, behavior: "auto" });
    setNow(i);
  };
  if (!host || places.length === 0) return null;
  return createPortal(
    <nav ref={line} className="marks" aria-label={label} data-added="" onKeyDown={(e) => {
      const to = e.key === "ArrowDown" ? Math.min(now + 1, places.length - 1) : e.key === "ArrowUp" ? Math.max(now - 1, 0) : e.key === "Home" ? 0 : e.key === "End" ? places.length - 1 : null;
      if (to === null) return;
      e.preventDefault(); e.stopPropagation(); go(to); line.current?.querySelectorAll("button")[to]?.focus({ preventScroll: true });
    }}>
      {places.map((p, i) => <button key={i} type="button" aria-current={i === now || undefined} tabIndex={i === now ? 0 : -1} onClick={() => go(i)}><span className="marks-name">{p.name}</span></button>)}
    </nav>, host);
}
