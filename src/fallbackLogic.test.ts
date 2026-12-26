import { test } from "node:test";
import assert from "node:assert/strict";
import { addable, chainOf, entryName, keyName, listFor, modelLineWords, moved, parts, rolesToSave, setName, setsOf, withChain } from "./fallbackLogic";

const models = [{ provider: "anthropic", id: "opus", name: "Opus", reasoning: true }, { provider: "openai", id: "gpt", name: "GPT", reasoning: true }, { provider: "azure", id: "gpt", name: "GPT", reasoning: true }];

test("changing one list keeps every other one, also those this page does not know", () => {
  const chains = { "google/*": ["google-vertex/*"], default: ["openai/gpt:high"], "a/b": ["c/d"] };
  assert.deepEqual(withChain(chains, "smol", ["azure/gpt"]), { ...chains, smol: ["azure/gpt"] });
  assert.deepEqual(withChain(chains, "default", []), { "google/*": ["google-vertex/*"], "a/b": ["c/d"] });
  assert.equal(withChain({ default: ["x/y"] }, "default", []), null, "the last list gone: the setting is as new");
  assert.deepEqual(chainOf({ default: "broken" }, "default"), []);
});

test("the order changes one step at a time and never past an end", () => {
  assert.deepEqual(moved(["a", "b", "c"], 2, 1), ["a", "c", "b"]);
  assert.deepEqual(moved(["a", "b"], 0, -1), ["a", "b"]);
  assert.deepEqual(moved(["a", "b"], 1, 2), ["a", "b"]);
});

test("an entry keeps its thinking level and its name says it", () => {
  assert.deepEqual(parts("openai/gpt:high"), { model: "openai/gpt", level: "high" });
  assert.deepEqual(parts("ollama/llama3:70b"), { model: "ollama/llama3:70b", level: null }, "a colon in a model's own name");
  assert.deepEqual(entryName("anthropic/opus:low", models), { name: "Opus, thinking: low", known: true });
  assert.equal(entryName("azure/gpt", models).name, "GPT through Azure", "two with one name are told apart");
  assert.deepEqual(entryName("gone/model", models), { name: "model through Gone", known: false });
  assert.deepEqual(entryName("google-vertex/*", models), { name: "The same model at Google Vertex", known: true });
});

test("neither the first model nor one that is in the list can be added again", () => {
  assert.deepEqual(addable(models, ["openai/gpt:high"], "anthropic/opus").map((m) => m.provider), ["azure"]);
});

test("a set carries the main model of the chat and only roles that have a model", () => {
  assert.deepEqual(rolesToSave({ default: "old/one", smol: "openai/gpt", plan: "", odd: 3 }, "anthropic/opus"), { default: "anthropic/opus", smol: "openai/gpt" });
  assert.deepEqual(setsOf({ Finance: { modelRoles: { default: "a/b", bad: 1 }, defaultThinkingLevel: "high" }, Broken: 5 }), [{ name: "Finance", roles: { default: "a/b" } }, { name: "Broken", roles: {} }]);
  assert.deepEqual(setsOf(undefined), []);
});

test("a set's name is one the engine takes", () => {
  assert.deepEqual(setName("  Deep work "), { name: "Deep-work" });
  assert.ok("problem" in setName(""));
  assert.ok("problem" in setName("2nd"));
  assert.ok("problem" in setName("a/b"));
});

test("a list for every model of a provider is shown as that, is the one used for its models, and is kept as it is written", () => {
  const chains = { "anthropic/*": ["openai/gpt:high"], default: ["azure/gpt"] };
  assert.equal(keyName("anthropic/*", models), "All Claude models");
  assert.equal(keyName("openrouter/google/*", models), "All OpenRouter models of Google");
  assert.equal(keyName("smol", models), "Fast");
  assert.equal(keyName("anthropic/opus", models), "Opus");
  assert.equal(listFor(chains, "anthropic/opus"), "anthropic/*");
  assert.equal(listFor({ ...chains, "anthropic/opus:high": ["x/y"] }, "anthropic/opus"), "anthropic/opus:high");
  assert.equal(listFor(chains, "openai/gpt"), "default");
  assert.equal(listFor(chains, null), "default");
  assert.equal(JSON.stringify(withChain(chains, "smol", ["openai/gpt"])), '{"anthropic/*":["openai/gpt:high"],"default":["azure/gpt"],"smol":["openai/gpt"]}');
  assert.equal(JSON.stringify(withChain(chains, "anthropic/*", ["openai/gpt:high", "azure/gpt"])), '{"anthropic/*":["openai/gpt:high","azure/gpt"],"default":["azure/gpt"]}');
});

test("a change of model reads as a sentence about models, never as ids", () => {
  const now = new Date(2026, 11, 22, 18, 0).getTime();
  assert.equal(modelLineWords(`anthropic/opus is at its limit until @${now + 97 * 60_000}. azure/gpt goes on.`, models, now), "Opus is at its limit until 19:37. GPT through Azure goes on.");
  assert.equal(modelLineWords("openrouter/qwen/qwen3-max can't answer now. anthropic/opus goes on.", models, now), "qwen/qwen3-max through OpenRouter can't answer now. Opus goes on.");
  assert.equal(modelLineWords("Compacted 24/12.", models, now).includes("Compacted"), true);
});
