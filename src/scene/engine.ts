// The scene in the window: it draws while something changes and then stands. React only tells it what holds now (Scene.tsx).
import { Budget } from "./budget";
import { clock, type Moving, type Need, watch } from "./clock";
import { type Painter, painter } from "./gl";
import { type Area, type Cover, FAMILIES, LIGHT, type Light, Mover, placeOf, type ScenePlace, type SceneState, Track } from "./pose";
import type { Row } from "./row";
import type { Sheets } from "./sheetsGl";
import { stills } from "./stills";

/** "calm": states cross-fade, no camera. "off": the picture of the state, at once. */
export type SceneMotion = "full" | "calm" | "off";
export interface Told { state: SceneState; place?: ScenePlace; /** Any other number than before: a new step of the work has begun. */ step?: number; level: number; cover: Cover | null; /** Without it: what `data-motion` on <html> says ("calm" or "off"), else full. */ motion?: SceneMotion }
/** More points than this are not worth their time and memory. */
const MOST = 5_300_000, FADE = 420, SHARPEN = 200;
/** The light runs through the land for so long after sending and at each new step; then only the light round the frame goes on (seconds), and this much of it stays. */
const AFTER_SENDING = 12, AT_A_STEP = 4, LEFT = .12;

/** What stands before the land for a while. */
export interface Guest { row: Row; sheets: Sheets; /** Its part of the window, in pixels of the scene: nothing of it is drawn outside. */ area: Area }
/** The one scene of the window, for parts that draw into it. */
export let theScene: Engine | null = null;

/** The person's setting. */
export const asked = (): SceneMotion => { const m = document.documentElement.dataset.motion; return m === "calm" || m === "off" ? m : "full"; };

export class Engine implements Moving {
  private canvas = document.createElement("canvas"); private paint: Painter | null = null; private mover: Mover; private told: Told;
  private level = new Track(0); private time = 3; private w = 1; private h = 1; private budget = new Budget(); private coarse = false; private flow = 0;
  private point = { to: 0, at: 0 }; private stills: HTMLImageElement[] = []; private over: HTMLCanvasElement | null = null; private fade: Animation | null = null;
  private size: ResizeObserver; private poll = 0; private opening: boolean; private dead = false; private quiet = matchMedia("(prefers-reduced-motion: reduce)");
  /** Pictures drawn, and why it went down to calm: the practice page and the tests read them. */
  pictures = 0; private last: number[] = [];
  /** What the timed pictures cost, in milliseconds, the newest last. */
  costs(): number[] { return this.last.map(Math.round); }
  get tired(): boolean { return this.budget.step === 2; } get points(): string { return `${this.canvas.width} x ${this.canvas.height}`; }

  /** Told when the picture is lost with everything in it. */
  readonly leave = new Set<() => void>();
  private lamp = new MutationObserver((all) => { if (all.some((m) => m.attributeName === "data-motion")) this.calmer(); if (all.some((m) => m.attributeName === "data-light")) this.relit(); });
  private family(): Light {
    const root = document.documentElement, own = getComputedStyle(root).getPropertyValue("--scene-light").trim().split(/\s+/).map(Number);
    return own.length === 3 && own.every(Number.isFinite) ? own as unknown as Light : FAMILIES[root.dataset.light ?? "aurora"] ?? FAMILIES.aurora;
  }
  private relit() { this.keep(); this.mover.lit(this.family()); if (this.motion !== "full" || !clock.watched) { this.mover.finish(); this.draw(0); this.crossfade(this.motion === "off" || !clock.watched ? 0 : 900); } else this.show(); }

