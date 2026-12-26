import { test } from "node:test";
import assert from "node:assert/strict";
import type { SavedJob, SessionSummary } from "../ipc";
import { things, turned } from "./things";

const chat = (id: string, title: string, modified: number): SessionSummary => ({ id, title, modified, startedAt: "" });
const job = (id: string, projectId: string, lastRunAt: number | null) => ({ id, title: `job ${id}`, projectId, lastRunAt, createdAt: 1000 }) as SavedJob;

test("the sea holds this folder's chats and saved jobs, newest first, without empty chats; finding narrows it", () => {
  const all = things([chat("a", "Invoices", 50), chat("b", "New conversation", 90), chat("c", "Taxes", 10)], [job("1", "p", 30_000), job("2", "other", 99_000)], "p");
  assert.deepEqual(all.map((t) => t.key), ["chat a", "job 1", "chat c"]);
  assert.deepEqual(things([chat("a", "Invoices", 50)], [], "p", "  VOIC ").map((t) => t.id), ["a"]);
});

test("the ring stops at its ends", () => {
  assert.equal(turned(0, -1, 5), 0);
  assert.equal(turned(4, 1, 5), 4);
  assert.equal(turned(2, 1, 5), 3);
});

test("boards float too, after what has a day of its own", () => {
  const all = things([chat("a", "Invoices", 50)], [], "p", "", [{ id: "b1", title: "My money" }]);
  assert.deepEqual(all.map((t) => [t.kind, t.id, t.at]), [["chat", "a", 50], ["board", "b1", 0]]);
});
