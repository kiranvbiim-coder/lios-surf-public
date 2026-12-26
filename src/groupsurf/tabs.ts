// Group Surf: a tab is only the name of a chat in a list (docs/GROUP-SURF-WINDOW.md). The chat itself, its state and its engine are the window's own
// (severalChats.ts); nothing of a chat is kept here but what names it while it sleeps, and the words that waited for the AI when the window closed.
import type { Chats } from "../severalChats";
import { atWork, titleOf } from "../severalChats";
import { working } from "../chatState";

export interface Tab { projectId: string; sessionId: string; title: string; /** What waited for the AI: after reopening it is in this tab's box, not sent. */ queued?: string[] }
export interface Group { on: boolean; tabs: Tab[] }
const KEY = "lios.groupsurf.v1";

export function loadGroup(): Group {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? "null") as Group | null;
    if (kept && Array.isArray(kept.tabs)) return { on: kept.on === true, tabs: kept.tabs.filter((t) => t && typeof t.sessionId === "string" && typeof t.projectId === "string") };
  } catch { /* an unreadable list is none */ }
  return { on: false, tabs: [] };
}
export function keepGroup(group: Group): void {
  try { localStorage.setItem(KEY, JSON.stringify(group)); } catch { /* the tabs then last as long as the window */ }
}

export const hasTab = (tabs: readonly Tab[], sessionId: string | null | undefined): boolean => !!sessionId && tabs.some((t) => t.sessionId === sessionId);
export const withTab = (tabs: Tab[], tab: Tab): Tab[] => (hasTab(tabs, tab.sessionId) ? tabs : [...tabs, tab]);
export const withoutTab = (tabs: Tab[], sessionId: string): Tab[] => (hasTab(tabs, sessionId) ? tabs.filter((t) => t.sessionId !== sessionId) : tabs);
/** The chat goes on under another number (a fork, /new, a move): its tab goes with it. */
export const movedTab = (tabs: Tab[], from: string, to: { sessionId: string; projectId?: string }): Tab[] =>
  hasTab(tabs, from) && from !== to.sessionId ? tabs.map((t) => (t.sessionId === from ? { ...t, ...to } : t)).filter((t, i, all) => all.findIndex((o) => o.sessionId === t.sessionId) === i) : tabs;

/** The number of the chat this window holds for a tab; null while it sleeps. */
export function heldKey(all: Chats, sessionId: string): number | null {
  const found = Object.entries(all.held).find(([, h]) => h.chat.sessionId === sessionId);
  return found ? Number(found[0]) : null;
}
/** Held and doing nothing, but in a tab: it takes no place and is never closed as quiet. */
export const resting = (all: Chats, key: number, tabs: readonly Tab[]): boolean => {
  const it = all.held[key];
  return !!it && key !== all.front && !atWork(it.chat) && it.chat.phase !== "starting" && hasTab(tabs, it.chat.sessionId);
};
/** The chats that count for a place: those resting in a tab do not. */
export function counted(all: Chats, tabs: readonly Tab[]): Chats {
  const rest = Object.keys(all.held).map(Number).filter((key) => resting(all, key, tabs));
  return rest.length === 0 ? all : { front: all.front, held: Object.fromEntries(Object.entries(all.held).filter(([key]) => !rest.includes(Number(key)))) };
}

export type TabState = "working" | "needs you" | "waiting" | "held" | "opening" | "sleeping" | "no room";
export function stateOf(all: Chats, tab: Tab, noRoom: ReadonlySet<string>, opening: string | null): TabState {
  const key = heldKey(all, tab.sessionId);
  if (key === null) return tab.sessionId === opening ? "opening" : noRoom.has(tab.sessionId) ? "no room" : "sleeping";
  const chat = all.held[key].chat;
  return chat.pending.length > 0 ? "needs you" : chat.held ? "held" : chat.phase === "starting" ? "opening" : working(chat) ? "working" : "waiting";
}

/** The tab of a new chat in this folder that nobody has written in: it is shown again, so that no second empty one is made. */
export function unwrittenTab(tabs: readonly Tab[], all: Chats, projectId: string): Tab | undefined {
  return tabs.find((t) => {
    const key = t.projectId === projectId ? heldKey(all, t.sessionId) : null, chat = key === null ? null : all.held[key].chat;
    return !!chat && chat.turns.length === 0 && !chat.view?.sessionName && chat.pending.length === 0 && !working(chat);
  });
}

/** What the person knows each tab by. Two with the same name are told apart by their folder, and in one folder by counting: "New chat", "New chat 2". */
export function tabNames(tabs: readonly Tab[], all: Chats, folderOf: (projectId: string) => string): Map<string, string> {
  const plain = tabs.map((t) => {
    const key = heldKey(all, t.sessionId), live = key === null ? null : all.held[key].chat;
    // The name the list has is kept; a chat without one yet is called by how it began, as everywhere.
    const name = live?.view?.sessionName ? titleOf(live) : t.title !== "New chat" ? t.title : live && live.turns.length > 0 ? titleOf(live) : t.title;
    return { t, name: name || "New chat" };
  });
  return new Map(plain.map(({ t, name }) => {
    const same = plain.filter((o) => o.name === name);
    if (same.length === 1) return [t.sessionId, name];
    const inFolder = same.filter((o) => o.t.projectId === t.projectId), nth = inFolder.findIndex((o) => o.t === t);
    const counted = nth > 0 ? `${name} ${nth + 1}` : name;
    return [t.sessionId, inFolder.length < same.length ? `${counted} (${folderOf(t.projectId)})` : counted];
  }));
}
