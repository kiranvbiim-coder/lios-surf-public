import assert from "node:assert/strict";
import { test } from "node:test";
import { answerOfTurn, shortCount, shortTime, timeInWords, turnLine } from "./turnTook";

test("a turn's line says how long and what it cost, with the exact numbers in its title", () => {
  assert.deepEqual(turnLine({ elapsedMs: 12_440, input: 19_600, output: 420, cost: 0.041 }), { text: "12 seconds \u00b7 $0.04", title: "This turn: 12.4s \u00b7 20,020 tokens (19,600 in \u00b7 420 out) \u00b7 $0.04" });
  assert.deepEqual(turnLine({ elapsedMs: 12_440, input: 19_600, output: 420, cost: 0.041 }, true), { text: "12 seconds", title: "This turn: 12.4s \u00b7 20,020 tokens (19,600 in \u00b7 420 out)" });
  assert.equal(turnLine({ elapsedMs: null, input: 100, output: 20, cost: 0 }).text, "120 tokens");
  assert.equal(turnLine({ elapsedMs: 900, input: 0, output: 0, cost: 0.001 }).text, "1 second \u00b7 less than $0.01");
});
test("times and counts round as the engine's do", () => {
  assert.deepEqual([999, 1000, 59_949, 59_960, 65_000, 120_000, 3_720_000, 7_200_000, 90_000_000].map(shortTime), ["999ms", "1.0s", "59.9s", "1m", "1m5s", "2m", "1h2m", "2h", "1d1h"]);
  assert.deepEqual([999, 1000, 1234, 9_999, 12_345, 999_600, 1_250_000, 12_000_000].map(shortCount), ["999", "1K", "1.2K", "10K", "12K", "1M", "1.3M", "12M"]);
});
test("a time in words", () => {
  assert.deepEqual([300, 1000, 8100, 59_600, 60_000, 146_000, 3_720_000].map(timeInWords), ["less than a second", "1 second", "8 seconds", "1 min", "1 min", "2 min 26 s", "1 h 2 min"]);
});
test("the line goes under an answer of this turn, never under the one before", () => {
  const turns = (...roles: string[]) => roles.map((role) => ({ role }));
  assert.equal(answerOfTurn(turns("user", "assistant", "tool", "assistant", "note")), 3);
  assert.equal(answerOfTurn(turns("user", "assistant", "user", "tool")), -1);
});
