import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { turnsFromHistory } from "./chatState";
import { NewChatBeside, ReadChat, type Reading } from "./ReadChat";
import { RowMenu } from "./sessionRow";
import { changedSince } from "./historyLogic";
import { FilesButton } from "./PanelHost";
import { loadLayout } from "./Panes";
import { RemoveFolderAsk, Sidebar } from "./Sidebar";
import type { HistoryEntry } from "./ipc";

let stored: string | null = null;
Object.assign(globalThis, { localStorage: { getItem: (key: string) => (key === "lios.layout.v1" ? stored : null), setItem: () => {} } });
const none = () => {};
const reading: Reading = { projectId: "p", sessionId: "s2", title: "Totals", problem: null, turns: turnsFromHistory([
  { role: "user", text: "Fix the totals" }, { role: "tool", text: "write", toolId: "w", view: { args: { path: "a.txt", content: "x" }, result: { content: [{ type: "text", text: "ok" }], isError: false } } }, { role: "assistant", text: "Done." },
] as unknown as HistoryEntry[]) };
const draw = (more: Partial<Parameters<typeof ReadChat>[0]>) => renderToStaticMarkup(createElement(ReadChat, { reading, modules: [], working: true, waits: false, onBack: none, onOpen: none, ...more }));

test("a chat that is only read shows its lines and nothing that would change it, and says why there is no message box", () => {
  const html = draw({});
  for (const want of ["Fix the totals", "Done.", "a.txt", "Another chat is working", "Go to it"]) assert.ok(html.includes(want), want);
  assert.ok(!html.includes("<textarea") && !html.includes(">Undo<") && !html.includes("Try again"), html);
  assert.match(draw({ waits: true }), /waiting for your answer/);
  assert.match(draw({ working: false }), /Open to continue/);
  assert.match(draw({ reading: { ...reading, turns: null } }), /Opening the chat/);
  assert.match(draw({ reading: { ...reading, turns: null, problem: "That chat could not be read." } }), /role="alert">That chat could not be read\. Open it when the other chat is done\./);
});

test("while a chat works the other chats can be opened, the working one is marked, and what would end it waits", () => {
  const props = { projects: [{ id: "p", name: "Alpha", path: "/a" }], projectId: "p", sessions: [{ id: "s1", title: "Long job", modified: 2 }, { id: "s2", title: "Totals", modified: 1 }], sessionId: "s1", busy: false, error: null,
    onAddProject: none, onSelectProject: none, onRemoveProject: none, onNewChat: none, onSessionAction: none, onOpenSession: none, onCollapse: none, onSuites: none, onLibrary: none, onSettings: none, onConnectCompany: none } as unknown as Parameters<typeof Sidebar>[0];
  const html = renderToStaticMarkup(createElement(Sidebar, { ...props, running: [{ id: "s1", waits: false }] }));
  const button = (words: string) => html.split("<button").find((b) => b.includes(words))!.split(">")[0];
  assert.ok(!button("Totals</span>").includes("disabled") && !button("New chat").includes("disabled") && !button("Options for Totals").includes("disabled"), html);
  assert.ok(html.split("Long job</span>")[1].startsWith('<i class="chat-mark" role="img" aria-label="Working"'));
  assert.ok(renderToStaticMarkup(createElement(Sidebar, { ...props, sessionId: "s2", running: [{ id: "s1", waits: true }] })).includes(">Needs you<"));
  assert.ok(!renderToStaticMarkup(createElement(Sidebar, { ...props, running: [] })).includes("chat-mark"));
});

test("a new chat beside a working one can be written in; sending waits, and says so, until the engine is free", () => {
  const draw = (more: object) => renderToStaticMarkup(createElement(NewChatBeside, { modules: [], loaded: true, working: true, waits: false, text: "Next question", onText: none, onSend: none, onBack: none, onAddSuite: none, onConnect: none, ...more }));
  const send = (html: string) => html.split("<button").find((b) => b.includes('aria-label="Send"'))!.split(">")[0];
  const html = draw({});
  assert.ok(html.includes(">Next question</textarea>") && html.includes("Another chat is working") && html.includes("Go to it"), html);
  assert.ok(send(html).includes("disabled") && send(html).includes("You can send when the other chat is done"));
  assert.ok(!send(draw({ working: false })).includes("disabled"));
  assert.ok(send(draw({ working: false, text: " " })).includes("disabled"));
});

test("only what needs the engine waits in a chat's menu", () => {
  const html = renderToStaticMarkup(createElement(RowMenu, { confirming: false, onPick: none, waits: (a: string) => a === "fork" }));
  const item = (words: string) => html.split("<button").find((b) => b.includes(words))!.split(">")[0];
  assert.ok(item("Fork").includes("disabled") && !item("Rename").includes("disabled") && !item("Pin").includes("disabled"));
});

test("the pane beside the chat is closed until the person opens it, whatever an earlier version kept", () => {
  assert.equal(loadLayout().rightOpen, false);
  stored = JSON.stringify({ left: 300, right: 400, leftOpen: true, rightOpen: true });
  assert.deepEqual(loadLayout(), { left: 300, right: 400, leftOpen: true, rightOpen: false });
  stored = JSON.stringify({ left: 300, right: 400, leftOpen: true, filesOpen: true });
  assert.equal(loadLayout().rightOpen, true);
  stored = null;
});

test("the button that opens it says how many files changed, counting only the assistant's own changes since then", () => {
  const draw = (written: string[], pages: string[] = []) => renderToStaticMarkup(createElement(FilesButton, { written, pages, onOpen: none }));
  assert.ok(!draw([]).includes("changed") && draw([], ["Valuation"]).includes("Files, Valuation"));
  assert.ok(draw(["a.csv", "b.csv"]).includes("2 changed"));
  const step = (time: number, kind: "yours" | "assistant", files: [string, "added" | "changed" | "removed"][]) => ({ id: String(time), time, label: "", kind, moreFiles: 0, files: files.map(([path, change]) => ({ path, change })) });
  const data = { enabled: true, reason: null, steps: [step(30, "assistant", [["a.csv", "changed"], ["gone.csv", "removed"]]), step(20, "assistant", [["a.csv", "added"], ["b.csv", "added"]]), step(20, "yours", [["mine.txt", "added"]]), step(5, "assistant", [["old.csv", "added"]])] };
  assert.deepEqual(changedSince(data, 10), ["a.csv", "b.csv"]);
});

test("removing a folder asks first: the safe answer has the keyboard, and it says what stays", () => {
  const out = renderToStaticMarkup(createElement(RemoveFolderAsk, { name: "alpha", onNo() {}, onYes() {} }));
  assert.match(out, /Remove alpha from the list\? The folder, its files and its saved chats stay on this computer/);
  assert.match(out, /<button[^>]*autofocus=""[^>]*>(?:(?!<\/button>).)*Keep it/);
  assert.doesNotMatch(out, /<button[^>]*autofocus=""[^>]*>(?:(?!<\/button>).)*Yes, remove/);
});
