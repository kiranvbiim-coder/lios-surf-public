import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HistoryList } from "./History";
import type { HistoryData, HistoryStep } from "./historyLogic";

const now = new Date(2026, 11, 21, 15, 30);
const when = (h: number, mi: number) => Math.floor(new Date(2026, 11, 21, h, mi).getTime() / 1000);
const step = (id: string, label: string, over: Partial<HistoryStep> = {}): HistoryStep => ({ id, time: when(14, 5), label, kind: "assistant", files: [{ path: "doc.txt", change: "changed" }], moreFiles: 0, ...over });
const data = (steps: HistoryStep[], over: Partial<HistoryData> = {}): HistoryData => ({ enabled: true, reason: null, steps, ...over });
const noop = () => {};
const show = (d: HistoryData | null, more: Partial<Parameters<typeof HistoryList>[0]> = {}) =>
  renderToStaticMarkup(createElement(HistoryList, { data: d, now, asking: null, busy: false, notice: null, problem: null, onAsk: noop, onConfirm: noop, onCancel: noop, ...more }));

const three = data([step("c3", "Add a login page"), step("b2", "Fix the footer", { time: when(13, 0) }), step("a1", "The folder as it was when the history began", { kind: "start", files: [] })]);

test("each older step has 'Go back to here'; the newest is marked 'Now' and cannot be gone back to", () => {
  const html = show(three);
  assert.equal(html.split(">Go back to here<").length - 1, 2, "two older steps, two buttons");
  assert.ok(html.includes("Now") && html.includes("Add a login page") && html.includes("Fix the footer") && html.includes("doc.txt (changed)"));
  assert.ok(html.includes('aria-label="Go back to here: Fix the footer"'), "each button names its step");
  assert.ok(!html.includes("Go back to here: Add a login page"), "no button on the step that is now");
});

test("asking about a step shows the confirmation with its time and 'your current files are saved first', and nothing else can be asked meanwhile", () => {
  const html = show(three, { asking: "b2" });
  assert.ok(html.includes("Your files will be put back as they were at 13:00 today. Your current files are saved first."), html);
  assert.ok(html.includes(">Go back<") && html.includes(">Cancel<"));
  assert.match(html, /<button[^>]*disabled[^>]*>Go back to here/, "the other older step's button is off while one question is open");
});

test("while putting files back the buttons are off and the card says so", () => {
  const html = show(three, { asking: "b2", busy: true });
  assert.match(html, /<button[^>]*disabled[^>]*>Putting your files back…/);
  assert.match(html, /<button[^>]*disabled[^>]*>Cancel/);
});

test("a folder that is too big or too broad says why in plain words and shows no steps", () => {
  const reason = "This folder has more than 20,000 files, so a history is not kept for it. A smaller project folder gets one.";
  const html = show(data([], { enabled: false, reason }));
  assert.ok(html.includes(reason) && !html.includes("Nothing yet") && !html.includes("history-list"));
});

test("an empty history says what will happen, and a failure is shown as an alert in plain words", () => {
  assert.ok(show(data([])).includes("Nothing yet. After the assistant changes your files"));
  assert.ok(show(null).includes("Looking at the saved steps"));
  assert.match(show(three, { problem: "That step could not be found." }), /role="alert">That step could not be found\./);
  assert.ok(show(three, { notice: "Done. Your files are as they were at 13:00 today." }).includes("Done. Your files are as they were"));
});

test("many files under a step: three are named and the rest counted", () => {
  const many = step("x1", "Big change", { files: ["a", "b", "c", "d", "e"].map((p) => ({ path: `${p}.txt`, change: "added" as const })), moreFiles: 4 });
  const html = show(data([many, step("a1", "start", { kind: "start" })]));
  assert.ok(html.includes("a.txt (new)") && html.includes("c.txt (new)") && !html.includes("d.txt") && html.includes("and 6 more") && html.includes("9 files"));
});

test("no step shows a word about the storage tool", () => {
  const html = show(three, { asking: "b2" }).toLowerCase();
  for (const banned of ["git", "commit", "revert", "checkout", "repository", "snapshot"]) assert.ok(!html.replace(/digit/g, "").includes(banned), banned);
});

test("while the AI works nothing can be put back, and the pane says why", () => {
  const html = show(three, { working: true });
  assert.equal(html.split(">Go back to here<").length - 1, html.split(/<button[^>]*disabled[^>]*>Go back to here/).length - 1);
  assert.ok(html.includes("The AI is working"), html);
  assert.match(show(three, { asking: "b2", working: true }), /<button[^>]*confirm[^>]*disabled[^>]*>Go back</, "a question that was open before the AI began cannot be answered yes either");
});
