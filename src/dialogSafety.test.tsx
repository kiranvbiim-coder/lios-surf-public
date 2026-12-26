import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Approval, DialogView } from "./Dialogs";
import type { Dialog } from "./ipc";

const card: Extract<Dialog, { type: "approval" }> = { type: "approval", tool: "write", detail: "Allow tool: write\nPath: a.txt", options: ["Approve", "Approve write for this session", "Deny"], toolCallId: null, card: { undoable: true } };

test("the approval card's keyboard default is No: only the safe button takes focus, so a stray Return cannot approve", () => {
  const out = renderToStaticMarkup(createElement(Approval, { d: card, answer: () => {} }));
  assert.equal(out.match(/autofocus/gi)?.length, 1, out);
  assert.match(/<button[^>]*>Deny<\/button>/.exec(out)?.[0] ?? "", /autofocus/i);
});

test("the card is the engine's own prompt and answers, in its order, with or without the host's part", () => {
  for (const d of [card, { ...card, card: undefined }]) {
    const out = renderToStaticMarkup(createElement(Approval, { d, answer: () => {} }));
    assert.match(out, /Allow tool: write/);
    assert.match(out, /Path:<\/span> a\.txt/);
    assert.deepEqual([...out.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]), ["Approve", "Approve write for this session", "Deny"]);
    assert.doesNotMatch(out, /Yes, do it|Nothing has been done|Undo/);
  }
  assert.match(renderToStaticMarkup(createElement(Approval, { d: { ...card, card: { undoable: false } }, answer: () => {} })), /no Undo/);
  assert.doesNotMatch(renderToStaticMarkup(createElement(Approval, { d: { ...card, tool: "bash", detail: "Allow tool: bash\nCommand: ls", card: { undoable: false } }, answer: () => {} })), /Undo/, "a command never had one");
});

test("a yes/no question starts on No", () => {
  const confirm = { type: "confirm", title: "Install it?", message: "This adds a program." } as Dialog;
  const out = renderToStaticMarkup(createElement(DialogView, { pending: { id: "1", dialog: confirm }, answer: () => {} }));
  assert.match(/<button[^>]*>No<\/button>/.exec(out)?.[0] ?? "", /autofocus/i);
  assert.doesNotMatch(/<button[^>]*>Yes<\/button>/.exec(out)?.[0] ?? "", /autofocus/i);
});

test("nothing in the dialogs answers by itself: no timer and no Enter shortcut answers an approval", () => {
  const src = readFileSync("src/Dialogs.tsx", "utf8");
  const approval = src.slice(src.indexOf("export function Approval"), src.indexOf("function Text"));
  assert.doesNotMatch(approval, /setTimeout|setInterval|"Enter"/, "the approval card answers only by a click or Escape (No)");
});
