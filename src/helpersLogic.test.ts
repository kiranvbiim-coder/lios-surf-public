import { FAMILIES, FORMS, signOf } from "./helpersLogic";
import { line } from "./chatState";
import { helperHeard, helperRead, helperShown, NO_LINES, type HelperLive } from "./helpersLive";
import type { UiEvent } from "./ipc";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { HelperView } from "./ipc";
import {
  activityLine, announcements, canStopAll, canStopOne, cardSpoken, elapsedText, figures, liveElapsedMs, orderHelpers, resultNeedsMore,
  statusWord, stepText, stepsView, summaryText, tabLabel,
} from "./helpersLogic";
import { ux } from "./uxText";

const h = (id: string, status: HelperView["status"], more: Partial<HelperView> = {}): HelperView => ({
  id, name: `agent-${id}`, agent: "task", job: `job ${id}`, status, stopReason: null, tool: null, toolStartedAt: null, intent: null, tokens: 0, cost: 0, toolCount: 0, contextTokens: null, contextWindow: null, model: null, retry: null, steps: [], elapsedMs: 0, result: null, canStop: status === "working" || status === "waiting", ...more,
});
const step = (text: string, suite: string | null = null, failed = false) => ({ text, suite, failed });

test("strip and header: count while busy, 'all done' when over, 'stopped' when every one was stopped", () => {
  assert.equal(summaryText([]), null);
  assert.equal(summaryText([h("1", "working")]), "1 helper working");
  assert.equal(summaryText([h("1", "working"), h("2", "working"), h("3", "done")]), "2 helpers working");
  assert.equal(summaryText([h("1", "working"), h("2", "waiting")]), "2 helpers working", "waiting ones still count as busy");
  assert.equal(summaryText([h("1", "waiting")]), "1 helper waiting");
  assert.equal(summaryText([h("1", "done"), h("2", "done")]), "Helpers: all done");
  assert.equal(summaryText([h("1", "done"), h("2", "stopped")]), "Helpers: all done");
  assert.equal(summaryText([h("1", "stopped"), h("2", "failed")]), "Helpers: stopped");
  assert.equal(summaryText([h("1", "failed")]), "Helpers: failed");
});

test("tab label shows the busy count only while something is going on", () => {
  assert.equal(tabLabel([]), "Helpers");
  assert.equal(tabLabel([h("1", "done")]), "Helpers");
  assert.equal(tabLabel([h("1", "working"), h("2", "waiting"), h("3", "done")]), "Helpers (2)");
});

test("ordering: working, waiting, stopped, done; the host's order is kept inside a group", () => {
  const list = [h("a", "done"), h("b", "stopped"), h("c", "waiting"), h("d", "working"), h("e", "working"), h("f", "failed")];
  assert.deepEqual(orderHelpers(list).map((x) => x.id), ["d", "e", "c", "b", "f", "a"]);
  assert.deepEqual(list.map((x) => x.id), ["a", "b", "c", "d", "e", "f"], "the input is not changed");
});

test("'+N earlier': three newest steps shown, the rest counted", () => {
  const none = stepsView([]);
  assert.deepEqual([none.shown.length, none.earlier, none.earlierText], [0, 0, null]);
  assert.equal(stepsView([step("a"), step("b"), step("c")]).earlierText, null);
  const eight = stepsView(Array.from({ length: 8 }, (_, i) => step(`s${i}`)));
  assert.deepEqual(eight.shown.map((s) => s.text), ["s0", "s1", "s2"], "newest first, as the host sends them");
  assert.equal(eight.earlierText, "+5 earlier");
  assert.equal(stepsView([step("a"), step("b"), step("c"), step("d")]).earlierText, "+1 earlier");
});

test("a step reads as the engine words it; a server's tool reads as it does in the chat", () => {
  assert.equal(stepText(step("read notes.txt")), "read notes.txt");
  assert.equal(stepText(step("mcp__mine_tool_0 {}")), "mine: tool_0 {}");
});

test("the activity line is the engine's: the running tool with its time, else the last intent, nothing once it ended", () => {
  const busy = h("1", "working", { tool: "read", toolStartedAt: 5000, steps: [step("read notes.txt"), step("glob *.txt")], intent: "Counting the lines" });
  assert.deepEqual(activityLine(busy, 7200), { what: "read notes.txt", time: "2.2s" });
  assert.deepEqual(activityLine({ ...busy, tool: null, toolStartedAt: null }, 1000), { what: "Counting the lines", time: null });
  assert.equal(activityLine({ ...busy, status: "done" }, 0), null);
  assert.deepEqual(stepsView(busy.steps, true).shown.map((x) => x.text), ["glob *.txt"], "the running step is not listed twice");
});

