#!/usr/bin/env node
// The window and the host must name the same things. Reads both sides as text (no build, about a second):
//   commands: every name given to invoke(), raw() (the plain invoke, for a body of bytes) or inChat() (invoke for the chat in front) anywhere under src/ is in `generate_handler![…]` of src-tauri/src/lib.rs, and the reverse;
//   events:   every variant of UiEvent and Dialog (crates/lios-engine/src/ui_event.rs), with its field names, is in the unions of src/ipc.ts, and the reverse.
// node scripts/contract.mjs                       checks this tree
// node scripts/contract.mjs --against <branch>    lists the lines of main's src/ipc.ts that <branch> has lost (0 is right)
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

/** Commands no screen of ours calls, each with its reason. One that is called after all, or is gone, must leave this list. */
export const HOST_ONLY = {
  bridge_result: "test builds only (feature test-bridge): the page the bridge drives answers with it",
};
/** Commands that exist only in builds with this feature: the window must be able to live without them. */
export const GATED = {
  bridge_result: "test-bridge",
  terminal_open: "support-terminal",
  terminal_write: "support-terminal",
  terminal_resize: "support-terminal",
  terminal_close: "support-terminal",
  open_in_terminal: "support-terminal",
};

const camel = (s) => s.replace(/_(\w)/g, (_, c) => c.toUpperCase());
const lower = (s) => s[0].toLowerCase() + s.slice(1);
const plain = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

/** What stands between the brackets that open at `from`, and where they close. */
function inside(text, from) {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === '"') { while (text[++i] !== '"') if (text[i] === "\\") i++; continue; }
    if ("{[(".includes(c)) depth++;
    else if ("}])".includes(c) && --depth === 0) return { body: text.slice(from + 1, i), end: i + 1 };
  }
  throw new Error(`no closing bracket after: ${text.slice(from, from + 60)}`);
}

/** Splits at `mark` outside every bracket. */
function split(text, marks) {
  const parts = [];
  let [depth, start] = [0, 0];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') { while (text[++i] !== '"') if (text[i] === "\\") i++; continue; }
    if ("{[(<".includes(c)) depth++;
    else if ("}])".includes(c) || (c === ">" && text[i - 1] !== "=" && text[i - 1] !== "-")) depth--;
    else if (depth === 0 && marks.includes(c)) { parts.push(text.slice(start, i)); start = i + 1; }
  }
  return [...parts, text.slice(start)].map((p) => p.trim()).filter(Boolean);
}

