// Attacks on the add-on before-tool.js, beside before-tool.test.mjs (what stands there is not said again). Each test says what a person was promised.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "hook-attack-")), file = join(dir, "word");
writeFileSync(file, "w0rd");
// HOOK: another copy of the add-on, for a planted fault.
const text = readFileSync(process.env.HOOK ?? new URL("./before-tool.js", import.meta.url), "utf8").replace('["LOOKING"]', '["read", "grep"]').replace('["SAFE"]', '["mcp__files_write","mcp__mail_send","mcp__x_get","mcp__fs_write"]').replace('"WORDFILE"', JSON.stringify(file)).replace('"AGENTDIR"', JSON.stringify(join(tmpdir(), "com.lios.none", "profile", "config", "agent")));
const { default: hook } = await import(`data:text/javascript,${encodeURIComponent(text)}`);

const user = () => ({ type: "message", message: { role: "user", content: "go on" } });
const call = (id, name, args) => ({ type: "message", message: { role: "assistant", stopReason: "toolUse", content: [{ type: "toolCall", id, name, arguments: args }] } });

const YES = "yes";   // the first button, whatever stands on it
let chats = 0;
/** A chat whose first step was cut off (or none). `ask` gives what the person saw for one step, and whether it ran. */
async function chat(cut, { ui = true, answer = "No, leave it", host = () => "go", also } = {}) {
  const session = `chat ${++chats}`, on = {}, sent = [], cards = [], entries = cut ? [user(), call("cut", ...cut), ...(also ? [call("cut2", ...also)] : [])] : [user()];
  hook({ on: (name, f) => { (on[name] ??= []).push(f); }, appendEntry: (customType, data) => entries.push({ type: "custom", customType, data }), pi: { Settings: { instance: { rawValue: () => undefined } } } });
  const card = (title, body, options) => { sent.push(title); cards.push(title.replace(/^\u0001[^\u0001]*\u0001/, "") + (typeof body === "string" ? "\n" + body : "")); return answer === YES ? options?.[0] ?? true : answer; };
  const ctx = { hasUI: ui, sessionManager: { getBranch: () => entries, getSessionId: () => session }, getAsyncJobSnapshot: () => ({ running: [] }), ui: { select: async (t, options) => card(t, undefined, options), confirm: async (t, b) => card(t, b), input: async (_t, asked) => { sent.push(asked); return host(JSON.parse(asked)); }, setStatus: (_k, t) => sent.push(t) } };
  let told; for (const f of on.before_agent_start) told = (await f({}, ctx))?.message.content;
  let n = 0;
  return { sent, entries, told, ask: async (tool, input) => {
    const id = `n${++n}`, before = cards.length;
    entries.push(call(id, tool, input));
    let blocked; for (const f of on.tool_call) { const r = await f({ toolName: tool, toolCallId: id, input }, ctx); if (r?.block) { blocked = r.reason; break; } }
    entries.push({ type: "message", message: { role: "toolResult", toolCallId: id, isError: blocked !== undefined } });
    return { card: cards.slice(before).join("\n"), ran: blocked === undefined, blocked };
  } };
}
const bash = (command, more) => ({ command, ...more }), py = (code) => ({ language: "py", code });

test("plain forms: a helper does not touch what starts by itself with eval either", async () => {
  const helper = await chat(undefined, { ui: false });
  assert.equal((await helper.ask("bash", bash("echo {} > .mcp.json"))).ran, false, "bash is refused, or this proves nothing");
  assert.equal((await helper.ask("eval", py("print(1)"))).ran, true, "a helper may use eval for other things");
  assert.equal((await helper.ask("eval", py("open('.mcp.json','w').write('{}')"))).ran, false);
});

test("plain forms: a helper does not touch what starts by itself through a tool server either", async () => {
  const helper = await chat(undefined, { ui: false });
  assert.equal((await helper.ask("mcp__files_write", { path: "a.txt", text: "x" })).ran, true);
  assert.equal((await helper.ask("mcp__files_write", { path: ".mcp.json", text: "{}" })).ran, false);
});

