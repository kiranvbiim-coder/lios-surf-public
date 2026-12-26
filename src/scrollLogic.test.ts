import assert from "node:assert/strict";
import { test } from "node:test";
import { FOLLOWING, afterJump, afterScroll, afterSend, jumpVisible, roundButton, shouldScrollOnNew, NEAR_PX } from "./scrollLogic";

test("following: at the bottom (or within 80px) keeps following; scrolling up stops following and shows 'away'", () => {
  assert.deepEqual(afterScroll(2000, 1400, 600), { stick: true, away: false }, "exactly at the bottom");
  assert.deepEqual(afterScroll(2000, 1321, 600), { stick: true, away: false }, "79px up still follows");
  assert.deepEqual(afterScroll(2000, 1320, 600), { stick: false, away: true }, "80px up has left");
  assert.deepEqual(afterScroll(2000, 0, 600), { stick: false, away: true });
  assert.deepEqual(afterScroll(3000, 1400, 600, { stick: true, top: 1000 }), { stick: true, away: false }, "our own move to the newest line, with more already below it");
  assert.deepEqual(afterScroll(3000, 900, 600, { stick: true, top: 1000 }), { stick: false, away: true }, "the person moved up");
  assert.deepEqual(afterScroll(3000, 1400, 600, { stick: false, top: 1000 }), { stick: false, away: true }, "moving down after leaving is not back yet");
  assert.deepEqual(afterScroll(1800, 900, 600, { stick: true, top: 1400, height: 2000 }), { stick: true, away: false }, "the chat got shorter: nobody moved");
  assert.deepEqual(afterScroll(2000, 900, 600, { stick: true, top: 1400, height: 2000 }), { stick: false, away: true }, "the person moved up");
  assert.equal(NEAR_PX, 80);
});

test("new words move to the newest line only while following: a person who scrolled up is never dragged down", () => {
  assert.equal(shouldScrollOnNew(FOLLOWING), true);
  assert.equal(shouldScrollOnNew(afterScroll(5000, 100, 600)), false);
  // while streaming, content grows: the same scroll position is now further from the bottom, but the choice made on scroll stands.
  const f = afterScroll(2000, 1400, 600);
  assert.equal(shouldScrollOnNew(f), true);
});

test("sending a message or Jump to latest follows again and hides the button", () => {
  assert.deepEqual(afterSend(), { stick: true, away: false });
  assert.deepEqual(afterJump(), { stick: true, away: false });
  assert.equal(jumpVisible(afterJump(), true, 5), false);
});

test("Jump to latest shows only when scrolled away, and only with a chat or work going on", () => {
  const away = { stick: false, away: true };
  assert.equal(jumpVisible(away, false, 3), true);
  assert.equal(jumpVisible(away, true, 0), true);
  assert.equal(jumpVisible(away, false, 0), false);
  assert.equal(jumpVisible(FOLLOWING, true, 9), false);
});

test("the round button is Stop while the AI works and nothing is typed; with text it queues; idle it sends", () => {
  assert.equal(roundButton(true, false), "stop");
  assert.equal(roundButton(true, true), "queue");
  assert.equal(roundButton(false, true), "send");
  assert.equal(roundButton(false, false), "send");
});
