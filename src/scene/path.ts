/** A closed line as places along it, near enough to each other that it is straight between them. */
export interface Way { x: number[]; y: number[] }
/** The places of a drawn line (`M L H V C A Z` with whole coordinates, arcs of a circle: what src/shell/framePath.ts writes). Read here and not asked from the browser:
 *  WebKit walks the whole line again for each `getPointAtLength`, 30 milliseconds for one frame, just when the person has pressed Enter or Yes. */
export function places(d: string): Way {
  const x: number[] = [], y: number[] = [], words = d.match(/[a-z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/gi) ?? []; let i = 0, act = "";
  const next = () => Number(words[i++]), put = (a: number, b: number) => { const n = x.length - 1; if (n < 0 || Math.hypot(a - x[n], b - y[n]) > .01) { x.push(a); y.push(b); } };
  while (i < words.length) {
    if (/[a-z]/i.test(words[i])) act = words[i++];
    const X = x[x.length - 1], Y = y[y.length - 1];
    if (act === "Z") { put(x[0], y[0]); continue; }
    if (act === "H") put(next(), Y); else if (act === "V") put(X, next());
    else if (act === "M" || act === "L") put(next(), next());
    else if (act === "C") { const [a, b, c, e, g, h] = [next(), next(), next(), next(), next(), next()]; for (let k = 1; k <= 20; k++) { const t = k / 20, u = 1 - t, q = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]; put(q[0] * X + q[1] * a + q[2] * c + q[3] * g, q[0] * Y + q[1] * b + q[2] * e + q[3] * h); } }
    else if (act === "A") {
      const r = next(); next(); next(); const large = next(), sweep = next(), a = next(), b = next(), dx = a - X, dy = b - Y, far = Math.hypot(dx, dy);
      if (r <= 0 || !far) { put(a, b); continue; }
      const R = Math.max(r, far / 2), up = Math.sqrt(Math.max(0, R * R - far * far / 4)) * (large === sweep ? -1 : 1), cx = X + dx / 2 - dy / far * up, cy = Y + dy / 2 + dx / far * up, from = Math.atan2(Y - cy, X - cx); let turn = Math.atan2(b - cy, a - cx) - from;
      if (sweep && turn < 0) turn += 2 * Math.PI; if (!sweep && turn > 0) turn -= 2 * Math.PI;
      for (let k = 1; k <= 12; k++) put(cx + R * Math.cos(from + turn * k / 12), cy + R * Math.sin(from + turn * k / 12));
    } else throw new Error(`a line this cannot read: ${act}`);
  }
  return { x, y };
}
/** The same line in steps of one length. */
export function evenly({ x, y }: Way, every = 12): Way {
  const far = [0]; for (let i = 1; i < x.length; i++) far.push(far[i - 1] + Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1]));
  const whole = far[far.length - 1], n = Math.max(2, Math.ceil(whole / every)), way: Way = { x: [], y: [] };
  for (let i = 0, k = 1; i <= n; i++) { const at = whole * i / n; while (k < far.length - 1 && far[k] < at) k++; const t = (at - far[k - 1]) / (far[k] - far[k - 1] || 1); way.x.push(x[k - 1] + (x[k] - x[k - 1]) * t); way.y.push(y[k - 1] + (y[k] - y[k - 1]) * t); }
  return way;
}
/** The line as a band, `wide` to each side, for `clip-path`; `out`: how far the clipped box reaches beyond the line's own. No picture has to be made for it. */
export function band({ x, y }: Way, wide: number, out: number): string {
  const n = x.length - 1, side = (s: number) => Array.from({ length: n + 1 }, (_, i) => {
    const b = i === 0 ? n - 1 : i - 1, a = i === n ? 1 : i + 1, d1 = Math.hypot(x[i] - x[b], y[i] - y[b]) || 1, d2 = Math.hypot(x[a] - x[i], y[a] - y[i]) || 1, dx = (x[i] - x[b]) / d1 + (x[a] - x[i]) / d2, dy = (y[i] - y[b]) / d1 + (y[a] - y[i]) / d2, l = Math.hypot(dx, dy) || 1;
    return `${(x[i] - dy / l * wide * s + out).toFixed(1)}px ${(y[i] + dx / l * wide * s + out).toFixed(1)}px`;
  });
  return `polygon(${[...side(1), ...side(-1).reverse()].join(",")})`;
}
export type Stop = { offset: number; transform: string };
/** One round along the line, seen from the middle of its box: as a turn (radians, clockwise from above, never leaping), and as the place itself. Stops only where a straight
 *  way between them would be more than `off` wrong. */
export function round({ x, y }: Way, w: number, h: number): { turn: Stop[]; place: Stop[] } {
  const n = x.length - 1, turns: number[] = [];
  for (let i = 0; i <= n; i++) { const a = Math.atan2(x[i] - w / 2, h / 2 - y[i]), before = turns[i - 1] ?? a; turns.push(before + (a - before) - Math.round((a - before) / (2 * Math.PI)) * 2 * Math.PI); }
  const needed = (at: (i: number) => number[], off: number): number[] => {
    const keep = [0]; let from = 0;
    for (let to = 2; to <= n; to++) {
      const a = at(from), b = at(to); let good = true;
      for (let i = from + 1; i < to && good; i++) { const k = (i - from) / (to - from); good = at(i).every((v, j) => Math.abs(a[j] + (b[j] - a[j]) * k - v) < off); }
      if (!good) keep.push(from = to - 1);
    }
    keep.push(n); return keep;
  };
  return {
    turn: needed((i) => [turns[i]], .012).map((i) => ({ offset: i / n, transform: `rotate(${turns[i].toFixed(4)}rad)` })),
    place: needed((i) => [x[i], y[i]], .8).map((i) => ({ offset: i / n, transform: `translate(${x[i].toFixed(1)}px, ${y[i].toFixed(1)}px)` })),
  };
}
