// Where the tour's card stands: in the corner that covers least of what it speaks of and of the other things that must stay readable.
export interface Box { left: number; top: number; width: number; height: number }
const over = (a: Box, b: Box) => Math.max(0, Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top));

/** Corners in the order they are wanted: top right first, as the message box and the ideas stand below. `lit` counts ten times what else is kept clear. */
export function corner(card: { width: number; height: number }, room: { width: number; height: number }, lit: Box | null, clear: readonly Box[], gap = 20, head = 76): { left: number; top: number } {
  const right = Math.max(gap, room.width - card.width - gap), bottom = Math.max(head, room.height - card.height - gap);
  const spots = [{ left: right, top: head }, { left: gap, top: head }, { left: right, top: bottom }, { left: gap, top: bottom }, { left: (room.width - card.width) / 2, top: head }];
  const cost = (spot: { left: number; top: number }) => { const box = { ...spot, ...card }; return (lit ? 10 * over(box, lit) : 0) + clear.reduce((n, c) => n + over(box, c), 0); };
  return spots.reduce((best, spot) => (cost(spot) < cost(best) ? spot : best));
}
