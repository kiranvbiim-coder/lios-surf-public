import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

const rule = (file: string, selector: string) => {
  const css = readFileSync(file, "utf8"), at = css.indexOf(`${selector} {`);
  assert.ok(at >= 0, `no rule for ${selector}`);
  return css.slice(at, css.indexOf("}", at));
};

test("a long chat title truncates with an ellipsis and never pushes into what stands beside it", () => {
  assert.match(readFileSync("src/App.tsx", "utf8"), /<strong className="ellipsis" data-testid="chat-title"/);
  for (const part of [/overflow:\s*hidden/, /text-overflow:\s*ellipsis/, /white-space:\s*nowrap/]) assert.match(rule("src/styles.css", ".ellipsis"), part);
  assert.match(rule("src/shell/shell.css", ".titlebar-title"), /min-width:\s*0/);
  assert.match(rule("src/shell/shell.css", ".titlebar"), /grid-template-columns:\s*minmax\(max-content, 1fr\) minmax\(0, auto\) minmax\(max-content, 1fr\)/, "the sides keep their width");
});

test("the header shows the whole title as a tooltip", () => {
  assert.match(readFileSync("src/App.tsx", "utf8"), /data-testid="chat-title" title=\{shown \?/);
});
