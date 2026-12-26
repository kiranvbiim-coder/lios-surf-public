/** F67: the tour on the real screens. A card at the side; it can be stopped, gone on with later, and jumped about in. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../kit/parts";
import { useWish } from "../shell/wish";
import { useControl } from "../control";
import { ux } from "../uxText";
import { CHAPTERS, EXAMPLES, IDEAS, keepAt, leftAt, safetySays, type Example, type Place } from "./chapters";
import { corner, type Box } from "./place";
import "./tour.css";

export function Tour({ show, start }: { show: (place: Place) => void; /** Makes the folder of an example, opens it and puts the request in the box; nothing is sent. */ start: (example: Example) => void }) {
  const [at, setAt] = useState<number | null>(null), { paused, permission, level } = useControl();
  useWish("tour", (what) => { const from = what === "examples" ? CHAPTERS.length : leftAt(); setAt(from); keepAt(from); });
  const card = useRef<HTMLElement | null>(null), [spot, setSpot] = useState<{ card: { left: number; top: number }; lit: Box | null } | null>(null);
  const open = at !== null;
  useEffect(() => {
    if (!open) return;
    // Escape closes it from anywhere; a sheet or a menu over the window has the key first.
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector(".k-sheet-back, .nl-menu")) setAt(null); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [open]);
  useLayoutEffect(() => {
    if (at === null) return setSpot(null);
    const shown = (selector: string): Box | null => { const b = document.querySelector(selector)?.getBoundingClientRect(); return b && b.width > 0 && b.height > 0 ? { left: b.left, top: b.top, width: b.width, height: b.height } : null; };
    const measure = () => {
      const me = card.current;
      if (!me) return;
      const covered = document.querySelector(".k-sheet-back") !== null;
      const lit = covered ? null : (CHAPTERS[at]?.at ?? IDEAS).map(shown).find(Boolean) ?? null;
      const next = { card: corner({ width: me.offsetWidth, height: me.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }, lit, [shown(IDEAS[0]), shown(".rail .composer")].filter((b): b is Box => b !== null)), lit };
      setSpot((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
    };
    measure();
    // The screen under it moves and changes; looked at again a few times a second while the tour is up.
    const look = setInterval(measure, 300);
    return () => clearInterval(look);
  }, [at]);
  if (at === null) return null;
  const go = (n: number) => { setAt(n); keepAt(n); };
  const chapter = CHAPTERS[at];
  return (
    <>
    {spot?.lit && <span className="tour-lit" aria-hidden="true" style={{ left: spot.lit.left - 6, top: spot.lit.top - 6, width: spot.lit.width + 12, height: spot.lit.height + 12 }} />}
    <div ref={(el) => { card.current = el; }} className="tour-card" role="dialog" aria-label="The tour" data-testid="tour" style={spot?.card}>
      <ol aria-label="Chapters">
        {[...CHAPTERS.map((c) => c.title), "Examples"].map((t, i) => <li key={t}><button type="button" aria-label={`${i + 1}. ${t}`} title={t} aria-current={i === at ? "step" : undefined} onClick={() => go(i)}>{i + 1}</button></li>)}
      </ol>
      <div className="tour-say">
        <small>{at + 1} of {CHAPTERS.length + 1} · {chapter?.title ?? "Examples"}</small>
        {chapter ? <>
          <div className="tour-head"><span className="tour-figure" aria-hidden="true" /><h2>{chapter.head}</h2></div><p>{chapter.id === "safety" ? safetySays(paused, permission, level, ux.actsOnItsOwn) : chapter.says}</p>
          <Button onClick={() => show(chapter.id)}>{chapter.button}</Button>
        </> : <>
          <h2>Start with one of these.</h2><p>Each makes a new folder with made-up files in your Documents and puts the request in the box. Read it, change it, then send it.</p>
          {EXAMPLES.map((e) => <Button key={e.title} onClick={() => { setAt(null); start(e); }}>{e.title}</Button>)}
        </>}
      </div>
      <div className="tour-go">
        <Button quiet disabled={at === 0} onClick={() => go(at - 1)}>Back</Button>
        {at < CHAPTERS.length && <Button main onClick={() => go(at + 1)}>Next</Button>}
        <Button quiet onClick={() => setAt(null)}>{at < CHAPTERS.length ? "Stop here" : "Finish"}</Button>
      </div>
    </div>
    </>
  );
}
