// Tests the portable gates, mirroring scripts/test-release-clean.sh plus the exposure rules. Run: node --test scripts/ci/gates.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { pathSearchInSource, windowWords, bundleNatives, bundleGateway, bundleGit, exposureBinary, exposureModule, releaseClean, releaseFeatures, releaseFeaturesFromCargo, TEST_HOOK_NEEDLES, strings, stubsInSource } from "./gates.mjs";

const tmp = mkdtempSync(join(tmpdir(), "lios-gates-"));
const file = (name, content) => { const p = join(tmp, name); mkdirSync(join(p, ".."), { recursive: true }); writeFileSync(p, content); return p; };
const noStubs = join(tmp, "norepo"); mkdirSync(noStubs);
const emptyDist = join(tmp, "emptydist"); mkdirSync(emptyDist);
const opts = { dist: emptyDist, repo: noStubs };
test.after(() => rmSync(tmp, { recursive: true, force: true }));

test("a clean binary and window pass", () => assert.equal(releaseClean(file("clean.bin", "nothing to see here"), opts).ok, true));
test("a terminal command in the binary fails", () => {
  assert.equal(releaseClean(file("t1.bin", "x terminal_open y"), opts).ok, false);
  assert.equal(releaseClean(file("t2.bin", "x open_in_terminal y"), opts).ok, false);
});
test("a test bridge string fails, and the control accepts it", () => {
  const bin = file("bridge.bin", "x LIOS_TEST_BRIDGE y");
  assert.equal(releaseClean(bin, opts).ok, false);
  assert.equal(releaseClean(bin, { ...opts, expectBridge: true }).ok, true);
  assert.equal(releaseClean(file("nobridge.bin", "plain"), { ...opts, expectBridge: true }).ok, false);
});
test("a window holding the terminal library fails", () => {
  const dist = join(tmp, "dirtydist"); mkdirSync(dist);
  writeFileSync(join(dist, "a.js"), "new Terminal from @xterm/xterm");
  assert.equal(releaseClean(file("c2.bin", "plain"), { ...opts, dist }).ok, false);
});
test("an address that is not ours fails, in the binary and in the window", () => {
  assert.equal(releaseClean(file("addr.bin", "mail x@limuria.com"), opts).ok, false);
  const dist = join(tmp, "addrdist"); mkdirSync(dist);
  writeFileSync(join(dist, "a.js"), "https://limuria.com");
  assert.equal(releaseClean(file("addr2.bin", "someone@example.com"), { ...opts, dist }).ok, false);
});
test("wide (Windows) strings are seen", () => {
  const wide = Buffer.from("terminal_open", "utf16le");
  assert.equal(releaseClean(file("wide.bin", Buffer.concat([Buffer.from([1, 2, 3]), wide])), opts).ok, false);
  assert.deepEqual(strings(wide, 6), ["terminal_open"]);
});
test("a stub in the source fails and a stub under tests/ does not", () => {
  const repo = join(tmp, "stubrepo");
  file("stubrepo/crates/a/src/lib.rs", "fn f() { todo!(\"x\") }\n");
  assert.equal(stubsInSource(repo).length, 1);
  file("stubrepo2/crates/a/tests/t.rs", "fn f() { todo!() }\n");
  assert.equal(stubsInSource(join(tmp, "stubrepo2")).length, 0);
});
test("exposure: build paths and our names in a binary fail", () => {
  assert.equal(exposureBinary(file("e1.bin", "ok text here only")).length, 0);
  assert.equal(exposureBinary(file("e2.bin", "panic at /Users/someone/src/x.rs")).length, 1);
  assert.equal(exposureBinary(file("e3.bin", "C:\\Users\\runner\\x")).length, 1);
  assert.equal(exposureBinary(file("e4.bin", "/home/runner/work/x")).length, 1);
});
test("exposure: a module with source, build files or tests fails; open-source trees are allowed", () => {
  file("mod-ok/module.json", "{}"); file("mod-ok/notices/a.py", "x"); file("mod-ok/server/engine.so", "binary-ish");
  assert.deepEqual(exposureModule(join(tmp, "mod-ok")), []);
  file("mod-bad/module.json", "{}"); file("mod-bad/server/app.py", "x"); file("mod-bad/requirements.txt", "x"); file("mod-bad/tests/a.bin", "x");
  assert.equal(exposureModule(join(tmp, "mod-bad")).length, 3);
  assert.equal(exposureModule(join(tmp, "norepo")).length, 1);
});

