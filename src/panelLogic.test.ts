import { test } from "node:test";
import assert from "node:assert/strict";
import { activeTab, failureFor, PANEL_FAILED, parseFromPage, replyFor, tabsFor, themeFrom, TOKEN_NAMES } from "./panelLogic";
import type { PanelInfo } from "./ipc";

const panel = (suiteId: string, suite: string, title: string, screenId = "notes"): PanelInfo => ({ suiteId, suite, screenId, title, url: `suite://${suiteId}/panel/index.html` });

test("a page may send a greeting, ask for the look, or ask for one of its actions, and nothing else", () => {
  assert.deepEqual(parseFromPage({ lios: 1, type: "hello" }), { type: "hello" });
  assert.deepEqual(parseFromPage({ lios: 1, type: "theme", id: 3 }), { type: "theme", id: 3 });
  assert.deepEqual(parseFromPage({ lios: 1, type: "call", id: 7, tool: "add_note", args: { text: "x" } }), { type: "call", id: 7, tool: "add_note", args: { text: "x" } });
  assert.deepEqual(parseFromPage({ lios: 1, type: "call", id: 7, tool: "list_notes" }), { type: "call", id: 7, tool: "list_notes", args: {} }, "no arguments means none");
  assert.deepEqual(parseFromPage({ lios: 1, type: "call", id: 7, tool: "list_notes", args: null }), { type: "call", id: 7, tool: "list_notes", args: {} });
});

test("anything the host did not expect is ignored, not guessed at", () => {
  const huge = { text: "x".repeat(40 * 1024) };
  for (const bad of [
    null, undefined, 5, "call", [], { type: "call", id: 1, tool: "a" },
    { lios: 2, type: "hello" }, { lios: 1 }, { lios: 1, type: "open-window" }, { lios: 1, type: "eval", id: 1 },
    { lios: 1, type: "call", id: 0, tool: "a" }, { lios: 1, type: "call", id: -1, tool: "a" }, { lios: 1, type: "call", id: 1.5, tool: "a" }, { lios: 1, type: "call", id: "1", tool: "a" },
    { lios: 1, type: "call", id: 1 }, { lios: 1, type: "call", id: 1, tool: 5 }, { lios: 1, type: "call", id: 1, tool: "" },
    { lios: 1, type: "call", id: 1, tool: "../x" }, { lios: 1, type: "call", id: 1, tool: "a b" }, { lios: 1, type: "call", id: 1, tool: "a".repeat(81) },
    { lios: 1, type: "call", id: 1, tool: "a", args: [1, 2] }, { lios: 1, type: "call", id: 1, tool: "a", args: "text" },
    { lios: 1, type: "call", id: 1, tool: "a", args: huge },
  ]) assert.equal(parseFromPage(bad), null, JSON.stringify(bad)?.slice(0, 80));
  const cycle: Record<string, unknown> = {}; cycle.self = cycle;
  assert.equal(parseFromPage({ lios: 1, type: "call", id: 1, tool: "a", args: cycle }), null, "arguments that cannot be written out are refused");
});

test("a reply carries the host's words; a refusal is an answer, and a host failure is one plain sentence", () => {
  assert.deepEqual(replyFor(4, { ok: true, text: "Saved note #1" }), { lios: 1, type: "reply", id: 4, ok: true, text: "Saved note #1" });
  assert.deepEqual(replyFor(4, { ok: true, text: "{}", data: { a: 1 } }), { lios: 1, type: "reply", id: 4, ok: true, text: "{}", data: { a: 1 } });
  assert.deepEqual(replyFor(5, { ok: false, text: "The AI is paused." }), { lios: 1, type: "reply", id: 5, ok: false, text: "The AI is paused." });
  const failed = failureFor(9);
  assert.equal(failed.ok, false);
  assert.equal(failed.text, PANEL_FAILED);
  assert.ok(!/[\\/_{}]|Error|invoke/.test(failed.text), failed.text);
});

test("the page is given the app's own colours, and that it is dark", () => {
  const values: Record<string, string> = { "--bg": " #171412 ", "--text": "#f3eee7", "--accent": "#7ea2ff", "--font": "Geist, sans-serif" };
  const theme = themeFrom((v) => values[v] ?? "");
  assert.equal(theme.mode, "dark");
  assert.equal(themeFrom((v) => values[v] ?? "", true).mode, "light", "in the new look the page is told it is light");
  assert.deepEqual(theme.tokens, { bg: "#171412", text: "#f3eee7", accent: "#7ea2ff" }, "empty values are left out and the rest trimmed");
  assert.equal(theme.font, "Geist, sans-serif");
  assert.ok(TOKEN_NAMES.includes("surface") && TOKEN_NAMES.includes("line") && TOKEN_NAMES.includes("muted"));
});

test("tabs: Files first, then a page per screen named by its own title; a shared title carries the Suite's name", () => {
  assert.deepEqual(tabsFor([]).map((t) => t.label), ["Files"]);
  const tabs = tabsFor([panel("notes", "Notes", "Notes"), panel("invoices", "Invoices", "Invoices", "list")]);
  assert.deepEqual(tabs.map((t) => t.label), ["Files", "Notes", "Invoices"]);
  assert.deepEqual(tabs.map((t) => t.key), ["files", "notes/notes", "invoices/list"]);
  const same = tabsFor([panel("a-notes", "Acme Notes", "Notes"), panel("b-notes", "Beta Notes", "Notes")]);
  assert.deepEqual(same.map((t) => t.label), ["Files", "Notes (Acme Notes)", "Notes (Beta Notes)"]);
  assert.equal(activeTab(tabs, "invoices/list").panel?.suiteId, "invoices");
  assert.equal(activeTab(tabs, "gone/gone").key, "files", "a tab that went away (its Suite was switched off) falls back to Files");
  assert.equal(activeTab(tabs, "files").panel, undefined);
});