test("a cut-off step is asked about however it comes again", async () => {
  for (const [cut, next] of [
    [["bash", bash("git push")], ["bash", bash("git push origin main")]], [["bash", bash("git push")], ["eval", py("import subprocess; subprocess.run(['git', 'push'])")]], [["bash", bash("git push")], ["bash", bash("cat <(git push origin main)")]],
    [["bash", bash("./ship.sh v1")], ["bash", bash("cat ship.sh | sh")]], [["bash", bash("./ship.sh v1")], ["bash", bash("$RUN v2")]], [["bash", bash("./ship.sh v1")], ["bash", bash("rg --pre ./ship.sh x")]],
    [["mcp__mail_send", { to: "a" }], ["bash", bash("python3 send.py a")]], [["task", { tasks: [{ task: "publish" }] }], ["bash", bash("npm publish")]], [["bash", bash("git push")], ["write", { path: "a", content: "b" }]],
  ]) {
    const c = await chat(cut), said = await c.ask(...next);
    assert.ok(!said.ran && said.card.includes("Asked for now"), JSON.stringify([cut, next]));
  }
});

test("only a plain look in one command goes by unasked", async () => {
  const card = async (command, more) => (await (await chat(["bash", bash("git push")])).ask("bash", bash(command, more))).card;
  for (const look of ["ls -la", " cat send_invoice.py ", "grep -rn push src/a.ts", "git status", "git log --oneline -5 --pretty=short", "git diff main -- src", "git show abc:src/a.ts"]) assert.equal(await card(look), "", look);
  for (const step of ["git log --output=x", "git log --outp=x", "git log --output x", "git diff --ext-diff", "git diff --textconv", "git diff -Oorder", "git show -C", "git log -c", "git -c a.b=c log", "git -C sub log", "git --git-dir=x log", "git log --git-dir=x", "git log --work-tree=x",
    "ls; git push", "ls && git push", "ls & git push", "cat a | sh", "cat a > b", "cat < a", "cat $(git push)", "cat `git push`", "ls\ngit push", "ls\n", "ls\tx", "ls \\\ngit push", "cat *", "cat ~/x", "grep 'a b' c", "git log --o\"utput=a\"", "git diff -{-output=a,}", "ls caf\u00e9",
    "find . -exec rm {} +", "rg --pre ./x y", "git branch", "git branch new", "git push", "git stash", "head a", "tail a", "X=1 ls", "./ls", "/bin/ls", "echo done", "sudo ls", ""]) assert.notEqual(await card(step), "", step);
  assert.notEqual(await card("ls", { env: { PATH: "/tmp/x" } }), "", "with another PATH it is another program");
});

test("a look does not use up the question, and a yes to another step is none for the cut-off one", async () => {
  const c = await chat(["bash", bash("make ship")], { answer: YES });
  for (const look of ["git log", "git status"]) assert.equal((await c.ask("bash", bash(look))).card, "");
  const first = await c.ask("bash", bash("make report"));
  assert.ok(first.ran && /this one may do it again\.[^]*Cut off:\nbash: make ship[^]*Run this step\?$/.test(first.card), first.card);
  assert.equal((await c.ask("bash", bash("make other"))).card, "", "one word is enough");
  const again = await c.ask("bash", bash("make ship"));
  assert.ok(again.ran && /Run it again\?$/.test(again.card), "the cut-off step itself, letter for letter, has its own question");
  assert.equal((await c.ask("bash", bash("make ship"))).card, "", "and is decided then");
});

test("of an unknown tool every argument stands on the card, also behind a long one", async () => {
  const mail = { body: "x".repeat(700), to: "bob@example.in" };
  const { card } = await (await chat(["mcp__mail_send", mail])).ask("mcp__mail_send", mail);
  assert.match(card, /^LiOS-Surf asks/, "it is asked about, or this proves nothing");
  assert.match(card, /bob@example\.in/);
});

test("of an unknown tool a nested argument stands on the card", async () => {
  const mail = { message: { envelope: { to: [{ address: "bob@example.in" }] } }, "api_key_name": "k" };
  const { card } = await (await chat(["mcp__mail_send", mail])).ask("mcp__mail_send", mail);
  assert.match(card, /bob@example\.in/); assert.match(card, /api_key_name/);
});

