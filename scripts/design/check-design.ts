// DESIGN.md is the contract, src/tokens.css its values: this holds them together. Every key once, the ten sections in their order, every value the same.
// `npm run check:design` (bun). `--export file.json` writes the contract's values as W3C design tokens for other tools. Ends with 1 when they differ.
import { readFileSync, writeFileSync } from "node:fs";
import { valuesOf } from "./tokens";

const text = readFileSync(new URL("../../DESIGN.md", import.meta.url), "utf8");
const wrong: string[] = [];
const SECTIONS = ["Overview", "Colors", "Typography", "Layout", "Elevation & Depth", "Shapes", "Motion & Micro-interaction", "Voice & Content Strategy", "Components", "Do's and Don'ts"];
const found = [...text.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
if (found.join() !== SECTIONS.join()) wrong.push(`the sections are ${found.join(", ")}`);

type Tree = { [key: string]: string | Tree };
const all: Tree = {};
// The blocks are plain: keys, two spaces for each step in, values in quotes or bare.
for (const [, body] of text.matchAll(/```yaml\n([\s\S]*?)```/g)) {
  const at: Tree[] = [all];
  for (const line of body.split("\n").filter((l) => l.trim())) {
    const m = /^( *)([\w-]+):\s*(.*)$/.exec(line);
    if (!m) { wrong.push(`cannot be read: ${line}`); continue; }
    const deep = m[1].length / 2, here = at[deep], value = m[3].replace(/^"(.*)"$/, "$1");
    if (m[2] in here) wrong.push(`${m[2]} stands twice`);
    if (value) here[m[2]] = value; else { const next: Tree = {}; here[m[2]] = next; at[deep + 1] = next; }
  }
}
const branch = (path: string): Tree => path.split(".").reduce((t, k) => (t[k] as Tree) ?? {}, all);

const same = (what: string, want: string, is: string | undefined) => { compared++; if (is === undefined || is.replace(/\s+/g, " ") !== want) wrong.push(`${what}: DESIGN.md says ${want}, tokens.css ${is ?? "nothing"}`); };
let compared = 0;
for (const [group, state] of [["always", undefined], ["green", undefined], ["ask", "ask"], ["fault", "fault"]] as const) for (const [key, value] of Object.entries(branch(`colors.${group}`))) same(`${group} ${key}`, String(value), valuesOf({ state }).get(`--${key}`));
const is = valuesOf({});
const SPACE: Record<string, string> = { xs: "space-1", sm: "space-2", md: "space-3", lg: "space-4", xl: "space-6", xxl: "space-8" };
for (const [key, value] of Object.entries(branch("spacing"))) { same(`spacing ${key}`, String(value), is.get(`--${SPACE[key] ?? key}`)); if (parseInt(String(value)) % 4) wrong.push(`spacing ${key} is no step of 4`); }
for (const [key, value] of Object.entries(branch("rounded"))) if (key !== "none") same(`rounded ${key}`, String(value), is.get(`--radius-${key}`));
for (const key of ["snappy", "smooth", "bouncy"]) { const m = branch(`motion.${key}`); same(`${key} duration`, String(m.duration), is.get(`--dur-${key}`)); same(`${key} curve`, String(m.timingFunction), is.get(`--spring-${key}`)); }
for (const [role, value] of Object.entries(branch("typography"))) same(`${role} size`, String((value as Tree).fontSize), is.get(`--size-${role}`));
for (const [role, weight] of [["hero", "weight-hero"], ["body", "weight-text"], ["label", "weight-label"], ["code", "weight-code"], ["time", "weight-figures"]]) same(`${role} weight`, String((branch("typography")[role] as Tree).fontWeight), is.get(`--${weight}`));

const out = process.argv.indexOf("--export");
if (out > 0) {
  const leaf = (t: Tree | string): unknown => (typeof t === "string" ? { $value: t } : Object.fromEntries(Object.entries(t).map(([k, v]) => [k, leaf(v)])));
  writeFileSync(process.argv[out + 1], `${JSON.stringify(leaf(all), null, 2)}\n`);
}
for (const w of wrong) console.error(`WRONG ${w}`);
console.log(`design: ${compared} values of DESIGN.md compared with tokens.css, ${wrong.length} wrong`);
process.exit(wrong.length ? 1 : 0);
