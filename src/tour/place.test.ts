import { test } from "node:test";
import assert from "node:assert/strict";
import { corner } from "./place";

test("the card keeps off the thing it speaks of and off the ideas", () => {
  const room = { width: 1360, height: 850 }, card = { width: 360, height: 300 };
  const menu = { left: 1250, top: 20, width: 92, height: 40 }, ideas = { left: 876, top: 694, width: 438, height: 138 }, box = { left: 68, top: 668, width: 694, height: 126 };
  assert.deepEqual(corner(card, room, box, [ideas]), { left: 980, top: 76 });
  const under = { left: 1000, top: 100, width: 300, height: 200 };
  assert.deepEqual(corner(card, room, under, [ideas]), { left: 20, top: 76 });
  assert.equal(corner(card, room, menu, [ideas, box]).top, 76);
});
