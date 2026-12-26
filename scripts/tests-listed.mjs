#!/usr/bin/env node
// Every test file of src/ stands in a list of package.json, so that somebody runs it (33344: seven did not). `test:share` takes the whole of src/share.
//   node scripts/tests-listed.mjs
import { readdirSync, readFileSync } from "node:fs";
const scripts = Object.entries(JSON.parse(readFileSync("package.json", "utf8")).scripts).filter(([name]) => name.startsWith("test"));
const named = scripts.flatMap(([, line]) => line.split(/\s+/));
const missing = readdirSync("src", { recursive: true }).map((f) => `src/${f.replaceAll("\\", "/")}`).filter((f) => /\.test\.tsx?$/.test(f) && !named.some((n) => n === f || (/^src\/[^.]+$/.test(n) && f.startsWith(`${n}/`))));
if (missing.length) { console.error(`in no test list of package.json:\n${missing.join("\n")}`); process.exit(1); }
console.log("OK: every test file of src/ stands in a list");
