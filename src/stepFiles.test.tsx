import { viewOf } from "./testStep";
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { StepView } from "./StepView";
import type { StepTool } from "./steps";
import { readFileSync } from "node:fs";
import { AUTO_PLAY_BYTES, OpenFileButtons, PictureBox, ProjectVideo, ResultFileCard, picStateOf } from "./StepFiles";
import { pictureRefs, resultFileRefs, undoWords, writtenFile } from "./stepFilesLogic";

// SYNTHESIZED from the real run (full-F10.png): the browser tool's text result names the screenshot file it saved; the picture itself may not have come with it.
const SHOT = "/var/folders/rf/h795rj516bb10yl1sr6qzff80000gn/T/omp-sshots-15fd4dfa7fd5dd07.webp";
const base: StepTool = { callId: "c1", name: "eval", intent: null, view: viewOf(undefined, `Opened tab "lios"\nScreenshot 1365x768.\n${SHOT}`), state: "done", ms: 4000 };
const wrote: StepTool = { callId: "w1", name: "write", intent: null, view: viewOf({ path: "index.html", content: "<h1>hi</h1>" }, "Wrote index.html", "+<h1>hi</h1>"), state: "done", ms: 300 };

test("a step that only names its screenshot file asks for that picture; one that came with the picture does not", () => {
  assert.deepEqual(pictureRefs(base), [SHOT]);
  assert.deepEqual(pictureRefs({ ...base, view: viewOf(undefined, SHOT.replace("omp-", "lios-")) }), [SHOT.replace("omp-", "lios-")], "the window may show the name it brands");
  assert.deepEqual(pictureRefs({ ...base, images: [{ mimeType: "image/webp", data: "UklGR" }] }), [], "drawn once");
  assert.deepEqual(pictureRefs({ ...base, state: "failed" }), []);
  assert.deepEqual(pictureRefs({ ...base, state: "running" }), []);
  assert.deepEqual(pictureRefs({ ...base, view: viewOf(undefined, `${SHOT}\n${SHOT}\n/etc/passwd /Users/a/secret.png`) }), [SHOT], "only the engine's screenshot names, each once");
});

test("a finished write or edit names the file it wrote, from its own arguments", () => {
  assert.equal(writtenFile(wrote), "index.html");
  assert.equal(writtenFile({ ...wrote, view: viewOf({ path: "/Users/k/proj/index.html" }, "ok") }), "/Users/k/proj/index.html");
  assert.equal(writtenFile({ ...wrote, name: "edit", view: viewOf({ input: "@@\u200b:open sub/a.txt\n@@:find\nx\n@@:rep\ny" }, "ok") }), "sub/a.txt");
  assert.equal(writtenFile({ ...wrote, state: "failed" }), null);
  assert.equal(writtenFile({ ...wrote, state: "running" }), null);
  assert.equal(writtenFile({ ...wrote, name: "read" }), null);
  assert.equal(writtenFile({ ...wrote, view: viewOf("not an object", "ok") }), null);
});

test("a file in the Files panel can be opened and shown in its folder; a folder can only be shown", () => {
  const file = renderToStaticMarkup(<OpenFileButtons projectId="p" path="index.html" />);
  assert.match(file, />Open</);
  assert.match(file, />Show in folder</);
  const dir = renderToStaticMarkup(<OpenFileButtons projectId="p" path="sub" dir />);
  assert.doesNotMatch(dir, />Open</);
  assert.match(dir, />Show in folder</);
});

test("a finished write step offers Open on the file it wrote, and only when the project is known", () => {
  const withProject = renderToStaticMarkup(<StepView undoable={false} tool={wrote} modules={[]} projectId="p" />);
  assert.match(withProject, />Open</);
  assert.doesNotMatch(renderToStaticMarkup(<StepView undoable={false} tool={wrote} modules={[]} />), />Open</);
  assert.doesNotMatch(renderToStaticMarkup(<StepView undoable={false} tool={{ ...wrote, state: "failed" }} modules={[]} projectId="p" />), />Open</);
});

test("a picture the host sent is drawn, can be enlarged, and a missing one says so in words instead of an empty box", () => {
  const png = "data:image/png;base64,iVBORw0KGgo=";
  const ready = renderToStaticMarkup(<PictureBox state={picStateOf({ kind: "image", mime: "image/png", base64: "iVBORw0KGgo=" })} alt="Picture from this step" />);
  assert.match(ready, /<img[^>]*src="data:image\/png;base64,iVBORw0KGgo="[^>]*alt="Picture from this step"/);
  assert.match(ready, /aria-label="Enlarge this picture"/);
  assert.equal(png, `data:image/png;base64,iVBORw0KGgo=`);
  const gone = renderToStaticMarkup(<PictureBox state={{ kind: "gone", message: "That picture is no longer there." }} alt="Picture from this step" />);
  assert.doesNotMatch(gone, /<img/);
  assert.match(gone, /That picture is no longer there\./);
  assert.match(renderToStaticMarkup(<PictureBox state={{ kind: "loading" }} alt="x" />), /Loading the picture/);
  assert.deepEqual(picStateOf({ kind: "text", text: "x", truncated: false }), { kind: "gone", message: "That is not a picture the window can show." });
});

