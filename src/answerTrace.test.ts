import assert from "node:assert/strict";
import { test } from "node:test";
import { describeAnswer, targetLabel, noteShown, traceFor } from "./answerTrace";

const note = (o: Partial<Parameters<typeof describeAnswer>[0]["last"] & object> = {}) => ({ type: "click", trusted: true, detail: 1, x: 120.4, y: 300.6, target: "Yes, do it", at: 1000, ...o });

test("a real mouse click says so: trusted, detail 1, where, which button", () => {
  assert.equal(describeAnswer({ last: note(), now: 1004, shownAt: 0, focused: true }), 'via=click trusted=true detail=1 at=120,301 target="Yes, do it" focus=true shown-for=1004ms input-ago=4ms');
});

test("a press by an accessibility tool or a script shows detail 0 or untrusted", () => {
  assert.match(describeAnswer({ last: note({ detail: 0 }), now: 1002, shownAt: 0, focused: false }), /detail=0 .*focus=false/);
  assert.match(describeAnswer({ last: note({ trusted: false }), now: 1002, shownAt: 0, focused: true }), /trusted=false/);
});

test("a key on a button names the key; a key anywhere else never does", () => {
  assert.match(describeAnswer({ last: note({ type: "keydown", key: "Enter" }), now: 1001, shownAt: 0, focused: true }), /via=keydown key="Enter"/);
  assert.match(describeAnswer({ last: note({ type: "keydown", key: "a" }), now: 1001, shownAt: 0, focused: true }), /key=char/);
  assert.ok(!describeAnswer({ last: note({ type: "keydown", key: "Enter", target: "other" }), now: 1001, shownAt: 0, focused: true }).includes("key="));
});

test("an answer with no input event just before it is named as that", () => {
  assert.equal(describeAnswer({ last: null, now: 5000, shownAt: 1000, focused: true }), "via=no-input-event focus=true shown-for=4000ms");
  assert.equal(describeAnswer({ last: note({ at: 100 }), now: 9000, shownAt: null, focused: true }), "via=no-input-event focus=true shown-for=unknown last-input=click:8900ms-ago");
});

test("the target is only button words", () => {
  const button = { textContent: "  No,\n cancel " };
  assert.equal(targetLabel({ closest: () => button }), "No, cancel");
  assert.equal(targetLabel({ closest: () => null }), "other");
  assert.equal(targetLabel(null), "other");
});

test("the time since the card showed comes from when it was first shown", () => {
  noteShown("d1", 1000);
  assert.match(traceFor("d1", 3500, true), /shown-for=2500ms/);
  assert.match(traceFor("never", 3500, true), /shown-for=unknown/);
});
