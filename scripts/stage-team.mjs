#!/usr/bin/env node
// The team part of the app: three files in Resources/team, and their checksums built into the app (docs/TEAM-PART.md, "What the package needs").
//   helper.js, worker.js   our team program (team/bin/helper.ts), packed with the pinned engine, which is a Bun; the same for every system
//   lios-link              the program for the direct line between two computers (team/link), built for this computer
// A build without them has a LiOS that says nothing of teams, so it may never come about by oversight: whatever is missing stops the build.
//   node scripts/stage-team.mjs --look "<LiOS-Surf.app | Resources folder>"      looks into a finished app; exit 0 only when all is as it was made
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NOTARY_VARIABLES } from "./release/signing.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const TRIPLES = { "darwin-arm64": "aarch64-apple-darwin", "darwin-x64": "x86_64-apple-darwin", "linux-x64": "x86_64-unknown-linux-gnu", "linux-arm64": "aarch64-unknown-linux-gnu", "windows-x64": "x86_64-pc-windows-msvc" };
export const linkName = (target) => (target.startsWith("windows") ? "lios-link.exe" : "lios-link");
/** In the order in which the app takes their sums (team_part.rs, `LIOS_TEAM_SHA256`). */
export const names = (target) => ["helper.js", "worker.js", linkName(target)];
export const NOTICES = ["TEAM-LINK-NOTICE.txt", "TEAM-LICENCES.md", "GEIST-OFL.txt"];
/** Smaller than this none of them can be: an empty or half written file is not taken. */
const LEAST = { "helper.js": 100_000, "worker.js": 5_000, "lios-link": 1_000_000, "lios-link.exe": 1_000_000 };
/** What no file we hand out may hold: the very list of the last gate, read from it, so that a build stops here and not after all the building. */
const LIST = /^NEEDLES='(.+)'$/m.exec(readFileSync(join(root, "scripts/check-no-exposure.sh"), "utf8"))?.[1];
if (!LIST) throw new Error("scripts/check-no-exposure.sh has no list NEEDLES any more; stage-team.mjs reads it");
/** The first such word in a file, or "". Homebrew's place on Linux is a name in our own lists, no build path (as in the gate). */
const leakIn = (bytes) => new RegExp(LIST).exec(bytes.toString("latin1").replaceAll("/home/linuxbrew", ""))?.[0] ?? "";

const sumOf = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const no = (why) => { throw new Error(`the team part can't be packed: ${why}`); };

/** The three files of a folder with their sums. It stops at the first that is missing or no whole file. */
export function threeOf(dir, target) {
  return names(target).map((name) => {
    const file = join(dir, name);
    if (!existsSync(file) || !statSync(file).isFile()) no(`${name} is missing in ${dir}`);
    if (statSync(file).size < LEAST[name]) no(`${name} has only ${statSync(file).size} bytes`);
    const leak = leakIn(readFileSync(file));
    if (leak) no(`${name} holds "${leak}"`);
    return { name, file, sum: sumOf(file) };
  });
}

/** `LIOS_TEAM_SHA256`, from the very files that go into the app: the link after it was signed, since signing writes it anew. */
export const sums = (three) => three.map((f) => f.sum).join(",");

function step(what, cmd, args, options) {
  const done = spawnSync(cmd, args, { stdio: "inherit", ...options });
  if ((done.status ?? 1) !== 0) no(`${what} failed${done.error ? `: ${done.error.message}` : ""}`);
}

/**
 * Packs helper.js and worker.js in a copy of team/ outside the checkout. The window is built from team/ui too and takes React from the nearest
 * node_modules: one in team/ would put a second React into the app. So none is ever made there, not even by a build that is broken off.
 */
export function packApart({ team, out, engine, env }) {
  if (existsSync(join(team, "node_modules"))) no(`${join(team, "node_modules")} is there, and the window would take its React from it; delete that folder and build again`);
  const apart = mkdtempSync(join(tmpdir(), "lios-team-")), copied = join(apart, "team"), left = new Set([join(team, "link"), join(team, "host/target")]); // Rust, and what it built
  try {
    cpSync(team, copied, { recursive: true, filter: (from) => !left.has(from) });
    // The engine is the Bun that will run them, so nothing else has to be on the computer that builds.
    const bun = { cwd: copied, env: { ...env, BUN_BE_BUN: "1" } };
    step("fetching the packages of team/", engine, ["install", "--frozen-lockfile"], bun);
    step("packing helper.js and worker.js", engine, ["-e", `const { pack } = await import(${JSON.stringify(join(copied, "tools/pack.ts"))}); await pack(${JSON.stringify(out)}, ${JSON.stringify(join(copied, "bin/helper.ts"))});`], bun);
  } finally { rmSync(apart, { recursive: true, force: true }); }
}

