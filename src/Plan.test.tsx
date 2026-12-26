import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PlanPane, PlanStrip } from "./Plan";
import { brandEvent } from "./engineText";
import type { PlanView, Sequenced } from "./ipc";

const step = (text: string, status: PlanView["steps"][0]["status"], suite: string | null = null, needsOk = false) => ({ text, status, suite, needsOk });
const base: PlanView = { state: "running", goal: { text: "Get the notes in order", status: "active", canPause: true, canResume: false }, steps: [step("Read", "done"), step("price", "doing", "Finance"), step("Rename", "todo", null, true)] };
const pane = (p: PlanView) => renderToStaticMarkup(createElement(PlanPane, { plan: p, projectId: "p", sessionId: "s", onProblem: () => {} }));

test("tasks: the Suite is named and the count shows; no task claims to ask first", () => {
  const html = pane(base);
  for (const want of ["Finance Suite: price", "1 of 3 done", "Doing now"]) assert.ok(html.includes(want), want);
  for (const gone of ["Asks you first", "always ask you first"]) assert.ok(!html.includes(gone), gone);
});

test("goal: its words and status show with Pause and Drop while active, Resume while paused, nothing to press when reached", () => {
  const html = pane(base);
  assert.ok(html.includes("Get the notes in order") && html.includes("Working on it") && html.includes(">Pause<") && html.includes("Drop the goal") && !html.includes(">Resume<"));
  const paused = pane({ ...base, goal: { text: "g", status: "paused", canPause: false, canResume: true } });
  assert.ok(paused.includes(">Resume<") && !paused.includes(">Pause<"));
  const done = pane({ ...base, steps: [], goal: { text: "g", status: "done", canPause: false, canResume: false } });
  assert.ok(![">Pause<", ">Resume<", "Drop the goal"].some((b) => done.includes(b)) && done.includes("Reached"));
});

test("nothing asks for approval, plans first or repeats; an empty tab says so", () => {
  const html = pane(base);
  for (const no of ["Approve", "Ask for changes", "Plan first", "later", "Repeat", "Stop all"]) assert.ok(!html.includes(no), no);
  assert.ok(pane({ state: "none", steps: [], goal: null }).includes("No tasks or goal yet"));
});

test("the chat strip is a line with the task while running, and nothing otherwise", () => {
  assert.ok(renderToStaticMarkup(createElement(PlanStrip, { plan: base, onOpen: () => {} })).includes("Task 2 of 3: Finance Suite: price"));
  assert.equal(renderToStaticMarkup(createElement(PlanStrip, { plan: { ...base, state: "done" }, onOpen: () => {} })), "");
});

test("goal: what it has used is said, with its limit when it has one, and nothing before anything was used", () => {
  const goal = { text: "g", status: "active", canPause: true, canResume: false } as const;
  assert.ok(pane({ ...base, goal: { ...goal, tokensUsed: 12400, tokenBudget: 50000 } as never }).includes("12,400 of 50,000 tokens used"));
  assert.ok(pane({ ...base, goal: { ...goal, tokensUsed: 12400 } as never }).includes("12,400 tokens used"));
  assert.ok(!pane({ ...base, goal: { ...goal, tokensUsed: 0 } as never }).includes("tokens"));
});

test("a task has a box to tick that says what it is; what the AI left out has none", () => {
  const html = pane({ ...base, steps: [step("Read", "done"), step("Write", "todo"), step("Post", "skipped")] });
  assert.equal(html.match(/role="checkbox"/g)?.length, 2);
  assert.ok(html.includes('aria-checked="true"') && html.includes('aria-checked="false"') && html.includes('aria-label="Write"'), html);
});

test("the words of a task go back as they came: the engine's name in them is changed only where they are drawn", () => {
  const came = brandEvent({ seq: 1, run: 1, kind: "plan", plan: { ...base, steps: [step("Update omp", "todo")] } } as unknown as Sequenced) as unknown as { plan: PlanView };
  assert.equal(came.plan.steps[0].text, "Update omp", "else the task is not found when it is ticked");
  const html = pane(came.plan);
  assert.ok(html.includes("Update LiOS") && !/\bomp\b/.test(html), html);
});
