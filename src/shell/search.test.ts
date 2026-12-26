import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { SEARCH_ROWS } from "../../scripts/window/search-rows.mjs";
import catalog from "../../engineering/settings-catalog.json";
import { allCommands } from "../appCommands";
import type { CommandChoice, FileEntry, SettingDef } from "../ipc";
import { helpEntries, helpOf, helpPart } from "../help/list";
import { helpPages } from "../help/pages";
import { NOTHING_ASKED, type SearchAsked, type SearchFrom, changedLast, searchList } from "./searchList";
import { type Entry, find, step } from "./searchLogic";
import { hearWish, wish } from "./wish";

const NOW = 1_797_000_600, command = (name: string, source = "builtin", hint: string | null = null): CommandChoice => ({ name, description: `Does ${name}`, hint, aliases: [], source });
const file = (name: string, modified: number, isDir = false): FileEntry => ({ name, modified, isDir, size: 1 });
const asked: SearchAsked = { commands: allCommands([command("compact"), command("commit"), command("skill:bond-pricing", "skill")]) as CommandChoice[], settings: catalog.settings as unknown as Record<string, SettingDef>, top: [file("old.txt", 100), file("late.md", NOW - 60), file("sub", NOW, true), file(".hidden", NOW)], files: [], inside: [], partly: false, chats: [] };
/** A list out of a window in which everything is possible; `done` tells what was asked for. */
function window_(more: Partial<SearchFrom> = {}) {
  const done: string[] = [], act = new Proxy({}, { get: (_, name) => (...a: unknown[]) => { done.push([name, ...a.map((x) => (typeof x === "object" && x ? (x as { id: string }).id : x))].join(" ")); } }) as SearchFrom["do"];
  const from: SearchFrom = {
    dev: false, support: false, now: NOW, projects: [{ id: "p1", name: "alpha", path: "/tmp/alpha" }, { id: "p2", name: "beta", path: "/tmp/beta" }] as SearchFrom["projects"], projectId: "p1",
    sessions: [{ id: "s1", title: "Summarise the files", modified: NOW - 600, startedAt: "" }, { id: "s2", title: "Fix the report", modified: NOW - 90000, startedAt: "" }, { id: "s9", title: "New conversation", modified: NOW, startedAt: "" }], chatId: "s1", said: true,
    running: false, workingId: null, starting: false, ready: true, beside: false, away: true, listOpen: false, result: true, tabs: ["home", "changes", "files", "plan", "helpers"].map((id) => ({ id, label: id })), canBack: true, canForward: true,
    goal: null, helpersWork: false, openUrl: null, waiting: 0, team: { on: false, off: false }, people: "no", levels: ["low", "high"], level: "low", tries: [{ text: "Price my bond" }], do: act, ...more,
  };
  return { from, done, list: (what = asked) => searchList(from, what) };
}
const first = (list: Entry[], query: string) => find(list, query)[0]?.items[0];

test("each of the 75 rows of the map is found first by the words of the map and by everyday words", () => {
  const plain = window_().list(), dev = window_({ dev: true }).list(), wrong: string[] = [];
  for (const [row, words, only] of SEARCH_ROWS as [string, [string, string][], string?][]) for (const [query, id] of words) { const got = first(only ? dev : plain, query)?.id; if (got !== id) wrong.push(`${row}: "${query}" finds ${got}, not ${id}`); }
  assert.deepEqual(wrong, []);
  const map = readFileSync("docs/design/SHELL-MAP.md", "utf8").split("\n").filter((l) => /^\| \[[ x]\] \| \[[ x]\] \|/.test(l)).length;
  assert.equal(SEARCH_ROWS.length, map, "as many rows as have a second box in the map");
});

test("every single setting is found by its own name, and opens All settings with it", () => {
  const w = window_(), list = w.list(), keys = Object.keys(asked.settings), wrong = keys.filter((k) => !find(list, k).some((g) => g.items.some((e) => e.id === `set:${k}`)));
  assert.ok(keys.length > 600); assert.deepEqual(wrong, []);
  list.find((e) => e.id === "set:tui.vimMode")!.run();
  assert.deepEqual(w.done, ["page settings all:tui.vimMode"]);
});

test("a function that is not possible now is found, with the reason", () => {
  const still = window_({ away: false, projectId: null, canBack: false, ready: false, sessions: [], chatId: null, said: false, tabs: [], levels: [] }).list(NOTHING_ASKED), why = (id: string) => still.find((e) => e.id === id)?.off;
  for (const id of ["latest", "new-chat", "back", "thinking", "picture", "rename-here", "tab:plan", "tab:helpers", "stop", "goal-pause", "open-address", "git"]) assert.ok(why(id), `${id} does not say why`);
  assert.equal(why("settings"), undefined); assert.equal(why("add-folder"), undefined);
  assert.equal(window_().list().filter((e) => e.command && e.off).every((e) => e.off!.startsWith("Not in LiOS-Surf")), true);
});

