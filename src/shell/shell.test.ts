import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { showOnce } from "../newlook/showOnce";
import { START, back, closePage, forward, go, onPage, resultComes, tabOf, without, type Nav } from "./stageNav";
import type { Turn } from "../chatState";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown } from "../Markdown";
import { changedFiles, lastDone, readableNow, tableNow } from "./workDone";
import { THREE, columns, loadKept, railByItself, sidesShown } from "./shellSize";

test("back and forward walk through tabs and pages, and a new step forgets the way forward", () => {
  let n: Nav = go(go(START, { tab: "files" }), { page: "settings" });
  assert.deepEqual(onPage(n), { page: "settings" });
  n = back(n);
  assert.equal(tabOf(n), "files");
  n = forward(n);
  assert.equal(onPage(n)?.page, "settings");
  n = go(back(n), { tab: "home" });
  assert.equal(forward(n), n);
});

test("closing a page returns to the tab under it, also when pages were opened one from another", () => {
  const n = closePage(go(go(go(START, { tab: "files" }), { page: "settings" }), { page: "account" }));
  assert.deepEqual(n.now, { tab: "files" });
});

test("the same place twice is one step", () => {
  const n = go(START, { page: "tools", part: "Goal" });
  assert.equal(go(n, { page: "tools", part: "Goal" }), n);
  assert.notEqual(go(n, { page: "tools", part: "Queue" }), n);
});

test("a tab that is gone cannot be come back to", () => {
  const n = go(go(START, { tab: "helpers" }), { page: "git" });
  const left = without(n, ["home", "files"]);
  assert.equal(tabOf(left), "home");
  assert.equal(onPage(left)?.page, "git");
  assert.deepEqual(without(go(START, { tab: "helpers" }), ["home"]).now, { tab: "home" });
});

test("a result comes once for each run and never into what the person does", () => {
  assert.equal(resultComes(START, 1, 0, false), true);
  assert.equal(resultComes(START, 1, 1, false), false);
  assert.equal(resultComes(START, 2, 1, true), false);
  assert.equal(resultComes(go(START, { tab: "files" }), 1, 0, false), false);
  assert.equal(resultComes(go(START, { page: "settings" }), 1, 0, false), false);
});

test("the chat has room for a full card, and by itself never more than 540", () => {
  assert.deepEqual([1024, 1280, 1440, 1920, 2560].map(railByItself), [380, 412, 464, 540, 540]);
});

const both = { list: true, work: true };
test("all three columns stand from the width they stood at before the new look, and always fill the window", () => {
  assert.equal(THREE, 772);
  assert.deepEqual(columns(772, both, null), { list: 180, chat: 360, gap: 6, work: 220, end: 6 });
  assert.deepEqual(columns(1024, both, null), { list: 240, chat: 380, gap: 26, work: 358, end: 20 });
  for (let width = 640; width <= 2600; width += 7) for (const list of width < THREE ? [false] : [false, true]) for (const wanted of [null, 100, 700, 5000]) {
    const c = columns(width, { list, work: true }, wanted);
    assert.equal(c.list + c.chat + c.gap + c.work + c.end, width);
    assert.ok(c.chat >= 360 && c.chat <= 900 && c.work >= 220 && (!list || c.list >= 180), `${width}: ${JSON.stringify(c)}`);
  }
});

test("a chat dragged wide leaves the work what it wants, where there is room for that", () => {
  assert.equal(columns(1440, both, 900).chat, 614);
  assert.equal(columns(1920, { list: false, work: true }, 900).chat, 900);
  assert.equal(columns(1920, both, 100).chat, 380);
});

test("damaged memory is no memory", () => {
  assert.deepEqual(loadKept({ getItem: () => "{\"rails\":{\"p\":\"x\",\"q\":5000},\"alone\":[1,\"a\"]}" }), { rails: { q: 900 }, list: true, work: false, alone: ["a"] });
  assert.deepEqual(loadKept({ getItem: () => "nonsense" }), { rails: {}, list: true, work: false, alone: [] });
});

test("the list of chats is open until it was closed, and gives way only to a side that was used after it", () => {
  assert.equal(loadKept({ getItem: () => "{\"list\":false}" }).list, false);
  // After an update from 17.1: the two sides stand as they were left.
  const old = (l: object) => loadKept({ getItem: (key) => (key === "lios.layout.v1" ? JSON.stringify(l) : null) });
  assert.deepEqual(old({ left: 300, right: 420, leftOpen: false, rightOpen: true }), { rails: {}, list: false, work: true, alone: [] });
  assert.deepEqual(old({ left: 300, right: 420, leftOpen: true, rightOpen: false }), { rails: {}, list: true, work: false, alone: [] });
  assert.deepEqual(sidesShown(both, 772, "list"), both);
  assert.deepEqual(sidesShown(both, 771, "list"), { list: true, work: false });
  assert.deepEqual(sidesShown(both, 771, "work"), { list: false, work: true });
  assert.deepEqual(sidesShown({ list: true, work: false }, 771, "work"), { list: true, work: false });
});

