// Runs the staged, bundled git (scripts/stage-git.mjs) the way crates/lios-engine/src/history.rs does, with an EMPTY PATH and a temporary HOME,
// through every subcommand history.rs uses: init add commit log diff ls-files rm restore rev-parse merge-base ls-tree.
// Run: node scripts/stage-git.mjs && node --test scripts/ci/git-bundle.test.mjs   (skipped on a computer where git is not staged)
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const target = `${{ darwin: "darwin", linux: "linux", win32: "windows" }[process.platform]}-${process.arch === "arm64" ? "arm64" : "x64"}`;
const git = join(root, ".engine", target, "git", "bin", "git");
const skip = existsSync(git) ? false : "git is not staged for this computer (node scripts/stage-git.mjs)";
const scratch = mkdtempSync(join(tmpdir(), "lios-gitbundle-"));
test.after(() => rmSync(scratch, { recursive: true, force: true }));

const home = join(scratch, "home");
const work = join(scratch, "work");
const meta = join(work, ".lios-history");
mkdirSync(home); mkdirSync(meta, { recursive: true });
// The same arguments history.rs puts in front of every command (Repo::run).
const front = ["--literal-pathspecs", "--git-dir", meta, "--work-tree", work, "-c", "core.quotepath=false", "-c", "core.autocrlf=false", "-c", "core.safecrlf=false", "-c", "core.fsmonitor=false",
  "-c", "core.untrackedCache=false", "-c", "gc.auto=0", "-c", "maintenance.auto=false", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", "-c", "user.name=LiOS-Surf", "-c", "user.email=history@lios.invalid", "-c", "core.hooksPath=/dev/null"];
// Empty PATH, a temporary HOME, nothing else: no Xcode tools, no Homebrew, no /usr/bin/git can be reached by name.
const run = (...a) => spawnSync(git, [...front, ...a], { cwd: work, env: { PATH: "", HOME: home }, encoding: "utf8" });
const ok = (...a) => { const r = run(...a); assert.equal(r.status, 0, `git ${a.join(" ")} failed: ${r.stderr}`); return r.stdout; };

test("the bundled git links only system libraries", { skip }, () => {
  const out = spawnSync("otool", ["-L", git], { encoding: "utf8" }).stdout.split("\n").slice(1).map((l) => l.trim().split(" ")[0]).filter(Boolean);
  assert.ok(out.length > 0);
  for (const lib of out) assert.match(lib, /^(\/usr\/lib\/|\/System\/Library\/)/, `${lib} is not a system library`);
});

test("every command History uses works with an empty PATH and a temporary HOME", { skip }, () => {
  writeFileSync(join(work, "a.txt"), "one\n");
  writeFileSync(join(work, "big.bin"), "x");
  ok("init", "-q", "--template=");
  writeFileSync(join(meta, ".gitignore"), "*\n");
  writeFileSync(join(work, "naïve é.txt"), "unicode name\n");
  ok("add", "-A");
  assert.equal(run("diff", "--cached", "--quiet").status, 1); // something to save
  ok("commit", "-q", "--no-verify", "--allow-empty", "-m", "start", "-m", "Lios-Kind: start");
  const first = ok("rev-parse", "HEAD").trim();
  assert.match(first, /^[0-9a-f]{40}$/);
  assert.equal(run("rev-parse", "--verify", "-q", "HEAD").status, 0);
  assert.equal(run("rev-parse", "--verify", "-q", "nonsense").status, 1);
  assert.ok(ok("ls-files", "-z").includes("naïve é.txt")); // core.quotepath=false, -z
  // A file that grows large is dropped from what is saved from here on (ls-files -ci, rm --cached).
  mkdirSync(join(meta, "info"), { recursive: true });
  writeFileSync(join(meta, "info", "exclude"), "/big.bin\n");
  assert.equal(ok("ls-files", "-ci", "--exclude-standard", "-z"), "big.bin\0");
  writeFileSync(join(meta, "info", "exclude"), "/a.txt\n");
  assert.equal(ok("ls-files", "-ci", "--exclude-standard", "-z"), "a.txt\0");
  ok("rm", "-q", "-r", "--cached", "--ignore-unmatch", "--", "a.txt");
  ok("add", "-A");
  assert.equal(run("diff", "--cached", "--quiet").status, 1);
  ok("commit", "-q", "--no-verify", "--allow-empty", "-m", "second", "-m", "Lios-Kind: step");
  writeFileSync(join(meta, "info", "exclude"), "");
  writeFileSync(join(work, "a.txt"), "two\n");
  writeFileSync(join(work, "new.txt"), "new\n");
  ok("add", "-A");
  ok("commit", "-q", "--no-verify", "-m", "third", "-m", "Lios-Kind: step");
  // log (the exact format the History tab reads)
  const log = ok("log", "-n10", "--no-renames", "--name-status", "-z", "--format=%x01%H%x1f%ct%x1f%s%x1f%b").split("\x01").filter(Boolean);
  assert.equal(log.length, 3);
  assert.match(log[0], /\x1fthird\x1f/);
  assert.equal(ok("log", "-1", "--format=%s", first).trim(), "start");
  assert.equal(run("merge-base", "--is-ancestor", first, "HEAD").status, 0);
  assert.equal(ok("diff", "--name-only", "--diff-filter=A", "-z", first, "HEAD"), "new.txt\0");
  assert.ok(ok("ls-tree", "-r", "--name-only", first).includes("a.txt"));
  // Go back to the first step: restore the files from it.
  ok("restore", `--source=${first}`, "--worktree", "--", ".");
  assert.equal(readFileSync(join(work, "a.txt"), "utf8"), "one\n");
});

test("it never reads the person's own git settings", { skip }, () => {
  writeFileSync(join(home, ".gitconfig"), "[user]\n\tname = Somebody Else\n[core]\n\thooksPath = /nonexistent\n");
  writeFileSync(join(work, "b.txt"), "b\n");
  ok("add", "-A");
  ok("commit", "-q", "--no-verify", "-m", "fourth");
  assert.equal(ok("log", "-1", "--format=%an <%ae>").trim(), "LiOS-Surf <history@lios.invalid>");
});
