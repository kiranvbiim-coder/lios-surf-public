import { test } from "node:test";
import assert from "node:assert/strict";
import { canOpenMoreTab, visibleMoreTabs } from "./moreTabs";

test("the command runner and the console are there only in Developer mode; the rest is there for everyone", () => {
  assert.deepEqual(visibleMoreTabs(true).filter((t) => !visibleMoreTabs(false).includes(t)), ["Run a command", "Console"]);
  assert.ok(canOpenMoreTab("Browser", false) && canOpenMoreTab("Console", true));
  assert.ok(!canOpenMoreTab("Console", false) && !canOpenMoreTab("Nonsense", true));
});
