// Every pair of words and ground in src/tokens.css, in every state of the light (green, amber, grey) and again with more contrast and with nothing see-through.
// Glass and the frame are tried over the brightest the scene may be behind them (--scene-max) and over black; the frame also where the light falls into it.
// APCA-W3 0.0.98G-4g and WCAG 2. Then the springs: solved again, compared with their stops.
// `npm run check:contrast` (bun). Writes docs/design/CONTRAST.md with --write. Ends with 1 when something fails.
import { writeFileSync } from "node:fs";
import { apart, apca, oklch, over, type Rgb, seenBy, toHex, wcag } from "./colour";
import { APART, FAMILIES, STEPS } from "./families";
import { colour, type Look, valuesOf } from "./tokens";

const LOOKS: [string, Look][] = (["", "ask", "fault"] as const).flatMap((s): [string, Look][] => { const state = s || undefined, name = s === "ask" ? "amber" : s === "fault" ? "grey" : "green"; return [[name, { state }], [`${name}, more contrast`, { state, contrast: "more" }], [`${name}, nothing see-through`, { state, transparency: "reduced" }]]; });
for (const words of ["ember", "mint", "violet"]) LOOKS.push([`words ${words}`, { words }], [`words ${words}, more contrast`, { words, contrast: "more" }]);
for (const light of Object.keys(FAMILIES)) LOOKS.push([light, { light }], [`${light}, more contrast`, { light, contrast: "more" }], [`${light}, nothing see-through`, { light, transparency: "reduced" }]);
/** The smallest Lc: 75 to read at length, 60 for words and labels, 45 for times and paths. WCAG 4.5 for all of them. */
const TEXT: [string, number][] = [["text-primary", 85], ["text-read", 75], ["text-secondary", 60], ["text-muted", 45], ["light", 55], ["status-success-fg", 60], ["ask-fg", 60], ["status-danger-fg", 60], ["word-title", 60], ["word-strong", 75], ["word-stress", 60], ["word-link", 60], ["word-code", 60], ["word-figure", 60]];
const SURFACES = ["bg-canvas", "bg-rail", "bg-stage", "bg-elevated", "bg-overlay"];
const GLASS: [string, string[]][] = [["glass-pop", ["text-primary", "text-secondary", "text-muted"]], ["glass-box", ["text-primary", "text-secondary", "text-muted"]], ["glass-words", ["text-primary", "text-secondary"]], ["glass-run", ["text-primary", "text-secondary", "text-muted", "light"]], ["glass-ask", ["text-primary", "text-ask", "ask-fg", "status-danger-fg", "text-muted"]], ["hud-scrim", ["text-primary", "text-secondary", "text-muted", "light", "status-danger-fg"]], ["frame-fill", ["text-primary", "text-read", "text-secondary", "text-muted", "light", "status-danger-fg", "ask-fg", "diff-added-fg", "diff-removed-fg"]], ["shade", ["text-primary", "text-read", "text-secondary", "text-muted", "status-danger-fg", "light"]]];
const NEEDS: Record<string, number> = { ...Object.fromEntries(TEXT), "text-ask": 60, "diff-added-fg": 60, "diff-removed-fg": 60 };
const FILLED: [string, string][] = [["on-light", "light"], ["on-light", "light-hover"], ["on-danger", "status-danger-bg"], ["on-paper", "paper"], ["on-paper-2", "paper"], ["bg-stage", "text-primary"], ["bg-stage", "text-secondary"]];
/** Pairs that miss by a hair and stay, with who said so. */
const KNOWN: Record<string, string> = {};

interface Line { look: string; what: string; colours: string; lc: number; need: number; ratio: number; ratioNeed: number; ok: boolean; known?: string }
const lines: Line[] = [], wrong: string[] = [];
let known = 0;

