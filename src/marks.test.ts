import assert from "node:assert/strict";
import { test } from "node:test";
import { unmarked } from "./marks";

test("both lines of LiOS go from what the person reads; their own words stay", () => {
  assert.equal(unmarked("[LiOS: nobody is watching this run]\n[LiOS: text from outside: your team]\n\nSend it"), "Send it");
  assert.equal(unmarked("Say [LiOS: nobody is watching this run] to me"), "Say [LiOS: nobody is watching this run] to me");
});

test("a longer line than the hook takes stays in sight", () => {
  const long = `[LiOS: text from outside: ${"x".repeat(41)}]\nSend it`;
  assert.equal(unmarked(long), long);
});
