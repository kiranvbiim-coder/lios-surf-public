#!/usr/bin/env node
// Builds the one `git` program the History tab runs, from the source pinned in engineering/git.lock.json, and stages it at
// .engine/<target>/git/bin/git (+ git/COPYING, the licence text). The tarball is downloaded only when its SHA-256 is pinned, and is
// checked before anything is unpacked; a tarball that does not match is deleted and refused. Every command History uses is built in to
// the one executable, so no helper folder (libexec/git-core, templates, perl/python scripts) is shipped.
//
//   node scripts/stage-git.mjs [--target darwin-arm64] [--record]
//   --record  writes the built program's size and hashes into the lock (do this once after a deliberate change of version or flags)
// Needs the developer tools (clang, make) on the BUILD computer only; the result needs nothing but the system libraries.
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const hostOs = { darwin: "darwin", linux: "linux", win32: "windows" }[process.platform];
const hostTarget = `${hostOs}-${process.arch === "arm64" ? "arm64" : "x64"}`;
const target = option("--target") ?? hostTarget;
const lockFile = join(root, "engineering/git.lock.json");
const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const fail = (message) => { console.error(`stage-git: ${message}`); process.exit(1); };

if (target !== "darwin-arm64") {
  console.log(`stage-git: ${target} is not bundled yet (only darwin-arm64 is built); there the History tab uses the computer's own git, or says history is off.`);
  process.exit(0);
}
if (target !== hostTarget) fail(`cannot build ${target} on ${hostTarget}`);
const lock = JSON.parse(readFileSync(lockFile, "utf8"));
const src = lock.source;
if (!/^[0-9a-f]{64}$/.test(src.sha256 ?? "")) fail("the lock has no pinned sha256; nothing is downloaded without one");

// 1. The tarball: from the cache when it matches, otherwise downloaded and checked before it is kept.
const cache = join(root, ".engine", "cache");
mkdirSync(cache, { recursive: true });
const tarball = join(cache, `git-${src.version}.tar.xz`);
if (existsSync(tarball) && sha256(tarball) !== src.sha256) rmSync(tarball);
if (!existsSync(tarball)) {
  const part = `${tarball}.part`;
  const got = spawnSync("curl", ["-sSfL", "--max-time", "600", "-o", part, src.url], { stdio: "inherit" });
  if (got.status !== 0) { rmSync(part, { force: true }); fail(`could not download ${src.url}`); }
  if (sha256(part) !== src.sha256) { rmSync(part, { force: true }); fail(`the download does not match the pinned sha256 ${src.sha256}; refused and deleted`); }
  renameSync(part, tarball);
}
if (statSync(tarball).size !== src.size) fail(`the tarball is ${statSync(tarball).size} bytes, the pin says ${src.size}`);

// 2. Build in a scratch folder with a clean environment (no PATH from the person's shell beyond the system tools).
const scratch = mkdtempSync(join(tmpdir(), "lios-git-"));
try {
  const un = spawnSync("tar", ["-xJf", tarball, "-C", scratch], { stdio: "inherit" });
  if (un.status !== 0) fail("could not unpack the source");
  const dir = join(scratch, `git-${src.version}`);
  const flags = `-O2 -g0 -arch arm64 -mmacosx-version-min=11.0 -ffile-prefix-map=${dir}=git -fdebug-prefix-map=${dir}=git`;
  const env = {
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: join(scratch, "home"), TZ: "UTC", LC_ALL: "C", SOURCE_DATE_EPOCH: "0",
    CFLAGS: flags, LDFLAGS: "-arch arm64 -mmacosx-version-min=11.0",
  };
  mkdirSync(env.HOME);
  const made = spawnSync("make", ["-C", dir, "-j", String(Math.max(2, cpus().length)), "git", ...lock.make, `CFLAGS=${flags}`, "LDFLAGS=-arch arm64 -mmacosx-version-min=11.0"], { stdio: "inherit", env });
  if (made.status !== 0) fail("the build failed");
  const out = join(root, ".engine", target, "git");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, "bin"), { recursive: true });
  const exe = join(out, "bin", "git");
  copyFileSync(join(dir, "git"), exe);
  copyFileSync(join(dir, "COPYING"), join(out, "COPYING"));
  chmodSync(exe, 0o755);
  // Smaller, and without symbol names; then an ad-hoc signature (Apple silicon refuses to run an unsigned program).
  for (const [cmd, a] of [["strip", ["-x", exe]], ["codesign", ["--force", "-s", "-", exe]]]) {
    const r = spawnSync(cmd, a, { stdio: "inherit" });
    if (r.status !== 0) fail(`${cmd} failed`);
  }
  // 3. Compare with / record the pin. The normalised hash is the file with its signature taken off, so a re-signed copy can still be recognised.
  const norm = join(scratch, "git.norm");
  copyFileSync(exe, norm);
  spawnSync("codesign", ["--remove-signature", norm]);
  const built = { version: src.version, size: statSync(exe).size, sha256: sha256(exe), machoNormalizedSha256: sha256(norm), copyingSha256: sha256(join(out, "COPYING")) };
  if (args.includes("--record")) {
    lock.targets[target] = built;
    writeFileSync(lockFile, `${JSON.stringify(lock, null, 2)}\n`);
    console.log(`recorded ${target}: ${JSON.stringify(built)}`);
  } else {
    const pin = lock.targets[target];
    if (!pin) fail("no pin for this target yet; run once with --record");
    if (pin.machoNormalizedSha256 !== built.machoNormalizedSha256) {
      rmSync(out, { recursive: true, force: true });
      fail(`the built program differs from the pin (signature-stripped sha256 ${built.machoNormalizedSha256}, pinned ${pin.machoNormalizedSha256}); not staged`);
    }
  }
  console.log(`staged ${exe}\n${built.size} bytes, sha256 ${built.sha256}`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
