import assert from "node:assert/strict";
import { test } from "node:test";
import { addProblem, serverLine, toSettings } from "./mcpLogic";
import { plainTool, stepName } from "./steps";
import type { McpStatus } from "./mcpIpc";

test("settings: NAME=value lines become plain settings; a line without = is a problem the screen can name", () => {
  assert.deepEqual(toSettings("REGION=eu-west-1\nROOT=/tmp/x y\n"), { ok: { REGION: "eu-west-1", ROOT: "/tmp/x y" } });
  assert.deepEqual(toSettings(""), { ok: {} });
  assert.match((toSettings("justtext") as { problem: string }).problem, /NAME=value/);
});

test("key names: letters, digits and underscores only", () => {
  assert.match(addProblem(["bad key"]) ?? "", /key name/);
  assert.equal(addProblem(["NOTES_API_KEY", "B2"]), null);
  assert.equal(addProblem([]), null);
});

const st = (state: McpStatus["state"], tools: string[] = [], problem: string | null = null, missingKeys: string[] = []): McpStatus => ({ name: "n", state, tools, problem, missingKeys });

test("status line: on with its tool count, off, needs keys, or the reason it is broken", () => {
  assert.equal(serverLine(st("ok", ["a", "b", "c"])), "connected (3 tools)");
  assert.equal(serverLine(st("ok", ["a"])), "connected (1 tool)");
  assert.equal(serverLine(st("off")), "inactive");
  assert.equal(serverLine(st("needs-keys", [], null, ["A_KEY"])), "not connected, needs a key: A_KEY");
  assert.equal(serverLine(st("broken", [], "cannot start 'x'")), "not connected: cannot start 'x'");
  assert.equal(serverLine(null), "connecting");
  assert.equal(serverLine(st("web")), "not checked here (a web address)");
});

test("a tool of the person's own server is shown as server: tool, never as the engine's wire name", () => {
  assert.equal(plainTool("mcp__mine_tool_0"), "mine: tool_0");
  assert.equal(plainTool("bash"), "bash");
  const step = (state: "running" | "done" | "failed") => stepName({ name: "mcp__mine_tool_0", state }, []);
  assert.equal(step("running"), "mine: tool_0");
  assert.equal(step("done"), "mine: tool_0");
  assert.doesNotMatch(step("failed"), /mcp__/);
});
