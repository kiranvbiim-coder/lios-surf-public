import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { recentFirst, withCopies, WorkspaceMenu } from "./workspaceLogic";

const list = [
  { id: "w", name: "My workspace", path: "/Users/a/Library/x/My workspace", shown: "~/Library/x/My workspace", lastUsed: 0 },
  { id: "r", name: "Reports", path: "/Users/a/Documents/Reports", shown: "~/Documents/Reports", lastUsed: 900 },
  { id: "o", name: "Old", path: "/Users/a/Old", shown: "~/Old", lastUsed: 100 },
  { id: "n", name: "Never", path: "/Users/a/Never", shown: "~/Never" },
];

test("recent folders come most recent first; never-opened ones keep their order after them; My workspace is one choice among them", () => {
  assert.deepEqual(recentFirst(list).map((p) => p.id), ["r", "o", "w", "n"]);
  assert.deepEqual(recentFirst([]).map((p) => p.id), []);
});

test("the menu lists every folder with where it is (home as ~), marks the current one, and offers another folder", () => {
  const out = renderToStaticMarkup(createElement(WorkspaceMenu, { projects: list, currentId: "r", busy: false, onSelect: () => {}, onChoose: () => {} }));
  for (const want of ["Recent folders", "My workspace", "~/Documents/Reports", "~/Old", "Choose another folder"]) assert.ok(out.includes(want), want);
  assert.match(out, /aria-current="true"[^>]*>[^]*Reports/);
  assert.ok(!out.includes("/Users/a"), "the real home folder is never written out");
  const single = renderToStaticMarkup(createElement(WorkspaceMenu, { projects: [list[0]], currentId: "w", busy: false, onSelect: () => {}, onChoose: () => {} }));
  assert.ok(single.includes("My workspace") && single.includes("Choose another folder"), "with one folder the list is still shown");
});

test("the folder choice and its menu items are named for assistive programs, not only drawn", () => {
  const out = renderToStaticMarkup(createElement(WorkspaceMenu, { projects: list, currentId: "r", busy: false, onSelect: () => {}, onChoose: () => {} }));
  assert.ok(out.includes('aria-label="Choose another folder…"'), out);
  assert.ok(out.includes('aria-label="Reports, ~/Documents/Reports"'), out);
});

test("a second copy stands right under its folder, also when it was used later; without its folder it stands by itself", () => {
  const all = [{ id: "a", lastUsed: 5 }, { id: "b", lastUsed: 9 }, { id: "a2", lastUsed: 20, copyOf: "a" }, { id: "a1", lastUsed: 7, copyOf: "a" }];
  assert.deepEqual(withCopies(all).map((p) => p.id), ["b", "a", "a2", "a1"]);
  assert.deepEqual(withCopies(all.slice(1)).map((p) => p.id), ["a2", "b", "a1"]);
});
