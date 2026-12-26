import assert from "node:assert/strict";
import { test } from "node:test";
import { Budget } from "./budget";
import { Clock, type Moving } from "./clock";
import { newWords, words } from "./newWords";
import { band, evenly, places, round } from "./path";
import { framePath } from "../shell/framePath";
import { FAMILIES, Mover, STATES, Track } from "./pose";
import { BALL, MOST, type Part, apart, inWords, slab } from "./partsLogic";
import { type Task, arcPath, arcs, ringWords, taskState } from "./ringLogic";
import { keyTo, momentAt, momentWords, placeOfMoment } from "./timelineLogic";
import { KEPT, Row, SEEN } from "./row";

const view = { w: 1440, h: 900, cover: { x: 430, y: 102, w: 990, h: 780, r: 22 } };
const run = (m: Mover, seconds: number) => { for (let t = 0; t < seconds; t += 1 / 60) m.step(1 / 60); };

test("a number arrives exactly, stands, and goes smoothly on to a new goal in the middle of its way", () => {
  const t = new Track(0); t.go([10, 1]);
  for (let i = 0; i < 30; i++) t.step(1 / 60);
  const before = t.at; t.step(1 / 600); const speed = (t.at - before) * 600;
  t.go([-5, 1]); const from = t.at; t.step(1 / 600);
  assert.ok(Math.abs((t.at - from) * 600 - speed) < .2, "the same speed right after the cut");
  let jump = 0, last = t.at; for (let i = 0; i < 70; i++) { t.step(1 / 60); jump = Math.max(jump, Math.abs(t.at - last)); last = t.at; }
  assert.ok(jump < .8, `no leap (${jump})`); assert.equal(t.at, -5); assert.equal(t.moving, false);
  t.go([1, .1], [2, .1]); t.step(.15); assert.ok(t.at > 1 && t.at < 2); assert.equal(t.goal, 2); t.step(1); assert.equal(t.at, 2);
});

test("every state from every state comes to rest, with the bead behind the frame's upper edge while it works", () => {
  for (const a of STATES) for (const b of STATES) { const m = new Mover(a, view); m.to(b); run(m, 5); assert.equal(m.moving, false, `${a} to ${b}`); assert.equal(m.pose.reveal, 1); }
  const m = new Mover("rest", view); m.to("sent"); run(m, 1); const z = m.tracks.cz.goal; m.to("work"); assert.equal(m.tracks.cz.goal, z, "the dive goes on"); run(m, 4);
  assert.ok(Math.abs((.5 - m.pose.sy) * 900 - (102 - 14)) < 1e-6); assert.equal(m.pose.covered, 1);
  m.resize({ ...view, w: 1024, h: 768, cover: { x: 306, y: 102, w: 700, h: 640, r: 22 } }); assert.ok(m.pose.sx * 768 + 512 < 1006, "it follows the frame at once");
});

test("paused: the light goes out where it stands and comes back as it was, both within 0.9 s and without the flash of sending", () => {
  const m = new Mover("rest", view); m.to("work"); run(m, 5); const before = m.pose;
  m.to("paused"); assert.equal(m.place, "frame", "the camera stays"); run(m, .92); assert.equal(m.moving, false);
  assert.ok(m.pose.light < .15 && m.pose.run === 0 && Math.max(m.pose.red, m.pose.green, m.pose.blue) < .35, "grey, without its light");
  m.to("work"); let most = 0; for (let t = 0; t < .92; t += 1 / 60) { m.step(1 / 60); most = Math.max(most, m.pose.light); }
  assert.deepEqual(m.pose, before); assert.ok(most <= before.light + 1e-9, `${most}`);
});

test("after very many runs the land begins again by a cross-fade, and never runs backwards before that", () => {
  const m = new Mover("rest", view); let cuts = 0, z = 0;
  for (let i = 0; i < 100; i++) { for (const [s, at] of [["work", "frame"], ["done", "result"], ["rest", "home"]] as const) { if (m.to(s, at) === "cut") { cuts++; z = 0; } run(m, 4); assert.ok(m.pose.cz >= z); z = m.pose.cz; } }
  assert.equal(cuts, 1);
});