  constructor(private host: HTMLElement, told: Told, opening: boolean, always = false) {
    watch(always); theScene = this;
    told = this.framed(told); this.told = told; this.w = host.clientWidth || 1; this.h = host.clientHeight || 1; this.level.set(told.level);
    this.mover = new Mover(told.state, { w: this.w, h: this.h, cover: told.cover }, told.place, this.family());
    this.lamp.observe(document.documentElement, { attributes: true, attributeFilter: ["data-light", "data-motion"] });
    this.opening = opening && this.motion === "full";
    if (!this.opening) this.still(told.state, 0);
    this.canvas.addEventListener("webglcontextlost", this.lost); this.canvas.addEventListener("webglcontextrestored", this.build);
    this.size = new ResizeObserver(this.resized); this.size.observe(host);
    addEventListener("pointermove", this.pointed, { passive: true }); this.quiet.addEventListener("change", this.calmer);
    document.addEventListener("lios-outline", this.outlined);
    this.build();
  }
  get box(): HTMLElement { return this.host; }
  get motion(): SceneMotion { const said = this.told.motion ?? asked(); return said === "full" && (this.tired || this.quiet.matches) ? "calm" : said; }

  private frame: Cover | null = null;
  /** Without a given frame: the one that says by `lios-outline` that it was drawn (src/shell/Outline.tsx). Its top part holds the tabs, `drop` high. */
  private framed = (told: Told): Told => { this.said = told; return told.cover || !this.frame ? told : { ...told, cover: this.frame }; };
  /** What was told last, without what this class added to it. */
  private said!: Told;
  private outlined = (e: Event) => {
    const el = e.target as HTMLElement, { w, h, drop = 44 } = (e as CustomEvent<{ w: number; h: number; drop?: number }>).detail; let x = 0, y = 0;
    for (let p: HTMLElement | null = el; p; p = p.offsetParent as HTMLElement | null) { x += p.offsetLeft; y += p.offsetTop; }
    this.frame = { x, y: y + drop, w, h: h - drop, r: 22 }; this.tell(this.said); // a cover the shell gave (the frame is still down) holds
  };

  tell(asked: Told): void {
    const was = this.told, told = this.framed(asked); this.told = told;
    if (told.cover?.x !== was.cover?.x || told.cover?.y !== was.cover?.y || told.cover?.w !== was.cover?.w || told.cover?.h !== was.cover?.h || told.cover?.r !== was.cover?.r) { this.place(); this.show(); }
    if (told.level !== was.level) { this.level.go([told.level, .45]); this.show(); }
    if (told.motion !== was.motion) this.calmer();
    if (told.step !== was.step && told.state === was.state && told.state === "work" && this.motion === "full" && clock.watched) { this.light(AT_A_STEP); this.show(); }
    if (told.state === was.state && told.place === was.place) return;
    if (this.budget.again(performance.now())) this.fit();
    this.move();
  }
  private guest: Guest | null = null;
  /** For parts that draw into the same picture: null when there is no WebGL now. */
  get gl(): WebGL2RenderingContext | null { return this.paint?.ready() ? this.canvas.getContext("webgl2") : null; }
  /** The row of sheets comes, or goes (null). It moves with the clock of the scene. */
  receive(guest: Guest | null): void { if (guest === this.guest) return; this.guest = guest; this.place(); this.move(); this.show(); }
  /** The guest's part of the window has changed. */
  room(area: Area): void { if (!this.guest) return; this.guest.area = area; this.place(); this.show(); }
  private place() { this.mover.resize({ w: this.w, h: this.h, cover: this.told.cover, area: this.guest?.area }); }
  /** Something of the guest has changed. */
  again(): void { if (this.motion !== "full" || !clock.watched) this.guest?.row.finish(); this.show(); }
  private move() {
    const told = this.told, was = this.mover.state, place = this.guest ? "row" : told.place ?? placeOf(told.state) ?? (this.mover.place === "row" ? "home" : this.mover.place);
    if (place === this.mover.place && told.state === was) return;
    if (!this.paint?.ready()) { this.mover.to(told.state, place); this.mover.finish(); this.still(told.state, this.motion === "off" ? 0 : FADE); return; }
    if (this.motion === "full" && clock.watched) { this.keep(); if (this.mover.to(told.state, place) === "cut") this.crossfade(FADE); if (told.state !== was) this.flow = told.state === "sent" || told.state === "work" && was !== "ask" && was !== "paused" ? was === "sent" ? this.flow : AFTER_SENDING : told.state === "work" ? AT_A_STEP : 0; this.show(); return; }
    this.keep(); this.mover.to(told.state, place); this.mover.finish(); if (told.state === "work") this.mover.tracks.run.set(LEFT); this.draw(0); this.crossfade(this.motion === "off" || !clock.watched ? 0 : FADE);
  }

