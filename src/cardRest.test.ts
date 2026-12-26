import assert from "node:assert/strict";
import { test } from "node:test";
import { pressOf } from "./answerTrace";
import { CardRest, mayTakeFocus, REST_MS } from "./cardRest";

const mouse = { detail: 1, isTrusted: true }, byKey = { detail: 0, isTrusted: true };

test("a press or a key in a card's first moment does not answer it", () => {
  const card = new CardRest(1000);
  assert.equal(card.click(mouse, 1000 + REST_MS - 1), true, "the click that was aimed at Send");
  assert.equal(card.keyDown({}, 1100), true);
  assert.equal(card.click(byKey, 1100), true);
  assert.equal(card.click(mouse, 1000 + REST_MS), false);
});

test("a key that was already down when the card came never answers it, however long it is held", () => {
  const card = new CardRest(1000);
  assert.equal(card.click(byKey, 5000), true, "Space goes up on the card, but went down before it");
  assert.equal(card.keyDown({ repeat: true }, 5000), true, "Enter held down");
  assert.equal(card.keyDown({ key: " " }, 5200), false);
  assert.equal(card.click(byKey, 5200), false, "pressed on the card itself");
});

// Attack: Enter is held from before the card, and Shift (or any other key) is tapped: the repeats of the held Enter are still the old press.
test("another key does not make a held one count", () => {
  const card = new CardRest(1000);
  const down = (key: string, repeat = false) => card.keyDown({ key, repeat } as KeyboardEvent, 5000);
  assert.equal(down("Enter", true), true);
  assert.equal(down("Shift"), false);
  assert.equal(down("Enter", true), true, "Enter has been down since before the card came");
  assert.equal(card.click(byKey, 5000), true, "a held Space that goes up after Shift was tapped");
});

test("a card does not take the keyboard from somebody who writes", () => {
  assert.equal(mayTakeFocus({ tagName: "TEXTAREA", value: "half a sen" }, false), false);
  assert.equal(mayTakeFocus({ tagName: "TEXTAREA", value: "" }, true), false, "just sent, and the next one begins");
  assert.equal(mayTakeFocus({ tagName: "TEXTAREA", value: "" }, false), true);
  assert.equal(mayTakeFocus({ tagName: "BODY" }, true), true);
});

test("what the host is told of the press", () => {
  const last = { type: "click", trusted: true, detail: 1, x: 1, y: 1, target: "Approve", at: 900 };
  assert.deepEqual(pressOf({ last, now: 1000, shownAt: 100, focused: true }), { trusted: true, shownForMs: 900, agoMs: 100 });
  assert.equal(pressOf({ last: null, now: 1000, shownAt: 100, focused: true }), null);
});
