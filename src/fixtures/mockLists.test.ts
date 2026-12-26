// The browser mock must answer every list command with an array: a null made the whole window crash once (list_panels, found 20 Dec by the mock window run).
import { test } from "node:test";
import assert from "node:assert/strict";

const g = globalThis as unknown as Record<string, unknown>;
g.window = g;
g.localStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
g.location = { search: "?mock", href: "http://localhost/?mock" };
g.document = { documentElement: { setAttribute: () => undefined, dataset: {} }, addEventListener: () => undefined };
g.addEventListener = () => undefined;

test("every list command of the mock answers with an array, never null", async () => {
  await import("./mock");
  const invoke = (g.__TAURI_INTERNALS__ as { invoke: (c: string, a?: object) => Promise<unknown> }).invoke;
  for (const command of ["list_panels", "list_subagents", "list_projects"]) {
    const answer = await invoke(command, {});
    assert.ok(Array.isArray(answer), `${command} must return an array, got ${JSON.stringify(answer)}`);
  }
});
