import { viewOf } from "./testStep";
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { StepView } from "./StepView";
import type { StepTool } from "./steps";

// SYNTHESIZED tool result: what the browser tool's screenshot step ends with (text + image block), as projected by the host.
const shot: StepTool = { callId: "c1", name: "browser", intent: null, view: viewOf(undefined, "Screenshot 800x600."), state: "done", ms: 900, images: [{ mimeType: "image/png", data: "iVBORw0KGgo=" }] };


test("the finished step shows its picture without being opened", () => {
  const html = renderToStaticMarkup(<StepView undoable={false} tool={shot} modules={[]} />);
  assert.match(html, /<img[^>]*src="data:image\/png;base64,iVBORw0KGgo="[^>]*alt="Picture from this step"/);
});

test("a step with no picture draws none", () => {
  assert.doesNotMatch(renderToStaticMarkup(<StepView undoable={false} tool={{ ...shot, images: undefined }} modules={[]} />), /<img/);
});

test("a webp picture is drawn from a data address", () => {
  const webp: StepTool = { ...shot, images: [{ mimeType: "image/webp", data: "UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==" }] };
  assert.match(renderToStaticMarkup(<StepView undoable={false} tool={webp} modules={[]} />), /<img[^>]*src="data:image\/webp;base64,UklGR/);
});

// Root cause of the empty picture box in the installed app: the window's content security policy had `default-src 'self'` and no `img-src`, so the browser refused every `data:` picture
// (a step's screenshot, the Files preview of an image, the thumbnail of an attached image). The pages' own folder and data addresses are the only image sources the window needs.
test("the window's security policy lets it draw data: pictures and nothing wider", () => {
  const csp: string = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8")).app.security.csp;
  const img = /(?:^|;)\s*img-src ([^;]*)/.exec(csp)?.[1].split(/\s+/);
  assert.ok(img, "img-src is stated");
  assert.deepEqual([...img].sort(), ["'self'", "data:"]);
  assert.match(csp, /default-src 'self'/);
});
