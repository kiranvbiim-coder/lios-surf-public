import assert from "node:assert/strict";
import { test } from "node:test";
import { FIRST_FRAME_MS, answerIds, awaitingFirstBlock, clock, commentaryIds, picturesOfAnswers, settleAssistant, silent, statusLine, stepClock, withAnswer, workingLine } from "./liveTurn";
import { withThinking } from "./steps";

const t = (id: number, role: string, extra: object = {}) => ({ id, role, ...extra });
const tool = (id: number) => t(id, "tool", { tool: {} });

test("the first-frame line is due the instant a message is sent, before any engine event", () => {
  assert.ok(FIRST_FRAME_MS <= 300);
  assert.equal(awaitingFirstBlock([t(1, "user")]), true);
  assert.equal(awaitingFirstBlock([t(0, "assistant"), t(1, "user")]), true); // an older answer does not count
  assert.equal(awaitingFirstBlock([]), false);
});

test("the first-frame line gives way to the first real block", () => {
  assert.equal(awaitingFirstBlock([t(1, "user"), t(2, "thinking")]), false);
  assert.equal(awaitingFirstBlock([t(1, "user"), tool(2)]), false);
  assert.equal(awaitingFirstBlock([t(1, "user"), t(2, "assistant")]), false);
  assert.equal(awaitingFirstBlock([t(1, "user"), t(2, "user", { queued: true })]), true); // a queued message is not a block
  assert.equal(awaitingFirstBlock([t(1, "user"), t(2, "notice")]), true);
});

test("timer text", () => {
  assert.equal(clock(0), "0 s");
  assert.equal(clock(999), "0 s");
  assert.equal(clock(12400), "12 s");
  assert.equal(clock(65000), "1 min 05 s");
  assert.equal(clock(-5), "0 s");
  assert.equal(statusLine(null, 3000), "Thinking… 3 s");
  assert.equal(statusLine("Reading a file…", 5000), "Reading a file… 5 s");
  assert.equal(statusLine("", 0), "Thinking… 0 s");
  assert.equal(stepClock(1000, 5500), "4 s");
  assert.equal(stepClock(undefined, 5500), "");
});

test("commentary between steps is told from the final answer", () => {
  const turns = [t(1, "user"), t(2, "thinking"), t(3, "assistant"), tool(4), t(5, "assistant"), tool(6), tool(7), t(8, "assistant")];
  assert.deepEqual([...commentaryIds(turns)].sort(), [3, 5]);
  // the next question starts afresh; a message queued mid-run does not
  assert.deepEqual([...commentaryIds([t(1, "user"), t(2, "assistant"), t(3, "user"), tool(4)])], []);
  assert.deepEqual([...commentaryIds([t(1, "user"), t(2, "assistant"), t(3, "user", { queued: true }), tool(4)])], [2]);
  // only text before any step is the answer when no step follows
  assert.deepEqual([...commentaryIds([t(1, "user"), t(2, "assistant")])], []);
});

test("a picture the AI made is something real, and never the answer's text", () => {
  assert.equal(awaitingFirstBlock([t(1, "user"), t(2, "picture")]), false);
  assert.deepEqual([...answerIds([t(1, "user"), t(2, "assistant"), t(3, "picture")])], [2]);
});

test("only the last text of a turn is its answer", () => {
  const turns = [t(1, "user"), t(2, "assistant"), t(3, "thinking"), t(4, "assistant"), t(5, "note"), t(6, "user", { queued: true }), t(7, "user"), t(8, "assistant"), tool(9)];
  assert.deepEqual([...answerIds(turns)], [4, 8]);
  assert.deepEqual([...answerIds([t(1, "user")])], []);
});

test("blocks keep their order: reasoning, commentary, step, reasoning, answer", () => {
  let all: { id: number; role: string; text: string; live?: boolean }[] = [{ id: 1, role: "user", text: "q" }];
  all = withThinking(settleAssistant(all), "hmm", 2, 0);
  all = [...all.map((x) => (x.role === "thinking" ? { ...x, live: false } : x)), { id: 3, role: "assistant", text: "Let me look.", live: true }];
  all = withThinking(settleAssistant(all), "more", 4, 0); // reasoning after commentary: commentary stops streaming
  assert.equal(all.find((x) => x.id === 3)?.live, false);
  assert.deepEqual(all.map((x) => x.role), ["user", "thinking", "assistant", "thinking"]);
});


test("the engine's own row: a retry counts down, making room counts up", () => {
  const retry = { key: "retry", text: "Retrying (1/3)", reason: "503 overloaded", since: 1000, until: 3000 };
  assert.equal(workingLine(retry, 1000), "Retrying (1/3) in 2.0s \u00b7 503 overloaded");
  assert.equal(workingLine(retry, 2600), "Retrying (1/3) in 400ms \u00b7 503 overloaded");
  assert.equal(workingLine(retry, 9000), "Retrying (1/3) \u00b7 503 overloaded");
  assert.equal(workingLine({ ...retry, reason: undefined }, 1000), "Retrying (1/3) in 2.0s\u2026");
  const noon = new Date(2026, 11, 22, 12, 0).getTime();
  const long = { key: "retry", text: "Retrying (1/3)", reason: "Claude account usage limit reached", since: noon };
  assert.equal(workingLine({ ...long, until: noon + 100 * 60_000 }, noon), "Waiting until 13:40 \u00b7 Claude account usage limit reached");
  assert.equal(workingLine({ ...long, until: noon + 21 * 3_600_000 }, noon), "Waiting until tomorrow 09:00 \u00b7 Claude account usage limit reached");
  assert.equal(workingLine({ ...long, until: noon + 100 * 60_000 }, noon + 99.5 * 60_000), "Retrying (1/3) in 30.0s \u00b7 Claude account usage limit reached");
  assert.equal(workingLine({ key: "compaction", text: "Context overflow detected, Compacting\u2026", since: 0 }, 4000), "Context overflow detected, Compacting\u2026 4 s");
});

test("after ten seconds without a word the line says that nothing has come, but not while a step runs", () => {
  assert.ok(!silent("Thinking…", 29_900) && silent("Thinking…", 30_000) && silent(null, 30_000) && !silent("Running a command…", 60_000));
});

test("two messages of one turn stay two texts, and one message stays one", () => {
  type T = { id: number; role: string; text?: string; live?: boolean; messageId?: string | null };
  let all: T[] = [t(1, "user")];
  for (const [text, message, id] of [["I started ", "m1", 2], ["a helper.", "m1", 3], ["It is done.", "m2", 4]] as const) all = withAnswer(all, text, message, id);
  assert.deepEqual(all.slice(1).map((x) => [x.text, x.live]), [["I started a helper.", false], ["It is done.", true]]);
  all = withAnswer([...all, t(5, "limit")], " All of it.", "m2", 6); // a line of the app's own does not cut a sentence in two
  assert.deepEqual(all.slice(2).map((x) => [x.role, x.text]), [["assistant", "It is done. All of it."], ["limit", undefined]]);
});

test("a picture stands above the last line of the answer it belongs to, and a picture without an answer stands alone", () => {
  const all = [t(1, "user"), t(2, "assistant"), t(3, "picture"), t(4, "picture"), t(5, "user"), t(6, "picture")];
  assert.deepEqual([...picturesOfAnswers(all, answerIds(all))].map(([id, list]) => [id, list.map((x) => x.id)]), [[2, [3, 4]]]);
});
