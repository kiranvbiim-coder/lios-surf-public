import { brand } from "./brand";
import type { Chat } from "./chatState";
import { type Chats, atWork, beside } from "./severalChats";
import { doingNow } from "./shell/workDone";
import { runClock } from "./steps";

/** One line of the status: `calls` stands for something that waits for the person. */
export interface StatusLine { what: string; says: string; more?: string; calls?: true }

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** What a card asks, in its first line. */
const asks = (chat: Chat): string => (chat.pending[0].dialog.type === "approval" ? "The AI waits for your yes." : "The AI waits for your answer.");

/** What runs now, what is done, what waits, and how long: read from what the window knows already, so nobody is asked and it can be opened while the AI works. */
export function statusNow(all: Chats, chat: Chat, now: number): StatusLine[] {
  const lines: StatusLine[] = [], works = chat.runSince !== null || chat.activity !== null || chat.phase === "busy", since = chat.runSince ?? (chat.turnStart || null);
  const clock = since && works ? ` for ${runClock(now - since)}` : "";
  if (chat.pending.length > 0) lines.push({ what: "Now", says: asks(chat), more: chat.pending.length > 1 ? `${chat.pending.length} questions are open.` : undefined, calls: true });
  else if (chat.ended) lines.push({ what: "Now", says: "The AI stopped. Write something and this chat opens again.", calls: true });
  else if (chat.phase === "starting") lines.push({ what: "Now", says: "The chat is being opened." });
  else if (works) lines.push({ what: "Now", says: `The AI works${clock}.`, more: brand(doingNow(chat.turns) ?? chat.activity ?? "") || undefined });
  else lines.push({ what: "Now", says: chat.turns.length > 0 ? "Nothing runs. The last request is finished." : "Nothing runs." });

  const tasks = (chat.view?.todoPhases ?? []).flatMap((p) => p.tasks);
  if (tasks.length > 0) {
    const done = tasks.filter((t) => t.status === "completed").length, at = tasks.find((t) => t.status === "in_progress") ?? tasks.find((t) => t.status === "pending");
    lines.push({ what: "Tasks", says: `${done} of ${tasks.length} done.`, more: at ? `${at.status === "in_progress" ? "Now" : "Next"}: ${brand(at.content)}` : undefined });
  }
  const helpers = chat.helpers.list, busy = helpers.filter((h) => h.status === "working");
  if (helpers.length > 0) lines.push({ what: "Helpers", says: busy.length > 0 ? `${count(busy.length, "works", "work")}, ${helpers.length - busy.length} finished.` : `All ${helpers.length} are finished.`, more: busy.slice(0, 3).map((h) => `${brand(h.name)}: ${brand(h.job)}`).join("; ") || undefined });
  if (chat.running.length > 0) lines.push({ what: "In the background", says: count(chat.running.length, "command goes on.", "commands go on."), more: chat.running.slice(0, 3).map((c) => `${brand(c.command)} (${runClock(now - c.since)})`).join("; ") });
  const waiting = chat.queue.steering.length + chat.queue.followUp.length;
  if (waiting > 0) lines.push({ what: "Your messages", says: `${count(waiting, "waits", "wait")} for the AI.` });
  for (const b of beside(all)) {
    const other = all.held[b.key].chat;
    if (b.waits || atWork(other)) lines.push({ what: "Another chat", says: b.title, more: b.waits ? asks(other) : `Works${other.runSince ? ` for ${runClock(now - other.runSince)}` : ""}.`, ...(b.waits ? { calls: true as const } : {}) });
  }
  return lines;
}
