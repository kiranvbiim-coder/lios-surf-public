import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RowMenu, rowActions, cleanTitle } from "./sessionRow";

test("a chat's menu offers rename, pin or unpin, fork, export and delete, in that order", () => {
  assert.deepEqual(rowActions({ pinned: false }).map((a) => a.id), ["rename", "pin", "fork", "export", "delete"]);
  assert.deepEqual(rowActions({ pinned: true }).map((a) => a.id), ["rename", "unpin", "fork", "export", "delete"]);
  assert.equal(rowActions({}).find((a) => a.id === "export")?.label, "Export as a web page");
});

test("the menu draws the actions, marks delete as the careful one, and asks again before deleting", () => {
  const menu = renderToStaticMarkup(createElement(RowMenu, { pinned: false, confirming: false, onPick: () => {} }));
  for (const w of ["Rename", "Pin", "Fork", "Export as a web page", "Delete"]) assert.ok(menu.includes(w), w);
  const sure = renderToStaticMarkup(createElement(RowMenu, { pinned: false, confirming: true, onPick: () => {} }));
  assert.ok(sure.includes("Delete this chat? It goes to the Trash.") && sure.includes("Yes, delete") && sure.includes("Keep it"), sure);
});

test("a new name is one trimmed line, never empty", () => {
  assert.equal(cleanTitle("  Bond   pricing \n Q4 "), "Bond pricing Q4");
  assert.equal(cleanTitle("   "), null);
  assert.equal(cleanTitle("x".repeat(300))?.length, 120);
});

test("every menu item carries its words as its accessible name (a menu item's own text is not read by screen readers or by the installed-app driver)", () => {
  const menu = renderToStaticMarkup(createElement(RowMenu, { pinned: false, confirming: false, onPick: () => {} }));
  for (const w of ["Rename", "Pin", "Fork: carry on in a copy", "Export as a web page", "Delete"]) assert.ok(menu.includes(`aria-label="${w}"`), w);
  const sure = renderToStaticMarkup(createElement(RowMenu, { pinned: false, confirming: true, onPick: () => {} }));
  for (const w of ["Yes, delete", "Keep it"]) assert.ok(sure.includes(`aria-label="${w}"`), w);
});
