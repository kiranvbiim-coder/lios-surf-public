import { test } from "node:test";
import assert from "node:assert/strict";
import { mustAsk, RISK_VERSION } from "./signinRisk";

test("a plan sign-in asks once per company and again after new words; a key does not ask", () => {
  const claude = { id: "anthropic", group: "popular", title: "Sign in with Claude" } as const;
  assert.equal(mustAsk(claude, { agreed: {} }), true);
  assert.equal(mustAsk(claude, { agreed: { "openai-codex": { at: 1, words: RISK_VERSION } } }), true);
  assert.equal(mustAsk(claude, { agreed: { anthropic: { at: 1, words: RISK_VERSION } } }), false);
  assert.equal(mustAsk(claude, { agreed: { anthropic: { at: 1, words: RISK_VERSION - 1 } } }), true);
  assert.equal(mustAsk({ id: "openai", group: "key", title: "OpenAI API key" }, { agreed: {} }), false);
  assert.equal(mustAsk({ id: "x", group: "key", title: "Kimi (at your own risk)" }, { agreed: {} }), true);
});
