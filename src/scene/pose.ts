// What the scene shows in each state, as numbers, and how one picture becomes the next. No WebGL and no React here, so it can be tested.

/** What the AI does. `idle` is an open chat where nothing runs. `sent` is the moment after sending; `work` may follow at any time without cutting the dive short. `paused`: the person stopped the AI; the light goes out and nothing moves. */
export type SceneState = "rest" | "write" | "idle" | "sent" | "work" | "ask" | "done" | "fault" | "paused";
/** Where the camera stands: Home, behind the frame of the work, before the finished thing (only when asked for: the finished sheet normally stands in the frame, beside the chat), before the row of all that was made (Sheets.tsx). */
export type ScenePlace = "home" | "frame" | "result" | "row";
export const STATES: readonly SceneState[] = ["rest", "write", "idle", "sent", "work", "ask", "done", "fault", "paused"];
export const placeOf = (state: SceneState): ScenePlace | null => state === "fault" || state === "done" || state === "paused" ? null : state === "rest" || state === "write" ? "home" : "frame";

/** The body of the frame in CSS pixels of the window: the light stands behind its upper edge, and nothing is drawn under it. */
export interface Cover { x: number; y: number; w: number; h: number; r: number }
export interface Area { x: number; y: number; w: number; h: number }
export interface View { w: number; h: number; cover: Cover | null; /** Where the row of sheets stands. */ area?: Area | null }

/** Every number of a picture. sx, sy, size: the bead, in parts of the window's height from its middle. */
export type Name = "sx" | "sy" | "size" | "bead" | "pitch" | "cx" | "cy" | "cz" | "light" | "run" | "reveal" | "red" | "green" | "blue" | "covered";
export type Pose = Record<Name, number>;
export type Light = readonly [number, number, number];
/** The light a folder can have (SITES-INTO-PRODUCT.md, B; clay is left out: beside amber, "needs your yes", it cannot be told apart surely). The same numbers stand in tokens.css as `--scene-light`. */
export const FAMILIES: Record<string, Light> = { aurora: [.16, .66, .45], violet: [.46, .22, .64], indigo: [.33, .37, .86], rose: [.68, .36, .42], bone: [.60, .585, .51] };
/** These states say something by their light: the same in every family. */
export const LIGHT: Partial<Record<SceneState, Light>> = { ask: [.95, .50, .14], done: [.42, .72, .60], fault: [.30, .33, .345], paused: [.30, .33, .345] };
const POWER: Record<SceneState, number> = { rest: 1, write: 1.04, idle: .95, sent: .95, work: .95, ask: .95, done: 1.12, fault: .34, paused: .1 };
const RUN: Record<SceneState, number> = { rest: 0, write: 0, idle: 0, sent: .85, work: .85, ask: .18, done: 0, fault: 0, paused: 0 };

/** The bead of each place; the frame's follows the frame, whatever the size of the window. */
function beadAt(place: ScenePlace, v: View): { sx: number; sy: number; size: number } {
  const wide = v.w / v.h / 1.6;
  if (place === "home") return { sx: .215 * wide, sy: .135, size: .075 };
  if (place === "row") { const a = v.area ?? { x: 0, y: 0, w: v.w, h: v.h }; return { sx: (a.x + a.w / 2 - v.w / 2) / v.h, sy: (v.h / 2 - a.y - a.h * .17) / v.h, size: .06 * a.h / v.h }; }
  if (place === "result") return { sx: -.02 * wide, sy: .19, size: .085 };
  if (!v.cover) return { sx: .545 * wide, sy: .402, size: .046 };
  const { x, y, w } = v.cover;
  return { sx: (x + w * .788 - v.w / 2) / v.h, sy: (v.h / 2 - y + 14) / v.h, size: 41 / v.h };
}