test("the engine's figures, in its own short forms, only once there is something to say", () => {
  assert.deepEqual(figures(h("1", "working"), 500), []);
  assert.deepEqual(figures(h("1", "done", { tokens: 12_300, cost: 0.004, toolCount: 1, contextTokens: 9_000, contextWindow: 200_000 }), 125_000), ["12.3k tok", "ctx 5%", "$0.004", "1 tool", "2m05s"]);
});

test("Stop all is on only while a helper that can be stopped is still going", () => {
  assert.equal(canStopAll([]), false);
  assert.equal(canStopAll([h("1", "done"), h("2", "stopped")]), false);
  assert.equal(canStopAll([h("1", "working", { canStop: false })]), false);
  assert.equal(canStopAll([h("1", "done"), h("2", "waiting")]), true);
  assert.equal(canStopOne(h("1", "working")), true);
  assert.equal(canStopOne(h("1", "done", { canStop: true })), false, "a finished helper has nothing to stop");
  assert.equal(canStopOne(h("1", "working", { canStop: false })), false);
});

test("time keeps counting only while the helper works", () => {
  assert.equal(liveElapsedMs(h("1", "working", { elapsedMs: 5000 }), 1000, 4000), 8000);
  assert.equal(liveElapsedMs(h("1", "waiting", { elapsedMs: 5000 }), 1000, 4000), 8000);
  assert.equal(liveElapsedMs(h("1", "done", { elapsedMs: 5000 }), 1000, 9000), 5000);
  assert.equal(liveElapsedMs(h("1", "working", { elapsedMs: 5000 }), 9000, 1000), 5000, "a clock that went back never shows less");
  assert.equal(elapsedText(0), "0 seconds");
  assert.equal(elapsedText(1500), "1 second");
  assert.equal(elapsedText(12_000), "12 seconds");
  assert.equal(elapsedText(60_000), "1 minute");
  assert.equal(elapsedText(125_000), "2 minutes 5 seconds");
});

test("the status is the engine's own word", () => {
  assert.deepEqual((["working", "waiting", "done", "failed", "stopped"] as const).map((x) => statusWord(h("1", x))), ["running", "pending", "completed", "failed", "aborted"]);
});

test("'Show more' only for a long or many-line result", () => {
  assert.equal(resultNeedsMore(null), false);
  assert.equal(resultNeedsMore("Counted 40 lines."), false);
  assert.equal(resultNeedsMore("a\nb\nc"), false);
  assert.equal(resultNeedsMore("a\nb\nc\nd"), true);
  assert.equal(resultNeedsMore("x".repeat(181)), true);
});

test("screen reader: a card reads name, job, state and time; only changes of state are announced", () => {
  assert.equal(cardSpoken(h("1", "working", { name: "CountA", job: "Counting the lines in notes.txt" }), 12_000), "CountA, Counting the lines in notes.txt, running, 12 seconds");
  assert.deepEqual(announcements([], [h("1", "working")]), [], "a new helper is announced by the strip, not here");
  assert.deepEqual(announcements([h("1", "working")], [h("1", "working", { intent: "x", steps: [step("a")] })]), [], "steps are not announced");
  assert.deepEqual(announcements([h("1", "working"), h("2", "working")], [h("1", "done"), h("2", "stopped")]), ["agent-1 is done.", "agent-2 stopped."]);
  assert.deepEqual(announcements([h("1", "working")], [h("1", "waiting")]), ["agent-1 is waiting."]);
});

test("every sentence the Helpers screen can say is plain words: no command, tool, script, process, id, engine or JSON", () => {
  const BAD = /\b(commands?|tools?|scripts?|process(?:es)?|bash|shell|terminal|json|omp|engine|subagents?|ids?|session)\b/i;
  const all: string[] = [];
  const sample = [h("1", "working"), h("2", "waiting"), h("3", "done"), h("4", "stopped"), h("5", "failed")];
  for (const state of [[], sample, sample.slice(2), sample.slice(3)]) all.push(summaryText(state) ?? "", tabLabel(state));
  for (const x of sample) all.push(statusWord(x), cardSpoken(x, 61_000));
  for (const [k, v] of Object.entries(ux)) if (k.startsWith("helpers")) all.push(typeof v === "function" ? (v as (...a: never[]) => string)(...(Array.from({ length: v.length }, () => 2) as never[])) : v);
  all.push(...announcements([], []), ...announcements(sample, sample.map((x) => ({ ...x, status: "done" as const }))));
  assert.ok(all.filter(Boolean).length > 35);
  for (const text of all) assert.equal(BAD.test(text), false, `a developer word on screen: ${text}`);
});

