import assert from "node:assert/strict";
import { test } from "node:test";
import { activityWords } from "./suiteActivity";
import { chatControlsWords, stepName, thoughtLabel, workedFor } from "./steps";
import { ux } from "./uxText";
import { statusLine } from "./liveTurn";

/** The window shows tool names, commands and paths as they are. What it never shows is the engine's own name or a secret. */
/** Same shape as productWords.test.ts. */
const PRODUCT_WORD = /(?<![\w./-])(?:OMP|oh-my-pi)(?![\w-])|(?<![\w./'"-])omp(?![\w/'"-]|\.\w)/;
const SECRET = /\b(sk-[A-Za-z0-9_-]{10,}|Bearer\s+[A-Za-z0-9._-]{8,}|ghp_[A-Za-z0-9]{10,}|AKIA[A-Z0-9]{12,})/;

const BUILTIN_NAMES = ["read", "write", "edit", "bash", "shell", "grep", "glob", "web_search", "task", "todo", "eval", "ask", "wait", "some_future_step"];

function stepSentences(): string[] {
  const out: string[] = [];
  for (const name of BUILTIN_NAMES) {
    for (const state of ["running", "done", "failed"] as const) out.push(stepName({ name, state }, []));
  }
  for (const state of ["running", "done", "failed"] as const) {
    for (const mods of [[], [{ id: "notes", name: "Notes", servers: ["s"] }]]) out.push(stepName({ name: "mcp__notes_s_add", state }, mods));
  }
  for (const ok of [true, false]) out.push(activityWords({ tool: "x", ok }, { name: "Notes" }));
  return out;
}

test("no sentence the UI makes up names the engine or carries a secret", () => {
  const all = [
    ...stepSentences(),
    ...Object.values(ux).map((v) => (typeof v === "function" ? (v as (...a: string[]) => string)(...Array.from({ length: v.length }, () => "Notes")) : v)),
    thoughtLabel(5000), workedFor(5000), statusLine(null, 0), statusLine("read src/a.ts", 65000),
    ...Object.values(chatControlsWords({ thinking: false, thinkingOffByAdmin: true, policyProblem: null, company: true })).filter((x): x is string => !!x),
  ];
  assert.ok(all.length > 40);
  for (const text of all) {
    assert.equal(PRODUCT_WORD.test(text), false, `the engine's name on screen: ${text}`);
    assert.equal(SECRET.test(text), false, `a secret on screen: ${text}`);
  }
});

