import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pinProof, stampPin, printModeProof } from "./evidence-gates.mjs";

const repoWith = (lock) => {
  const r = mkdtempSync(join(tmpdir(), "pin-"));
  mkdirSync(join(r, "engineering"));
  writeFileSync(join(r, "engineering", "engine.lock.json"), JSON.stringify(lock, null, 2));
  return r;
};

test("a pin nobody has re-proved fails, naming the script to run", () => {
  const r = repoWith({ engine: { tag: "v1", commit: "aaa" } });
  const res = pinProof(r);
  assert.equal(res.ok, false);
  assert.match(res.lines.join("\n"), /scripts\/on-pin-change\.sh/);
});

test("after the proof script stamps the pin it passes, and a changed pin fails again", () => {
  const r = repoWith({ engine: { tag: "v1", commit: "aaa" } });
  stampPin(r);
  assert.equal(pinProof(r).ok, true);
  writeFileSync(join(r, "engineering", "engine.lock.json"), JSON.stringify({ engine: { tag: "v2", commit: "bbb" } }));
  const res = pinProof(r);
  assert.equal(res.ok, false);
  assert.match(res.lines.join("\n"), /changed since/);
});

test("the stamp is about the content, not the spacing of the file", () => {
  const r = repoWith({ engine: { tag: "v1" } });
  stampPin(r);
  writeFileSync(join(r, "engineering", "engine.lock.json"), JSON.stringify({ engine: { tag: "v1" } })); // same data, other layout
  assert.equal(pinProof(r).ok, true);
});

const table = (rows) => `## PART 1 x (2)\n\n| Id | Status | Evidence | Not proven |\n|---|---|---|---|\n${rows.join("\n")}\n`;

test("a done row whose only proof is a print-mode run is rejected", () => {
  const bad = printModeProof(table(["| 9.9 | done | a print-mode demo with omp -p showed it | none |"]));
  assert.equal(bad.length, 1);
  assert.match(bad[0], /9\.9/);
});

test("a done row that also names a window run or a test is accepted; partly rows and rows that say print mode does not count are not judged", () => {
  const ok = printModeProof(table([
    "| 1.1 | done | print mode first, then `scripts/window/ui-x.mjs` PASS | none |",
    "| 1.2 | done | print-mode run and `foo.rs::a_test_name` | none |",
    "| 1.3 | partly | only a print-mode demo | the window |",
    "| 1.4 | done | `x.rs::t` | print mode is not proof and was not used |",
  ]));
  assert.deepEqual(ok, []);
});

test("the real evidence file passes the gate", () => {
  const text = readFileSync(new URL("../../docs/TODO-EVIDENCE.md", import.meta.url), "utf8");
  assert.deepEqual(printModeProof(text), []);
});
