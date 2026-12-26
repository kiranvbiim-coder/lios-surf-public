// The chats this window holds: the one in front, and those at work beside it. Each has a number of its own (that of its start), and whatever an engine says or a
// late answer brings goes to the chat of that number or, when it is gone, nowhere: nothing of one chat can reach another.
import type { Look } from "./notices";
import { unmarked } from "./marks";
import { chatEvent, goalRestsUntil, NEW_CHAT, opening, working, type Chat } from "./chatState";
import type { CutChat, Refused, SessionSummary, Started, UiEvent } from "./ipc";
import { orElse } from "./failed";
import type { ModuleName } from "./steps";
import { short } from "./shell/workDone";

export interface Held { chat: Chat; projectId: string | null }
export interface Chats { front: number; held: Readonly<Record<number, Held>> }
export const ONE_CHAT: Chats = { front: 0, held: { 0: { chat: NEW_CHAT, projectId: null } } };

/** At work, as the host sees it: a turn, a helper, a goal that goes on, a command in the background, or a question of its engine that waits (one of a Suite's page has no number). */
export const atWork = (chat: Chat, now?: number): boolean => working(chat, now) || chat.running.length > 0 || chat.pending.some((p) => p.run !== undefined);
export const inFront = (all: Chats): Chat => all.held[all.front].chat;
/** The chat with this number changed; the very same chats when it is gone. */
export function withChat(all: Chats, key: number, to: (chat: Chat) => Chat): Chats {
  const was = all.held[key];
  if (!was) return all;
  const chat = to(was.chat);
  return chat === was.chat ? all : { ...all, held: { ...all.held, [key]: { ...was, chat } } };
}
export const heard = (all: Chats, key: number, event: UiEvent, modules: ModuleName[]): Chats => withChat(all, key, (chat) => chatEvent(chat, event, modules));

const without = (held: Chats["held"], key: number): Record<number, Held> => { const { [key]: _gone, ...rest } = held; return rest; };
/** A start with the number `key`. The chat in front stays beside when `keep`, else it is left. `back`: it starts beside, and the one in front stays there. */
export function started(all: Chats, key: number, projectId: string, { keep, back = false }: { keep: boolean; back?: boolean }): Chats {
  const was = inFront(all), next: Held = { projectId, chat: opening(keep || back ? { ...NEW_CHAT, view: was.view && { ...was.view, sessionName: undefined }, team: was.team } : was) };
  return { front: back ? all.front : key, held: { ...(keep || back ? all.held : without(all.held, all.front)), [key]: next } };
}
/** One that is held comes to the front; the one that was there stays beside when `keep`. */
export const broughtFront = (all: Chats, key: number, keep: boolean): Chats => (key === all.front || !all.held[key] ? all : { front: key, held: keep ? all.held : without(all.held, all.front) });
export const letGo = (all: Chats, key: number): Chats => (key === all.front || !all.held[key] ? all : { ...all, held: without(all.held, key) });

export interface Beside { key: number; projectId: string | null; sessionId: string | null; waits: boolean; title: string }
const firstWords = (chat: Chat): string | undefined => { const first = chat.turns.find((t) => t.role === "user" || t.role === "shell"); return unmarked(first?.shell?.shown ?? first?.text ?? "").trim().split("\n")[0] || undefined; };
/** What the person knows a chat by: its name, or how it began. */
const nameOf = (chat: Chat): string => chat.view?.sessionName || firstWords(chat) || "New chat";
export const titleOf = (chat: Chat): string => short(nameOf(chat));
export const beside = (all: Chats): Beside[] => Object.entries(all.held).filter(([key]) => Number(key) !== all.front)
  .map(([key, { chat, projectId }]) => ({ key: Number(key), projectId, sessionId: chat.sessionId, waits: chat.pending.length > 0, title: titleOf(chat) }));
/** Those that take one of the places: at work, being opened, or with a question open. */
export const placesTaken = (all: Chats): number => Object.values(all.held).filter(({ chat }) => atWork(chat) || chat.phase === "starting").length;

/** What came of a chat while it was not looked at. */
export interface News { key: number; projectId: string | null; sessionId: string; title: string; how: "done" | "failed" | "stopped" }
/** Chats beside that have nothing left to do: they go, and the person is told. One that is being opened, asks something, or has not been sent its message yet stays. */
export const finished = (all: Chats): News[] => ended(all, (key) => key !== all.front);
/** The same of the chat in front, for a window that is hidden. */
export const frontNews = (all: Chats): News[] => ended(all, (key) => key === all.front);
function ended(all: Chats, which: (key: number) => boolean): News[] {
  return Object.entries(all.held).flatMap(([k, { chat, projectId }]) => {
    if (!which(Number(k)) || chat.phase === "starting" || atWork(chat) || chat.pending.length > 0 || !chat.sessionId || !chat.turns.some((t) => t.role === "user")) return [];
    const last = chat.turns.at(-1);
    return [{ key: Number(k), projectId, sessionId: chat.sessionId, title: titleOf(chat), how: last?.unfinished ? (last.note ? "failed" : "stopped") : "done" }];
  });
}
/** The chats as a notice of the computer sees them (notices.ts). The name is only the one the chat was given: never its first words. */
export function looksOf(all: Chats, tabs: (sessionId: string) => boolean): Look[] {
  return Object.values(all.held).flatMap(({ chat, projectId }) => {
    if (!chat.sessionId) return [];
    const last = chat.turns.at(-1);
    const failed = chat.ended || chat.phase === "failed" || (last?.unfinished ? !!last.note : last?.role === "limit" && last.text !== "warn");
    return [{ sessionId: chat.sessionId, projectId, name: chat.view?.sessionName ?? "", working: chat.phase === "starting" || atWork(chat), own: chat.runSince !== null, looping: !!chat.looping,
      asks: chat.pending.length, outcome: failed ? "failed" : last?.unfinished ? "stopped" : "done", tab: tabs(chat.sessionId) } as const];
  });
}

