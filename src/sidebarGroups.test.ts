import { test } from "node:test";
import assert from "node:assert/strict";
import { chatGroups } from "./sidebarGroups";

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime() / 1000;
const now = new Date(2026, 11, 20, 9); // 20 Dec 2026, 09:00
const chat = (id: string, title: string, modified: number) => ({ id, startedAt: "", title, modified });

test("chats fall under Today, Yesterday, This week and Earlier by calendar day, not by 24-hour distance", () => {
  const g = chatGroups([
    chat("a", "Late last night", at(2026, 12, 19, 23)), // 10 hours ago, but yesterday
    chat("b", "This morning", at(2026, 12, 20, 1)),
    chat("c", "Last week", at(2026, 12, 12)),
  ], now);
  const byLabel = Object.fromEntries(g.map(([l, list]) => [l, list.map((x) => x.id)]));
  assert.deepEqual(byLabel, { Yesterday: ["a"], Today: ["b"], Earlier: ["c"] });
});

test("Yesterday sits after Today, a day boundary at midnight is respected, and what is older than yesterday is This week for seven days at most", () => {
  const g = chatGroups([
    chat("t", "t", at(2026, 12, 20, 0)),
    chat("y", "y", at(2026, 12, 19, 0)),
    chat("w", "w", at(2026, 12, 18, 23)),
    chat("e", "e", at(2026, 12, 13, 23)),
  ], now);
  assert.deepEqual(g.map(([l]) => l), ["Today", "Yesterday", "This week", "Earlier"]);
});

test("a chat nobody has written in is not listed: no empty chats in the sidebar", () => {
  const g = chatGroups([chat("n", "New conversation", at(2026, 12, 20, 8)), chat("w", "Bond price", at(2026, 12, 20, 7))], now);
  assert.deepEqual(g.flatMap(([, l]) => l.map((x) => x.id)), ["w"]);
  assert.deepEqual(chatGroups([chat("n", "New conversation", at(2026, 12, 20, 8))], now), []);
});

test("neighbours on the same day share one heading", () => {
  const g = chatGroups([chat("1", "a", at(2026, 12, 20, 8)), chat("2", "b", at(2026, 12, 20, 7))], now);
  assert.equal(g.length, 1);
  assert.equal(g[0][1].length, 2);
});

test("pinned chats sit together at the top under Pinned, newest first among themselves, and leave the day groups", () => {
  const p = (id: string, title: string, modified: number) => ({ ...chat(id, title, modified), pinned: true });
  const g = chatGroups([chat("t", "today", at(2026, 12, 20, 8)), p("o", "old pinned", at(2026, 12, 1)), p("n", "new pinned", at(2026, 12, 19)), chat("e", "earlier", at(2026, 12, 2))], now);
  assert.deepEqual(g.map(([l, list]) => [l, list.map((x) => x.id)]), [["Pinned", ["n", "o"]], ["Today", ["t"]], ["Earlier", ["e"]]]);
  assert.deepEqual(chatGroups([chat("a", "a", at(2026, 12, 20, 8))], now).map(([l]) => l), ["Today"], "no Pinned heading without a pin");
});
