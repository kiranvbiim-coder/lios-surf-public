import assert from "node:assert/strict";
import { test } from "node:test";
import coverage from "../engineering/coverage.json";
import { commandName, mayBeSecret, whereTo } from "./typed";

const ENGINE = ["compact", "retry", "model", "mcp", "session", "skill:lios-demo"].map((name) => ({ name, source: "builtin" }));
ENGINE.push({ name: "move", source: "builtin", aliases: ["cd"] } as never);
const TERMINAL = [...Object.keys(coverage.terminalOnlySlash), "providers", "status", "subagents", "rewind", "q"];
const leaves = (text: string, busy: boolean) => ["message", "engine"].includes(whereTo(text, ENGINE, busy).to);

test("no command of the engine's own terminal leaves the window, by any of its names, alone or with words, idle or busy", () => {
  assert.ok(TERMINAL.length >= 50);
  const gone = TERMINAL.flatMap((name) => [`/${name}`, `/${name} some words`, ` /${name.toUpperCase()} x`, `/${name}:x`, `/${name}\nx`]).flatMap((text) => [true, false].filter((busy) => leaves(text, busy)).map((busy) => `${text} (${busy ? "busy" : "idle"})`));
  // `/queue words` is the one whose words are a message, as in the engine's own window.
  assert.deepEqual(gone, []);
  assert.deepEqual(whereTo("/queue then tidy up", ENGINE, true), { to: "queue", text: "then tidy up" });
  assert.equal(whereTo("/queue /secrets add x", ENGINE, false).to, "app");
});

test("what may be a secret is not kept in the box, even when the engine lists a command of that name; other words are", () => {
  for (const text of ["/login https://x/?code=1", "/secrets add x", "/join https://x", "/Login x", "/collab start x"]) {
    const to = whereTo(text, [...ENGINE, { name: "login", source: "custom" }, { name: "secrets", source: "custom" }], false);
    assert.ok(to.to === "app" && !to.keep && mayBeSecret(text), text);
  }
  const plan = whereTo("/plan write the report", ENGINE, false);
  assert.ok(plan.to === "app" && plan.keep && !mayBeSecret("/plan x"));
});

test("while the AI works a command waits in the box; when it is done the engine gets it as a command", () => {
  for (const text of ["/compact", "/skill:lios-demo go", "/model x", "/session pin"]) assert.deepEqual([whereTo(text, ENGINE, true).to, whereTo(text, ENGINE, false).to], ["wait", "engine"], text);
  assert.deepEqual([whereTo("!ls", ENGINE, true).to, whereTo("!ls", ENGINE, false).to], ["wait", "shell"]);
});

test("/session delete, and the terminal's /delete, are the window's question and never the engine's, which deletes at once", () => {
  for (const text of ["/session delete", "/Session  Delete ", "/session:delete", "/delete"]) assert.deepEqual(whereTo(text, ENGINE, false), { to: "app", name: "session delete", act: { kind: "screen", tab: "delete-chat" }, keep: false }, text);
  assert.equal(whereTo("/session delete", ENGINE, true).to, "wait");
  assert.equal(whereTo("/session pin", ENGINE, false).to, "engine");
});

test("before the engine has listed its commands no command is called unknown and none is sent", () => {
  for (const text of ["/compact", "/secrts add x", "/skill:lios-demo go"]) for (const sure of [false, true]) assert.equal(whereTo(text, null, false, sure).to, "wait", text);
  assert.deepEqual([whereTo("/login x", null, false).to, whereTo("hello", null, false).to], ["app", "message"]);
});

test("an unknown command is asked about once, and what is no command is a message", () => {
  assert.equal(whereTo("/secrts add x", ENGINE, false).to, "unknown");
  assert.equal(whereTo("/secrts add x", ENGINE, false, true).to, "message");
  for (const text of ["/Users/me/report.md is the file", "/ 2 is half", "hello /login x", "/5 of them", "$100 is the price"]) assert.deepEqual([commandName(text), whereTo(text, ENGINE, true).to], [null, "message"], text);
});

test("the aim typed after /goal is taken into the page; an order about the goal there is stays in the box", () => {
  for (const text of ["/goal set Sort the notes", "/goal Sort the notes", "/goal: Sort the notes"]) {
    const to = whereTo(text, ENGINE, false);
    assert.ok(to.to === "app" && to.aim === "Sort the notes" && !to.keep, text);
  }
  for (const text of ["/goal", "/goal set", "/goal pause", "/goal Drop", "/goal budget 5000"]) { const to = whereTo(text, ENGINE, false); assert.ok(to.to === "app" && to.aim === undefined, text); }
});

test("/wt and /move are done by the window: the chat goes on in another folder; while the AI works they wait", () => {
  assert.deepEqual([whereTo("/wt ideas", ENGINE, false), whereTo("/worktree", ENGINE, false)], [{ to: "move", branch: "ideas" }, { to: "move", branch: "" }]);
  assert.deepEqual([whereTo("/move ~/My letters", ENGINE, false), whereTo("/cd ../b", ENGINE, false)], [{ to: "move", folder: "~/My letters" }, { to: "move", folder: "../b" }]);
  assert.deepEqual(["/wt x", "/move x"].map((t) => whereTo(t, ENGINE, true).to), ["wait", "wait"]);
  assert.equal(whereTo("/move", ENGINE, false).to, "wait");
});

test("a command that is not offered (F93), typed, still reaches the engine", () => {
  assert.deepEqual(whereTo("/autoresearch make it faster", [], false), { to: "engine" });
  assert.deepEqual(whereTo("/ratchet", [], false), { to: "engine" });
});
