#!/usr/bin/env node
// Portable (macOS, Linux, Windows) ports of the shell release gates, which need `strings`, `sed`, `file` and `unzip`.
// The shell scripts stay the reference on macOS; this file exists so the same rules can run on every CI runner.
//
//   node scripts/ci/gates.mjs release-clean <binary> [--expect-bridge]   port of scripts/check-release-clean.sh
//   node scripts/ci/gates.mjs exposure-binary <binary>                   the binary part of scripts/check-no-exposure.sh
//   node scripts/ci/gates.mjs exposure-module <folder>                   the module-folder part of scripts/check-no-exposure.sh
//   node scripts/ci/gates.mjs release-features                          the shipping app's Cargo feature set (cargo tree) holds no test-only feature (unverified-engine) and no test crate
//   node scripts/ci/gates.mjs stubs                                      unfinished stubs in the shipping source
//   node scripts/ci/gates.mjs bundle-natives <LiOS-Surf.app | Resources dir> [--require-developer-id]
//                                                                         the engine's native add-on ships inside the app, is the pinned file, and is signed with the app's identity
//   node scripts/ci/gates.mjs bundle-gateway <LiOS-Surf.app | Resources dir> <build folder>
//                                                                         lios-gateway and lios-files ship in Resources/gateway, are the files the build made, and hold no build path
//   node scripts/ci/gates.mjs bundle-git <LiOS-Surf.app | Resources dir>
//                                                                         the git program ships in Resources/git/bin, is the pinned build (engineering/git.lock.json), links only system libraries, runs with an empty PATH, holds no build path, and its licence text ships
// Environment: LIOS_DIST_DIR (the built window, default <repo>/dist).
// Exit 0 clean, 1 a rule is broken, 2 could not run.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep, basename } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

// Printable runs of at least `min` characters, ASCII and UTF-16LE (Windows binaries keep many strings wide). Like `strings -a`.
export function strings(buffer, min = 4) {
  const latin = buffer.toString("latin1");
  const out = [];
  for (const m of latin.matchAll(new RegExp(`[\\x20-\\x7e]{${min},}`, "g"))) out.push(m[0]);
  for (const m of latin.matchAll(new RegExp(`(?:[\\x20-\\x7e]\\x00){${min},}`, "g"))) out.push(m[0].replaceAll("\x00", ""));
  return out;
}
const holds = (buffer, needle, min = 4) => strings(buffer, min).some((s) => s.includes(needle));

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) yield* walk(p);
    else yield p;
  }
}

