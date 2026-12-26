#!/usr/bin/env node
// Builds the bundled agent library: flattens the licence-known sources into resources/library/
//   agents/<name>.md  skills/<name>/SKILL.md (+ files beside it)  licences/  manifest.json    the core, on from the start
//   packs/<pack>/agents/<name>.md  packs/<pack>/skills/<name>/...                            packs, used when a job needs them
// The output is generated, never hand-edited, and byte-for-byte reproducible (sorted, LF, no clock unless SOURCE_DATE_EPOCH is set).
// Pack items are downloaded files: each must pass scripts/library-checks.mjs and gets its header rewritten for this app.
// The app re-checks every file against manifest.json at start-up (crates/lios-engine/src/library.rs).
//
// What is left out and what is changed in the texts that stay is in scripts/library-changes.mjs, when the sources list names it (`changes`).
//
//   node scripts/build-library.mjs [--sources <file>] [--workspace <dir>] [--out <dir>]
//
// The sources list (default scripts/library-sources.json) names every source folder with its licence. An entry whose licence is empty
// or not on the shippable list, a name that appears twice, or an agent/skill that does not parse makes the build FAIL and write nothing.
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { changeText, deadNames, isRunnable, parseHeader, prepareAgent, prepareSkill, scanScript, walk } from "./library-checks.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i === -1 ? fallback : args[i + 1];
};

