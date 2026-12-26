/** One clock for everything that moves. It sleeps when nothing asks for a picture, and when nobody looks: window hidden or behind another.
 *  A part answers each tick with what it needs next: every picture, 30 a second, or nothing more. */
export type Need = "full" | "half" | "sleep";
export interface Moving {
  /** `dt` in seconds since its last tick, at most a twentieth. */
  tick?(dt: number): Need;
  /** Nobody looks any more: be at the end of the way. */
  away?(): void;
  back?(): void;
}
interface Ears { raf(f: (now: number) => void): number; cancel(id: number): void; later(f: () => void, ms: number): number; clear(id: number): void }
const browser: Ears = { raf: (f) => requestAnimationFrame(f), cancel: (id) => cancelAnimationFrame(id), later: (f, ms) => window.setTimeout(f, ms), clear: (id) => clearTimeout(id) };

export class Clock {
  private parts = new Map<Moving, { need: Need; last: number }>(); private frame = 0; private timer = 0; private seen = true;
  /** How many pictures it has asked for: a test and the practice page read it. */
  ticks = 0;
  constructor(private ears: Ears = browser) {}
  get asleep(): boolean { return !this.frame && !this.timer; }
  /** Begin, or go on. */
  wake(part: Moving): void {
    const known = this.parts.get(part);
    if (known && known.need !== "sleep") { known.need = "full"; } else this.parts.set(part, { need: "full", last: 0 });
    if (this.timer) { this.ears.clear(this.timer); this.timer = 0; }
    this.ask();
  }
  /** Only tell it when nobody looks, and when somebody does again: for what moves by itself. */
  heed(part: Moving): void { if (!this.parts.has(part)) this.parts.set(part, { need: "sleep", last: 0 }); if (!this.seen) part.away?.(); }
  drop(part: Moving): void { this.parts.delete(part); if (![...this.parts.values()].some((p) => p.need !== "sleep")) this.stop(); }
  look(seen: boolean): void {
    if (seen === this.seen) return;
    this.seen = seen;
    if (!seen) { this.stop(); for (const part of this.parts.keys()) part.away?.(); } else { for (const [part, p] of this.parts) { p.last = 0; part.back?.(); } if ([...this.parts.values()].some((p) => p.need !== "sleep")) this.ask(); }
  }
  get watched(): boolean { return this.seen; }
  private stop() { if (this.frame) this.ears.cancel(this.frame); if (this.timer) this.ears.clear(this.timer); this.frame = this.timer = 0; }
  private ask() { if (this.seen && !this.frame && !this.timer) this.frame = this.ears.raf(this.run); }
  private run = (now: number) => {
    this.frame = 0; this.ticks++;
    for (const [part, p] of [...this.parts]) {
      if (p.need === "sleep" || !this.parts.has(part) || p.need === "half" && p.last && now - p.last < 28) continue;
      const gap = p.last ? now - p.last : 1000 / 60;
      p.last = now; p.need = part.tick!(Math.min(gap / 1000, .05));
      if (p.need === "sleep") p.last = 0;
    }
    const needs = [...this.parts.values()].map((p) => p.need);
    if (needs.includes("full")) this.ask();
    else if (needs.includes("half")) this.timer = this.ears.later(() => { this.timer = 0; this.ask(); }, 22); // the next picture after it is the second one at 60 a second
  };
}

export const clock = new Clock();
let ears = false;
/** `always` keeps it running in a window without the keyboard: practice page and tests only. */
export function watch(always = false): void {
  if (ears) return;
  ears = true;
  const say = () => clock.look(!document.hidden && (always || document.hasFocus()));
  document.addEventListener("visibilitychange", say); window.addEventListener("focus", say); window.addEventListener("blur", say);
  say();
}
