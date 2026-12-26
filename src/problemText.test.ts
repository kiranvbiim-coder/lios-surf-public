import assert from "node:assert/strict";
import test from "node:test";
import { problemText } from "./problemText";

const raw = "The engine answered in a form this app did not expect.\u001ejson: unknown variant `off`, expected one of `minimal`, `low`";

test("a reply the app cannot read shows one plain sentence, never serde words, outside Developer mode", () => {
  const text = problemText(raw, false);
  assert.equal(text, "The engine answered in a form this app did not expect.");
  assert.doesNotMatch(text, /json|variant|expected one of/);
});

test("Developer mode keeps the raw detail after the sentence", () => {
  assert.match(problemText(raw, true), /^The engine answered .* \(json: unknown variant `off`/);
});

test("any other message is shown as it is", () => {
  assert.equal(problemText("engine command failed: set_model failed: no such model", false), "engine command failed: set_model failed: no such model");
});