const step = (id: string, name: string, args: object, output: string) => ({ id, role: "tool", text: "", tool: { callId: id, name, state: "done", isError: false, output, view: { args, result: { content: [{ type: "text", text: output }] } } } });
test("files a command only names are not files that were changed", () => {
  const nine = Array.from({ length: 9 }, (_, i) => `out/offer-${i}.pdf`).join("\n"), asked = { id: "u", role: "user", text: "Check the offers" };
  const look = [asked, step("a", "bash", { command: "ls out" }, nine), { id: "x", role: "assistant", text: "All there." }] as unknown as Turn[];
  assert.deepEqual([lastDone(look, null)!.made, lastDone(look, null)!.named], [[], []]);
  const checks = [asked, step("a", "bash", { command: "python3 check.py" }, nine), step("b", "write", { path: "report.md", content: "x" }, "Wrote"), { id: "x", role: "assistant", text: "Done." }] as unknown as Turn[];
  const done = lastDone(checks, null)!;
  assert.deepEqual(done.made, changedFiles(checks, null).map((f) => f.path)); assert.deepEqual(done.made, ["report.md"]); assert.equal(done.named.length, 8, "a step names eight at most");
});

test("a page that is still being written never shows a mark that has only half arrived", () => {
  const page = "# The plan\n\n**Corporate Select pays the most, but it** locks the money *for years*. See [the offer](https://example.com/a?b=1) and `price_all.py`.\n\n- first __this__\n- then ~~that~~ snake_case_word\n\n1. one\n2. two **bold `code` end**\n\n| Offer | Cost |\n|---|---:|\n| **Select** | 4.2 % |\n| `Basic` | [3 %](https://example.com) |\n\n## Next\n\n> Said *so*.\n\n```py\nx = a * b ** 2\n```\n\nThe end.\n";
  const read = (text: string) => renderToStaticMarkup(createElement(Markdown, { text, onLink: () => {} })).replace(/<pre[\s\S]*?<\/pre>/g, "").replace(/<[^>]+>/g, "\u0001");
  for (let n = 1; n <= page.length; n++) { const seen = read(tableNow(readableNow(page.slice(0, n)))), raw = /\*|`|~~|__|\]\(|\[|\||(^|\u0001)\s*(#+|>|-+)\s*(\u0001|$)/.exec(seen) ?? /<p>\s*\d+[.)]?\s*<\/p>/.exec(renderToStaticMarkup(createElement(Markdown, { text: tableNow(readableNow(page.slice(0, n))), onLink: () => {} }))); assert.equal(raw && raw[0], null, `after ${n} letters, "${page.slice(Math.max(0, n - 30), n)}": ${seen.slice(-120)}`); }
  assert.equal(readableNow(page), page);
});

test("the chat list shows itself once, and a press or key ends it: it is never opened again over the person", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const run = (during: (target: EventTarget, list: { open: boolean }) => void, narrow = false) => {
    const target = new EventTarget(), list = { open: false };
    showOnce({ target, seen: () => false, mark: () => undefined, narrow: () => narrow, covered: () => false, isOpen: () => list.open, held: () => false, toggle: () => { list.open = !list.open; } });
    mock.timers.tick(2400);
    during(target, list);
    mock.timers.tick(5000);
    return list.open;
  };
  assert.equal(run(() => undefined), false, "shown and shut again");
  assert.equal(run((target, list) => { mock.timers.tick(1000); target.dispatchEvent(new Event("pointerdown")); list.open = false; }), false, "a click shut it: it stays shut");
  const press = (name: string, meta = false) => (target: EventTarget) => { target.dispatchEvent(Object.assign(new Event("keydown"), { key: name, metaKey: meta })); };
  assert.equal(run(press(",", true)), false, "a key during the showing: the list it opened is shut, not left over what the key opens");
  assert.equal(run((target) => { press("Meta", true)(target); press("b", true)(target); }), true, "Cmd then B: the list's own key shuts it, nothing is toggled twice");
  assert.equal(run(() => undefined, true), false, "a narrow window has no showing");
  mock.timers.reset();
});
