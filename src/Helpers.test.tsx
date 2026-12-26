import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HelpersPane, HelpersStrip } from "./Helpers";
import { HelpersChat, helperLines, lookAgainIn, searchesIn, within, withRunning } from "./HelpersChat";
import type { HelperView, HistoryEntry } from "./ipc";

const h = (id: string, status: HelperView["status"], more: Partial<HelperView> = {}): HelperView => ({
  id, name: `Helper${id}`, agent: "explore", job: "Counting the lines in notes.txt", status, stopReason: null, tool: null, toolStartedAt: null, intent: null, tokens: 0, cost: 0, toolCount: 0, contextTokens: null, contextWindow: null, model: null, retry: null, steps: [], elapsedMs: 12_000, result: null, canStop: status === "working", ...more,
});
const noop = () => {};
const pane = (list: HelperView[]) => renderToStaticMarkup(createElement(HelpersPane, { state: { list, at: Date.now() }, projectId: "p", sessionId: "s", onProblem: noop }));

test("a card shows the helper's own name, kind and job, what it does now, the engine's figures, '+N earlier', a Stop button, and never the id", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 }); // a busy computer took longer than a tenth of a second for the lines below
  const steps = [{ text: "bond price", suite: "Finance", failed: false }, ...["a", "b", "c", "d"].map((x) => ({ text: `read ${x}.txt`, suite: null, failed: false }))];
  const html = pane([h("secret-id-77", "working", { name: "CountA", steps, tool: "bond", toolStartedAt: Date.now() - 1200, tokens: 12_300, cost: 0.004, toolCount: 5, contextTokens: 9000, contextWindow: 200_000 })]);
  for (const want of ["CountA", "explore", ">running<", "Counting the lines in notes.txt", ">bond price<", "· 1.", "+1 earlier", "12.3k tok", "ctx 5%", "$0.004", "5 tools", "12.0s", ">Stop<", "1 helper working", "Stop all"]) assert.ok(html.includes(want), `missing: ${want}`);
  assert.ok(!html.includes("secret-id-77"), "the id is never on screen");
  assert.ok(!html.includes("read d.txt"), "only the newest three steps");
});

test("a finished helper has no Stop button; its long result has 'Show more'; a stopped one says why", () => {
  const html = pane([h("1", "done", { result: "word ".repeat(80) }), h("2", "stopped", { stopReason: "AI is paused" })]);
  assert.ok(!html.includes(">Stop<") && html.includes("Show more") && html.includes("AI is paused") && html.includes(">aborted<") && html.includes(">completed<") && html.includes("Helpers: all done"));
  assert.match(html, /<button[^>]*disabled[^>]*>Stop all/, "Stop all is off when nothing is left to stop");
});

test("the chat strip says the count, and is nothing when there are no helpers", () => {
  assert.equal(renderToStaticMarkup(createElement(HelpersStrip, { helpers: [], onOpen: noop })), "");
  const html = renderToStaticMarkup(createElement(HelpersStrip, { helpers: [h("1", "working"), h("2", "working")], onOpen: noop }));
  assert.ok(html.includes("2 helpers working") && html.includes('aria-live="polite"') && html.includes(">Show<"));
});

test("the Helpers pane no longer says helpers cannot change anything", () => {
  for (const list of [[], [h("1", "working"), h("2", "done")]]) assert.equal(pane(list).includes("never change anything"), false);
});

test("each Stop button names its helper, so two helpers never share one spoken name", () => {
  const html = pane([h("1", "working"), h("2", "working")]);
  assert.ok(html.includes('aria-label="Stop helper: Helper1"') && html.includes('aria-label="Stop helper: Helper2"'));
  assert.equal(html.match(/aria-label="Stop"/g), null);
});

const said = (role: string, text: string, more: object = {}): HistoryEntry => ({ role, text, ...more } as HistoryEntry);
const search = (id: string, done: boolean) => said("tool", "web_search", { toolId: id, view: { args: { query: id }, ...(done ? { result: { content: [], isError: false } } : {}) } });
const unfinished = said("ended", "");

