import assert from "node:assert/strict";
import { test } from "node:test";
import { dueToLook } from "./updateRun";

test("the look for a newer version is once a day: not twice within one, and at once when nothing is noted", () => {
  const day = 86_400_000;
  assert.equal(dueToLook(null, day * 10), true);
  assert.equal(dueToLook("garbled", day * 10), true);
  assert.equal(dueToLook(String(day * 10), day * 10 + day - 1), false);
  assert.equal(dueToLook(String(day * 10), day * 11), true);
});
