import assert from "node:assert/strict";
import { test } from "node:test";
import { type Chat, NEW_CHAT } from "./chatState";
import { ONE_CHAT, type Chats, started, withChat } from "./severalChats";
import { statusNow } from "./statusNow";

const NOW = 1_800_000_000_000;
const all = (chat: Partial<Chat>, other?: Partial<Chat>): Chats => {
  const one = withChat(started(ONE_CHAT, 1, "p", { keep: false }), 1, (c) => ({ ...c, phase: "ready", ...other }));
  return withChat(other ? started(one, 2, "p", { keep: true }) : one, other ? 2 : 1, (c) => ({ ...c, phase: "ready", ...chat }));
};
const says = (chats: Chats) => statusNow(chats, chats.held[chats.front].chat, NOW).map((l) => [l.what, l.says, l.more ?? "", l.calls ? "!" : ""].join("|"));
const user = { id: 1, role: "user" as const, text: "Write the report" };
const view = (tasks: [string, string][]) => ({ todoPhases: [{ name: "Work", tasks: tasks.map(([content, status]) => ({ content, status })) }] }) as unknown as Chat["view"];

test("the status says what runs and how long, what is done, and what waits for the person first of all", () => {
  assert.deepEqual(says(all({})), ["Now|Nothing runs.||"]);
  assert.deepEqual(says(all({ turns: [user] })), ["Now|Nothing runs. The last request is finished.||"]);
  assert.deepEqual(says(all({ turns: [user], phase: "busy", activity: "Reading a.txt", runSince: NOW - 134_000, view: view([["Collect", "completed"], ["Write", "in_progress"], ["Send", "pending"]]), queue: { steering: [], followUp: ["then send it"] } })),
    ["Now|The AI works for 2:14.|Reading a.txt|", "Tasks|1 of 3 done.|Now: Write|", "Your messages|1 waits for the AI.||"]);
  assert.deepEqual(says(all({ turns: [user], ended: true })), ["Now|The AI stopped. Write something and this chat opens again.||!"]);
  const asked = { id: "q", dialog: { type: "approval" } } as unknown as Chat["pending"][number];
  assert.deepEqual(says(all({ turns: [user], phase: "busy", pending: [asked, asked] })), ["Now|The AI waits for your yes.|2 questions are open.|!"]);
});

test("commands in the background and another chat at work are named, with their time", () => {
  assert.deepEqual(says(all({ turns: [user], running: [{ id: "c", command: "npm run dev", since: NOW - 61_000 }] })), ["Now|Nothing runs. The last request is finished.||", "In the background|1 command goes on.|npm run dev (1:01)|"]);
  const two = says(all({ turns: [user] }, { sessionId: "a", turns: [{ ...user, text: "Prices of copper" }], phase: "busy", runSince: NOW - 5_000 }));
  assert.equal(two.at(-1), "Another chat|Prices of copper|Works for 0:05.|");
});
