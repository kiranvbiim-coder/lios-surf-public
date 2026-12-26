import { useLayoutEffect, useRef } from "react";
import { framePath } from "./framePath";

/** Draws the frame behind the work and keeps it on its size, on its tabs and on what sits in its lower edge. The numbers go straight to the drawing, never
 *  through React, so a dragged edge costs one line. `[data-outline]` is the line itself, for whoever lets something run along it; `lios-outline` tells it changed. */
export function FrameLine({ seat }: { seat: boolean }) {
  const svg = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    const el = svg.current!, stage = el.parentElement!, tabs = stage.querySelector<HTMLElement>(".stage-bar")!, dock = seat ? stage.querySelector<HTMLElement>(".dock-hud") : null;
    const draw = () => {
      const w = stage.offsetWidth, h = stage.offsetHeight;
      if (!w || !h) return;
      const d = framePath({ w, h, tabs: tabs.offsetLeft + tabs.offsetWidth, drop: 44, seat: dock ? { w: dock.offsetWidth + 12, h: 52 } : null });
      el.setAttribute("viewBox", `0 0 ${w} ${h}`);
      for (const path of el.querySelectorAll("path")) path.setAttribute("d", d);
      stage.dispatchEvent(new CustomEvent("lios-outline", { bubbles: true, detail: { d, w, h } }));
    };
    draw();
    const watch = new ResizeObserver(draw);
    for (const part of [stage, tabs, dock]) if (part) watch.observe(part);
    return () => watch.disconnect();
  }, [seat]);
  return (
    <svg ref={svg} className="outline" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="edge-of-light" x1=".78" y1="0" x2=".15" y2="1"><stop className="edge-hot" offset="0" /><stop className="edge-lit" offset=".16" /><stop className="edge-dim" offset=".45" /><stop className="edge-dim" offset="1" /></linearGradient>
        <radialGradient id="glow-of-light" cx=".78" cy="0" r=".75"><stop className="glow-lit" offset="0" /><stop className="glow-none" offset="1" /></radialGradient>
      </defs>
      <path className="outline-ground" /><path className="outline-glow" /><path className="outline-edge" data-outline="" />
    </svg>
  );
}
