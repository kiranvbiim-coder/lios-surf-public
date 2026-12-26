#!/usr/bin/env node
// The engine's own tool views (MIT), copied unchanged into src/vendor/omp-tool-view from the pinned tag: only the files the window's bundle needs.
//   node scripts/vendor-tool-view.mjs copy <engine source tree at the pinned tag>     (run by scripts/on-pin-change.sh)
//   node scripts/vendor-tool-view.mjs check                                           (run by scripts/verify-vendor.mjs)
// Nothing in that folder is edited by hand. The one file of ours is the Markdown shim named in OURS: the views draw prose with our Markdown.
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dest = join(root, "src/vendor/omp-tool-view");
const OURS = "collab-web/src/components/transcript/Markdown.tsx";
const ENTRY = "collab-web/src/tool-render/ToolView.tsx";
/** Its number and time formats, for the helper cards. */
const FORMAT = "collab-web/src/lib/format.ts";
const SUMS = "SHA256SUMS";
const { engine } = JSON.parse(readFileSync(join(root, "engineering/engine.lock.json"), "utf8"));
const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const slash = (p) => p.split("\\").join("/");
const filesIn = (dir) => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? filesIn(p) : [slash(relative(dest, p))]; });

export function problems() {
  const [head, ...lines] = readFileSync(join(dest, SUMS), "utf8").trim().split("\n");
  const listed = new Map(lines.map((l) => [l.slice(66), l.slice(0, 64)]));
  const out = head === `# ${engine.tag} ${engine.commit}` ? [] : [`the tool views are from "${head.slice(2)}", the pin is ${engine.tag}: run scripts/vendor-tool-view.mjs copy`];
  const present = filesIn(dest).filter((f) => f !== SUMS && f !== OURS);
  for (const [file, sum] of listed) if (!present.includes(file)) out.push(`missing ${file}`); else if (sha256(join(dest, file)) !== sum) out.push(`changed ${file}`);
  for (const file of present) if (!listed.has(file)) out.push(`unrecorded ${file}`);
  const notice = join(root, "docs/TOOL-VIEWS-NOTICE.md"); // what About > Legal notices shows
  if (!existsSync(notice) || !readFileSync(notice, "utf8").replaceAll("\r\n", "\n").includes(readFileSync(join(dest, "LICENSE"), "utf8").trim())) out.push("docs/TOOL-VIEWS-NOTICE.md does not carry the licence text that came with the views");
  return out;
}

async function copy(source) {
  const packages = join(resolve(source), "packages");
  if (!existsSync(join(packages, ENTRY))) throw new Error(`no engine source at ${source}`);
  const { build } = await import("esbuild");
  const work = mkdtempSync(join(tmpdir(), "lios-tool-view-"));
  const shim = existsSync(join(dest, OURS)) ? readFileSync(join(dest, OURS)) : null;
  try {
    const { metafile } = await build({
      entryPoints: [join(packages, ENTRY), join(packages, FORMAT)], bundle: true, write: false, metafile: true, outdir: work, format: "esm", absWorkingDir: packages, jsx: "automatic", logLevel: "error",
      external: ["react", "react/jsx-runtime"],
      alias: { "@oh-my-pi/pi-wire": join(packages, "wire/src/index.ts"), "@oh-my-pi/pi-utils": join(packages, "utils/src"), "@oh-my-pi/omp-stats": join(packages, "stats/src") },
      plugins: [{ name: "our-markdown", setup: (b) => { b.onResolve({ filter: /components\/transcript\/Markdown$/ }, () => ({ path: "markdown", external: true })); } }],
    });
    const files = [...new Set([...Object.keys(metafile.inputs).map(slash), "collab-web/src/tool-render/types.ts"])].sort();
    rmSync(dest, { recursive: true, force: true });
    for (const f of files) { mkdirSync(dirname(join(dest, f)), { recursive: true }); cpSync(join(packages, f), join(dest, f)); }
    cpSync(join(resolve(source), "LICENSE"), join(dest, "LICENSE"));
    if (shim) { mkdirSync(dirname(join(dest, OURS)), { recursive: true }); writeFileSync(join(dest, OURS), shim); }
    writeFileSync(join(dest, SUMS), `# ${engine.tag} ${engine.commit}\n${["LICENSE", ...files].map((f) => `${sha256(join(dest, f))}  ${f}`).join("\n")}\n`);
    console.log(`copied ${files.length} files from ${engine.tag}`);
  } finally { rmSync(work, { recursive: true, force: true }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "copy" && process.argv[3]) await copy(process.argv[3]);
  else { const bad = problems(); if (bad.length) { console.error(bad.join("\n")); process.exit(1); } console.log("tool views ok"); }
}
