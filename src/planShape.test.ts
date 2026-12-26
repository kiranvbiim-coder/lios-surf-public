import assert from "node:assert/strict";
import { test } from "node:test";
import { isPlan } from "./planShape";

test("numbered steps are a plan, also with a question after them; a question alone is none", () => {
  assert.equal(isPlan("1. Change B4.\n2. Save."), true);
  assert.equal(isPlan("Here is the plan:\n1. Change B4.\n2. Save.\n\nShall I go ahead?"), true);
  assert.equal(isPlan("Which of the two files do you mean?"), false);
});
