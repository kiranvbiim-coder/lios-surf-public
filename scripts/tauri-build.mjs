#!/usr/bin/env node
// Builds the installers for this computer's operating system, with the pinned engine inside.
// Usage: sh scripts/lios-cargo node scripts/tauri-build.mjs [--print] [--bridge]
//   A shipping build is made from one commit: nothing uncommitted, our own crates compiled afresh, the commit written into the app and checked.
//   --bridge: a debug build with the test bridge compiled in (for scripted window tests); output in target/debug/bundle, never the shipped one.
// (the engine must be staged first: node scripts/stage-engine.mjs)
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cleanOwnCrates, freshBuildNumber, headOfCleanTree, holdsCommit, versionOf } from "./release/one-commit.mjs";
import { codesignArgs, nestedFiles, signingConfig, tauriEnv } from "./release/signing.mjs";
import { linkName, lookInto, NOTICES, stageTeam, sums, threeOf } from "./stage-team.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// Where cargo puts its output (CARGO_TARGET_DIR when set, so a second checkout can share one build folder).
const targetDir = process.env.CARGO_TARGET_DIR ?? join(root, "target");
// No build-machine paths inside what we ship (the release gate scans for them).
const home = process.env.HOME || process.env.USERPROFILE || "";
const remap = [[root, "lios-pi"], [`${home}/.cargo`, "cargo"], [`${home}/.rustup`, "rustup"]].filter(([from]) => from && from !== "/").map(([from, to]) => `--remap-path-prefix=${from}=${to}`).join(" ");
process.env.RUSTFLAGS = `${process.env.RUSTFLAGS ?? ""} ${remap}`.trim();
const os = { darwin: "darwin", win32: "windows", linux: "linux" }[process.platform];
const target = `${os}-${process.arch === "arm64" ? "arm64" : "x64"}`;
const exe = os === "windows" ? "omp.exe" : "omp";
const engine = join(root, ".engine", target, exe);
if (!existsSync(engine)) throw new Error(`engine not staged at ${engine}; run: node scripts/stage-engine.mjs`);
// AppImage tooling is not available for arm64 Linux, so that one gets the .deb only.
const bridge = process.argv.includes("--bridge");
// LIOS_APP_ONLY=1: no .dmg beside the app, for an installation on this very Mac (it costs a second copy of everything while it is packed).
const bundles = bridge ? ["app"] : { darwin: process.env.LIOS_APP_ONLY === "1" ? ["app"] : ["app", "dmg"], windows: ["nsis"], linux: process.arch === "arm64" ? ["deb"] : ["deb", "appimage"] }[os];
const shipping = !bridge && !process.argv.includes("--print");
const commit = shipping ? headOfCleanTree(root) : null;
if (commit) {
  console.log(`building ${commit}, build ${freshBuildNumber(root)}`);
  cleanOwnCrates(root, "release");
  process.env.LIOS_COMMIT = process.env.VITE_LIOS_COMMIT = commit;
}
// The gateway every Suite server runs behind ships inside the app (release builds refuse to start a Suite without it).
const bridgeBuild = process.argv.includes("--bridge");
const gatewayName = os === "windows" ? "lios-gateway.exe" : "lios-gateway";
{
  const built = spawnSync("cargo", ["build", ...(bridgeBuild ? [] : ["--release"]), "-p", "lios-gateway"], { cwd: root, stdio: "inherit", shell: os === "windows" });
  if ((built.status ?? 1) !== 0) throw new Error("could not build the gateway");
}
const gatewayFile = join(targetDir, bridgeBuild ? "debug" : "release", gatewayName);
if (!existsSync(gatewayFile)) throw new Error(`gateway not built at ${gatewayFile}`);
// The system's own recogniser (docs/M-WORDS.md): a program of its own inside the app, so the app still starts on a Mac without it.
let wordsFile = null;
if (os === "darwin" && target.endsWith("arm64")) {
  wordsFile = join(targetDir, "lios-words");
  const built = spawnSync("swiftc", ["-O", "-target", "arm64-apple-macos26.0", "-file-prefix-map", `${root}=lios-pi`, join(root, "src-tauri/helpers/words.swift"), "-o", wordsFile], { stdio: "inherit" });
  if ((built.status ?? 1) !== 0) throw new Error("could not build the recogniser's program (needs the macOS 26 SDK)");
}
// The engine's native add-on ships inside the app (Resources/natives/<version>/<hash>/<file>) so macOS has no unsigned file to warn about.
const nativesPin = JSON.parse(readFileSync(join(root, "engineering/natives.lock.json"), "utf8")).targets[target];
const nativesResources = {};
if (nativesPin) {
  const relative = `${nativesPin.version}/${nativesPin.hashDir}/${nativesPin.file}`;
  const staged = join(root, ".engine", target, "natives", relative);
  const stagedRel = `../.engine/${target}/natives/${relative}`;
  if (!existsSync(staged)) throw new Error(`engine add-on not staged at ${staged}; run: node scripts/stage-natives.mjs`);
  nativesResources[stagedRel] = `natives/${relative}`;
}
// The git program the History tab runs ships inside the app (Resources/git/bin/git) with its licence text; built by scripts/stage-git.mjs.
const gitPin = JSON.parse(readFileSync(join(root, "engineering/git.lock.json"), "utf8")).targets[target];
const gitResources = {};
let gitFrom = null;
if (gitPin) {
  gitFrom = join(root, ".engine", target, "git", "bin", "git");
  const copying = join(root, ".engine", target, "git", "COPYING");
  if (!existsSync(gitFrom) || !existsSync(copying)) {
    // A fresh checkout: built here once from the pinned source.
    spawnSync(process.execPath, [join(root, "scripts/stage-git.mjs"), "--target", target], { stdio: "inherit" });
    if (!existsSync(gitFrom) || !existsSync(copying)) throw new Error(`git could not be staged at ${gitFrom}; see above, or run: node scripts/stage-git.mjs`);
  }
  gitResources[`../.engine/${target}/git/COPYING`] = "notices/GIT-COPYING";
}
// The team part (Resources/team). Every shipping build has it: without it LiOS would show no teams at all. A bridge build takes it from LIOS_TEAM_PART.
const team = shipping ? stageTeam({ target, engine, targetDir }) : null;
// Signing is off unless LIOS_SIGN_IDENTITY is set (see scripts/release/signing.mjs): the default build is sealed ad hoc.
const signing = signingConfig(process.env);
if (signing.enabled && os !== "darwin") throw new Error("LIOS_SIGN_IDENTITY is set, but only macOS signing is implemented (Windows signing: docs/RELEASE-CHECKLIST.md)");
if (signing.enabled && bridge) throw new Error("a test-bridge build is never signed");
let gatewayShipped = gatewayFile;
if (signing.enabled && !process.argv.includes("--print")) {
  // Inside-out: the add-on and the gateway are signed (copies, so the pinned files under .engine/ and target/ stay as they were) before the app.
  // The engine is NOT re-signed: the host checks its SHA-256 against the pin at every start, and it already carries upstream's Developer ID signature.
  const engineSig = spawnSync("codesign", ["-dv", engine], { encoding: "utf8" });
  const engineText = `${engineSig.stdout}${engineSig.stderr}`;
  if (engineSig.status !== 0 || !/flags=\S*\(runtime\)/.test(engineText) || !/TeamIdentifier=\S+/.test(engineText) || !/Timestamp=/.test(engineText)) {
    throw new Error("the staged engine is not signed with a Developer ID, the hardened runtime and a timestamp, so the notary service would refuse the app; it cannot be re-signed here (its SHA-256 is pinned)");
  }
  const signedDir = mkdtempSync(join(tmpdir(), "lios-signed-"));
  const signedCopy = (from, relative) => {
    const dest = join(signedDir, relative);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(from, dest);
    const done = spawnSync("codesign", codesignArgs(signing.identity, dest), { stdio: "inherit" });
    if ((done.status ?? 1) !== 0) throw new Error(`could not sign ${relative}`);
    return dest;
  };
  // Natives first (the path under Resources/natives/ and the file name must stay exactly as pinned), then the gateway.
  const [nativesFrom] = Object.keys(nativesResources);
  const [nativesFile, gatewayCopy, gitCopy] = nestedFiles({ natives: nativesFrom ? signedCopy(join(root, nativesFrom.slice(3)), nativesResources[nativesFrom]) : null, gateway: signedCopy(gatewayFile, `gateway/${gatewayName}`), git: gitFrom ? signedCopy(gitFrom, "git/bin/git") : null });
  if (gitCopy) gitFrom = gitCopy;
  if (nativesFrom) { const to = nativesResources[nativesFrom]; delete nativesResources[nativesFrom]; nativesResources[nativesFile] = to; process.env.LIOS_NATIVES_SHA256 = createHash("sha256").update(readFileSync(resolve(root, "src-tauri", nativesFile))).digest("hex"); }
  gatewayShipped = gatewayCopy ?? gatewayShipped;
  if (wordsFile) wordsFile = signedCopy(wordsFile, "helpers/lios-words");
  // Before its sum is taken: signing writes the file anew.
  if (team) copyFileSync(signedCopy(join(team.dir, linkName(target)), `team/${linkName(target)}`), join(team.dir, linkName(target)));
}
// The licences of the Rust packages inside the app and the gateway (the team's link program has its own, in stage-team.mjs).
const rustNotice = join(mkdtempSync(join(tmpdir(), "lios-notice-")), "RUST-LICENCES.md");
if (shipping) {
  const triple = `${process.arch === "arm64" ? "aarch64" : "x86_64"}-${{ darwin: "apple-darwin", windows: "pc-windows-msvc", linux: "unknown-linux-gnu" }[os]}`;
  const made = spawnSync(process.execPath, [join(root, "scripts/rust-notice.mjs"), "--app", "--target", triple, "--out", rustNotice], { stdio: "inherit" });
  if ((made.status ?? 1) !== 0) throw new Error("could not collect the licences of the Rust packages");
}
const three = team ? threeOf(team.dir, target) : [];
if (team) process.env.LIOS_TEAM_SHA256 = sums(three);
const { build } = JSON.parse(readFileSync(join(root, "engineering/build-number.json"), "utf8"));
const overlay = {
  version: versionOf(build),
  bundle: {
    macOS: { bundleVersion: String(build) },
    targets: bundles,
    resources: {
      [`../.engine/${target}/${exe}`]: `engine/${os === "windows" ? "lios-core.exe" : "lios-core"}`,
      "../docs/OMP-AXE-CORE-NOTICE-CORRECTION.md": "notices/OMP-AXE-CORE-NOTICE-CORRECTION.md",
      "../docs/TOOL-VIEWS-NOTICE.md": "notices/TOOL-VIEWS-NOTICE.md",
      "../docs/GIT-NOTICE.md": "notices/GIT-NOTICE.md",
      "../docs/FONTS-NOTICE.md": "notices/FONTS-NOTICE.md",
      ...(shipping ? { [rustNotice]: "notices/RUST-LICENCES.md" } : {}),
      ...nativesResources,
      ...gitResources,
      ...(gitFrom ? { [gitFrom]: "git/bin/git" } : {}),
      [gatewayShipped]: `gateway/${gatewayName}`,
      ...(wordsFile ? { [wordsFile]: "helpers/lios-words" } : {}),
      ...Object.fromEntries(three.map((f) => [f.file, `team/${f.name}`])),
      ...(team ? Object.fromEntries(NOTICES.map((name) => [join(team.notices, name), `notices/${name}`])) : {}),
    },
  },
};
const file = join(mkdtempSync(join(tmpdir(), "lios-bundle-")), "overlay.json");
writeFileSync(file, JSON.stringify(overlay));
console.log(`bundling ${target}: ${bundles.join(", ")}`);
if (process.argv.includes("--print")) { console.log(JSON.stringify(overlay, null, 1)); process.exit(0); }
// An app that has run has closed its engine add-on to every other program (natives.rs); the build has to replace it.
const shipped = (profile) => join(targetDir, profile, "bundle", "macos", "LiOS-Surf.app", "Contents", "Resources", "natives");
const closeAddOn = (dir, how) => { if (os === "darwin" && nativesPin && existsSync(join(dir, nativesPin.version))) spawnSync("chmod", ["-R", how, join(dir, nativesPin.version)], { stdio: "inherit" }); };
closeAddOn(shipped(bridge ? "debug" : "release"), "u+w");
const run = spawnSync("corepack", ["pnpm@10", "tauri", "build", "--config", file, "--bundles", bundles.join(","), ...(bridge ? ["--debug", "--features", "test-bridge,fixture"] : [])], { cwd: root, stdio: "inherit", shell: os === "windows", env: { ...tauriEnv(process.env, signing), COREPACK_ENABLE_DOWNLOAD_PROMPT: "0", ...(bridge ? { VITE_LIOS_TEST_BRIDGE: "1" } : {}) } });
if ((run.status ?? 1) !== 0) process.exit(run.status ?? 1);
closeAddOn(shipped(bridge ? "debug" : "release"), "a-w");
// The release gates cannot be skipped: a shipping build that fails them is not a build (rulebook R20).
if (!bridge) {
  const app = join(targetDir, "release", "bundle", "macos", "LiOS-Surf.app");
  const binary = join(app, "Contents", "MacOS", "lios-desktop");
  const checks = os === "darwin" ? [["sh", [join(root, "scripts/check-release-clean.sh"), binary]], ["sh", [join(root, "scripts/check-no-exposure.sh"), app]], ["node", [join(root, "scripts/ci/gates.mjs"), "bundle-gateway", app, join(targetDir, "release")]], ["node", [join(root, "scripts/ci/gates.mjs"), "bundle-git", app]], ["node", [join(root, "scripts/loaded.mjs")]], ["node", [join(root, "scripts/contract.mjs")]]] : [];
  if (os === "darwin") {
    const seen = lookInto(app, target, { want: process.env.LIOS_TEAM_SHA256 });
    console.log(`${seen.ok ? "the team part is in the app" : "RELEASE GATE FAILED: the team part"}\n  ${seen.lines.join("\n  ")}`);
    if (!seen.ok) process.exit(1);
  }
  if (os !== "darwin") console.log("release gates: only the macOS app bundle is checked so far (Windows and Linux are not proven)");
  if (os === "darwin") {
    // Every file of the bundle is sealed, signed by us or ad hoc.
    const deep = spawnSync("codesign", ["--verify", "--deep", "--strict", "--verbose=2", app], { stdio: "inherit" });
    if (deep.status !== 0) { console.error("SIGNING CHECK FAILED: codesign --verify --deep --strict"); process.exit(1); }
  }
  if (signing.enabled) {
    // A signed build must also pass what the notary service and Gatekeeper check: hardened runtime, our identity.
    const shown = spawnSync("codesign", ["-dv", app], { encoding: "utf8" });
    if (!/flags=\S*\(runtime\)/.test(`${shown.stdout}${shown.stderr}`)) { console.error("SIGNING CHECK FAILED: the app is not signed with the hardened runtime"); process.exit(1); }
    checks[0] = ["sh", [join(root, "scripts/check-release-clean.sh"), binary]];
    process.env.LIOS_REQUIRE_DEVELOPER_ID = "1";
  }
  for (const [cmd, args] of checks) {
    const gate = spawnSync(cmd, args, { stdio: "inherit" });
    if (gate.status !== 0) { console.error(`RELEASE GATE FAILED: ${args[0]}`); process.exit(1); }
  }
  const after = headOfCleanTree(root);
  if (after !== commit) { console.error(`RELEASE GATE FAILED: the checkout moved from ${commit} to ${after} during the build`); process.exit(1); }
  const exeBuilt = join(targetDir, "release", os === "windows" ? "lios-desktop.exe" : "lios-desktop");
  for (const [what, path] of [["the app", os === "darwin" ? binary : exeBuilt], ["the window", join(root, "dist")]]) {
    if (!holdsCommit(path, commit)) { console.error(`RELEASE GATE FAILED: ${what} does not carry commit ${commit}`); process.exit(1); }
  }
  console.log(`built from ${commit}, nothing uncommitted`);
  if (checks.length) console.log("release gates passed");
}
process.exit(0);
