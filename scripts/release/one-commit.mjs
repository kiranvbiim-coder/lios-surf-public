// One commit in, one app out. Every worktree builds into the main checkout's target folder and cargo names the same crate the same there, so
// without this a build can pick up what another worktree compiled a moment ago.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

function run(cmd, args, cwd) {
  const done = spawnSync(cmd, args, { cwd, encoding: "utf8" });
  if (done.status !== 0) throw new Error(`${cmd} ${args.join(" ")}: ${done.stderr}`);
  return done.stdout;
}

/** The commit checked out, or an error when a file differs from it, or when other worktrees exist and the build lock is not held. */
export function headOfCleanTree(root) {
  // Tauri writes src-tauri/gen/schemas anew at every build, for editors only and another one on each system; nothing of it goes into the app.
  const changed = run("git", ["status", "--porcelain", "--", ".", ":(exclude)src-tauri/gen/schemas"], root).trim();
  if (changed) throw new Error(`not one commit: these files differ from it\n${changed}`);
  const worktrees = run("git", ["worktree", "list", "--porcelain"], root).split("\n").filter((l) => l.startsWith("worktree ")).length;
  if (worktrees > 1 && process.env.LIOS_BUILD_LOCK !== "held") throw new Error("other worktrees share the build folder; run it as: sh scripts/lios-cargo <command>");
  return run("git", ["rev-parse", "HEAD"], root).trim();
}

/** The version of a build, which the updater compares: build 24 is 0.1.2400, its cure 24.1 is 0.1.2401. */
export function versionOf(build) {
  const [main, cure = 0] = String(build).split(".").map(Number);
  return `0.1.${main * 100 + cure}`;
}

/** The number of this build (engineering/build-number.json), or an error when it was used: an installed build has the tag `installed-<number>`, a save point `save-<number>`. */
export function freshBuildNumber(root) {
  const { build } = JSON.parse(readFileSync(join(root, "engineering/build-number.json"), "utf8"));
  const used = run("git", ["tag", "-l", `installed-${build}`, `installed-${build}.*`, `save-${build}`], root).trim();
  if (used) throw new Error(`build ${build} is out already (${used.split("\n").join(", ")}); raise engineering/build-number.json`);
  return build;
}

/** Throws away what cargo compiled of our own crates (not of the libraries we use), so all of it is compiled from this checkout. */
export function cleanOwnCrates(root, profile) {
  // Nothing was ever compiled here: nothing to throw away. (A fresh machine also has none of the libraries yet, and `cargo clean --offline` then fails.)
  const target = process.env.CARGO_TARGET_DIR ?? join(root, "target");
  if (!existsSync(join(target, profile === "dev" ? "debug" : profile))) return;
  const members = JSON.parse(run("cargo", ["metadata", "--no-deps", "--offline", "--format-version", "1"], root)).packages.map((p) => p.name);
  run("cargo", ["clean", "--offline", "--profile", profile, ...members.flatMap((m) => ["-p", m])], root);
}

/** Whether a file, or some file in a folder, has the commit in it. */
export function holdsCommit(path, commit) {
  if (statSync(path).isDirectory()) return readdirSync(path).some((name) => holdsCommit(join(path, name), commit));
  return readFileSync(path).includes(commit);
}
