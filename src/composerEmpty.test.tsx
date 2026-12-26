import { test } from "node:test";
import assert from "node:assert/strict";
import { alreadyNew, modelChip, modelNow, plainModel, needsEngineForAccount, placeholder, queuedChip, shouldOpenChat, withBegun, withIdea } from "./composerLogic";
import { emptyView, greeting } from "./EmptyState";

test("the placeholder is 'Type a message…' in every calm state, including no chat open", () => {
  for (const [ready, busy] of [[true, false], [false, true], [false, false]] as const) assert.equal(placeholder(false, ready, busy), "Type a message…");
  assert.ok(![placeholder(true, true, false), placeholder(true, false, true), placeholder(true, false, false)].some((p) => /Open a conversation/.test(p)));
});

test("a Queued chip appears only while a message waits", () => {
  assert.equal(queuedChip({ steering: [], followUp: [] }), null);
  assert.equal(queuedChip({ steering: [], followUp: ["a"] }), "Queued");
  assert.equal(queuedChip({ steering: ["x"], followUp: ["a"] }), "Queued · 2");
});

test("the model chip is the real name, falls back to the id, or asks to choose; never invented", () => {
  assert.equal(modelChip({ id: "m1", name: "Claude" }), "Claude");
  assert.equal(modelChip({ id: "m1" }), "M1");
  assert.equal(modelChip({ id: "claude-haiku-4-5-20251001", name: "claude-haiku-4-5-20251001" }), "Claude Haiku 4.5");
  assert.deepEqual(["haiku", "gpt-5.2-codex", "maker/llama-4-scout:free", "o3-mini", "gemini-3.1-pro-latest", "claude-opus-5-6"].map(plainModel), ["Haiku", "GPT-5.2 Codex", "Llama 4 Scout", "o3 Mini", "Gemini 3.1 Pro", "Claude Opus 5.6"]);
  assert.equal(modelChip(null), "Choose a model");
  assert.equal(modelChip(undefined), "Choose a model");
  assert.equal(modelChip({ provider: "lios-signin", id: "choose-a-model", name: "No model chosen yet" }), "Choose a model", "the stand-in is never shown as a model");
  assert.deepEqual(modelNow(null, true), { label: "Model", choose: false }, "not known yet is not the same as none chosen");
  assert.deepEqual(modelNow(null, false), { label: "Choose a model", choose: true });
});

test("typing with no chat open opens one exactly once, never while ready, busy or starting", () => {
  const base = { ready: false, busy: false, starting: false, canOpen: true, typed: "h" };
  assert.equal(shouldOpenChat(base), true);
  assert.equal(shouldOpenChat({ ...base, typed: "" }), false);
  assert.equal(shouldOpenChat({ ...base, starting: true }), false);
  assert.equal(shouldOpenChat({ ...base, ready: true }), false);
  assert.equal(shouldOpenChat({ ...base, busy: true }), false);
  assert.equal(shouldOpenChat({ ...base, canOpen: false }), false);
});

test("empty state: no Suite installed offers only 'Add a Suite'; cards come from installed, switched-on Suites' examples", () => {
  assert.deepEqual(emptyView([], true), { cards: [], addSuite: true });
  assert.deepEqual(emptyView([], false), { cards: [], addSuite: false });
  const notes = { id: "notes", name: "Notes", examples: ["Add a note: buy milk"] };
  const off = { id: "fin", name: "Finance", enabled: false, examples: ["Price a bond"] };
  const v = emptyView([notes, off], true);
  assert.deepEqual(v.cards, [{ suite: "Notes", text: "Add a note: buy milk" }]);
  assert.equal(v.addSuite, false);
  assert.deepEqual(emptyView([off], true), { cards: [], addSuite: true });
});

test("choosing a model with no chat open starts the engine so the sign-in buttons exist (a real person saw 'Open a project first' and no Sign in)", () => {
  assert.equal(needsEngineForAccount(true, false, "idle"), true);
  assert.equal(needsEngineForAccount(true, false, "failed"), true);
  assert.equal(needsEngineForAccount(true, false, "starting"), false); // already on its way
  assert.equal(needsEngineForAccount(true, true, "ready"), false);
  assert.equal(needsEngineForAccount(false, false, "idle"), false); // the window is not open
});

test("New chat on a new chat with nothing said starts nothing; one with a message or a command in it does", () => {
  assert.equal(alreadyNew("ready", []), true);
  assert.equal(alreadyNew("ready", [{ role: "shell" }]), false);
  for (const phase of ["idle", "failed", "busy", "starting"]) assert.equal(alreadyNew(phase, []), false, phase);
});

test("the greeting keeps its full stop at every hour", () => {
  for (let hour = 0; hour < 24; hour++) assert.match(greeting(hour), /^Good (morning|afternoon|evening)\.$/);
});

test("words from a button come under what was begun, once, and never in its place", () => {
  assert.equal(withBegun("", "Try this"), "Try this");
  assert.equal(withBegun("  \n", "Try this"), "Try this");
  assert.equal(withBegun("Half a thought", "Try this"), "Half a thought\n\nTry this");
  assert.equal(withBegun("Half a thought\n\nTry this", "Try this"), "Half a thought\n\nTry this");
  assert.equal(withBegun("Try", "Try this"), "Try this");
});

test("an idea takes the place of an untouched idea; the person's own words stay and it goes on a new line below them", () => {
  const ideas = new Set(["Write a short letter and save it here", "Plan my week as a table"]);
  assert.equal(withIdea("", "Plan my week as a table", ideas), "Plan my week as a table");
  assert.equal(withIdea("Write a short letter and save it here", "Plan my week as a table", ideas), "Plan my week as a table");
  // Given back after a refusal it ends in a new line and is still untouched.
  assert.equal(withIdea("Write a short letter and save it here\n", "Plan my week as a table", ideas), "Plan my week as a table");
  assert.equal(withIdea("Write a short letter and save it here to Ravi", "Plan my week as a table", ideas), "Write a short letter and save it here to Ravi\n\nPlan my week as a table");
});
