/** What floats in "Your sea": the folder's chats and saved jobs and the boards, newest first. */
import type { SavedJob, SessionSummary } from "../ipc";

export interface Thing { key: string; kind: "chat" | "job" | "board"; id: string; title: string; /** Seconds since 1970. */ at: number; /** The last words of a chat, what a job is to do, what a board says. */ words: string }

export function things(chats: readonly SessionSummary[], jobs: readonly SavedJob[], projectId: string | null, find = "", boards: readonly { id: string; title: string; comment?: { at: number; text?: string } }[] = []): Thing[] {
  const wanted = find.trim().toLowerCase();
  return [
    ...chats.filter((c) => c.title !== "New conversation").map((c): Thing => ({ key: `chat ${c.id}`, kind: "chat", id: c.id, title: c.title, at: c.modified, words: c.last ?? "" })),
    ...jobs.filter((j) => j.projectId === projectId).map((j): Thing => ({ key: `job ${j.id}`, kind: "job", id: j.id, title: j.title, at: Math.floor((j.lastRunAt ?? j.createdAt) / 1000), words: j.instructions?.slice(0, 140) ?? "" })),
    // A board says when it was last written on only where somebody did; the others stand after what has a day.
    ...boards.map((b): Thing => ({ key: `board ${b.id}`, kind: "board", id: b.id, title: b.title, at: Math.floor((b.comment?.at ?? 0) / 1000), words: b.comment?.text?.slice(0, 140) ?? "" })),
  ].filter((t) => !wanted || t.title.toLowerCase().includes(wanted)).sort((a, b) => b.at - a.at);
}

/** The place a turn of the ring ends at: never past either end. */
export const turned = (at: number, by: number, count: number): number => Math.max(0, Math.min(count - 1, at + by));
