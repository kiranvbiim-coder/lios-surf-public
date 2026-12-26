import assert from "node:assert/strict";
import { test } from "node:test";
import { inWords, readPrices, runs } from "./prices";

test("a price file is read oldest first, a missing close stays a gap", () => {
  const days = readPrices('Date,Open,Close\r\n2026-01-07,1,"1,210.50"\r\n2026-01-05,1,1200\r\n2026-01-06,1,null\r\n2026-03-02,1,1300\r\n');
  assert.deepEqual(days.map((d) => d.close), [1200, null, 1210.5, 1300]);
  assert.deepEqual(runs(days).map((r) => r.length), [1, 1, 1], "the missing day and the two months each break the line");
  assert.equal(inWords(days), "Closing prices from your file, 2026-01-05 to 2026-03-02: 1,200 first, 1,300 last, lowest 1,200, highest 1,300. 1 day has no price.");
  assert.equal(readPrices("2026-01-05,10\n2026-01-06,11").length, 2, "without titles");
});

test("what cannot be read names its line, and nothing is guessed", () => {
  assert.throws(() => readPrices("Date,Close\n2026-01-05,10\n06/01/2026,11"), /Line 3: “06\/01\/2026” is not a date/);
  assert.throws(() => readPrices("Date,Close\n2026-02-30,10"), /Line 2/);
  assert.throws(() => readPrices('Date,Close\n2026-01-05,"12,50"'), /Line 2: “12,50” is not a price/);
  assert.throws(() => readPrices("Date,Close\n2026-01-05,10\n2026-01-05,11"), /Line 3: a second, different price/);
  assert.throws(() => readPrices("Day,Last\n2026-01-05,10"), /Line 1/);
  assert.throws(() => readPrices("Date,Close\n2026-01-05,"), /no price in it/);
});
