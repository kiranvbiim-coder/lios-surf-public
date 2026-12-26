// What came of chats while nobody looked, kept over the end of the app: the news not looked at yet, and which chats were at work. Titles and numbers of chats only.
import type { Chats, News } from "./severalChats";
import { orElse } from "./failed";
import { atWork, titleOf } from "./severalChats";

const NEWS = "lios.news", WORKING = "lios.at-work", MOST = 20;
type Kept = Pick<News, "projectId" | "sessionId" | "title" | "how">;
const HOW = ["done", "failed", "stopped"];
const isKept = (x: unknown): x is Kept => {
  const n = x as Kept | null;
  return typeof n === "object" && n !== null && typeof n.sessionId === "string" && typeof n.title === "string" && HOW.includes(n.how) && (n.projectId === null || typeof n.projectId === "string");
};
function read(key: string): Kept[] {
  try { const all: unknown = JSON.parse(localStorage.getItem(key) ?? "[]"); return Array.isArray(all) ? all.filter(isKept) : []; } catch (e) { return orElse([], "what was kept could not be read, the list starts empty")(e); }
}
function write(key: string, all: Kept[]): void {
  const text = JSON.stringify(all.slice(-MOST).map(({ projectId, sessionId, title, how }) => ({ projectId, sessionId, title, how })));
  try { if ((localStorage.getItem(key) ?? "[]") !== text) localStorage.setItem(key, text); } catch { /* without a store it is said only until the app ends */ }
}

/** One line for each chat, the newest word about it. */
export const withNews = (was: News[], more: News[]): News[] => (more.length === 0 ? was : [...was.filter((n) => !more.some((m) => m.sessionId === n.sessionId)), ...more]);
/** Only what came of chats in folders that are in the list: the window's store can hold words of a folder that was taken out, or of another copy of the app on this computer (the Mac keeps one store for all of them). */
export const ofFolders = (news: News[], folders: readonly string[]): News[] => { const ours = news.filter((n) => n.projectId === null || folders.includes(n.projectId)); return ours.length === news.length ? news : ours; };
/** At the start of the app: what was not looked at, and the chats whose work the end of the app cut off. */
export function newsFromBefore(): News[] {
  const cut = read(WORKING).map((w) => ({ ...w, how: "stopped" as const }));
  write(WORKING, []);
  return withNews(read(NEWS).map((n) => ({ ...n, key: -1 })), cut.map((n) => ({ ...n, key: -1 })));
}
export const keepNews = (news: News[]): void => write(NEWS, news);
export const keepAtWork = (all: Chats): void => write(WORKING, Object.values(all.held).flatMap(({ chat, projectId }) => (chat.sessionId && atWork(chat) ? [{ projectId, sessionId: chat.sessionId, title: titleOf(chat), how: "stopped" as const }] : [])));
