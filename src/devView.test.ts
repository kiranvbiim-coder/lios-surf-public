import { test } from "node:test";
import assert from "node:assert/strict";
import { effectiveDev } from "./devView";

test("a stored 'on' counts only where the policy allows Developer mode", () => {
  assert.equal(effectiveDev(true, "1"), true);
  assert.equal(effectiveDev(true, "0"), false);
  assert.equal(effectiveDev(true, null), false);
  // An administrator forbids it: whatever the browser storage says, it is off.
  assert.equal(effectiveDev(false, "1"), false);
});
