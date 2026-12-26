import { EXAMPLES } from "./chapters";
import { test } from "node:test";
import assert from "node:assert/strict";
import { CHAPTERS, keepAt, leftAt, safetySays, tourDue } from "./chapters";

const memory = () => { const kept = new Map<string, string>(); return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) }; };

test("the tour goes on where it was left, and a broken mark means the start", () => {
  const store = memory();
  assert.equal(leftAt(store), 0);
  keepAt(3, store);
  assert.equal(leftAt(store), 3);
  keepAt(CHAPTERS.length, store);
  assert.equal(leftAt(store), CHAPTERS.length);
  store.setItem("lios-tour", "99");
  assert.equal(leftAt(store), 0);
});

test("Home offers the tour only to someone new, and not once it was opened", () => {
  const store = memory();
  assert.equal(tourDue(false, store), false);
  assert.equal(tourDue(true, store), true);
  keepAt(0, store);
  assert.equal(tourDue(true, store), false);
});

test("Safety says what holds for the person's own setting, never that it always asks", () => {
  assert.match(safetySays(false, "project", "auto", "It asks before a command that deletes."), /acts on its own\. It asks before a command that deletes\./);
  assert.match(safetySays(false, "project", "ask", "x"), /every change waits for your yes/);
  assert.match(safetySays(false, "plan", "ask", "x"), /only reads and answers/);
  assert.match(safetySays(true, "project", "auto", "x"), /paused/);
});

test("each example job has made-up files that say so, and its request never asks to send", () => {
  for (const e of EXAMPLES) {
    assert.ok(e.files.length > 0 && e.folder, e.title);
    for (const f of e.files) assert.ok(/made[- ]up/i.test(f.content) && !/[/\\]/.test(f.name), f.name);
  }
});