test("the step shows a screenshot it only named by asking the host for it, and draws one it was sent as it always did", () => {
  const html = renderToStaticMarkup(<StepView undoable={false} tool={base} modules={[]} projectId="p" />);
  assert.match(html, /Loading the picture/, "a named screenshot is fetched, not guessed");
  const sent = renderToStaticMarkup(<StepView undoable={false} tool={{ ...base, images: [{ mimeType: "image/png", data: "iVBORw0KGgo=" }] }} modules={[]} projectId="p" />);
  assert.match(sent, /<img[^>]*src="data:image\/png;base64,iVBORw0KGgo="/);
  assert.doesNotMatch(sent, /Loading the picture/);
});

// A recording or a page the AI made with a command or a code cell is found by the path the step printed or was run with.
test("a finished command or cell that names a saved video, page or picture offers it, once, by the path it was given", () => {
  const record: StepTool = { callId: "e1", name: "eval", intent: null, view: viewOf({ language: "js", code: "await tab.recordStart('out/tour.mp4'); await tab.scroll(0, 4000); await tab.recordStop();" }, "Recording saved to /Users/k/My workspace/out/tour.mp4 (2m 05s)\nPage: ~/My workspace/site/index.html"), state: "done", ms: 140_000 };
  assert.deepEqual(resultFileRefs(record), ["/Users/k/My workspace/out/tour.mp4", "~/My workspace/site/index.html"], "the relative form of a file named in full is not asked about twice");
  assert.deepEqual(resultFileRefs({ ...record, state: "running" }), []);
  assert.deepEqual(resultFileRefs({ ...record, state: "failed" }), []);
  assert.deepEqual(resultFileRefs({ ...record, name: "read" }), [], "only what a command or a cell made");
  const bash: StepTool = { ...record, name: "bash", view: viewOf({ command: "ffmpeg -i in.mov page.mp4 && ls" }, "page.mp4\nin.mov\nnotes.txt https://example.com/a.html /var/folders/x/T/omp-sshots-1.png") };
  assert.deepEqual(resultFileRefs(bash), ["page.mp4", "in.mov"], "a web address and the engine's screenshots are not project files");
});

test("a video card shows the file's name with Open and a player that loads the video, and a page card has Open but no player", () => {
  const video = renderToStaticMarkup(<ResultFileCard projectId="p" file={{ path: "out/tour.mp4", info: { kind: "video", mime: "video/mp4", size: 5_000_000, playable: true } }} />);
  assert.match(video, /Video: tour\.mp4/);
  assert.match(video, />Open</);
  assert.match(video, /Loading the video/);
  const big = renderToStaticMarkup(<ResultFileCard projectId="p" file={{ path: "tour.mp4", info: { kind: "video", mime: "video/mp4", size: 300_000_000, playable: false } }} />);
  assert.match(big, /too large to play here/);
  assert.doesNotMatch(big, /Loading the video/);
  const waits = renderToStaticMarkup(<ProjectVideo projectId="p" path="tour.mp4" size={AUTO_PLAY_BYTES + 1} />);
  assert.match(waits, /Play here \(\d+ MB\)/, "a long recording waits for a click");
  const page = renderToStaticMarkup(<ResultFileCard projectId="p" file={{ path: "site/index.html", info: { kind: "page", mime: "text/html", size: 900, playable: false } }} />);
  assert.match(page, /Page: index\.html/);
  assert.doesNotMatch(page, /<video|Loading the video/);
});


test("the window may play a video it made into an object and nothing wider", () => {
  const csp: string = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8")).app.security.csp;
  const media = /(?:^|;)\s*media-src ([^;]*)/.exec(csp)?.[1].split(/\s+/);
  assert.deepEqual([...(media ?? [])].sort(), ["'self'", "blob:"]);
});

test("Undo asks before it takes back what the person did after the AI, and says where that went", () => {
  assert.match(undoWords({ state: "changedSince", what: "plan.txt" }, false)!, /^You changed plan\.txt after the AI did\. .*keeps yours/);
  assert.match(undoWords({ state: "changedSince", what: "" }, true)!, /changed after the AI's change.*A copy/);
  assert.match(undoWords({ state: "done", kept: ["plan (your version).txt"] }, false)!, /plan \(your version\)\.txt/);
  assert.equal(undoWords({ state: "done", kept: [] }, false), null);
  assert.equal(undoWords({ state: "nothing" }, false), null);
});
