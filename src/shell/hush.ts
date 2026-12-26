/** Keys that were meant for the search must not land in what gets the keyboard after it: a word half typed when a question comes up would end in the message box, its Enter would send that. */
let stop: (() => void) | null = null;
function listen(takes: (e: KeyboardEvent) => boolean, ends: (stop: () => void) => () => void, whole = false): void {
  stop?.();
  const on = (e: KeyboardEvent) => { if (takes(e)) { e.preventDefault(); e.stopImmediatePropagation(); } };
  const over = ends(() => stop?.());
  // Words that come without a key of their own: said aloud, or put together by the system.
  const said = (e: Event) => { if (whole) e.preventDefault(); };
  window.addEventListener("keydown", on, true); window.addEventListener("beforeinput", said, true);
  stop = () => { window.removeEventListener("keydown", on, true); window.removeEventListener("beforeinput", said, true); over(); stop = null; };
}
/** Takes every key until none came for `ms`: then the person has seen what came up. */
export function hushTyping(ms = 700): void {
  let timer: ReturnType<typeof setTimeout>, end = () => {};
  const again = () => { clearTimeout(timer); timer = setTimeout(end, ms); };
  listen(() => { again(); return true; }, (done) => { end = done; again(); return () => clearTimeout(timer); }, true);
}
/** Takes the repeats of the key that is held down right now; its next own press counts again. */
export function hushHeld(key: string): void {
  listen((e) => { if (e.key === key && e.repeat) return true; stop?.(); return false; }, (done) => { const up = (e: KeyboardEvent) => { if (e.key === key) done(); }; window.addEventListener("keyup", up, true); return () => window.removeEventListener("keyup", up, true); });
}
