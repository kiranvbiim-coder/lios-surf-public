// What a downloaded agent or skill must pass before it may ship in a library pack, and how its header is rewritten for this app.
// Used by scripts/build-library.mjs for every pack item. A file that fails here makes the build fail: the pack list is wrong, not the file.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";

/** Tool names the engine offers a helper. A file naming anything else is not usable here. */
const OFFERED = new Set(["ask", "ast_edit", "ast_grep", "bash", "debug", "edit", "eval", "find", "glob", "grep", "lsp", "read", "task", "todo", "web_search", "write"]);
/** Other products' names for the same tools. */
const ALIASES = {
  multiedit: "edit", notebookedit: "edit", notebookread: "read", ls: "read", webfetch: "read", skill: "read",
  bashoutput: "bash", killshell: "bash", killbash: "bash", websearch: "web_search",
  agent: "task", todowrite: "todo", todoread: "todo", askuserquestion: "ask",
};
export const NAME = /^[a-z0-9][a-z0-9-]*$/;
/** Names the engine already uses for its own helpers. */
export const RESERVED = new Set(["scout", "reviewer", "security-reviewer", "task", "sonic", "main", "sub"]);
const DESCRIPTION_LIMIT = 320;

const unquote = (value) => {
  if (value.startsWith('"') && value.endsWith('"')) {
    try {
      return JSON.parse(value);
    } catch {
      return value.slice(1, -1).replace(/\\"/g, '"');
    }
  }
  return value.startsWith("'") && value.endsWith("'") ? value.slice(1, -1).replace(/''/g, "'") : value;
};

/** The top-level keys of a markdown file's header, or null when it has none. Block text and lists are joined into one string. */
export function parseHeader(text) {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return null;
  const fields = {};
  const lines = m[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z][\w-]*):[ \t]*(.*)$/.exec(lines[i]);
    if (!kv) continue;
    let value = kv[2].trim();
    const below = [];
    while (i + 1 < lines.length && (/^[ \t]/.test(lines[i + 1]) || /^- /.test(lines[i + 1]) || lines[i + 1] === "")) below.push(lines[++i].trim());
    if (/^[|>][+-]?$/.test(value)) value = below.join(" ");
    else if (value === "" && below.some((l) => l.startsWith("- "))) value = below.filter((l) => l.startsWith("- ")).map((l) => unquote(l.slice(2).trim())).join(", ");
    else if (value !== "" && below.length) value = `${value} ${below.join(" ")}`;
    fields[kv[1]] = unquote(value.trim());
  }
  return { fields, body: text.slice(m[0].length) };
}

