import { newLook } from "./newlook/look";
import { type FormEvent, useEffect, useState } from "react";
import { Button, Field } from "./kit/parts";
import { Menu, type MenuItem } from "./kit/Menu";
import { type GoalView, type PlanStep, type TaskChange, goalOp, taskList } from "./ipc";
import { currentStep, type PlanView, canDropGoal, goalSpent, goalWord, hasAnything, progressText, stateText, stepSpoken, stepText, stepWord, stripText } from "./planLogic";
import { Ring } from "./scene/Ring";
import { taskState } from "./scene/ringLogic";
import { ux } from "./uxText";

/** The line in the chat while the AI works through its tasks. A button: it brings the Tasks tab forward. */
export function PlanStrip({ plan, onOpen }: { plan: PlanView; onOpen: () => void }) {
  const text = stripText(plan);
  if (!text) return null;
  return (
    <div className="plan-strip" data-testid="plan-strip">
      {plan.steps.length > 1 ? <span className="plan-ring" data-added="" aria-hidden="true"><Ring size={24} tasks={plan.steps.map((s) => ({ name: "", state: taskState(s.status) }))} /></span> : <span className="h-dot s-working" aria-hidden="true" />}
      <span className="plan-strip-text" role="status" aria-live="polite">{newLook() ? <StripWords plan={plan} text={text} /> : text}</span>
      <button className="link" onClick={onOpen}>{ux.planStripShow}</button>
    </div>
  );
}

/** The new look's row: the step large, its number small before it, the next one under it. The same words as the old row. */
function StripWords({ plan, text }: { plan: PlanView; text: string }) {
  const at = text.indexOf(": "), now = currentStep(plan), next = now && plan.steps[now.n];
  return <>
    <span className="nl-task">{plan.goal?.status === "paused" && <em>Paused </em>}<small>{text.slice(0, at)}: </small><b>{text.slice(at + 2)}</b></span>
    {next && <small className="nl-next">Next: {stepText(next)}</small>}
  </>;
}

/** Pauses, goes on with or drops the goal. `failed`: it did not happen; the chat says so already. */
export const changeGoal = (projectId: string, sessionId: string, op: "pause" | "resume" | "drop", onProblem: (m: string) => void, failed?: () => void) => void goalOp(projectId, sessionId, op).catch(() => { failed?.(); onProblem(ux.goalFailed); });

