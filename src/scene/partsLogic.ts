/** Helpers as the parts of one thing. While they work the parts stand apart; what is finished goes back to its place; when all are back the thing is whole. Numbers only. */
export type PartState = "working" | "waiting" | "done" | "stopped" | "failed" | "stuck";
export interface Part { id: string; name: string; status: PartState; /** What it does now, or how it ended: one short line. */ what?: string }
export interface Placed extends Part { /** How far from its place in the sphere, in pixels. */ x: number; y: number; home: boolean; /** Its name stands above the axis or below. */ above: boolean; slab: Slab; /** The middle of its piece in the whole sphere. */ middle: number }
export const MOST = 8;
/** The sphere of the scene, cut across its axis into slabs: one for each helper, and one in the middle for the task itself. Seen a little from the side: a cut face is so narrow. */
export const BALL = 96, NARROW = .34;
const ALONG = Math.sqrt(1 - NARROW * NARROW);
export interface Slab { /** Its outline, and its cut face: where it is and how large. */ outline: string; face: { x: number; r: number }; /** The largest half height. */ tall: number }
/** The piece of the sphere between two places of the axis (-1 to 1), drawn where it belongs in the whole. */
export function slab(from: number, to: number): Slab {
  const radius = (t: number) => Math.sqrt(Math.max(0, 1 - t * t)), dots: [number, number][] = [];
  for (let i = 0; i <= 12; i++) { const t = from + (to - from) * i / 12, r = radius(t) * BALL; for (let k = 0; k < 48; k++) { const a = k * Math.PI / 24; dots.push([t * BALL * ALONG + Math.cos(a) * r * NARROW, Math.sin(a) * r]); } }
  // A piece of a sphere has no hollows: its outline is the rubber band round its dots.
  dots.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (all: [number, number][]) => { const out: [number, number][] = []; for (const p of all) { while (out.length > 1) { const [a, b] = out.slice(-2); if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break; out.pop(); } out.push(p); } return out.slice(0, -1); };
  const band = [...half(dots), ...half([...dots].reverse())];
  return { outline: `M${band.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" L")} Z`, face: { x: to * BALL * ALONG, r: radius(to) * BALL }, tall: Math.max(radius(from), radius(to), from * to <= 0 ? 1 : 0) * BALL };
}

/** Where each part stands in a box so wide. What is done stands in its place in the sphere; the others stand out along the axis, in the same order. `more`: how many are not
 *  drawn; the list has them all. */
export function apart(parts: Part[], width: number): { placed: Placed[]; core: Slab; more: number; whole: boolean; /** How steep the axis is: flatter when it is long, so that all keep their room in the height. */ tilt: number } {
  const rank = (p: Part) => p.status === "done" ? 1 : 0, few = parts.length <= MOST ? parts : parts.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i).slice(0, MOST).sort((a, b) => a.i - b.i).map((x) => x.p);
  const left = Math.ceil(few.length / 2), slabs = few.length + 1, side = Math.max(left, few.length - left), room = width / 2 - 84, tilt = Math.min(.2, 40 / Math.max(1, room)), cut = (i: number) => -1 + 2 * i / slabs;
  return {
    tilt, more: parts.length - few.length, whole: few.length > 0 && few.every((p) => p.status === "done"), core: slab(cut(left), cut(left + 1)),
    placed: few.map((p, i) => {
      const before = i < left, own = before ? i : i + 1, n = before ? left - i : i - left + 1, home = p.status === "done", piece = slab(cut(own), cut(own + 1)), middle = (cut(own) + cut(own + 1)) / 2 * BALL * ALONG;
      // Out: evenly from beside the sphere to the end of the box.
      const x = home ? 0 : (before ? -1 : 1) * Math.min(room, BALL * .62 + n * Math.min(150, (room - BALL * .62) / side)) - middle;
      return { ...p, x, y: (x + middle) * tilt - (home ? middle * tilt : 0), home, above: n % 2 === (before ? 1 : 0), slab: piece, middle };
    }),
  };
}
/** The whole as one sentence, for who hears the screen. */
export const inWords = (parts: Part[]): string => { const n = (s: PartState[]) => parts.filter((p) => s.includes(p.status)).length, work = n(["working", "stuck"]), wait = n(["waiting"]), done = n(["done"]), not = n(["failed", "stopped"]); return [work && `${work} working`, wait && `${wait} waiting`, done && `${done} done`, not && `${not} not finished`].filter(Boolean).join(", "); };
