import assert from "node:assert/strict";
import { test } from "node:test";
import { withThinking } from "./steps";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { ThinkingBlock } from "./ThinkingBlock";
import { chatControlsWords, pastOf, thinkingLabel, thoughtLabel, thoughtLine, thoughtParts } from "./steps";

test("a Suite's present-tense words are turned to the past tense", () => {
  assert.equal(pastOf("Working out the bond price…"), "Worked out the bond price");
  assert.equal(pastOf("Creating the invoice"), "Created the invoice");
  assert.equal(pastOf("Running a check"), "Ran a check");
  assert.equal(pastOf("Planning the week"), "Planned the week");
  assert.equal(pastOf("Bond price"), null); assert.equal(pastOf("Copying it"), "Copied it");
});
test("'Thought for N seconds' is never zero and says one second in the singular", () => {
  assert.equal(thoughtLabel(0), "Thought for 1 second");
  assert.equal(thoughtLabel(1400), "Thought for 1 second");
  assert.equal(thoughtLabel(12400), "Thought for 12 seconds");
  assert.equal(thoughtLabel(75000), "Thought for 1 min 15 s");
});
test("Settings words: a cap from the administrator is said in words, a bad signed file gives the careful sentence, nothing otherwise", () => {
  const base = { thinking: true, thinkingOffByAdmin: false, policyProblem: null, company: false };
  assert.deepEqual(chatControlsWords(base), { thinking: null, problem: null });
  assert.deepEqual(chatControlsWords({ ...base, thinkingOffByAdmin: true, thinking: false }), { thinking: "Your administrator has turned the AI's thinking off", problem: null });
  assert.equal(chatControlsWords({ ...base, policyProblem: "The administrator's settings file could not be checked, so the most careful setting applies." }).problem, "The administrator's settings file could not be checked, so the most careful setting applies.");
});

test("the thinking block's header says Thinking… while it streams and the time after", () => {
  assert.equal(thinkingLabel(true, 90000), "Thinking…");
  assert.equal(thinkingLabel(false, 4000), "Thought for 4 seconds");
});
test("one line of a thought is plain words: the first for a closed header, the newest title for the live line", () => {
  const text = "**Reading the file**\nIt has two sheets.\n\n## Now the totals\nThey differ.";
  assert.equal(thoughtLine(text, "first"), "Reading the file");
  assert.equal(thoughtLine(text, "newest"), "Now the totals");
  assert.equal(thoughtLine(`${text}\n\nA last sentence with **one** bold word.`, "newest"), "Now the totals", "a sentence is no title");
  assert.equal(thoughtLine("- compare the rows\n\nthen the sums", "newest"), "compare the rows", "without a title, the first line");
  assert.equal(thoughtLine("x".repeat(200), "first", 20), `${"x".repeat(19)}…`);
  assert.equal(thoughtLine("  \n ", "newest"), "");
});

test("a provider that sends no reasoning leaves the chat with no thinking block and no 'Thought for 0 seconds'", () => {
  type T = { id: number; role: string; text: string; live?: boolean; startedAt?: number };
  let turns: T[] = [{ id: 1, role: "user", text: "hello" }];
  for (const fragment of ["", ""]) turns = withThinking(turns, fragment, 9, 0);
  turns = [...turns, { id: 2, role: "assistant", text: "Hi", live: true }];
  assert.equal(turns.some((t) => t.role === "thinking"), false);
  const html = turns.filter((t) => t.role === "thinking").map((t) => renderToStaticMarkup(createElement(ThinkingBlock, { text: t.text, live: false, startedAt: 0 }))).join("");
  assert.doesNotMatch(html, /Thought for/);
  assert.equal(renderToStaticMarkup(createElement(ThinkingBlock, { text: "", live: false, startedAt: Date.now() })), "");
  // With reasoning the block appears and grows.
  const some = withThinking(withThinking(turns, "Weigh", 10, 5), "ing", 11, 6);
  assert.equal(some.filter((t) => t.role === "thinking").length, 1);
  assert.equal(some[some.length - 1].text, "Weighing");
});

import { withToolDraft, withToolStart } from "./steps";

type T = { id: number; role: string; text: string; live?: boolean; tool?: import("./steps").StepTool & { callId: string } };

test("a call the model is writing becomes one running step that the engine's start then takes over", () => {
  let turns: T[] = [{ id: 1, role: "assistant", text: "Let me write it.", live: true }];
  turns = withToolDraft(turns, { id: "c1", name: "write", args: "path: notes.txt\ncontent:\nDeploy" }, 2, 1000);
  assert.equal(turns.length, 2);
  assert.equal(turns[0].live, false, "the sentence before the call is no longer live");
  assert.equal(turns[1].tool?.draft, "path: notes.txt\ncontent:\nDeploy");
  turns = withToolDraft(turns, { id: "c1", name: "write", args: "path: notes.txt\ncontent:\nDeploy with care" }, 3, 1100);
  assert.equal(turns.length, 2, "the same call is one step");
  turns = withToolStart(turns, { id: "c1", name: "write", intent: "Write the notes", view: { args: { path: "notes.txt" } } }, 4, 1200);
  assert.equal(turns.length, 2, "the engine's start does not add a second row");
  assert.equal(turns[1].tool?.draft, null);
  assert.equal(turns[1].tool?.startedAt, 1000, "the clock keeps running from the first fragment");
  const fresh = withToolStart([] as T[], { id: "c2", name: "read", intent: null, view: { args: { path: "a.txt" } } }, 5, 2000);
  assert.equal(fresh.length, 1, "a call that was never previewed is added at its start");
});


test("a long thought is cut into parts at blank lines, never inside code, and loses no words", () => {
  const code = "```\nfirst\n\nsecond\n```", text = ["a".repeat(30), code, "b".repeat(30), "c"].join("\n\n");
  const parts = thoughtParts(text, 20);
  assert.equal(parts.join("\n\n"), text);
  assert.ok(parts.length > 1 && parts.every((p) => (p.match(/```/g)?.length ?? 0) % 2 === 0), "a code block stays whole");
  assert.deepEqual(thoughtParts("short\n\ntext"), ["short\n\ntext"]);
});