/** Makes the three files and their notices anew in `.engine/<target>/team` and gives the folder. */
export function stageTeam({ target, engine, targetDir }) {
  const triple = TRIPLES[target] ?? no(`there is no direct line for ${target}`);
  const team = join(root, "team"), out = join(root, ".engine", target, "team"), notices = join(root, ".engine", target, "team-notices");
  for (const dir of [out, notices]) { rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); }
  // Other people's packages are fetched and built here: nothing of an Apple account goes to them.
  const plain = Object.fromEntries(Object.entries(process.env).filter(([name]) => !NOTARY_VARIABLES.includes(name) && !name.startsWith("APPLE_")));
  packApart({ team, out, engine, env: plain });
  const linkDir = join(targetDir, "team-link");
  step("building lios-link", "cargo", ["build", "--release", "--locked", "--target", triple, "--target-dir", linkDir], { cwd: join(team, "link"), env: plain });
  const built = join(linkDir, triple, "release", linkName(target));
  if (!existsSync(built)) no(`lios-link was not built at ${built}`);
  copy(built, join(out, linkName(target)));
  // Apple's own chips' linker seals a program by itself, Intel's does not; a build with an identity signs it once more.
  if (target.startsWith("darwin")) step("sealing lios-link", "codesign", ["--force", "--sign", "-", join(out, linkName(target))]);
  step("collecting the licences of lios-link", process.execPath, [join(root, "scripts/rust-notice.mjs"), "--target", triple, "--out", join(notices, NOTICES[0])], { env: plain });
  copy(join(team, "LICENCES.md"), join(notices, NOTICES[1]));
  copy(join(team, "design/assets/Geist-OFL.txt"), join(notices, NOTICES[2]));
  threeOf(out, target);
  return { dir: out, notices };
}
function copy(from, to) {
  if (!existsSync(from)) no(`${from} is missing`);
  copyFileSync(from, to);
}

/** Looks into a finished app: exactly the three files, each the one whose sum the app holds, nothing of the build in them, the notices beside. */
export function lookInto(app, target, { want, binary, strict = target.startsWith("darwin") } = {}) {
  const resources = existsSync(join(app, "Contents/Resources")) ? join(app, "Contents/Resources") : app, dir = join(resources, "team"), wrong = [], lines = [];
  if (!existsSync(dir)) return { ok: false, lines: [`Resources/team is missing: this LiOS would have no teams`] };
  const there = readdirSync(dir).filter((n) => n !== ".DS_Store").sort(), should = [...names(target)].sort();
  if (there.join() !== should.join()) wrong.push(`Resources/team holds ${there.join(", ") || "nothing"} instead of ${should.join(", ")}`);
  const program = binary ?? join(app, "Contents/MacOS/lios-desktop"), inside = existsSync(program) ? readFileSync(program) : null;
  if (!inside) wrong.push(`the program ${program} is missing, so its sums can't be compared`);
  for (const name of names(target)) {
    const file = join(dir, name);
    if (!existsSync(file)) continue; // said above
    const bytes = readFileSync(file), sum = createHash("sha256").update(bytes).digest("hex");
    if (bytes.length < LEAST[name]) wrong.push(`${name} has only ${bytes.length} bytes`);
    // The app holds the sums as plain bytes (`SUMS`, three times 32); the compiler may lay the two halves of one apart.
    const halves = [sum.slice(0, 32), sum.slice(32)].map((half) => Buffer.from(half, "hex"));
    if (inside && !halves.every((half) => inside.includes(half))) wrong.push(`${name} is not the file whose sum is built into the app: LiOS would refuse to start it`);
    const leak = leakIn(bytes);
    if (leak) wrong.push(`${name} holds "${leak}"`);
    lines.push(`${name} ${bytes.length} bytes ${sum.slice(0, 16)}`);
  }
  if (want) for (const [n, name] of names(target).entries()) if (existsSync(join(dir, name)) && sumOf(join(dir, name)) !== want.split(",")[n]) wrong.push(`${name} was changed after its sum was taken`);
  for (const name of NOTICES) if (!existsSync(join(resources, "notices", name))) wrong.push(`the notice ${name} is missing`);
  if (strict && existsSync(join(dir, "lios-link"))) {
    const seal = spawnSync("codesign", ["--verify", "--strict", join(dir, "lios-link")], { encoding: "utf8" });
    if (seal.status !== 0) wrong.push(`lios-link has no valid signature: ${(seal.stderr ?? "").trim()}`);
  }
  return { ok: wrong.length === 0, lines: wrong.length ? wrong : lines };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = process.argv[process.argv.indexOf("--look") + 1];
  if (!process.argv.includes("--look") || !app) { console.error('usage: node scripts/stage-team.mjs --look "<LiOS-Surf.app>"'); process.exit(2); }
  const os = { darwin: "darwin", win32: "windows", linux: "linux" }[process.platform], r = lookInto(resolve(app), `${os}-${process.arch === "arm64" ? "arm64" : "x64"}`);
  console.log(`${r.ok ? "OK: the team part is in the app" : "FAIL: the team part"}\n  ${r.lines.join("\n  ")}`);
  process.exit(r.ok ? 0 : 1);
}
