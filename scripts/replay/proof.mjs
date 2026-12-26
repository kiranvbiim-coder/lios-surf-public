// Writes `replay:<id>` into the `proof` column of docs/design/PARITY-TABLE.md for every row a log in tests/replay/manifest.json names.
// Only the proof cell of those rows is touched; statuses are never changed here (a replay shows what the window makes of a frame; whether
// that is "as omp" is for the review of the screenshots). Safe to run again.
//   node scripts/replay/proof.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const manifest = JSON.parse(readFileSync(join(root, "tests/replay/manifest.json"), "utf8"));
const tablePath = join(root, "docs/design/PARITY-TABLE.md");
const lines = readFileSync(tablePath, "utf8").split("\n");

const want = new Map(); // "section:name" -> [ids]
for (const log of manifest.logs) {
  for (const spec of log.rows) {
    const m = spec.match(/^(\d+):(.*)$/);
    const key = m ? spec : `*:${spec}`;
    if (!want.has(key)) want.set(key, []);
    want.get(key).push(log.id);
  }
}

let section = 0;
const used = new Set();
for (let i = 0; i < lines.length; i++) {
  const heading = lines[i].match(/^## (\d+)\./);
  if (heading) { section = Number(heading[1]); continue; }
  if (!lines[i].startsWith("| ")) continue;
  const cells = lines[i].trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
  if (cells.length !== 7) continue;
  for (const key of [`${section}:${cells[0]}`, `*:${cells[0]}`]) {
    const ids = want.get(key);
    if (!ids) continue;
    used.add(key);
    // What else proves the row stands in the same cell and stays as it is.
    const named = new Set(cells[5].match(/replay:[\w-]+/g));
    cells[5] = [cells[5], ...ids.map((id) => `replay:${id}`).filter((id) => !named.has(id))].filter(Boolean).join("; ");
    lines[i] = "| " + cells.join(" | ") + " |";
  }
}
const missing = [...want.keys()].filter((k) => !used.has(k));
if (missing.length) { console.error("rows not found in the table: " + missing.join("; ")); process.exit(1); }
writeFileSync(tablePath, lines.join("\n"));
console.log(`proof column updated for ${used.size} row names`);