const SHIPPABLE = new Set(["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "CC-BY-4.0", "CC0-1.0", "LicenseRef-Limuria-own"]);
const OWN = "LicenseRef-Limuria-own";
const WRITE_TOOLS = new Set(["write", "edit", "bash", "eval", "ast_edit", "notebook"]);

const fail = (message) => {
  console.error(`build-library: ${message}`);
  process.exit(1);
};

const sourcesFile = resolve(option("--sources", join(root, "scripts", "library-sources.json")));
const workspace = resolve(option("--workspace", process.env.LIOS_AGENTS_WORKSPACE ?? join(homedir(), "Desktop", "lios-pi-agents")));
const out = resolve(option("--out", join(root, "resources", "library")));

const { sources, repos = {}, packs = [], changes } = JSON.parse(readFileSync(sourcesFile, "utf8"));
const { LEFT_OUT, CHANGES, CHANGED, AGENT_LINE = "" } = changes ? await import(pathToFileURL(resolve(dirname(sourcesFile), changes)).href) : { LEFT_OUT: { skills: [], agents: [], packSkills: [], packAgents: [] }, CHANGES: {}, CHANGED: "" };
const leftOut = { agent: new Set(LEFT_OUT.agents), skill: new Set(LEFT_OUT.skills) };
const seenLeftOut = { agent: new Set(), skill: new Set() };
/** Whether a core item is on the left-out list; it is then not in the bundle at all. */
const isLeftOut = (kind, name) => leftOut[kind].has(name) && Boolean(seenLeftOut[kind].add(name));
if (!Array.isArray(sources) || sources.length === 0) fail("the sources list is empty");

const frontmatter = (text, where) => parseHeader(text)?.fields ?? fail(`${where}: no frontmatter`);

const staged = []; // { path (relative, in the bundle), from (absolute) | bytes, kind, name, domain, licence, source, write_capable, pack, description, scripts }

/** The skill's files that can be run, as paths inside its folder. None may leave something running or open a port. */
const runnableIn = (dir, files) =>
  files.filter(isRunnable).map((file) => {
    const why = scanScript(readFileSync(file, "utf8"));
    if (why.length) fail(`${file}: ${why.join("; ")}`);
    return relative(dir, file).split("\\").join("/");
  });
const names = { agent: new Map(), skill: new Map() };
const claim = (kind, name, where) => {
  if (names[kind].has(name)) fail(`name clash: ${kind} "${name}" is in ${names[kind].get(name)} and in ${where}`);
  names[kind].set(name, where);
};

const sourceIds = new Set();
const notices = [];
const checkSource = (source, where) => {
  if (sourceIds.has(source.id)) fail(`${where} is listed twice`);
  sourceIds.add(source.id);
  const licence = (source.licence ?? "").trim();
  if (!licence) fail(`${where} has no licence`);
  if (!SHIPPABLE.has(licence)) fail(`${where} has licence "${licence}", which is not on the shippable list (${[...SHIPPABLE].join(", ")})`);
  if (!source.origin) fail(`${where} has no origin`);
  return licence;
};
for (const source of sources) {
  const where = `source "${source.id ?? "?"}"`;
  if (!source.id) fail("a source has no id");
  const licence = checkSource(source, where);
  if (!["agents", "skills"].includes(source.kind)) fail(`${where} has kind "${source.kind}"`);
  if (!source.domain) fail(`${where} has no domain`);
  // `repo:` names a folder of this repository (our own words); everything else lies in the agents workspace.
  const dir = source.dir.startsWith("repo:") ? join(root, source.dir.slice(5)) : resolve(workspace, source.dir);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) fail(`${where}: folder ${dir} does not exist`);

  if (licence !== OWN) {
    if (!source.licenceFile) fail(`${where} (${licence}) names no licence file`);
    const text = join(dir, source.licenceFile);
    if (!existsSync(text)) fail(`${where}: licence file ${text} does not exist`);
    staged.push({ path: `licences/${source.id}.txt`, from: text, kind: "licence", name: source.id, domain: source.domain, licence, source: source.id });
  }
  notices.push({ id: source.id, licence, origin: source.origin, domain: source.domain, kind: source.kind, notice: source.noticeFile ? readFileSync(join(dir, source.noticeFile), "utf8").trim() : "" });

  const meta = { domain: source.domain, licence, source: source.id };
  if (source.kind === "agents") {
    for (const entry of readdirSync(dir).sort()) {
      if (!entry.endsWith(".md")) continue;
      const file = join(dir, entry);
      const fields = frontmatter(readFileSync(file, "utf8"), file);
      const stem = entry.slice(0, -3);
      if (!fields.name || !fields.description) fail(`${file}: needs name and description`);
      if (fields.name !== stem) fail(`${file}: name "${fields.name}" must equal the file name "${stem}"`);
      if (isLeftOut("agent", fields.name)) continue;
      claim("agent", fields.name, file);
      const tools = (fields.tools ?? "").split(",").map((t) => t.trim()).filter(Boolean);
      staged.push({ path: `agents/${entry}`, from: file, kind: "agent", name: fields.name, ...meta, write_capable: tools.some((t) => WRITE_TOOLS.has(t)), description: fields.description });
    }
  } else {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (!entry.isDirectory()) continue;
      const skillMd = join(dir, entry.name, "SKILL.md");
      if (!existsSync(skillMd)) continue;
      const fields = frontmatter(readFileSync(skillMd, "utf8"), skillMd);
      if (!fields.name || !fields.description) fail(`${skillMd}: needs name and description`);
      // The bundle folder is named after the skill's own name (the engine addresses a skill by that name); a source folder with a different name is renamed.
      if (!/^[a-z0-9][a-z0-9._-]*$/.test(fields.name)) fail(`${skillMd}: name "${fields.name}" is not a plain lower-case name`);
      if (isLeftOut("skill", fields.name)) continue;
      claim("skill", fields.name, skillMd);
      const scripts = runnableIn(join(dir, entry.name), walk(join(dir, entry.name)));
      for (const file of walk(join(dir, entry.name))) {
        const rel = relative(join(dir, entry.name), file).split("\\").join("/");
        const isMain = rel === "SKILL.md";
        staged.push({ path: `skills/${fields.name}/${rel}`, from: file, kind: isMain ? "skill" : "asset", name: fields.name, ...meta, write_capable: false, ...(isMain ? { description: fields.description, scripts } : {}) });
      }
    }
  }
}

// ---- packs: single files picked from downloaded collections -----------------------------------------------------------------------

const used = new Map(); // repo id -> { agent: [names], skill: [names] }
const repoDirs = new Map();
for (const [id, repo] of Object.entries(repos)) {
  const where = `repo "${id}"`;
  const licence = checkSource({ ...repo, id }, where);
  const dir = resolve(workspace, repo.dir);
  if (!existsSync(dir)) fail(`${where}: folder ${dir} does not exist`);
  if (repo.licenceFile) {
    const text = join(dir, repo.licenceFile);
    if (!existsSync(text)) fail(`${where}: licence file ${text} does not exist`);
    staged.push({ path: `licences/${id}.txt`, from: text, kind: "licence", name: id, domain: "packs", licence, source: id });
  } else if (!repo.itemLicenceFile) fail(`${where} names no licence file`);
  repoDirs.set(id, { dir, licence, repo });
}

