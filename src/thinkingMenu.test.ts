import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { changesFooter, nextThinkingLevel, thinkingControl, thinkingMenu, thinkingNotice } from "./composerLogic";

test("the menu lists the engine's levels in its order, auto included, the configured one ticked", () => {
  const items = thinkingMenu(["off", "auto", "minimal", "low", "medium", "high", "xhigh"], "auto");
  assert.deepEqual(items.map((i) => i.level), ["off", "auto", "minimal", "low", "medium", "high", "xhigh"]);
  assert.deepEqual(items.filter((i) => i.checked).map((i) => i.level), ["auto"]);
});

test("nothing is invented: a model offering only some levels shows only those", () => {
  assert.deepEqual(thinkingMenu(["off", "low", "high"], "low").map((i) => i.level), ["off", "low", "high"]);
  assert.deepEqual(thinkingMenu(undefined, "low"), []);
});

test("no levels: the chip is disabled with a reason; with levels it is enabled and names the current one", () => {
  assert.match(thinkingControl([], undefined).disabledReason ?? "", /no thinking levels/);
  assert.match(thinkingControl(["off"], "off").disabledReason ?? "", /no thinking levels/);
  assert.equal(thinkingControl(["auto", "low", "high"], "auto", "high").label, "Thinking: auto (high)");
  assert.equal(thinkingControl(["auto", "low", "high"], "auto", "auto").label, "Thinking: auto");
  assert.equal(thinkingControl(["low", "high"], "low", "high").label, "Thinking: low", "a level the person set is shown as set");
  const c = thinkingControl(["off", "auto", "low"], "auto");
  assert.equal(c.disabledReason, null);
  assert.equal(c.label, "Thinking: auto");
});

test("a change shows one notice; the first report or no change shows none", () => {
  assert.equal(thinkingNotice("low", "high"), "Thinking level changed: low → high");
  assert.equal(thinkingNotice("low", "low"), null);
  assert.equal(thinkingNotice(undefined, "low"), null);
});

test("cycling follows omp: the next level after the configured one in the engine's list, wrapping; 'inherit' counts as off; no levels, no cycle", () => {
  const all = ["off", "auto", "minimal", "low"];
  assert.equal(nextThinkingLevel(all, "off"), "auto");
  assert.equal(nextThinkingLevel(all, "auto"), "minimal");
  assert.equal(nextThinkingLevel(all, "low"), "off");
  assert.equal(nextThinkingLevel(all, "inherit"), "auto");
  assert.equal(nextThinkingLevel(all, undefined), "off");
  assert.equal(nextThinkingLevel(all, "xhigh"), "off", "a level the model does not list starts the cycle over");
  assert.equal(nextThinkingLevel([], "low"), null);
  assert.equal(nextThinkingLevel(undefined, "low"), null);
});

test("no screen calls the engine's cycle command (its reply cannot carry off or auto); every level goes through set_thinking_level", () => {
  const dir = path.resolve(process.cwd(), "src");
  const hits = fs.readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && !f.includes(".test.") && f !== "mock.ts").filter((f) => fs.readFileSync(path.join(dir, f), "utf8").includes("cycle_thinking_level"));
  assert.deepEqual(hits, []);
});

test("the footer chip's spoken name is the level drawn on it", () => {
  const c = thinkingControl(["off", "low", "high"], "high");
  assert.equal(c.name, "Thinking: high");
  assert.equal(thinkingControl(undefined, undefined).name, "Thinking: off");
});

test("commands that change the footer make the app read it again; ordinary messages do not", () => {
  for (const m of ["/effort low", "/effort", " /thinking high", "/model", "/fast", "/ultrafast on", "/sampling temperature 0.2"]) assert.equal(changesFooter(m), true, m);
  for (const m of ["effort low", "/effortless", "/compact", "Say hello", "/help"]) assert.equal(changesFooter(m), false, m);
});
