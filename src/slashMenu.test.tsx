import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MENU_ROWS, rankCommandsPage } from "./rank";
import { SlashMenu } from "./SlashMenu";
import type { CommandChoice } from "./ipc";

const cmd = (name: string, source: string | null = null, description = `Does ${name}`): CommandChoice => ({ name, description, hint: null, aliases: [], source });
const app = ["settings", "model", "compact", "git", "skills", "new", "setup", "security", "goal", "vibe"].map((n) => cmd(n, "app"));
const skills = Array.from({ length: 1900 }, (_, i) => cmd(`skill:s${i.toString(36)}-${["audit", "draft", "review", "build"][i % 4]}`, "skill"));
const others = Array.from({ length: 309 }, (_, i) => cmd(`cmd-${i}`, "extension"));
const all = [...app, ...skills, ...others]; // 2219

test("2219 commands: opening and every keystroke rank in under 100 ms and keep about 30 rows", () => {
  assert.equal(all.length, 2219);
  for (const q of ["", "s", "se", "set", "skill:s1", "audit", "zzzz"]) {
    const t = performance.now();
    const page = rankCommandsPage(all, q);
    const ms = performance.now() - t;
    assert.ok(ms < 100, `"${q}" took ${ms.toFixed(1)} ms`);
    assert.ok(page.items.length <= MENU_ROWS, `"${q}" gave ${page.items.length} rows`);
  }
});

test("a bare slash lists the app's own commands first, in the terminal's order, and counts what is left", () => {
  const page = rankCommandsPage(all, "");
  assert.deepEqual(page.items.slice(0, 4).map((c) => c.name), ["settings", "security", "setup", "vibe"]);
  assert.equal(page.items.length, MENU_ROWS);
  assert.equal(page.more, 10 + 309 + 1 - MENU_ROWS, "all the skills are one row");
  assert.deepEqual([page.items.at(-1)?.name, page.items.at(-1)?.description], ["skill:", "1900 skills"], "and that row is always in sight, after the commands");
});

test("typing narrows the list: prefix before substring, and the 'more' count follows", () => {
  const page = rankCommandsPage(all, "set");
  assert.deepEqual(page.items.slice(0, 2).map((c) => c.name), ["settings", "setup"]);
  const none = rankCommandsPage(all, "zzzz");
  assert.deepEqual([none.items.length, none.more], [0, 0]);
  const aud = rankCommandsPage(all, "audit");
  assert.equal(aud.items.length, MENU_ROWS);
  assert.equal(aud.more, 475 - MENU_ROWS);
});

test("the menu renders under 100 elements for 2219 commands, each row labelled '/name description', with a keep-typing row", () => {
  const page = rankCommandsPage(all, "");
  const rows = page.items.map((c) => ({ key: c.name, label: `/${c.name}`, hint: c.hint, desc: c.description }));
  const html = renderToStaticMarkup(<SlashMenu title="Commands" rows={rows} highlight={0} more={page.more} onPick={() => {}} />);
  const elements = (html.match(/<[a-z]/g) ?? []).length;
  assert.ok(elements < 100, `${elements} elements`);
  assert.match(html, /aria-label="\/settings Does settings"/);
  assert.equal((html.match(/role="option"/g) ?? []).length, MENU_ROWS);
  assert.match(html, /290 more, keep typing/);
  assert.equal(renderToStaticMarkup(<SlashMenu title="Commands" rows={rows} highlight={0} more={0} onPick={() => {}} />).includes("keep typing"), false);
});

const lib = ["analyzing-anti-trust-risk", "job-story-writer", "research-last30days", "commit-notes", "board-minutes"].map((n) => cmd(`skill:${n}`, "skill"));
const names = (q: string) => rankCommandsPage([...app, cmd("jobs"), cmd("commit"), cmd("skillful"), ...lib], q).items.map((c) => c.name);

test("skills stay one row until /skill: is typed, which lists them in the engine's order", () => {
  for (const q of ["s", "sk", "skill"]) { const got = names(q); assert.ok(got.includes("skill:") && !got.some((n) => n.length > 6 && n.startsWith("skill:")), `${q}: ${got}`); }
  assert.deepEqual(names("skill"), ["skills", "skillful", "skill:"], "commands first");
  assert.deepEqual(names("skill:"), lib.map((c) => c.name));
  assert.equal(names("skill:last")[0], "skill:research-last30days");
});

test("a word finds the skills whose name, or a word of it, starts so, but never ahead of a command that starts so", () => {
  assert.deepEqual(names("board"), ["skill:board-minutes"]);
  assert.deepEqual(names("last30"), ["skill:research-last30days"]);
  assert.deepEqual(names("job"), ["jobs"], "a command that starts with it keeps the menu to commands");
  assert.deepEqual(names("commit"), ["commit"]);
  assert.deepEqual(names("rust-risk"), [], "the middle of a word is no match");
});
