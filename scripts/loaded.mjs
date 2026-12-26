#!/usr/bin/env node
// Every file under src/ is loaded by the app, or stands here with its reason (I11). Reads the imports as text, from src/main.tsx; about a second.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/** A file or a folder (ending in /) the app does not load, and why. One that is loaded after all must leave this list. */
export const NOT_LOADED = {
  "Panes.tsx": "the old panes of 19.1, replaced; kept for the nothing-lost comparison",
  "mail/": "part L is not finished and may not be reachable",
  "motion/lab/": "the motion workbench, for developers",
  "testStep.ts": "made-up steps for the tests",
  "help/": "the help pages are texts only; no screen opens them yet (the plan says where)",
  "finance/sheetValue.ts": "works out the builder's formulas for the tests",
  "board/worker.ts": "started as a worker by src/board/store.ts (new URL), which is no import",
};

export function notLoaded(src = join(dirname(fileURLToPath(import.meta.url)), "../src")) {
  const all = readdirSync(src, { recursive: true }).map((f) => f.replaceAll("\\", "/"));
  const code = all.filter((f) => /\.(tsx?|jsx?)$/.test(f) && !/\.(test|d)\.[jt]sx?$|^(vendor|fonts)\//.test(f));
  const seen = new Set(), open = [join(src, "main.tsx")];
  const file = (at) => ["", ".ts", ".tsx", ".js", "/index.ts", "/index.tsx"].map((e) => at + e).find((p) => existsSync(p) && statSync(p).isFile());
  while (open.length) {
    const at = open.pop();
    if (seen.has(at)) continue;
    seen.add(at);
    // A whole line of type imports loads nothing.
    const text = readFileSync(at, "utf8").replace(/(^|[\s{])\/\*[\s\S]*?\*\//g, "$1").replace(/(^|\s)\/\/.*$/gm, "$1").replace(/^\s*(import|export) type [^;]*?from [^;\n]*;?/gm, "");
    for (const [, to] of text.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["'](\.[^"'?]+)/g)) { const next = file(join(dirname(at), to)); if (next && /\.[jt]sx?$/.test(next)) open.push(next); }
    for (const [call] of text.matchAll(/import\.meta\.glob[^(]*\([^)]*\)/g)) for (const [, pattern] of call.matchAll(/["'](\.{1,2}\/[^"']+)["']/g)) {
      const want = new RegExp(`^${join(dirname(at), pattern).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")}$`);
      open.push(...code.map((f) => join(src, f)).filter((f) => want.test(f)));
    }
  }
  const loaded = new Set([...seen].map((f) => relative(src, f).replaceAll("\\", "/")));
  return code.filter((f) => !loaded.has(f)).sort();
}

export function problems(missing = notLoaded(), allowed = NOT_LOADED) {
  const covers = (entry, f) => (entry.endsWith("/") ? f.startsWith(entry) : f === entry);
  return [
    ...missing.filter((f) => !Object.keys(allowed).some((e) => covers(e, f))).map((f) => `src/${f}: the app does not load it, and no reason stands in scripts/loaded.mjs`),
    ...Object.keys(allowed).filter((e) => !missing.some((f) => covers(e, f))).map((e) => `src/${e}: loaded after all, or gone: take it off the list in scripts/loaded.mjs`),
  ];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const found = problems();
  console.log(found.length ? found.join("\n") : "OK: every file of src/ is loaded or has its reason");
  process.exitCode = found.length ? 1 : 0;
}
