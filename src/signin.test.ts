import { test } from "node:test";
import assert from "node:assert/strict";
import { IDLE, keyBoxType, cardAction, connectedLine, modelLine, pasteLinkVisible, pasteVisible, reduceSignIn, switchedLine, visibleCards, waitingLine, type SignInView } from "./signinLogic";
import { whyNotPlain } from "./uxText.test";

const waiting = (o: Partial<Extract<SignInView, { phase: "waiting" }>> = {}) => ({ phase: "waiting" as const, providerName: "ChatGPT", instructions: null, pasteReady: true, showPaste: false, device: false, keyTitle: null, ...o });

test("with a listener the paste box stays behind a small link; with none it is shown at once; a device sign-in never has one", () => {
  assert.equal(pasteVisible(waiting(), false), false);
  assert.equal(pasteLinkVisible(waiting(), false), true);
  assert.equal(pasteVisible(waiting(), true), true, "after the link is clicked");
  assert.equal(pasteLinkVisible(waiting(), true), false);
  assert.equal(pasteVisible(waiting({ showPaste: true }), false), true);
  assert.equal(pasteVisible(waiting({ device: true, showPaste: true }), true), false);
  assert.equal(pasteLinkVisible(waiting({ pasteReady: false }), false), false, "nothing to paste into yet");
});

test("the waiting words promise the window updates by itself, and never ask for a paste on the normal path", () => {
  assert.match(waitingLine(waiting()), /This window will update by itself/);
  assert.doesNotMatch(waitingLine(waiting()), /paste/i);
  assert.match(waitingLine(waiting({ device: true, instructions: "Type ABCD-1234 on the page." })), /ABCD-1234/);
});

test("connecting shows who is connected and which model is in use; the events reduce in order", () => {
  let v = reduceSignIn(IDLE, { state: "waiting", providerName: "ChatGPT", instructions: null, pasteReady: false, showPaste: false, device: false, keyTitle: null });
  assert.equal(v.phase, "waiting");
  v = reduceSignIn(v, { state: "connected", provider: "openai-codex", providerName: "ChatGPT", account: "a@b.test", model: { provider: "openai-codex", id: "gpt-6.3-astra", name: "GPT-6.3 Astra" }, path: "loopback", seconds: 3.2, standing: "first" });
  assert.ok(v.phase === "connected");
  assert.equal(connectedLine(v), "Connected as a@b.test");
  assert.equal(modelLine(v), "Using GPT-6.3 Astra");
  const noName = reduceSignIn(v, { state: "connected", provider: "x", providerName: "Claude", account: null, model: null, path: "paste", seconds: 1, standing: "first" });
  assert.ok(noName.phase === "connected");
  assert.equal(connectedLine(noName), "Connected to Claude");
  assert.equal(modelLine(noName), null);
  const none = reduceSignIn(v, { state: "noModel", providerName: "ChatGPT", account: "a@b.test", message: "Signed in. This account has no model we can use yet." });
  assert.deepEqual(none, { phase: "noModel", message: "Signed in. This account has no model we can use yet." }, "never shown as connected");
  assert.deepEqual(reduceSignIn(v, { state: "cancelled" }), { phase: "cancelled" });
  assert.deepEqual(reduceSignIn(v, { state: "failed", message: "x" }), { phase: "failed", message: "x" });
});

test("cards: three popular ones first, the rest folded away, developer-only ones only for developers", () => {
  const cards = [{ id: "a", group: "popular" }, { id: "b", group: "more" }, { id: "c", group: "developer" }];
  assert.deepEqual(visibleCards(cards, false), { popular: [cards[0]], more: [cards[1]], key: [] });
  assert.deepEqual(visibleCards(cards, true).more.map((c) => c.id), ["b", "c"]);
  const withKeys = [...cards, { id: "k", group: "key" }];
  assert.deepEqual(visibleCards(withKeys, false).key.map((c) => c.id), ["k"], "providers that sign in with a key are for everyone, not only developers");
  assert.deepEqual(cardAction(true, false), { button: "Disconnect", disabled: false });
  assert.deepEqual(cardAction(false, true), { button: "Sign in", disabled: true });
});

test("every sentence the sign-in shows is plain: no path, tool name, engine word or exception", () => {
  const lines = [waitingLine(waiting()), waitingLine(waiting({ device: true })), waitingLine(waiting({ showPaste: true })), connectedLine({ phase: "connected", providerName: "ChatGPT", account: "a@b.test", modelName: null }), switchedLine("GPT-6.2 Sol")];
  for (const l of lines) assert.equal(whyNotPlain(l), null, l);
});

test("a provider that wants a key gets a secret box at once and words about the key, never about a browser", () => {
  const v = waiting({ keyTitle: "Paste your Gemini API key", showPaste: true });
  assert.equal(pasteVisible(v, false), true);
  assert.equal(pasteLinkVisible(v, false), false);
  assert.equal(whyNotPlain(waitingLine(v)), null);
  assert.match(waitingLine(v), /key/i);
  assert.doesNotMatch(waitingLine(v), /browser/i);
  assert.equal(keyBoxType(v), "password");
  assert.equal(keyBoxType(waiting()), "text");
  const e = reduceSignIn(IDLE, { state: "waiting", providerName: "Gemini API key", instructions: null, pasteReady: true, showPaste: true, device: false, keyTitle: "Paste your Gemini API key" });
  assert.equal(e.phase === "waiting" && e.keyTitle, "Paste your Gemini API key");
});

test("the page after a sign-in is ours also when the engine answers later, and what is no page goes on as it came", async () => {
  const serve = (options: { reusePort?: boolean; fetch: (r: unknown) => unknown }) => options;
  Object.assign(globalThis, { Bun: { serve } });
  // @ts-expect-error a plain script of the engine without types
  await import("../crates/lios-engine/src/signin-page.js");
  const listen = (globalThis as unknown as { Bun: { serve: typeof serve } }).Bun.serve, page = () => new Response("<p>omp</p>", { status: 200, headers: { "content-type": "text/html" } }), at = { url: "http://localhost:1455/callback?code=1" };
  for (const answer of [page, async () => page()]) {
    const said = await (listen({ reusePort: false, fetch: answer }).fetch(at) as Response | Promise<Response>), text = await said.text();
    assert.ok(text.includes("You are signed in.") && !/omp/i.test(text) && said.status === 200);
  }
  assert.equal(await listen({ reusePort: false, fetch: async () => undefined }).fetch(at), undefined);
  assert.equal(await listen({ reusePort: false, fetch: () => "odd" }).fetch(at), "odd");
  assert.equal(await (await (listen({ reusePort: true, fetch: page }).fetch(at) as Response)).text(), "<p>omp</p>", "another listener is left alone");
  delete (globalThis as { Bun?: unknown }).Bun;
});
