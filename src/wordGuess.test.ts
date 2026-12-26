import assert from "node:assert/strict";
import { test } from "node:test";
import { forgetSent, sentMessages, withSent } from "./sentMessages";
import { guess } from "./wordGuess";
import { guessKey } from "./Suggested";

const SENT = ["Please check the totals of the last quarter against the bank file.", "check the totals of the last month", "Please check the totals of the last quarter once more", "Use sk-abcdefghij1234567890 for it", "The order is AB12345678X9 as before"];

test("the words that most often followed the same words come, and nothing where nothing fits", () => {
  assert.equal(guess("Please check the", SENT), "", "a finished word without a space is not guessed at");
  assert.equal(guess("Please check the ", SENT), "totals of the last");
  assert.equal(guess("the totals of the last q", SENT), "uarter", "a word written once (against) is not offered");
  assert.equal(guess("the last ", SENT), "quarter", "two of three say so");
  for (const typed of ["", "zebra ", "/che", "!che", "@rep", "see @rep", "ch"]) assert.equal(guess(typed, SENT), "", typed);
  assert.equal(guess("The order is ", SENT), "", "an order number is no word");
});

test("Tab takes the grey words only while they stand there; Escape puts them away and Tab goes on as always", () => {
  const at = { shown: true, composing: false, menu: false };
  assert.equal(guessKey({ key: "Tab", shiftKey: false }, at), "take");
  assert.equal(guessKey({ key: "ArrowRight", shiftKey: false }, at), "take");
  assert.equal(guessKey({ key: "Escape", shiftKey: false }, at), "away");
  for (const no of [{ ...at, shown: false }, { ...at, menu: true }, { ...at, composing: true }]) for (const key of ["Tab", "ArrowRight", "Escape"]) assert.equal(guessKey({ key, shiftKey: false }, no), null, JSON.stringify(no));
  assert.equal(guessKey({ key: "Tab", shiftKey: true }, at), null);
});

test("the words of a deleted chat leave the store and are not offered again", () => {
  const kept = new Map<string, string>(), real = globalThis.localStorage;
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } });
  try {
    withSent(withSent([], "pay the plumber on Friday"), "check the totals of the year");
    forgetSent(["pay the plumber on Friday"]);
    assert.deepEqual(sentMessages(), ["check the totals of the year"]);
    assert.equal(guess("pay the ", sentMessages()), "");
  } finally { Object.assign(globalThis, { localStorage: real }); }
});
