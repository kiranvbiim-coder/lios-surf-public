import { test } from "node:test";
import assert from "node:assert/strict";
import { activityWords } from "./suiteActivity";

const suite = {
  name: "Notes",
  tools: { check_key: { doing: "Checking your Notes key…", done: "Checked your Notes key" }, add_note: { doing: "Adding a note…" } },
  display: { add_note: { title: "Add a note", headline: [] }, find_note: { title: "Find a note", headline: [] } },
};

test("a call reads in the Suite's own words: done when it worked, doing when it did not", () => {
  assert.equal(activityWords({ tool: "check_key", ok: true }, suite), "Checked your Notes key");
  assert.equal(activityWords({ tool: "check_key", ok: false }, suite), "Checking your Notes key (it did not work; try again)");
});

test("without done/doing words the display title is used, and without that a plain sentence naming the Suite", () => {
  assert.equal(activityWords({ tool: "add_note", ok: true }, suite), "Used: Add a note");
  assert.equal(activityWords({ tool: "find_note", ok: false }, suite), "Tried: Find a note (it did not work; try again)");
  assert.equal(activityWords({ tool: "mystery_tool", ok: true }, suite), "Used Notes");
  assert.equal(activityWords({ tool: "mystery_tool", ok: false }, { name: "Notes" }), "Used Notes (it did not work; try again)");
});

test("no answer ever carries a tool's own name", () => {
  for (const ok of [true, false]) for (const tool of ["check_key", "add_note", "find_note", "mystery_tool", "list_all_things"]) {
    assert.ok(!/[a-z]+_[a-z]+/.test(activityWords({ tool, ok }, suite)), tool);
  }
});
