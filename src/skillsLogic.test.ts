import assert from "node:assert/strict";
import test from "node:test";
import { isSkillSwitchedOff, skillName, withSwitch } from "./skillsLogic";

test("a skill's command is skill:<name>; other commands are not skills", () => {
  assert.equal(skillName("skill:bond-pricing"), "bond-pricing");
  assert.equal(skillName("model"), null);
});

test("the off-list is the engine's skills.ignoredSkills: switching off adds, switching on removes, empty goes back to the default", () => {
  assert.deepEqual(withSwitch(["a"], "b", false), ["a", "b"]);
  assert.deepEqual(withSwitch(["a", "b"], "b", true), ["a"]);
  assert.equal(withSwitch(["a"], "a", true), null, "nothing left: the setting returns to its default");
  assert.deepEqual(withSwitch(["a"], "a", false), ["a"], "never twice");
  assert.deepEqual(withSwitch(undefined, "a", false), ["a"]);
  assert.equal(isSkillSwitchedOff(["a"], "a"), true);
  assert.equal(isSkillSwitchedOff(undefined, "a"), false);
  assert.equal(isSkillSwitchedOff("not a list", "a"), false);
});
