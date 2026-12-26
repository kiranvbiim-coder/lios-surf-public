import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AccountsView, type Left } from "./Accounts";
import { matching } from "./kit/Select";
import { Chain, FallbackRules } from "./ModelsPage";
import type { SignedIn } from "./ipc";

(globalThis as unknown as { localStorage: object }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const noop = () => {};
const NOW = Date.now();
const two: SignedIn[] = [{ id: 1, label: "work@example.test", detail: "Acme", active: true, key: false }, { id: 2, label: "home@example.test", detail: "", active: false, key: false }];
const draw = (more: Partial<Parameters<typeof AccountsView>[0]> = {}) => renderToStaticMarkup(createElement(AccountsView, {
  title: "Claude", provider: "anthropic", accounts: two, kept: null, modelProvider: "anthropic", left: { state: "unasked" }, now: NOW, busy: false, hidden: false, spending: null, onKeep: noop, onAskReset: noop, onReset: noop, ...more,
}));
const picked = (html: string) => [...html.matchAll(/<input type="radio"[^>]*?(checked="")?\/>/g)].map((m) => m[1] !== undefined);

test("every account is listed, the one in use is marked, and the chat's own choice is the picked one", () => {
  const html = draw();
  for (const words of ["work@example.test", "home@example.test", "Acme", "Choose by itself"]) assert.ok(html.includes(words), words);
  assert.equal(html.split("in use now").length, 2);
  assert.deepEqual(picked(html), [true, false, false]);
  assert.deepEqual(picked(draw({ kept: 2 })), [false, false, true]);
  assert.deepEqual(picked(draw({ kept: 99 })), [true, false, false], "an account that was signed out is no choice");
});

test("one account, or a model of another provider, offers no choice that could not be kept", () => {
  assert.deepEqual(picked(draw({ accounts: two.slice(0, 1) })), []);
  const other = draw({ modelProvider: "openai-codex" });
  assert.deepEqual(picked(other), []);
  assert.ok(other.includes("Choose a Claude model"));
});

test("a reset has a button only where one is saved, and is never spent without the question", () => {
  const left: Left = { state: "said", at: NOW, usage: [{ provider: "anthropic", account: null, who: "work@example.test", limits: [{ label: "5 hours", leftPercent: 0, resetsAt: null, usedUp: true }], signInAgain: false }], resets: [{ provider: "anthropic", account: 1, who: null, ready: 1, expiresAt: null }] };
  const html = draw({ left });
  assert.equal(html.split("Use a saved reset (1)").length, 2);
  assert.ok(!html.includes("Use the reset<"));
  const asked = draw({ left, spending: 1 });
  assert.ok(asked.includes("Use the reset<") && asked.includes("Keep it<") && asked.includes("the reset is gone"));
});

test("with names hidden no part of a name is drawn", () => {
  const html = draw({ hidden: true });
  assert.ok(html.includes("Account 1") && html.includes("Account 2"));
  assert.ok(!html.includes("example.test") && !html.includes("Acme"));
});

test("the list of models that take over says which it passes over", () => {
  const models = [{ provider: "a", id: "x", name: "Ex", reasoning: false }, { provider: "b", id: "y", name: "Why", reasoning: false }];
  const html = renderToStaticMarkup(createElement(Chain, { first: "a/x", chain: ["b/y", "gone/z"], models, busy: false, onChange: noop }));
  assert.ok(html.includes("passed over") && html.includes('aria-label="Move Why down"') && html.includes("All your models are in the list."));
  assert.match(html, /<button(?=[^>]*aria-label="Move Why up")[^>]*disabled=""/);
});

test("a list is searched by any words of the name or the provider", () => {
  const options = [{ id: "1", label: "Opus 5.6", group: "Claude" }, { id: "2", label: "Gemini 4 Pro", group: "Google" }, { id: "3", label: "Gemini 4 Pro", group: "OpenRouter" }];
  assert.deepEqual(matching(options, "pro router").map((o) => o.id), ["3"]);
  assert.deepEqual(matching(options, " ").length, 3);
  assert.deepEqual(matching(options, "gpt"), []);
});

test("the rules show what applies: untouched, the chat returns to the first model", () => {
  const rules = (settings: object) => renderToStaticMarkup(createElement(FallbackRules, { settings: settings as never, busy: false, save: async () => {} }));
  const returns = (html: string) => /aria-checked="(\w+)" aria-label="Return to the first model"/.exec(html)?.[1];
  assert.equal(returns(rules({})), "true");
  assert.equal(returns(rules({ "retry.fallbackRevertPolicy": "cooldown-expiry" })), "true");
  assert.equal(returns(rules({ "retry.fallbackRevertPolicy": "never" })), "false");
});
