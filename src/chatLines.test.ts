import assert from "node:assert/strict";
import test from "node:test";
import { endedLine, refusalLine, skipsQuestion } from "./chatLines";
import type { UiEvent } from "./ipc";
import { licenceRefusals, ux } from "./uxText";

const decision = (outcome: string, text: string): UiEvent => ({ kind: "decision", suiteId: "", tool: "write", outcome, text });

test("a refused change shows the host's own sentence on the chat line, word for word, with no model involved", () => {
  // The events the engine layer sends when the licence has ended: no assistant text anywhere in them.
  assert.equal(refusalLine(decision("refused", licenceRefusals.product)), licenceRefusals.product);
  assert.equal(refusalLine(decision("refused: the AI is paused", licenceRefusals.productClock)), licenceRefusals.productClock);
});

test("decisions that already have a card or a 'Changed in' line add no second line", () => {
  for (const outcome of ["asked the person", "changed"]) {
    assert.equal(refusalLine(decision(outcome, "Anything")), null, outcome);
  }
  assert.equal(refusalLine(decision("refused", "  ")), null, "an empty sentence is not a line");
  assert.equal(refusalLine({ kind: "notice", message: "x" }), null);
});

test("skipping a question form ends the turn with 'You skipped this question.'; stopping anything else says 'Stopped.'", () => {
  const form = { id: "q1", dialog: { type: "form" } };
  const approval = { id: "a1", dialog: { type: "approval" } };
  const skipped = skipsQuestion({ type: "cancel" }, [form, approval], "q1");
  assert.equal(skipped, true);
  assert.equal(endedLine("aborted", null, skipped), "You skipped this question.");
  assert.equal(endedLine("aborted", null, skipped), ux.skippedQuestion);
  // Cancelling something that is not a question form, answering a form, or cancelling an unknown dialog is not a skip.
  assert.equal(skipsQuestion({ type: "cancel" }, [form, approval], "a1"), false);
  assert.equal(skipsQuestion({ type: "data", data: {} }, [form], "q1"), false);
  assert.equal(skipsQuestion({ type: "cancel" }, [form], "gone"), false);
  assert.equal(endedLine("aborted", null, false), "Stopped.");
  assert.equal(endedLine("completed", null, false), null);
  assert.equal(endedLine("error", "429 You exceeded your current quota", false), "429 You exceeded your current quota", "the engine's words, verbatim");
  assert.equal(endedLine("error", null, false), "The turn ended (error).");
});
