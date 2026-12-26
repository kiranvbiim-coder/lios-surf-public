import { test } from "node:test";
import assert from "node:assert/strict";
import { chromeDue } from "./chromeDue";

test("Chrome is offered only to someone new, until they answer once", () => {
  const kept = new Map<string, string>(), store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
  assert.equal(chromeDue(false, store), false);
  assert.equal(chromeDue(true, store), true);
  assert.equal(chromeDue(false, store), true);
  store.setItem("lios-chrome-offer", "later");
  assert.equal(chromeDue(true, store), false);
});
