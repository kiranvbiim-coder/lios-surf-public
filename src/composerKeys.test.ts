import assert from "node:assert/strict";
import test from "node:test";
import { composerKeyAction, newestQueued, previousModel, type KeyLike, goesOnAlone, chosenModel } from "./composerKeys";

const key = (k: string, mods: Partial<KeyLike> = {}): KeyLike => ({ key: k, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });
const idle = { busy: false, hasText: true, queued: false, hasSelection: false };
const busy = { ...idle, busy: true };

test("Enter sends when idle and steers the running turn when busy, like the terminal; Shift+Enter is a new line; an empty box does nothing", () => {
  assert.equal(composerKeyAction(key("Enter"), idle), "send");
  assert.equal(composerKeyAction(key("Enter"), busy), "steer");
  assert.equal(composerKeyAction(key("Enter", { shiftKey: true }), busy), null);
  assert.equal(composerKeyAction(key("Enter"), { ...busy, hasText: false }), null);
  assert.equal(composerKeyAction(key("Enter", { isComposing: true }), idle), null, "a composing input method owns Enter");
});

test("Enter in an empty box ends the turn and sends what is waiting, and only then", () => {
  const empty = { ...busy, hasText: false, queued: true };
  assert.equal(composerKeyAction(key("Enter"), empty), "deliver");
  for (const s of [{ ...empty, queued: false }, { ...empty, busy: false }, { ...empty, pictures: true }]) assert.equal(composerKeyAction(key("Enter"), s), null);
  assert.equal(composerKeyAction(key("Enter", { shiftKey: true }), empty), null);
});

test(". alone means go on, as the settings say; c is an answer and is sent; never with a picture or more words", () => {
  assert.deepEqual([".", " c ", "c.", "go", "C"].map((t) => goesOnAlone(t, 0, undefined)), [true, false, false, false, false]);
  assert.equal(goesOnAlone("c", 0, [".", "c"]), false, "also when the engine names it");
  assert.equal(goesOnAlone(".", 1, undefined), false);
  assert.deepEqual([goesOnAlone(".", 0, []), goesOnAlone("weiter", 0, ["weiter"])], [false, true]);
});

test("Ctrl+Enter, Cmd+Enter and Ctrl+Q queue a follow-up while busy and send when idle", () => {
  for (const e of [key("Enter", { ctrlKey: true }), key("Enter", { metaKey: true }), key("q", { ctrlKey: true })]) {
    assert.equal(composerKeyAction(e, busy), "followUp");
    assert.equal(composerKeyAction(e, idle), "send");
  }
});

test("Alt+Up and Shift+Up take the newest queued message back, only when something is queued", () => {
  assert.equal(composerKeyAction(key("ArrowUp", { altKey: true }), { ...idle, queued: true }), "dequeue");
  assert.equal(composerKeyAction(key("ArrowUp", { shiftKey: true }), { ...busy, queued: true }), "dequeue");
  assert.equal(composerKeyAction(key("ArrowUp", { altKey: true }), idle), null);
  assert.equal(composerKeyAction(key("ArrowUp", { shiftKey: true }), idle), null, "selecting text upward keeps working");
});

test("Ctrl+C clears typed text, stops a running turn when the box is empty, and leaves a text selection to copy", () => {
  assert.equal(composerKeyAction(key("c", { ctrlKey: true }), idle), "clear");
  assert.equal(composerKeyAction(key("c", { ctrlKey: true }), { ...busy, hasText: false }), "stop");
  assert.equal(composerKeyAction(key("c", { ctrlKey: true }), { ...idle, hasSelection: true }), null);
  assert.equal(composerKeyAction(key("c", { ctrlKey: true }), { ...idle, hasText: false }), null);
});

test("F5 and Alt+R retry the last message; while the AI works only F5 does, because a retry stops the work", () => {
  assert.equal(composerKeyAction(key("F5"), idle), "retry");
  assert.equal(composerKeyAction(key("F5"), busy), "retry");
  assert.equal(composerKeyAction(key("r", { altKey: true }), idle), "retry");
  assert.equal(composerKeyAction(key("r", { altKey: true }), busy), null);
});

test("the newest queued message is the last follow-up, else the last steering message", () => {
  assert.deepEqual(newestQueued({ steering: ["a", "b"], followUp: ["c", "d"] }), { message: "d", queue: "followUp" });
  assert.deepEqual(newestQueued({ steering: ["a", "b"], followUp: [] }), { message: "b", queue: "steering" });
  assert.equal(newestQueued({ steering: [], followUp: [] }), null);
  assert.equal(newestQueued(undefined), null);
});

test("Alt+M opens the models, Ctrl+Shift+P goes one model back, Alt+Page and Ctrl+Home/End move the chat; a Mac types a sign for Alt and a letter", () => {
  const empty = { ...idle, hasText: false };
  assert.equal(composerKeyAction(key("m", { altKey: true }), idle), "models");
  assert.deepEqual(["µ", "®"].map((k) => composerKeyAction(key(k, { altKey: true }), empty)), ["models", "retry"]);
  assert.deepEqual(["µ", "®"].map((k) => composerKeyAction(key(k, { altKey: true }), idle)), [null, null], "with words in the box the sign is written");
  assert.equal(composerKeyAction(key("®", { altKey: true }), { ...busy, hasText: false }), null, "writing ® never stops the AI");
  assert.equal(composerKeyAction({ ...key("π", { altKey: true }), code: "KeyR" } as KeyLike, empty), null, "where R lies on another keyboard is another letter");
  assert.equal(composerKeyAction(key("P", { ctrlKey: true, shiftKey: true }), idle), "previousModel");
  assert.equal(composerKeyAction(key("p", { ctrlKey: true }), idle), null, "the next model is the box's own");
  assert.deepEqual(["PageUp", "PageDown"].map((k) => composerKeyAction(key(k, { altKey: true }), idle)), ["pageUp", "pageDown"]);
  assert.deepEqual(["Home", "End"].map((k) => composerKeyAction(key(k, { ctrlKey: true }), empty)), ["top", "end"]);
  assert.equal(composerKeyAction(key("Home", { ctrlKey: true }), idle), null, "with words in the box it goes to their start");
});

test("one model back from the first is the last; without a known one nothing is chosen", () => {
  const list = [{ provider: "a", id: "1" }, { provider: "a", id: "2" }, { provider: "b", id: "1" }];
  assert.deepEqual(previousModel(list, { provider: "a", id: "2" }), list[0]);
  assert.deepEqual(previousModel(list, { provider: "a", id: "1" }), list[2]);
  assert.equal(previousModel(list, { provider: "x", id: "9" }), null);
  assert.equal(previousModel(list, null), null);
  assert.equal(previousModel([list[0]], list[0]), null, "the only one");
});

test("the quick change of the model goes only through the chosen ones, both ways, and not at all with fewer than two", () => {
  const rows = [{ provider: "p", id: "small", role: "smol" }, { provider: "p", id: "main", role: "default", current: true }, { provider: "q", id: "big", role: "slow" }, { provider: "p", id: "main", role: "plan" }];
  assert.deepEqual([chosenModel(rows, 1)!.id, chosenModel(rows, -1)!.id], ["big", "small"], "one model with two jobs stands there once");
  assert.equal(chosenModel(rows.map((r) => ({ ...r, current: r.id === "big" })), 1)!.id, "small", "round and round");
  assert.equal(chosenModel(rows.map((r) => ({ ...r, current: false })), 1)!.id, "small", "a model without a job is in use");
  for (const few of [undefined, [], rows.slice(0, 1), [rows[1], rows[3]]]) assert.equal(chosenModel(few, 1), null);
});
