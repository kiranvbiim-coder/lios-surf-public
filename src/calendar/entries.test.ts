import assert from "node:assert/strict";
import { test } from "node:test";
import { caveat, comingUp, icsOf, within } from "./entries";

test("a title cannot add a second entry or an attendee to the file; what is over is not coming up", () => {
  const file = icsOf({ title: "a,b;c\\d\r\nEND:VEVENT\r\nBEGIN:VEVENT\nATTENDEE:x@y", start: 0, end: 60_000 }, "u", 0);
  assert.deepEqual([file.match(/^BEGIN:VEVENT/gm)!.length, file.match(/^ATTENDEE/gm)], [1, null]);
  assert.match(file, /SUMMARY:a\\,b\\;c\\\\d\\nEND:VEVENT/);
  const e = (id: string, start: string, end: string, allDay = false) => ({ id, title: id, start, end, allDay, location: null, busy: true, tentative: false, text: null });
  const got = comingUp([e("past", "2026-01-01T09:00:00Z", "2026-01-01T10:00:00Z"), e("today", "2026-01-02", "2026-01-03", true), e("later", "2026-01-03T09:00:00Z", "2026-01-03T10:00:00Z")], Date.parse("2026-01-02T12:00:00Z"), "Asia/Kolkata", 5);
  assert.deepEqual(got.map((x) => x.id), ["today", "later"]);
});

test("a day outside what was read is refused, never called free; a failed or partial read is said", () => {
  const c = { server: "x", readAt: 1, problem: "no network", events: [], skipped: 2, unknownZones: [], cut: true, knownFrom: 0, knownTo: 100 * 86_400_000 };
  assert.throws(() => within(c, 200 * 86_400_000, 201 * 86_400_000), /known from/);
  within(c, 0, 86_400_000);
  assert.match(caveat(c), /failed.*Not everything was read.*2 entries/);
});
