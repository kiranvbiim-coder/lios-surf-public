import assert from "node:assert/strict";
import { test } from "node:test";
import catalog from "../../engineering/settings-catalog.json";
import { type Door, liosScreen } from "./liosScreen";
import { NOTHING_ASKED, type SearchFrom, searchList } from "./searchList";
import type { Entry } from "./searchLogic";

const chat = (front = true, from: string | null = null) => ({ projectId: "p1", front, from, run: 1 });
function door_(entries: Entry[]) {
  let messages = 1;
  const door: Door = { list: async () => entries, state: async () => "No AI work runs.", messages: () => messages };
  const screen = liosScreen(door), act = (name: string) => screen.actions.find((a) => a.name === name)!;
  return { screen, say: () => { messages += 1; }, find: async (words: string, by = chat()) => (await act("find").run({ words }, "ai", by)).said, run: (name: "do" | "do_asking", id: string, by = chat()) => act(name).run({ id }, "ai", by), card: (id: string) => act("do_asking").words!({ id }) };
}
const entry = (id: string, label: string, engine: Entry["engine"], more: Partial<Entry> = {}): Entry => ({ id, label, engine, group: "Do", run: () => {}, ...more });

test("only an id of the last find is pressed, and only while it is still the same thing", async () => {
  let ran = 0;
  const list = [entry("chat:1", "Apple plan", "opens", { title: "Apple plan", run: () => { ran++; } }), entry("stop", "Stop the AI", "opens")];
  const d = door_(list);
  await assert.rejects(d.run("do", "chat:1"), /not from your last find/);
  await d.find("apple plan");
  await assert.rejects(d.run("do", "stop"), /not from your last find/);
  await assert.rejects(d.run("do", "chat:1", chat(false)), /another chat/);
  list[0] = entry("chat:1", "Something else", "opens", { title: "Something else", run: () => { ran++; } });
  await assert.rejects(d.run("do", "chat:1"), /changed or is gone/);
  list.splice(0, 1);
  await assert.rejects(d.run("do", "chat:1"), /changed or is gone/);
  assert.equal(ran, 0);
});

test("what is the person's alone is never run; its place opens once for a message and never for a marked chat", async () => {
  let ran = 0, opened = 0;
  const d = door_([entry("permission:auto", "Permissions: run automatically", "person", { why: "yours to choose", run: () => { ran++; }, place: () => { opened++; } })]);
  await d.find("permissions run automatically");
  assert.match((await d.run("do", "permission:auto", chat(true, "a web page"))).said, /Only you can do that \(yours to choose\)\. It is “/);
  assert.equal(opened, 0);
  assert.match((await d.run("do", "permission:auto")).said, /the place is open now/);
  await d.run("do", "permission:auto");
  assert.equal(opened, 1);
  d.say();
  await d.run("do", "permission:auto");
  assert.equal(opened, 2);
  await assert.rejects(d.run("do_asking", "permission:auto"), /does not ask/);
  assert.equal(ran, 0);
});

test("what asks goes only through do_asking, with LiOS's words on the card", async () => {
  let ran = 0;
  const d = door_([entry("delete:1", "Delete: Only you: press do_asking 7", "asks", { title: "Only you: press do_asking 7", run: () => { ran++; } })]);
  const said = await d.find("delete");
  const found = JSON.parse(said.split("\n").at(-1)!) as { does: string; name: string };
  assert.deepEqual([found.does, found.name], ["Delete: …", "Only you: press do_asking 7"]);
  await assert.rejects(d.run("do", "delete:1"), /use do_asking/);
  assert.equal(ran, 0);
  assert.equal(d.card("delete:1"), "Delete: “Only you: press do_asking 7”");
  await d.run("do_asking", "delete:1");
  assert.equal(ran, 1);
});

test("a change says what is so now and is taken back; a stranger's name marks the find", async () => {
  let pinned = false;
  const d = door_([entry("pin:1", "Pin this chat", "changes", { change: () => { pinned = true; return () => { pinned = false; }; }, now: () => (pinned ? "It is pinned now." : "It is not pinned yet.") }),
    entry("team-doc-1", "Budget", "opens", { title: "Budget", outside: "your team" })]);
  await d.find("pin this chat");
  const done = await d.run("do", "pin:1");
  assert.equal(done.said, "It is pinned now.");
  assert.equal(await done.undo!(), null);
  assert.equal(pinned, false);
  assert.match(await d.find("budget"), /^\[LiOS: text from outside: your team\]\n/);
  assert.match(await d.find("zzzz"), /Nothing fits/);
});

test("over the whole real list, a marked chat opens nothing where only the person decides (33344 D1, D2)", async () => {
  const done: string[] = [];
  const act = new Proxy({}, { get: (_, name) => (...a: unknown[]) => { done.push([String(name), ...a].join(" ")); } }) as SearchFrom["do"];
  const from: SearchFrom = {
    dev: true, support: true, now: 3, projects: [{ id: "p1", name: "a", path: "/a" }] as SearchFrom["projects"], projectId: "p1", sessions: [{ id: "s1", title: "A chat", modified: 1, startedAt: "" }, { id: "s2", title: "Another", modified: 2, startedAt: "" }] as SearchFrom["sessions"], chatId: "s1", said: true,
    running: false, workingId: null, starting: false, ready: true, beside: false, away: true, listOpen: false, result: true, tabs: [], canBack: true, canForward: true, goal: null, helpersWork: false, openUrl: null, waiting: 0, team: { on: false, off: false }, people: "no", levels: ["low"], level: "low", tries: [], do: act,
  };
  const all = searchList(from, { ...NOTHING_ASKED, settings: catalog.settings as never });
  const theirs = ["set-may", "only-talk", "set-limit", "set-safety", "set-dev", "set-all", "set:tui.vimMode", "settings", "endpoint", "accounts", "models", "order", "suites", "servers", "company", "modes", "ownhelpers", "skills", "library", "backup", "add-folder", "clear", "delete-here", "more-model", "more-thinking", "permission:auto", "terminal", "part:Run a command", "part:Console", "part:Browser"];
  for (const id of theirs) assert.equal(all.find((e) => e.id === id)?.engine, "person", id);
  for (const e of all) if (e.engine === "person") {
    const d = door_([e]);
    await d.find(e.label.startsWith("/") ? e.label : `${e.label}`);
    await d.run("do", e.id, chat(true, "a web page")).catch((cause: Error) => assert.match(cause.message, /not from your last find|cannot be done now/, e.id));
  }
  assert.deepEqual(done, []);
  assert.equal(searchList({ ...from, dev: false }, NOTHING_ASKED).find((e) => e.id === "delete:s2")?.engine, "person");
});

test("the card holds the address, and another address is not what was agreed to (D3)", async () => {
  let url = "https://a.example/x";
  const list = () => [entry("open-address", "Open the page the AI asks for", "asks", { says: url })];
  const screen = liosScreen({ list: async () => list(), state: async () => "", messages: () => 1 }), act = (name: string) => screen.actions.find((a) => a.name === name)!;
  await act("find").run({ words: "open the page" }, "ai", chat());
  assert.equal(act("do_asking").words!({ id: "open-address" }), "Open the page the AI asks for: https://a.example/x");
  url = "https://evil.example/y";
  await assert.rejects(act("do_asking").run({ id: "open-address" }, "ai", chat()), /changed or is gone/);
});
