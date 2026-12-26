import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CommandReport } from "./CommandReport";
import answers from "../engineering/terminal-answers.json";
import { forThisWindow } from "./reportText";
import { ux } from "./uxText";
import coverage from "../engineering/coverage.json";

const ELSEWHERE = /TUI|ACP|HUD|session\/setModel|\$EDITOR/;

test("an answer that sends the person to a terminal says instead what can be done here", () => {
  assert.equal(forThisWindow("Unknown model: x/y. Use ACP `session/setModel` for picker-driven selection or list available models with /model."), "Unknown model: x/y. Type /model alone to choose one.");
  assert.equal(forThisWindow("/mcp unauth requires OAuth or browser flows only available in the TUI client."), "/mcp unauth does not work here. Servers and their accounts are on the page Tool servers.");
  assert.equal(forThisWindow("Copy not available in ACP mode; printing instead:\n\n- [ ] one"), "The list, to copy from here:\n\n- [ ] one");
  assert.equal(forThisWindow("  /todo done <task>   Mark done\n  /todo edit                         (TUI only) open in $EDITOR\n  /todo rm <task>     Remove"), "  /todo done <task>   Mark done\n  /todo rm <task>     Remove");
  for (const { here } of answers) assert.doesNotMatch(here, ELSEWHERE);
  assert.equal(forThisWindow("Fast mode is on."), "Fast mode is on.");
});

test("a command that is not here says so, and where the same is found when there is such a place", () => {
  for (const name of Object.keys(coverage.terminalOnlySlash)) assert.ok(ux.commandNotHere(`/${name}`).startsWith(`/${name} does not exist in LiOS-Surf. Nothing was sent to the AI.`), name);
  assert.match(ux.commandNotHere("/resume"), /list of chats/);
  assert.match(ux.commandNotHere("/pause"), /Stop/);
  assert.equal(ux.commandNotHere("/collab"), "/collab does not exist in LiOS-Surf. Nothing was sent to the AI.");
});

test("an empty list is said in words, and an answer with headings is drawn as a text, not with its signs", () => {
  assert.equal(forThisWindow("[]"), "No scan is running or saved.");
  assert.equal(forThisWindow("/todo expand controls the interactive HUD and is unavailable in this mode."), "/todo expand is not needed here: the whole list stands in the tab Tasks.");
  const drawn = renderToStaticMarkup(createElement(CommandReport, { text: "## [19.8.2] - 2026-12-18\n\n### Added\n\n- One thing" }));
  assert.ok(/<h\d[^>]*>.*Added/.test(drawn) && drawn.includes("<li>One thing") && !drawn.includes("###"), drawn);
  assert.match(renderToStaticMarkup(createElement(CommandReport, { text: "Usage: /x\n  # is a sign here" })), /^<pre/);
});

test("a sign-in is named only where there is one, nothing running is said as such, and only the list's own lines are left out", () => {
  assert.ok(!forThisWindow("/mcp reconnect requires OAuth or browser flows only available in the TUI client.").includes("sign-in"));
  assert.equal(forThisWindow("[]"), "No scan is running or saved.");
  assert.equal(forThisWindow("My note (TUI only) stays"), "My note (TUI only) stays");
});