/** The next moment at which a goal has rested long enough to be over, without anybody saying so. */
export function restOver(all: Chats, now: number = Date.now()): number | null {
  const next = Object.values(all.held).map(({ chat }) => goalRestsUntil(chat)).filter((t) => t > now);
  return next.length > 0 ? Math.min(...next) : null;
}

/** A chat begun in this window, from its first words on. `at`: seconds, its place in the list, which it keeps when its real entry comes. */
export interface Begun { id: string; projectId: string; title: string; at: number }
/** `unsaved`: it has no file yet, so nothing can be done with it but going there. */
export type ListedChat = SessionSummary & { unsaved?: true };
/** With the chats that were begun since, the newest first; the very same list when there is nothing new. */
export function begunNow(was: Begun[], all: Chats, now: number): Begun[] {
  return Object.values(all.held).reduce((list, { chat, projectId }) => {
    const id = chat.sessionId;
    if (!chat.isNew || !id || !projectId || firstWords(chat) === undefined) return list;
    const title = nameOf(chat), there = list.find((b) => b.id === id);
    return !there ? [{ id, projectId, title, at: now }, ...list] : there.title === title ? list : list.map((b) => (b === there ? { ...b, title } : b));
  }, was);
}
/** After a folder was read again: one that is neither saved nor open any more is gone. */
export function stillBegun(was: Begun[], projectId: string, found: SessionSummary[], all: Chats): Begun[] {
  const open = new Set(Object.values(all.held).map((h) => h.chat.sessionId));
  const still = was.filter((b) => b.projectId !== projectId || open.has(b.id) || found.some((s) => s.id === b.id));
  return still.length === was.length ? was : still;
}
/** The chats of a folder as the list shows them: the saved ones, and those begun since, each in one place from its first words on. */
export function listed(saved: SessionSummary[], begun: Begun[], projectId: string | null): ListedChat[] {
  const mine = begun.filter((b) => b.projectId === projectId);
  if (mine.length === 0) return saved;
  const rows: { at: number; row: ListedChat }[] = saved.filter((s) => !mine.some((b) => b.id === s.id)).map((row) => ({ at: row.modified, row }));
  for (const b of [...mine].reverse()) {
    const real = saved.find((s) => s.id === b.id), before = rows.findIndex((s) => s.at <= b.at);
    const row: ListedChat = !real ? { id: b.id, title: b.title, modified: b.at, startedAt: "", unsaved: true } : real.title === "New conversation" ? { ...real, title: b.title } : real;
    rows.splice(before < 0 ? rows.length : before, 0, { at: b.at, row });
  }
  return rows.map(({ row }) => row);
}

/** Chats that were at work, or had a question open, when the window was loaded anew. What was said is in their files; one that did nothing is no news. */
export async function cutNews(ended: CutChat[], saved: (projectId: string) => Promise<SessionSummary[]>): Promise<News[]> {
  const cut = ended.filter((c): c is CutChat & { sessionId: string } => c.sessionId !== null && (c.working || c.waits));
  return Promise.all(cut.map(async ({ run, projectId, sessionId }) => {
    const chat = (await saved(projectId).catch(orElse([], "the chat then goes on under its own number"))).find((s) => s.id === sessionId);
    return { key: -run, projectId, sessionId, title: chat?.title || "A chat", how: "stopped" as const };
  }));
}
/** The chat of this window that the host's "at work already" means; null when the start went well, or it is none of ours. */
export function atWorkAs(answer: Started | Refused, runs: ReadonlyMap<number, number>): number | null {
  if (typeof answer !== "string" || !answer.startsWith("atWork:")) return null;
  const run = Number(answer.slice(7));
  return [...runs].find(([, r]) => r === run)?.[0] ?? null;
}

/** The chat in front under a new number: whatever its engine still says is for the old one, which is gone. */
export const renumbered = (all: Chats, key: number): Chats => ({ front: key, held: { ...without(all.held, all.front), [key]: all.held[all.front] } });
/** Whether one more engine fits: the chat in front makes room when it does nothing. */
export const roomFor = (all: Chats, most: number): boolean => Object.keys(all.held).length - (atWork(inFront(all)) ? 0 : 1) < most;
/** A message for a chat of its own that waits until one of those at work is done. It is kept in this window only: after a restart it is a draft in its box. */
export interface WaitsForRoom { projectId: string; text: string; draft: string }
/** Whether it may go now. Never while the AI is paused, or while another chat is just being opened. */
export const mayGo = (waits: WaitsForRoom | null, all: Chats, most: number, still: { paused: boolean | null; opening: boolean }): boolean => waits !== null && still.paused === false && !still.opening && roomFor(all, most);