  tick(dt: number): Need {
    const m = this.mover, full = this.motion === "full";
    // Only now, not when it was told: by then the shell has said everything of this moment, also where the frame is, and no picture with the old hole in it is kept to fade.
    if (full && !this.coarse && (m.camera || this.flow > 0 || this.budget.step)) { this.keep(true); this.setCoarse(true); this.crossfade(SHARPEN); }
    if (full) m.step(dt);
    const works = full && (m.state === "work" || m.state === "sent"), run = m.tracks.run;
    if (works && this.flow > 0 && (this.flow -= dt) <= 0) run.go([LEFT, 3]);
    this.level.step(dt); this.guest?.row.step(dt);
    const p = this.point, d = p.to - p.at; if (Math.abs(d) > .002) p.at += d * (1 - Math.exp(-dt * 2.4));
    const asks = this.budget.asks, from = performance.now();
    this.draw(dt * Math.min(1, run.at / .6));
    const ms = asks ? this.paint!.took(from) : 0; if (asks) { this.last.push(ms); if (this.last.length > 40) this.last.shift(); }
    if (asks && this.budget.cost(ms, from)) { this.calmer(); if (this.tired) return "sleep"; this.fit(); this.draw(0); }
    const moving = m.moving || this.level.moving || Math.abs(d) > .002;
    if (m.camera || this.level.moving || Math.abs(d) > .002 || this.guest?.row.moving) return "full";
    if (moving || works && this.flow > 0) return "half";
    this.sharpen(); return "sleep";
  }
  away(): void { this.guest?.row.finish(); this.mover.finish(); this.level.set(this.level.goal); this.point.to = this.point.at; this.flow = 0; if (this.mover.state === "work") this.mover.tracks.run.set(LEFT); this.drop(); if (!document.hidden) { this.setCoarse(false); this.draw(0); } }
  back(): void { this.setCoarse(false); this.draw(0); if (this.mover.state === "work") this.light(AT_A_STEP); this.show(); }
  /** Let the light run through the land for some seconds. */
  private light(seconds: number) { this.flow = Math.max(this.flow, seconds); const run = this.mover.tracks.run; if (run.goal < .85) run.go([.85, .6]); }
  /** While the camera moves or the light runs a picture has a quarter less points each way; when it stands it is drawn once as fine as the screen, and the two cross-fade. */
  private setCoarse(on: boolean) { this.coarse = on; this.fit(); }
  private sharpen() { if (!this.coarse) return; this.keep(true); this.setCoarse(false); this.draw(0); this.crossfade(SHARPEN); }

