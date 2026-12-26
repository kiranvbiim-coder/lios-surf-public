import assert from "node:assert/strict";
import { test } from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { leaves, leavesIntro } from "./leaves";
import { whatIsNew } from "./news";
import { CAREFUL, helpPages } from "./pages";
import { professions } from "./professions";

/** The engine's name as in brandFilter.test.ts, other AI programs and their makers, and words only a technician knows. */
const FORBIDDEN = /\b(omp|oh[- ]my[- ]pi|chatgpt|openai|codex|claude|anthropic|gemini|copilot|cursor|perplexity|grok|mistral|deepseek|ollama|hebbia|rogo|alphasense|notion|irc|mcp|rpc|api|json|yaml|sdk|cli|stdio|token|tokens|endpoint|prompt|repository|commit|localhost|subagent|webhook)\b/i;
const words = (text: string) => text.split(/\s+/).filter(Boolean).length;

const shown: [string, string][] = [
  ["leaves", leavesIntro],
  ...helpPages.flatMap((p) => [p.title, ...p.text].map((t): [string, string] => [`page ${p.id}`, t])),
  ...leaves.flatMap((l) => [l.what, l.to, l.when, l.stop].map((t): [string, string] => [`leaves ${l.id}`, t])),
  ...professions.flatMap((p) => [p.name, ...p.tries].map((t): [string, string] => [`profession ${p.id}`, t])),
  ...whatIsNew.flatMap((n) => [n.title, n.says].map((t): [string, string] => ["news", t])),
];

test("no help text names the engine, another AI program or a technician's word", () => {
  assert.deepEqual(shown.filter(([, text]) => FORBIDDEN.test(text)), []);
});

test("every page has a title and is under 220 words", () => {
  for (const p of helpPages) {
    assert.ok(p.title.trim(), p.id);
    const long = words([p.title, ...p.text].join(" "));
    assert.ok(long > 0 && long < 220, `${p.id}: ${long} words`);
  }
});

test("whoever signs in, gives rights or works with other people's papers is told where they go", () => {
  for (const id of ["sign-in", "permissions"]) assert.ok(helpPages.find((p) => p.id === id)?.text.includes(CAREFUL), id);
  assert.deepEqual(professions.filter((p) => p.careful).map((p) => p.id).sort(), ["accountant", "health", "hr", "legal", "tax"]);
});

test("nothing is empty or there twice, and what is new leads to pages that exist", () => {
  assert.deepEqual(shown.filter(([, text]) => !text.trim()), []);
  for (const ids of [helpPages, leaves, professions].map((list) => list.map((x) => x.id))) assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(whatIsNew.filter((n) => n.page !== undefined && !helpPages.some((p) => p.id === n.page)), []);
});

/** What the newer pages tell a person to press. A button that is renamed turns this red: its page is changed with it. */
const NAMED: Record<string, string[]> = {
  undo: ["Undo", "Earlier versions", "Go back to here", "Take back"],
  backup: ["Save a backup", "Put a backup back"],
  stop: ["Stop", "Pause the AI", "Only talking", "Usage and limits", "Stop at"],
  "ai-limit": ["Usage and limits", "When one can't answer", "Skills and tools"],
  pictures: ["AI and model", "Accounts"],
  group: ["Menu", "Group Surf", "Pause every chat"],
  board: ["Menu", "Surf board", "What stands out?"],
  "own-tools": ["This chat", "Browser"],
  permissions: ["Ask before changes", "Ask first", "Act on its own", "On its own", "Only talk", "Plan first"],
};

test("every button a page names stands on a screen", () => {
  const screens: string[] = [];
  const walk = (dir: string) => { for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (e.name !== "help" && e.name !== "vendor") walk(`${dir}/${e.name}`); }
    else if (/\.tsx?$/.test(e.name) && !e.name.includes(".test.")) screens.push(readFileSync(`${dir}/${e.name}`, "utf8"));
  } };
  walk("src");
  const all = screens.join("\n");
  for (const [id, names] of Object.entries(NAMED)) {
    const page = helpPages.find((p) => p.id === id);
    assert.ok(page, id);
    for (const name of names) {
      assert.ok(page.text.join(" ").includes(name), `${id} no longer names ${name}`);
      assert.ok(all.includes(name), `${id}: ${name} is on no screen`);
    }
  }
});