const thousands = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}` : `${n}`);
/** The token limit of the goal as a dial (the guide's): from the same two figures the line says in words. */
function Dial({ used, most, label }: { used: number; most: number; label: string }) {
  const at = (deg: number, r: number) => { const t = ((deg - 90) * Math.PI) / 180; return `${(100 + r * Math.cos(t)).toFixed(1)} ${(100 + r * Math.sin(t)).toFixed(1)}`; };
  const turn = -135 + 270 * Math.min(1, used / most);
  return <figure className="goal-dial">
    <svg viewBox="0 0 200 178" role="img" aria-label={label}>
      <path className="arc" d={`M${at(-135, 82)} A82 82 0 1 1 ${at(101, 82)}`} />
      <path className="red" d={`M${at(101, 82)} A82 82 0 0 1 ${at(135, 82)}`} />
      {Array.from({ length: 9 }, (_, i) => -135 + i * 33.75).map((a) => <path key={a} className="tick" d={`M${at(a, 80)} L${at(a, 72)}`} />)}
      <path className="needle" style={{ transform: `rotate(${turn}deg)` }} d="M100 40 L100 18" />
      <text className="big" x="100" y="146">{thousands(used)}</text>
      <text className="unit" x="100" y="168">{used >= 1000 ? "k tokens" : "tokens"}</text>
    </svg>
    <figcaption>of {thousands(most)}{most >= 1000 ? "k" : ""} for this goal</figcaption>
  </figure>;
}

function Goal({ goal, projectId, sessionId, onProblem }: { goal: GoalView; projectId: string | null; sessionId: string | null; onProblem: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  useEffect(() => setBusy(false), [goal.status]);
  const run = (op: "pause" | "resume" | "drop") => {
    if (!projectId || !sessionId) return;
    setBusy(true);
    changeGoal(projectId, sessionId, op, onProblem, () => setBusy(false));
  };
  const ready = projectId !== null && sessionId !== null && !busy;
  return (
    <section className="goal" data-testid="goal" aria-label={ux.goalHeading}>
      <h3 className="goal-title">{ux.goalHeading}</h3>
      <p className="plan-goal" data-testid="plan-goal">{goal.text}</p>
      <p className="hint plan-state" role="status" aria-live="polite">{busy ? ux.goalWorking : goalWord(goal)}</p>
      {goalSpent(goal) && <p className="hint figures" data-testid="goal-spent">{goalSpent(goal)}</p>}
      {newLook() && goal.tokenBudget ? <Dial used={goal.tokensUsed ?? 0} most={goal.tokenBudget} label={goalSpent(goal) ?? ""} /> : null}
      <div className="plan-actions">
        {goal.canPause && <button className="btn" disabled={!ready} onClick={() => run("pause")}>{ux.goalPause}</button>}
        {goal.canResume && <button className="btn" disabled={!ready} onClick={() => run("resume")}>{ux.goalResume}</button>}
        {canDropGoal(goal) && <button className="btn" disabled={!ready} onClick={() => run("drop")}>{ux.goalDrop}</button>}
      </div>
      {goal.status === "active" && <p className="hint" data-testid="goal-rule">{ux.goalRule}</p>}
    </section>
  );
}

/** The sign before a task, and the press that ticks it. What the AI left out has nothing to tick. */
function Mark({ step, at, of, ready, onProblem }: { step: PlanStep; at: number; /** How many tasks there are. */ of: number; ready: boolean; onProblem: (m: string) => void }) {
  const [busy, setBusy] = useState(false), done = step.status === "done";
  const sign = done ? "✓" : step.status === "failed" ? "✕" : step.status === "skipped" ? "–" : step.status === "doing" ? "◐" : "○";
  if (step.status === "skipped") return <span className="plan-mark" aria-hidden="true">{sign}</span>;
  const press = () => { setBusy(true); void taskList({ at, of, phase: step.phase ?? "", text: step.text, done: !done }).then((there) => { if (!there) onProblem(ux.planTaskGone); }, () => onProblem(ux.planTickFailed)).finally(() => setBusy(false)); };
  return <button type="button" className="plan-mark plan-tick" data-added="" role="checkbox" aria-checked={done} aria-label={stepText(step)} title={done ? ux.planUntick : ux.planTick} disabled={!ready} aria-busy={busy || undefined} onClick={() => { if (!busy) press(); }}>{sign}</button>;
}

/** What else can be done with a task: only what makes sense for it as it stands. */
function TaskMenu({ step, at, of, ready, onProblem }: { step: PlanStep; at: number; of: number; ready: boolean; onProblem: (m: string) => void }) {
  const [busy, setBusy] = useState(false), open = ["todo", "doing", "failed"].includes(step.status);
  const act = (change: TaskChange, label: string): MenuItem => ({ id: change, label, danger: change === "remove", onPick: () => { setBusy(true); void taskList({ at, of, phase: step.phase ?? "", text: step.text, done: false, change }).then((there) => { if (!there) onProblem(ux.planTaskGone); }, () => onProblem(ux.planTickFailed)).finally(() => setBusy(false)); } });
  const items = [...(open && step.status !== "doing" ? [act("start", ux.taskStart)] : []), ...(open && at > 0 ? [act("first", ux.taskFirst)] : []), act(open ? "skip" : "reopen", open ? ux.taskSkip : ux.taskReopen), "line" as const, act("remove", ux.taskRemove)];
  return <span className="plan-more" data-added=""><Menu label={ux.taskMore(stepText(step))} icon="more" items={items} disabled={!ready} busy={busy} /></span>;
}

/** One more task, by the person; the AI has it at once. */
function AddTask({ of, onProblem }: { of: number; onProblem: (m: string) => void }) {
  const [text, setText] = useState(""), [busy, setBusy] = useState(false);
  const add = (e: FormEvent) => {
    e.preventDefault();
    if (busy || !text.trim()) return;
    setBusy(true);
    void taskList({ at: of, of, phase: "", text, done: false, change: "add" }).then((there) => { if (there) setText(""); else onProblem(ux.planTickFailed); }, () => onProblem(ux.planTickFailed)).finally(() => setBusy(false));
  };
  return <form className="plan-add" data-added="" onSubmit={add}><Field label={ux.taskAdd} labelHidden placeholder={ux.taskAdd} value={text} onChange={setText} /><Button quiet dense type="submit" disabled={busy || !text.trim()}>{ux.taskAddButton}</Button></form>;
}

/** The Tasks tab: the AI's tasks ticking, and the goal it keeps working on. */
export function PlanPane({ plan, projectId, sessionId, onProblem }: { plan: PlanView; projectId: string | null; sessionId: string | null; onProblem: (m: string) => void }) {
  const state = stateText(plan);
  const progress = progressText(plan);
  return (
    <div className="plan" data-testid="plan-pane">
      <h2 className="plan-title">{ux.planTab}</h2>
      {!hasAnything(plan) && <p className="hint">{ux.planNone}</p>}
      {plan.goal && <Goal goal={plan.goal} projectId={projectId} sessionId={sessionId} onProblem={onProblem} />}
      {(state || progress) && <p className="hint plan-state" role="status" aria-live="polite">{[state, progress].filter(Boolean).join(" ")}</p>}
      {plan.steps.length > 0 && (
        <ol className="plan-steps" aria-label={ux.planStepsLabel}>
          {plan.steps.map((s, i) => (
            <li key={`${i}-${s.text}`} className={`plan-step s-${s.status}`} data-testid="plan-step" aria-label={stepSpoken(i + 1, s)}>
              <Mark step={s} at={i} of={plan.steps.length} ready={projectId !== null && sessionId !== null} onProblem={onProblem} />
              <span className="plan-step-body">
                <span className="plan-step-text">{stepText(s)}</span>
                <span className="plan-step-meta"><span>{stepWord(s)}</span></span>
              </span>
              <TaskMenu step={s} at={i} of={plan.steps.length} ready={projectId !== null && sessionId !== null} onProblem={onProblem} />
            </li>
          ))}
        </ol>
      )}
      {projectId !== null && sessionId !== null && <AddTask of={plan.steps.length} onProblem={onProblem} />}
    </div>
  );
}
