import assert from "node:assert/strict";
import test from "node:test";
import { engineKey, guides, pathTo, treeRoots } from "./sessionTree";
import { open, RewindSelector, sessionLeafCounts, siblingBranchPaths, forkSiblings, indexBranches, isTranscriptEntry, TreeSelector, type TreeEntry, type TreeSelectorProps } from "./vendor/omp-session-tree/pickers";

let clock = 0;
const entry = (id: string, parentId: string | null, rest: Record<string, unknown>): TreeEntry => ({ id, parentId, type: "message", timestamp: new Date(++clock * 1000).toISOString(), ...rest });
const user = (id: string, parentId: string | null, content: string) => entry(id, parentId, { message: { role: "user", content } });
const reply = (id: string, parentId: string, text: string, calls: Record<string, unknown>[] = []) => entry(id, parentId, { message: { role: "assistant", content: [...(text ? [{ type: "text", text }] : []), ...calls], stopReason: calls.length ? "toolUse" : "stop" } });
const call = (id: string, name: string, args: Record<string, unknown>) => ({ type: "toolCall", id, name, arguments: args });
const result = (id: string, parentId: string, toolCallId: string, toolName: string) => entry(id, parentId, { message: { role: "toolResult", toolCallId, toolName, content: "" } });
/** Two questions; the second was asked again another way, and that is where the chat stands. */
const chat: TreeEntry[] = [
  user("u1", null, "Read the notes"), reply("a1", "u1", "", [call("c1", "read", { path: "notes.txt" })]), result("r1", "a1", "c1", "read"), reply("a2", "r1", "Three lines."),
  user("u2", "a2", "Make a table"), reply("a3", "u2", "Here is a table."),
  user("u3", "a2", "Make a chart"), reply("a4", "u3", "Here is a chart."),
  entry("m1", "a4", { type: "model_change", model: "x/y" }), entry("l1", "m1", { type: "label", targetId: "a2", label: "good start" }),
];
const picker = (over: Partial<TreeSelectorProps> = {}) => open(() => TreeSelector({ roots: treeRoots(chat), currentLeafId: "l1", terminalHeight: 30, initialFilterMode: "default", onSelect() {}, onCancel() {}, ...over })).props.children.props;
const press = (p: { onKey(k: { id: string; text?: string }): boolean }, ...ids: string[]) => ids.forEach((id) => p.onKey({ id }));
const type = (p: { onKey(k: { id: string; text?: string }): boolean }, text: string) => [...text].forEach((c) => p.onKey({ id: c, text: c }));
const lines = (p: ReturnType<typeof picker>) => p.term().entries.map((r) => `${r.id} ${r.parts.map((x) => x.t).join("")}`);

test("the tree reads as in the terminal: the branch left behind first, one step in, then the line the chat went on along, tools named by their call", () => {
  const p = picker();
  assert.deepEqual(lines(p), ["u1 user: Read the notes", "r1 [read: notes.txt]", "a2 assistant: Three lines.", "u2 user: Make a table", "a3 assistant: Here is a table.", "u3 user: Make a chart", "a4 assistant: Here is a chart."]);
  assert.deepEqual(p.term().entries.map((r) => [r.depth, r.active]), [[0, true], [0, true], [0, true], [1, false], [1, false], [0, true], [0, true]]);
  assert.equal(p.term().entries[2].label, "good start");
  assert.equal(p.selected(), "a4", "the nearest row to where the chat stands");
});

test("the filters and the search show what the engine's show", () => {
  const p = picker();
  const under = (id: string) => { p.onAction("tab", { value: id }); return p.term().entries.map((r) => r.id).join(" "); };
  assert.deepEqual(p.tabs.map((t) => t.label), ["Branches", "Default", "No tools", "User only", "Labeled", "All"]);
  assert.equal(under("user-only"), "u1 u2 u3");
  assert.equal(under("no-tools"), "u1 a2 u2 a3 u3 a4");
  assert.equal(under("labeled-only"), "a2");
  assert.equal(under("all"), "u1 r1 a2 u2 a3 u3 a4 m1 l1");
  assert.deepEqual(lines(p).slice(-2), ["m1 [model: x/y]", "l1 [label: good start]"]);
  assert.equal(under("branches"), "a2 a3 l1");
  assert.deepEqual(p.term().entries.map((r) => r.parts[0].t), ["after “Read the notes”", "Make a table", "Make a chart"]);
  under("default");
  type(p, "chart");
  assert.deepEqual(p.term().entries.map((r) => r.id), ["u3", "a4"]);
  type(p, "zzzz");
  assert.equal(p.empty().map((x) => x.t).join(""), 'No entries match search "chartzzzz". Press backspace to clear the search');
  press(p, "escape");
  assert.equal(p.term().entries.length, 7, "Escape clears the search first");
});

