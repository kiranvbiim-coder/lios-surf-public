import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DialogView } from "./Dialogs";
import { HelpersPane, HelpersStrip } from "./Helpers";
import { teamSizes, teamReopen, teamSwitchBlocked } from "./Team";
import type { HelperView } from "./ipc";

const noop = () => {};
const h = (name: string, status: HelperView["status"]): HelperView => ({
  id: name, name, agent: "task", job: `Job of ${name}`, status, stopReason: null, tool: null, toolStartedAt: null, intent: null, tokens: 0, cost: 0, toolCount: 0, contextTokens: null, contextWindow: null, model: null, retry: null, steps: [], elapsedMs: 1000, result: null, canStop: status !== "done",
});

test("the plan card names each helper, its job and its files, and offers Start, Change and Cancel with a limit that only goes down", () => {
  const dialog = { type: "team" as const, most: 3, helpers: [
    { name: "Parser", kind: "task", job: "Read the notes", files: "notes.md" },
    { name: "Writer", kind: "task", job: "Write it up", files: null },
  ] };
  const html = renderToStaticMarkup(createElement(DialogView, { pending: { id: "1", dialog }, answer: noop }));
  for (const want of ["Plan: 2 helpers", "Parser", "Read the notes", "Only this helper changes: notes.md", "Files: not named", ">Start<", ">Change<", ">Cancel<", "Most helpers in all"]) assert.ok(html.includes(want), `missing: ${want}`);
  assert.match(html, /aria-haspopup="listbox"[^>]*aria-label="Most helpers in all[^>]*>.*?3</s, "starts at what the host allows");
  assert.deepEqual(teamSizes(dialog.most).map((c) => c.id), ["1", "2", "3"], "never more than the host allows");
  assert.match(readFileSync("src/Team.tsx", "utf8"), /choices=\{teamSizes\(d\.most\)\}/);
});

test("a team's strip lists each helper by name with its status and its own Stop; a stuck one asks", () => {
  const list = [h("Lead", "working"), h("Lead.Under", "stuck"), h("Other", "done")];
  const strip = renderToStaticMarkup(createElement(HelpersStrip, { helpers: list, team: true, onOpen: noop, projectId: "p", sessionId: "s", onProblem: noop }));
  for (const want of ["Lead.Under", "Job of Lead", "running", "stuck", "completed", "2 helpers working"]) assert.ok(strip.includes(want), `missing: ${want}`);
  assert.equal(strip.match(/>Stop</g)?.length, 2, "no Stop for a finished helper");
  assert.ok(!renderToStaticMarkup(createElement(HelpersStrip, { helpers: list, onOpen: noop })).includes("team-strip"), "one line only when Team mode is off");
  const pane = renderToStaticMarkup(createElement(HelpersPane, { state: { list, at: Date.now() }, projectId: "p", sessionId: "s", onProblem: noop }));
  assert.ok(pane.includes("Lead.Under") && pane.includes("leave it to carry on"));
});

test("the switch is off limits in the middle of anything, and a chat with messages is reopened as itself", () => {
  assert.equal(teamSwitchBlocked("ready", false, 0, [h("a", "done")]), false);
  for (const blocked of [teamSwitchBlocked("busy", false, 0, []), teamSwitchBlocked("starting", false, 0, []), teamSwitchBlocked("ready", true, 0, []), teamSwitchBlocked("ready", false, 1, []), teamSwitchBlocked("ready", false, 0, [h("a", "stuck")])]) assert.equal(blocked, true);
  assert.equal(teamReopen("s1", [{ role: "user" }, { role: "assistant" }]), "s1", "the conversation is kept");
  assert.equal(teamReopen("s1", [{ role: "notice" }]), null);
});
