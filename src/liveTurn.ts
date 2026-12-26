/** The live turn: what the person sees from the moment they press Send until the answer is whole (design: Q.24, "never a plain
 *  screen while waiting"). Pure logic only; the components in LiveStatus.tsx and App.tsx draw it. Everything here is display:
 *  nothing is parsed from the AI's words and nothing is sent back. */

import type { WorkingRow } from "./extrasLogic";
import { moment, shortTime } from "./turnTook";

/** The first line ("Thinking…" with a running timer) must be on screen within this many milliseconds of pressing Send. */
export const FIRST_FRAME_MS = 300;

/** "0 s", "12 s", "1 min 05 s": the same clock everywhere in the live turn. Never negative. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
}

/** The line that fills the wait: "Thinking… 3 s" before anything else has arrived, then what the AI is doing ("Reading a file… 5 s"). */
export function statusLine(activity: string | null, elapsedMs: number): string {
  const base = (activity ?? "Thinking").trim().replace(/[….]+$/, "") || "Thinking";
  return `${base}… ${clock(elapsedMs)}`;
}

/** After this long without a word from the engine while the model is asked, the line adds that nothing has come: a model service that hangs or refuses is waited
 *  for without any message of the engine's own. A model that thinks long is as silent, so it only says what is known. */
export const SILENT_MS = 30_000;
export const silent = (activity: string | null, quietMs: number): boolean => (activity === null || activity === "Thinking…") && quietMs >= SILENT_MS;

/** The engine's own row while it retries, makes room or waits: "Retrying (1/3) in 2.0s · 503 overloaded", "Compacting… 4 s".
 *  A wait of more than a minute (a usage limit) says until when instead of counting down. */
export function workingLine(row: WorkingRow, now: number): string {
  if (row.key !== "retry") return statusLine(row.text, now - row.since);
  const left = (row.until ?? 0) - now;
  if (left > 60_000) return `Waiting until ${moment(row.until!, now)}${row.reason ? ` \u00b7 ${row.reason}` : "\u2026"}`;
  return `${row.text}${left > 0 ? ` in ${shortTime(left)}` : ""}${row.reason ? ` \u00b7 ${row.reason}` : "\u2026"}`;
}

/** How long a running step has been going, for its own header ("4 s"). Empty when the start is unknown. */
export function stepClock(startedAt: number | undefined, now: number): string {
  return startedAt === undefined ? "" : clock(now - startedAt);
}

interface TurnLike { id: number; role: string; tool?: unknown; queued?: boolean }

/** Whether the run has shown nothing real yet: no reasoning, no commentary, no step and no answer since the person's last message.
 *  While this is true the big "Thinking…" line stands in; as soon as it is false the real blocks take over. */
export function awaitingFirstBlock(turns: TurnLike[]): boolean {
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i];
    if (t.role === "user" && t.queued) continue; // a message added mid-run is not where this run began
    if (t.role === "user") return true;
    if (t.role === "thinking" || t.role === "assistant" || t.role === "picture" || t.tool) return false;
  }
  return false;
}

/** The AI's running commentary: assistant text that is followed by a step before the person's next message ("I'll look at the
 *  file first."). The last assistant text after the final step is the answer. Commentary shows small and dim, as it arrives, and
 *  carries no Copy or Try again. */
export function commentaryIds(turns: TurnLike[]): Set<number> {
  const out = new Set<number>();
  let pending: number[] = [];
  for (const t of turns) {
    if (t.role === "user" && !t.queued) pending = [];
    else if (t.role === "assistant") pending.push(t.id);
    else if (t.tool) { for (const id of pending) out.add(id); pending = []; }
  }
  return out;
}

/** The last thing the AI said before each of the person's messages, and at the end: the texts that carry Copy, Try again and what the turn took. */
export function answerIds(turns: TurnLike[]): Set<number> {
  const out = new Set<number>();
  let last: number | null = null;
  for (const t of turns) {
    if (t.role === "assistant") last = t.id;
    else if (t.role === "user" && !t.queued) { if (last !== null) out.add(last); last = null; }
  }
  if (last !== null) out.add(last);
  return out;
}

/** An assistant message that is still streaming stops streaming when reasoning or a step starts after it. */
export function settleAssistant<T extends { role: string; live?: boolean }>(all: T[]): T[] {
  return all.some((t) => t.role === "assistant" && t.live) ? all.map((t) => (t.role === "assistant" && t.live ? { ...t, live: false } : t)) : all;
}

/** More words of an answer. They join the words before them only when they belong to the same message: two messages in one turn (a helper's result came in
 *  between) are two texts, as in the engine's own window and in a reopened chat. */
export function withAnswer<T extends { id: number; role: string; text?: string; live?: boolean; messageId?: string | null }>(all: T[], text: string, messageId: string | null, id: number): (T | { id: number; role: "assistant"; text: string; live: boolean; messageId: string | null })[] {
  const settled = all.map((x) => (x.role === "thinking" && x.live ? { ...x, live: false } : x));
  // Found from the end: a line that is not the AI's (the usage limit is near, a warning) may have come in the middle of the sentence.
  let at = settled.length - 1;
  while (at >= 0 && !(settled[at].role === "assistant" && settled[at].live && (settled[at].messageId ?? null) === messageId)) at -= 1;
  if (at >= 0) return settled.map((x, i) => (i === at ? { ...x, text: (x.text ?? "") + text } : x));
  return [...settleAssistant(settled), { id, role: "assistant", text, live: true, messageId }];
}

/** The pictures the AI made right after an answer, by that answer's id: they are drawn above the answer's own last line. */
export function picturesOfAnswers<T extends TurnLike>(turns: T[], answers: Set<number>): Map<number, T[]> {
  const out = new Map<number, T[]>();
  let answer: number | null = null;
  for (const t of turns) {
    if (t.role !== "picture") answer = t.role === "assistant" && answers.has(t.id) ? t.id : null;
    else if (answer !== null) out.set(answer, [...(out.get(answer) ?? []), t]);
  }
  return out;
}