/** One number on its way: a curve of the fifth order from the present place, speed and pull to the goal, where it stands exactly. A new goal starts from wherever it is. */
export class Track {
  at: number; private v = 0; private a = 0; private c: number[] | null = null; private t = 0; private d = 0; private end: number; private next: [to: number, seconds: number][] = [];
  constructor(at: number) { this.at = this.end = at; }
  get moving(): boolean { return this.c !== null; }
  /** Where it will stand. */
  get goal(): number { return this.next.length ? this.next[this.next.length - 1][0] : this.end; }
  /** Over these places, one after the other. */
  go(...way: [to: number, seconds: number][]): void {
    this.next = way.slice(1);
    const [to, seconds] = way[0], d = Math.max(seconds, 1 / 120), { at: p, v, a } = this, e = to - p - v * d - a * d * d / 2, f = -v - a * d, g = -a;
    this.c = [p, v, a / 2, (10 * e - 4 * f * d + g * d * d / 2) / d ** 3, (-15 * e + 7 * f * d - g * d * d) / d ** 4, (6 * e - 3 * f * d + g * d * d / 2) / d ** 5];
    this.end = to; this.t = 0; this.d = d;
  }
  set(at: number): void { this.at = this.end = at; this.v = this.a = 0; this.c = null; this.next = []; }
  step(dt: number): void {
    if (!this.c) return;
    this.t += dt;
    if (this.t >= this.d) { const over = this.t - this.d, more = this.next; this.set(this.end); if (more.length) { this.go(...more as [[number, number]]); this.step(over); } return; }
    const [p, v, a, j, s, c] = this.c, t = this.t;
    this.at = p + t * (v + t * (a + t * (j + t * (s + t * c))));
    this.v = v + t * (2 * a + t * (3 * j + t * (4 * s + t * 5 * c)));
    this.a = 2 * a + t * (6 * j + t * (12 * s + t * 20 * c));
  }
}

const NAMES: Name[] = ["sx", "sy", "size", "bead", "pitch", "cx", "cy", "cz", "light", "run", "reveal", "red", "green", "blue", "covered"];
/** After this far the numbers of the land lose their fineness: the next change of place is a cross-fade back to the beginning. */
const FAR = 3000;

export class Mover {
  readonly tracks: Record<Name, Track>;
  state: SceneState; place: ScenePlace; view: View; private family: Light;
  constructor(state: SceneState, view: View, place: ScenePlace = placeOf(state) ?? "home", family: Light = FAMILIES.aurora) {
    this.family = family;
    this.state = state; this.place = place; this.view = view;
    const p = this.stand(state, place, place === "home" ? 0 : place === "frame" ? 30 : 44);
    this.tracks = Object.fromEntries(NAMES.map((n) => [n, new Track(p[n])])) as Record<Name, Track>;
    for (const n of NAMES) this.tracks[n].set(p[n]);
  }
  /** The picture as it stands when everything has arrived. */
  private stand(state: SceneState, place: ScenePlace, cz: number): Pose {
    const [red, green, blue] = LIGHT[state] ?? this.family, [pitch, cx, cy] = place === "home" ? [-.015, 0, 3.1] : place === "frame" ? [-.05, -1.5, 3.5] : place === "row" ? [-.02, 1.6, 3.2] : [0, 1.2, 2.7];
    return { ...beadAt(place, this.view), bead: 1, pitch, cx, cy, cz, light: POWER[state], run: RUN[state], reveal: 1, red, green, blue, covered: place === "frame" ? 1 : 0 };
  }
  get moving(): boolean { return NAMES.some((n) => this.tracks[n].moving); }
  /** Something else is on its way than the light in the land. */
  get camera(): boolean { return NAMES.some((n) => n !== "run" && this.tracks[n].moving); }
  get pose(): Pose { return Object.fromEntries(NAMES.map((n) => [n, this.tracks[n].at])) as Pose; }
  /** At the end at once: for a window nobody looks at, and for "Calm". */
  finish(): void { for (const n of NAMES) if (this.tracks[n].moving) this.tracks[n].set(this.tracks[n].goal); }
  step(dt: number): void { for (const n of NAMES) this.tracks[n].step(dt); }

