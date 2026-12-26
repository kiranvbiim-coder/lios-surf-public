import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { asList, besideModels, entryText, keyOwners, limitOf, modelTicked, offered, percentTyped, ruleChoices, ruleOf, settled, speedChoices, stepped, ticked, TOOLS, WAYS, wayOf, withEntry, withRule, withTold } from "./settingsLogic";
import { SERVICES } from "./pictureServices";

const catalog = JSON.parse(readFileSync("engineering/settings-catalog.json", "utf8")).settings as Record<string, { type: string; default: unknown; options?: string[] }>;
const folder = { path: "/work", models: ["a/b"] };

test("what is not understood stays through every change of a list", () => {
  assert.deepEqual(ticked(["x", folder], [], "y", true), ["x", folder, "y"]);
  assert.deepEqual(ticked(["x", folder, 7], [], "x", false), [folder, 7]);
  assert.deepEqual(stepped([folder, "x"], [], "x", -1), ["x", folder]);
  assert.deepEqual(modelTicked([folder, "a/b:high", "anthropic/*", "a/b"], "a/b", false), [folder, "anthropic/*"], "with and without a thinking level it is the same model");
  assert.deepEqual(modelTicked(["a/b:high"], "a/b", true), ["a/b:high"], "it is in the list already");
  assert.deepEqual(besideModels([folder, "a/b:high", "@slow"], [{ provider: "a", id: "b", name: "B", reasoning: false }]), [folder, "@slow"]);
  assert.equal(entryText(folder), "Only in /work: a/b");
  assert.throws(() => asList("broken", []), /not understand/, "a value of another kind is not written over");
});

test("what is not understood stays through every change of a record, and is not written over from inside", () => {
  const rules = { bash: "prompt", mcp__mine_x: { later: 1 }, read: " Allow " };
  assert.deepEqual(withRule(rules, "bash", ""), { mcp__mine_x: { later: 1 }, read: " Allow " });
  assert.deepEqual(withEntry({ scout: ["a/b", "c/d"] }, "task", "a/b"), { scout: ["a/b", "c/d"], task: "a/b" });
  assert.throws(() => withEntry(["x"], "a", "b"), /not understand/);
  assert.deepEqual(withTold({ odd: 3, imgur: { later: 1, album: "x" } }, "imgur", "album", ""), { odd: 3, imgur: { later: 1 } });
  assert.throws(() => withTold({ imgur: 3 }, "imgur", "album", "x"), /not understand/);
});

test("back to what holds without it takes the setting away", () => {
  const usual = catalog["compaction.methodOrder"].default;
  assert.equal(settled(stepped(stepped(null, usual, "handoff", -1), usual, "handoff", 1), usual), null);
  assert.notEqual(settled(stepped(null, usual, "handoff", -1), usual), null);
  assert.equal(settled(withRule({ bash: "deny" }, "bash", ""), catalog["tools.approval"].default), null);
  assert.equal(settled(ticked(["openai"], [], "openai", false), catalog.disabledProviders.default), null);
  assert.equal(settled(withTold({ litterbox: { ttl: "1h" } }, "litterbox", "ttl", "24h"), catalog["images.urls.options"].default), null, "the service's own default is not written either");
});

test("the order moves one place, never past an end, and the last way cannot be taken out", () => {
  const usual = ["a", "b", "c"];
  assert.deepEqual(stepped(undefined, usual, "c", -1), ["a", "c", "b"]);
  assert.deepEqual(stepped(undefined, usual, "a", 1), ["b", "a", "c"]);
  assert.deepEqual(stepped(undefined, usual, "a", -1), usual);
  assert.deepEqual(stepped(undefined, usual, "c", 1), usual);
  assert.deepEqual(usual, ["a", "b", "c"], "the default itself is not changed");
  assert.throws(() => ticked(["a"], usual, "a", false, 1), /has to stay/);
});

test("a yes without asking is shown where it is, never offered and never written", () => {
  assert.equal(ruleOf({ read: " Allow " }, "read"), "allow");
  assert.ok(ruleChoices("allow").some((c) => c.label === "Yes, without asking"));
  for (const rule of ["", "prompt", "deny", "odd"] as const) assert.ok(!ruleChoices(rule).some((c) => c.id === "allow"));
  assert.throws(() => withRule({}, "read", "allow"));
});

test("no service that must have a key is offered, and of a saved key only the owner is known", () => {
  const list = offered();
  for (const id of list) assert.ok(SERVICES[id][2].every(([, , needed]) => needed === 0), id);
  for (const id of ["imgur", "dropbox", "amazon-s3", "discord", "ssh", "backblaze-b2"]) assert.ok(!list.includes(id), id);
  for (const id of catalog["images.urls.backends"].default as string[]) assert.ok(list.includes(id), id);
  assert.deepEqual(keyOwners({ saved: true, names: ["imgur", 3] }), ["imgur"]);
  assert.deepEqual(keyOwners({ saved: true }), []);
  assert.equal(keyOwners(undefined), null); assert.equal(keyOwners({}), null);
});

test("a limit reads as the engine reads it", () => {
  assert.deepEqual(limitOf("12.5%"), { percent: 12.5 });
  assert.deepEqual(limitOf(90000), { words: "as if it held 90,000 tokens" });
  assert.deepEqual(limitOf("f90000"), { words: "at 90,000 tokens" });
  assert.deepEqual(limitOf({}), { words: "not understood here" });
  assert.equal(percentTyped(" 85 % "), "85%");
  for (const no of ["", "0", "100", "abc", "1e1", "-5"]) assert.equal(percentTyped(no), null, no);
  assert.equal(wayOf({ a: "TRUE" }, "a"), "on"); assert.equal(wayOf({ a: "@slow" }, "a"), "@slow");
});

test("the names on the screens are those of the engine this app ships", () => {
  assert.deepEqual(new Set(WAYS.map((w) => w[0])), new Set(catalog["compaction.methodOrder"].default as string[]));
  for (const id of catalog["images.urls.backends"].default as string[]) assert.ok(id in SERVICES, id);
  assert.equal(new Set(TOOLS.flatMap(([, t]) => t.map(([id]) => id))).size, TOOLS.flatMap(([, t]) => t).length);
  assert.deepEqual(speedChoices(catalog["tier.anthropic"].options!, "none").map((c) => c.id), ["none", "priority"], "no cheap one where there is none");
  assert.deepEqual(speedChoices(catalog["tier.openai"].options!, "scale").map((c) => c.id), ["none", "priority", "flex", "scale"], "one that was set elsewhere stays in sight");
});
