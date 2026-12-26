#!/usr/bin/env node
// The engine's own reader of question forms (its `ask` tool; MIT), built unchanged from the pinned source into one file: how a form becomes questions, which group
// gets the free "Other" answer, what each question is called and what an answer is sent as. The window draws them with src/kit.
//   node scripts/vendor-form.mjs build <engine source tree at the pinned tag>     (run by scripts/on-pin-change.sh)
//   node scripts/vendor-form.mjs check                                            (run by scripts/verify-vendor.mjs)
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(root, "src/vendor/omp-form/form.js");
const { engine } = JSON.parse(readFileSync(join(root, "engineering/engine.lock.json"), "utf8"));
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const head = (body) => `// Built by scripts/vendor-form.mjs from the engine's source, ${engine.tag} ${engine.commit} (MIT, licence in src/vendor/omp-tool-view/LICENSE).\n// body ${sha256(body)}\n// Do not edit: build it again.\n`;

export function problems() {
  const text = readFileSync(OUT, "utf8");
  const body = text.split("\n").slice(3).join("\n");
  return text === head(body) + body ? [] : ["src/vendor/omp-form/form.js is not what the pin builds: run scripts/vendor-form.mjs build"];
}

async function buildFrom(source) {
  // Its real path: esbuild names files by their way from there, and /tmp is a link on a Mac.
  const packages = join(realpathSync(resolve(source)), "packages"), src = join(packages, "coding-agent/src");
  if (!existsSync(join(src, "tools/html-form/parse.ts"))) throw new Error(`no engine source with tools/html-form at ${source}`);
  const contents = [
    `export { parseHtmlForm, spansText } from "${join(src, "tools/html-form/parse")}";`,
    `export { cardQuestion, cardTitle, choiceValue, fieldError, fieldQuestions, isArrayChoice, textValue } from "${join(src, "tools/html-form/data")}";`,
    `export { formLayout, isFoldCaption } from "${join(src, "ui/forms/html-form/layout")}";`,
  ].join("\n");
  const { build } = await import("esbuild");
  const { outputFiles } = await build({
    stdin: { contents, loader: "ts", resolveDir: src, sourcefile: "form.ts" }, bundle: true, write: false, format: "esm", platform: "browser", target: "es2022", charset: "utf8", legalComments: "none", logLevel: "error", absWorkingDir: packages,
    plugins: [{ name: "window", setup: (b) => {
      b.onResolve({ filter: /^@oh-my-pi\/pi-utils\/dom$/ }, () => ({ path: join(packages, "utils/src/dom.ts"), sideEffects: false }));
      // One line of text without breaks.
      b.onResolve({ filter: /^@oh-my-pi\/pi-utils\/format$/ }, () => ({ path: join(packages, "utils/src/format.ts"), sideEffects: false }));
    } }],
  });
  const body = outputFiles[0].text;
  writeFileSync(OUT, head(body) + body);
  console.log(`built ${Math.round(body.length / 1024)} KB from ${engine.tag}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "build" && process.argv[3]) await buildFrom(process.argv[3]);
  else { const bad = problems(); if (bad.length) { console.error(bad.join("\n")); process.exit(1); } console.log("form reader ok"); }
}
