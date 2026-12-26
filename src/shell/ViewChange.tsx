import { quiet } from "../failed";
import { Component, type ReactNode } from "react";
import { boxGlides } from "../chat/boxGlide";
import { motionNow } from "../motion";
import { newLook } from "../newlook/look";

/** What the window shows: the greeting, the conversation alone, or the conversation beside the work. */
export type View = "home" | "talk" | "work";
interface Snap { form: DOMRect | null; talk: DOMRect | null }

const OUT = "cubic-bezier(.25, 1, .5, 1)", INOUT = "cubic-bezier(.76, 0, .24, 1)", AWAY = "cubic-bezier(.32, 0, .67, 0)";
const DOWN = "perspective(1500px) translate3d(0, 330px, -500px) rotateX(64deg)", UP = "perspective(1500px) translate3d(0, 0, 0) rotateX(0deg)";
const q = (sel: string) => document.querySelector<HTMLElement>(sel);
/** The message box that is seen (a second one stands beside a working chat). */
const form = () => [...document.querySelectorAll<HTMLElement>(".rail .composer form")].find((f) => f.offsetParent) ?? null;

const PRESSES = ["pointerdown", "mousedown", "pointerup", "mouseup", "click"];

/** Whether the part of the chat under the pointer is still more than a few points from its place. */
const onItsWay = (at: Element) => {
  const part = at.closest?.(".rail .composer form") ?? (at.closest?.(".rail") ? talk()?.parentElement : null);
  if (!part) return false;
  const { m41, m42 } = new DOMMatrix(getComputedStyle(part).transform);
  return Math.hypot(m41, m42) > 4;
};

const talk = () => q(".chat-open:not([hidden]) .scroll > .col");

/** The passages between the three views. The page is always in its last state at once, so nothing waits: a passage only plays over it (transform and opacity),
 *  the next one starts from where this one is, and any key or press hurries it to its end in a fifth of a second. With "Calm" the views only fade, with "Off" they are there at once. */
