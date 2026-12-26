// A turn that broke because the internet was gone is gone on with, once, when the AI's company answers again. The engine itself tries a dropped request again
// for some minutes; this is for what lasted longer. Nothing is sent again: the engine's own "/retry" goes on from the step that failed. Where a step with an
// effect outside may or may not have happened, it asks first.
import type { Turn } from "./chatState";

/** `since`: when the message went; `lostAt`: when the internet last went away. */
export const brokeForTheNet = (status: string | null | undefined, since: number, lostAt: number, online: boolean): boolean =>
  status === "error" && (!online || lostAt >= since);

/** After this long the person looks first: the world has moved on. */
export const TOO_LATE = 12 * 3_600_000;

/** Tools that only look. Anything else may have changed something outside. */
const LOOKS = /^(read|grep|glob|find|search|search_tool_bm25|ls|web_search|todo|ask)$/;
/** The steps of the last message that never came back with a result: whether they happened is not known. One that came back failed is known. The last first. */
export function unsureSteps(turns: Turn[]): string[] {
  const from = turns.findLastIndex((t) => t.role === "user");
  return turns.slice(from + 1).flatMap((t) => (t.tool && (t.tool.state === "running" || t.tool.lost) && !LOOKS.test(t.tool.name) ? [t.tool.intent || t.tool.name] : [])).reverse();
}

/** Ask every 5 seconds for the first two minutes, then every half minute, after ten minutes every two. */
const pause = (waited: number): number => (waited < 120_000 ? 5000 : waited < 600_000 ? 30_000 : 120_000);

/** The chats that wait for the internet. Each is given out once. */
export class NetWait {
  private waiting = new Map<number, { since: number; from: number; next: number }>();
  add(chat: number, since: number, now = Date.now()): void { this.waiting.set(chat, { since, from: now, next: now }); }
  /** Stop, a new message or the chat gone: it goes on by itself no more. */
  forget(chat: number): void { this.waiting.delete(chat); }
  waits(chat: number): boolean { return this.waiting.has(chat); }
  /** Those whose turn to be asked has come; those waiting too long are dropped. */
  due(now: number): number[] {
    const out: number[] = [];
    for (const [chat, w] of this.waiting) {
      if (now - w.since > TOO_LATE) this.waiting.delete(chat);
      else if (w.next <= now) { w.next = now + pause(now - w.from); out.push(chat); }
    }
    return out;
  }
  /** The internet card is back: all are asked at once, quickly again. */
  soon(now = Date.now()): void { for (const w of this.waiting.values()) { w.from = now; w.next = now; } }
}
