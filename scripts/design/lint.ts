// One look, held by machines: `npm run lint:design` (bun). stylelint over every style sheet, oxlint over every screen, then the contrast and the contract.
// What the old screens still do is counted per file and rule in exceptions.json. A count may only fall: more is refused, fewer must be written down (`--lower` does it).
// `--only path` looks at one file, without the two checks at the end (for the probe in probe.ts).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const list = new URL("./exceptions.json", import.meta.url);
interface Exceptions { /** These stay, each with its reason. */ allowed: Record<string, { count: number; why: string }>; /** Old code: goes to nothing. */ old: Record<string, number> }
const known: Exceptions = existsSync(list) ? JSON.parse(readFileSync(list, "utf8")) : { allowed: {}, old: {} };
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : null;

const found = new Map<string, string[]>();
const add = (file: string, rule: string, line: number, says: string) => { const key = `${relative(root, file)} ${rule}`; found.set(key, [...(found.get(key) ?? []), `${relative(root, file)}:${line} ${says.replace(/\s*\([\w/-]+\)$/, "")}`]); };
const run = (tool: string, args: string[]) => { const r = Bun.spawnSync([`node_modules/.bin/${tool}`, ...args], { cwd: root }); const text = r.stdout.toString().trim() || r.stderr.toString().trim(); try { return JSON.parse(text); } catch { throw new Error(`${tool} did not run: ${text.slice(0, 600)}`); } };

