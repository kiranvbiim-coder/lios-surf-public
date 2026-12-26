import assert from "node:assert/strict";
import { test } from "node:test";
import type { GoalView, PlanStep, PlanView } from "./ipc";
import { NO_PLAN, canDropGoal, currentStep, doneCount, goalSays, goalWord, hasAnything, progressText, stateText, stepText, stripText } from "./planLogic";
import { ux } from "./uxText";

const st = (text: string, status: PlanStep["status"], suite: string | null = null, needsOk = false): PlanStep => ({ text, status, suite, needsOk });
const plan = (state: PlanView["state"], steps: PlanStep[], goal: GoalView | null = null): PlanView => ({ state, steps, goal });
const goal = (status: GoalView["status"]): GoalView => ({ text: "g", status, canPause: status === "active", canResume: status === "paused" });
const four = [st("a", "done"), st("b", "doing", "Finance"), st("c", "todo", null, true), st("d", "todo")];

test("strip: 'Task 2 of 4: ...' names the task being done, with its Suite; the next waiting one when none is being done", () => {
  assert.equal(stripText(plan("running", four)), "Task 2 of 4: Finance Suite: b");
  assert.equal(stripText(plan("running", [st("a", "done"), st("b", "todo"), st("c", "todo")])), "Task 2 of 3: b");
  assert.equal(currentStep(plan("running", four))?.n, 2);
});

test("strip: nothing when there are no tasks, they are finished or stopped, or none is left", () => {
  for (const s of ["none", "done", "stopped"] as const) assert.equal(stripText(plan(s, four)), null, s);
  assert.equal(stripText(plan("running", [st("a", "done")])), null);
  assert.equal(stripText(plan("running", [])), null);
});

test("counts and order: done tasks are counted, the host's order is kept, failed and skipped are not 'done'", () => {
  assert.equal(doneCount(plan("running", four)), 1);
  assert.deepEqual(four.map(stepText), ["a", "Finance Suite: b", "c", "d"]);
  assert.equal(progressText(plan("running", four)), "1 of 4 done");
  assert.equal(doneCount(plan("done", [st("a", "failed"), st("b", "skipped")])), 0);
  assert.equal(progressText(plan("running", [])), null);
});

test("the tab has something to show when there are tasks or a goal; state sentences are in words", () => {
  assert.equal(hasAnything(NO_PLAN), false);
  assert.equal(hasAnything(plan("none", [], goal("paused"))), true);
  assert.equal(hasAnything(plan("running", four)), true);
  assert.equal(stateText(NO_PLAN), null);
  assert.equal(stateText(plan("running", four)), ux.planRunning);
  assert.equal(stateText(plan("done", four)), ux.planDone);
  assert.equal(stateText(plan("stopped", four)), ux.planStopped);
});

test("goal: each status has its own words; it can be dropped only while it is active or paused", () => {
  assert.deepEqual((["active", "paused", "done", "limit"] as const).map((s) => goalWord(goal(s))), ["Working on it", "Paused", "Reached", "Stopped at the usage limit"]);
  assert.deepEqual((["active", "paused", "done", "limit"] as const).map((s) => canDropGoal(goal(s))), [true, true, false, false]);
});

test("plain words: nothing on the Tasks screen says command, tool, script, process, shell, terminal or engine, promises a plan or an approval, or shows a slash", () => {
  const BAD = /\b(commands?|tools?|scripts?|process(?:es)?|bash|shell|terminal|engine|omp|approv\w*|plans?|loops?|schedul\w*)\b|\//i;
  const keys = Object.keys(ux).filter((k) => /^(plan|goal|jump)/.test(k)) as (keyof typeof ux)[];
  assert.ok(keys.length > 25);
  const all = keys.map((k) => { const v = ux[k] as unknown; return typeof v === "function" ? (v as (...a: unknown[]) => string)(...Array.from({ length: (v as () => void).length }, (_, i) => (k === "planSuiteStep" || (k === "planStepSpoken" && i > 0) || (k === "planStrip" && i === 2) ? "Notes" : 2))) : String(v); });
  for (const t of all) assert.ok(!BAD.test(t), `on screen: ${t}`);
  for (const t of all) assert.ok(t.trim().length > 0 && !t.includes("undefined") && !t.includes("NaN"), `empty or broken: ${t}`);
  assert.equal(Object.keys(ux).filter((k) => /^later|^planFirst|Approve|Approv/i.test(k)).length, 0, "no strings for loops, schedules, plan-first or approval remain");
});

test("the Goal page says in words what came back, never as code", () => {
  const goal = (status: string) => JSON.stringify({ goal: { id: "g", objective: "Sort the notes", status, tokensUsed: 3 }, remainingTokens: null });
  assert.equal(goalSays('{\n  "goal": null\n}', "get"), "No goal is set.");
  assert.equal(goalSays("null", "pause"), "No goal is set.");
  assert.equal(goalSays(goal("active"), "create"), "Working on it: Sort the notes");
  assert.equal(goalSays(goal("paused"), "pause"), "Paused: Sort the notes");
  assert.equal(goalSays(goal("budget-limited"), "get"), "Stopped at the usage limit: Sort the notes");
  assert.equal(goalSays(goal("dropped"), "drop"), "The goal is dropped.");
  assert.equal(goalSays('{"goal":null}', "drop"), "The goal is dropped.");
});