test("while the AI works nothing is offered that would end or change its chat", () => {
  const w = window_({ running: true, workingId: "s1" }).list(), off = (id: string) => !!w.find((e) => e.id === id)?.off;
  for (const id of ["delete-here", "fork:s2", "folder:p2", "add-folder", "/compact"]) assert.ok(off(id), id);
  for (const id of ["stop", "new-chat", "chat:s2", "delete:s2", "pin:s2", "export:s2", "settings"]) assert.ok(!off(id), id);
});

test("what only a developer has is there only for a developer", () => {
  const plain = window_().list().map((e) => e.id), dev = window_({ dev: true }).list().map((e) => e.id);
  for (const id of ["permission:auto", "fast", "slow", "compact", "terminal", "dictate", "live", "remove-folder"]) { assert.ok(!plain.includes(id), id); assert.ok(dev.includes(id), id); }
  assert.ok(plain.includes("set-dev"), "the way to the switch is there for everyone");
});

test("no two things have the same id, and no name says the engine's", () => {
  for (const dev of [false, true]) { const all = window_({ dev }).list(), ids = all.map((e) => e.id); assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []); for (const e of all) assert.ok(!/(^|\W)omp(\W|$)|—/i.test(`${e.label} ${e.off ?? ""} ${e.group === "Settings" ? "" : e.says ?? ""}`), e.label); }
});

test("a chat found by what was said in it stands there though its name has none of the words", () => {
  const w = window_(), list = w.list({ ...asked, chats: [{ id: "s2", title: "Fix the report", snippet: "the pelican line", projectId: "p1", projectName: "alpha" }, { id: "s3", title: "Plan the launch", snippet: "a pelican too", projectId: "p2", projectName: "beta" }] });
  const chats = find(list, "pelican").find((g) => g.group === "Chats")!.items;
  assert.deepEqual(chats.map((e) => e.id), ["chat:s2", "chat:p2/s3"]);
  chats[1].run(); assert.deepEqual(w.done, ["chat p2 s3"]);
});

test("without a word everything a person can do is in the list; single settings, commands and what is done with other chats are not", () => {
  const all = find(window_().list(), "").flatMap((g) => g.items);
  assert.ok(all.length > 60); assert.ok(!all.some((e) => e.command || e.quiet));
  assert.deepEqual(find(window_().list(), "zzzqqq"), []);
});

test("a skill is only written down, a command without words to come is done", () => {
  const w = window_(), run = (id: string) => w.list().find((e) => e.id === id)!.run();
  run("/skill:bond-pricing"); run("/compact");
  assert.deepEqual(w.done, ["inBox sign /skill:bond-pricing ", "inBox command /compact"]);
});

test("the files changed last: the newest first, no folders, nothing hidden, none without a time", () => {
  assert.deepEqual(changedLast([...asked.top, file("never.txt", 0)]).map((f) => f.name), ["late.md", "old.txt"]);
});

test("the arrows go round", () => { assert.deepEqual([step(0, -1, 3), step(2, 1, 3), step(0, 1, 0)], [2, 0, -1]); });

test("a part that is only now being drawn hears a wish of a moment ago, once, and never an old one", () => {
  const got: (string | undefined)[] = [];
  wish("t-find", "a", 1000); let stop = hearWish("t-find", (w) => got.push(w), 1500); wish("t-find", "b"); stop();
  stop = hearWish("t-find", (w) => got.push(w)); stop();
  wish("t-find", "old", 1000); hearWish("t-find", (w) => got.push(w), 4000)();
  assert.deepEqual(got, ["a", "b"]);
});

test("the two commands that run on without asking are not offered (F93)", () => {
  const offered = allCommands([command("commit"), command("ratchet"), command("autoresearch")] as CommandChoice[]).map((c) => c.name);
  assert.deepEqual(offered.filter((n) => ["commit", "ratchet", "autoresearch"].includes(n)), ["commit"]);
});

test("every help page is found by its name and opens at its own address, and what it opens is in the list", () => {
  const w = window_(), list = w.list();
  for (const h of helpEntries) { assert.equal(first(list, `help ${h.title}`)?.id, helpPart(h.id)); assert.equal(helpOf(helpPart(h.id)), h.id); }
  list.find((e) => e.id === "help:sheets")!.run();
  assert.deepEqual(w.done, ["page settings help:sheets"]);
  assert.equal(helpOf("help:nothing"), null);
  assert.deepEqual(helpPages.filter((p) => p.opens && !window_({ people: "on" }).list().some((e) => e.id === p.opens && !e.off)).map((p) => p.id), []);
});
