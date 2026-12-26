/** The rules for the Tasks tab, the goal and the line in the chat. Pure, so they are tested without a window.
 *  The host sends a whole snapshot (`plan` event) whenever the AI's task list or goal changes; the words in it are masked there. */
import { brand } from "./brand";
import type { GoalView, PlanStep, PlanView } from "./ipc";
import { ux } from "./uxText";

export type { GoalView, PlanStep, PlanView };

export const NO_PLAN: PlanView = { state: "none", steps: [], goal: null };

/** The tab has anything to show at all. */
export const hasAnything = (p: PlanView) => p.state !== "none" || p.steps.length > 0 || p.goal !== null;

export const stepWord = (s: PlanStep): string =>
  s.status === "doing" ? ux.planStepDoing : s.status === "done" ? ux.planStepDone : s.status === "failed" ? ux.planStepFailed : s.status === "skipped" ? ux.planStepSkipped : ux.planStepTodo;

/** "Finance Suite: bond price"; the task's own words otherwise. */
export const stepText = (s: PlanStep) => brand(s.suite ? ux.planSuiteStep(s.suite, s.text) : s.text);
export const stepSpoken = (n: number, s: PlanStep) => ux.planStepSpoken(n, stepText(s), stepWord(s));

/** The task to name in the chat: the one being done, else the next one waiting. Its place counts from 1. */
export function currentStep(p: PlanView): { n: number; step: PlanStep } | null {
  let i = p.steps.findIndex((s) => s.status === "doing");
  if (i < 0) i = p.steps.findIndex((s) => s.status === "todo");
  return i < 0 ? null : { n: i + 1, step: p.steps[i] };
}

/** One line for the chat while the AI works through its tasks: "Task 2 of 4: Finance Suite: bond price"; nothing otherwise. */
export function stripText(p: PlanView): string | null {
  if (p.state !== "running") return null;
  const c = currentStep(p);
  return c ? ux.planStrip(c.n, p.steps.length, stepText(c.step)) : null;
}

/** The sentence under the tab's title. */
export function stateText(p: PlanView): string | null {
  switch (p.state) {
    case "running": return p.steps.length > 0 ? ux.planRunning : null;
    case "done": return ux.planDone;
    case "stopped": return ux.planStopped;
    default: return null;
  }
}

/** How many tasks are done: "2 of 4 done"; null when there are no tasks. */
export const doneCount = (p: PlanView) => p.steps.filter((s) => s.status === "done").length;
export const progressText = (p: PlanView): string | null => (p.steps.length === 0 ? null : ux.planDoneCount(doneCount(p), p.steps.length));

export const goalWord = (g: GoalView): string => (g.status === "active" ? ux.goalActive : g.status === "paused" ? ux.goalPaused : g.status === "done" ? ux.goalDone : ux.goalLimit);
/** The answer to a press on the Goal page (`RpcGoalResult` as text), in words. */
export function goalSays(answer: string, op: string): string {
  const goal = (JSON.parse(answer) as { goal?: { objective?: unknown; status?: unknown } | null } | null)?.goal ?? null;
  if (op === "drop" || goal?.status === "dropped") return "The goal is dropped.";
  if (!goal || typeof goal.objective !== "string") return "No goal is set.";
  const now = goal.status === "active" ? ux.goalActive : goal.status === "paused" ? ux.goalPaused : goal.status === "complete" ? ux.goalDone : ux.goalLimit;
  return `${now}: ${goal.objective}`;
}
/** What the goal has used of what it may use; nothing before it used anything. */
export const goalSpent = (g: GoalView): string | null => (g.tokensUsed || g.tokenBudget ? ux.goalSpent((g.tokensUsed ?? 0).toLocaleString("en-US"), g.tokenBudget?.toLocaleString("en-US")) : null);
/** Pause shows while the goal can be paused, Resume while it can be resumed; Drop while it has not ended. */
export const canDropGoal = (g: GoalView) => g.status === "active" || g.status === "paused";
