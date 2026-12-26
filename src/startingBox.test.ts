import assert from "node:assert/strict";
import test from "node:test";
import { boxState, placeholder, shouldTakeFocus, startingLine, startingNow } from "./composerLogic";

const calm = { ready: false, busy: false, starting: false, canOpen: false };

test("while the app is getting ready the box is open, says so, and keeps what is typed", () => {
  for (const starting of [true]) {
    const s = boxState({ ...calm, starting });
    assert.equal(s.typable, true);
    assert.match(s.placeholder, /Starting/);
    assert.ok(s.line && /kept/.test(s.line));
  }
});

test("the first moments after launch count as starting: no chat yet, nothing decided, the box is not switched off", () => {
  assert.equal(startingNow("starting", false), true);
  assert.equal(startingNow("idle", true), true, "the launch work (projects, last chat) is still going");
  assert.equal(startingNow("idle", false), false);
  assert.equal(startingNow("ready", true), false, "a ready chat is never 'starting', whatever the launch flag says");
  assert.equal(boxState({ ...calm, starting: startingNow("idle", true) }).typable, true);
});

test("a ready or busy box says nothing about starting; no chat open and nothing to open stays switched off", () => {
  assert.equal(boxState({ ...calm, ready: true }).line, null);
  assert.equal(boxState({ ...calm, ready: true }).placeholder, "Type a message…");
  assert.equal(boxState({ ...calm, busy: true }).typable, true);
  assert.equal(boxState(calm).typable, false);
  assert.equal(boxState({ ...calm, canOpen: true }).typable, true);
});

test("the placeholder and line agree with the box state", () => {
  assert.match(placeholder(false, false, false, true), /Starting/);
  assert.equal(placeholder(false, true, false, false), "Type a message…");
  assert.equal(startingLine(false), null);
});

test("while the chat is being opened the line says what becomes of the words", () => {
  const line = (early: "can" | "waits" | "stays") => boxState({ ...calm, starting: true, early }).line!;
  assert.match(line("can"), /send already/);
  assert.match(line("waits"), /goes by itself/);
  assert.match(line("stays"), /press Send when this line is gone/);
  assert.equal(boxState({ ...calm, ready: true, early: "waits" }).line, null);
});

test("a box that has just become usable takes the keyboard only when nothing else holds it", () => {
  assert.equal(shouldTakeFocus(null), true);
  assert.equal(shouldTakeFocus("BODY"), true);
  assert.equal(shouldTakeFocus("TEXTAREA"), false);
  assert.equal(shouldTakeFocus("INPUT"), false);
  assert.equal(shouldTakeFocus("BUTTON"), true, "a button that was pressed to get here does not need the keys");
});