for (const [name, look] of LOOKS) {
  const values = valuesOf(look);
  const get = (n: string) => { const c = colour(values.get(`--${n}`) ?? ""); if (!c) throw new Error(`--${n} is no colour in ${name}`); return c; };
  const pair = (what: string, text: Rgb, back: Rgb, need: number, ratioNeed = 4.5) => {
    const lc = apca(text, back), ratio = wcag(text, back), ok = Math.abs(lc) >= need && ratio >= ratioNeed, key = `${name}: ${what}`;
    lines.push({ look: name, what, colours: `${toHex(text)} on ${toHex(back)}`, lc, need, ratio, ratioNeed, ok, known: ok ? undefined : KNOWN[key] });
    if (!ok) { if (KNOWN[key]) known++; else wrong.push(`${key}: Lc ${lc.toFixed(1)} of ${need}, ${ratio.toFixed(2)}:1 of ${ratioNeed}`); }
  };
  for (const [key, value] of values) if (/^#/.test(value) && !/^#[0-9A-F]{6}$/.test(value)) wrong.push(`${name}: ${key} is written ${value}`);
  const lay = (n: string, under: Rgb): Rgb => { const c = get(n); return over(c.rgb, c.alpha, under); };
  for (const s of SURFACES) {
    const back = get(s).rgb;
    for (const [t, need] of TEXT) pair(`${t} on ${s}`, get(t).rgb, back, need);
    pair(`light as a sign on ${s}`, get("light").rgb, back, 0, 3);
    pair(`border-control on ${s}`, lay("border-control", back), back, 0, 3);
    for (const f of ["fill-hover", "fill-press", "fill-chosen", "light-wash"]) for (const t of ["text-primary", "text-secondary", "text-muted"]) pair(`${t} on ${f} over ${s}`, get(t).rgb, lay(f, back), NEEDS[t]);
  }
  for (const [g, words] of GLASS) for (const [what, under] of [["the brightest scene", get("scene-max").rgb], ["black", [0, 0, 0]]] as [string, Rgb][]) for (const t of words) pair(`${t} on ${g} over ${what}`, get(t).rgb, lay(g, under), NEEDS[t]);
  // The frame where the light falls into it: the glow at its full strength.
  const lit = over(get("light").rgb, Number(values.get("--frame-glow")), lay("frame-fill", get("scene-max").rgb));
  for (const [t, need] of [["text-primary", 75], ["text-read", 75], ["text-secondary", 60], ["text-muted", 45]] as const) pair(`${t} on the frame in the full light`, get(t).rgb, lit, need);
  for (const [t, f] of [["diff-added-fg", "diff-added"], ["diff-removed-fg", "diff-removed"], ["text-primary", "diff-added"], ["text-primary", "diff-removed"]]) pair(`${t} on ${f}`, get(t).rgb, lay(f, lay("frame-fill", get("scene-max").rgb)), 60);
  for (const [t, b] of FILLED) pair(`${t} on ${b}`, get(t).rgb, get(b).rgb, 60);
}

// The families: the hex values are the steps, no family can be taken for amber, red or grey, also by eyes that see less colour, and a question looks the same in all of them.
const far: string[] = [];
for (const [light, family] of Object.entries(FAMILIES)) {
  const values = valuesOf({ light }), at = (n: string, look: Look) => colour(valuesOf(look).get(`--${n}`)!)!.rgb;
  for (const [step, L, C, H] of STEPS(family)) if (values.get(`--${step}`) !== toHex(oklch(L, C, H))) wrong.push(`${light}: --${step} is ${values.get(`--${step}`)}, its step is ${toHex(oklch(L, C, H))}`);
  const own = at("light", { light });
  for (const [what, other, need] of [["amber", at("light", { state: "ask" }), APART.ask], ["red words", at("status-danger-fg", {}), APART.danger], ["the grey light", at("light", { state: "fault" }), APART.fault]] as const) {
    const d = apart(own, other), eyes = (["protan", "deutan"] as const).map((e) => apart(seenBy(e, own), seenBy(e, other)));
    if (d < need || (what === "amber" && Math.min(...eyes) < need * 0.75)) wrong.push(`${light} lies ${d.toFixed(3)} from ${what}, ${need} is needed (${eyes.map((e) => e.toFixed(3)).join(" and ")} for eyes without red or green)`);
    far.push(`| ${light} | ${what} | ${d.toFixed(3)} | ${eyes.map((e) => e.toFixed(3)).join(" / ")} | ${need} |`);
  }
  for (const state of ["ask", "fault"] as const) for (const [name, value] of valuesOf({ state })) if (!/^--scene-light$/.test(name) && valuesOf({ light, state }).get(name) !== value) wrong.push(`${light}: ${name} changes the state ${state}`);
}

// The springs: mass 1, from the numbers of the blueprint.
const SPRINGS: [name: string, stiffness: number, damping: number][] = [["snappy", 580, 42], ["smooth", 360, 36], ["bouncy", 420, 27]];
const springs: string[] = [];
const plain = valuesOf({}), modern = valuesOf({ modern: true });
for (const [name, k, c] of SPRINGS) {
  const w = Math.sqrt(k), z = c / (2 * w), d = w * Math.sqrt(1 - z * z), at = (t: number) => 1 - Math.exp(-z * w * t) * (Math.cos(d * t) + ((z * w) / d) * Math.sin(d * t));
  const seconds = parseFloat(plain.get(`--dur-${name}`)!) / 1000, stops = /linear\((.+)\)/.exec(modern.get(`--spring-${name}`)!)![1].split(",").map((s) => s.trim().split(/\s+/));
  const points = stops.map(([v, p], i): [number, number] => [i === 0 ? 0 : p ? parseFloat(p) / 100 : 1, Number(v)]);
  let gap = 0, peak = 0, rest = 0;
  for (let t = 0; t <= 1; t += 0.001) { const i = Math.max(1, points.findIndex((p, j) => j > 0 && t <= p[0])), [a, b] = [points[i - 1], points[i]]; gap = Math.max(gap, Math.abs(a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0]) - at(t * seconds))); }
  for (let t = 0; t < 2; t += 0.0005) { peak = Math.max(peak, at(t)); if (Math.abs(at(t) - 1) >= 0.0015) rest = t; }
  const end = Math.abs(at(seconds) - 1);
  if (end >= 0.0015 || rest > seconds || gap > 0.015) wrong.push(`spring ${name}: ${end.toFixed(5)} from rest at its end, rest after ${(rest * 1000).toFixed(0)} ms, stops up to ${gap.toFixed(4)} beside the curve`);
  if (!plain.get(`--spring-${name}`)!.startsWith("cubic-bezier")) wrong.push(`spring ${name} has no fallback`);
  springs.push(`| ${name} | ${k} / ${c} | ${z.toFixed(3)} | ${((peak - 1) * 100).toFixed(2)} % | ${(rest * 1000).toFixed(0)} of ${seconds * 1000} ms | ${end.toFixed(5)} | ${gap.toFixed(4)} | ${stops.length} |`);
}

