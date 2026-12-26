/** The frame of the work as one line: a raised part at the left that holds the tabs, a lower edge beside it behind which the light stands, and a seat in the
 *  bottom edge for what the AI does now. Pure numbers in, one path out, for any size. */
export interface Shape { w: number; h: number; /** Where the flat part over the tabs ends. */ tabs: number; /** How far the rest lies under it. */ drop: number; /** The seat, or null when nothing sits there. */ seat: { w: number; h: number } | null; r?: number }

const SLOPE = 52, WALL = 44;
export function framePath({ w, h, tabs, drop, seat, r: wanted = 22 }: Shape): string {
  const n = (x: number) => Math.round(x * 100) / 100;
  const r = Math.max(0, Math.min(wanted, w / 2, (h - drop) / 2));
  const flat = Math.max(r, tabs);
  // No room for the step down: the top edge is straight and as high as the tabs.
  const top = flat + SLOPE + r + 40 > w ? `H${n(w - r)} A${r},${r} 0 0 1 ${n(w)},${r}`
    : `H${n(flat)} C${n(flat + 28)},0 ${n(flat + 24)},${drop} ${n(flat + SLOPE)},${drop} H${n(w - r)} A${r},${r} 0 0 1 ${n(w)},${n(drop + r)}`;
  const half = seat ? Math.min(seat.w / 2, w / 2 - r - WALL) : 0, mid = w / 2;
  const bottom = seat && half > 40
    ? `H${n(mid + half + WALL)} C${n(mid + half + 18)},${n(h)} ${n(mid + half + 26)},${n(h - seat.h)} ${n(mid + half)},${n(h - seat.h)} H${n(mid - half)} C${n(mid - half - 26)},${n(h - seat.h)} ${n(mid - half - 18)},${n(h)} ${n(mid - half - WALL)},${n(h)} ` : "";
  return `M${r},0 ${top} V${n(h - r)} A${r},${r} 0 0 1 ${n(w - r)},${n(h)} ${bottom}H${r} A${r},${r} 0 0 1 0,${n(h - r)} V${r} A${r},${r} 0 0 1 ${r},0 Z`;
}
