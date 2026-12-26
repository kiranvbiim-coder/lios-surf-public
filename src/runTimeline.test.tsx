import assert from "node:assert/strict";
import test from "node:test";
import type { Turn } from "./chatState";
import type { HistoryStep } from "./historyLogic";
import { type SeenRun, finishedRuns, namedAfter, savePoint, timeline } from "./RunTimeline";
import type { StepTool } from "./steps";
import { viewOf } from "./testStep";

let n = 0;
const user = (text: string, more: Partial<Turn> = {}): Turn => ({ id: ++n, role: "user", text, ...more }), says = (text: string): Turn => ({ id: ++n, role: "assistant", text });
const step = (name: string, args: unknown, more: Partial<StepTool> = {}, details?: unknown): Turn => ({ id: ++n, role: "tool", text: "", tool: { callId: `c${n}`, name, intent: null, state: "done", view: { args, result: { content: [], details } as never }, ...more } });
const files = (turns: Turn[], folder: string | null = "/p") => timeline(turns, folder).map((s) => s.files.map((f) => [f.path, f.change, f.lines && [f.lines.plus, f.lines.minus]]));

test("the steps stand in their order, a file changed twice in both, and what a step cannot know is not claimed", () => {
  const run = [user("go"), step("read", { path: "a.md:1-20" }), step("write", { path: "/p/a.md", content: "one\ntwo\n" }), step("write", { path: "new.md", content: "x" }), step("edit", { path: "new.md" }, {}, { diff: "-1|x\n+1|y\n+2|z" }), says("done")];
  assert.deepEqual(files(run), [[], [["a.md", "changed", [2, 0]]], [["new.md", "written", [1, 0]]], [["new.md", "changed", [2, 1]]]]);
  assert.deepEqual(timeline(run, "/p").map((s) => s.words), ["Read a file", "Wrote a file", "Wrote a file", "Changed a file"]);
});

test("one edit of several files names each with its own lines, and leaves out the one that failed", () => {
  const details = { diff: "+1|all", perFileResults: [{ path: "a.md", op: "create", diff: "+1|a" }, { path: "b.md", op: "delete", diff: "-1|b\n-2|c" }, { path: "c.md", isError: true }, { path: "d.md", move: "e.md", op: "update", diff: "" }] };
  const [one] = timeline([step("edit", { input: "x" }, { state: "failed" }, details)], "/p");
  assert.deepEqual(one.files.map((f) => [f.path, f.from, f.change, f.lines]), [["a.md", undefined, "added", { plus: 1, minus: 0 }], ["b.md", undefined, "removed", { plus: 0, minus: 2 }], ["e.md", "d.md", "changed", null]]);
  assert.equal(one.words, "Changed 3 files");
});

test("a run that changed no file has no time line; a write that failed, an address and a text that was shortened claim nothing", () => {
  assert.deepEqual(timeline([user("go"), step("read", { path: "a" }), step("bash", { command: "ls" }), step("write", { path: "a", content: "x" }, { state: "failed" }), step("write", { path: "local://plan.md", content: "x" })], "/p"), []);
  assert.deepEqual(files([step("write", { path: "a", content: "x…" }, { view: { ...viewOf({ path: "a", content: "x…" }, "ok"), argsCut: ["/content"] } })]), [[["a", "written", null]]]);
});

test("a run is over when the next message came or the AI rests; a word given in the middle of it does not end it", () => {
  const write = () => step("write", { path: "a", content: "x" }), first = [user("one"), write(), says("done")], second = [user("two"), write()];
  assert.deepEqual([...finishedRuns([...first, ...second], false).keys()].sort(), [2, 4]);
  assert.deepEqual([...finishedRuns([...first, ...second], true).keys()], [2]);
  assert.deepEqual([...finishedRuns([...first, ...second, user("also this"), write()], true).keys()], [2], "the word came between two steps: the run before it is still the same");
  assert.deepEqual([...finishedRuns([...first, user("later", { queued: true })], false).keys()], [2]);
  assert.deepEqual([...finishedRuns([user("three"), step("read", { path: "a" }), says("so")], false).keys()], []);
});

const T = 1_800_000_000, saved = (id: string, time: number, more: Partial<HistoryStep> = {}): HistoryStep => ({ id, time, label: "Tidy up", kind: "assistant", files: [{ path: "a.md", change: "changed" }], moreFiles: 0, ...more });
const seen = (more: Partial<SeenRun> = {}): SeenRun => ({ start: T * 1000 + 500, changed: (T + 8) * 1000, asked: "Tidy  up\nplease", files: ["a.md"], ...more });

test("the save point of a run is the first step after its beginning, with its words, its files and nothing between", () => {
  const before = saved("b", T, { kind: "yours", label: "Your own changes, saved before the assistant started" }), own = saved("a", T + 9), later = saved("c", T + 90, { label: "Something else" });
  assert.deepEqual(savePoint([later, own, before], seen()), { at: "a", before: "b" });
  const never: [string, HistoryStep[], SeenRun][] = [
    ["another chat's step stands between", [saved("a", T + 9), saved("x", T + 4, { label: "Other work" }), before], seen()],
    ["it is another chat's", [saved("a", T + 9, { label: "Other work" }), before], seen()], ["a file is missing in it", [own, before], seen({ files: ["a.md", "b.md"] })],
    ["it was saved before the last change", [saved("a", T + 6), before], seen()], ["nothing stands before it", [own], seen()], ["it is not there yet", [before], seen()], ["it is the person's own", [saved("a", T + 9, { kind: "yours" }), before], seen()],
    ["another chat's run ended in the second in which this one began", [own, saved("b", T, { label: "Other work" })], seen()], ["everything lies outside the folder", [own, before], seen({ files: [] })],
  ];
  for (const [why, steps, run] of never) assert.equal(savePoint(steps, run), null, why);
});

test("a step's name is made of the first line that was asked, cut at a word", () => {
  assert.ok(namedAfter("Tidy up", "\n  Tidy   up \nand more"));
  assert.ok(namedAfter("Tidy up the…", "Tidy up the whole house"));
  assert.ok(!namedAfter("Tidy up", "Tidy up more") && !namedAfter("Changes by the assistant", "") && !namedAfter("Use [hidden] now", "Use sk-1234 now"));
});
