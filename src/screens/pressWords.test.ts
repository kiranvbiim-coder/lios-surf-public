import assert from "node:assert/strict";
import { test } from "node:test";
import { changes, noteChange, shownChanges } from "./changes";
import { showScreen } from "./contract";
import { pressWords } from "./pressWords";

const run = async () => ({ said: "" });

test("a press whose inputs the engine cut off is still named, and has its Undo", () => {
  const off = showScreen({ id: "sheet:1", title: "Model", read: () => "", actions: [{ name: "set_cells", label: "Change cells", changes: true, undo: true, description: "", inputs: {}, run }] } as never);
  const whole = JSON.stringify({ screen: "sheet:1", action: "set_cells", input: { cells: { action: "send", B2: "x".repeat(200) } } }, null, 2);
  const words = pressWords(`Allow tool: screen_press\nArguments:\n${whole.slice(0, 120)}[…999ch elided…]`);
  assert.deepEqual([words.title, words.grave], ["Change cells in Model", false]);
  // What stands deeper is no screen and no action: nothing is picked out, and the card stays the careful one.
  const deeper = pressWords('Allow tool: screen_press\nArguments:\n{\n  "input": {\n    "screen": "sheet:1",\n    "action": "set_cells"[…9ch elided…]');
  assert.equal(deeper.grave, true);
  off();
});

test("a closed sheet's Undo cards do not stand over another; they come back with their sheet", () => {
  const undo = async () => null;
  noteChange({ run: 1, title: "Model", screen: "sheet:1", said: "a", undo });
  noteChange({ run: 1, title: "How it looks", said: "b", undo });
  assert.deepEqual(shownChanges(changes(), [{ id: "sheet:2" }]).map((c) => c.said), ["b"]);
  assert.deepEqual(shownChanges(changes(), [{ id: "sheet:1" }]).map((c) => c.said), ["a", "b"]);
});
