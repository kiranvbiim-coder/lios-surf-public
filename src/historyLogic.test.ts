import assert from "node:assert/strict";
import { test } from "node:test";
import { type HistoryStep, confirmText, doneText, filesSummary, stepTitle, whenText } from "./historyLogic";

const at = (y: number, mo: number, d: number, h: number, mi: number) => Math.floor(new Date(y, mo - 1, d, h, mi).getTime() / 1000);
const now = new Date(2026, 11, 21, 15, 30);
const step = (over: Partial<HistoryStep> = {}): HistoryStep => ({ id: "a".repeat(40), time: at(2026, 12, 21, 14, 5), label: "Add a login page", kind: "assistant", files: [], moreFiles: 0, ...over });

test("a time is said on the person's own clock: today, yesterday, a date, and the year only when it is another year", () => {
  assert.equal(whenText(at(2026, 12, 21, 14, 5), now), "14:05 today");
  assert.equal(whenText(at(2026, 12, 20, 9, 2), now), "09:02 yesterday");
  assert.equal(whenText(at(2026, 12, 3, 23, 59), now), "23:59 on 3 December");
  assert.equal(whenText(at(2025, 1, 31, 0, 0), now), "00:00 on 31 January 2025");
  assert.equal(whenText(at(2026, 12, 20, 23, 0), new Date(2026, 11, 21, 0, 10)), "23:00 yesterday", "yesterday is a calendar day, not 24 hours");
});

test("the confirmation says when the files will be put back to and that the current files are saved first", () => {
  assert.equal(confirmText(step(), now), "Your files will be put back as they were at 14:05 today. Your current files are saved first.");
  assert.match(doneText(step(), now), /^Done\. Your files are as they were at 14:05 today\./);
});

test("nothing on a step names the storage tool", () => {
  const words = [confirmText(step(), now), doneText(step(), now), filesSummary(step()), stepTitle(step({ label: "  " }))].join(" ").toLowerCase();
  for (const banned of ["git", "commit", "revert", "checkout", "branch", "hash", "repository"]) assert.ok(!words.includes(banned), banned);
});

test("the file line counts the named files and the ones not named", () => {
  assert.equal(filesSummary(step()), "No files changed");
  assert.equal(filesSummary(step({ files: [{ path: "a.txt", change: "added" }] })), "1 file");
  assert.equal(filesSummary(step({ files: [{ path: "a.txt", change: "added" }, { path: "b.txt", change: "changed" }], moreFiles: 8 })), "10 files");
  assert.equal(stepTitle(step({ label: "" })), "Changes by the assistant");
});
