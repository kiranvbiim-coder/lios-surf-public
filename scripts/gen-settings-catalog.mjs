#!/usr/bin/env node
// Builds engineering/settings-catalog.json from the pinned engine itself: every setting key with its type, default,
// description, and for enums the allowed values (read from the engine's own "Valid values" error). Run after staging
// the engine (node scripts/stage-engine.mjs) and again at every engine bump; a test compares it with the live engine.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const lock = JSON.parse(readFileSync(join(root, "engineering/engine.lock.json"), "utf8"));
const target = `${process.platform === "win32" ? "windows" : process.platform}-${process.arch === "arm64" ? "arm64" : "x64"}`;
const binary = join(root, ".engine", target, process.platform === "win32" ? "omp.exe" : "omp");
const profile = mkdtempSync(join(tmpdir(), "lios-catalog-"));
const env = { PATH: process.env.PATH, HOME: join(profile, "home"), USERPROFILE: join(profile, "home"), PI_CODING_AGENT_DIR: join(profile, "agent"), PI_CONFIG_DIR: join(profile, "config") };

const run = (args) => new Promise((resolve) => execFile(binary, args, { env, maxBuffer: 64 << 20 }, (error, stdout, stderr) => resolve({ error, stdout, stderr })));

const listed = await run(["config", "list", "--json"]);
if (listed.error) throw new Error(`config list failed: ${listed.stderr}`);
const all = JSON.parse(listed.stdout);
const settings = {};
for (const [key, entry] of Object.entries(all)) settings[key] = { type: entry.type, default: entry.value ?? null, description: entry.description ?? "" };

// Enum options: the engine names them when given a value it rejects.
const enums = Object.keys(settings).filter((k) => settings[k].type === "enum");
let next = 0;
async function worker() {
  while (next < enums.length) {
    const key = enums[next++];
    const { stderr, stdout } = await run(["config", "set", key, "lios-probe-not-a-value"]);
    const text = `${stderr}${stdout}`;
    const match = text.match(/Valid values: (.+)/);
    if (match) settings[key].options = match[1].trim().split(", ");
    else settings[key].options = null;
  }
}
await Promise.all(Array.from({ length: 4 }, worker));

const missing = enums.filter((k) => !settings[k].options);
const catalog = { engine: lock.engine.tag, count: Object.keys(settings).length, enumsWithoutOptions: missing, settings };
writeFileSync(join(root, "engineering/settings-catalog.json"), `${JSON.stringify(catalog, null, 1)}\n`);
rmSync(profile, { recursive: true, force: true });
console.log(`catalog: ${catalog.count} settings, ${enums.length} enums (${missing.length} without options)`);
if (missing.length) console.log("no options found for:", missing.join(", "));
