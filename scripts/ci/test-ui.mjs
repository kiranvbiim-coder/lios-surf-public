#!/usr/bin/env node
// Runs the `test:ui` steps from package.json on any OS, one by one, without a shell that knows "&&". Same esbuild bundles, same node:test files.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const script = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts["test:ui"];
const steps = script.split("&&").map((s) => s.trim().split(/\s+/));
const env = { ...process.env, PATH: `${join(root, "node_modules", ".bin")}${delimiter}${process.env.PATH}` };
for (const [cmd, ...args] of steps) {
  const run = cmd === "node" ? spawnSync(process.execPath, args, { cwd: root, stdio: "inherit", env })
    : spawnSync(cmd, args, { cwd: root, stdio: "inherit", env, shell: process.platform === "win32" });
  if (run.status !== 0) { console.error(`test:ui step failed: ${cmd} ${args[0]}`); process.exit(run.status ?? 1); }
}
