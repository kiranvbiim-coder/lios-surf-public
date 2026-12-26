import { test } from "node:test";
import assert from "node:assert/strict";
import { setYourName, yourName } from "./yourName";

const kept = new Map<string, string>();
Object.assign(globalThis, { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } });
// The module reads the store only when asked, so it is there in time.


test("the name is what the person wrote, trimmed and not endless; emptied means none is said", () => {
  assert.equal(yourName(), "");
  setYourName("  Asha  ");
  assert.equal(yourName(), "Asha");
  setYourName("x".repeat(90));
  assert.equal(yourName().length, 40);
  setYourName("   ");
  assert.equal(yourName(), "");
});
