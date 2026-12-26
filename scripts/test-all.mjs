#!/usr/bin/env node
// Every test, on one commit: nothing uncommitted, our own crates compiled afresh, all under one hold of the build lock.
// LIOS_TESTS_AT_ONCE: how many test files run at once (3). A failure is a failure: nothing is tried again.
// Usage: sh scripts/lios-cargo node scripts/test-all.mjs [--allow-dirty] [cargo test arguments, instead of --workspace]
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cleanOwnCrates, headOfCleanTree } from "./release/one-commit.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const given = process.argv.slice(2);
const dirty = given.includes("--allow-dirty");
const which = given.filter((a) => a !== "--allow-dirty");
const commit = dirty ? null : headOfCleanTree(root);
console.log(commit ? `testing ${commit}` : "testing uncommitted files: not proof of any commit");
cleanOwnCrates(root, "dev");
process.env.CARGO_INCREMENTAL = "0"; // 1.5 GB nobody reads again

const started = Date.now();
const rows = [];
const failures = [];
let ignored = 0;
/** The lines that say what went wrong; after "panicked at" comes what the test itself says, so the four lines behind it belong to it. */
const said = (text) => text.split("\n").filter((l, i, all) => /^error|FAILED|panicked|^not ok|: error TS/.test(l) || all.slice(Math.max(0, i - 4), i).some((x) => x.includes("panicked at"))).slice(0, 90).map((l) => l.slice(0, 600)).join("\n");
function step(name, cmd, args) {
  const done = spawnSync(cmd, args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 });
  const text = `${done.stdout}\n${done.stderr}`;
  if (done.status !== 0) failures.push(`${name}\n${said(text)}`);
  return { ok: done.status === 0, text };
}
rows.push(["tsc", step("tsc", "npx", ["tsc", "--noEmit"]).ok ? "ok" : "FAILED"]);
const ui = step("test:ui", "npm", ["run", "-s", "test:ui"]);
rows.push(["test:ui", `${ui.ok ? "ok" : "FAILED"} ${[...ui.text.matchAll(/^# (pass|fail) (\d+)/gm)].map((m) => `${m[2]} ${m[1]}`).join(", ")}`]);
rows.push(["test:office", step("test:office", "npm", ["run", "-s", "test:office"]).ok ? "ok" : "FAILED"]);
for (const [name, args, cwd] of [["test:share", ["run", "-s", "test:share"]], ["recordings", ["test", "src/recordings"]], ["post office", ["test"], "server/post"]])
  rows.push([name, step(name, "bun", cwd ? ["--cwd", cwd, ...args] : args).ok ? "ok" : "FAILED"]);
rows.push(["loaded", step("loaded", "node", ["scripts/loaded.mjs"]).ok ? "ok" : "FAILED"]);
step("programs", "cargo", ["build", "-p", "lios-gateway", "-p", "lios-testkit", "--bins"]);
const atOnce = Math.max(1, Number(process.env.LIOS_TESTS_AT_ONCE ?? 3));
const timesFile = join(root, "target", "test-times.json");
const times = existsSync(timesFile) ? JSON.parse(readFileSync(timesFile, "utf8")) : {};
const totals = { passed: 0, failed: 0 };
/** Reads what cargo and the test files said. One stream: cargo names the test file on one line, the result comes on a later one. */
function read(text) {
  let file = "";
  for (const line of text.split("\n")) {
    const at = line.match(/^\s+Running (?:unittests )?(\S+) \(.*\/([^/]+?)-[0-9a-f]+\)/) ?? line.match(/^\s+(Doc-tests) (\S+)/);
    if (at) file = at[2];
    const result = line.match(/^test result: (\S+) (\d+) passed; (\d+) failed; (\d+) ignored/);
    if (!result) continue;
    totals.passed += Number(result[2]); totals.failed += Number(result[3]); ignored += Number(result[4]);
    rows.push([file, `${result[1]} ${result[2]} passed, ${result[3]} failed, ${result[4]} ignored`]);
  }
}
if (which.length) read(step("cargo test", "sh", ["-c", 'cargo test --no-fail-fast "$@" 2>&1', "sh", ...which]).text);
else if (step("compile", "cargo", ["test", "--workspace", "--no-run"]).ok) {
  // The unit tests measure times and have the Mac to themselves; then the test files, longest first, a few at once. Each is still one process with one
  // thread, and --workspace stays in every call: without it cargo would choose other features and compile again.
  for (const kind of ["--lib", "--bins", "--doc"]) read(step(`cargo test ${kind}`, "sh", ["-c", `cargo test --workspace --no-fail-fast ${kind} 2>&1`]).text);
  const { packages } = JSON.parse(execFileSync("cargo", ["metadata", "--no-deps", "--format-version", "1"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 }));
  const files = new Map(); // one name can stand in two crates: they run in one call
  for (const p of packages) for (const t of p.targets) if (t.kind.includes("test") && t.test) files.set(t.name, (files.get(t.name) ?? 0) + 1);
  const queue = [...files.keys()].sort((x, y) => (times[y] ?? 60) - (times[x] ?? 60));
  const seen = new Map();
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let name = queue.shift(); name; name = queue.shift()) {
      const from = Date.now();
      const done = await new Promise((resolve) => {
        const child = spawn("sh", ["-c", 'cargo test --workspace --no-fail-fast --test "$1" 2>&1', "sh", name], { cwd: root });
        let text = "";
        child.stdout.setEncoding("utf8").on("data", (d) => { text += d; });
        child.on("close", (status) => resolve({ status, text }));
      });
      times[name] = Math.round((Date.now() - from) / 100) / 10;
      seen.set(name, done.text);
      const results = [...done.text.matchAll(/^test result: /gm)].length;
      if (done.status !== 0) failures.push(`${name}\n${said(done.text)}`);
      else if (results !== files.get(name)) failures.push(`${name}: ${files.get(name)} test programs expected, ${results} reported`);
      console.log(`${done.status === 0 ? "ok    " : "FAILED"} ${name} ${times[name]} s`);
    }
  }));
  for (const name of [...seen.keys()].sort()) read(seen.get(name));
  writeFileSync(timesFile, JSON.stringify(times));
}
// A test that was killed, or that failed, leaves its folders behind: "lios-<name>-<process>" and its home "lh-<process>", made during this run by a
// process that is gone.
for (const [folder, name] of [tmpdir(), ...(process.platform === "win32" ? [] : ["/tmp"])].flatMap((at) => readdirSync(at).map((n) => [at, n]))) {
  const pid = name.match(/^(?:lios-.*|lh)-(\d+)(?:-\d+)?$/)?.[1];
  if (!pid) continue;
  try { process.kill(Number(pid), 0); continue; } catch (e) { if (e.code !== "ESRCH") continue; }
  try { const at = join(folder, name); if (statSync(at).birthtimeMs >= started) rmSync(at, { recursive: true, force: true }); } catch { /* it is somebody else's by now */ }
}
if (commit && headOfCleanTree(root) !== commit) failures.push("the checkout moved while the tests ran");
console.log(rows.map(([name, result]) => `${name.padEnd(28)} ${result}`).join("\n"));
if (failures.length) console.log(`\n${failures.join("\n\n")}`);
console.log(`\n${failures.length ? "FAILED" : `all passed: ${totals.passed} Rust tests, ${ignored} ignored (not run)`}${commit ? ` on ${commit}` : ""} in ${Math.round((Date.now() - started) / 60000)} min`);
process.exit(failures.length ? 1 : 0);
