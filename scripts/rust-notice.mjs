#!/usr/bin/env node
// The licences of the Rust packages built into one of our programs, for one system, as one text for Resources/notices.
//   node scripts/rust-notice.mjs --target aarch64-apple-darwin [--app] [--out FILE]
// Without --app: the team part's link program (team/link). With --app: the app and its gateway. Reads `cargo metadata` for that system from the Cargo.lock and the licence files inside the packages themselves (cargo downloads them; nothing
// is built). Only what is linked in or takes part in making the code: no tools of the tests. It stops at a licence that is not in KNOWN.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Permissive, and all they ask is that this text goes along. Of "A OR B" one of them is enough. */
const KNOWN = new Set(["MIT", "MIT-0", "0BSD", "Apache-2.0", "Apache-2.0 WITH LLVM-exception", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Zlib", "Unicode-3.0", "BSL-1.0", "CC0-1.0", "Unlicense", "CDLA-Permissive-2.0"]);
/** Only these, and only under Tauri itself: MPL-2.0 asks that the text goes along and that the source of those files can be had; they are used unchanged. */
const WITH_SOURCE = new Set(["cssparser", "cssparser-macros", "dtoa-short", "option-ext", "selectors"]);
const accepted = (licence) => licence.replace(/[()]/g, "").replaceAll("/", " OR ").split(" AND ").every((part) => part.split(" OR ").some((one) => KNOWN.has(one.trim())));

const arg = (name) => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? undefined : process.argv[at + 1]; };
const target = arg("target");
if (!target) throw new Error("--target is needed, for example aarch64-apple-darwin");
const app = process.argv.includes("--app"), [what, lock] = app ? ["the app and its gateway", "Cargo.lock"] : ["the team part's link program", "team/link/Cargo.lock"];
const link = join(dirname(fileURLToPath(import.meta.url)), app ? ".." : "../team/link");
const asked = spawnSync("cargo", ["metadata", "--locked", "--format-version", "1", "--filter-platform", target], { cwd: link, encoding: "utf8", maxBuffer: 256 << 20 });
if (asked.status !== 0) throw new Error(asked.stderr);
const { packages, resolve } = JSON.parse(asked.stdout);
const nodes = new Map(resolve.nodes.map((n) => [n.id, n])), seen = new Set(), ours = app ? packages.filter((p) => p.name === "lios-desktop" || p.name === "lios-gateway").map((p) => p.id) : [resolve.root], open = [...ours];
while (open.length) {
  const id = open.pop();
  if (seen.has(id)) continue;
  seen.add(id);
  for (const d of nodes.get(id).deps) if (d.dep_kinds.some((k) => k.kind !== "dev")) open.push(d.pkg);
}
// Our own crates are not listed; what is carried along from others (vendor/) is.
for (const p of packages) if (ours.includes(p.id) || (app && p.source === null && p.name.startsWith("lios-"))) seen.delete(p.id);
const all = packages.filter((p) => seen.has(p.id)).sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));

const mpl = all.filter((p) => p.license === "MPL-2.0" && WITH_SOURCE.has(p.name));
const odd = all.filter((p) => !mpl.includes(p) && (!p.license || !accepted(p.license)));
if (odd.length) throw new Error(`look at these first: ${odd.map((p) => `${p.name} ${p.version}: ${p.license ?? "no licence named"}`).join("; ")}`);

/** The same text is written once, with everybody it belongs to. */
const texts = new Map(), without = [];
for (const p of all) {
  const dir = dirname(p.manifest_path), files = readdirSync(dir).filter((f) => /^(un)?licen[cs]e|^copying|^notice/i.test(f)).map((f) => join(dir, f)).filter((f) => statSync(f).isFile());
  if (p.license_file && existsSync(join(dir, p.license_file)) && !files.includes(join(dir, p.license_file))) files.push(join(dir, p.license_file));
  if (!files.length) without.push(p);
  for (const f of files) { const text = readFileSync(f, "utf8").trim(); texts.set(text, [...(texts.get(text) ?? []), `${p.name} ${p.version}`]); }
}
const lines = [
  `# Licences of ${what} (${target})`, "",
  `Built from ${lock}: ${all.length} packages.`, "",
  ...all.map((p) => `- ${p.name} ${p.version}: ${p.license}${p.authors.length ? `. ${p.authors.map((a) => a.replace(/\s*<.*>/, "")).join(", ")}` : ""}${p.repository ? `. ${p.repository}` : ""}`), "",
  ...(mpl.length ? ["Under the Mozilla Public License 2.0, used unchanged; their source is here:", "", ...mpl.map((p) => `- https://crates.io/crates/${p.name}/${p.version}`), ""] : []),
  ...(without.length ? ["These packages carry no licence text of their own. The text of the licence they name stands below, from the others:", "", ...without.map((p) => `- ${p.name} ${p.version}: ${p.license}. Source: ${p.repository ?? `https://crates.io/crates/${p.name}/${p.version}`}`), ""] : []),
  ...[...texts].flatMap(([text, whose]) => [`## ${[...new Set(whose)].join(", ")}`, "", text, ""]),
];
const out = arg("out");
if (out) writeFileSync(out, lines.join("\n")); else process.stdout.write(lines.join("\n"));
console.error(`${all.length} packages, ${texts.size} different texts, ${without.length} without one: ${without.map((p) => p.name).join(", ")}`);