test("each card opens its helper's own chat, which can only be read", () => {
  assert.ok(pane([h("1", "working"), h("2", "done")]).includes('aria-label="Chat of Helper2"'));
  const html = renderToStaticMarkup(createElement(HelpersChat, { h: h("1", "working", { tool: "bash", steps: [{ text: "bash make", suite: null, failed: false }] }), name: "Helper1", now: Date.now(), stop: null, modules: [], projectId: "p", sessionId: "s", onBack: noop }));
  for (const want of ["All helpers", "Helper1", ">running<", "bash make", "Opening the chat"]) assert.ok(html.includes(want), want);
  assert.ok(!html.includes("<textarea"));
  const gone = renderToStaticMarkup(createElement(HelpersChat, { h: null, name: "Helper1", now: 0, stop: null, modules: [], projectId: "p", sessionId: "s", onBack: noop }));
  assert.ok(gone.includes("This helper is no longer there.") && !gone.includes("Opening the chat"));
});

test("while a helper works its last turn is no fault and its open step runs; what stood there stays the same line", () => {
  const first = helperLines(null, [said("user", "Look it up"), search("a", false), unfinished], { status: "working", result: null });
  assert.deepEqual(first.turns.map((t) => t.role), ["user", "tool"]);
  assert.deepEqual(withRunning(first.turns, true).map((t) => t.tool?.state), [undefined, "running"]);
  const next = helperLines(first, [said("user", "Look it up"), search("a", true), search("b", false), unfinished], { status: "working", result: null });
  assert.equal(next.turns[0], first.turns[0]);
  assert.equal(next.turns[1].id, first.turns[1].id);
  assert.deepEqual(withRunning(next.turns, true).map((t) => t.tool?.state), [undefined, "done", "running"]);
  assert.equal(searchesIn(next.turns), 2);
});

test("a stopped helper's chat says that its last turn was not finished; a finished one ends with its answer, said once", () => {
  assert.equal(helperLines(null, [said("user", "x"), search("a", false), unfinished], { status: "stopped", result: null }).turns.at(-1)!.unfinished, true);
  const handed = helperLines(null, [said("user", "x"), search("a", true), unfinished], { status: "done", result: "42 lines" }).turns;
  assert.deepEqual(handed.map((t) => [t.role, t.text]).at(-1), ["assistant", "42 lines"]);
  assert.match(handed.at(-1)!.footer!, /may be shortened/);
  assert.equal(helperLines(null, [said("user", "x"), search("a", true)], { status: "done", result: "w".repeat(599) + "…" }).turns.at(-1)!.footer, "This answer is shortened.");
  assert.equal(helperLines(null, [said("user", "x"), said("assistant", "42 lines")], { status: "done", result: "42 lines" }).turns.length, 2);
});

test("a slow answer is not asked for again at once", () => assert.deepEqual([lookAgainIn(4), lookAgainIn(700)], [1000, 3500]));

test("a chat that grows past what a reopened one loads lets go of its oldest results and pictures, and says so", () => {
  const step = (id: string, text: string, data = "") => said("tool", "read", { toolId: id, view: { args: { path: id }, result: { content: [{ type: "text", text }], isError: false } }, ...(data ? { images: [{ mimeType: "image/png", data }] } : {}) });
  const long = "w".repeat(1000), all = [said("user", "x"), step("a", long), step("b", "short", "p".repeat(900)), step("c", long)];
  assert.equal(within(all, { text: 5000, pictures: 5000 }), all);
  const held = within(all, { text: 1500, pictures: 5000 });
  assert.match(JSON.stringify(held[1]), /not loaded.*/);
  assert.deepEqual([held[1].view!.args, held[1].toolId], [{ path: "a" }, "a"]);
  assert.deepEqual([held[0], held[2], held[3]], [all[0], all[2], all[3]]);
  assert.equal(within(all, { text: 5000, pictures: 500 })[2].images, undefined);
  assert.equal(within(all, { text: 10, pictures: 10 })[3], all[3], "the newest stays whole");
  assert.deepEqual(within([...held, step("d", "new")], { text: 1500, pictures: 5000 })[1], held[1]);
});