const packIds = new Set();
for (const pack of packs) {
  if (!/^[a-z0-9-]+$/.test(pack.id ?? "") || !pack.title || !pack.about) fail(`pack "${pack.id}": needs a plain id, a title and a line saying what it is about`);
  if (packIds.has(pack.id)) fail(`pack "${pack.id}" is listed twice`);
  packIds.add(pack.id);
  for (const [kind, list] of [["agent", pack.agents ?? []], ["skill", pack.skills ?? []]]) {
    for (const pick of list) {
      const [repoId, ...rest] = pick.split(":");
      const found = repoDirs.get(repoId) ?? fail(`pack "${pack.id}": "${pick}" names no listed repo`);
      const from = join(found.dir, rest.join(":"));
      if (!existsSync(from)) fail(`pack "${pack.id}": ${from} does not exist`);
      if (found.repo.itemLicenceFile && !existsSync(join(from, found.repo.itemLicenceFile))) fail(`${from}: has no ${found.repo.itemLicenceFile} of its own`);
      const item = kind === "agent" ? prepareAgent(from, SHIPPABLE, pack.id) : prepareSkill(from, SHIPPABLE);
      if (item.refused) fail(`${from}: ${item.refused.join("; ")}`);
      if ((kind === "agent" ? LEFT_OUT.packAgents : LEFT_OUT.packSkills).includes(item.name)) fail(`pack "${pack.id}": ${kind} "${item.name}" is on the left-out list`);
      claim(kind, item.name, from);
      const meta = { domain: pack.title, licence: found.licence, source: repoId, pack: pack.id, name: item.name };
      const base = `packs/${pack.id}`;
      if (kind === "agent") {
        staged.push({ path: `${base}/agents/${item.name}.md`, bytes: Buffer.from(item.text, "utf8"), kind, ...meta, description: item.description, write_capable: true });
      } else {
        const scripts = runnableIn(from, item.files);
        for (const file of item.files) {
          const rel = relative(from, file).split("\\").join("/");
          const main = rel === "SKILL.md";
          staged.push({ path: `${base}/skills/${item.name}/${rel}`, ...(main ? { bytes: Buffer.from(item.text, "utf8") } : { from: file }), kind: main ? "skill" : "asset", ...meta, write_capable: false, ...(main ? { description: item.description, scripts } : {}) });
        }
      }
      if (!used.has(repoId)) used.set(repoId, { agent: [], skill: [] });
      used.get(repoId)[kind].push(item.name);
    }
  }
}

// A collection that changed some skills' licence: say when and where, and hold the shipped licence text to the one read there.
function relicensedNote(id) {
  const { skills, sha256, date, commit, was } = repoDirs.get(id).repo.relicensed;
  const shipped = skills.filter((name) => used.get(id).skill.includes(name));
  for (const name of shipped) {
    const entry = staged.find((s) => s.source === id && s.name === name && s.path.endsWith(`/${name}/LICENSE.txt`));
    if (!entry || createHash("sha256").update(readFileSync(entry.from)).digest("hex") !== sha256) fail(`${id}: the licence text of "${name}" is not the one recorded for commit ${commit}`);
  }
  return shipped.length ? `- ${shipped.join(", ")}: upstream moved these from ${was} to Apache-2.0 on ${date}, commit ${commit}; the LICENSE.txt shipped here matches that commit's (sha256 ${sha256}).\n` : "";
}

const noticeText =
  "# Third-party notices\n\nThe agent library shipped with this app contains the work listed below. Each part keeps its own licence; the licence text is in this folder.\n\n" +
  notices
    .map((n) => `## ${n.id}\n\n- Licence: ${n.licence}\n- Origin: ${n.origin}\n- Used for: ${n.domain} ${n.kind}\n` + (n.licence === OWN ? "- Written for this app.\n" : `- Licence text: licences/${n.id}.txt\n`) + (n.notice ? `\n${n.notice}\n` : ""))
    .concat(
      [...used].sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, names]) => {
        const { repo, licence } = repoDirs.get(id);
        return `## ${id}\n\n- Licence: ${licence}\n- Origin: ${repo.origin}\n` +
          (repo.licenceFile ? `- Licence text: licences/${id}.txt\n` : `- Licence text: ${repo.itemLicenceFile} inside each skill folder\n`) +
          "- Changed for this app: the header of each file listed here was rewritten (a skill's description shortened and the skill left out of the model's list; an agent's description replaced by its field, the full one kept in the manifest; model, colour and tools lines removed). The text below the header is unchanged.\n" +
          (repo.relicensed ? relicensedNote(id) : "") +
          (names.agent.length ? `- Agents: ${names.agent.sort().join(", ")}\n` : "") +
          (names.skill.length ? `- Skills: ${names.skill.sort().join(", ")}\n` : "");
      }),
    )
    .join("\n");
