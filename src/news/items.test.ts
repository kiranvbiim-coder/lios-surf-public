import { test } from "node:test";
import assert from "node:assert/strict";
import { ITEMS, nextItem, putAway, setNewsOn } from "./items";

test("one card at a time until each is put away, and none while the news is switched off", () => {
  const kept = new Map<string, string>(), store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
  assert.equal(nextItem(store)?.id, ITEMS[0].id);
  putAway(ITEMS[0].id, store);
  assert.equal(nextItem(store)?.id, ITEMS[1].id);
  setNewsOn(false, store);
  assert.equal(nextItem(store), null);
  setNewsOn(true, store);
  ITEMS.forEach((i) => putAway(i.id, store));
  assert.equal(nextItem(store), null);
});
