import { strict as assert } from "node:assert";
import { test } from "node:test";
import { GROUP, NOTHING, step, textOf, type Look, type State } from "./notices";

type Where = Parameters<typeof step>[2];
const chat = (over: Partial<Look> = {}): Look => ({ sessionId: "a", projectId: "p", name: "Sales sheet", working: false, own: false, looping: false, asks: 0, outcome: "done", tab: false, ...over });
const away: Where = { front: false, shown: "a", surf: false }, here = { front: true, shown: "a", surf: false };
/** Runs the states one after another; what the last step did. */
function run(...steps: [Look[], Where][]) {
  let state: State = NOTHING, last = step(state, [], away);
  const shown: string[] = [];
  for (const [looks, where] of steps) { last = step(state, looks, where); state = last.state; shown.push(...last.show.map((s) => s.text)); }
  return { ...last, shown };
}
const works = chat({ working: true, own: true });

test("finished work the person began is said once, only when the window is not in front", () => {
  assert.deepEqual(run([[works], here], [[chat()], away]).shown, ["Finished: Sales sheet"]);
  assert.deepEqual(run([[works], away], [[chat()], here]).shown, []);
});

test("a chat another woke and a round of a loop are not 'finished'; a failure is still said", () => {
  assert.deepEqual(run([[chat({ working: true })], away], [[chat()], away]).shown, []);
  assert.deepEqual(run([[chat({ working: true, own: true, looping: true })], away], [[chat({ looping: true })], away]).shown, []);
  assert.deepEqual(run([[chat({ working: true })], away], [[chat({ outcome: "failed" })], away]).shown, ["Failed: Sales sheet"]);
  assert.deepEqual(run([[works], away], [[chat({ outcome: "stopped" })], away]).shown, []);
});

test("the person's own begin is remembered although the turn's end forgets it", () => {
  assert.deepEqual(run([[works], away], [[chat({ working: true })], away], [[chat()], away]).shown, ["Finished: Sales sheet"]);
});

test("a question is said, takes itself away when answered or gone, and the work after it can still be 'finished'", () => {
  const asking = chat({ working: true, own: true, asks: 1 });
  assert.deepEqual(run([[works], away], [[asking], away]).shown, ["Needs you: Sales sheet"]);
  assert.deepEqual(run([[works], away], [[asking], away], [[works], away]).clear, ["a"]);
  assert.deepEqual(run([[asking], away], [[], away]).clear, ["a"]);
  assert.deepEqual(run([[works], away], [[asking], away], [[works], away], [[chat()], away]).shown, ["Needs you: Sales sheet", "Finished: Sales sheet"]);
});

test("one per chat until looked at; a question takes the place of 'finished'", () => {
  assert.deepEqual(run([[works], away], [[chat()], away], [[works], away], [[chat()], away]).shown, ["Finished: Sales sheet"]);
  assert.deepEqual(run([[works], away], [[chat()], away], [[chat({ asks: 1 })], away]).shown, ["Finished: Sales sheet", "Needs you: Sales sheet"]);
  const looked = run([[works], away], [[chat()], away], [[chat()], here]);
  assert.deepEqual(looked.clear, ["a"]);
  assert.deepEqual(run([[works], away], [[chat()], away], [[chat()], here], [[works], away], [[chat()], away]).shown, ["Finished: Sales sheet", "Finished: Sales sheet"]);
});

test("Group Surf says one thing, when its last working tab is done", () => {
  const a = chat({ tab: true, working: true, own: true }), b = chat({ sessionId: "b", tab: true, working: true, own: true, name: "Letters" });
  const aDone = { ...a, working: false }, bDone = { ...b, working: false };
  assert.deepEqual(run([[a, b], away], [[aDone, b], away]).shown, []);
  const all = run([[a, b], away], [[aDone, b], away], [[aDone, bDone], away]);
  assert.deepEqual(all.show, [{ key: GROUP, text: "Finished: Group Surf" }]);
  assert.deepEqual(run([[a, b], away], [[{ ...aDone, outcome: "failed" }, b], away], [[aDone, bDone], away]).shown, ["Failed: Sales sheet"]);
  assert.deepEqual(run([[a], away], [[{ ...aDone, asks: 1 }], away]).shown, ["Needs you: Sales sheet"]);
});

test("the text is the kind and the name cut to 40; a chat without a name is not named by its words", () => {
  assert.equal(textOf("done", ""), "Finished: New chat");
  assert.equal(textOf("asks", "x".repeat(60)), `Needs you: ${"x".repeat(39)}…`);
});

test("a loop says nothing round by round, 'finished' once when it ends by itself, nothing when it is stopped", () => {
  const round = chat({ working: true, own: true, looping: true }), later = chat({ working: true, looping: true }), between = chat({ looping: true });
  const five: [Look[], Where][] = [[[round], here], [[between], away], [[later], away], [[between], away], [[later], away]];
  assert.deepEqual(run(...five, [[between], away]).shown, []);
  // The engine says the loop is over before the last round's end, or after it.
  assert.deepEqual(run(...five, [[chat({ working: true })], away], [[chat()], away]).shown, ["Finished: Sales sheet"]);
  assert.deepEqual(run(...five, [[between], away], [[chat()], away], [[chat()], away]).shown, ["Finished: Sales sheet"]);
  assert.deepEqual(run(...five, [[chat({ looping: true, outcome: "stopped" })], away], [[chat({ outcome: "stopped" })], away]).shown, []);
});

test("in Group Surf a tab between two rounds is still at work", () => {
  const other = chat({ sessionId: "b", tab: true, working: true, own: true, name: "Letters" }), loop = chat({ tab: true, working: true, own: true, looping: true });
  const between = { ...loop, working: false }, otherDone = { ...other, working: false };
  assert.deepEqual(run([[loop, other], away], [[between, otherDone], away]).shown, []);
  assert.deepEqual(run([[loop, other], away], [[between, otherDone], away], [[{ ...between, looping: false }, otherDone], away]).shown, ["Finished: Group Surf"]);
});

test("a question that came while another chat was in front is said once when the window is left, unless it was looked at", () => {
  const asking = chat({ asks: 1, working: true }), elsewhere = { front: true, shown: "b", surf: false }, gone = { ...elsewhere, front: false };
  assert.deepEqual(run([[asking], elsewhere], [[asking], gone], [[asking], gone]).shown, ["Needs you: Sales sheet"]);
  assert.deepEqual(run([[asking], elsewhere], [[asking], here], [[asking], away]).shown, []);
  assert.deepEqual(run([[asking], elsewhere], [[chat({ working: true })], elsewhere], [[chat({ working: true })], gone]).shown, []);
});

test("switching notices off takes the shown ones away; without names it says 'a chat'", () => {
  assert.deepEqual(run([[works], away], [[chat()], away], [[chat()], { ...away, on: false }]).clear, ["a"]);
  assert.deepEqual(run([[works], away], [[chat()], { ...away, on: false }]).shown, []);
  assert.deepEqual(run([[works], away], [[chat()], { ...away, named: false }]).shown, ["Finished: a chat"]);
});