staged.push({ path: "licences/NOTICE.md", bytes: Buffer.from(noticeText, "utf8"), kind: "licence", name: "NOTICE", domain: "all", licence: "n/a", source: "build" });

staged.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
if (new Set(staged.map((s) => s.path)).size !== staged.length) fail("two files map to the same path in the bundle");

for (const kind of ["agent", "skill"]) for (const name of leftOut[kind]) if (!seenLeftOut[kind].has(name)) fail(`left-out ${kind} "${name}" is in no source`);

// The changes, and then the check that nothing kept points to something that is not there.
for (const [path, list] of Object.entries(CHANGES)) {
  const item = staged.find((s) => s.path === path) ?? fail(`library-changes: ${path} is not in the library`);
  const changed = changeText((item.bytes ?? readFileSync(item.from)).toString("utf8"), list);
  if (changed.missing) fail(`library-changes: ${path}: ${changed.missing}`);
  item.bytes = Buffer.from(item.licence === OWN ? changed.text : `${changed.text.trimEnd()}\n\n${CHANGED}\n`, "utf8");
  item.from = undefined;
  if (item.description !== undefined && !item.pack) item.description = frontmatter(changed.text, path).description;
}
for (const item of AGENT_LINE ? staged.filter((s) => s.kind === "agent" && !s.pack) : []) {
  // An agent that lists its skills gets only those (shown on the pinned engine), so the page stands in the list too.
  const text = (item.bytes ?? readFileSync(item.from)).toString("utf8").replace(/^skills: (.+)$/m, "skills: $1, finance-rules");
  item.bytes = Buffer.from(`${text.trimEnd()}\n\n${AGENT_LINE}\n`, "utf8");
  item.from = undefined;
}
if (changes) {
  const dead = deadNames(staged.map((s) => ({ ...s, text: () => (s.bytes ?? readFileSync(s.from)).toString("utf8") })), LEFT_OUT);
  if (dead.length) fail(`names what is not there or gives a call:\n  ${dead.join("\n  ")}`);
}

// Everything checked: only now is the output folder replaced.
rmSync(out, { recursive: true, force: true });
const entries = [];
for (const item of staged) {
  const target = join(out, item.path);
  mkdirSync(dirname(target), { recursive: true });
  if (item.from) cpSync(item.from, target);
  else writeFileSync(target, item.bytes);
  const entry = {
    path: item.path,
    sha256: createHash("sha256").update(readFileSync(target)).digest("hex"),
    kind: item.kind,
    name: item.name,
    domain: item.domain,
    licence: item.licence,
    source: item.source,
  };
  if (item.kind === "agent") entry.write_capable = item.write_capable;
  if (item.pack) entry.pack = item.pack;
  if (item.description !== undefined) entry.description = item.description;
  if (item.scripts?.length) entry.scripts = item.scripts;
  entries.push(entry);
}

const pin = JSON.parse(readFileSync(join(root, "engineering", "engine.lock.json"), "utf8")).engine.tag;
const counts = {};
for (const e of entries) {
  if (e.kind !== "agent" && e.kind !== "skill") continue;
  counts[e.domain] ??= { agent: 0, skill: 0 };
  counts[e.domain][e.kind] += 1;
}
const manifest = {
  schema: 1,
  bundle_version: "1",
  built_at: process.env.SOURCE_DATE_EPOCH ? new Date(Number(process.env.SOURCE_DATE_EPOCH) * 1000).toISOString() : null,
  engine_pin: pin,
  counts,
  packs: packs.map(({ id, title, about }) => ({ id, title, about })),
  // Where the work from outside came from, by the `source` each entry names.
  origins: Object.fromEntries([...sources.filter((s) => s.licence !== OWN).map((s) => [s.id, s.origin]), ...[...used.keys()].map((id) => [id, repoDirs.get(id).repo.origin])].sort(([a], [b]) => (a < b ? -1 : 1))),
  entries,
};
writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
const total = Object.values(counts).reduce((n, c) => n + c.agent + c.skill, 0);
console.log(`build-library: ${entries.length} files, ${total} agents and skills -> ${relative(root, out) || out}`);
