import assert from "node:assert/strict";
import test from "node:test";
import { answer, partOf, PART } from "./said";
import type { Kept, Words } from "./store";

const kept = (name: string, words: boolean): Kept => ({ name, made: 0, bytes: 64_044, broken: false, words, seconds: null });
const words = (text: string): Words => ({ language: "en-IN", seconds: 2, lines: [{ at: 0, text }] });

test("reading the page gives no recording's words unless that one is open", () => {
  const two = [kept("a.wav", true), kept("b.wav", true)];
  const none = answer(false, two, null);
  assert.doesNotMatch(none, /client alpha|client beta/);
  assert.match(none, /words are there/);
  const one = answer(false, two, { name: "a.wav", words: words("client alpha") });
  assert.match(one, /client alpha/);
  assert.doesNotMatch(one, /client beta/);
  // Words still held of a recording whose words are deleted are not told.
  assert.doesNotMatch(answer(false, [kept("a.wav", false)], { name: "a.wav", words: words("client alpha") }), /client alpha/);
});

test("long words go in parts", () => {
  const long = words("x".repeat(PART + 10));
  assert.match(partOf(long, 1), /^Part 1 of 2:/);
  assert.equal(partOf(long, 2).split("\n")[1]!.length, "0:00  ".length + 10);
  assert.throws(() => partOf(long, 3), /2 parts/);
});