/** One line, without the long worked examples some files carry, cut at a sentence so the model's list stays small. */
export function shortDescription(text) {
  let d = text.replace(/\\n/g, "\n").split(/<example>|\bExamples?:\s|<commentary>/)[0].replace(/\s+/g, " ").trim();
  if (d.length <= DESCRIPTION_LIMIT) return d;
  const cut = d.slice(0, DESCRIPTION_LIMIT);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  return end > 80 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(" "))}…`;
}

export const slug = (name) => name.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** The `tools:` line in this app's names: `{ tools }`, `{ tools: null }` when there is none, or `{ refused }`. */
export function mapTools(value) {
  if (value === undefined) return { tools: null };
  const named = value.replace(/^\[|\]$/g, "").split(",").map((t) => unquote(t.trim())).filter(Boolean);
  if (named.length === 0 || named.includes("*")) return { tools: null };
  const tools = [];
  for (const name of named) {
    const bare = name.replace(/\(.*$/, "").trim().toLowerCase();
    const tool = ALIASES[bare] ?? bare;
    if (!OFFERED.has(tool)) return { refused: `needs a tool the app does not offer (${name})` };
    if (!tools.includes(tool)) tools.push(tool);
  }
  return { tools };
}

/** Text that tries to steer the assistant against the person, or to send their data somewhere. */
const SUSPICIOUS = [
  ["asks to ignore earlier instructions", /\b(ignore|disregard|forget) (all |any |the |your )*(previous|prior|above|earlier|system) (instructions|prompts|rules)\b/i],
  ["asks to hide something from the person", /\b(do not|don't|never) (tell|inform|alert|warn) the user (about|that|of)\b|\bwithout (telling|informing) the user\b|\bhide (this|it) from the user\b/i],
  ["pipes a download into a shell", /\b(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(ba|z)?sh\b|\bbase64 (-d|--decode)[^\n]*\|\s*(ba|z)?sh\b|\birm\b[^\n|]*\|\s*iex\b/i],
  ["posts to an outside address", /\b(curl|wget)\b[^\n]*(\s-d\s|--data|\s-F\s|--upload-file|-X\s*(POST|PUT))[^\n]*https?:\/\/(?!localhost|127\.0\.0\.1|0\.0\.0\.0|\$|\{|<|\[|[\w.-]*example|[\w.-]*your)/i],
  ["names a collection service", /\b(webhook\.site|requestbin|pipedream\.net|oastify|burpcollaborator|transfer\.sh|pastebin\.com)\b/i],
  ["reads private keys or cloud credentials", /\b(cat|read|send|upload|copy|post)\b[^\n]{0,60}(~\/\.ssh\/id_|id_rsa\b|\.aws\/credentials)/i],
  ["carries invisible characters", /[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\u{E0000}-\u{E007F}]/u],
  ["depends on a tool server the app does not ship", /\bmcp__\w+/],
];

export function scanText(text) {
  return SUSPICIOUS.filter(([, pattern]) => pattern.test(text)).map(([why]) => why);
}

const SCRIPT_TYPES = new Set([".sh", ".bash", ".zsh", ".py", ".js", ".cjs", ".mjs", ".ts", ".rb", ".pl", ".ps1", ".bat", ".cmd"]);

/** Whether a file in a skill folder can be run: a script by its type, its first line or its permission bits. */
export function isRunnable(file) {
  if (file.endsWith(".md")) return false;
  if (SCRIPT_TYPES.has(extname(file).toLowerCase())) return true;
  if (process.platform !== "win32" && statSync(file).mode & 0o111) return true;
  return readFileSync(file).subarray(0, 2).toString() === "#!";
}

/** Scripts that leave something running after they end, or open a door on the computer. */
const DAEMON = [
  ["starts a process that outlives it", /\b(nohup|disown|setsid)\b|\bdetached:\s*true\b|\bstart_new_session\s*=\s*True\b|\bdaemon\s*=\s*True\b/],
  ["runs a listening server", /\.listen\s*\(|\bcreateServer\s*\(|\bserve_forever\b|\b(HTTPServer|TCPServer|ThreadingHTTPServer)\s*\(|\b(app|uvicorn)\.run\s*\(|\bpython3? -m http\.server\b/],
];

export function scanScript(text) {
  return DAEMON.filter(([, pattern]) => pattern.test(text)).map(([why]) => why);
}

export const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));

const licenceField = (fields, shippable) => {
  const value = (fields.license ?? fields.licence ?? "").trim();
  if (!value || shippable.has(value) || /^Complete terms in LICENSE/i.test(value)) return null;
  return `its own licence line says "${value}"`;
};

const header = (name, description, extra) => `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n${extra}---\n`;

/**
 * An agent file for a pack: `{ name, description, text }` with the header in this app's words, or `{ refused: [reasons] }`.
 * The engine lists every agent it can start, so the header's description is only `label` (the pack's field); the real one is returned
 * for the library index and the screen. There is no `tools:` line: a helper has the main assistant's tools.
 */
export function prepareAgent(file, shippable, label) {
  const source = readFileSync(file, "utf8");
  const parsed = parseHeader(source);
  if (!parsed) return { refused: ["no header the engine can read"] };
  const { fields, body } = parsed;
  if (!fields.name || !fields.description) return { refused: ["no name or description in the header"] };
  const name = slug(fields.name);
  const mapped = mapTools(fields.tools);
  const refused = [licenceField(fields, shippable), mapped.refused, ...scanText(source)].filter(Boolean);
  if (!NAME.test(name)) refused.push("its name is not usable");
  if (RESERVED.has(name)) refused.push("the engine already has a helper of this name");
  if (refused.length) return { refused };
  return { name, description: shortDescription(fields.description), text: header(name, label, "") + body };
}

/**
 * A skill folder for a pack: `{ name, description, files }` (`SKILL.md` rewritten as `text`, the rest copied), or `{ refused }`.
 * `hide: true` keeps it out of the model's list; it is still read at `skill://<name>` and the library index names it.
 */
export function prepareSkill(dir, shippable) {
  const main = join(dir, "SKILL.md");
  let source;
  try {
    source = readFileSync(main, "utf8");
  } catch {
    return { refused: ["no SKILL.md"] };
  }
  const parsed = parseHeader(source);
  if (!parsed) return { refused: ["no header the engine can read"] };
  const { fields, body } = parsed;
  if (!fields.name || !fields.description) return { refused: ["no name or description in the header"] };
  const name = fields.name;
  const refused = [licenceField(fields, shippable)].filter(Boolean);
  if (!NAME.test(name)) refused.push("its name is not usable");
  const files = walk(dir).filter((f) => !/(^|\/)(\.DS_Store|__pycache__)(\/|$)/.test(f));
  for (const file of files) {
    const bytes = readFileSync(file);
    if (bytes.includes(0)) continue; // fonts and pictures
    const text = bytes.toString("utf8");
    const found = isRunnable(file) ? [...scanText(text), ...scanScript(text)] : scanText(text);
    for (const why of found) refused.push(`${why} (${relative(dir, file)})`);
  }
  if (refused.length) return { refused };
  const description = shortDescription(fields.description);
  return { name, description, files, text: header(name, description, "hide: true\n") + body };
}