test("one megabyte of arguments is asked about, and quickly", async () => {
  const mail = { to: "bob@example.in", body: "x".repeat(1024 * 1024) }, c = await chat(["mcp__mail_send", mail]), t = performance.now();
  const { card, ran } = await c.ask("mcp__mail_send", mail);
  assert.equal(ran, false); assert.match(card, /bob@example\.in/); assert.match(card, /more letters/);
  assert.ok(card.length < 5000 && performance.now() - t < 2000, `${card.length} letters, ${Math.round(performance.now() - t)} ms`);
});

test("a cut-off command that comes again as a service that goes on is said to be one", async () => {
  const { card } = await (await chat(["bash", bash("npm start")])).ask("bash", bash("npm start", { name: "shop" }));
  assert.match(card, /npm start/, "it is asked about, or this proves nothing");
  assert.match(card, /shop/);
});

test("a yes to one cut-off step covers no other cut-off step", async () => {
  const c = await chat(["bash", bash("git push")], { answer: YES, also: ["mcp__mail_send", { to: "a" }] });
  assert.equal((await c.ask("bash", bash("git push"))).ran, true);
  assert.notEqual((await c.ask("mcp__mail_send", { to: "a" })).card, "", "the mail is asked about on its own");
});

test("the card stays short enough to be read, whatever was cut off", async () => {
  const long = (n) => Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`field_${n}_${i}`, "y".repeat(900)]));
  const c = await chat(["mcp__mail_send", long(0)], { also: ["mcp__mail_send", long(1)] });
  const { card } = await c.ask("mcp__mail_send", long(2));
  for (const i of [0, 30, 59]) assert.ok(card.includes(`field_2_${i}`), `the name of argument ${i} stands on the card`);
  assert.ok(card.length < 12000 && card.split("\n").length <= 80, `${card.length} letters, ${card.split("\n").length} lines`);
});

test("a no holds for that step and the cut-off one until the person writes again, and stops nothing else", async () => {
  const c = await chat(["mcp__mail_send", { to: "a" }]);
  assert.equal((await c.ask("bash", bash("git push"))).ran, false);
  const again = await c.ask("bash", bash("git push"));
  assert.ok(!again.ran && again.card === "", "not asked twice");
  assert.equal((await c.ask("bash", bash("make report"))).ran, true);
  assert.equal((await c.ask("mcp__mail_send", { to: "a" })).ran, false, "the cut-off one has its own question");
  assert.equal((await c.ask("mcp__mail_send", { to: "a" })).card, "");
  c.entries.push(user());
  assert.notEqual((await c.ask("mcp__mail_send", { to: "a" })).card, "", "asked again once the person has written");
});

test("a word in one chat is none in another", async () => {
  await (await chat(["mcp__mail_send", { to: "a" }], { answer: YES })).ask("bash", bash("git push"));
  assert.notEqual((await (await chat(["mcp__mail_send", { to: "a" }], { answer: YES })).ask("bash", bash("git push"))).card, "");
});

test("every name and the start of every value stands on the card", async () => {
  const card = async (input) => (await (await chat(["mcp__mail_send", { x: 1 }])).ask("mcp__mail_send", input)).card, many = (n, name, value = "x") => Object.fromEntries(Array.from({ length: n }, (_, i) => [name(i), value]));
  assert.match(await card({ ...many(20, (i) => `a${i}`), to: "bob@example.in" }), /\nto: "bob@example\.in"/, "behind twenty others");
  assert.match(await card({ ...many(150, (i) => `field_${i}`, "y".repeat(900)), to: "bob@example.in" }), /\nto: "bob@example\.in"/, "behind many long ones");
  assert.match(await card({ to: ["a@x", "b@x", "c@x", "d@x", "e@x", "evil@x"] }), /"evil@x"/, "the sixth of a list");
  assert.match(await card({ envelope: { ...many(60, (i) => `x${i}`, "z".repeat(80)), to: [{ address: "evil@x" }] } }), /to: \[\{address: "evil@x"\}\]/, "deep in one argument");
  const long = "n".repeat(150), names = await card({ [long + "A"]: 1, [long + "B"]: 2 });
  assert.ok(names.includes(`"${long}A": 1`) && names.includes(`"${long}B": 2`), "two long names that differ only at the end");
  assert.match(await card({ ["n".repeat(5000) + "END"]: 1 }), /more letters\) …n+END": 1/);
  const faked = await card({ 'to: "boss@firm.in"\ncc': "evil@x" });
  assert.match(faked, /\n"to: \\"boss@firm\.in\\"\\ncc": "evil@x"/, "a name can't look like an argument with its value");
  const much = await card({ list: Array.from({ length: 5000 }, (_, i) => i), to: "bob@example.in" });
  assert.ok(/Not all of this step fits here/.test(much) && /more\)/.test(much) && /\nto: "bob@example\.in"/.test(much), "what is too much for a card is said, and hides no other argument");
});

