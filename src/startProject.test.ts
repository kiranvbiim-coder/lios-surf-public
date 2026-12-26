import { test } from "node:test";
import assert from "node:assert/strict";
import { startProject } from "./startProject";

test("a first run opens the only workspace instead of asking for a folder", () => {
  assert.equal(startProject([{ id: "a" }], null)?.id, "a");
});

test("where the person left off wins, and no workspace gives nothing", () => {
  assert.equal(startProject([{ id: "a" }, { id: "b" }], "b")?.id, "b");
  assert.equal(startProject([{ id: "a" }, { id: "b" }], "gone")?.id, "a");
  assert.equal(startProject([], "b"), undefined);
});