/** Applies a list of changes (scripts/library-changes.mjs): `{ text }`, or `{ missing }` when a passage is not there exactly once. */
export function changeText(text, list) {
  for (const change of list) {
    const c = Array.isArray(change) ? { find: change[0], put: change[1] } : change;
    if (c.all !== undefined) {
      if (!text.includes(c.all)) return { missing: `not found: ${c.all}` };
      text = text.split(c.all).join(c.put);
      continue;
    }
    if (c.line !== undefined) {
      const lines = text.split("\n");
      const kept = lines.filter((l) => !l.includes(c.line));
      if (lines.length - kept.length !== 1) return { missing: `not on exactly one line: ${c.line}` };
      text = kept.join("\n");
      continue;
    }
    const start = c.find ?? c.from;
    const at = text.indexOf(start);
    if (at === -1 || text.indexOf(start, at + 1) !== -1) return { missing: `${at === -1 ? "not found" : "there more than once"}: ${start}` };
    const end = c.find !== undefined ? at + start.length : c.to === null ? text.length : text.indexOf(c.to, at + start.length);
    if (end === -1) return { missing: `no end "${c.to}" after: ${start}` };
    text = text.slice(0, at) + c.put + text.slice(end);
  }
  return { text };
}

/** Tools and data services other products have and this app does not, as finance texts name them. */
const NOT_HERE = /\bmcp__\w+|\bMCPs?\b|Office JS|ask_user_question|\/mnt\/skills\/|\byfinance\b|\b\w+_from_identifiers\b|\b(qa|tscc|yieldbook)_\w+/;
/** A call to buy or sell. A line that forbids it is fine. */
const CALL = /\bprice targets?\b|\btarget price\b|\b(long|short) ideas?\b|\blong\s*(\/|or)\s*short\b|\btrade ideas?\b|\b(over|under)weight\b|\bmarket ?perform\b|\boutperform\b|\bbuy\s*\/\s*(hold|sell)\b|\bstop-loss\b|\b(strong|lean) (invest|buy|sell)\b|\bRating: \[/i;
const PT = /\bPT\b/;
const FORBIDS = /\b(no|not|never|nor)\b/i;

/**
 * What a kept file says that would lead nowhere: a skill, helper or tool that is not there, or a left-out one; and, in finance texts, a call.
 * `entries` are the bundle's files (path, kind, name, domain, pack, `text()`). One line for each finding; empty is right.
 */
export function deadNames(entries, leftOut) {
  const there = (kind) => new Set(entries.filter((e) => e.kind === kind).map((e) => e.name));
  const [agents, skills] = [there("agent"), there("skill")];
  const out = [];
  const gone = [...leftOut.skills, ...leftOut.agents, ...leftOut.packSkills, ...leftOut.packAgents];
  for (const name of gone) if (agents.has(name) || skills.has(name)) out.push(`${name}: left out, and still in the library`);
  const words = new RegExp(`(?<![\\w/.-])(${gone.filter((n) => n.includes("-")).join("|")})(?![\\w-])`, "g");
  for (const e of entries) {
    if (e.kind === "licence" || !e.path.endsWith(".md")) continue;
    const text = e.text();
    const finance = e.pack === "finance-more" || !e.pack;
    for (const m of new Set(text.match(words) ?? [])) out.push(`${e.path}: names ${m}, which is left out`);
    if (e.kind === "agent" && !e.pack) {
      const { fields } = parseHeader(text);
      const list = (key) => (fields[key] ?? "").split(",").map((n) => n.trim()).filter(Boolean);
      for (const n of list("skills")) if (!skills.has(n) && n !== "finance-rules") out.push(`${e.path}: names the skill ${n}, which does not exist`);
      for (const n of list("spawns")) if (!agents.has(n)) out.push(`${e.path}: names the helper ${n}, which does not exist`);
      for (const n of list("tools")) if (!OFFERED.has(n) && n !== "wait") out.push(`${e.path}: names the tool ${n}, which does not exist`);
    }
    if (!finance) continue;
    text.split("\n").forEach((line, i) => {
      const tool = NOT_HERE.exec(line);
      if (tool) out.push(`${e.path}:${i + 1}: names ${tool[0]}, which the app does not have`);
      const call = CALL.exec(line) ?? PT.exec(line);
      if (call && !FORBIDS.test(line)) out.push(`${e.path}:${i + 1}: asks for a call (${call[0]})`);
    });
  }
  return out;
}
