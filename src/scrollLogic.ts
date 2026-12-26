/** Following a streaming answer: stay at the newest line unless the person scrolled up, and offer a way back. Pure, so it is tested without a window. */

/** Within this many pixels of the bottom counts as "at the newest line". */
export const NEAR_PX = 80;

export interface Follow { stick: boolean; away: boolean }
export const FOLLOWING: Follow = { stick: true, away: false };

/** After a scroll: near the bottom follows; anywhere else has left, unless it was following and did not move up. That last one is the window's own move to the
 *  newest line, reported when more had already come in below it. A chat that got shorter (a card answered, a step closed) moves up by itself too. */
export function afterScroll(scrollHeight: number, scrollTop: number, clientHeight: number, was: { stick: boolean; top: number; height?: number } = { stick: false, top: 0 }): Follow {
  const near = scrollHeight - scrollTop - clientHeight < NEAR_PX;
  const stick = near || (was.stick && (scrollTop >= was.top || scrollHeight < (was.height ?? 0)));
  return { stick, away: !stick };
}

/** New words arrived: move to the newest line only when following. */
export const shouldScrollOnNew = (f: Follow) => f.stick;

/** Sending a message, or "Jump to latest", follows again. */
export const afterSend = (): Follow => FOLLOWING;
export const afterJump = (): Follow => FOLLOWING;

/** The "Jump to latest" button: only when scrolled away, and only when there is a conversation or work going on. */
export const jumpVisible = (f: Follow, busy: boolean, turnCount: number) => f.away && (busy || turnCount > 0);

/** What the round button in the message box is: Stop while the AI works and nothing is typed; otherwise Send (which queues while it works). */
export type RoundButton = "stop" | "send" | "queue";
export const roundButton = (busy: boolean, hasText: boolean): RoundButton => (busy ? (hasText ? "queue" : "stop") : "send");
