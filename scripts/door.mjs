#!/usr/bin/env node
// E2, one door (docs/E2-ONE-DOOR.md): every entry of the search list says what it is for the engine. Builds the list as a window in which everything is possible would, prints how many
// there are of each kind and what stays the person's and why, and stops at an entry without a known kind, a `changes` without its way back or a `person` without a reason.
//   node scripts/door.mjs
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const entry = `
import catalog from "./engineering/settings-catalog.json";
import { allCommands } from "./src/appCommands";
import { searchList, NOTHING_ASKED } from "./src/shell/searchList";
export function lists() {
  const command = (name, source = "builtin") => ({ name, description: name, hint: null, aliases: [], source });
  const asked = { ...NOTHING_ASKED, commands: allCommands([command("compact"), command("skill:x", "skill")]), settings: catalog.settings, top: [{ name: "a.txt", modified: 1, isDir: false, size: 1 }] };
  const act = new Proxy({}, { get: () => () => {} });
  const from = {
    support: false, now: 1797000600, projects: [{ id: "p1", name: "a", path: "/a" }, { id: "p2", name: "b", path: "/b" }], projectId: "p1",
    sessions: [{ id: "s1", title: "One", modified: 1797000000, startedAt: "" }, { id: "s2", title: "Two", modified: 1797000000, startedAt: "" }], chatId: "s1", said: true,
    running: false, workingId: null, starting: false, ready: true, beside: false, away: true, listOpen: false, result: true, tabs: ["home", "changes", "files", "plan", "helpers"].map((id) => ({ id, label: id })), canBack: true, canForward: true,
    goal: null, helpersWork: false, openUrl: "https://example.org", waiting: 1, team: { on: true, off: false }, people: "yes", levels: ["low", "high"], level: "low", tries: [{ text: "Try" }], do: act,
  };
  return [false, true].flatMap((dev) => searchList({ ...from, dev }, asked));
}`;
const out = await build({ stdin: { contents: entry, resolveDir: root, loader: "js" }, bundle: true, write: false, platform: "node", format: "esm", jsx: "automatic", define: { __SUPPORT_TERMINAL__: "false" }, loader: { ".css": "empty", ".jpg": "empty", ".png": "empty", ".svg": "empty" }, logLevel: "error", banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" } });
const file = join(root, ".ui-test-door.mjs");
const { writeFileSync, rmSync } = await import("node:fs");
writeFileSync(file, out.outputFiles[0].text);
let all;
try { all = (await import(file)).lists(); } finally { rmSync(file, { force: true }); }

const entries = [...new Map(all.map((e) => [e.id, e])).values()], kinds = ["opens", "changes", "asks", "person"], red = [];
for (const e of entries) {
  if (!kinds.includes(e.engine)) red.push(`${e.id}: no known kind (${e.engine ?? "none"})`);
  if (e.engine === "changes" && typeof e.change !== "function") red.push(`${e.id}: changes, without its way back`);
  if (e.engine === "person" && !e.why) red.push(`${e.id}: the person's, without a reason`);
}
// Entries made from data this list has none of (jobs, team documents and rooms) are read in the source: each `add(` there names a kind.
const source = readFileSync(join(root, "src/shell/searchList.ts"), "utf8");
if (!/more: [^\n]*engine: Entry\["engine"\]/.test(source)) red.push("searchList.ts: `add` no longer requires the kind, so a new entry would compile without one");

console.log(`${entries.length} entries: ${kinds.map((k) => `${entries.filter((e) => e.engine === k).length} ${k}`).join(", ")}`);
const person = entries.filter((e) => e.engine === "person");
for (const why of [...new Set(person.map((e) => e.why ?? "NO REASON"))]) { const mine = person.filter((e) => (e.why ?? "NO REASON") === why); console.log(`the person's, ${why}: ${mine.length > 8 ? `${mine.slice(0, 8).map((e) => e.id).join(", ")} and ${mine.length - 8} more` : mine.map((e) => e.id).join(", ")}`); }
if (red.length) { console.error(red.join("\n")); process.exit(1); }
console.log("OK: every entry has its kind");