/** A clock whose time the test moves. */
function hands() {
  let now = 1000, id = 0; const frames = new Map<number, (n: number) => void>(), later = new Map<number, { f: () => void; at: number }>();
  const clock = new Clock({ raf: (f) => (frames.set(++id, f), id), cancel: (i) => { frames.delete(i); }, later: (f, ms) => (later.set(++id, { f, at: now + ms }), id), clear: (i) => { later.delete(i); } });
  return { clock, waiting: () => frames.size + later.size, pass: (ms: number) => { for (const end = now + ms; now < end;) { now += 1000 / 60; for (const [i, l] of [...later]) if (l.at <= now) { later.delete(i); l.f(); } const all = [...frames.values()]; frames.clear(); for (const f of all) f(now); } } };
}
test("the clock asks for nothing when nobody needs a picture, for half when that is enough, and for nothing when nobody looks", () => {
  const { clock, waiting, pass } = hands(); let n = 0, away = 0, need: "full" | "half" | "sleep" = "full";
  const part: Moving = { tick: () => { n++; return need; }, away: () => { away++; } };
  clock.wake(part); pass(1000); assert.ok(n >= 58 && n <= 61, `${n}`);
  need = "half"; n = 0; pass(1000); assert.ok(n >= 24 && n <= 32, `${n} at half`);
  need = "sleep"; pass(100); n = 0; pass(5000); assert.equal(n, 0); assert.equal(waiting(), 0); assert.ok(clock.asleep);
  need = "full"; clock.wake(part); pass(100); clock.look(false); n = 0; pass(5000); assert.equal(n, 0); assert.equal(waiting(), 0); assert.equal(away, 1);
  clock.look(true); pass(100); assert.ok(n > 3); clock.drop(part); assert.equal(waiting(), 0);
});
test("two parts: the slower one keeps its pace beside the faster", () => {
  const { clock, pass } = hands(); let a = 0, b = 0;
  clock.wake({ tick: () => { a++; return "full"; } }); clock.wake({ tick: () => { b++; return "half"; } }); pass(1000);
  assert.ok(a > 57 && b > 27 && b < 33, `${a} ${b}`);
});

test("only the scene's own cost takes it a step down, ten times within two seconds; after quiet it is tried again, later each time it fails", () => {
  const b = new Budget(); let now = 0;
  for (let i = 0; i < 3; i++) assert.equal(b.cost(80, now += 90), false); assert.equal(b.step, 0, "three late ones change nothing");
  for (let i = 0; i < 40; i++) b.cost(15, now += 400); assert.equal(b.step, 0, "now and then is not too heavy");
  const heavy = () => { let n = 0; while (!b.cost(15, now += 33)) if (++n > 50) throw new Error("no step"); };
  now += 3000; heavy(); assert.equal(b.step, 1); assert.equal(b.again(now + 19_000), false); assert.equal(b.again(now += 21_000), true); assert.equal(b.step, 0);
  heavy(); assert.equal(b.again(now + 21_000), false, "now it waits twice as long"); assert.equal(b.again(now += 41_000), true);
  const c = new Budget(); let asked = 0; for (let i = 0; i < 300; i++) if (c.asks) asked++; assert.equal(asked, 10, "one picture of thirty is timed");
});

