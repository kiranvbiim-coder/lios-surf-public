#!/usr/bin/env node
// Two gates over the evidence file and the engine pin (portable: macOS, Linux, Windows).
//   node scripts/ci/evidence-gates.mjs pin         fails when engineering/engine.lock.json changed since scripts/on-pin-change.sh last passed (rulebook R11)
//   node scripts/ci/evidence-gates.mjs stamp       records the current pin as proven; scripts/on-pin-change.sh calls it only after its tests pass
//   node scripts/ci/evidence-gates.mjs print-mode  fails a "done" row in docs/TODO-EVIDENCE.md whose evidence is a print-mode demo and nothing else
// Exit 0 clean, 1 a rule is broken, 2 could not run.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const lockFile = (repo) => join(repo, "engineering", "engine.lock.json");
const stampFile = (repo) => join(repo, "engineering", "engine.proven.json");
// The data, not the layout of the file.
const lockHash = (repo) => createHash("sha256").update(JSON.stringify(JSON.parse(readFileSync(lockFile(repo), "utf8")))).digest("hex");

export function stampPin(repo = root) {
  writeFileSync(stampFile(repo), JSON.stringify({ lockSha256: lockHash(repo), provedBy: "scripts/on-pin-change.sh", at: new Date().toISOString().slice(0, 10) }, null, 2) + "\n");
}

export function pinProof(repo = root) {
  const how = "Run scripts/on-pin-change.sh (it re-proves the engine-dependent tests and then stamps the pin).";
  if (!existsSync(stampFile(repo))) return { ok: false, lines: ["FAIL: the pinned engine has never been re-proved (no engineering/engine.proven.json). " + how] };
  const stamp = JSON.parse(readFileSync(stampFile(repo), "utf8"));
  if (stamp.lockSha256 !== lockHash(repo)) return { ok: false, lines: ["FAIL: engineering/engine.lock.json changed since the last passing scripts/on-pin-change.sh run. " + how] };
  return { ok: true, lines: [`OK: the pinned engine was re-proved on ${stamp.at}`] };
}

const PRINT = /print[- ]mode|omp -p\b|--print\b/i;
// Anything that is not a print-mode run: a window scenario, a named test, a test file.
const REAL = /window|\.mjs|::|testkit|tests\/|\.test\./i;

/** Done rows whose evidence cell leans on a print-mode run and names no window run or test. */
export function printModeProof(text) {
  const bad = [];
  for (const line of text.split("\n")) {
    if (!line.startsWith("|")) continue;
    const cells = line.split("|");
    const status = (cells[2] ?? "").trim();
    if (!status.startsWith("done")) continue;
    const evidence = cells[3] ?? "";
    if (PRINT.test(evidence) && !REAL.test(evidence)) bad.push(`${(cells[1] ?? "").trim()}: marked done on a print-mode run alone`);
  }
  return bad;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cmd = process.argv[2];
  try {
    if (cmd === "stamp") { stampPin(); console.log("pin stamped"); }
    else if (cmd === "pin") { const r = pinProof(); r.lines.forEach((l) => console.log(l)); process.exit(r.ok ? 0 : 1); }
    else if (cmd === "print-mode") {
      const bad = printModeProof(readFileSync(join(root, "docs", "TODO-EVIDENCE.md"), "utf8"));
      bad.forEach((l) => console.error("FAIL " + l));
      console.log(bad.length ? "FAIL: print mode does not count (MASTER-PLAN principle 1)" : "OK: no done row rests on print mode alone");
      process.exit(bad.length ? 1 : 0);
    } else { console.error("usage: evidence-gates.mjs pin|stamp|print-mode"); process.exit(2); }
  } catch (e) { console.error(String(e.message || e)); process.exit(2); }
}