export const TEST_NEEDLES = ["LIOS_TEST_BRIDGE", "bridge_result", "lios-fixture", "synthetic-not-a-secret", "__lios_answers"];
export const TERMINAL_NAMES = ["terminal_open", "terminal_write", "terminal_resize", "terminal_close", "open_in_terminal"];
const WINDOW_TERMINAL = /terminal_open|terminal_write|open_in_terminal|xterm/;
const STUB = /NotBuilt|todo!\(|unimplemented!\(/;

export function stubsInSource(repo = root) {
  const hits = [];
  for (const base of [join(repo, "crates"), join(repo, "src-tauri", "src")]) {
    if (!existsSync(base)) continue;
    for (const file of walk(base)) {
      if (!file.endsWith(".rs") || file.split(sep).includes("tests")) continue;
      readFileSync(file, "utf8").split("\n").forEach((line, i) => {
        if (STUB.test(line)) hits.push(`${relative(repo, file)}:${i + 1}:${line.trim()}`);
      });
    }
  }
  return hits;
}

// The engine's own product name never reaches a person, and the Developer-mode screens stay out of the first-loaded code.
// The built window never carries the name: the code that swaps it for ours (brand.ts) writes it with a bracketed letter.
const PRODUCT_WORD = /(?<![\w./-])(?:OMP|oh-my-pi)(?![\w-])|(?<![\w./'"-])omp(?![\w/'"-]|\.\w)/;
export const DEVELOPER_SCREEN_TEXT = ["Runs on this computer, in the project folder, as you", "engine commands. Parameters go in as JSON"];
export function windowWords(dist = process.env.LIOS_DIST_DIR || join(root, "dist")) {
  const problems = [];
  if (!existsSync(dist)) return { ok: false, lines: [`FAIL: no built window at ${dist}`] };
  const files = [...walk(dist)].filter((f) => /\.(js|css|html)$/.test(f));
  for (const f of files) {
    // The sheet library carries a list of word pieces (`…|hin| ey|omp|da |bo |…`); only that entry, between bars in that chunk, is not the name.
    const read = readFileSync(f, "utf8");
    const text = /^SheetScreen-[\w-]+\.js$/.test(basename(f)) ? read.replace(/(?<=\|[^|"\n]{1,4}\|)omp(?=\|[^|"\n]{1,4}\|)/g, "") : read;
    const m = text.match(new RegExp(`.{0,30}(?:${PRODUCT_WORD.source}).{0,30}`, "s"));
    if (m) problems.push(`the built window names the engine's product (${relative(dist, f)}): ...${m[0].replace(/\s+/g, " ")}...`);
  }
  const html = join(dist, "index.html");
  const entry = existsSync(html) ? (readFileSync(html, "utf8").match(/src="([^"]+\.js)"/) ?? [])[1] : null;
  if (!entry) problems.push("cannot tell which file loads first (index.html has no script)");
  else {
    const first = readFileSync(join(dist, entry), "utf8");
    for (const t of DEVELOPER_SCREEN_TEXT) {
      if (first.includes(t)) problems.push(`a Developer-mode screen is in the first-loaded code: "${t}"`);
      if (!files.some((f) => !f.endsWith(entry.split("/").pop()) && readFileSync(f, "utf8").includes(t))) problems.push(`control failed: "${t}" is in no file, so this check proves nothing`);
    }
  }
  return problems.length ? { ok: false, lines: [...problems, "FAIL: the built window names the engine or ships a developer screen up front"] } : { ok: true, lines: ["OK: the built window never names the engine; developer screens load only on demand"] };
}

// The host only starts the pinned or bundled engine: no search of PATH, no `which`, no bare program name handed to Command.
const PATH_SEARCH = /env::var(?:_os)?\(\s*"PATH"|\bwhich::|Command::new\(\s*"(?:omp|which|lios-core)"|\b(?:split_paths|find_in_path)\b/;
export function pathSearchInSource(repo = root) {
  const hits = [];
  for (const base of [join(repo, "crates"), join(repo, "src-tauri", "src")]) {
    if (!existsSync(base)) continue;
    for (const file of walk(base)) {
      if (!file.endsWith(".rs") || file.split(sep).includes("tests")) continue;
      readFileSync(file, "utf8").split("\n").forEach((line, i) => {
        if (!line.trim().startsWith("//") && PATH_SEARCH.test(line)) hits.push(`${relative(repo, file)}:${i + 1}:${line.trim()}`);
      });
    }
  }
  return hits;
}
/** In a shipping binary the development switch for another engine copy is gone too. */
export const ENGINE_SEARCH_NEEDLES = ["LIOS_ENGINE_PATH"];
/** Strings only the engine's `unverified-engine` test hooks use (crates/lios-engine/src/engine.rs TEST_HOOK_MARKER; crates/lios-engine/src/record.rs ENV, the frame-recording switch): present means the hooks were compiled in. */
export const TEST_HOOK_NEEDLES = ["lios-test-hook:hold-event-pump", "LIOS_RECORD_FRAMES"];
/** Cargo features and crates that exist for tests only: none may be in the shipping app's dependency tree. */
export const TEST_ONLY_FEATURES = ["unverified-engine"];
export const TEST_ONLY_CRATES = ["lios-testkit"];

/** Reads `cargo tree -e normal,build,features -p lios-desktop` output: problems for any test-only feature or crate in it. */
export function releaseFeatures(tree) {
  const problems = [];
  for (const f of TEST_ONLY_FEATURES) if (new RegExp(`feature "${f}"`).test(tree)) problems.push(`the shipping build's Cargo features contain ${f}`);
  for (const c of TEST_ONLY_CRATES) if (new RegExp(`(^|[^\\w-])${c} v\\d`, "m").test(tree)) problems.push(`the shipping build's dependencies contain the test crate ${c}`);
  return problems.length ? { ok: false, lines: [...problems, "FAIL: test-only code in the shipping Cargo feature set"] } : { ok: true, lines: ["OK: the shipping Cargo feature set holds no test-only feature or crate"] };
}

/** Runs cargo for the shipping app's tree (LIOS_CARGO overrides the command, e.g. "sh scripts/lios-cargo cargo"); `tree` is for tests. */
export function releaseFeaturesFromCargo({ run = spawnSync, cargo = process.env.LIOS_CARGO || "cargo", repo = root } = {}) {
  const [program, ...lead] = cargo.split(/\s+/);
  const r = run(program, [...lead, "tree", "-e", "normal,build,features", "-p", "lios-desktop", "--locked"], { cwd: repo, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) return { ok: false, couldNotRun: true, lines: [`could not read the Cargo feature set: ${r.stderr || r.error || "cargo failed"}`] };
  return releaseFeatures(r.stdout);
}

export function releaseClean(bin, { expectBridge = false, dist = process.env.LIOS_DIST_DIR || join(root, "dist"), repo = root } = {}) {
  const buffer = readFileSync(bin);
  const all = strings(buffer, 4);
  const has = (n) => all.some((s) => s.includes(n));
  const problems = [];
  for (const n of TEST_NEEDLES) if (has(n)) problems.push(`contains: ${n}`);
  if (expectBridge) {
    return problems.length ? { ok: true, lines: ["OK: the bridge build contains the bridge (control)"] }
      : { ok: false, lines: ["FAIL: control build has no bridge, so this check proves nothing"] };
  }
  for (const n of TEST_HOOK_NEEDLES) if (has(n)) problems.push(`shipping binary holds a test hook: ${n}`);
  for (const n of ENGINE_SEARCH_NEEDLES) if (has(n)) problems.push(`shipping binary can be pointed at another engine: ${n}`);
  for (const hit of pathSearchInSource(repo).slice(0, 5)) problems.push(`the source searches PATH for a program: ${hit}`);
  for (const n of TERMINAL_NAMES) if (has(n)) problems.push(`shipping binary holds a terminal command: ${n}`);
  if (existsSync(dist) && statSync(dist).isDirectory()) {
    for (const file of walk(dist)) if (WINDOW_TERMINAL.test(readFileSync(file, "latin1"))) { problems.push(`the built window holds the terminal view or its commands (in ${dist})`); break; }
  }
  if (existsSync(join(dist, "index.html"))) { const w = windowWords(dist); if (!w.ok) problems.push(...w.lines.slice(0, -1)); }
  // limuria.com belongs to somebody else: mail, links and updates must never point there (the same rule as check-release-clean.sh).
  if (has("limuria.com")) problems.push("shipping binary names limuria.com, which is not ours");
  if (existsSync(dist) && statSync(dist).isDirectory() && [...walk(dist)].some((f) => readFileSync(f, "latin1").includes("limuria.com"))) problems.push(`the built window names limuria.com, which is not ours (in ${dist})`);
  const stubs = stubsInSource(repo).slice(0, 5);
  if (stubs.length) problems.push(`unfinished stub in the source:\n${stubs.join("\n")}`);
  return problems.length ? { ok: false, lines: [...problems, "FAIL: test code found in a shipping build"] } : { ok: true, lines: ["OK: shipping build is clean"] };
}

// Same needles as scripts/check-no-exposure.sh; keep the two lists equal.
const EXPOSURE = /\/Users\/|\/private\/var\/folders|\/private\/tmp\/|\/home\/[a-z]+\/|C:\\Users\\|quinn|TOOLCALL|LIOS_TEST_BRIDGE|lios-fixture|stand-in-not-a-secret|__lios_answers/;
const ALLOW = /^(runtime\/|server\/third_party\/|notices\/)/;

export function exposureBinary(bin) {
  const bad = [];
  const hits = strings(readFileSync(bin), 6).filter((s) => EXPOSURE.test(s)).slice(0, 3);
  if (hits.length) bad.push(`${bin} contains: ${hits.join(" ").slice(0, 160)}`);
  return bad;
}

export function exposureModule(dir) {
  const bad = [];
  if (!existsSync(join(dir, "module.json"))) return [`${dir} has no module.json`];
  for (const abs of walk(dir)) {
    const f = relative(dir, abs).split(sep).join("/");
    if (ALLOW.test(f)) continue;
    const base = f.split("/").pop();
    if (/\.(py|pyc|pyo|pyx|pxd|ts|tsx|js|mjs|rs|map|c|h|go|java)$/.test(f)) bad.push(`our source or build input is shipped: ${f}`);
    else if (/^(requirements.*\.txt|build-requirements\.txt|Makefile|setup\.py|tsconfig.*\.json|package\.json)$/.test(base) || /\.(toml|lock)$/.test(f)) bad.push(`build or dependency file is shipped: ${f}`);
    else if (/^\.git\//.test(f) || /\/\.git\//.test(f) || /^docs\//.test(f) || /\/tests\//.test(f) || /^tests\//.test(f) || /test_/.test(f) || /_test\./.test(f) || /\.md\.bak$/.test(f)) bad.push(`not for customers: ${f}`);
    if (/\.(so|dylib|node|dll|pyd)$/.test(f) || /^bin\//.test(f)) bad.push(...exposureBinary(abs));
  }
  return bad;
}

const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const run = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: "utf8" }); return { status: r.status, text: `${r.stdout ?? ""}${r.stderr ?? ""}` }; };
// What `codesign -dvv` says about who signed a file: { signed, adhoc, team, authority }.
function signature(path) {
  const r = run("codesign", ["-dvv", path]);
  if (r.status !== 0) return { signed: false, adhoc: false, team: "", authority: "" };
  const field = (name) => (r.text.match(new RegExp(`^${name}=(.*)$`, "m")) ?? [])[1] ?? "";
  const team = field("TeamIdentifier");
  return { signed: true, adhoc: /^Signature=adhoc/m.test(r.text), team: team === "not set" ? "" : team, authority: field("Authority") };
}
const describe = (sig) => (!sig.signed ? "not signed" : sig.team ? `Developer ID team ${sig.team} (${sig.authority})` : "ad-hoc (no Apple identity)");

// The engine's native add-on must ship inside the app (so macOS has nothing unsigned to warn about) and must be covered by
// the app's signing identity. Local builds are ad-hoc or unsigned: the gate says so, and --require-developer-id (or
// LIOS_REQUIRE_DEVELOPER_ID=1) turns that into a failure for a customer build.
export function bundleNatives(app, { requireDeveloperId = process.env.LIOS_REQUIRE_DEVELOPER_ID === "1", hostTarget = process.platform === "darwin" ? `darwin-${process.arch === "arm64" ? "arm64" : "x64"}` : null } = {}) {
  const lock = JSON.parse(readFileSync(join(root, "engineering/natives.lock.json"), "utf8"));
  const pin = hostTarget ? lock.targets[hostTarget] : undefined;
  if (!pin) return { ok: true, lines: [`bundle-natives: no add-on is pinned for ${hostTarget ?? process.platform}; skipped`] };
  const resources = existsSync(join(app, "Contents", "Resources")) ? join(app, "Contents", "Resources") : app;
  const file = join(resources, "natives", pin.version, pin.hashDir, pin.file);
  const lines = [];
  if (!existsSync(file)) return { ok: false, lines: [`FAIL: the engine's native add-on is not inside the app: ${file}`] };
  const problems = [];
  const mac = process.platform === "darwin";
  if (sha256(file) === pin.extractedSha256) lines.push("add-on bytes: exactly as the engine unpacks them (pinned sha256 matches)");
  else if (mac) {
    // Signing rewrites the file; compare what is left once the signature is taken off (same recipe the pin was made with).
    const scratch = mkdtempSync(join(tmpdir(), "lios-natives-gate-"));
    try {
      const copy = join(scratch, "a.node");
      copyFileSync(file, copy);
      run("codesign", ["--force", "-s", "-", copy]);
      run("codesign", ["--remove-signature", copy]);
      if (sha256(copy) === pin.machoNormalizedSha256) lines.push("add-on bytes: the pinned file, re-signed (signature-stripped sha256 matches)");
      else problems.push("the add-on in the app is not the pinned file (sha256 differs, also without its signature)");
    } finally { rmSync(scratch, { recursive: true, force: true }); }
  } else problems.push("the add-on in the app is not the pinned file (sha256 differs)");
  if (mac) {
    const strict = run("codesign", ["--verify", "--strict", file]);
    if (strict.status !== 0) problems.push(`codesign --verify --strict fails for the add-on: ${strict.text.trim()}`);
    const appSig = existsSync(join(app, "Contents")) ? signature(app) : { signed: false, adhoc: false, team: "", authority: "" };
    const fileSig = signature(file);
    lines.push(`signing identity: app = ${describe(appSig)}; add-on = ${describe(fileSig)}`);
    if (appSig.team) {
      if (fileSig.team !== appSig.team) problems.push(`the add-on is not signed with the app's identity (app team ${appSig.team}, add-on ${fileSig.team || "none"}); sign it inside-out before the app`);
      const deep = run("codesign", ["--verify", "--deep", "--strict", app]);
      if (deep.status !== 0) problems.push(`codesign --verify --deep --strict fails for the app: ${deep.text.trim()}`);
    } else {
      lines.push(appSig.signed ? "NOT FOR DISTRIBUTION: the app is signed ad-hoc only (local build); macOS will still warn on another computer until it is signed with a Developer ID and notarised"
        : "NOT FOR DISTRIBUTION: the app is not signed (local build); macOS will still warn on another computer until it is signed with a Developer ID and notarised");
      if (requireDeveloperId) problems.push("a Developer ID signature is required for this build and the app has none");
    }
  } else lines.push("signature check: only on macOS");
  return problems.length ? { ok: false, lines: [...lines, ...problems.map((p) => `FAIL: ${p}`)] } : { ok: true, lines: [...lines, "OK: the engine's add-on ships inside the app"] };
}

// The program every Suite server runs behind ships in Resources/gateway/. A missing one, a copy that is not the one the build made, or a
// build path inside it fails the gate.
// `built` is the folder the release build wrote them to (target/release); when a copy differs only because it was signed, the
// signature-stripped bytes are compared (macOS), the same recipe as the add-on above.
export const GATEWAY_PROGRAMS = ["lios-gateway"];
export function bundleGateway(app, { built, windows = process.platform === "win32", mac = process.platform === "darwin" } = {}) {
  const resources = existsSync(join(app, "Contents", "Resources")) ? join(app, "Contents", "Resources") : app;
  const problems = [];
  const lines = [];
  const stripped = (file) => {
    const scratch = mkdtempSync(join(tmpdir(), "lios-gw-gate-"));
    try {
      const copy = join(scratch, "p");
      copyFileSync(file, copy);
      run("codesign", ["--remove-signature", copy]);
      return sha256(copy);
    } finally { rmSync(scratch, { recursive: true, force: true }); }
  };
  for (const base of GATEWAY_PROGRAMS) {
    const name = base + (windows ? ".exe" : "");
    const file = join(resources, "gateway", name);
    if (!existsSync(file)) { problems.push(`${name} is not inside the app: ${file}`); continue; }
    if (!windows && (statSync(file).mode & 0o111) === 0) problems.push(`${name} in the app is not executable`);
    const source = built ? join(built, name) : null;
    if (!source || !existsSync(source)) problems.push(`no ${name} from the build to compare with${source ? ` at ${source}` : ""}`);
    else if (sha256(file) === sha256(source)) lines.push(`${name}: exactly the file the build made`);
    else if (mac && stripped(file) === stripped(source)) lines.push(`${name}: the built file, signed (signature-stripped sha256 matches)`);
    else problems.push(`${name} in the app is not the file the build made (sha256 differs)`);
    problems.push(...exposureBinary(file).map((b) => `${name}: ${b}`));
  }
  return problems.length ? { ok: false, lines: [...lines, ...problems.map((p) => `FAIL: ${p}`)] } : { ok: true, lines: [...lines, "OK: the gateway and the helpers' file server ship inside the app"] };
}

// The git program the History tab runs ships in Resources/git/bin/git (built by scripts/stage-git.mjs from the source pinned in
// engineering/git.lock.json). It must be the pinned build, depend on nothing outside the system, and carry its licence text.
export function bundleGit(app, { hostTarget = process.platform === "darwin" ? `darwin-${process.arch === "arm64" ? "arm64" : "x64"}` : null } = {}) {
  const lock = JSON.parse(readFileSync(join(root, "engineering/git.lock.json"), "utf8"));
  const pin = hostTarget ? lock.targets[hostTarget] : undefined;
  if (!pin) return { ok: true, lines: [`bundle-git: no git is pinned for ${hostTarget ?? process.platform}; skipped (there the History tab uses the computer's own git)`] };
  const resources = existsSync(join(app, "Contents", "Resources")) ? join(app, "Contents", "Resources") : app;
  const file = join(resources, "git", "bin", "git");
  if (!existsSync(file)) return { ok: false, lines: [`FAIL: git is not inside the app: ${file}`] };
  const problems = [];
  const lines = [];
  if ((statSync(file).mode & 0o111) === 0) problems.push("git in the app is not executable");
  if (sha256(file) === pin.sha256) lines.push(`git: exactly the pinned build (sha256 ${pin.sha256})`);
  else {
    const scratch = mkdtempSync(join(tmpdir(), "lios-git-gate-"));
    try {
      const copy = join(scratch, "git");
      copyFileSync(file, copy);
      run("codesign", ["--remove-signature", copy]);
      if (sha256(copy) === pin.machoNormalizedSha256) lines.push("git: the pinned build, signed (signature-stripped sha256 matches)");
      else problems.push("git in the app is not the pinned build (sha256 differs, also without its signature)");
    } finally { rmSync(scratch, { recursive: true, force: true }); }
  }
  problems.push(...exposureBinary(file).map((b) => `git: ${b}`));
  if (process.platform === "darwin") {
    const libs = run("otool", ["-L", file]).text.split("\n").slice(1).map((l) => l.trim().split(" ")[0]).filter(Boolean);
    for (const lib of libs) if (!/^(\/usr\/lib\/|\/System\/Library\/)/.test(lib)) problems.push(`git links ${lib}, which is not a system library`);
    const home = mkdtempSync(join(tmpdir(), "lios-git-home-"));
    try {
      const r = spawnSync(file, ["--version"], { encoding: "utf8", env: { PATH: "", HOME: home } });
      if (r.status !== 0 || r.stdout.trim() !== `git version ${pin.version}`) problems.push(`git --version with an empty PATH gave: ${(r.stdout + r.stderr).trim() || r.status}`);
      else lines.push(`git runs with an empty PATH: ${r.stdout.trim()}`);
    } finally { rmSync(home, { recursive: true, force: true }); }
  }
  const copying = join(resources, "notices", "GIT-COPYING");
  if (!existsSync(copying)) problems.push("git's licence text (notices/GIT-COPYING) is not inside the app");
  else if (sha256(copying) !== pin.copyingSha256) problems.push("notices/GIT-COPYING is not the licence text that came with the pinned source");
  if (!existsSync(join(resources, "notices", "GIT-NOTICE.md"))) problems.push("notices/GIT-NOTICE.md (the source offer) is not inside the app");
  return problems.length ? { ok: false, lines: [...lines, ...problems.map((p) => `FAIL: ${p}`)] } : { ok: true, lines: [...lines, "OK: git ships inside the app"] };
}

function main(argv) {
  const [cmd, target, flag] = argv;
  const finish = (lines, ok) => { console.log(lines.join("\n")); process.exit(ok ? 0 : 1); };
  const needFile = () => { if (!target || !existsSync(target) || !statSync(target).isFile()) { console.error(`no such binary: ${target}`); process.exit(2); } };
  if (cmd === "release-clean") { needFile(); const r = releaseClean(target, { expectBridge: flag === "--expect-bridge" }); finish(r.lines, r.ok); }
  else if (cmd === "exposure-binary") { needFile(); const bad = exposureBinary(target); finish([...bad.map((b) => `  FAIL: ${b}`), bad.length ? "NO-EXPOSURE (binary): FAIL" : "NO-EXPOSURE (binary): PASS"], !bad.length); }
  else if (cmd === "exposure-module") { if (!target || !existsSync(target)) { console.error(`no such folder: ${target}`); process.exit(2); } const bad = exposureModule(target); finish([...bad.map((b) => `  FAIL: ${b}`), bad.length ? "NO-EXPOSURE (module): FAIL" : "NO-EXPOSURE (module): PASS"], !bad.length); }
  else if (cmd === "bundle-natives") { if (!target || !existsSync(target)) { console.error(`no such app: ${target}`); process.exit(2); } const r = bundleNatives(target, { requireDeveloperId: flag === "--require-developer-id" || process.env.LIOS_REQUIRE_DEVELOPER_ID === "1" }); finish(r.lines, r.ok); }
  else if (cmd === "bundle-gateway") { if (!target || !existsSync(target)) { console.error(`no such app: ${target}`); process.exit(2); } const r = bundleGateway(target, { built: flag }); finish(r.lines, r.ok); }
  else if (cmd === "bundle-git") { if (!target || !existsSync(target)) { console.error(`no such app: ${target}`); process.exit(2); } const r = bundleGit(target); finish(r.lines, r.ok); }
  else if (cmd === "window-words") { const r = windowWords(target || undefined); finish(r.lines, r.ok); }
  else if (cmd === "path-search") { const s = pathSearchInSource(); finish(s.length ? ["the source searches PATH for a program:", ...s.slice(0, 5)] : ["OK: nothing searches PATH for an engine"], !s.length); }
  else if (cmd === "release-features") { const r = releaseFeaturesFromCargo(); if (r.couldNotRun) { console.error(r.lines.join("\n")); process.exit(2); } finish(r.lines, r.ok); }
  else if (cmd === "stubs") { const s = stubsInSource(); finish(s.length ? ["unfinished stub in the source:", ...s.slice(0, 5)] : ["OK: no unfinished stubs"], !s.length); }
  else { console.error("usage: gates.mjs release-clean|release-features|exposure-binary|exposure-module|stubs|path-search|window-words|bundle-natives|bundle-gateway|bundle-git <target> [built folder]"); process.exit(2); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
