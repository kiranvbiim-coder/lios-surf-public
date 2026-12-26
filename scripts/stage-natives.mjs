#!/usr/bin/env node
// Stages the engine's native add-on into .engine/<target>/natives/, so the build can ship it inside the app and the host
// can point the engine at it (nothing is then unpacked or loaded from a person's folders; see engineering/natives.lock.json).
// The add-on is taken from the staged, pin-verified engine itself: the engine is run once, in a throwaway home, and unpacks
// it into a throwaway folder. The result is checked against the pin before it is kept.
//
//   node scripts/stage-natives.mjs [--target darwin-arm64]     (the target must be this computer's: an engine can only be run here)
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const hostOs = { darwin: "darwin", linux: "linux", win32: "windows" }[process.platform];
const hostTarget = `${hostOs}-${process.arch === "arm64" ? "arm64" : "x64"}`;
const target = option("--target") ?? hostTarget;
const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const fail = (message) => { console.error(`stage-natives: ${message}`); process.exit(1); };

const engineLock = JSON.parse(readFileSync(join(root, "engineering/engine.lock.json"), "utf8"));
const natives = JSON.parse(readFileSync(join(root, "engineering/natives.lock.json"), "utf8"));
const pin = natives.targets[target];
if (!pin) {
  console.log(`stage-natives: ${target} has no pinned add-on yet (its engine has not been run to record one); nothing staged. On that system the engine unpacks its add-on into the profile.`);
  process.exit(0);
}
if (target !== hostTarget) fail(`cannot run a ${target} engine on ${hostTarget}`);
const engineFile = join(root, ".engine", target, target.startsWith("windows") ? "omp.exe" : "omp");
if (!existsSync(engineFile)) fail(`engine not staged at ${engineFile}; run: node scripts/stage-engine.mjs`);
// The add-on must come from exactly the engine the pin names.
if (sha256(engineFile) !== engineLock.targets[target].sha256 || engineLock.targets[target].sha256 !== pin.engineSha256) fail("the staged engine does not match the pin the add-on was recorded from");

const scratch = mkdtempSync(join(tmpdir(), "lios-natives-"));
try {
  const out = join(scratch, "n");
  for (const d of ["n", "h", "p"]) mkdirSync(join(scratch, d));
  // With no model chosen the engine exits straight after it has loaded (and so unpacked) its add-on.
  spawnSync(engineFile, ["--mode", "rpc-ui", "--no-extensions", "--no-spotlight", "--no-lsp"], {
    stdio: "ignore",
    timeout: 120_000,
    env: { PATH: process.env.PATH, HOME: join(scratch, "h"), USERPROFILE: join(scratch, "h"), PI_NATIVES_DIR: out, PI_CONFIG_DIR: ".lios-stage", PI_CODING_AGENT_DIR: join(scratch, "p"), OTEL_SDK_DISABLED: "true" },
  });
  const found = [];
  for (const v of existsSync(out) ? readdirSync(out) : []) for (const h of readdirSync(join(out, v))) for (const f of readdirSync(join(out, v, h))) found.push([v, h, f]);
  if (found.length !== 1) fail(`expected exactly one unpacked add-on, found ${found.length}: ${found.map((x) => x.join("/")).join(", ")}`);
  const [v, h, f] = found[0];
  if (v !== pin.version || h !== pin.hashDir || f !== pin.file) fail(`unpacked ${v}/${h}/${f}, the pin says ${pin.version}/${pin.hashDir}/${pin.file}`);
  const file = join(out, v, h, f);
  const size = statSync(file).size;
  const digest = sha256(file);
  if (size !== pin.extractedSize || digest !== pin.extractedSha256) fail(`add-on bytes differ from the pin: size ${size} (want ${pin.extractedSize}), sha256 ${digest} (want ${pin.extractedSha256})`);
  const dest = join(root, ".engine", target, "natives");
  rmSync(dest, { recursive: true, force: true });
  cpSync(out, dest, { recursive: true });
  console.log(`staged add-on ${v}/${h}/${f} -> ${dest}\nsha256 ${digest}`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
