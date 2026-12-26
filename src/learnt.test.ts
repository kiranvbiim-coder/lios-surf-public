import { test } from "node:test";
import assert from "node:assert/strict";
import { forgetWord, learntWords, ownWords } from "./learnt";

test("pasted words are left out, and a longer paste that was edited means none of it is learnt", () => {
  assert.equal(ownWords("sum this: alpha beta gamma delta epsilon", ["alpha beta gamma delta epsilon"]), "sum this:");
  assert.equal(ownWords("sum this: alpha beta CHANGED", ["alpha beta gamma delta epsilon"]), null);
  assert.equal(ownWords("only paste", ["only paste"]), null);
});

test("words count from the second use; one can be taken away", () => {
  const kept = new Map([["lios-learnt", JSON.stringify(["Kaveri invoices today", "open Kaveri file", "once"])]]);
  const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
  assert.deepEqual(learntWords(store), ["kaveri"]);
  forgetWord("kaveri", store);
  assert.deepEqual(learntWords(store), []);
  assert.ok(!kept.get("lios-learnt")!.includes("Kaveri"));
});
