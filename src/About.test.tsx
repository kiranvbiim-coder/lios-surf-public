import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { About, NOTICES_MISSING, loadNotices } from "./About";

test("the notice text is passed through as it was shipped", async () => {
  assert.deepEqual(await loadNotices(async () => "Licence text"), { text: "Licence text", failed: false });
});

test("a failure to read the notices is one plain sentence, never a path or an error code", async () => {
  const r = await loadNotices(async () => { throw "No such file or directory (os error 2): /Users/x/Resources/notices"; });
  assert.deepEqual(r, { text: NOTICES_MISSING, failed: true });
  assert.ok(!/\/|os error|\.md/.test(r.text));
  assert.equal((await loadNotices(async () => "  \n")).failed, true);
});

test("the About page says what it is built on and shows no notice text until asked", () => {
  const html = renderToStaticMarkup(createElement(About, {}));
  assert.match(html, /Built on open-source software\. See the notices\./);
  assert.match(html, />Legal notices</);
  assert.ok(!/omp|engine|legal-notices"/i.test(html.replace("Legal notices", "")));
});