  /** The window or the frame has another size: the bead is there at once, or goes on to the new place if it was on its way. */
  resize(view: View): void {
    this.view = view;
    const to = beadAt(this.place, view);
    for (const n of ["sx", "sy", "size"] as const) { const t = this.tracks[n]; if (t.moving) t.go([to[n], .5]); else t.set(to[n]); }
  }

  /** The folder has another light: 0.9 s, unless the state has its own. */
  lit(family: Light): void {
    this.family = family; if (LIGHT[this.state]) return;
    (["red", "green", "blue"] as const).forEach((n, i) => { if (Math.abs(this.tracks[n].goal - family[i]) > 1e-6) this.tracks[n].go([family[i], .9]); });
  }

  /** Go on to another state. Says "cut" when the way there must be a cross-fade. */
  to(state: SceneState, place: ScenePlace = placeOf(state) ?? this.place): "go" | "cut" {
    const t = this.tracks, before = this.place, was = this.state, moved = place !== before;
    if (!moved && state === was) return "go";
    const far = moved && t.cz.at > FAR, aside = before === "row" || place === "row"; // to the row and back it is only a step
    const z = far ? 0 : t.cz.goal, end = this.stand(state, place, moved ? z + (aside ? 5 : place === "frame" ? 30 : 14) : z);
    this.state = state; this.place = place;
    if (far) { for (const n of NAMES) t[n].set(end[n]); return "cut"; }
    const go = (n: Name, ...way: [number, number][]) => { if (Math.abs(way[way.length - 1][0] - t[n].goal) > 1e-6 || way.length > 1) t[n].go(...way); };
    const colour = state === "ask" || state === "paused" || was === "paused" ? .9 : state === "done" ? 1.4 : .6;
    for (const n of ["red", "green", "blue"] as const) go(n, [end[n], colour]);
    const dive = moved && place === "frame" && state !== "idle" && state !== "ask" && !aside;
    if (dive || state === "sent" && was !== "work") { go("light", [2.1, .32], [end.light, 1]); go("run", [1.3, .7], [end.run, 1.2]); }
    else if (was === "ask" && (state === "work" || state === "idle")) { go("light", [1.6, .35], [end.light, 1.1]); go("run", [Math.max(end.run, .9), .4], [end.run, .9]); }
    else { go("light", [end.light, state === "write" ? .5 : .9]); go("run", [end.run, .7]); }
    if (!moved) return "go";
    if (dive) {
      for (const n of ["sx", "sy", "size"] as const) go(n, [end[n], 1.95]);
      go("cz", [end.cz, 2.7]); go("cx", [end.cx, 2.35]); go("cy", [2.2, 1.1], [end.cy, 1.5]); go("pitch", [.06, 1], [end.pitch, 1.2]); go("covered", [0, .9], [1, .9]);
    } else {
      go("covered", [end.covered, .4]);
      for (const n of ["sx", "sy", "size", "pitch"] as const) go(n, [end[n], aside ? 1.1 : 1.9]);
      for (const n of ["cx", "cy"] as const) go(n, [end[n], aside ? 1.2 : 2.3]);
      go("cz", [end.cz, aside ? 1.4 : 2.8]);
    }
    return "go";
  }

  /** The very first picture of the program: the bead near and alone, then the land behind it. */
  open(): void {
    const t = this.tracks, end = this.stand(this.state, this.place, t.cz.at);
    t.sx.set(0); t.sy.set(0); t.size.set(.26); t.pitch.set(.16); t.cy.set(1.5); t.cz.set(end.cz - 8); t.bead.set(0); t.light.set(0); t.reveal.set(0);
    t.bead.go([1, 1.1]); t.light.go([.9, 1.3], [end.light, 1.6]); t.reveal.go([0, 1.1], [1, 2.4]);
    for (const n of ["sx", "sy", "size", "pitch"] as const) t[n].go([t[n].at, 1.1], [end[n], 2.6]);
    t.cy.go([1.5, 1.1], [end.cy, 2.7]); t.cz.go([end.cz - 7.5, 1.1], [end.cz, 2.9]);
  }
}