test("an app without the engine's native add-on fails the bundle gate; a wrong file fails too", () => {
  const rel = "Resources/natives/19.8.14/embedded-22ed3aef2d63390f/pi_natives.darwin-arm64.node";
  const app = join(tmp, "res");
  mkdirSync(app, { recursive: true });
  const missing = bundleNatives(app, { hostTarget: "darwin-arm64" });
  assert.equal(missing.ok, false);
  assert.match(missing.lines.join("\n"), /not inside the app/);
  file(`res/${rel.replace("Resources/", "")}`, "not the pinned add-on");
  assert.equal(bundleNatives(app, { hostTarget: "darwin-arm64" }).ok, false);
  assert.equal(bundleNatives(app, { hostTarget: "linux-x64" }).ok, false, "Linux has a pinned add-on too");
  assert.equal(bundleNatives(app, { hostTarget: "no-such-system" }).ok, true, "a system with no pinned add-on is skipped, and says so");
});

function window(name, entryJs, otherJs = "x") {
  const d = join(tmp, name);
  file(`${name}/index.html`, '<script type="module" src="/assets/index-a.js"></script>');
  file(`${name}/assets/index-a.js`, entryJs);
  file(`${name}/assets/DevTools-b.js`, `${otherJs} Runs on this computer, in the project folder, as you; All 3 engine commands. Parameters go in as JSON`);
  return d;
}
test("the built window: a clean one passes; the engine's product name or an up-front developer screen fails", () => {
  assert.equal(windowWords(window("w-ok", 'import("./DevTools-b.js"); "Continue in the full terminal"')).ok, true);
  // The brand swap code writes the name with a bracketed letter, so it passes like any other code.
  assert.equal(windowWords(window("w-brand", 'n.replace(/om[p]/g,"LiOS").replace(/\\.om[p]\\b/g,".lios")')).ok, true);
  const bad = windowWords(window("w-name", 'x "Continue in OMP\'s terminal" y'));
  assert.equal(bad.ok, false); assert.match(bad.lines.join("\n"), /names the engine/);
  assert.equal(windowWords(window("w-name2", 'x "ask omp to" y')).ok, false);
  // The sheet library's list of word pieces may hold "omp" between two bars; the same file with the name elsewhere still fails.
  const sheet = (name, text) => { const d = window(name, 'x "a" y'); file(`${name}/assets/SheetScreen-c.js`, text); return d; };
  assert.equal(windowWords(sheet("w-list", '"lal|hin| ey|omp|da |bo |ilu"')).ok, true);
  assert.equal(windowWords(sheet("w-list2", '"lal|hin| ey|omp|da |bo |ilu"; "ask omp to"')).ok, false);
  assert.equal(windowWords(window("w-list3", '"lal|hin| ey|omp|da |bo |ilu"')).ok, false);
  const up = windowWords(window("w-dev", 'x "Runs on this computer, in the project folder, as you" y'));
  assert.equal(up.ok, false); assert.match(up.lines.join("\n"), /first-loaded/);
});

test("a PATH search for the engine in the source, or a binary that can be pointed at another engine, fails", () => {
  const repo = join(tmp, "pathrepo"); mkdirSync(join(repo, "src-tauri", "src"), { recursive: true });
  const rs = (code) => writeFileSync(join(repo, "src-tauri", "src", "x.rs"), code);
  rs("// uses std::env::var_os(\"PATH\") in a comment\nfn a() {}\n");
  assert.deepEqual(pathSearchInSource(repo), []);
  for (const bad of ['let p = std::env::var_os("PATH");', 'which::which("omp")', 'Command::new("omp")']) { rs(`fn a() { ${bad} }\n`); assert.equal(pathSearchInSource(repo).length, 1, bad); }
  assert.equal(releaseClean(file("pointable.bin", "x LIOS_ENGINE_PATH y"), opts).ok, false);
  assert.equal(releaseClean(file("fixed.bin", "x nothing y"), opts).ok, true);
  assert.deepEqual(pathSearchInSource(), [], "the real source");
});

