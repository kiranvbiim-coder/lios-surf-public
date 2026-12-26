import { test } from "node:test";
import assert from "node:assert/strict";
import { appAction, appCommandChoices, appCommandFor, bareCommand, exportCommand } from "./appCommands";

test("the screens that list and run the engine's own commands are open to everyone", () => {
  for (const name of ["skills", "extensions"]) {
    assert.deepEqual(appAction(name), { kind: "screen", tab: name });
    assert.equal(appCommandChoices().some((c) => c.name === name), true);
  }
  for (const name of ["git", "modules", "mcp", "settings", "tree"]) assert.notEqual(appAction(name), null, name);
});

test("a command that has a screen of its own opens it even when the engine lists a command of the same name (/mcp over rpc only prints a help text)", () => {
  const engine = [{ name: "mcp", source: "builtin" }, { name: "skills", source: "builtin" }, { name: "compact", source: "builtin" }];
  assert.deepEqual(appCommandFor("mcp", engine), { kind: "screen", tab: "mcp" });
  assert.deepEqual(appCommandFor("skills", engine), { kind: "screen", tab: "skills" });
  // Bare /model opens the list of models; with a name after it the engine switches itself.
  assert.deepEqual(appCommandFor("model", [{ name: "model", source: "builtin" }]), { kind: "screen", tab: "model" });
  assert.equal(bareCommand("/model anthropic/claude"), null);
  // A name the app only borrows for a tab of More: the engine's own command still runs when it has one.
  assert.equal(appCommandFor("queue", [{ name: "queue", source: "builtin" }]), null);
  assert.deepEqual(appCommandFor("queue", []), { kind: "screen", tab: "Queue" });
  assert.equal(appCommandFor("compact", engine), null);
});

test("/export and /share are never left for the engine, whatever is typed after them", () => {
  for (const typed of ["/export", " /export ", "/Export", "/export:page.html", "/export --themes\tpage.html"]) assert.equal(exportCommand(typed)?.name, "export", typed);
  assert.equal(exportCommand("/export my page.html")?.place, "my page.html");
  assert.equal(exportCommand("/share")?.name, "share");
  for (const other of ["/exports", "/skill:export", "how do I /export this", "/sharepoint"]) assert.equal(exportCommand(other), null, other);
});