test("a round along the frame: few stops, the turn never leaps and is one whole turn, the tip is where the line is", () => {
  const P = [[20, 0], [580, 0], [600, 20], [600, 380], [580, 400], [20, 400], [0, 380], [0, 20], [20, 0]], L = P.slice(1).map((p, i) => Math.hypot(p[0] - P[i][0], p[1] - P[i][1])), whole = L.reduce((a, b) => a + b);
  const place = (s: number) => { let i = 0; while (i < L.length - 1 && s > L[i]) s -= L[i++]; const k = Math.min(1, s / L[i]); return { x: P[i][0] + (P[i + 1][0] - P[i][0]) * k, y: P[i][1] + (P[i + 1][1] - P[i][1]) * k }; };
  const r = round(evenly({ x: P.map((p) => p[0]), y: P.map((p) => p[1]) }), 600, 400), turns = r.turn.map((s) => [s.offset, Number(/rotate\((.*?)rad/.exec(s.transform)![1])]);
  assert.ok(r.turn.length < 80 && r.place.length < 40, `${r.turn.length} ${r.place.length}`);
  assert.ok(Math.abs(turns.at(-1)![1] - turns[0][1] - 2 * Math.PI) < .001); for (let i = 1; i < turns.length; i++) assert.ok(turns[i][1] > turns[i - 1][1], "always forwards");
  for (let k = 0; k <= 100; k++) { const o = k / 100, i = Math.max(1, turns.findIndex((t) => t[0] >= o)), [a, b] = [turns[i - 1], turns[i]], at = a[1] + (b[1] - a[1]) * (o - a[0]) / (b[0] - a[0]), p = place(whole * o), want = Math.atan2(p.x - 300, 200 - p.y); let d = at - want; d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI; assert.ok(Math.abs(d) < .03, `${o}: ${d}`); }
});

test("the frame's own line is read as it is drawn: closed, corners round, curves on their way, and the band round it is thin", () => {
  const d = framePath({ w: 990, h: 824, tabs: 300, drop: 44, seat: { w: 320, h: 52 } }), way = places(d), { x, y } = way, n = x.length - 1;
  assert.ok(n < 160, `${n}`); assert.ok(Math.hypot(x[n] - x[0], y[n] - y[0]) < .02, "closed"); assert.ok(x.every((v) => v > -.01 && v < 990.01) && y.every((v) => v > -.01 && v < 824.01) && x.concat(y).every(Number.isFinite));
  const near = (a: number, b: number) => Math.min(...x.map((v, i) => Math.hypot(v - a, y[i] - b)));
  for (const [a, b] of [[22 - 22 * Math.SQRT1_2, 22 - 22 * Math.SQRT1_2], [990 - 22 + 22 * Math.SQRT1_2, 824 - 22 + 22 * Math.SQRT1_2], [326, 22], [495 - 160, 772]]) assert.ok(near(a, b) < 3, `${a}, ${b}: ${near(a, b)}`);
  const edge = band(way, 1, 2).slice(8, -1).split(",").map((q) => q.split(" ").map(parseFloat)); assert.equal(edge.length, 2 * n + 2);
  for (let i = 0; i <= n; i++) assert.ok(Math.abs(Math.hypot(edge[i][0] - edge[2 * n + 1 - i][0], edge[i][1] - edge[2 * n + 1 - i][1]) - 2) < .2, `${i}`);
});

type N = { type: string; value?: string; tagName?: string; children?: N[] };
const p = (...children: N[]): N => ({ type: "element", tagName: "p", children }), t = (value: string): N => ({ type: "text", value });
const text = (n: N): string => n.value ?? (n.children ?? []).map(text).join(""), marked = (n: N): N[] => n.tagName?.startsWith("w-") ? [n] : (n.children ?? []).flatMap(marked);
test("the writing front marks only the last words of the last block, and changes no letter", () => {
  const long = Array.from({ length: 2000 }, (_, i) => `word${i}`).join(" "), tree: N = { type: "root", children: [p(t("Before.")), p(t(long), { type: "element", tagName: "strong", children: [t(" and more")] })] };
  const was = text(tree); newWords()(tree as never); assert.equal(text(tree), was); assert.equal(marked(tree.children![0]).length, 0);
  const n = marked(tree).length; assert.ok(n > 12 && n <= 24, `${n} marked`); assert.ok(tree.children![1].children!.length < 60);
  const code: N = { type: "root", children: [p(t("a")), { type: "element", tagName: "pre", children: [t("let x")] }] }; newWords()(code as never); assert.equal(marked(code).length, 0, "nothing while code is written");
  assert.equal(words(" a  b\n").join(""), " a  b\n");
});
test("a word keeps its own element while it stands, and a new word never gets an old one", () => {
  // As React sees it: the name and the count of this name among the brothers.
  let before = new Map<string, string>(), all = "";
  for (let i = 0; i < 200; i++) {
    all += `${i ? " " : ""}w${i}`; const tree: N = { type: "root", children: [p(t(all))] }; newWords()(tree as never);
    const seen: Record<string, number> = {}, now = new Map(marked(tree).map((m) => { const k = seen[m.tagName!] = (seen[m.tagName!] ?? 0) + 1; return [`${m.tagName}-${k}`, text(m)]; }));
    for (const [k, w] of now) assert.ok(!before.has(k) || before.get(k) === w, `${k}: ${before.get(k)} became ${w}`);
    assert.ok([...now.values()].includes(`w${i}`)); before = now;
  }
});

test("the folder's light goes over in 0.9 s; the states that say something keep their own", () => {
  const m = new Mover("rest", view); m.lit(FAMILIES.violet); run(m, .5); assert.ok(m.pose.blue > .45 && m.pose.blue < .64); run(m, .6); assert.deepEqual([m.pose.red, m.pose.green, m.pose.blue], [...FAMILIES.violet]);
  const colour = (s: "ask" | "done" | "fault", f: string) => { const x = new Mover(s, view, undefined, FAMILIES[f]); return [x.pose.red, x.pose.green, x.pose.blue]; };
  for (const s of ["ask", "done", "fault"] as const) assert.deepEqual(colour(s, "violet"), colour(s, "aurora"));
  const d = new Mover("work", view); d.to("done"); assert.equal(d.place, "frame", "the finished sheet stands in the frame, beside the chat");
  m.to("ask"); run(m, 2); m.lit(FAMILIES.rose); run(m, 2); assert.ok(m.pose.red > .9, "amber stays"); m.to("idle"); run(m, 3); assert.equal(m.pose.red, FAMILIES.rose[0]);
});

test("the row of sheets: arrows, hand and long ways end on a whole sheet, few stand at once, at most 24 pictures are wanted", () => {
  const r = new Row(300, 4), go = (s: number) => { for (let t = 0; t < s; t += 1 / 60) r.step(1 / 60); }; r.open.set(1);
  r.choose(5); go(.2); assert.ok(r.moving); r.choose(3); go(2); assert.equal(r.at, 3); assert.equal(r.moving, false);
  r.choose(299); let most = 0; for (let i = 0; i < 180; i++) { r.step(1 / 60); most = Math.max(most, r.stands().length); } assert.equal(r.at, 299); assert.ok(most <= SEEN + 1);
  r.choose(1000); r.push(.3); go(1); r.rest(); go(2); assert.equal(r.at, 299); assert.equal(r.wanted().length, KEPT); assert.equal(r.wanted()[0], 299);
  r.choose(100); go(2); assert.equal(r.under(0, .1), 100); assert.equal(r.under(.45, .1), 101); assert.equal(r.under(0, -.49), null); assert.equal(new Row(3).wanted().length, 3);
});

test("helpers apart: the task stands in the middle, what is done goes back to it, names keep room, and no more are drawn than can be told apart", () => {
  const part = (i: number, status: Part["status"]): Part => ({ id: String(i), name: `H${i}`, status }), five = [part(0, "done"), part(1, "working"), part(2, "working"), part(3, "waiting"), part(4, "failed")];
  const a = apart(five, 1100); assert.equal(a.whole, false); assert.ok(a.placed[0].home && a.placed[0].x === 0 && a.placed[0].y === 0); assert.ok(a.placed[4].x > 250, "a failed one stays out");
  for (const width of [640, 900, 1200]) for (let n = 1; n <= 8; n++) {
    const { placed } = apart(Array.from({ length: n }, (_, i) => part(i, "working")), width);
    for (const p of placed) { const x = p.x + p.middle; assert.ok(Math.abs(p.y) <= 41 && Math.abs(x) <= width / 2 - 80 && Math.abs(x) > BALL * .6); for (const q of placed) if (p.id < q.id && p.above === q.above) assert.ok(Math.abs(x - q.x - q.middle) >= 120 || width < 1200, `${n} at ${width}`); }
  }
  assert.ok(apart(five.map((p) => ({ ...p, status: "done" as const })), 980).whole);
  const many = apart(Array.from({ length: 30 }, (_, i) => part(i, i < 25 ? "done" : "working")), 980); assert.equal(many.placed.length, MOST); assert.equal(many.more, 22); assert.equal(many.placed.filter((p) => p.status === "working").length, 5, "those at work are always among them");
  assert.equal(inWords(five), "2 working, 1 waiting, 1 done, 1 not finished"); assert.equal(apart([], 980).placed.length, 0); assert.equal(apart([], 980).whole, false);
  // Together the pieces are the sphere again: its outline is nowhere outside, and both ends are there.
  const xs = [0, 1, 2, 3, 4, 5].flatMap((i) => slab(-1 + i / 3, -1 + (i + 1) / 3).outline.match(/-?[\d.]+,-?[\d.]+/g)!.map((p) => p.split(",").map(Number))); for (const [x, y] of xs) assert.ok(Math.hypot(x, y) <= BALL + .2); assert.ok(Math.min(...xs.map((p) => p[0])) < -BALL * .98 && Math.max(...xs.map((p) => p[0])) > BALL * .93);
});

test("the ring of tasks: one part for each, all round, and where they would be too thin neighbours of one state are one part", () => {
  const tasks = (states: string): Task[] => [...states].map((c, i) => ({ name: `T${i}`, state: ({ d: "done", r: "running", w: "waiting", f: "failed", x: "dropped" } as const)[c as "d"] }));
  const seven = arcs(tasks("ddfrwwx"), 96); assert.equal(seven.length, 7); assert.ok(seven[0].from >= 0 && seven.at(-1)!.to <= 360); for (let i = 1; i < 7; i++) assert.ok(seven[i].from > seven[i - 1].to);
  const full = arcs(tasks("d".repeat(60) + "r" + "w".repeat(59)), 96); assert.equal(full.length, 3); assert.equal(full.reduce((n, a) => n + a.tasks, 0), 120); assert.ok(Math.abs(full[0].to - 180) < 4, "half is half");
  assert.equal(arcs(tasks("ddwww"), 24).length, 5); assert.deepEqual(arcs([], 96), []); assert.ok(arcPath(arcs(tasks("d"), 96)[0], 43).includes(" 0 1 1 ") && arcs(tasks("d"), 96)[0].to === 360, "one task is the whole ring");
  assert.equal(ringWords(tasks("ddrfx")), "2 of 5 done, now: T2, 1 failed, 1 dropped"); assert.deepEqual(["completed", "in_progress", "pending", "abandoned"].map(taskState), ["done", "running", "waiting", "dropped"]);
});

test("the line of saved states: every moment can be reached by hand and by key", () => {
  for (const n of [1, 2, 42, 300]) for (let i = 0; i < n; i++) assert.equal(momentAt(placeOfMoment(i, n, 900), n, 900), i);
  assert.equal(momentAt(-50, 9, 900), 0); assert.equal(momentAt(2000, 9, 900), 8);
  assert.deepEqual(["ArrowLeft", "ArrowRight", "Home", "End", "PageDown", "PageUp", "a"].map((k) => keyTo(k, 20, 42)), [19, 21, 0, 41, 16, 24, null]); assert.equal(keyTo("ArrowLeft", 0, 42), 0); assert.equal(keyTo("ArrowRight", 41, 42), 41);
  assert.equal(momentWords({ id: "a", when: "14:05 today", what: "Changed notes.md", kind: "assistant", files: 1 }), "14:05 today: Changed notes.md, 1 file");
});