test("the sign of a helper belongs to its name: the same each time, and forms and colours are all used", () => {
  assert.deepEqual(signOf("CountA"), signOf("CountA"));
  const names = Array.from({ length: 200 }, (_, i) => `Helper${i}`), signs = names.map(signOf);
  assert.equal(new Set(signs.map((s) => s.form)).size, FORMS.length);
  assert.equal(new Set(signs.map((s) => s.family)).size, FAMILIES.length);
  assert.ok(new Set(signs.map((s) => s.form + s.family)).size > 20, "form and colour do not go together");
});

// Where the events of a helper and its file meet (helpersLive.ts): nothing twice, nothing missing.
const said = (s: HelperLive) => helperShown(s).map((t) => (t.tool ? `${t.tool.callId}:${t.tool.state}` : `${t.role}:${t.text}`));
const heard = (s: HelperLive, ...events: object[]) => events.reduce<HelperLive>((all, e) => helperHeard(all, e as UiEvent, []), s);
const word = (text: string, messageId = "m1") => ({ kind: "assistantDelta", messageId, text });
const call = (id: string) => ({ kind: "toolStart", id, name: "bash", intent: null });
const output = (id: string, text: string) => ({ kind: "toolUpdate", id, view: { result: { content: [{ type: "text", text }] } } });
const asked = line("user", "Count"), whole = line("assistant", "I will count the lines."), ran = line("tool", "", { tool: { callId: "c1", name: "bash", intent: null, state: "done", view: { args: {} } } });

test("a helper's chat opened in the middle of a message: the part gives way to the whole one from the file, once", () => {
  let s = helperRead(NO_LINES, [asked]);
  s = heard(s, word("count the "), word("lines."));
  assert.deepEqual(said(s), ["user:Count", "assistant:count the lines."]);
  s = heard(s, call("c1"));
  s = helperRead(s, [asked, whole, ran]);
  assert.deepEqual(said(s), ["user:Count", "assistant:I will count the lines.", "c1:running"]);
});

test("words that come after the file already has their message are not said again", () => {
  let s = helperRead(NO_LINES, [asked, whole]);
  s = heard(s, word("the lines."));
  assert.deepEqual(said(s), ["user:Count", "assistant:I will count the lines."]);
  s = helperRead(heard(s, call("c1")), [asked, whole, ran]);
  assert.deepEqual(said(s), ["user:Count", "assistant:I will count the lines.", "c1:running"]);
});

test("opened while a command runs: its output shows on the file's step and stays when the file is read again", () => {
  let s = helperRead(NO_LINES, [asked, ran]);
  s = heard(s, output("c1", "40 of 100"));
  assert.match(JSON.stringify(helperShown(s)[1].tool?.view), /40 of 100/);
  s = helperRead(s, [asked, ran]);
  assert.match(JSON.stringify(helperShown(s)[1].tool?.view), /40 of 100/);
  assert.equal(helperShown(s).length, 2);
});

test("thinking, which the file never has, keeps its place; a file written anew replaces what it no longer has", () => {
  let s = helperRead(NO_LINES, [asked]);
  s = heard(s, { kind: "thinkingDelta", messageId: null, text: "Where is the file?" }, word("I will count the lines."), call("c1"));
  s = helperRead(s, [asked, whole, ran]);
  assert.deepEqual(said(s), ["user:Count", "thinking:Where is the file?", "assistant:I will count the lines.", "c1:running"]);
  const summary = line("notice", "Earlier steps were summed up.");
  s = helperRead(s, [summary, ran]);
  assert.deepEqual(said(s), ["notice:Earlier steps were summed up.", "c1:running"]);
});

test("new words that happen to be in an old line are still shown while they grow past it", () => {
  let s = helperRead(NO_LINES, [asked, whole]);
  s = heard(s, word("I will", "m2"), word(" now sum them.", "m2"));
  assert.deepEqual(said(s), ["user:Count", "assistant:I will count the lines.", "assistant:I will now sum them."]);
});

test("a step that was only announced keeps what the file says it does, and a line number handed on to another step mixes nothing up", () => {
  const first = line("tool", "", { tool: { callId: "c1", name: "bash", intent: null, state: "done", view: { args: { command: "one" } } } });
  const second: typeof first = { ...first, tool: { ...first.tool!, callId: "c2", view: { args: { command: "two" } } } };
  let s = helperRead(NO_LINES, [asked, first]);
  s = helperRead(heard(s, call("c2")), [asked, first, { ...second, id: line("tool", "").id }]);
  assert.match(JSON.stringify(helperShown(s)[2].tool?.view), /two/);
  s = helperRead(s, [asked, second]);
  assert.deepEqual(helperShown(s).map((t) => t.tool?.callId ?? t.text), ["Count", "c2"]);
  assert.match(JSON.stringify(helperShown(s)[1].tool?.view), /two/);
});
