#!/usr/bin/env node
// Stages the pinned stock OMP executable into .engine/<target>/ after verifying its size and SHA-256 against
// engineering/engine.lock.json. Nothing is staged when verification fails. The binary is never tracked by git.
//
//   node scripts/stage-engine.mjs [--target darwin-arm64] [--from <local file>]
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { chmod, copyFile, mkdir, readFile, rename, rm, rmdir, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
};

const hostTarget = () => {
  const os = { darwin: "darwin", linux: "linux", win32: "windows" }[process.platform];
  const arch = { arm64: "arm64", x64: "x64" }[process.arch];
  if (!os || !arch) throw new Error(`unsupported host ${process.platform}/${process.arch}`);
  return `${os}-${arch}`;
};

const sha256 = async (path) => {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
};

const lock = JSON.parse(await readFile(join(root, "engineering/engine.lock.json"), "utf8"));
const targetName = option("--target") ?? hostTarget();
const target = lock.targets[targetName];
if (!target) throw new Error(`no pinned engine for ${targetName}; known: ${Object.keys(lock.targets).join(", ")}`);

const outDir = join(root, ".engine", targetName);
const outFile = join(outDir, targetName.startsWith("windows") ? "omp.exe" : "omp");
const partial = `${outFile}.partial`;
await mkdir(outDir, { recursive: true });
await rm(partial, { force: true });

const source = option("--from");
if (source) {
  await copyFile(resolve(source), partial);
} else {
  const response = await fetch(target.url, { redirect: "follow" });
  if (!response.ok || !response.body) throw new Error(`download failed: HTTP ${response.status}`);
  await pipeline(response.body, createWriteStream(partial));
}

const size = (await stat(partial)).size;
const digest = await sha256(partial);
if (size !== target.size || digest !== target.sha256) {
  await rm(partial, { force: true });
  await rmdir(outDir).catch(() => {});
  throw new Error(
    `engine verification failed for ${targetName}: size ${size} (want ${target.size}), sha256 ${digest} (want ${target.sha256})`,
  );
}
await chmod(partial, 0o700);
await rename(partial, outFile);
console.log(`staged ${lock.engine.tag} ${targetName} -> ${outFile}\nsha256 ${digest}`);
// The engine's native add-on goes inside the app too (so nothing is unpacked into a person's folder). Only this computer's engine can be run to take it.
if (targetName === hostTarget()) {
  const natives = spawnSync(process.execPath, [join(root, "scripts/stage-natives.mjs"), "--target", targetName], { stdio: "inherit" });
  if (natives.status !== 0) throw new Error("could not stage the engine's native add-on");
}