test("bundle-gateway: the program must ship, be the built file and hold no build path", () => {
  const app = join(tmp, "gw-app");
  const built = join(tmp, "gw-built");
  mkdirSync(join(app, "gateway"), { recursive: true });
  mkdirSync(built, { recursive: true });
  const put = (dir, name, body) => { writeFileSync(join(dir, name), body, { mode: 0o755 }); };
  put(built, "lios-gateway", "gateway program");
  const missing = bundleGateway(app, { built, mac: false, windows: false });
  assert.equal(missing.ok, false);
  assert.match(missing.lines.join("\n"), /lios-gateway is not inside the app/);
  put(join(app, "gateway"), "lios-gateway", "another program");
  assert.match(bundleGateway(app, { built, mac: false, windows: false }).lines.join("\n"), /lios-gateway in the app is not the file the build made/);
  put(join(app, "gateway"), "lios-gateway", "gateway program");
  assert.equal(bundleGateway(app, { built, mac: false, windows: false }).ok, true);
  put(built, "lios-gateway", "gateway program /Users/someone/src/x.rs"); put(join(app, "gateway"), "lios-gateway", "gateway program /Users/someone/src/x.rs");
  assert.match(bundleGateway(app, { built, mac: false, windows: false }).lines.join("\n"), /lios-gateway: .*contains/);
  assert.equal(bundleGateway(app, { mac: false, windows: false }).ok, false, "with no build to compare against the gate does not pass");
});

test("a binary holding the engine's test hook fails the release gate", () => {
  assert.equal(releaseClean(file("hook.bin", `x ${TEST_HOOK_NEEDLES[0]} y`), opts).ok, false);
  assert.equal(releaseClean(file("nohook.bin", "x hold nothing y"), opts).ok, true);
  const wide = Buffer.from(`${TEST_HOOK_NEEDLES[0]}`, "utf16le");
  assert.equal(releaseClean(file("hookwide.bin", Buffer.concat([Buffer.from([1, 2]), wide])), opts).ok, false);
});

test("the hook's marker in the gate is the one the engine source uses", () => {
  const engine = readFileSync(join(import.meta.dirname, "..", "..", "crates", "lios-engine", "src", "engine.rs"), "utf8");
  assert.ok(engine.includes(`TEST_HOOK_MARKER: &str = "${TEST_HOOK_NEEDLES[0]}"`));
});

test("a binary that can record engine frames (LIOS_RECORD_FRAMES) fails the release gate, and the gate's name is the one the source uses", () => {
  const record = readFileSync(join(import.meta.dirname, "..", "..", "crates", "lios-engine", "src", "record.rs"), "utf8");
  assert.ok(record.includes(`ENV: &str = "${TEST_HOOK_NEEDLES[1]}"`));
  assert.ok(record.split("\n").slice(0, 12).join("\n").includes("unverified-engine"), "the module says it is a test build feature");
  assert.equal(releaseClean(file("record.bin", `x ${TEST_HOOK_NEEDLES[1]} y`), opts).ok, false);
});

const CLEAN_TREE = 'lios-desktop v0.1.0 (/x)\n├── lios-engine feature "default"\n│   └── lios-engine v0.1.0 (/x/crates/lios-engine)\n└── lios-engine feature "os-keychain"\n';
test("a Cargo feature set with unverified-engine, or the test crate, fails; the real shape passes", () => {
  assert.equal(releaseFeatures(CLEAN_TREE).ok, true);
  assert.equal(releaseFeatures(`${CLEAN_TREE}└── lios-engine feature "unverified-engine"\n`).ok, false);
  assert.equal(releaseFeatures(`${CLEAN_TREE}└── lios-testkit v0.1.0 (/x/crates/lios-testkit)\n`).ok, false);
  assert.equal(releaseFeatures(`${CLEAN_TREE}└── my-lios-testkit-helper v1.0.0\n`).ok, true, "a name that only contains the crate's name");
});

