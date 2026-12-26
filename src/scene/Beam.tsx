import { useLayoutEffect, useRef } from "react";
import { clock, type Moving, watch } from "./clock";
import { asked } from "./engine";
import { motionNow } from "../motion";
import { band, evenly, places, round } from "./path";
import "./scene.css";

const ROUND = 6600; // milliseconds

/** The light that runs round the frame while the AI works. It lies in the same box as the drawing of the frame and follows its line: `path`, or by itself the
 *  `[data-outline]` beside it (src/shell/Outline.tsx). Colour: `--light`. A cone of light turns in a box cut to nothing but the line, at a pace that carries its tip
 *  along the line evenly: two animations of a transform, whatever the shape, and the page itself does nothing for them. (Twenty-four small pieces, each with its own
 *  animation, halved the pace of the page in WebKit.) Standing still ("calm", "off", less motion) the whole line is lit thinly instead. */
export function Beam({ running, path, motion = asked() }: { running: boolean; path?: string; motion?: "full" | "calm" | "off" }) {
  const box = useRef<HTMLDivElement>(null), stands = motion !== "full" || motionNow() !== "full";
  useLayoutEffect(() => {
    const el = box.current!, line = el.querySelector("path")!, open = el.querySelector<HTMLElement>("div"), cone = el.querySelector("i"), tip = el.querySelector("b"), near = el.parentElement!;
    if (!running) return;
    watch();
    let runs: Animation[] = [], begun = performance.now(), drawn = "";
    const shape = () => {
      const d = path ?? near.querySelector("[data-outline]")?.getAttribute("d"), w = near.offsetWidth, h = near.offsetHeight;
      if (!d || d === drawn || !w || !h) return;
      drawn = d; line.setAttribute("d", d);
      if (!open || !cone || !tip) return;
      const way = places(d), { turn, place } = round(evenly(way), w, h), gone = (performance.now() - begun) % ROUND, side = Math.ceil(Math.hypot(w, h)) + 8, how = { duration: ROUND, iterations: Infinity, easing: "linear" };
      open.style.clipPath = band(way, 1, 2);
      Object.assign(cone.style, { width: `${side}px`, height: `${side}px`, left: `${(w + 4 - side) / 2}px`, top: `${(h + 4 - side) / 2}px` });
      for (const a of runs) a.cancel();
      runs = [cone.animate(turn, how), tip.animate(place, how)];
      for (const a of runs) { a.currentTime = gone; if (!clock.watched) a.pause(); }
    };
    shape(); near.addEventListener("lios-outline", shape);
    const fade = el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: motion === "off" ? 0 : 450, fill: "both", easing: "ease-out" });
    const part: Moving = { away: () => runs.forEach((a) => a.pause()), back: () => runs.forEach((a) => a.play()) };
    clock.heed(part);
    return () => {
      clock.drop(part); near.removeEventListener("lios-outline", shape); fade.cancel();
      const end = el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: motion === "off" ? 0 : 350, easing: "ease-out" }), old = runs;
      end.onfinish = () => old.forEach((a) => a.cancel());
    };
  }, [running, path, motion, stands]);
  return (
    <div ref={box} className="beam" aria-hidden="true">
      <svg focusable="false"><path className={stands ? undefined : "unseen"} /></svg>
      {!stands && <><div><i /></div><b /></>}
    </div>
  );
}
