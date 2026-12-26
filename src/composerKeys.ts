export interface KeyLike { key: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean; isComposing?: boolean }
export type KeyAction = "send" | "steer" | "followUp" | "dequeue" | "clear" | "stop" | "retry" | "models" | "previousModel" | "deliver" | "pageUp" | "pageDown" | "top" | "end";
export interface KeyState { busy: boolean; hasText: boolean; queued: boolean; hasSelection: boolean; /** Pictures wait in the box. */ pictures?: boolean }

/** What a key in the message box does, as in the terminal (`app.message.followUp`, `app.message.dequeue`, `app.clear`, `app.retry`):
 *  Enter sends, or steers the turn that is running; with nothing in the box it ends that turn and sends what is waiting; Ctrl/Cmd+Enter and Ctrl+Q queue a follow-up; Alt+Up and Shift+Up take the newest queued
 *  message back; Ctrl+C clears or stops; F5 and Alt+R retry (while the AI works only F5: a retry ends the work); Alt+M opens the models and Ctrl+Shift+P takes the one before; Alt+Page Up and Down move the
 *  chat by a page, Ctrl+Home and Ctrl+End, with nothing typed, to its start and end. null leaves the key to the box. */
export function composerKeyAction(e: KeyLike, s: KeyState): KeyAction | null {
  if (e.isComposing) return null;
  const mod = e.ctrlKey || e.metaKey;
  if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
    if (!s.hasText) return s.busy && s.queued && !s.pictures && !mod ? "deliver" : null;
    if (mod) return s.busy ? "followUp" : "send";
    return s.busy ? "steer" : "send";
  }
  if (e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "q") return s.hasText ? (s.busy ? "followUp" : "send") : null;
  if (e.key === "ArrowUp" && s.queued && !mod && ((e.altKey && !e.shiftKey) || (e.shiftKey && !e.altKey))) return "dequeue";
  if (e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "c") {
    if (s.hasSelection) return null;
    return s.hasText ? "clear" : s.busy ? "stop" : null;
  }
  if (e.key === "F5" && !mod && !e.altKey) return "retry";
  const alt = e.altKey && !mod && !e.shiftKey;
  // On a Mac Option and the letter write a sign, wherever the letter lies: with words in the box it is written.
  const is = (letter: string, sign: string) => e.key.toLowerCase() === letter || (!s.hasText && e.key === sign);
  if (alt && !s.busy && is("r", "®")) return "retry";
  if (alt && is("m", "µ")) return "models";
  if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === "p") return "previousModel";
  if (alt && e.key === "PageUp") return "pageUp";
  if (alt && e.key === "PageDown") return "pageDown";
  if (e.ctrlKey && !e.altKey && !e.shiftKey && !s.hasText) return e.key === "Home" ? "top" : e.key === "End" ? "end" : null;
  return null;
}

/** The message `Alt+Up` takes back: the last follow-up, else the last steering message. */
export function newestQueued(q: { steering: string[]; followUp: string[] } | null | undefined): { message: string; queue: "steering" | "followUp" } | null {
  if (!q) return null;
  if (q.followUp.length) return { message: q.followUp[q.followUp.length - 1], queue: "followUp" };
  if (q.steering.length) return { message: q.steering[q.steering.length - 1], queue: "steering" };
  return null;
}

/** The model before the one in use, in the order of the list (the engine itself only knows the next one). `null`: there is no other, or it is not known which is in use. */
export function previousModel<M extends { provider: string; id: string }>(list: M[], now: { provider: string; id: string } | null | undefined): M | null {
  const at = now ? list.findIndex((m) => m.provider === now.provider && m.id === now.id) : -1;
  return at < 0 || list.length < 2 ? null : list[(at + list.length - 1) % list.length];
}

/** Whether this text alone means "go on": the AI takes its work up again, without a message in the chat.
 *  The engine also knows `c`; here it is sent as typed, since it may answer "a, b or c?" (Quinn, 24 Dec 2026). */
export const goesOnAlone = (text: string, pictures: number, shortcuts: string[] | undefined): boolean => pictures === 0 && text.trim() !== "c" && (shortcuts ?? ["."]).includes(text.trim());

export interface QuickModel { provider: string; id: string; role?: string; /** Set for that job alone. */ thinkingLevel?: string; current?: boolean }
/** The next (or the last) of the models the person gave a job to, as the engine lists them for a quick change. `null`: fewer than two are chosen, so there is nothing to choose among. */
export function chosenModel(rows: QuickModel[] | undefined, step: 1 | -1): QuickModel | null {
  const chosen = (rows ?? []).filter((r, i, all) => r.role && all.findIndex((o) => o.provider === r.provider && o.id === r.id) === i);
  if (chosen.length < 2) return null;
  const now = (rows ?? []).find((r) => r.current), at = now ? chosen.findIndex((r) => r.provider === now.provider && r.id === now.id) : -1;
  return chosen[at < 0 ? 0 : (at + step + chosen.length) % chosen.length];
}
