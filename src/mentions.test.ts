import assert from "node:assert/strict";
import { test } from "node:test";
import { others, together } from "./mentions";
import type { ServerRow } from "./serversLogic";

const server = (name: string, enabled = true, scope: ServerRow["scope"] = "user"): ServerRow => ({ name, scope, kind: "program", detail: "run --token planted99value", enabled });
const inserts = (rows: { insert: string }[]) => rows.map((r) => r.insert);

test("behind @ stand the browser, the tool servers that are on, once each, and the other computers", () => {
  const rows = others("", [server("mail"), server("old", false), server("mail", true, "project")], ["build-box"]);
  assert.deepEqual(inserts(rows), ["help://eval/browser", "the mail tools", "ssh://build-box/"]);
  assert.ok(!JSON.stringify(rows).includes("planted99value"), "how a server is started is not shown");
});

test("typing narrows them, by name or by what they are", () => {
  const all = (q: string) => inserts(others(q, [server("Mail")], ["build-box"]));
  assert.deepEqual(all("mai"), ["the Mail tools"]);
  assert.deepEqual(all("BROW"), ["help://eval/browser"]);
  assert.deepEqual(all("ssh"), ["ssh://build-box/"]);
  assert.deepEqual(all("report"), []);
});

test("mouse and keyboard and saved secrets are not offered", () => {
  for (const q of ["computer", "mouse", "secret", "s:"]) assert.deepEqual(others(q, [], []), [], q);
});

test("files come first and stay as they were; the others keep a place in the list", () => {
  const files = Array.from({ length: 40 }, (_, i) => `f${i}.txt`), hosts = Array.from({ length: 30 }, (_, i) => `box${i}`);
  assert.deepEqual(together(["a b.txt"], []), [{ key: "a b.txt", label: "@a b.txt", insert: "@a b.txt" }]);
  const rows = together(files, others("", [], hosts));
  assert.equal(rows.length, 40);
  assert.deepEqual(inserts(rows.slice(0, 31)), [...files.slice(0, 30).map((f) => `@${f}`), "help://eval/browser"]);
  assert.equal(together([], others("", [], hosts)).length, 31);
});
