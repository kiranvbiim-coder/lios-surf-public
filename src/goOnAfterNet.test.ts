import { test } from "node:test";
import assert from "node:assert/strict";
import { brokeForTheNet, NetWait, TOO_LATE, unsureSteps } from "./goOnAfterNet";
import type { Turn } from "./chatState";

test("only a turn that broke while the internet was gone waits for it", () => {
  assert.equal(brokeForTheNet("error", 100, 0, false), true, "offline now");
  assert.equal(brokeForTheNet("error", 100, 150, true), true, "it was gone during the turn");
  assert.equal(brokeForTheNet("error", 100, 50, true), false, "gone before the message: not the reason");
  assert.equal(brokeForTheNet("aborted", 100, 150, false), false, "stopped by the person");
});

test("every waiting chat is asked in turn, ever less often, and not after 12 hours", () => {
  const wait = new NetWait();
  wait.add(1, 0, 0); wait.add(2, 5000, 0); wait.add(3, 5000, 0); wait.forget(3);
  assert.deepEqual(wait.due(0), [1, 2], "each of them, not only the first");
  assert.deepEqual(wait.due(4000), []);
  assert.deepEqual(wait.due(5000), [1, 2]);
  assert.deepEqual([wait.due(130_000), wait.due(150_000), wait.due(160_000)], [[1, 2], [], [1, 2]], "half a minute after two minutes");
  assert.deepEqual([wait.due(700_000), wait.due(760_000), wait.due(820_000)], [[1, 2], [], [1, 2]], "two minutes after ten");
  wait.soon(821_000);
  assert.deepEqual([wait.due(821_000), wait.due(826_000)], [[1, 2], [1, 2]]);
  assert.deepEqual(wait.due(TOO_LATE + 1), [2]);
});

test("only a step that never came back is asked about, all of them, the last first", () => {
  const tool = (name: string, state: string, intent: string | null = null, lost?: true) => ({ role: "tool", tool: { name, state, intent, lost } }) as unknown as Turn;
  const user = { role: "user" } as Turn;
  assert.deepEqual(unsureSteps([user, tool("bash", "failed"), tool("bash", "done"), tool("read", "running")]), [], "a failed command came back: known");
  assert.deepEqual(unsureSteps([user, tool("browser", "failed", "Sending the mail", true), tool("mcp__shop_pay", "running")]), ["mcp__shop_pay", "Sending the mail"]);
  assert.deepEqual(unsureSteps([tool("bash", "running"), user, tool("bash", "done")]), [], "an earlier message's step");
});