if (!only || only.endsWith(".css")) for (const file of run("stylelint", [only ?? "src/**/*.css", "--formatter", "json"]) as { source: string; warnings: { line: number; rule: string; text: string }[] }[]) for (const w of file.warnings) add(file.source, w.rule, w.line, w.text);
if (!only || /\.tsx?$/.test(only)) for (const d of (run("oxlint", ["-c", ".oxlintrc.json", "--format", "json", only ?? "src"]) as { diagnostics: { filename: string; code: string; message: string; help?: string; labels: { span: { line: number } }[] }[] }).diagnostics) add(`${root}${relative(root, d.filename.startsWith("/") ? d.filename : `${root}${d.filename}`)}`, d.code.replace(/^[\w-]+\((.+)\)$/, "$1"), d.labels[0]?.span.line ?? 0, d.help ?? d.message);
// A way round the rules above: the call without `document.`, a class written as a style string.
// A colour written into a program, by name or by number (the style sheets have their own rules).
for (const file of only ? (/\.tsx?$/.test(only) ? [only] : []) : new Bun.Glob("src/**/*.{ts,tsx}").scanSync({ cwd: root })) if (!/\.test\.|\/vendor\/|\/fonts\/|\/fixtures\/|\/lab\//.test(file)) readFileSync(`${root}/${file}`, "utf8").split("\n").forEach((text, i) => { if (/["'`]#[0-9a-f]{3,8}["'`]|["'`]rgba?\(/i.test(text)) add(`${root}/${file}`, "colour-in-code", i + 1, "a colour of its own: take a token (src/tokens.css)"); });
// A failure nobody hears of: an empty catch, or one that only puts another value in its place. Say it, or give the reason (tell, quiet, orElse, instead in src/failed.ts); a comment
// inside counts as the reason, and so does a sentence for the person.
const SAID = /\/[/*]|\be(?:rr)?\b|\b(?:tell\w*|quiet|orElse|instead|say|on(?:Problem|Failed)|set\w*(?:Problem|Error|Failed|Unread|Bad|Note))\b|unavailable|throw\b/;
const DROPS = [/\.catch\(\((\w*)\) => (\{(?:[^{}]|\{[^{}]*\})*\}|(?!\{)[^\n]*?)\)(?=[;,.)\s])/g, /\.then\([^\n]*?, \((\w*)\) => (\{\s*\}|(?:null|undefined|false|\[\]|set\w+\((?:null|false|\[\]|"")\)))\)/g, /,\s*\((\w*)\) => (\{\s*\})\)/g, /\bcatch (?:\((\w+)\) )?(\{[^{}]*\})/g];
// Controls the browser draws itself where the kit has its own (src/kit): a list, a tick, a fold, a bar, a box that asks. Counted, so they can only become fewer.
const NATIVE = /<(?:select|details|progress|meter|dialog)\b|<input\b[^>]*?type=(?:"(?:checkbox|radio|range|date|time|color)"|\{[^}]*"(?:checkbox|radio)")|\b(?:window\.)?(?:alert|confirm|prompt)\((?=["'`])/g;
for (const file of only ? (/\.tsx?$/.test(only) ? [only] : []) : new Bun.Glob("src/**/*.{ts,tsx}").scanSync({ cwd: root })) {
  if (/\.test\.|\/vendor\/|\/fixtures\/|\/lab\/|zz-tmp/.test(file)) continue;
  const text = readFileSync(`${root}/${file}`, "utf8"), line = (at: number) => text.slice(0, at).split("\n").length, seen = new Set<number>();
  for (const drop of DROPS) for (const m of text.matchAll(drop)) {
    const body = m[2], uses = m[1] ? new RegExp(`\\b${m[1]}\\b`).test(body) : false, rest = text.slice(m.index + m[0].length).split("\n", 1)[0];
    if (uses || SAID.test(body) || /^[^"'`]*\/[/*]/.test(rest) || seen.has(line(m.index))) continue;
    seen.add(line(m.index)); add(`${root}/${file}`, "silent-failure", line(m.index), "a failure is dropped without a word or a reason (src/failed.ts)");
  }
  if (!file.startsWith("src/kit/")) for (const m of text.matchAll(NATIVE)) add(`${root}/${file}`, "native-control", line(m.index), "a control of the browser's own: take the kit's (src/kit)");
}
const wrong: string[] = [], fewer: string[] = [];
for (const [key, says] of found) { const may = (known.allowed[key]?.count ?? 0) + (known.old[key] ?? 0); if (says.length > may) wrong.push(`${key}: ${says.length}, allowed ${may}\n    ${says.slice(0, 12).join("\n    ")}`); }
if (!only) for (const [key, may] of Object.entries(known.old)) { const now = (found.get(key)?.length ?? 0) - (known.allowed[key]?.count ?? 0); if (now < may) fewer.push(`${key}: ${Math.max(0, now)} instead of ${may}`); }
if (!only) for (const [key, { count }] of Object.entries(known.allowed)) if ((found.get(key)?.length ?? 0) < count) fewer.push(`${key}: ${found.get(key)?.length ?? 0} instead of ${count} (allowed)`);

if (process.argv.includes("--first")) { // once, when the rules came
  known.old = Object.fromEntries([...found].map(([key, says]): [string, number] => [key, says.length - (known.allowed[key]?.count ?? 0)]).filter(([, n]) => n > 0).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(list, `${JSON.stringify(known, null, 2)}\n`);
} else if (process.argv.includes("--lower")) {
  for (const key of Object.keys(known.old)) { const now = (found.get(key)?.length ?? 0) - (known.allowed[key]?.count ?? 0); if (now <= 0) delete known.old[key]; else known.old[key] = Math.min(known.old[key], now); }
  writeFileSync(list, `${JSON.stringify(known, null, 2)}\n`);
  fewer.length = 0;
}
for (const w of wrong) console.error(`WRONG ${w}`);
for (const f of fewer) console.error(`FEWER ${f}: write it down with npm run lint:design -- --lower`);
console.log(`lint: ${[...found.values()].flat().length} places in ${new Set([...found.keys()].map((k) => k.split(" ")[0])).size} files, ${Object.values(known.old).reduce((a, b) => a + b, 0)} old ones left, ${wrong.length} rules broken`);
let bad = wrong.length + fewer.length;
if (!only) for (const check of ["check-apca.ts", "check-design.ts"]) bad += Bun.spawnSync(["bun", `scripts/design/${check}`], { cwd: root, stdout: "inherit", stderr: "inherit" }).exitCode ? 1 : 0;
process.exit(bad ? 1 : 0);
