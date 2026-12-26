import type { AskAnswer, AskQuestion } from "./ipc";

/** What each question starts on: the recommended option for a single choice, nothing ticked for several. */
export function initialPicks(questions: AskQuestion[]): string[][] {
  return questions.map((q) => (!q.multi && q.recommended !== undefined && q.options[q.recommended] ? [q.options[q.recommended].label] : []));
}

/** A press on an option: a single choice replaces, several toggle. */
export function pick(q: AskQuestion, current: string[], label: string): string[] {
  if (!q.multi) return [label];
  return current.includes(label) ? current.filter((l) => l !== label) : [...current, label];
}

/** The answers as the engine takes them, in question order: exact option labels plus free text. Free text for a single choice stands in
 *  for the options (the engine reads it as the answer). */
export function answersOf(questions: AskQuestion[], picks: string[][], typed: string[]): AskAnswer[] {
  return questions.map((q, i) => {
    const custom = (typed[i] ?? "").trim();
    return { id: q.id, selectedOptions: !q.multi && custom ? [] : picks[i] ?? [], ...(custom ? { customInput: custom } : {}) };
  });
}

/** True when every single-choice question has an option or some text (a multiple-choice one may stay empty, as in the engine's own dialog). */
export function answered(questions: AskQuestion[], picks: string[][], typed: string[]): boolean {
  return questions.every((q, i) => q.multi || (picks[i]?.length ?? 0) > 0 || (typed[i] ?? "").trim() !== "");
}

type Timed = "ask" | "form" | "select" | "confirm" | "input";
/** "Answers itself in 25 s": how long the engine still waits and what it does then, while its clock runs; nothing when there is none. A question that closes was not answered: never a yes. */
export function timeLeft(timeoutMs: number | undefined, elapsedMs: number, kind: Timed = "ask"): string | null {
  if (!timeoutMs) return null;
  const s = Math.max(0, Math.ceil((timeoutMs - elapsedMs) / 1000)), left = s > 90 ? `${Math.ceil(s / 60)} min` : `${s} s`;
  return kind === "ask" || kind === "form" ? `Answers itself in ${left} with the recommended choices` : `Closes by itself in ${left}. ${kind === "confirm" ? "That is not a yes." : kind === "input" ? "Then nothing is sent." : "Then nothing is chosen."}`;
}
/** What is said in place of a question whose time ran out before anybody answered. */
export function timeOver(kind: Timed): string {
  return `The time for this question is over. ${kind === "confirm" ? "That was not a yes." : kind === "input" ? "Nothing was sent." : kind === "select" ? "Nothing was chosen." : "The recommended answers are taken."}`;
}
