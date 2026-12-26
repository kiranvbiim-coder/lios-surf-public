import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AskFirst } from "./AskFirst";

test("nothing in the window asks with the browser's own confirm, prompt or alert: the packaged app has none", () => {
  const files = (readdirSync("src", { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$|^vendor\//.test(f));
  assert.ok(files.length > 100, `only ${files.length} files were read`);
  const found = files.flatMap((f) => readFileSync(`src/${f}`, "utf8").split("\n").flatMap((l, i) => (/(?:^|[^\w.$"'`-]|\b(?:window|globalThis|self)\s*\.\s*)(?:confirm|prompt|alert)\s*\(/.test(l) && !/^\s*(?:\*|\/\/|\/\*)/.test(l) ? [`${f}:${i + 1}`] : [])));
  assert.deepEqual(found, []);
});

test("a question shows what will happen, with the safe answer first", () => {
  const html = renderToStaticMarkup(createElement(AskFirst, { label: "Discard", question: "Throw away your changes to a.txt?", yes: "Yes, throw away", no: "Keep it", onYes: () => assert.fail("nothing was pressed"), started: true }));
  assert.match(html, /role="alertdialog"[^>]*>.*Throw away your changes to a\.txt\?.*autofocus[^>]*>Keep it<.*>Yes, throw away</);
});
