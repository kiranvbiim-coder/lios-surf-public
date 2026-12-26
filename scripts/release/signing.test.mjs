// Run: node --test scripts/release/signing.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { NOTARY_VARIABLES, codesignArgs, nestedFiles, signingConfig, tauriEnv } from "./signing.mjs";

const here = dirname(fileURLToPath(import.meta.url));

test("signing is off by default and for placeholders: the build stays ad-hoc", () => {
  for (const env of [{}, { LIOS_SIGN_IDENTITY: "" }, { LIOS_SIGN_IDENTITY: "<Developer ID Application: NAME (TEAMID)>" }, { LIOS_SIGN_IDENTITY: "YOUR_IDENTITY" }]) {
    assert.deepEqual(signingConfig(env), { enabled: false, identity: "" }, JSON.stringify(env));
  }
  assert.deepEqual(signingConfig({ LIOS_SIGN_IDENTITY: "Developer ID Application: Limuria (ABCDE12345)" }), { enabled: true, identity: "Developer ID Application: Limuria (ABCDE12345)" });
});

test("leftover Apple variables never turn on signing or Tauri's own notarisation", () => {
  const leftovers = Object.fromEntries([...NOTARY_VARIABLES, "APPLE_SIGNING_IDENTITY", "APPLE_CERTIFICATE"].map((n) => [n, "x"]));
  assert.deepEqual(tauriEnv({ PATH: "/bin", ...leftovers }, signingConfig({}), "linux"), { PATH: "/bin" });
  assert.deepEqual(tauriEnv({ PATH: "/bin", ...leftovers }, signingConfig({}), "darwin"), { PATH: "/bin", APPLE_SIGNING_IDENTITY: "-" }, "no identity: sealed ad hoc, nobody's name");
  const on = tauriEnv({ PATH: "/bin", ...leftovers }, signingConfig({ LIOS_SIGN_IDENTITY: "Developer ID Application: A (B)" }));
  assert.deepEqual(on, { PATH: "/bin", APPLE_SIGNING_IDENTITY: "Developer ID Application: A (B)" });
});

test("nested code is signed with the hardened runtime and a timestamp, natives first, and the engine is never re-signed", () => {
  const args = codesignArgs("ID", "/x/a.node");
  assert.deepEqual(args.slice(0, 6), ["--force", "--options", "runtime", "--timestamp", "--sign", "ID"]);
  assert.equal(args.at(-1), "/x/a.node");
  assert.ok(!args.includes("--deep"), "never --deep: nested code is signed one file at a time");
  assert.deepEqual(nestedFiles({ natives: "n", gateway: "g", engine: "e" }), ["n", "g"]);
  assert.deepEqual(nestedFiles({ natives: "n", gateway: "g", git: "x", engine: "e" }), ["n", "g", "x"]);
});

test("notarize.sh refuses to run while any placeholder is unset, and says which", () => {
  const run = (env) => spawnSync("sh", [join(here, "notarize.sh"), "/nonexistent/LiOS-Surf.dmg"], { env: { PATH: process.env.PATH, ...env }, encoding: "utf8" });
  const bare = run({});
  assert.notEqual(bare.status, 0);
  for (const name of ["APPLE_ID", "TEAM_ID", "NOTARY_PROFILE"]) assert.match(bare.stderr, new RegExp(name), `names ${name}`);
  const partial = run({ APPLE_ID: "a@example.com", TEAM_ID: "<TEAM_ID>", NOTARY_PROFILE: "lios-notary" });
  assert.notEqual(partial.status, 0);
  assert.match(partial.stderr, /TEAM_ID/);
  assert.doesNotMatch(partial.stderr, /NOTARY_PROFILE is not set/);
  // With everything set it goes on to the next check (the file) and still never reaches the notary service.
  const set = run({ APPLE_ID: "a@example.com", TEAM_ID: "ABCDE12345", NOTARY_PROFILE: "lios-notary" });
  assert.notEqual(set.status, 0);
  assert.match(set.stderr, /no such file/i);
});
