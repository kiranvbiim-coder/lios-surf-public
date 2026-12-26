/** Where a list opens: under its button, or above it where there is more room; never wider than the window and never out of it. */
export function place(under: HTMLElement, least: number, most = 380) {
  const r = under.getBoundingClientRect(), below = window.innerHeight - r.bottom - 12, above = r.top - 12 - (document.querySelector<HTMLElement>(".titlebar")?.offsetHeight ?? 0);
  const up = below < 260 && above > below;
  const width = Math.min(Math.max(r.width, least), window.innerWidth - 16);
  const left = r.left + r.width / 2 > window.innerWidth / 2 ? r.right - width : r.left;
  return { width, left: Math.max(8, Math.min(left, window.innerWidth - width - 8)), maxHeight: Math.min(most, up ? above : below), ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) };
}
/** Keeps an open list at its button while the page under it still comes to rest, scrolls or changes its size; `gone` when the button has left the window. Gives back how to stop.
 *  It looks only until the button has stood still for half a second, and again after each scroll. */
export function follow(box: HTMLElement, under: HTMLElement, least: number, gone: () => void): () => void {
  let before = "", still = 0, frame = 0, seen = false;
  const look = () => {
    const r = under.getBoundingClientRect(), now = `${r.left} ${r.top} ${r.width}`;
    const out = r.bottom < 0 || r.top > window.innerHeight;
    // A page that is only now gliding in begins outside the window: its button has not left, it is still to come.
    if (out && (seen || still >= 29)) return gone();
    seen ||= !out;
    if (now !== before) { before = now; still = 0; const at = place(under, least); for (const side of ["top", "bottom", "left", "width", "maxHeight"] as const) box.style[side] = side in at ? `${(at as Record<string, number>)[side]}px` : ""; }
    if (++still < 30) frame = requestAnimationFrame(look);
  };
  const again = (e: Event) => { if (box.contains(e.target as Node)) return; cancelAnimationFrame(frame); still = 0; frame = requestAnimationFrame(look); };
  look();
  window.addEventListener("scroll", again, true); window.addEventListener("resize", again);
  return () => { cancelAnimationFrame(frame); window.removeEventListener("scroll", again, true); window.removeEventListener("resize", again); };
}