  private show() { if (this.motion === "full" && clock.watched && this.paint?.ready()) { clock.wake(this); } else { this.level.set(this.level.goal); this.draw(0); } }
  private draw(dt: number) {
    if (!this.paint?.ready()) return;
    this.time += dt; this.pictures++;
    const pose = this.mover.pose, near = this.mover.place === "frame" || this.mover.place === "row" ? 0 : this.point.at;
    pose.cx += near * .55; pose.sx -= near * .007; pose.light *= 1 + .35 * this.level.at;
    this.paint.draw(pose, this.time, this.mover.view);
    if (this.guest) this.guest.sheets.draw(this.guest.row.stands(), this.guest.row.open.at, [pose.red, pose.green, pose.blue], this.guest.area, this.canvas.width / this.w);
  }
  private build = () => {
    if (this.dead) return;
    this.paint = painter(this.canvas);
    const picture = () => { this.opening = false; if (!this.stills.length) this.still(this.told.state, FADE); };
    if (!this.paint) { picture(); return; }
    const began = performance.now();
    const look = () => {
      if (this.dead || !this.paint) return;
      try { if (!this.paint.ready()) { if (this.opening && performance.now() - began > 2000) picture(); /* a slow computer: the very first start is not left black */ this.poll = window.setTimeout(look, 24); return; } } catch (e) { console.error(e); this.paint = null; if (!this.stills.length) this.still(this.told.state, 0); return; }
      this.fit();
      if (this.opening) { this.opening = false; if (clock.watched) this.mover.open(); }
      this.draw(0);
      const c = this.canvas; if (!c.isConnected) this.host.append(c);
      // The picture that stood here until now goes softly: the window's size may have cut it a little differently.
      for (const i of this.stills.splice(0)) this.gone(i, 300);
      this.show();
    };
    this.poll = window.setTimeout(look, 0);
  };
  private lost = (e: Event) => { e.preventDefault(); clock.drop(this); clearTimeout(this.poll); this.paint = null; this.guest = null; for (const f of [...this.leave]) f(); this.mover.finish(); this.canvas.remove(); this.still(this.told.state, 0); };
  private resized = () => {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h || w === this.w && h === this.h) return;
    this.w = w; this.h = h; this.place(); this.fit(); this.draw(0);
  };
  private fit() {
    const fine = Math.min(devicePixelRatio || 1, 2), s = Math.min(this.coarse ? this.budget.step ? 1 : Math.min(fine, 1.5) : fine, Math.sqrt(MOST / (this.w * this.h))), W = Math.round(this.w * s), H = Math.round(this.h * s);
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
  }
  private calmer = () => { if (this.motion === "full") { this.show(); return; } clock.drop(this); this.keep(true); this.mover.finish(); this.level.set(this.level.goal); this.setCoarse(false); this.draw(0); this.crossfade(this.motion === "off" ? 0 : FADE); };
  private pointed = (e: PointerEvent) => { if (this.motion !== "full" || this.mover.place === "frame" || this.mover.place === "row" || !clock.watched) return; this.point.to = Math.max(-1, Math.min(1, e.clientX / this.w * 2 - 1)); this.show(); };

  /** What is seen now, kept to fade away over the next picture. */
  private keep(always = false) {
    if (!this.paint?.ready() || !always && this.motion === "full" && this.mover.tracks.cz.at < 3000) return;
    const c = document.createElement("canvas"), g = c.getContext("2d"); if (!g) return;
    c.width = this.canvas.width; c.height = this.canvas.height; this.draw(0); g.drawImage(this.canvas, 0, 0);
    if (this.over) { g.globalAlpha = Number(getComputedStyle(this.over).opacity); g.drawImage(this.over, 0, 0); }
    this.drop(); this.over = c;
  }
  private crossfade(ms: number) { const c = this.over; if (!c) return; if (!ms) { this.drop(); return; } this.host.append(c); this.fade = c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: "ease-in-out", fill: "forwards" }); this.fade.onfinish = () => { if (this.over === c) this.drop(); }; }
  private drop() { this.fade?.cancel(); this.fade = null; if (this.over) { this.over.remove(); this.over.width = 0; this.over = null; } }
  private still(state: SceneState, ms: number) {
    const i = new Image(); i.alt = ""; i.src = stills[state]; i.className = LIGHT[state] ? "scene-still" : "scene-still lit";
    const old = this.stills.splice(0); this.stills.push(i); this.host.prepend(i);
    for (const o of old) { i.after(o); this.gone(o, ms); }
  }
  private gone(e: HTMLElement, ms: number) { this.host.append(e); if (!ms) { e.remove(); return; } e.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: "ease-in-out", fill: "forwards" }).onfinish = () => e.remove(); }

  free(): void {
    this.dead = true; if (theScene === this) theScene = null; this.lamp.disconnect(); document.removeEventListener("lios-outline", this.outlined); clearTimeout(this.poll); clock.drop(this); this.size.disconnect(); removeEventListener("pointermove", this.pointed); this.quiet.removeEventListener("change", this.calmer);
    this.canvas.removeEventListener("webglcontextlost", this.lost); this.canvas.removeEventListener("webglcontextrestored", this.build);
    this.paint?.free(); this.drop(); this.host.replaceChildren(); this.canvas.width = this.canvas.height = 1;
  }
}
