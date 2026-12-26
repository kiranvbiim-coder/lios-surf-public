import { test } from "node:test";
import assert from "node:assert/strict";
import { openOnce, type Opening } from "./openingOnce";

const world = () => {
  const opening: Opening = new Map(), done: ((key: number | null) => void)[] = [], seen = { said: 0, taken: [] as number[], front: 1 };
  const ask = (back: boolean) => openOnce(opening, "a", back, {
    start: () => new Promise<number | null>((r) => done.push(r)),
    say: () => seen.said++, front: () => seen.front, take: (key) => { seen.taken.push(key); return true; },
  });
  return { opening, done, seen, ask };
};

test("a chat that is opening beside is opened once, and comes to the front when it was asked for there", async () => {
  const w = world(), column = w.ask(true), again = w.ask(true), list = w.ask(false);
  assert.deepEqual([w.done.length, w.seen.said], [1, 1], "one start, and the person is told");
  w.done[0]!(7);
  assert.deepEqual(await Promise.all([column, again, list]), [7, 7, 7]);
  assert.deepEqual([w.seen.taken, w.opening.size], [[7], 0]);
});

test("another chat that came to the front meanwhile stays, and a start beside that came to nothing is tried for the screen", async () => {
  const w = world(), column = w.ask(true), list = w.ask(false);
  w.seen.front = 2;
  w.done[0]!(7);
  assert.deepEqual([await column, await list, w.seen.taken], [7, null, []]);
  const x = world(), beside = x.ask(true), screen = x.ask(false);
  x.done[0]!(null);
  await beside;
  await new Promise((r) => setTimeout(r));
  assert.equal(x.done.length, 2);
  x.done[1]!(3);
  assert.equal(await screen, 3);
});
