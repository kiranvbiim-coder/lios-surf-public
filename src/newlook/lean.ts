/** Home answers the mouse, as in the design: the surfer drifts a little against it and a button leans toward it.
 *  Decoration only: nothing waits for it, and it is off with less movement. */
export function lean() {
  let button: HTMLElement | null = null, frame = 0, last: PointerEvent;
  addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    last = e;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const e = last; // the newest place of the mouse, not the first one of this frame
      const still = ["calm", "off"].includes(document.documentElement.dataset.motion ?? "") || matchMedia("(prefers-reduced-motion: reduce)").matches;
      const home = document.querySelector<HTMLElement>(".home[data-on]");
      const over = still ? null : (e.target as Element).closest?.<HTMLElement>(".home button, .frame[data-view=home] .rail .composer button, .nl-search, .nl-menu-button") ?? null;
      if (button && button !== over) button.style.translate = "";
      button = over;
      if (over) { const r = over.getBoundingClientRect(); over.style.translate = `${(e.clientX - r.left - r.width / 2) * .06}px ${(e.clientY - r.top - r.height / 2) * .12}px`; }
      if (home && !still) { home.style.setProperty("--px", String(e.clientX / innerWidth - .5)); home.style.setProperty("--py", String(e.clientY / innerHeight - .5)); }
    });
  }, { passive: true });
}