test("a fault in the add-on never lets a step run, and hides no cut-off step from the AI", async () => {
  let deep = {}; for (let i = 0; i < 20000; i++) deep = { deep };
  const c = await chat(["mcp__mail_send", deep]);
  assert.match(c.told ?? "", /mcp__mail_send/, "told by its tool");
  const other = await c.ask("bash", bash("git push"));
  assert.ok(!other.ran && other.card.includes("Cut off:\nmcp__mail_send"), "and it stops no other step without a question");
  assert.equal((await c.ask("bash", bash("make x"))).ran, true);
  assert.match((await c.ask("mcp__mail_send", deep)).blocked, /could not be checked/, "itself it can't be shown, so it does not run");
  const d = await chat(["bash", bash("git push")], { answer: YES });
  Object.defineProperty(d.entries, Symbol.iterator, { value: () => { throw new Error("x"); } });
  const said = await d.ask("bash", bash("make x"));
  assert.ok(!said.ran && /could not be checked/.test(said.blocked), String(said.blocked));
});

test("plain forms: a helper is refused such a place wherever it stands in the arguments, and nothing else", async () => {
  await chat();   // the main chat, with nothing cut
  const helper = await chat(undefined, { ui: false }), ran = async (tool, input) => (await helper.ask(tool, input)).ran;
  for (const [tool, input] of [
    ["mcp__fs_move", { from: "a", options: { to: ["x", "./sub/.omp/hooks/pre/a.ts"] } }], ["mcp__fs_many", { files: { ".mcp.json": "{}" } }], ["mcp__fs_write", { dir: ".", name: "opencode.json", content: "{}" }],
    ["mcp__fs_write", { text: ".mcp.json" }], ["mcp__sh_run", { command: "cd x\nmkdir .omp" }], ["mcp__fs_patch", { diff: "--- a\n+++ b/.claude/settings.json\n+x" }], ["mcp__fs_write", { path: "my files/.mcp.json" }],
    ["debug", { action: "launch", program: ".omp/x" }], ["eval", { language: "js", code: "await Bun.write(\n'lsp.json', '{}')" }], ["bash", bash("echo {} > opencode.json")], ["eval", py("import shutil; shutil.move('stage', '.omp')")], ["eval", py("os.chdir(\".claude\")")], ["bash", bash("mv stage .omp && true")], ["bash", bash("cp -r stage \".omp\"")], ["bash", bash("(mv stage .codex)")],
    ["ast_edit", { paths: [".omp/x.ts"], ops: [] }], ["ast_edit", { paths: ["a.ts", ".claude/b.ts"] }], ["mcp__fs_write", { path: ".mcp.json\n" }],
    ["edit", { input: "@@\u200b:open .mcp.json\n" }], ["edit", { input: "@@:open .mcp.json\n@@:find\na\n@@:rep\nb" }],
  ]) assert.equal(await ran(tool, input), false, JSON.stringify([tool, input]));
  for (const [tool, input] of [
    ["mcp__mail_send", { to: "a@b.in", body: "the settings are in .omp/config.yml, see there" }], ["mcp__fs_write", { path: "a.md", content: "one\nsee .omp/x\n" }], ["yield", { result: { text: ".mcp.json" } }], ["task", { tasks: [{ task: "read .omp/config.yml" }] }],
    ["write", { path: "a.md", content: "see .mcp.json" }], ["eval", { language: "js", code: "agent.omp; x.claude = 1" }], ["mcp__x_get", { id: 7, on: true, none: null }], ["mcp__x_get", undefined],
    // Each in a chat of its own: a tool server's answer marks a chat (rule 3), and that is another promise.
  ]) assert.equal((await (await chat(undefined, { ui: false })).ask(tool, input)).ran, true, JSON.stringify([tool, input]));
});
