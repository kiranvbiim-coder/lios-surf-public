// The files that were made, as a curved row of sheets: where each stands, and which one is meant. Numbers only.
import { Track } from "./pose";

/** One sheet: `turn` along the arc (0 is before the eye), and how much it is the chosen one. */
export interface Stand { index: number; turn: number; chosen: number }
export const ARC = { radius: 6.4, away: 5.1, width: 1.5, height: 1.5 * Math.SQRT2, step: .285, fov: 1.15 };
/** So many pictures are kept at most, and so many sheets stand in the row at once. */
export const KEPT = 24, SEEN = 11;

export class Row {
  /** Which sheet is before the eye, as a number with a fraction while it turns. */
  at: number; private to: number; readonly open = new Track(0);
  constructor(public count: number, chosen = 0) { this.at = this.to = this.clamp(chosen); }
  private clamp = (i: number) => Math.max(0, Math.min(this.count - 1, i));
  get chosen(): number { return Math.round(this.to); }
  get moving(): boolean { return this.at !== this.to || this.open.moving; }
  /** To this sheet. From one end to the other it does not fly past hundreds. */
  choose(i: number): void { this.to = this.clamp(Math.round(i)); if (Math.abs(this.to - this.at) > SEEN) this.at = this.to - Math.sign(this.to - this.at) * SEEN; }
  /** With the wheel or the hand, by parts of a sheet; `rest()` when the hand lets go. */
  push(by: number): void { this.to = Math.max(-.35, Math.min(this.count - .65, this.to + by)); }
  rest(): void { this.to = this.clamp(Math.round(this.to)); }
  finish(): void { this.rest(); this.at = this.to; if (this.open.moving) this.open.set(this.open.goal); }
  step(dt: number): void { const d = this.to - this.at; this.at = Math.abs(d) < .0006 ? this.to : this.at + d * (1 - Math.exp(-dt * 9)); this.open.step(dt); }
  /** Those that can be seen, the farthest first. Closed they stand in a narrow ring, open in the wide row. */
  stands(): Stand[] {
    const first = Math.max(0, Math.ceil(this.at - SEEN / 2)), last = Math.min(this.count - 1, Math.floor(this.at + SEEN / 2)), all: Stand[] = [];
    for (let i = first; i <= last; i++) all.push({ index: i, turn: (i - this.at) * ARC.step, chosen: Math.max(0, 1 - Math.abs(i - this.at)) });
    return all.sort((a, b) => Math.abs(b.turn) - Math.abs(a.turn)).reverse();
  }
  /** The numbers whose pictures are wanted, the nearest first. */
  wanted(): number[] { const c = Math.round(this.at), out: number[] = []; for (let d = 0; out.length < Math.min(KEPT, this.count); d++) for (const i of d ? [c + d, c - d] : [c]) if (i >= 0 && i < this.count && out.length < KEPT) out.push(i); return out; }
  /** Which sheet is under this place (parts of the height from the middle of the window), or null. */
  under(x: number, y: number): number | null {
    for (const s of this.stands()) {
      const side = (k: number) => { const t = s.turn + k * ARC.width / 2 / ARC.radius; return { x: ARC.radius * Math.sin(t) * ARC.fov, z: ARC.away - ARC.radius * (1 - Math.cos(t)) }; }, a = side(-1), b = side(1);
      if (a.z < .3 || b.z < .3) continue;
      const l = a.x / a.z, r = b.x / b.z, z = (a.z + b.z) / 2; if (x >= l && x <= r && Math.abs(y - RAISED * ARC.fov / z) <= ARC.height / 2 * ARC.fov / z) return s.index;
    }
    return null;
  }
}
/** The row stands a little above the middle: its names stand under it. */
export const RAISED = .16;
