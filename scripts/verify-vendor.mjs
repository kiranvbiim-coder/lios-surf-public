#!/usr/bin/env node
// Verifies vendored SDK files against the git blob hashes in engineering/engine.lock.json, (our own patches: engineering/sdk-patches.json), and the vendored tool views
// against their SHA-256 list.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { problems as toolViewProblems } from "./vendor-tool-view.mjs";
import { problems as sessionTreeProblems } from "./vendor-session-tree.mjs";
import { problems as formProblems } from "./vendor-form.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const lock = JSON.parse(readFileSync(join(root, "engineering/engine.lock.json"), "utf8"));
const patches = JSON.parse(readFileSync(join(root, "engineering/sdk-patches.json"), "utf8")).files;
const base = join(root, lock.sdk.vendoredAt);

const present = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else present.push(relative(base, path).split("\\").join("/"));
  }
};
walk(base);

const blobSha1 = (bytes) => createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
const problems = [];
for (const [path, expected] of Object.entries(lock.sdk.files)) {
  let actual;
  try {
    actual = blobSha1(readFileSync(join(base, path)));
  } catch {
    problems.push(`missing ${path}`);
    continue;
  }
  const patch = patches[path];
  if (patch && patch.upstreamGitBlobSha1 !== expected.gitBlobSha1) problems.push(`${path}: our patch was made on another upstream version (engineering/sdk-patches.json)`);
  else if (actual !== (patch?.patchedGitBlobSha1 ?? expected.gitBlobSha1)) problems.push(`changed ${path}${patch ? " (not the recorded patch)" : ""}`);
}
for (const path of Object.keys(patches)) if (!(path in lock.sdk.files)) problems.push(`a patch is recorded for ${path}, which is not vendored`);
for (const path of present) if (!(path in lock.sdk.files)) problems.push(`unrecorded ${path}`);

problems.push(...toolViewProblems().map((p) => `tool views: ${p}`));
problems.push(...formProblems().map((p) => `question form: ${p}`));
problems.push(...sessionTreeProblems().map((p) => `session tree: ${p}`));

if (problems.length) {
  console.error(`vendor check failed:\n${problems.join("\n")}`);
  process.exit(1);
}
console.log(`vendor ok: ${present.length} files match ${lock.engine.tag}, ${Object.keys(patches).length} of them with our recorded patch (${lock.engine.commit.slice(0, 12)})`);
