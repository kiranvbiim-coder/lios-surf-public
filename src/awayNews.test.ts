import { test } from "node:test";
import assert from "node:assert/strict";
import { NEW_CHAT } from "./chatState";
import type { Chats, News } from "./severalChats";

const store = new Map<string, string>();
(globalThis as unknown as { localStorage: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
const { keepAtWork, keepNews, newsFromBefore, ofFolders, withNews } = await import("./awayNews");
const n = (sessionId: string, how: News["how"] = "done", title = sessionId): News => ({ key: 3, projectId: "p", sessionId, title, how });

test("after the end of the app: news not looked at is still there, and a chat that was at work was stopped", () => {
  const busy = { ...NEW_CHAT, sessionId: "b", phase: "busy" as const, turns: [{ id: 1, role: "user" as const, text: "Price it" }] };
  const all: Chats = { front: 1, held: { 1: { projectId: "p", chat: busy }, 2: { projectId: "p", chat: { ...NEW_CHAT, sessionId: "idle" } } } };
  keepNews([n("a"), n("b")]); keepAtWork(all);
  assert.deepEqual(newsFromBefore().map((x) => [x.sessionId, x.title, x.how]), [["a", "a", "done"], ["b", "Price it", "stopped"]]);
  assert.deepEqual(newsFromBefore().map((x) => x.how), ["done", "done"], "said once: the next start knows of no chat at work");
});
test("a store somebody else wrote into, or none, is no news", () => {
  for (const text of ["{", "7", '[{"sessionId":1}]', '[null,{"sessionId":"x","title":"y","how":"won","projectId":null}]']) { store.set("lios.news", text); store.set("lios.at-work", text); assert.deepEqual(newsFromBefore(), []); }
});
test("news of a chat in a folder that is not in the list, as another copy of the app leaves it, is not said and does not stay", () => {
  const other = { ...n("x", "stopped", "SLOW two LONG"), projectId: "00179699903c" }, all = [n("a"), other, { ...n("c"), projectId: null }];
  const ours = ofFolders(all, ["p"]); assert.deepEqual(ours.map((x) => x.sessionId), ["a", "c"]);
  keepNews(ours); assert.ok(!store.get("lios.news")?.includes("SLOW"), "it stays in the store");
  const same = [n("a")]; assert.equal(ofFolders(same, ["p"]), same, "nothing changed is the same list, so nothing is drawn again");
});
test("one line for each chat", () => assert.deepEqual(withNews([n("a"), n("b")], [n("a", "failed")]).map((x) => [x.sessionId, x.how]), [["b", "done"], ["a", "failed"]]));