const bad = lines.filter((l) => !l.ok);
if (process.argv.includes("--write")) writeFileSync(new URL("../../docs/design/CONTRAST.md", import.meta.url), `# Contrast

Written by \`npm run check:contrast -- --write\` from src/tokens.css. Lc is APCA-W3 0.0.98G-4g (minus: light on dark), then WCAG 2. ${lines.length} pairs, ${lines.length - bad.length} pass, ${known} known and allowed.

| Look | Pair | Colours | Lc | needs | WCAG | needs | |
|---|---|---|---|---|---|---|---|
${lines.map((l) => `| ${l.look} | ${l.what} | ${l.colours} | ${l.lc.toFixed(1)} | ${l.need || ""} | ${l.ratio.toFixed(2)} | ${l.ratioNeed} | ${l.ok ? "" : l.known ?? "FAILS"} |`).join("\n")}

## Light families: how far from what has a meaning (OKLab)

| Family | from | distance | without red / green cones | needs |
|---|---|---|---|---|
${far.join("\n")}

## Springs

| Spring | Stiffness / damping | Damping ratio | Over the end | At rest after | From rest at its end | Stops beside the curve | Stops |
|---|---|---|---|---|---|---|---|
${springs.join("\n")}
`);
for (const w of wrong) console.error(`WRONG ${w}`);
console.log(`contrast: ${lines.length} pairs in ${LOOKS.length} looks, ${lines.length - bad.length} pass, ${known} known, ${wrong.length} wrong; 3 springs`);
process.exit(wrong.length ? 1 : 0);
