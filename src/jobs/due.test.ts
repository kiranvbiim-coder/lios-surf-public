import assert from "node:assert/strict";
import { test } from "node:test";
import { dueNow } from "./due";

process.env.TZ = "Europe/Berlin";
const at = (m: number, d: number, h: number, min = 0) => new Date(2026, m - 1, d, h, min).getTime();
const nine = { dailyAt: 9 * 60 };

test("a job starts once a day, waits while LiOS looks, and is not caught up", () => {
  assert.deepEqual(dueNow(nine, at(6, 2, 9, 5), at(6, 2, 9, 5)), { what: "run", day: "2026-06-02" });
  assert.deepEqual(dueNow({ ...nine, timedDay: "2026-06-02" }, at(6, 2, 9, 6), 0), { what: "nothing" });
  assert.equal(dueNow(nine, at(6, 2, 9, 11), at(6, 2, 9, 11)).what, "missed");
  assert.equal(dueNow(nine, at(6, 2, 15), at(6, 2, 8)).what, "run");
});

test("over midnight the day before is the one that was missed, and a time just set is not", () => {
  assert.deepEqual(dueNow({ ...nine, timedDay: "2026-05-31" }, at(6, 2, 7), at(6, 2, 7)), { what: "missed", day: "2026-06-01" });
  assert.deepEqual(dueNow({ dailyAt: 23 * 60 + 55 }, at(6, 2, 0, 2), at(6, 2, 0, 2)), { what: "run", day: "2026-06-01" });
  assert.deepEqual(dueNow({ ...nine, timedFrom: at(6, 2, 9, 30) }, at(6, 2, 9, 31), 0), { what: "nothing" });
});

test("daylight time: an hour that is skipped or comes twice starts the job once", () => {
  const halfPastTwo = { dailyAt: 150 };
  // 29 March 2026: 02:00 is followed by 03:00.
  assert.deepEqual(dueNow(halfPastTwo, at(3, 29, 3, 31), at(3, 29, 1)), { what: "run", day: "2026-03-29" });
  // 25 October 2026: 02:30 comes twice.
  const second = at(10, 25, 2, 30) + 3_600_000;
  assert.deepEqual(dueNow({ ...halfPastTwo, timedDay: "2026-10-25" }, second, second), { what: "nothing" });
  assert.deepEqual(dueNow(nine, at(10, 25, 9, 1), at(10, 25, 9, 1)), { what: "run", day: "2026-10-25" });
});

test("three days nobody looked are three missed times, each with its day, and none before the time was set", () => {
  const job = { ...nine, timedDay: "2026-05-30", timedFrom: at(5, 20, 8) };
  assert.deepEqual(dueNow(job, at(6, 2, 15), at(6, 2, 15)), { what: "missed", day: "2026-06-02", earlier: ["2026-05-31", "2026-06-01"] });
  assert.deepEqual(dueNow(job, at(6, 2, 9, 1), at(6, 2, 9, 1)), { what: "run", day: "2026-06-02", earlier: ["2026-05-31", "2026-06-01"] });
  assert.equal(dueNow({ ...nine, timedFrom: at(6, 2, 8) }, at(6, 2, 15), at(6, 2, 15)).what, "missed");
  assert.ok(!("earlier" in dueNow({ ...nine, timedFrom: at(6, 2, 8) }, at(6, 2, 15), at(6, 2, 15))));
});

test("a clock put back counts no day a second time", () => {
  const dealt = { ...nine, timedDay: "2026-06-02", timedFrom: at(5, 20, 8) };
  for (const now of [at(6, 2, 15), at(6, 1, 15), at(5, 25, 10)]) assert.deepEqual(dueNow(dealt, now, now), { what: "nothing" });
});
