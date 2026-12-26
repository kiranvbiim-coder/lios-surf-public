import assert from "node:assert/strict";
import { test } from "node:test";
import { homeScreen } from "./homeScreen";

test("a chat opens its own folder's file, and nothing while the person looks at another chat (33344 W1)", async () => {
  const asked: unknown[] = [];
  Object.assign(globalThis, { window: { dispatchEvent: (e: CustomEvent) => asked.push(e.detail) }, CustomEvent: class { constructor(_: string, o: { detail: unknown }) { Object.assign(this, o); } } });
  const open = homeScreen(() => []).actions.find((a) => a.name === "open_file")!;
  await assert.rejects(open.run({ path: "budget.xlsx" }, "ai", { projectId: "two", front: false, from: null }), /another chat/);
  assert.equal(asked.length, 0);
  await open.run({ path: "budget.xlsx" }, "ai", { projectId: "one", front: true, from: null });
  assert.deepEqual(asked, [{ kind: "sheet", from: "file", file: { projectId: "one", path: "budget.xlsx" } }]);
});
