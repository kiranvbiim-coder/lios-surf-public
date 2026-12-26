import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { KeyStatus } from "./ipc";
import { type KeyApi, KeyRows, badge, missingKeys, removeKey, saveKey, withoutDraft } from "./SuiteSecrets";

const CANARY = "CANARY-7f3a91c2e4b8d605";
const key = (over: Partial<KeyStatus> = {}): KeyStatus => ({ id: "NOTES_API_KEY", label: "Notes service key", help: "Under Developer settings.", required: true, set: false, ...over });
const rows = (keys: KeyStatus[], extra: Partial<Parameters<typeof KeyRows>[0]> = {}) => renderToStaticMarkup(createElement(KeyRows, { keys, drafts: {}, replacing: null, problem: null, busy: false, onType() {}, onSave() {}, onRemove() {}, onReplace() {}, ...extra }));

test("a required key that is not saved says 'Needs a key' and offers a password field and Save", () => {
  const html = rows([key()]);
  assert.match(html, /Keys this Suite needs/);
  assert.match(html, /Needs a key/);
  assert.match(html, /type="password"/);
  assert.match(html, /autoComplete="new-password"|autocomplete="new-password"/i);
  assert.match(html, />Save</);
  assert.match(html, /Under Developer settings\./);
  assert.ok(!/NOTES_API_KEY/.test(html.replace(/data-testid="key-NOTES_API_KEY"/, "")), "the variable's name is not shown to a person");
});

test("a saved key reads Saved, has no field showing anything, and offers Replace and Remove", () => {
  const html = rows([key({ set: true })]);
  assert.match(html, /Saved/);
  assert.match(html, />Remove</);
  assert.match(html, />Replace…</);
  assert.ok(!/type="password"/.test(html), "no field until the person asks to replace it");
  assert.match(html, /cannot show it again/);
});

test("replacing a saved key shows an empty password field with a Cancel", () => {
  const html = rows([key({ set: true })], { replacing: "NOTES_API_KEY" });
  assert.match(html, /type="password"/);
  assert.match(html, />Save the new key</);
  assert.match(html, />Cancel</);
});

test("an optional key that is not saved says Optional, not Needs a key", () => {
  assert.deepEqual(badge(key({ required: false })), { text: "Optional", tone: "off" });
  assert.deepEqual(badge(key()), { text: "Needs a key", tone: "bad" });
  assert.deepEqual(badge(key({ set: true })), { text: "Saved", tone: "ok" });
  assert.deepEqual(missingKeys([key(), key({ id: "B", required: false }), key({ id: "C", set: true })]).map((k) => k.id), ["NOTES_API_KEY"]);
});

test("the typed text is in the field only while typing, and a draft is dropped the moment it is saved", () => {
  const typing = rows([key()], { drafts: { NOTES_API_KEY: CANARY } });
  assert.match(typing, new RegExp(`value="${CANARY}"`), "while typing the field holds it (that is a field, not text on screen)");
  assert.deepEqual(withoutDraft({ NOTES_API_KEY: CANARY, OTHER: "x" }, "NOTES_API_KEY"), { OTHER: "x" });
  const after = rows([key({ set: true })], { drafts: withoutDraft({ NOTES_API_KEY: CANARY }, "NOTES_API_KEY") });
  assert.ok(!after.includes("CANARY"), after);
});

test("saving sends the typed value to the host once and the answer carries no value", async () => {
  const sent: string[][] = [];
  const api: KeyApi = {
    status: async () => [key()],
    set: async (s, k, v) => { sent.push([s, k, v]); return [key({ set: true })]; },
    clear: async () => [key()],
  };
  const r = await saveKey(api, "notes", "NOTES_API_KEY", CANARY);
  assert.deepEqual(sent, [["notes", "NOTES_API_KEY", CANARY]]);
  assert.equal(r.problem, undefined);
  assert.ok(!JSON.stringify(r).includes("CANARY"), "what comes back never holds the value");
  assert.equal(r.keys?.[0].set, true);
});

test("a refusal is shown as one plain sentence, and never repeats the typed text even if the host did", async () => {
  const api: KeyApi = {
    status: async () => [], clear: async () => [],
    set: async (_s, _k, v) => { throw `That looks too short. You typed ${v}`; },
  };
  const r = await saveKey(api, "notes", "NOTES_API_KEY", CANARY);
  assert.match(r.problem ?? "", /^Couldn't save that key\. That looks too short\./);
  assert.ok(!(r.problem ?? "").includes("CANARY"), r.problem);
  const removed = await removeKey({ ...api, clear: async () => { throw "The computer's password store is locked."; } }, "notes", "NOTES_API_KEY");
  assert.equal(removed.problem, "Couldn't remove that key. The computer's password store is locked.");
});

test("a problem is shown in a plain alert line", () => {
  assert.match(rows([key()], { problem: "Couldn't save that key. Try again." }), /role="alert"[^>]*>Couldn(?:'|&#x27;)t save that key\./);
});
