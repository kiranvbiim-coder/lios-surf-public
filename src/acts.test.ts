import assert from "node:assert/strict";
import { test } from "node:test";
import { Acts, afterMove, movesChat } from "./acts";

const at = (scrollTop: number, scrollHeight = 6000) => ({ scrollHeight, scrollTop, clientHeight: 700 });
const follows = { stick: true, away: false, top: 5300, height: 6000 }, left = { stick: false, away: true, top: 2000, height: 6000 };

test("without an act of the person no scrolling changes whether the chat is followed", () => {
  for (const [top, height] of [[1400, 6000], [5301, 6700], [0, 6000], [2180, 6481]]) assert.deepEqual(afterMove(at(top, height), false, follows), { stick: true, away: false }, `${top} of ${height}: WebKit's own`);
  assert.deepEqual(afterMove(at(5300), false, left), { stick: false, away: true }, "and nobody who reads further up is caught because the box passed its end");
  assert.deepEqual(afterMove({ scrollHeight: 500, scrollTop: 0, clientHeight: 700 }, false, left), { stick: true, away: false }, "all words have room: that is the newest line");
});
test("with an act the person leaves, and is back at the bottom", () => {
  assert.deepEqual(afterMove(at(5000), true, follows), { stick: false, away: true });
  assert.deepEqual(afterMove(at(5290), true, { ...left, top: 5000 }), { stick: true, away: false });
  assert.deepEqual(afterMove(at(5300, 6200), true, follows), { stick: true, away: false }, "more came in below while the wheel turned downwards");
});
test("an act: a turn of the wheel for a moment, a slide as long as it sends, a press as long as it lasts", () => {
  const a = new Acts(); assert.equal(a.on(0), false);
  a.begin(1000, 250); assert.equal(a.on(1200), true); assert.equal(a.on(1251), false);
  for (let t = 2000; t < 3500; t += 16) { a.begin(t, 250); assert.equal(a.on(t + 200), true); } assert.equal(a.on(3800), false);
  a.begin(5000, 700); a.begin(5010, 250); assert.equal(a.on(5600), true, "a short one does not end a longer one");
  a.hold(); assert.equal(a.on(99_000), true); a.release(99_000, 250); assert.equal(a.on(99_200), true); assert.equal(a.on(99_300), false);
  a.release(100_000, 250); assert.equal(a.on(100_100), false, "a mouse that moves without a press is no act");
});
test("a key is an act when it can move the chat: in it, or with the keyboard nowhere; Tab and the page keys from anywhere", () => {
  const inside = { nodeName: "DIV", closest: () => null }, field = { nodeName: "TEXTAREA", closest: () => ({}) }, border = { nodeName: "DIV", closest: () => null };
  const box = { contains: (n: unknown) => n === inside || n === field };
  const moves = (key: string, target: unknown) => movesChat({ key, target }, box);
  assert.deepEqual([moves("Home", border), moves("ArrowUp", border), moves(" ", border)], [false, false, false], "the border takes these");
  assert.deepEqual([moves("Home", inside), moves("ArrowUp", { nodeName: "BODY" }), moves("End", field)], [true, true, false]);
  assert.deepEqual([moves("Tab", border), moves("PageUp", border), moves("a", inside)], [true, true, false]);
});

test("Ctrl+Home and Ctrl+End in the empty message box move the chat; with words in it they move in the words", () => {
  const box = { contains: () => false }, of = (key: string, value: string, ctrlKey = true) => movesChat({ key, ctrlKey, target: { nodeName: "TEXTAREA", value, closest: (s: string) => (s === ".composer" ? {} : null) } }, box);
  assert.deepEqual([of("Home", ""), of("End", ""), of("Home", "words"), of("Home", "", false)], [true, true, false, false]);
  assert.equal(movesChat({ key: "Home", ctrlKey: true, target: { nodeName: "INPUT", value: "", closest: () => null } }, box), false, "an empty field that is not the message box");
});
