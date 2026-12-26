#!/usr/bin/env node
// Recounts docs/TODO-EVIDENCE.md: rows per part by status (first word of the
// Status cell: done / partly / open). Exits 1 if the "Summary" line disagrees,
// or if a part's row total differs from the number in its heading.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const file = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), "../../docs/TODO-EVIDENCE.md");
const lines = readFileSync(file, "utf8").split("\n");
const parts = new Map();
let cur = null;
for (const line of lines) {
  const h = line.match(/^## PART (\d) .*\((\d+)\)/);
  if (h) { cur = { n: h[1], want: +h[2], done: 0, partly: 0, open: 0, real: 0 }; parts.set(h[1], cur); continue; }
  if (line.startsWith("## ")) { cur = null; continue; }
  if (!cur || !line.startsWith("|")) continue;
  const cells = line.split("|");
  const word = (cells[2] ?? "").trim().split(/[\s(]/)[0];
  if (word in cur) cur[word]++;
  // A done row counts as real-model only when its evidence cell says so with the tag [real-model] (proof from a real provider, not a scripted one).
  if (word === "done" && /\[real-model\]/.test(cells[3] ?? "")) cur.real++;
}
let bad = false;
const total = { done: 0, partly: 0, open: 0, real: 0 };
for (const p of parts.values()) {
  const rows = p.done + p.partly + p.open;
  console.log(`PART ${p.n} (${p.want}): ${p.done} done, ${p.partly} partly, ${p.open} open`);
  if (rows !== p.want) { console.error(`FAIL part ${p.n}: ${rows} rows, heading says ${p.want}`); bad = true; }
  for (const k of Object.keys(total)) total[k] += p[k];
}
console.log(`Overall: ${total.done} done (${total.real} real-model), ${total.partly} partly, ${total.open} open`);
const text = lines.join("\n");
const sum = text.match(/Summary \(recounted by script[^)]*\):\s*(.*)/);
if (!sum) { console.error("FAIL: no 'Summary (recounted by script...' line"); process.exit(1); }
for (const p of parts.values()) {
  const m = sum[1].match(new RegExp(`PART ${p.n} \\(\\d+\\): (\\d+) done, (\\d+) partly, (\\d+) open`));
  if (!m || +m[1] !== p.done || +m[2] !== p.partly || +m[3] !== p.open) { console.error(`FAIL: summary line disagrees for PART ${p.n}`); bad = true; }
}
const o = sum[1].match(/Overall: (\d+) done \((\d+) real-model\), (\d+) partly, (\d+) open/);
if (!o || +o[1] !== total.done || +o[2] !== total.real || +o[3] !== total.partly || +o[4] !== total.open) { console.error("FAIL: summary line disagrees for Overall"); bad = true; }
console.log(bad ? "FAIL" : "OK: summary line matches");
process.exit(bad ? 1 : 0);