test("the Cargo gate runs cargo tree for the desktop app and reports a cargo that cannot run as not run", () => {
  let seen;
  const ok = releaseFeaturesFromCargo({ cargo: "cargo", run: (cmd, args) => { seen = [cmd, ...args]; return { status: 0, stdout: CLEAN_TREE }; } });
  assert.equal(ok.ok, true);
  assert.deepEqual(seen, ["cargo", "tree", "-e", "normal,build,features", "-p", "lios-desktop", "--locked"]);
  const bad = releaseFeaturesFromCargo({ run: () => ({ status: 0, stdout: `${CLEAN_TREE}└── lios-engine feature "unverified-engine"\n` }) });
  assert.equal(bad.ok, false);
  const broke = releaseFeaturesFromCargo({ run: () => ({ status: 101, stdout: "", stderr: "no" }) });
  assert.equal(broke.ok, false); assert.equal(broke.couldNotRun, true);
});

test("the real shipping Cargo feature set is clean", { skip: spawnSync("cargo", ["--version"]).status !== 0 }, () => {
  const r = releaseFeaturesFromCargo();
  assert.equal(r.ok, true, r.lines.join("\n"));
});

// The bundled git (needs `node scripts/stage-git.mjs` first; skipped where it is not staged or not pinned for this computer).
const gitStaged = join(process.cwd(), ".engine", `darwin-${process.arch === "arm64" ? "arm64" : "x64"}`, "git");
const gitSkip = process.platform !== "darwin" || process.arch !== "arm64" || !existsSync(join(gitStaged, "bin", "git")) ? "git is not staged" : false;
const gitResources = (name) => {
  const r = join(tmp, name);
  mkdirSync(join(r, "git", "bin"), { recursive: true }); mkdirSync(join(r, "notices"), { recursive: true });
  copyFileSync(join(gitStaged, "bin", "git"), join(r, "git", "bin", "git")); chmodSync(join(r, "git", "bin", "git"), 0o755);
  copyFileSync(join(gitStaged, "COPYING"), join(r, "notices", "GIT-COPYING"));
  writeFileSync(join(r, "notices", "GIT-NOTICE.md"), "x");
  return r;
};
test("the bundled git passes when it is the pinned build with its licence", { skip: gitSkip }, () => assert.equal(bundleGit(gitResources("git-ok")).ok, true));
test("a git that is not the pinned build fails the gate", { skip: gitSkip }, () => {
  const r = gitResources("git-tampered");
  const bytes = readFileSync(join(r, "git", "bin", "git"));
  bytes[40000] ^= 0xff; // inside the program's code
  writeFileSync(join(r, "git", "bin", "git"), bytes);
  assert.equal(bundleGit(r).ok, false);
});
test("a git shipped without its licence text fails the gate", { skip: gitSkip }, () => {
  const r = gitResources("git-nolicence");
  rmSync(join(r, "notices", "GIT-COPYING"));
  assert.equal(bundleGit(r).ok, false);
});

// A licence file that is in the repository and not in the app is a licence not given.
test("the font licences ship in the app, in the development and in the shipping list", () => {
  const notice = readFileSync("docs/FONTS-NOTICE.md", "utf8");
  for (const name of ["Mona Sans", "Inter", "JetBrains Mono", "SIL OPEN FONT LICENSE Version 1.1"]) assert.ok(notice.includes(name), name);
  const line = '"../docs/FONTS-NOTICE.md": "notices/FONTS-NOTICE.md"';
  for (const list of ["src-tauri/tauri.conf.json", "scripts/tauri-build.mjs"]) assert.ok(readFileSync(list, "utf8").includes(line), list);
});