export class ViewChange extends Component<{ view: View; children: ReactNode }> {
  private playing: Animation[] = [];
  private leftovers: (() => void)[] = [];
  getSnapshotBeforeUpdate(before: { view: View }): Snap | null {
    if (before.view === this.props.view) return null;
    const f = form();
    return { form: f?.getBoundingClientRect() ?? null, talk: talk()?.getBoundingClientRect() ?? null };
  }
  componentDidMount() { window.addEventListener("keydown", this.land, true); for (const e of PRESSES) window.addEventListener(e, this.hold, true); window.addEventListener("pointerdown", this.land, true); }
  /** While the chat glides beside the work or back, a press in it hits nothing: neither what was there a moment ago nor what comes there. It holds only as long as
   *  the pressed part itself is still on its way (the page beside it takes far longer), and the press hurries it. The keyboard works on. */
  private hold = (e: Event) => {
    if (e.type === "pointerdown") this.held = /^(talk-work|work-talk)$/.test(document.documentElement.dataset.passage ?? "") && onItsWay(e.target as Element);
    // Stop is never held back: whoever hits it means it. It acts at once, for the button may have moved away before the pointer is up.
    if (this.held && e.type === "pointerdown" && (e as PointerEvent).button === 0) (e.target as Element).closest<HTMLElement>("[data-stop]")?.click();
    if (this.held && !(e.type === "click" && (e as MouseEvent).detail === 0)) { e.preventDefault(); e.stopImmediatePropagation(); if (e.type === "pointerdown") this.land(e); if (e.type === "click") this.held = false; }
  };
  private held = false;
  componentWillUnmount() { window.removeEventListener("keydown", this.land, true); window.removeEventListener("pointerdown", this.land, true); for (const e of PRESSES) window.removeEventListener(e, this.hold, true); this.clear(); }
  private land = (e: Event) => { if (!(e instanceof KeyboardEvent && /^(Shift|Meta|Control|Alt)$/.test(e.key))) for (const a of this.playing) a.updatePlaybackRate(6); };
  private clear() { for (const a of this.playing) a.cancel(); this.playing = []; for (const f of this.leftovers) f(); this.leftovers = []; document.documentElement.removeAttribute("data-passage"); }
  private play(el: Element | null, frames: Keyframe[], duration: number, easing: string, delay = 0) { if (el) this.playing.push(el.animate(frames, { duration, delay, easing, fill: "backwards" })); }
  /** A part that goes stays on the screen until it is gone. */
  private go(el: HTMLElement | null, frames: Keyframe[], duration: number, easing: string) {
    if (!el) return;
    el.setAttribute("data-leaving", "");
    const a = el.animate(frames, { duration, easing, fill: "forwards" });
    const off = () => { el.removeAttribute("data-leaving"); a.cancel(); };
    this.playing.push(a); this.leftovers.push(off);
    a.finished.then(off, quiet("the movement was cut short by the next one"));
  }
  componentDidUpdate(before: { view: View }, _: unknown, snap: Snap | null) {
    if (!snap) return;
    const from = before.view, to = this.props.view;
    const home = q(".home"), stage = q(".stage");
    const seen = (el: HTMLElement | null) => (el ? getComputedStyle(el).opacity : "0");
    const was = { home: seen(home), stage: seen(stage) };
    this.clear();
    const motion = motionNow();
    if (motion === "off") return;
    if (motion === "calm") {
      for (const [name, el] of [["home", home], ["work", stage]] as const) if (name === to) this.play(el, [{ opacity: 0 }, { opacity: 1 }], 160, "linear");
      return;
    }
    document.documentElement.setAttribute("data-passage", `${from}-${to}`);
    const parts = home ? [...home.querySelectorAll<HTMLElement>(".home-row")] : [];
    if (from === "home") {
      this.go(home, [{ opacity: was.home, transform: "none" }, { opacity: 0, transform: "translate3d(0, -170px, 0) scale(1.1)" }], 750, AWAY);
      this.play(q(".home-blur"), [{ opacity: 0 }, { opacity: 1 }], 600, "linear");
    }
    if (to === "home") {
      this.play(home, [{ opacity: 0, transform: "translate3d(0, 40px, 0)" }, { opacity: 1, transform: "none" }], 1100, OUT, from === "work" ? 250 : 0);
      parts.forEach((p, i) => this.play(p, [{ opacity: 0, transform: "translate3d(0, 26px, 0)" }, { opacity: 1, transform: "none" }], 1000, OUT, 400 + i * 120));
    }
    const soft = newLook(), aside: Keyframe = { opacity: 0, transform: "translate3d(48px, 0, 0)" }; // the new look: no tilt, a short slide
    if (to === "work" && soft) this.play(stage, [aside, { opacity: 1, transform: "none" }], 260, OUT);
    else if (to === "work") {
      const wait = from === "home" ? 420 : 0;
      this.play(stage, [{ transform: DOWN }, { transform: UP }], 1700, OUT, wait);
      this.play(stage, [{ opacity: 0 }, { opacity: 1 }], 500, "ease-out", wait);
    }
    // Its words go at once where the chat's words come over them; the frame itself goes on its way.
    if (from === "work" && to === "talk") for (const part of stage?.querySelectorAll<HTMLElement>(":scope > :not(.outline, .beam)") ?? []) this.go(part, [{ opacity: 1 }, { opacity: 0, offset: .12 }, { opacity: 0 }], 1000, "linear");
    if (from === "work" && soft) this.go(stage, [{ opacity: was.stage, transform: "none" }, aside], 220, AWAY);
    else if (from === "work") this.go(stage, [{ opacity: was.stage, transform: UP }, { opacity: 0, transform: "perspective(1500px) translate3d(0, 200px, -500px) rotateX(38deg)" }], 1000, INOUT);

    // The conversation moves aside for the work, or back to the middle: whole and in full ink, from where it was read. It moves with its scrolling box: moved inside
    // it, that box would cut the words off.
    const words2 = talk(), here = words2?.getBoundingClientRect();
    if (words2 && here && snap.talk && (from === "talk" && to === "work" || from === "work" && to === "talk")) this.play(words2.parentElement, [{ transform: `translate3d(${snap.talk.left - here.left}px, 0, 0)` }, { transform: "none" }], 900, OUT);

    // The message box goes to its new place: the box itself by its corner, its buttons by their own way, and the old glass shrinks after it and is gone.
    const f = form(), now = f?.getBoundingClientRect();
    // The new look: it simply stands where it goes; a long glide would carry it over the opened panel.
    if (f && now && snap.form && !soft) {
      const s = 1350, late = to === "work" ? 220 : 0;
      this.play(f, [{ transform: `translate3d(${snap.form.left - now.left}px, ${snap.form.bottom - now.bottom}px, 0)` }, { transform: "none" }], s, INOUT, late);
      boxGlides(this.playing.at(-1)!, f, snap.form, now);
      const glass = f.parentElement?.querySelector<HTMLElement>(".composer-ghost");
      if (glass) {
        const grow = snap.form.width / now.width;
const old = `translate3d(${snap.form.left - now.left}px, ${snap.form.bottom - now.bottom}px, 0) scale(${grow}, ${snap.form.height / now.height})`;
        this.play(glass, [{ opacity: 1, transform: old }, { opacity: 0, transform: old }], 240, "ease-out");
      }
    }
    const mine = this.playing;
    void Promise.allSettled(mine.map((a) => a.finished)).then(() => { if (this.playing === mine) this.clear(); });
  }
  render() { return this.props.children; }
}
