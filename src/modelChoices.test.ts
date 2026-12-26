import { test } from "node:test";
import assert from "node:assert/strict";
import { matching } from "./kit/Select";
import { modelChoices, modelOfKey } from "./modelChoices";

const models = [
  { provider: "anthropic", id: "opus", name: "Opus", reasoning: true }, { provider: "openrouter", id: "a/opus:free", name: "Opus", reasoning: true },
  { provider: "anthropic", id: "sonnet", name: "Sonnet", reasoning: true }, { provider: "anthropic", id: "sonnet-2025", name: "Sonnet", reasoning: true }, { provider: "my-own", id: "x", name: "", reasoning: false },
];

test("models stand under who provides them, each provider once, and two of one name can be told apart", () => {
  const all = modelChoices(models, [{ id: "anthropic", title: "Sign in with Claude" }]);
  assert.deepEqual(all.map((c) => [c.group, c.label, c.detail]), [
    ["Claude", "Opus", undefined], ["Claude", "Sonnet", "sonnet"], ["Claude", "Sonnet", "sonnet-2025"], ["Openrouter", "Opus", undefined], ["My Own", "x", undefined],
  ]);
  assert.deepEqual(matching(all, "openrouter opus").map((c) => c.id), ["openrouter/a/opus:free"]);
  assert.deepEqual(modelOfKey("openrouter/a/opus:free"), ["openrouter", "a/opus:free"]);
});
