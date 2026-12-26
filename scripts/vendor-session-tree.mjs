#!/usr/bin/env node
// The engine's own `/tree` and `/rewind` pickers (MIT), built unchanged from the pinned source into one file the window runs: their rows, filters, search
// and keys are the engine's, only what they take from the terminal is ours (src/vendor/omp-session-tree/shims).
//   node scripts/vendor-session-tree.mjs build <engine source tree at the pinned tag>     (run by scripts/on-pin-change.sh)
//   node scripts/vendor-session-tree.mjs check                                            (run by scripts/verify-vendor.mjs)
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dest = join(root, "src/vendor/omp-session-tree");
const OUT = join(dest, "pickers.js");
const SHIMS = join(dest, "shims/index.ts");
const { engine } = JSON.parse(readFileSync(join(root, "engineering/engine.lock.json"), "utf8"));
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const head = (body) => `// Built by scripts/vendor-session-tree.mjs from the engine's source, ${engine.tag} ${engine.commit} (MIT, licence in src/vendor/omp-tool-view/LICENSE).\n// shims ${sha256(readFileSync(SHIMS))} body ${sha256(body)}\n// Do not edit: build it again.\n`;

export function problems() {
  const text = readFileSync(OUT, "utf8");
  const body = text.split("\n").slice(3).join("\n");
  return text === head(body) + body ? [] : ["src/vendor/omp-session-tree/pickers.js is not what the pin and the shims build: run scripts/vendor-session-tree.mjs build"];
}

async function buildFrom(source) {
  // Its real path: esbuild names files by their way from there, and /tmp is a link on a Mac.
  const packages = join(realpathSync(resolve(source)), "packages");
  const src = join(packages, "coding-agent/src");
  const pickers = join(src, "ui/overlays/pickers");
  if (!existsSync(join(pickers, "tree-selector.tsx"))) throw new Error(`no engine source at ${source}`);
  // How the rewind picker finds the branches beside a turn is private to the terminal's controller: those functions are taken out of it as they stand.
  const controller = readFileSync(join(src, "modes/controllers/selector-controller.ts"), "utf8");
  const [from, to] = ["interface BranchIndex {", "function treeSize("].map((mark) => controller.indexOf(mark));
  const context = /export (function isTranscriptEntry[\s\S]*?\n})/.exec(readFileSync(join(src, "session/session-context.ts"), "utf8"));
  if (from < 0 || to < from || !context) throw new Error("the engine's branch index moved: look at selector-controller.ts and session-context.ts");
  const contents = [
    `export { TreeSelector } from "${join(pickers, "tree-selector")}";`, `export { RewindSelector, hasRewindPoint } from "${join(pickers, "rewind-selector")}";`,
    `export { sessionLeafCounts } from "${join(src, "session/conversation-tree")}";`, `export { open } from "${SHIMS}";`,
    context[1], controller.slice(from, to), "export { indexBranches, forkSiblings, siblingBranchPaths, isTranscriptEntry };",
  ].join("\n");
  const { build } = await import("esbuild");
  // Taken from us: the terminal and what stands only on it. Everything else is the engine's file.
  const ours = /^@oh-my-pi\/|^node:(os|path)$|config\/keybindings\/|\/conversation-graph$|\/transcript-turns$|live\/protocol$|plan-mode\/|extensibility\/|panels\/common$|\/shell$/;
  const styles = /styles\/pickers\/(tree|copy|rewind)$/;
  const { outputFiles, warnings } = await build({
    stdin: { contents, loader: "ts", resolveDir: src, sourcefile: "pickers.ts" }, bundle: true, write: false, format: "esm", platform: "browser", target: "es2022", charset: "utf8", legalComments: "none", logLevel: "silent", inject: [SHIMS],
    outdir: dest, absWorkingDir: packages, jsx: "automatic",
    plugins: [{ name: "window", setup: (b) => {
      b.onResolve({ filter: /^@oh-my-pi\/pi-utils\/format$/ }, () => ({ path: join(packages, "utils/src/format.ts"), sideEffects: false }));
      b.onResolve({ filter: styles }, () => ({ path: "styles", namespace: "none", sideEffects: false }));
      b.onLoad({ filter: /./, namespace: "none" }, () => ({ contents: "export {}" }));
      b.onResolve({ filter: ours }, () => ({ path: SHIMS, sideEffects: false }));
      b.onResolve({ filter: /^\.|^\// }, (a) => { const at = resolve(a.resolveDir, a.path); const file = [`${at}.ts`, `${at}.tsx`, join(at, "index.ts")].find((f) => existsSync(f)); return a.path !== SHIMS && file ? { path: file, sideEffects: false } : undefined; });
    } }],
  });
  // A name the shims do not give is only a warning to the bundler, and then fails when the row is drawn.
  const missing = warnings.filter((w) => (w.id === "import-is-undefined" || w.id === "missing-export") && !/"(win32|posix)"/.test(w.text)); // node:path, only for paths of Windows that no row here has
  if (missing.length) throw new Error(`the shims lack: ${missing.map((w) => w.text).join("; ")}`);
  // The bundler names our file by its way from the source tree, which differs from one machine to the next.
  const body = outputFiles[0].text.replace(/^\/\/ .*\/shims\/index\.ts$/m, "// shims/index.ts");
  writeFileSync(OUT, head(body) + body);
  console.log(`built ${Math.round(body.length / 1024)} KB from ${engine.tag}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "build" && process.argv[3]) await buildFrom(process.argv[3]);
  else { const bad = problems(); if (bad.length) { console.error(bad.join("\n")); process.exit(1); } console.log("session tree ok"); }
}
