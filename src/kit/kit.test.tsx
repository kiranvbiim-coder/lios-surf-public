import { inView, thin } from "./marksLogic";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { type Choice, drawn, matching, step } from "./Select";
import { nextTab } from "./parts";

/** What the screens still draw by themselves instead of with src/kit. A number may only fall: lower it with the screen that moved. */
const LEFT = { select: 0, details: 2, tick: 1, px: 22, hex: 16 };

/** Not screens: the sizes in these are those of a .pptx file, its printout and a board saved out as a file, where the app's own text sizes mean nothing. */
const DOCUMENTS = ["office/slides/newPptx.ts", "office/slides/print.ts", "board/save.ts"];

test("no screen adds a browser menu, triangle, raw tick, text size or colour of its own", () => {
  const files = (readdirSync("src", { recursive: true }) as string[]).map((f) => f.replaceAll("\\", "/")).filter((f) => /\.(tsx?|css)$/.test(f) && !/\.test\.tsx?$|^(vendor|kit|fonts)\/|^(tokens\.css|mock\.ts)$/.test(f) && !DOCUMENTS.includes(f));
  assert.ok(files.length > 100, `only ${files.length} files were read`);
  const all = files.map((f) => readFileSync(`src/${f}`, "utf8")).join("\n");
  const count = (what: RegExp) => all.match(what)?.length ?? 0;
  const now = { select: count(/<select\b/g), details: count(/<details\b/g), tick: count(/type="checkbox"/g), px: count(/font(?:-size)?:[^;{}\n]*?\b\d+(?:\.\d+)?px|fontSize: ?\d/g), hex: count(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b(?=[\s;,)"'}])/gi) };
  assert.deepEqual(now, LEFT);
});

const choices: Choice[] = [{ id: "1", label: "Sonnet", group: "Claude" }, { id: "2", label: "Opus", group: "Claude", disabled: true }, { id: "3", label: "Mini", group: "ChatGPT", detail: "small and quick" }];

test("the search finds by name, second line and group, all typed words, and puts what begins with them first", () => {
  assert.deepEqual(matching(choices, "claude").map((c) => c.id), ["1", "2"]);
  assert.deepEqual(matching(choices, "quick chat").map((c) => c.id), ["3"]);
  assert.deepEqual(matching([{ id: "a", label: "The report" }, { id: "b", label: "Report" }], "rep").map((c) => c.id), ["b", "a"]);
});

test("the arrows go round and pass over what cannot be chosen", () => {
  assert.deepEqual([step(choices, 0, 1), step(choices, 2, 1), step(choices, 0, -1), step(choices, 2, -1)], [2, 0, 2, 0]);
  assert.equal(step([choices[1]], 0, 1), 0, "nothing to choose: it stays");
  assert.deepEqual(["ArrowRight", "ArrowLeft", "Home", "End", "a"].map((k) => nextTab(2, 3, k)), [0, 1, 0, 2, null]);
});

test("in a list too long to draw whole, the chosen one is among what is drawn, at the end too", () => {
  const long = Array.from({ length: 500 }, (_, i) => ({ id: String(i), label: `Model ${i}` }));
  for (const chosen of ["0", "199", "250", "499"]) {
    const part = drawn(long, chosen);
    assert.equal(part.length, 200);
    assert.ok(part.some((c) => c.id === chosen), chosen);
  }
  assert.equal(drawn(long, null)[0].id, "0");
  assert.equal(drawn(long.slice(0, 20), "7").length, 20);
});

test("the marks of a long chat: at most so many, the ends stay, and the one that is read", () => {
  const all = Array.from({ length: 500 }, (_, i) => i), few = thin(all, 60);
  assert.equal(few.length, 60); assert.equal(few[0], 0); assert.equal(few.at(-1), 499); assert.deepEqual(thin([1, 2], 60), [1, 2]);
  const places = [0, .3, .6, .9].map((at) => ({ at, name: "" }));
  assert.deepEqual([0, .25, .59, .95].map((top) => inView(places, top, .06)), [0, 0, 2, 3]);
});