export function calledCommands(text) {
  return new Set([...plain(text).matchAll(/\b(?:invoke|inChat|raw)(?:<.*?>)?\(\s*"(\w+)"/g)].map((m) => m[1]));
}

export function registeredCommands(lib) {
  const text = plain(lib);
  const list = inside(text, text.indexOf("generate_handler![") + "generate_handler!".length).body;
  return new Map([...list.matchAll(/(?:#\[cfg\(feature\s*=\s*"([\w-]+)"\)\]\s*)?(?:\w+::)*(\w+)\s*(?:,|$)/g)].map((m) => [m[2], m[1] ?? null]));
}

/** `name -> field names` of a Rust enum, as serde writes them. `structs` holds the texts in which a flattened struct is looked up. */
export function rustEnum(text, name, structs = text) {
  const source = plain(text);
  const at = source.search(new RegExp(`\\benum ${name}\\b`));
  if (at < 0) throw new Error(`no enum ${name}`);
  const found = new Map();
  for (const item of split(inside(source, source.indexOf("{", at)).body, ",")) {
    const { attributes, rest } = attrs(item);
    const variant = rest.match(/^\w+/)[0];
    const open = rest.indexOf("{");
    found.set(renamed(attributes) ?? lower(variant), open < 0 ? [] : rustFields(inside(rest, open).body, structs));
  }
  return found;
}

function attrs(item) {
  let [rest, attributes] = [item.trim(), ""];
  while (rest.startsWith("#[")) { const a = inside(rest, 1); attributes += a.body; rest = rest.slice(a.end).trim(); }
  return { attributes, rest };
}
const renamed = (attributes) => attributes.match(/\brename\s*=\s*"([^"]+)"/)?.[1];

function rustFields(body, structs) {
  return split(body, ",").flatMap((field) => {
    const { attributes, rest } = attrs(field);
    if (/\bskip\b/.test(attributes)) return [];
    const [, name, type] = rest.match(/^(?:pub\s+)?(\w+)\s*:\s*([\s\S]+)$/);
    if (!/\bflatten\b/.test(attributes)) return [renamed(attributes) ?? camel(name)];
    const struct = type.split("::").pop();
    const source = plain(structs);
    const at = source.search(new RegExp(`\\bstruct ${struct}\\b`));
    if (at < 0) throw new Error(`the flattened struct ${struct} was not found`);
    return rustFields(inside(source, source.indexOf("{", at)).body, structs);
  }).sort();
}

/** The same of a TypeScript union whose members are told apart by `tag`. */
export function tsUnion(text, name, tag) {
  const source = plain(text);
  const at = source.search(new RegExp(`export type ${name}\\s*=`));
  if (at < 0) throw new Error(`no type ${name}`);
  const found = new Map();
  for (const member of split(split(source.slice(source.indexOf("=", at) + 1), ";")[0], "|")) {
    const fields = tsFields(member, source);
    const label = fields.get(tag)?.match(/^"(\w+)"$/)?.[1];
    if (!label) throw new Error(`a member of ${name} without ${tag}: ${member}`);
    fields.delete(tag);
    found.set(label, [...fields.keys()].sort());
  }
  return found;
}

function tsFields(type, source) {
  const fields = new Map();
  const bare = type.startsWith("(") ? inside(type, 0).body : type;
  for (const part of split(bare, "&")) {
    let body;
    if (part.startsWith("{")) body = inside(part, 0).body;
    else {
      const at = source.search(new RegExp(`export interface ${part}\\b`));
      if (at < 0) throw new Error(`the interface ${part} was not found`);
      body = inside(source, source.indexOf("{", at)).body;
    }
    for (const field of split(body, ";\n")) {
      const [, key, value] = field.match(/^(\w+)\??\s*:\s*([\s\S]+)$/);
      fields.set(key, value.trim());
    }
  }
  return fields;
}

/** Every difference between the two sides, one plain line each. */
export function differences({ window, lib, events, structs, ipc }) {
  const out = [];
  const [called, registered] = [calledCommands(window), registeredCommands(lib)];
  for (const name of called) if (!registered.has(name)) out.push(`command ${name}: the window calls it, the host does not register it`);
  for (const [name, feature] of registered) {
    if (!called.has(name) && !(name in HOST_ONLY)) out.push(`command ${name}: the host registers it, no screen calls it`);
    if (feature !== (GATED[name] ?? null)) out.push(`command ${name}: ${feature ? `only in builds with "${feature}"` : "in every build"}, the list in scripts/contract.mjs says otherwise`);
  }
  for (const name of Object.keys(HOST_ONLY)) if (called.has(name) || !registered.has(name)) out.push(`command ${name}: take it off the host-only list`);
  for (const [type, tag] of [["UiEvent", "kind"], ["Dialog", "type"]]) {
    const [host, view] = [rustEnum(events, type, structs), tsUnion(ipc, type, tag)];
    for (const [name, fields] of host) {
      if (!view.has(name)) { out.push(`${type} ${name}: the host sends it, src/ipc.ts does not know it`); continue; }
      for (const f of fields) if (!view.get(name).includes(f)) out.push(`${type} ${name}: src/ipc.ts lacks the field ${f}`);
      for (const f of view.get(name)) if (!fields.includes(f)) out.push(`${type} ${name}: the host never sends the field ${f}`);
    }
    for (const name of view.keys()) if (!host.has(name)) out.push(`${type} ${name}: src/ipc.ts waits for it, the host never sends it`);
  }
  return out;
}

export function sources() {
  const read = (p) => readFileSync(join(root, p), "utf8");
  const engine = "crates/lios-engine/src";
  return {
    // Every folder of the page. Tests and practice data only make up the calls, and what is copied from the engine knows nothing of the host.
    window: readdirSync(join(root, "src"), { recursive: true }).map((f) => f.replaceAll("\\", "/")).filter((f) => /\.tsx?$/.test(f) && !/\.test\.|^(fixtures|vendor)\//.test(f)).map((f) => read(`src/${f}`)).join("\n"),
    ipc: read("src/ipc.ts"),
    lib: read("src-tauri/src/lib.rs"),
    events: read(`${engine}/ui_event.rs`),
    structs: readdirSync(join(root, engine)).filter((f) => f.endsWith(".rs")).map((f) => read(`${engine}/${f}`)).join("\n"),
  };
}

/** The lines of `main` that `branch` no longer has, however they are indented. */
export function lost(main, branch) {
  const left = new Map();
  for (const line of branch.split("\n")) left.set(line.trim(), (left.get(line.trim()) ?? 0) + 1);
  return main.split("\n").map((l) => l.trim()).filter((line) => {
    if (!line || !/\w/.test(line)) return false;
    const n = left.get(line) ?? 0;
    left.set(line, n - 1);
    return n <= 0;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = process.argv.indexOf("--against");
  let found;
  if (at > 0) {
    const show = (rev) => execFileSync("git", ["show", `${rev}:src/ipc.ts`], { cwd: root, encoding: "utf8" });
    found = lost(show("main"), show(process.argv[at + 1]));
    console.log(`${found.length} lines of main's src/ipc.ts are missing in ${process.argv[at + 1]}`);
  } else {
    const all = sources();
    found = differences(all);
    console.log(`contract: ${registeredCommands(all.lib).size} commands, ${rustEnum(all.events, "UiEvent", all.structs).size} events, ${rustEnum(all.events, "Dialog", all.structs).size} dialogs, ${found.length} differences`);
  }
  for (const line of found) console.log(`  ${line}`);
  process.exitCode = found.length ? 1 : 0;
}
