import assert from "node:assert/strict";
import { test } from "node:test";
import { untilKnown } from "./unknown";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
test("a host that does not answer is unknown, never no, and is asked again until it answers", async () => {
  const seen: unknown[] = []; let asked = 0;
  const end = untilKnown(() => (++asked < 3 ? Promise.reject(new Error("gone")) : Promise.resolve(true)), (v) => seen.push(v), () => seen.push("unknown"), 5);
  await wait(60); end();
  assert.deepEqual(seen, ["unknown", "unknown", true]); assert.equal(asked, 3);
});
test("whoever left is told nothing any more and nothing is asked again", async () => {
  const seen: unknown[] = []; let asked = 0;
  const end = untilKnown(() => { asked++; return Promise.reject(new Error("gone")); }, (v) => seen.push(v), () => seen.push("unknown"), 5);
  end(); await wait(30);
  assert.deepEqual([seen, asked], [[], 1]);
});
