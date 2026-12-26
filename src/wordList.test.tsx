import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { WordList } from "./WordList";
import { answered, asksFirst, isOrdered, listKind, moved, readItem, whyNot, withItem, without } from "./wordListLogic";

const strange = { path: "/work", models: ["a/b"] };

test("what is not understood is shown, is never changed by adding, moving or taking out another one", () => {
  const list: unknown[] = ["a/b", strange, 7];
  assert.deepEqual(withItem("word", list, " c/d "), ["a/b", strange, 7, "c/d"]);
  assert.deepEqual(without(list, 0), [strange, 7]);
  assert.deepEqual(moved(list, 1), [strange, "a/b", 7]);
  assert.deepEqual(readItem("word", strange), { text: JSON.stringify(strange), known: false });
  const page = renderToStaticMarkup(<WordList name="enabledModels" kind="word" list={list} save={async () => null} asText={null} />);
  assert.equal(page.match(/It stays as it is/g)?.length, 2);
});

test("a wrong one says why", () => {
  assert.match(whyNot("workspace.additionalDirectories", "folder", [], "Documents")!, /whole path/);
  for (const ok of ["/Users/me/a b", "~/notes", "C:\\Work", "\\\\server\\share"]) assert.equal(whyNot("workspace.additionalDirectories", "folder", [], ok), null, ok);
  assert.match(whyNot("contextFiles.extra", "word", [], "notes/RULES.md")!, /without its folder/);
  assert.match(whyNot("contextFiles.extra", "word", [], "Agents.md")!, /always read/);
  assert.match(whyNot("bash.allowedEnvVars", "word", [], "CARGO_*")!, /only letters/);
  assert.match(whyNot("cycleOrder", "word", ["smol"], " smol ")!, /already/);
  assert.match(whyNot("bash.patterns", "command", [], "*")!, /every command/);
  assert.match(whyNot("skills.manualSkills", "word", [], "  ")!, /first/);
});

test("a command begins with being asked about, keeps what else its rule holds, and Yes without asking is not offered", () => {
  const rule = { match: "git push *", approval: "deny", env: ["CI"] };
  assert.deepEqual(withItem("command", [rule], "rm *"), [rule, { match: "rm *", approval: "prompt" }]);
  assert.deepEqual(answered([rule, 5], 0, "prompt"), [{ match: "git push *", approval: "prompt", env: ["CI"] }, 5]);
  assert.equal(readItem("command", { match: "x", approval: "sometimes" }).known, false);
});

test("rules with several fields stay text, every other list is a list", () => {
  assert.deepEqual(["toolInterceptor.rules", "bash.patterns", "tools.restrictedFolders", "contextFiles.extra"].map((k) => listKind(k, "array")), [null, "command", "folder", "word"]);
  assert.equal(listKind("modelRoles", "record"), null);
  assert.ok(isOrdered("cycleOrder") && !isOrdered("tools.restrictedFolders"));
});

test("the first line that fits decides, so it is asked before a looser line passes a stricter one or a Never goes", () => {
  const rule = (approval: string) => ({ match: approval, approval }), list = [rule("deny"), rule("allow"), rule("prompt"), rule("deny"), strange];
  assert.match(asksFirst("command", list, 1, "up")!, /Never/);
  assert.equal(asksFirst("command", list, 2, "up"), null, "Ask me passes Yes: stricter");
  assert.equal(asksFirst("command", list, 3, "up"), null);
  assert.match(asksFirst("command", [rule("deny"), rule("prompt")], 1, "up")!, /Never/);
  assert.match(asksFirst("command", list, 0, "out")!, /Never/);
  assert.deepEqual([asksFirst("command", list, 1, "out"), asksFirst("command", list, 4, "out"), asksFirst("word", ["a", "b"], 1, "up")], [null, null, null]);
  assert.ok(renderToStaticMarkup(<WordList name="bash.patterns" kind="command" list={list} save={async () => null} asText={null} />).includes("The first line that fits decides."));
});