test("Enter goes to the row, Shift+Enter asks for a summary of what is left, Shift+L names it, Escape closes", () => {
  const did: unknown[] = [];
  const p = picker({ onSelect: (id, how) => did.push([id, how.summarize]), onCancel: () => did.push("closed"), onLabelChange: (id, label) => did.push([id, label]) });
  press(p, "home", "enter", "end", "shift+enter");
  press(p, "home", "shift+l");
  assert.equal(p.focus(), "preview");
  type(p, "start");
  press(p, "enter", "shift+l", "ctrl+u", "enter", "escape");
  assert.deepEqual(did, [["u1", false], ["a4", true], ["u1", "start"], ["u1", undefined], "closed"]);
});

test("Rewind steps over the turns of this path, shows the branches where they part, and filters by whole words", () => {
  const roots = treeRoots(chat);
  const index = indexBranches(roots);
  const leaves = sessionLeafCounts(roots, "l1");
  const did: string[] = [];
  const p = open(() => RewindSelector({ entries: pathTo(chat, "l1").filter(isTranscriptEntry), siblingPaths: (id) => siblingBranchPaths(index, id), branchCount: (id) => leaves.get(id) ?? 1, branchesAt: (id) => forkSiblings(index, id).length + 1, onSelect: (id) => did.push(id), onCancel: () => did.push("closed") })).props;
  assert.deepEqual([p.term().counter.t, p.term().sideLabel], ["5/5", "user turns"]);
  press(p, "up");
  assert.deepEqual(p.term().columns.map((c) => [c.label, c.active]), [["current", true], ["Make a table", false]]);
  press(p, "right", "enter");
  press(p, "left", "up", "enter", "f");
  type(p, "chart");
  assert.equal(p.term().counter.t, "2/2");
  press(p, "escape", "escape");
  assert.deepEqual(did, ["u2", "a2", "closed"]);
});

test("a chat of thousands of messages is no deeper for it", () => {
  const long = Array.from({ length: 6000 }, (_, i) => (i % 2 ? reply(`e${i}`, `e${i - 1}`, `answer ${i}`) : user(`e${i}`, i ? `e${i - 1}` : null, `question ${i}`)));
  const p = open(() => TreeSelector({ roots: treeRoots(long), currentLeafId: "e5999", terminalHeight: 30, onSelect() {}, onCancel() {} })).props.children.props;
  const started = performance.now();
  press(p, "up", "up", "pageUp", "alt+up");
  assert.equal(p.term().entries.length, 6000);
  assert.ok(performance.now() - started < 1500);
});

test("keys are named as the engine names them, Alt on a Mac and shifted letters included", () => {
  const key = (k: Partial<KeyboardEvent>) => engineKey({ key: "", code: "", ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...k });
  assert.deepEqual(key({ key: "∂", code: "KeyD", altKey: true }), { id: "alt+d", kind: "press" });
  assert.deepEqual(key({ key: "L", code: "KeyL", shiftKey: true }), { id: "shift+l", kind: "press", text: "L" });
  assert.deepEqual(key({ key: "Enter", shiftKey: true }), { id: "shift+enter", kind: "press" });
  assert.deepEqual(key({ key: "é", code: "KeyE" }), { id: "é", kind: "press", text: "é" });
  assert.deepEqual(key({ key: " ", code: "Space" }), { id: "space", kind: "press", text: " " });
  assert.equal(key({ key: "Tab" }), null);
  assert.equal(key({ key: "Shift", shiftKey: true }), null);
});

test("a deep row keeps its nearest levels behind one mark", () => {
  const row = { depth: 3, guides: [true, false, false], branch: true, last: false };
  assert.deepEqual(guides(row, 0), ["line", "room", "branch"]);
  assert.deepEqual(guides(row, 1), ["more", "branch"]);
  assert.deepEqual(guides({ ...row, depth: 0 }, 2), []);
});
