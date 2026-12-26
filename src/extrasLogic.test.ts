import assert from "node:assert/strict";
import { test } from "node:test";
import type { BtwView, UiEvent } from "./ipc";
import { parseAnsi, stripAnsi } from "./ansi";
import { NO_EXTRAS, applyExtra, lastTurn, shellLine, shellShortcut } from "./extrasLogic";

const topic = (answer: string, status: BtwView["status"] = "running", followUps: BtwView["followUps"] = []): BtwView => ({ id: "r1", question: "What is a bond?", answer, status, followUps });
const ev = (e: UiEvent) => e;

test("status: a key shows its text, changing it replaces it in place, no text removes it", () => {
  let s = applyExtra(NO_EXTRAS, ev({ kind: "status", key: "a", text: "one" }))!;
  s = applyExtra(s, ev({ kind: "status", key: "b", text: "two" }))!;
  s = applyExtra(s, ev({ kind: "status", key: "a", text: "uno" }))!;
  assert.deepEqual(s.status, [["a", "uno"], ["b", "two"]]);
  s = applyExtra(s, ev({ kind: "status", key: "a", text: null }))!;
  assert.deepEqual(s.status, [["b", "two"]]);
});

test("working rows: the newest is shown, the same key replaces itself, no text ends it", () => {
  let s = applyExtra(NO_EXTRAS, ev({ kind: "working", key: "compaction", text: "Compacting\u2026" }), 1000)!;
  s = applyExtra(s, ev({ kind: "working", key: "retry", text: "Retrying (1/3)", reason: "503", waitMs: 2000 }), 1500)!;
  assert.deepEqual(s.working.at(-1), { key: "retry", text: "Retrying (1/3)", reason: "503", since: 1500, until: 3500 });
  s = applyExtra(s, ev({ kind: "working", key: "retry", text: null }), 4000)!;
  assert.deepEqual(s.working.map((w) => w.key), ["compaction"]);
});

test("widgets: lines above or below the box; no lines takes it away", () => {
  let s = applyExtra(NO_EXTRAS, ev({ kind: "widget", key: "dash", lines: ["x", "y"], placement: "aboveEditor" }))!;
  s = applyExtra(s, ev({ kind: "widget", key: "foot", lines: ["z"], placement: "belowEditor" }))!;
  assert.deepEqual(Object.keys(s.widgets).sort(), ["dash", "foot"]);
  assert.equal(s.widgets.foot.placement, "belowEditor");
  s = applyExtra(s, ev({ kind: "widget", key: "dash", lines: null, placement: "aboveEditor" }))!;
  assert.deepEqual(Object.keys(s.widgets), ["foot"]);
});

test("title and open-url are kept; events that are not these are left to the caller", () => {
  assert.equal(applyExtra(NO_EXTRAS, ev({ kind: "title", text: "Quarterly" }))!.title, "Quarterly");
  assert.equal(applyExtra(NO_EXTRAS, ev({ kind: "openUrl", url: "https://a.example/x", instructions: null }))!.openUrl!.url, "https://a.example/x");
  assert.equal(applyExtra(NO_EXTRAS, ev({ kind: "agentStart" })), null);
});

test("side question: a record shows the panel, deltas grow the running answer, a new record replaces it, a follow-up gets its own deltas", () => {
  let s = applyExtra(NO_EXTRAS, ev({ kind: "btw", record: topic("") }))!;
  assert.equal(s.btwShown, true);
  s = applyExtra(s, ev({ kind: "btwDelta", recordId: "r1", text: "A bond " }))!;
  s = applyExtra(s, ev({ kind: "btwDelta", recordId: "r1", text: "is a loan." }))!;
  assert.equal(s.btw[0].answer, "A bond is a loan.");
  s = applyExtra(s, ev({ kind: "btw", record: topic("A bond is a loan.", "complete", [{ question: "And a stock?", answer: "", status: "running" }]) }))!;
  s = applyExtra(s, ev({ kind: "btwDelta", recordId: "r1", text: "A share." }))!;
  assert.equal(s.btw.length, 1);
  assert.equal(lastTurn(s.btw[0]).answer, "A share.");
  assert.equal(s.btw[0].answer, "A bond is a loan.");
  assert.equal(applyExtra(s, ev({ kind: "btwDelta", recordId: "nope", text: "x" }))!.btw.length, 1);
});

test("shortcuts: ! and !! run a command, $ and $$ a Python snippet; !! and $$ are kept from the AI; a $ price is a message", () => {
  assert.deepEqual(shellShortcut("!ls -la"), { kind: "bash", hidden: false, code: "ls -la" });
  assert.deepEqual(shellShortcut("!! cat notes.txt"), { kind: "bash", hidden: true, code: "cat notes.txt" });
  assert.deepEqual(shellShortcut("$ print(1+1)"), { kind: "python", hidden: false, code: "print(1+1)" });
  assert.deepEqual(shellShortcut("$$ print('x')"), { kind: "python", hidden: true, code: "print('x')" });
  assert.equal(shellShortcut("$100 is the price"), null);
  assert.equal(shellShortcut("hello !"), null);
  assert.equal(shellShortcut("!"), null);
  assert.match(shellLine({ kind: "python", hidden: false, code: "print(2)" }), /^python3 - <<'LIOS_PY'\nprint\(2\)\nLIOS_PY$/);
  assert.equal(shellLine({ kind: "bash", hidden: false, code: "ls" }), "ls");
});

test("ansi: colours and bold become runs, the text is never changed, other escapes vanish", () => {
  const runs = parseAnsi("\u001b[1mDash\u001b[0m \u001b[32mkept 2\u001b[0m\u001b[?25l tail");
  assert.deepEqual(runs.map((r) => r.text), ["Dash", " ", "kept 2", " tail"]);
  assert.equal(runs[0].bold, true);
  assert.ok(runs[2].fg && runs[2].fg !== "inherit");
  assert.equal(runs[3].fg, undefined);
  assert.equal(stripAnsi("\u001b[31mred\u001b[0m and \u001b]0;title\u0007plain"), "red and plain");
  assert.equal(parseAnsi("\u001b[38;5;196mhot")[0].fg, "rgb(255,0,0)");
});

test("each change of the engine's commands has the list read again", () => {
  const once = applyExtra(NO_EXTRAS, { kind: "commandsChanged" })!;
  assert.notEqual(once.commands, NO_EXTRAS.commands);
  assert.notEqual(applyExtra(once, { kind: "commandsChanged" })!.commands, once.commands);
});

test("a suggested next message is kept apart from the statuses, and never a command", () => {
  const offered = applyExtra(NO_EXTRAS, ev({ kind: "status", key: "lios-suggest", text: JSON.stringify({ text: "now make the chart" }) }))!;
  assert.equal(offered.next, "now make the chart");
  assert.deepEqual(offered.status, []);
  assert.equal(applyExtra(NO_EXTRAS, ev({ kind: "status", key: "lios-suggest", text: JSON.stringify({ text: "/loop go" }) }))!.next, "");
});

test("a tool being fetched is a line of its own, and an empty word takes it away", () => {
  const on = applyExtra(NO_EXTRAS, ev({ kind: "status", key: "lios-tool", text: JSON.stringify({ got: 1, total: 2 }) }))!;
  assert.deepEqual(on.tool, { got: 1, total: 2 });
  assert.deepEqual(on.status, []);
  assert.equal(applyExtra(on, ev({ kind: "status", key: "lios-tool", text: "" }))!.tool, null);
});
