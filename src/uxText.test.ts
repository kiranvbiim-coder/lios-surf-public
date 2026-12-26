import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { licenceRefusals, ux } from "./uxText";

/** What a person must never read: why a sentence is refused, or null when it is fine. */
export function whyNotPlain(s: string): string | null {
  const rules: [RegExp, string][] = [
    [/[\/\\~]/, "a path"],
    [/\b[a-z]+(?:_[a-z0-9]+)+\b|\blios\.[a-z]|mcp__|\bmcp\b|\b(bash|grep|glob|web_search|ast_edit|apply_patch|eval)\b/i, "a tool name"],
    [/\bomp\b|oh-my-pi|\bengine\b|\bmodules?\b|\bgateway\b|\bRPC\b/i, "an engine, program or internal word"],
    [/[{}\[\]]/, "a brace or bracket"],
    [/error:/i, "'error:'"],
    [/\b[A-Z][A-Za-z]*(?:Error|Exception)\b|\bTraceback\b|\bpanicked\b|\bos error\b|\berrno\b|\bstack trace\b/, "an exception"],
  ];
  for (const [re, what] of rules) { const m = re.exec(s); if (m) return `${what}: "${m[0]}"`; }
  return null;
}

/** Every sentence the catalogue can produce (functions are called with a sample word for each argument). */
function sentences(): [string, string][] {
  return Object.entries(ux).map(([key, v]) => [key, typeof v === "function" ? (v as (...a: string[]) => string)(...Array.from({ length: v.length }, () => "Notes")) : v]);
}

test("the checker itself refuses each kind of developer text", () => {
  for (const bad of ["Opened /Users/quinn/x", "C:\\Users\\a", "failed: add_note", "mcp__notes", "the engine stopped", "omp failed", "got {\"a\":1}", "Error: boom", "TypeError happened", "No such file (os error 2)", "a module stopped", "~/.omp"]) {
    assert.ok(whyNotPlain(bad), `should be refused: ${bad}`);
  }
  assert.equal(whyNotPlain("Notes stopped unexpectedly. The AI could not finish this. Nothing was changed."), null);
});

test("no sentence in the catalogue names a path, a tool, the engine, a brace, 'error:' or an exception", () => {
  const all = sentences();
  assert.ok(all.length >= 25, "the catalogue is unexpectedly small");
  for (const [key, text] of all) {
    assert.ok(text.trim().length > 0, `${key} is empty`);
    assert.equal(whyNotPlain(text), null, `${key}: ${text} contains ${whyNotPlain(text)}`);
  }
});

test("every state in the catalogue is used by at least one component", () => {
  const src = join(process.cwd(), "src");
  const all = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === "vendor" ? [] : all(join(dir, e.name))) : [join(dir, e.name)]));
  const files = all(src).filter((f) => /\.(tsx?|ts)$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.endsWith("/uxText.ts"));
  const code = files.map((f) => readFileSync(f, "utf8")).join("\n");
  const unused = Object.keys(ux).filter((k) => !new RegExp(`\\bux\\.${k}\\b`).test(code));
  assert.deepEqual(unused, [], `catalogue sentences no component shows: ${unused.join(", ")}`);
});

test("the catalogue keeps the sentences the window scenarios look for", () => {
  assert.equal(ux.noSuitesAdd, "Add a Suite to get started");
  assert.equal(ux.folderGone, "That folder or file isn't there any more. Choose another one.");
  assert.match(ux.suiteStarting("Notes", false), /Notes is getting ready/);
  assert.match(ux.suiteStarting("A and B", true), /are getting ready/);
});

test("skipping a question says so in one plain line", () => {
  assert.equal(ux.skippedQuestion, "You skipped this question.");
});

test("the refusal sentences the AI and the chat show for a lapsed licence are the ones the host says", () => {
  const rust = readFileSync(join(process.cwd(), "crates/lios-engine/src/govern.rs"), "utf8");
  assert.ok(rust.includes(`"${licenceRefusals.product}"`), "product sentence differs from govern.rs");
  assert.ok(rust.includes(`"${licenceRefusals.productNotFound}"`), "missing-licence sentence differs from govern.rs");
  assert.ok(rust.includes(`"${licenceRefusals.productClock}"`), "date sentence differs from govern.rs");
});

test("a folder that is gone is said in the words by which the window knows it from the host", () => {
  assert.ok(readFileSync(join(process.cwd(), "src-tauri/src/projects.rs"), "utf8").includes(`"${ux.chatFolderGone}"`));
});

test("the licence refusals are plain: what happened, whether anything changed, and what to do", () => {
  for (const text of Object.values(licenceRefusals)) {
    assert.equal(whyNotPlain(text), null, text);
    assert.match(text, /nothing was changed/);
    assert.match(text, /add (a new|your) licence|date correctly/);
    assert.equal(/\b(commands?|tools?|scripts?|process(?:es)?|bash|shell|terminal)\b/i.test(text), false, text);
  }
});

test("what is said of acting on its own is what the guard does", () => {
  const guard = readFileSync("crates/lios-engine/src/before-tool.js", "utf8"), said = /export const ACT_ON_ITS_OWN_SAYS = "([^"]+)";/.exec(guard)?.[1];
  assert.equal(ux.actsOnItsOwn, `Commands run without asking. ${said}`);
});
